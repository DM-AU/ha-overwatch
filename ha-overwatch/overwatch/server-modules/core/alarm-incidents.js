/* HA Overwatch server: records what happens from an alarm being set off until it is over, for the report (D-054).
 * Alarms that go off together, or shortly after each other, share one incident, because arming one alarm often arms others.
 * createAlarmIncidents() has no I/O of its own, so scripts/test-alarm-incidents.js can run it without HA. The rest is in
 * incident-reports.js. */

const QUIET_MS = 120000;        // not disarmed: over once nothing has gone off for this long
const DISARMED_MS = 10000;      // disarmed: over almost at once, but sirens still have to stop and pictures arrive
const PART_MS = 15 * 60000;     // still going after this long: send what there is
const REPEAT_MS = 30000;        // the same sensor clearing and detecting again within this is one detection
const CAMERA_GAP_MS = 20000;
const TRIGGER_GAP_MS = 5000;    // the moment it goes off gets its own picture, unless one was only just taken
const MAX_PICTURES = 12;
const MAX_EVENTS = 200;

/* deps: load() -> saved, save(data), log(text), now()
 *       takePictures(incident id, event id, [camera ids]): the host calls addPicture() for each, with null when one failed
 *       finish(incident, part): send the report. part: true while the alarm is still going
 *       discard(incident id): nothing went off, so the pictures can go
 * update(alarms): alarms with the report turned on: [{ id, name, on: true | false | null, phase: null | "pending" | "triggered",
 *       since, ends_at, armedAt: ms or null, hits, zones, camerasOf(zone id) -> [ids], sirens: [{ id, name, on }] }] */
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

  function takePictures(event, cameras, gap) {
    if (!event) return;
    const t = now();
    const wanted = cameras.filter(c => !(t - cur.cameraAt[c] < gap)).slice(0, MAX_PICTURES - cur.asked);
    if (!wanted.length) return;
    for (const c of wanted) cur.cameraAt[c] = t;
    cur.asked += wanted.length;
    deps.takePictures(cur.id, event.id, wanted);
  }

  function update(alarms) {
    const active = alarms.filter(a => a.phase);
    if (!cur && !active.length) return;
    const t = now(), before = JSON.stringify(cur);
    if (!cur) {
      cur = { id: `${t}`, started: t, triggeredAt: null, endedAt: null, quietSince: null, part: false, alarms: {}, events: [], lastEvent: 0, dropped: 0, pictures: [], asked: 0, cameraAt: {}, detecting: {}, sirens: {} };
      deps.log(`Incident started: ${active.map(a => a.name).join(", ")}`);
    }
    const byId = new Map(alarms.map(a => [a.id, a]));

    for (const a of active) {
      if (cur.alarms[a.id]) continue;
      cur.alarms[a.id] = { name: a.name, phase: null, on: true, triggered: false };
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
      cur.detecting[id] = { on: true, at: t };
      if (last && (last.on || t - last.at < REPEAT_MS)) continue;
      // It may have been on for hours before it counted, such as a door that was open when the alarm was armed.
      const changed = Date.parse(m.last_changed) || t;
      const at = changed >= Math.max(m.armedAt, t - 60000) && changed <= t ? changed : t;
      const event = addEvent("detected", at, { type: m.type, name: m.name || id, zone: [...m.zones.values()].join(", ") });
      if (event && delays.length) event.delay_s = Math.round((delays[0].ends_at - delays[0].since) / 1000);
      takePictures(event, [...m.zones.keys()].flatMap(z => m.alarm.camerasOf(z)), CAMERA_GAP_MS);
    }
    for (const [id, d] of Object.entries(cur.detecting)) if (d.on && !seen[id]) cur.detecting[id] = { on: false, at: t };

    for (const [id, rec] of Object.entries(cur.alarms)) {
      const a = byId.get(id);
      const phase = a?.phase || null;   // an alarm that was deleted, or no longer reports, is over
      if (phase === "triggered" && rec.phase !== "triggered") {
        rec.triggered = true;
        cur.triggeredAt ||= a.since || t;
        const event = addEvent("triggered", a.since || t, { alarm: id, name: a.name, after_delay: rec.phase === "pending" });
        takePictures(event, a.zones.flatMap(z => a.camerasOf(z.zone_raw_id)), TRIGGER_GAP_MS);
        rec.sirens = a.sirens.map(s => s.name);
      }
      if (!phase && rec.phase && a?.on !== false) addEvent("cleared", t, { alarm: id, name: rec.name });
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
    else cur.asked -= 1;
    save();
  }

  return { update, addPicture, current: () => cur };
}

module.exports = { createAlarmIncidents, QUIET_MS, DISARMED_MS, PART_MS, MAX_PICTURES };
