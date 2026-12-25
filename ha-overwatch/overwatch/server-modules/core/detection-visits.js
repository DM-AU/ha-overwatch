/* HA Overwatch server: detections that are reported without being an alarm (D-076), such as an animal in a zone. No I/O of
 * its own, so scripts/test-detection-reports.js can run it without HA. detection-reports.js feeds it and sends.
 *
 * Everything seen until nothing has been seen for a while is one visit. Each person has visits of their own for each alarm,
 * and what one alarm is already telling someone about, another alarm does not tell them again. */

const TYPES = ["person", "animal", "motion", "door", "window", "vehicle", "smoke", "gas", "sound"];
const PART_MS = 15 * 60000;      // still going after this long: email what there is so far
const NEW_MS = 120000;           // a sensor that changed longer ago was on before it counted, such as when a setting was saved
const STILL_MS = 60000;          // a picture this often while something is seen
const MAX_STILLS = 2;            // ... for each detection
const NO_STILLS = ["door", "window", "sound"];   // a door that stays open shows nothing new
const KINDS_SEEN = ["person", "animal", "vehicle"];
const MAX_EVENTS = 200;

const list = x => (Array.isArray(x) ? x : []).map(String);
const targets = x => [...new Set(list(x).filter(t => /^notify\.[a-z0-9_]+$/.test(t)))];

/* An alarm's `detection_reports` setting made safe to use:
 * { armed: [types reported while the zone is Armed], disarmed: [types while it is Disarmed], phones, emails: [notify targets],
 *   gap_min, night: only at night, entity and entity_state: only while it is on or off,
 *   people: [person entities], people_state: "home" or "away", people_match: "any" or "all" }
 * A type that sets the alarm off while Armed is not reported then as well. */
function cleanDetectionReports(alarm) {
  const r = alarm.detection_reports || {}, alarms = alarm.trigger_filters || alarm.filters || {}, gap = Math.round(Number(r.gap_min));
  const setsOff = t => (t === "sound" ? alarms.sound === true : !["false", "0", "off", "no"].includes(String(alarms[t]).toLowerCase()));
  return {
    armed: TYPES.filter(t => list(r.armed).includes(t) && !setsOff(t)),
    disarmed: TYPES.filter(t => list(r.disarmed).includes(t)),
    phones: targets(r.phones), emails: targets(r.emails),
    gap_min: gap >= 1 && gap <= 60 ? gap : 5,
    night: r.night === true,
    entity: String(r.entity || ""), entity_state: r.entity_state === "off" ? "off" : "on",
    people: list(r.people).filter(id => id.startsWith("person.")),
    people_state: r.people_state === "home" ? "home" : "away", people_match: r.people_match === "all" ? "all" : "any",
  };
}

// Whether every limit that is set holds now. One that Home Assistant cannot tell, such as an unavailable toggle, does not.
function limitsHold(settings, states) {
  const state = id => states[id]?.state;
  if (settings.night && state("sun.sun") !== "below_horizon") return false;
  if (settings.entity && state(settings.entity) !== settings.entity_state) return false;
  if (!settings.people.length) return true;
  const fits = id => {
    const s = state(id);
    return !!s && !["unknown", "unavailable"].includes(s) && (s === "home") === (settings.people_state === "home");
  };
  return settings.people_match === "all" ? settings.people.every(fits) : settings.people.some(fits);
}

/* deps: load() -> saved, save(data), now(), isDetecting(entity id) -> true | false | null (not known), changedAt(entity id) -> ms or null
 * update(alarms): [{ id, name, phones, emails, gapMs, allowed: its limits hold,
 *     active: [{ entity, type, name, zoneId, zone, armed, at: when it last changed, report: this is to be reported }] }]
 * Returns what to do now:
 *   alerts: [{ targets, name, tag, quiet, events }]   events: the newest first; quiet: only update what the phone shows
 *   emails: [{ targets, id, name, events, started, ended, part }]   part: it is still going
 *   over: the visits that ended, by email or by phone
 *   pictures: [{ key, entity, zoneId, at, first: the detection has just started, alarms: [ids] }]   key: the event's, so an email finds them
 * An event has `also`: [{ type, name, at }], what was detected in its zone at the same time but is not reported. A camera that
 * takes someone for an animal often reports a person too. */
function createDetectionVisits(deps) {
  const now = deps.now || Date.now;
  const saved = deps.load() || {};
  const on = new Set(saved.on || []);              // sensors whose present detection has been dealt with
  let visits = saved.visits || [];
  let lastId = saved.lastId || 0;

  function update(alarms) {
    const t = now(), before = JSON.stringify([visits, [...on]]);
    const alerts = [], emails = [], over = [], pictures = new Map();
    const alarmOf = v => alarms.find(a => a.id === v.alarm);
    visits = visits.filter(v => alarmOf(v)?.[v.kind].includes(v.target));   // turned off meanwhile

    for (const v of visits) for (const e of v.events) {
      if (e.until) continue;
      const seen = deps.isDetecting(e.entity);
      if (seen) v.lastSeen = t;
      else if (seen === false) {
        const at = deps.changedAt?.(e.entity);
        e.until = at >= e.at && at <= t ? at : t;
        v.lastSeen = Math.max(v.lastSeen, e.until);
      }
    }
    for (const id of on) if (deps.isDetecting(id) === false) on.delete(id);

    const isOver = v => t - v.lastSeen >= alarmOf(v).gapMs;
    const finish = (v, part) => {
      if (v.kind !== "emails") return;
      const ended = v.events.every(e => e.until) ? Math.max(...v.events.map(e => e.until)) : v.lastSeen;
      emails.push({ ...v, started: Math.min(...v.events.map(e => e.at)), part, ended: part ? null : ended });
    };
    const want = (v, e, first) => {
      const p = pictures.get(e.key) || { key: e.key, entity: e.entity, zoneId: e.zoneId, at: e.at, first, alarms: [] };
      p.alarms.push(v.alarm);
      pictures.set(e.key, p);
    };
    for (const v of visits) if (isOver(v)) { over.push(v); finish(v, false); }
    visits = visits.filter(v => !isOver(v));

    for (const a of alarms) {
      const fresh = a.active.filter(d => d.report && a.allowed && !on.has(d.entity) && t - d.at <= NEW_MS);
      if (!fresh.length) continue;
      const started = `${t}-${++lastId}`;   // the same for everyone, so that they get the same message
      for (const kind of ["phones", "emails"]) for (const target of a[kind]) {
        const told = d => visits.some(v => v.alarm !== a.id && v.kind === kind && v.target === target && v.events.some(e => !e.until && e.entity === d.entity));
        const mine = fresh.filter(d => !told(d));
        if (!mine.length) continue;
        let v = visits.find(v => v.alarm === a.id && v.kind === kind && v.target === target);
        if (!v) visits.push(v = { id: started, alarm: a.id, name: a.name, kind, target, started: t, lastSeen: t, part: false, events: [] });
        const types = new Set(v.events.map(e => e.type)), zones = new Set(v.events.map(e => e.zoneId));
        v.lastSeen = t;
        for (const d of mine) if (v.events.length < MAX_EVENTS) {
          const at = Math.min(d.at, t), e = { key: `${d.entity}@${at}`, entity: d.entity, type: d.type, name: d.name, zoneId: d.zoneId, zone: d.zone, armed: d.armed, at, until: null, stills: 0, also: [] };
          noteAlso(e, a.active);
          v.events.push(e);
          if (kind === "emails") want(v, e, true);
        }
        const sound = mine.some(d => !types.has(d.type));
        if (kind === "phones" && (sound || mine.some(d => !zones.has(d.zoneId)))) alerts.push({ targets: [target], name: v.name, tag: v.id, quiet: !sound, events: [...v.events].reverse() });
      }
    }
    for (const a of alarms) for (const d of a.active) on.add(d.entity);

    for (const v of visits) {
      for (const e of v.events) if (!e.until) noteAlso(e, alarmOf(v).active);
      if (v.kind !== "emails") continue;
      for (const e of v.events) {
        if (NO_STILLS.includes(e.type)) continue;
        const due = Math.min(MAX_STILLS, Math.floor((t - e.at) / STILL_MS));
        if (e.until || due <= e.stills) continue;
        e.stills = due;
        want(v, e, false);
      }
      if (!v.part && t - v.started >= PART_MS) { v.part = true; finish(v, true); }
    }
    if (JSON.stringify([visits, [...on]]) !== before) deps.save({ visits, on: [...on], lastId });
    return JSON.parse(JSON.stringify({ alerts: together(alerts), emails: together(emails.map(({ target, ...v }) => ({ targets: [target], ...v }))), over, pictures: [...pictures.values()] }));
  }

  return { update, open: () => visits };
}

function noteAlso(e, active) {
  e.also ||= [];   // a visit from before an update
  for (const d of active) {
    if (d.report || d.zoneId !== e.zoneId || d.type === e.type || !KINDS_SEEN.includes(d.type) || e.also.some(x => x.name === d.name)) continue;
    e.also.push({ type: d.type, name: d.name, at: d.at });
  }
}

// The same message for several people is one.
function together(messages) {
  const out = new Map();
  for (const { targets, ...rest } of messages) {
    const key = JSON.stringify(rest);
    if (out.has(key)) out.get(key).targets.push(...targets); else out.set(key, { targets, ...rest });
  }
  return [...out.values()];
}

module.exports = { cleanDetectionReports, limitsHold, createDetectionVisits, TYPES, PART_MS };
