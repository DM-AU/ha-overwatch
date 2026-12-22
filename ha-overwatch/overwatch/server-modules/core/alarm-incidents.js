/* HA Overwatch server: records what happens from an alarm being set off until it is over, for the report (D-054).
 * Alarms that go off together, or shortly after each other, share one incident, because arming one alarm often arms others.
 * createAlarmIncidents() has no I/O of its own, so scripts/test-alarm-incidents.js can run it without HA. The rest is in
 * incident-reports.js. */

const QUIET_MS = 120000;        // not disarmed: over once nothing has gone off for this long
const DISARMED_MS = 10000;      // disarmed: over almost at once, but sirens still have to stop and pictures arrive
const PART_MS = 15 * 60000;     // still going after this long: send what there is
const REPEAT_MS = 10000;        // the same sensor clearing and detecting again within this is one detection
/* Pictures are taken when something is detected, when that ends, and once a minute while it goes on (the owner: crucial
 * moments only). The other limits only protect something: the gap keeps cameras from refusing (UniFi Protect answers 429
 * when asked too often), and the numbers keep a stuck sensor from filling the disk. */
const STILL_MS = 60000;
const BACK_MS = 60000;           // a sensor that comes back within this is nothing new
const BACK_GAP_MS = 30000;       // ... so its camera only takes a picture this long after its last one
const CAMERA_GAP_MS = 8000;
const TRIGGER_GAP_MS = 5000;    // the moment it goes off and the end of a detection
const MAX_PICTURES = 200;
const MAX_STILL_PICTURES = 100;
const MAX_EVENTS = 1000;
// Detections in the alarm's other zones, such as disarmed ones: what led up to it, and what went on meanwhile.
const LEAD_MS = 60000;          // before it, when an alarm does not say (its leadMs)
const MAX_LEAD_MS = 60 * 60000;
const ASIDE_REPEAT_MS = 60000;  // one line for a sensor that keeps coming back within this
const MAX_ASIDE = 200;
const MAX_ASIDE_PICTURES = 60;  // not counted in MAX_PICTURES, so armed zones keep theirs

/* deps: load() -> saved, save(data), log(text), now()
 *       takePictures(incident id, event id, [camera ids]): the host calls addPicture() for each, with null when one failed
 *       finish(incident, part): send the report. part: true while the alarm is still going
 *       discard(incident id): nothing went off, so the pictures can go
 *       isDetecting(entity id) -> true | false | null (not known)
 * update(alarms): alarms with the report turned on: [{ id, name, on: true | false | null, phase: null | "pending" | "triggered",
 *       since, ends_at, armedAt: ms or null, hits, zones, camerasOf(zone id, sensor id) -> [ids],
 *       areaOf(zone id) -> name of its zone group or null, zoneOn(zone id) -> true | false | null,
 *       leadMs: how long before the incident its other zones count,
 *       others: its other zones that detect something, like hits, with disarmed, disarmedZones: names of its disarmed zones,
 *       sirens: [{ id, name, on, uses: [{ delayMs, runs, why }] }] }]   uses: see alarmSirenPlan() in alarm-responses.js */
function createAlarmIncidents(deps) {
  const now = deps.now || Date.now;
  let cur = deps.load()?.current || null;
  const save = () => deps.save({ current: cur });

  function addEvent(kind, at, data) {
    if (cur.events.length >= MAX_EVENTS) { cur.dropped += 1; return null; }
    const event = { id: ++cur.lastEvent, kind, at, ...data };
    cur.events.push(event);
    return event;
  }

  const camerasFor = (cameras, gap, room) => [...new Set(cameras)].filter(c => !(now() - cur.cameraAt[c] < gap)).slice(0, Math.max(0, room));

  function takePictures(event, cameras, gap) {
    if (!event) return;
    const t = now();
    const wanted = camerasFor(cameras, gap, MAX_PICTURES - cur.asked);
    if (!wanted.length) return;
    for (const c of wanted) cur.cameraAt[c] = t;
    cur.asked += wanted.length;
    deps.takePictures(cur.id, event.id, wanted);
  }

  // A sensor that goes on detecting: a picture a minute. A door that stays open shows nothing new.
  function stillDetecting(d, camerasOf) {
    const t = now(), due = Math.floor((t - d.since) / STILL_MS);
    if (["door", "window"].includes(d.type) || due <= d.stills) return;
    d.stills = due;
    const gap = STILL_MS - 10000;   // several sensors of one camera: still one a minute
    const cameras = camerasFor(d.zoneIds.flatMap(z => camerasOf(z, d.entity)), gap, Math.min(MAX_STILL_PICTURES - (cur.askedStill || 0), MAX_PICTURES - cur.asked));
    if (!cameras.length) return;
    cur.askedStill = (cur.askedStill || 0) + cameras.length;
    takePictures(addEvent("still", t, { of: d.event, type: d.type, name: d.name, zone: d.zone }), cameras, gap);
  }

  /* What the other zones detect, also before anything went off: [{ id, entity, alarms, type, name, zone, disarmed, at,
   * until, on, times }]. An incident keeps a copy of what belongs to it in cur.aside. */
  const leadOf = a => a.leadMs ?? LEAD_MS;
  let others = cur?.aside || [];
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
    const started = new Set();
    for (const [entity, f] of found) {
      const last = others.findLast(o => o.entity === entity);
      if (last && (last.on || (t - last.until < ASIDE_REPEAT_MS && last.disarmed === !!f.zone.disarmed))) {
        last.disarmed = !!f.zone.disarmed;
        if (!last.on) { last.times += 1; delete last.until; started.add(last.id); }
        last.on = true;
        last.alarms = [...new Set([...last.alarms, ...f.alarms.map(a => a.id)])];
        continue;
      }
      const changed = Date.parse(f.m.last_changed) || t;
      const other = { id: `a${++lastOther}`, entity, alarms: f.alarms.map(a => a.id), type: f.m.type, name: f.m.name || entity, zone: f.zone.zone_name, zoneId: f.zone.zone_raw_id, area: f.alarms[0].areaOf?.(f.zone.zone_raw_id) || f.zone.zone_name, disarmed: !!f.zone.disarmed, at: !last && changed <= t ? changed : t, on: true, times: 1 };
      others.push(other);
      started.add(other.id);
    }
    for (const o of others) {
      if (!o.on || found.has(o.entity)) continue;
      o.on = false;
      o.until = t;
      if (causes.has(o.entity)) o.became = true;   // its zone was armed meanwhile: it goes on as a cause
    }
    const lead = Math.min(MAX_LEAD_MS, Math.max(...alarms.map(leadOf), ...Object.values(cur?.alarms || {}).map(leadOf), 0));
    const since = (cur ? cur.started : t) - lead;
    others = others.filter(o => o.on || o.until >= since).slice(-MAX_ASIDE);
    return started;
  }
  function keepOthers(alarms, started) {
    const since = o => cur.started - Math.max(...o.alarms.filter(id => cur.alarms[id]).map(id => leadOf(cur.alarms[id])));
    // Something that was on before and still is, such as a door left open all day, is not news.
    const mine = others.filter(o => o.alarms.some(id => cur.alarms[id]) && (o.at >= since(o) || o.until >= since(o)));
    cur.aside = mine.slice(-MAX_ASIDE).map(o => ({ ...o }));
    // A picture when each begins, and of what was already going on when the alarm went off.
    const first = !cur.asideSeen;
    cur.asideSeen = true;
    for (const o of cur.aside) {
      if (!o.on || !(first || started.has(o.id))) continue;
      const camerasOf = alarms.find(a => o.alarms.includes(a.id))?.camerasOf;
      const cameras = camerasFor(camerasOf?.(o.zoneId, o.entity) || [], o.times > 1 ? BACK_GAP_MS : CAMERA_GAP_MS, MAX_ASIDE_PICTURES - (cur.askedAside || 0));
      if (!cameras.length) continue;
      for (const c of cameras) cur.cameraAt[c] = now();
      cur.askedAside = (cur.askedAside || 0) + cameras.length;
      deps.takePictures(cur.id, o.id, cameras);
    }
  }

  // What HA did with the sirens: "set" to sound, "skipped" by their "Only run" choice, or still "waiting" for their delay.
  function checkSirens(rec, sirens) {
    if (Array.isArray(rec.sirens)) rec.sirens = Object.fromEntries(rec.sirens.map(name => [name, { name, result: "set" }]));   // before 0.05.36.51
    rec.sirens ||= {};
    for (const s of sirens) {
      const r = rec.sirens[s.id] ||= { name: s.name, result: "waiting", done: [] };
      if (r.result === "set") continue;
      (s.uses || []).forEach((use, i) => {
        if (r.done.includes(i) || now() - rec.triggeredAt < use.delayMs) return;
        r.done.push(i);
        if (r.result === "set") return;
        r.result = use.runs === false ? "skipped" : "set";
        r.why = use.why;
      });
    }
  }

  function update(alarms) {
    const active = alarms.filter(a => a.phase);
    const started = noteOthers(alarms);
    if (!cur && !active.length) return;
    const t = now(), before = JSON.stringify(cur);
    if (!cur) {
      cur = { id: `${t}`, started: t, triggeredAt: null, endedAt: null, quietSince: null, part: false, alarms: {}, events: [], lastEvent: 0, dropped: 0, pictures: [], asked: 0, cameraAt: {}, detecting: {}, sirens: {} };
      deps.log(`Incident started: ${active.map(a => a.name).join(", ")}`);
    }
    const byId = new Map(alarms.map(a => [a.id, a]));

    for (const a of active) {
      if (cur.alarms[a.id]) continue;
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
      if (last && (last.on || t - last.at < REPEAT_MS)) {
        const stopped = !last.on && cur.events.find(e => e.id === last.stopped);
        if (stopped) stopped.kind = "still";   // it had not really stopped
        Object.assign(last, { on: true, at: t, stopped: null });
        if (last.since) stillDetecting(last, m.alarm.camerasOf);
        continue;
      }
      // It may have been on for hours before it counted, such as a door that was open when the alarm was armed.
      const changed = Date.parse(m.last_changed) || t;
      const at = changed >= Math.max(m.armedAt, t - 60000) && changed <= t ? changed : t;
      const zoneIds = [...m.zones.keys()], zone = [...m.zones.values()].join(", ");
      const event = addEvent("detected", at, { type: m.type, name: m.name || id, zone, entity: id, area: m.alarm.areaOf?.(zoneIds[0]) || zone });
      if (event && delays.length) event.delay_s = Math.round((delays[0].ends_at - delays[0].since) / 1000);
      const back = !!last && t - last.at < BACK_MS;
      cur.detecting[id] = { on: true, at: t, since: t, back, stills: 0, type: m.type, name: m.name || id, entity: id, zone, zoneIds, alarm: m.alarm.id, event: event?.id };
      takePictures(event, zoneIds.flatMap(z => m.alarm.camerasOf(z, id)), back ? BACK_GAP_MS : CAMERA_GAP_MS);
    }
    for (const [id, d] of Object.entries(cur.detecting)) {
      if (!d.on || seen[id]) continue;
      Object.assign(d, { on: false, at: t });
      // A sensor in a zone that was just disarmed may still be detecting.
      if (!d.since || deps.isDetecting?.(id) !== false) continue;
      const event = addEvent("stopped", t, { of: d.event, type: d.type, name: d.name, zone: d.zone });
      d.stopped = event?.id;
      takePictures(event, d.zoneIds.flatMap(z => byId.get(d.alarm)?.camerasOf(z, id) || []), d.back ? BACK_GAP_MS : TRIGGER_GAP_MS);
    }

    for (const [id, rec] of Object.entries(cur.alarms)) {
      const a = byId.get(id);
      const phase = a?.phase || null;   // an alarm that was deleted, or no longer reports, is over
      if (phase === "triggered" && rec.phase !== "triggered") {
        if (!rec.triggered) rec.disarmedZones = a.disarmedZones || [];
        rec.triggered = true;
        cur.triggeredAt ||= a.since || t;
        const event = addEvent("triggered", a.since || t, { alarm: id, name: a.name, after_delay: rec.phase === "pending" });
        takePictures(event, a.zones.flatMap(z => z.matches.flatMap(m => a.camerasOf(z.zone_raw_id, m.entity_id))), TRIGGER_GAP_MS);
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

    keepOthers(alarms, started);   // after the causes, which come first for pictures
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
      } else if (t - cur.quietSince >= (recs.every(r => !r.on) ? DISARMED_MS : QUIET_MS)) {
        cur.endedAt = cur.quietSince;
        const done = cur;
        cur = null;
        deps.log(`Incident over: ${Object.values(done.alarms).map(r => r.name).join(", ")}`);
        deps.finish(done, false);
      }
    }
    if (JSON.stringify(cur) !== before) save();
  }

  // picture: { name, at, file, media_id, ... } or null when the camera did not answer
  function addPicture(incidentId, eventId, picture) {
    if (cur?.id !== incidentId) return;
    if (picture) cur.pictures.push({ ...picture, event: eventId });
    else if (!String(eventId).startsWith("a")) cur.asked -= 1;
    save();
  }

  return { update, addPicture, current: () => cur };
}

module.exports = { createAlarmIncidents, QUIET_MS, DISARMED_MS, PART_MS, MAX_PICTURES };
