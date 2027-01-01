/* HA Overwatch server: records what happens from an alarm being set off until it is over, for the report (D-054).
 * Alarms that go off within two minutes of each other share one incident, because arming one alarm often arms others. One that
 * goes off later has its own, so an alarm that stays triggered for hours never holds back another alarm's report (D-071).
 * createAlarmIncidents() has no I/O of its own, so scripts/test-alarm-incidents.js can run it without HA. The rest is in
 * incident-reports.js. */

const QUIET_MS = 120000;        // not disarmed: over once nothing has gone off for this long
const DISARMED_MS = 10000;      // disarmed: over almost at once, but sirens still have to stop and pictures arrive
const TOGETHER_MS = 120000;     // alarms that go off within this of each other share an incident
const PART_MS = 15 * 60000;     // still going after this long: send what there is
/* Pictures that show who was there (D-057, D-058): one when something is detected, one from shortly before that ended, and
 * one a minute while it goes on. A sensor reports the end only after the person has left, so while something is detected each
 * camera takes a picture now and then; only the last few are held, and one of those is kept. A door that opens gets its
 * picture a little later, when whoever opened it is in view. The other limits only protect something: the gaps keep cameras
 * from refusing (UniFi Protect answers 429 when asked too often), and the numbers keep a stuck sensor from filling the disk. */
const STILL_MS = 60000;
const DOOR_MS = 4000;
const SEEN_MS = 6000, SEEN_SLOW_MS = 20000, SEEN_FAST_FOR_MS = 120000, SEEN_FOR_MS = 3600000;   // a held picture this often; less after a while
const SEEN_BEFORE_END_MS = 8000;
const HOLD = 4;
const BACK_MS = 60000;           // a sensor that comes back within this is nothing new
const BACK_GAP_MS = 15000;       // ... so its camera only takes a picture this long after its last one
const CAMERA_GAP_MS = 8000;
const ASIDE_GAP_MS = 60000;      // motion in a disarmed zone goes on and off all the time: one a minute at most
const SHOWS = ["person", "animal", "vehicle"];   // in a disarmed zone, only these are followed while they last
const TRIGGER_GAP_MS = 5000;    // the moment it goes off
const MAX_PICTURES = 200;
const MAX_STILL_PICTURES = 100;
const MAX_EVENTS = 1000;
// Detections in the alarm's other zones, such as disarmed ones: what led up to it, and what went on meanwhile.
const LEAD_MS = 60000;          // before it, when an alarm does not say (its leadMs)
const MAX_LEAD_MS = 60 * 60000;
const MAX_ASIDE = 400;
const MAX_ASIDE_PICTURES = 60;  // not counted in MAX_PICTURES, so armed zones keep theirs

/* deps: load() -> saved, save(data), log(text), now()
 *       takePictures(incident id, event id, [camera ids], { at, cause }): the host calls addPicture() for each, with null when
 *         one failed. at: when what it shows happened. cause: it set the alarm off, so it goes before all others
 *       finish(incident, part): send the report. part: true while the alarm is still going
 *       discard(incident id): nothing went off, so the pictures can go
 *       deletePicture(picture): it was only held
 *       isDetecting(entity id) -> true | false | null (not known), changedAt(entity id) -> ms or null
 * update(alarms): alarms with the report turned on: [{ id, name, on: true | false | null, phase: null | "pending" | "triggered",
 *       since, ends_at, armedAt: ms or null, hits, zones, camerasOf(zone id, sensor id) -> [ids],
 *       areaOf(zone id) -> name of its zone group or null, zoneOn(zone id) -> true | false | null,
 *       around(zone ids, [camera ids]) -> the other cameras near them, one picture each when the alarm is triggered; null: not wanted,
 *       leadMs: how long before the incident its other zones count,
 *       others: its other zones that detect something, like hits, with disarmed, disarmedZones: names of its disarmed zones,
 *       sirens: [{ id, name, on, uses: [{ delayMs, runs, why }] }] }]   uses: see alarmSirenPlan() in alarm-responses.js */
function createAlarmIncidents(deps) {
  const now = deps.now || Date.now;
  const saved = deps.load();
  const save = () => deps.save({ incidents: list() });
  const make = (cur, others) => createRecorder(deps, now, save, cur, others);
  let open = (saved?.incidents || [saved?.current]).filter(Boolean).map(cur => make(cur, cur.aside || []));   // current: before 0.05.36.78
  let next = make(null, []);   // follows the other zones until something goes off, and then records it
  const list = () => [...open, next].map(r => r.current()).filter(Boolean);

  function update(alarms) {
    const t = now(), owner = new Map();
    for (const a of alarms) { const r = open.find(r => r.owns(a.id)); if (r) owner.set(a.id, r); }
    const started = alarms.filter(a => a.phase && !owner.has(a.id));
    let idle = next;
    if (started.length) {
      let r = open.findLast(r => t - r.lastJoined() < TOGETHER_MS);
      if (!r) {
        r = next;
        idle = make(null, JSON.parse(JSON.stringify(next.others())));
      }
      for (const a of started) owner.set(a.id, r);
    }
    // Each recorder sees the alarms of other incidents as quiet. Object.create, because some of their values are worked out when read.
    for (const r of new Set([...open, next, idle])) {
      r.update(alarms.map(a => (!a.phase || owner.get(a.id) === r ? a : Object.create(a, { phase: { value: null } }))));
    }
    if (idle !== next) open.push(next);
    next = idle;
    open = open.filter(r => r.current());
  }

  function addPicture(incidentId, eventId, picture, camera) {
    const r = open.find(r => r.current()?.id === incidentId);
    if (r) r.addPicture(eventId, picture, camera);
    else if (picture && eventId === "held") deps.deletePicture?.(picture);
  }

  return { update, addPicture, open: list };
}

// Records one incident. cur: one that was going on before a restart, or null. others: what other zones detected until now.
function createRecorder(deps, now, save, cur, others) {

  function addEvent(kind, at, data) {
    if (cur.events.length >= MAX_EVENTS) { cur.dropped += 1; return null; }
    const event = { id: ++cur.lastEvent, kind, at, ...data };
    cur.events.push(event);
    return event;
  }
  const isDoor = type => ["door", "window"].includes(type);
  // When a sensor stopped, as it said itself. This may be noticed a little later.
  const endedAt = (id, since) => { const at = deps.changedAt?.(id); return at >= since && at <= now() ? at : now(); };

  // Asks for a picture from each of these cameras, unless one of it was kept within the gap. aside: for another zone.
  function takePictures(eventId, cameras, gap, aside = false, at = now()) {
    const t = now(), room = aside ? MAX_ASIDE_PICTURES - (cur.askedAside || 0) : MAX_PICTURES - cur.asked;
    const wanted = eventId ? [...new Set(cameras)].filter(c => !(t - cur.keptAt[c] < gap)).slice(0, Math.max(0, room)) : [];
    if (!wanted.length) return;
    for (const c of wanted) cur.cameraAt[c] = cur.keptAt[c] = t;
    if (aside) cur.askedAside = (cur.askedAside || 0) + wanted.length; else cur.asked += wanted.length;
    deps.takePictures(cur.id, eventId, wanted, { at, cause: !aside });
  }
  // One picture from each other camera nearby when an alarm goes off (D-066). They saw nothing, so this is not a picture of
  // a detection: one a moment later still gets its own.
  function takeAround(a, at) {
    const own = a.zones.flatMap(z => z.matches.flatMap(m => a.camerasOf(z.zone_raw_id, m.entity_id)));
    const cameras = (a.around?.(a.zones.map(z => z.zone_raw_id), own) || [])
      .filter(c => !cur.around?.includes(c) && !(now() - cur.keptAt[c] < CAMERA_GAP_MS)).slice(0, Math.max(0, MAX_PICTURES - cur.asked));
    const event = cameras.length && addEvent("around", at, {});
    if (!event) return;
    cur.around = [...(cur.around || []), ...cameras];
    for (const c of cameras) cur.cameraAt[c] = now();
    cur.asked += cameras.length;
    deps.takePictures(cur.id, event.id, cameras, { at });
  }
  // d: a detection that began, { type, cameras, back }
  function begin(d, eventId, aside) {
    if (isDoor(d.type)) cur.due.push({ at: now() + DOOR_MS, since: now(), event: eventId, cameras: d.cameras, aside });
    else takePictures(eventId, d.cameras, aside && !SHOWS.includes(d.type) ? ASIDE_GAP_MS : d.back ? BACK_GAP_MS : CAMERA_GAP_MS, aside, d.at);
  }
  // Keeps the last held picture of each camera from between these times.
  function keepHeld(d, eventId, from, to, aside) {
    for (const c of d.cameras || []) {
      const p = (cur.held[c] || []).findLast(x => x.at >= from && x.at <= to);
      if (!p || (aside ? (cur.askedAside || 0) >= MAX_ASIDE_PICTURES : cur.asked >= MAX_PICTURES)) continue;
      cur.held[c] = cur.held[c].filter(x => x !== p);
      cur.pictures.push({ ...p, event: eventId });
      cur.keptAt[c] = Math.max(cur.keptAt[c] || 0, p.at);
      if (aside) cur.askedAside = (cur.askedAside || 0) + 1; else cur.asked += 1;
    }
  }
  const followed = (d, aside) => (aside ? SHOWS.includes(d.type) : !isDoor(d.type));
  const end = (d, eventId, at, aside) => { if (followed(d, aside) && eventId) keepHeld(d, eventId, d.since + 5000, at - SEEN_BEFORE_END_MS, aside); };

  // Doors that opened a moment ago, pictures to hold, and the one a minute.
  function pictureRound() {
    const t = now();
    for (const x of cur.due.filter(x => x.at <= t)) takePictures(x.event, x.cameras.filter(c => !(cur.keptAt[c] >= x.since)), 0, x.aside);
    cur.due = cur.due.filter(x => x.at > t);
    const going = [
      ...Object.values(cur.detecting).filter(d => d.on).map(d => [d, d.event, false]),
      ...others.filter(o => o.on && o.cameras).map(o => [o, o.id, true]),
    ].filter(([d, eventId, aside]) => followed(d, aside) && eventId && t - d.since < SEEN_FOR_MS);
    for (const [d, eventId, aside] of going) {
      const due = Math.floor((t - d.since) / STILL_MS);
      if (due > (d.stills || 0) && (cur.askedStill || 0) < MAX_STILL_PICTURES) {
        d.stills = due;
        const before = cur.pictures.length;
        // Several sensors of one camera: still one a minute.
        keepHeld({ cameras: d.cameras.filter(c => !(t - cur.keptAt[c] < STILL_MS - 15000)) }, eventId, d.since, t, aside);
        cur.askedStill = (cur.askedStill || 0) + cur.pictures.length - before;
      }
      const every = t - d.since < SEEN_FAST_FOR_MS ? SEEN_MS : SEEN_SLOW_MS;
      for (const c of d.cameras) {
        if (t - cur.cameraAt[c] < every) continue;
        cur.cameraAt[c] = t;
        deps.takePictures(cur.id, "held", [c], {});
      }
    }
  }
  function dropHeld() {
    for (const p of Object.values(cur.held).flat()) deps.deletePicture?.(p);
    cur.held = {};
  }

  /* What the other zones detect, also before anything went off: [{ id, entity, alarms, type, name, zone, disarmed, at,
   * until, on, since }]. Each time a sensor detects something is an entry of its own. An incident keeps a copy of what belongs to it in cur.aside. */
  const leadOf = a => a.leadMs ?? LEAD_MS;
  let lastOther = others.reduce((n, o) => Math.max(n, Number(o.id.slice(1))), 0);
  function noteOthers(alarms) {
    const t = now(), found = new Map();
    const causes = new Set(alarms.filter(a => a.phase).flatMap(a => a.hits).flatMap(z => z.matches.map(m => m.entity_id)));
    for (const a of alarms) for (const zone of a.others || []) for (const m of zone.matches) {
      if (causes.has(m.entity_id)) continue;
      // It set the alarm off and has not changed since: its zone was disarmed while it was still detecting.
      if (cur?.detecting[m.entity_id]?.at >= (Date.parse(m.last_changed) || t)) continue;
      if (!found.has(m.entity_id)) found.set(m.entity_id, { m, zone, alarms: [] });
      found.get(m.entity_id).alarms.push(a);
    }
    for (const [entity, f] of found) {
      const last = others.findLast(o => o.entity === entity);
      if (last?.on) {
        last.disarmed = !!f.zone.disarmed;
        last.alarms = [...new Set([...last.alarms, ...f.alarms.map(a => a.id)])];
        continue;
      }
      const changed = Date.parse(f.m.last_changed) || t;
      others.push({
        id: `a${++lastOther}`, entity, alarms: f.alarms.map(a => a.id), type: f.m.type, name: f.m.name || entity, zone: f.zone.zone_name, zoneId: f.zone.zone_raw_id,
        area: f.alarms[0].areaOf?.(f.zone.zone_raw_id) || f.zone.zone_name, disarmed: !!f.zone.disarmed,
        at: changed > (last?.until || 0) && changed <= t ? changed : t, back: !!last && t - last.until < BACK_MS, on: true,
      });
    }
    for (const o of others) {
      if (!o.on || found.has(o.entity)) continue;
      const became = causes.has(o.entity);   // its zone was armed meanwhile: it goes on as a cause
      if (!became && deps.isDetecting?.(o.entity) === null) continue;   // unavailable for a moment
      o.on = false;
      o.until = became ? t : endedAt(o.entity, o.at);
      if (became) o.became = true;
      else if (cur && o.cameras) end(o, o.id, o.until, true);
    }
    const lead = Math.min(MAX_LEAD_MS, Math.max(...alarms.map(leadOf), ...Object.values(cur?.alarms || {}).map(leadOf), 0));
    const since = (cur ? cur.started : t) - lead;
    others = others.filter(o => o.on || o.until >= since).slice(-MAX_ASIDE);
  }
  function keepOthers(alarms) {
    const since = o => cur.started - Math.max(...o.alarms.filter(id => cur.alarms[id]).map(id => leadOf(cur.alarms[id])));
    // Something that was on before and still is, such as a door left open all day, is not news.
    const mine = others.filter(o => o.alarms.some(id => cur.alarms[id]) && (o.at >= since(o) || o.until >= since(o)));
    // A picture when each begins, and of what was already going on when the alarm went off.
    for (const o of mine) {
      if (!o.on || o.cameras) continue;
      o.cameras = alarms.find(a => o.alarms.includes(a.id))?.camerasOf?.(o.zoneId, o.entity) || [];
      o.since = now();
      begin(o, o.id, true);
    }
    cur.aside = mine.slice(-MAX_ASIDE).map(o => ({ ...o }));
  }

  // What HA did with the sirens: "set" to sound, "skipped" by their "Only run" choice, or still "waiting" for their delay.
  function checkSirens(rec, sirens) {
    if (Array.isArray(rec.sirens)) rec.sirens = Object.fromEntries(rec.sirens.map(name => [name, { name, result: "set" }]));   // before 0.05.36.51
    rec.sirens ||= {};
    // Triggered by something that runs no actions (D-129): what starts them later starts their delays too.
    if (!sirens.length) rec.noSirens = true;
    else if (rec.noSirens) { rec.actsAt = now(); delete rec.noSirens; }
    for (const s of sirens) {
      const r = rec.sirens[s.id] ||= { name: s.name, result: "waiting", done: [] };
      if (r.result === "set") continue;
      (s.uses || []).forEach((use, i) => {
        if (r.done.includes(i) || now() - (rec.actsAt || rec.triggeredAt) < use.delayMs) return;
        r.done.push(i);
        if (r.result === "set") return;
        r.result = use.runs === false ? "skipped" : "set";
        r.why = use.why;
      });
    }
  }

  // An alarm that has been quiet for long enough is done with this incident, also when others in it go on.
  const left = rec => !!rec.quietAt && now() - rec.quietAt >= QUIET_MS;
  const owns = id => !!cur?.alarms[id] && !left(cur.alarms[id]);

  function update(alarms) {
    const active = alarms.filter(a => a.phase);
    const t = now(), before = JSON.stringify(cur);
    if (cur) { cur.keptAt ||= {}; cur.held ||= {}; cur.due ||= []; }   // from before 0.05.36.57
    noteOthers(alarms);
    if (!cur && !active.length) return;
    if (!cur) {
      cur = { id: `${t}`, started: t, triggeredAt: null, endedAt: null, quietSince: null, part: false, alarms: {}, events: [], lastEvent: 0, dropped: 0, pictures: [], asked: 0, cameraAt: {}, keptAt: {}, held: {}, due: [], detecting: {}, sirens: {}, home: deps.home?.() ?? null };
      deps.log(`Incident started: ${active.map(a => a.name).join(", ")}`);
    }
    const byId = new Map(alarms.map(a => [a.id, a]));

    for (const a of active) {
      if (cur.alarms[a.id]) continue;
      cur.lastJoined = t;
      cur.alarms[a.id] = { name: a.name, phase: null, on: true, triggered: false, leadMs: a.leadMs };
      if (a.armedAt) addEvent("armed", a.armedAt, { alarm: a.id, name: a.name });
    }

    // What is detected, in every alarm of the incident, each sensor once.
    const seen = {};
    for (const a of active) for (const zone of a.hits) for (const m of zone.matches) {
      (seen[m.entity_id] ||= { ...m, zones: new Map(), alarm: a, armedAt: a.armedAt || 0 }).zones.set(zone.zone_raw_id, zone.zone_name);
    }
    const delays = active.filter(a => a.phase === "pending" && cur.alarms[a.id].phase === null);
    for (const [id, m] of Object.entries(seen)) {
      const last = cur.detecting[id];
      if (last && (last.on || !last.stopped)) {   // not stopped: it was unavailable, or its zone was disarmed, for a while
        Object.assign(last, { on: true, at: t });
        continue;
      }
      // It may have been on for hours before it counted, such as a door that was open when the alarm was armed.
      const changed = Date.parse(m.last_changed) || t;
      const at = changed >= Math.max(m.armedAt, t - 60000) && changed <= t ? changed : t;
      const zoneIds = [...m.zones.keys()], zone = [...m.zones.values()].join(", ");
      const event = addEvent("detected", at, { type: m.type, name: m.name || id, zone, entity: id, area: m.alarm.areaOf?.(zoneIds[0]) || zone });
      if (event && delays.length) event.delay_s = Math.round((delays[0].ends_at - delays[0].since) / 1000);
      const back = !!last && t - last.at < BACK_MS;
      const d = cur.detecting[id] = { on: true, at: t, since: t, back, type: m.type, name: m.name || id, entity: id, zone, cameras: [...new Set(zoneIds.flatMap(z => m.alarm.camerasOf(z, id)))], event: event?.id, stopped: null };
      begin({ ...d, at }, d.event, false);
    }
    for (const [id, d] of Object.entries(cur.detecting)) {
      if (seen[id]) continue;
      d.on = false;
      // A sensor in a zone that was just disarmed may still be detecting.
      if (d.stopped || !d.since || deps.isDetecting?.(id) !== false) continue;
      const at = endedAt(id, d.since);
      d.stopped = addEvent("stopped", at, { of: d.event, type: d.type, name: d.name, zone: d.zone, entity: id, area: cur.events.find(e => e.id === d.event)?.area })?.id || -1;
      d.at = t;
      end(d, d.event, at, false);
    }

    for (const [id, rec] of Object.entries(cur.alarms)) {
      if (left(rec)) continue;
      const a = byId.get(id);
      const phase = a?.phase || null;   // an alarm that was deleted, or no longer reports, is over
      if (phase) rec.quietAt = null; else rec.quietAt ||= t;
      if (phase === "triggered" && rec.phase !== "triggered") {
        const again = rec.triggered;
        if (!again) rec.disarmedZones = a.disarmedZones || [];
        rec.triggered = true;
        cur.triggeredAt ||= a.since || t;
        const delayed = rec.phase === "pending";
        const event = addEvent("triggered", a.since || t, { alarm: id, name: a.name, after_delay: delayed });
        // Without a delay, the detection that set it off has just had its picture.
        if (delayed) takePictures(event?.id, a.zones.flatMap(z => z.matches.flatMap(m => a.camerasOf(z.zone_raw_id, m.entity_id))), TRIGGER_GAP_MS);
        if (!again) takeAround(a, a.since || t);
        rec.triggeredAt = a.since || t;
        for (const r of Object.values(rec.sirens || {})) if (r.done) r.done = [];
      }
      if (phase === "triggered") { rec.zones = Object.fromEntries(a.zones.map(z => [z.zone_raw_id, z.zone_name])); checkSirens(rec, a.sirens); }
      if (!phase && rec.phase && a?.on !== false) {
        const zones = Object.keys(rec.zones || {});
        const disarmed = !!a?.zoneOn && zones.length > 0 && zones.every(z => a.zoneOn(z) === false);
        addEvent("cleared", t, { alarm: id, name: rec.name, why: !a ? "" : disarmed ? "zone_disarmed" : "nothing_detected", ...(disarmed && { zones: Object.values(rec.zones) }) });
      }
      if (rec.on && a?.on === false) addEvent("disarmed", t, { alarm: id, name: rec.name });
      if (a && a.on !== null) rec.on = a.on;
      rec.phase = phase;
      for (const s of a?.sirens || []) {
        const was = cur.sirens[s.id];
        if (was === undefined) cur.sirens[s.id] = { on: s.on, ours: false };   // sounding before this began: not ours
        else if (s.on !== was.on && (s.on || was.ours)) {
          addEvent(s.on ? "siren_on" : "siren_off", t, { name: s.name });
          cur.sirens[s.id] = { on: s.on, ours: s.on };
        } else was.on = s.on;
      }
    }

    pictureRound();
    keepOthers(alarms);   // after the causes, which come first for pictures
    const recs = Object.values(cur.alarms);
    if (recs.some(r => r.phase)) {
      cur.quietSince = null;
      if (cur.triggeredAt && !cur.part && t - cur.triggeredAt >= PART_MS) {
        cur.part = true;
        deps.finish(JSON.parse(JSON.stringify(cur)), true);
      }
    } else {
      cur.quietSince ||= t;
      if (!cur.triggeredAt) {
        deps.log("Incident dropped: disarmed before the alarm went off");
        deps.discard(cur.id);
        cur = null;
      } else if (t - cur.quietSince >= (recs.every(r => !r.on || left(r)) ? DISARMED_MS : QUIET_MS)) {
        cur.endedAt = cur.quietSince;
        // Still detected when it is over, such as a person who disarmed it.
        for (const d of Object.values(cur.detecting)) if (!d.stopped && !isDoor(d.type) && d.event) keepHeld(d, d.event, d.since + 5000, d.at, false);
        for (const o of others) if (o.on && o.cameras && followed(o, true)) keepHeld(o, o.id, o.since + 5000, t, true);
        dropHeld();
        const done = cur;
        cur = null;
        deps.log(`Incident over: ${Object.values(done.alarms).map(r => r.name).join(", ")}`);
        deps.finish(done, false);
      }
    }
    if (JSON.stringify(cur) !== before) save();
  }

  // eventId: as given to takePictures(), "held" for one that is only held. picture: { entity_id, name, at, file, media_id, ... } or null when `camera` did not answer
  function addPicture(eventId, picture, camera) {
    if (eventId === "held") {
      if (!picture) return;
      const held = [...(cur.held[picture.entity_id] || []), picture].sort((a, b) => a.at - b.at);
      while (held.length > HOLD) deps.deletePicture?.(held.shift());
      cur.held[picture.entity_id] = held;
    } else if (picture) cur.pictures.push({ ...picture, event: eventId });
    else {
      if (!String(eventId).startsWith("a")) cur.asked -= 1;
      if (camera) delete cur.keptAt[camera];   // so that the next detection may try again at once
    }
    save();
  }

  return { update, addPicture, owns, current: () => cur, others: () => others, lastJoined: () => cur.lastJoined || cur.started };
}

module.exports = { createAlarmIncidents, QUIET_MS, DISARMED_MS, PART_MS, MAX_PICTURES };
