/* HA Overwatch server: detections that are reported without being an alarm (D-076), such as an animal in a zone. No I/O of
 * its own, so scripts/test-detection-reports.js can run it without HA. detection-reports.js feeds it and sends.
 *
 * A visit is what happens in one place until nothing is seen there for a while, and on from there when someone goes to a zone
 * next to it soon after (D-094), so one walk gives one report. Which alarms report it makes no difference: an alarm for the whole
 * home reports things that have nothing to do with each other (D-101). Phones are only told what their own alarms report.
 *
 * An alarm can choose one report for everything it sees, wherever it is (`join: "all"`, D-135). It then has visits of its own,
 * which no other alarm is in, so the reports of other alarms stay as they are. */

const { KINDS: TYPES, triggers, strings } = require("./alarm-choices");

const PART_MS = 15 * 60000;      // still going after this long: email what there is so far (D-136)
const GOING_MS = 10000;          // something has been detected for this long, and still is: it is going on
const NEW_MS = 120000;           // a sensor that changed longer ago was on before it counted, such as when a setting was saved
const STILL_MS = 60000;          // a picture this often while something is seen
const MAX_STILLS = 2;            // ... for each detection
const NO_STILLS = ["door", "window", "sound"];   // a door that stays open shows nothing new
const KINDS_SEEN = ["person", "animal", "vehicle"];
const JOINS = ["person", "animal", "vehicle", "motion", "door", "window"];   // what someone who walks past sets off
const SPREADS = ["smoke", "gas"];   // several detectors of one alarm that go off belong together, wherever they are
const MAX_EVENTS = 200;
const MAX_ALL_MS = 60 * 60000;   // one report for everything takes in nothing new after this long: the next one begins

const targets = x => [...new Set(strings(x).filter(t => /^notify\.[a-z0-9_]+$/.test(t)))];

/* An alarm's `detection_reports` setting made safe to use:
 * { armed: [types reported while the alarm is Armed and the zone on], disarmed: [types while the alarm is Disarmed and the zone on],
 *   off: [types in a zone that is off], triggers: [types that trigger the alarm], phones, emails: [notify targets],
 *   email_all: email everything, not only what needs checking (severity.js), gap_min, join: "all" for one report of everything it sees, else "place",
 *   so_far: email what there is when it still goes on after PART_MS, nearby: show what the zones next to it detected (D-138), night: only at night, entity and entity_state: only while it is on or off,
 *   people: [person entities], people_state: "home" or "away", people_match: "any" or "all" }
 * A type that triggers the alarm is not reported then as well (D-099). */
function cleanDetectionReports(alarm) {
  const r = alarm.detection_reports || {}, gap = Math.round(Number(r.gap_min));
  const chosen = when => TYPES.filter(t => strings(r[when]).includes(t));
  return {
    armed: chosen("armed").filter(t => !triggers(alarm, t)), disarmed: chosen("disarmed"), off: chosen("off"),
    triggers: TYPES.filter(t => triggers(alarm, t)),
    phones: targets(r.phones), emails: targets(r.emails), email_all: r.email_all === true,
    gap_min: gap >= 1 && gap <= 60 ? gap : 5, join: r.join === "all" ? "all" : "place", so_far: r.so_far !== false, nearby: r.nearby !== false,
    night: r.night === true,
    entity: String(r.entity || ""), entity_state: r.entity_state === "off" ? "off" : "on",
    people: strings(r.people).filter(id => id.startsWith("person.")),
    people_state: r.people_state === "home" ? "home" : "away", people_match: r.people_match === "all" ? "all" : "any",
  };
}

// Whether a detection is to be reported: true, false, or null while it is not known if the alarm is on. zoneIsOn: true or
// false; alarmOn: true, false or null (not known); alarmed(): another alarm is triggered by it and tells the same people.
function isReported(set, type, zoneIsOn, alarmOn, alarmed = () => false) {
  if (!zoneIsOn) return set.off.includes(type);
  const armed = set.armed.includes(type), disarmed = set.disarmed.includes(type);
  if (alarmOn === true || (alarmOn === null && armed === disarmed)) return armed;
  if (alarmOn === null) return null;
  return disarmed && !(set.triggers.includes(type) && alarmed());
}
// Whether an alarm is triggered (or Pending) for this sensor and tells everyone who would get the report.
// rows: what S.alarmWatchers gets.
function alarmTellsAll(rows, entity, set) {
  const told = new Set(rows.filter(r => r.on && r.phase && r.hits.some(z => z.matches.some(m => m.entity_id === entity)))
    .flatMap(({ alarm }) => [...strings(alarm.alert?.targets), ...(alarm.report?.enabled === true ? strings(alarm.report.targets) : [])]));
  return [...set.phones, ...set.emails].every(t => told.has(t));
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

const JOIN_FOR_MS = 30 * 60000;   // a visit takes in other alarms for this long, so that a busy one cannot hold back everyone's report

/* deps: load() -> saved, save(data), now(), isDetecting(entity id) -> true | false | null (not known), changedAt(entity id) -> ms or null,
 *   severity(event) -> { level, why }, kept with it (severity.js), home() -> the names of who is home, or null: kept with the visit
 * update(alarms, join): alarms: [{ id, name, phones, emails, gapMs, allowed: its limits hold, all: one report for everything it sees,
 *     everything: it emails all that it reports, soFar: false for no email before it is over,
 *     active: [{ entity, type, name, zoneId, zone, armed, at: when it last changed, report: this is to be reported,
 *       counted: since when it has lasted long enough for this alarm (D-127); missing when it counts at once }] }]
 *   join: { near(zone id, zone id): someone can go from one to the other, gapMs: within this time }
 * Returns what to do now:
 *   alerts: [{ targets, name, tag, id: the visit's, quiet, events }]   events: the newest first; quiet: only update what the phone shows
 *   emails: [{ targets, id, all: id of the alarm that has everything it saw in this, name, alarms: [{ id, name, emails }], events, started, ended, part }]   part: it is still going
 *   over: the visits that ended, by email or by phone
 *   merged: [{ id, into }], visits that turned out to be one
 *   pictures: [{ key, entity, zoneId, at, first: the detection has just started, alarms: [ids] }]   key: the event's, so an email finds them
 * An event has `alarms`, the ids of those that report it, and `also`: [{ type, name, at }], what was detected in its zone at the
 * same time but is not reported. A camera that takes someone for an animal often reports a person too. */
function createDetectionVisits(deps) {
  const now = deps.now || Date.now;
  const saved = deps.load() || {};
  const on = new Set(saved.on || []);              // sensors whose present detection has been dealt with
  let visits = fromBefore(saved.visits || []);
  let lastId = saved.lastId || 0;

  function update(alarms, join = {}) {
    const t = now(), before = JSON.stringify([visits, [...on]]);
    const alerts = [], emails = [], over = [], merged = [], pictures = new Map();
    const byId = new Map(alarms.map(a => [a.id, a]));
    // Turned off meanwhile.
    for (const v of visits) {
      for (const id of Object.keys(v.alarms)) if (!byId.has(id) || !(byId.get(id).phones.length || byId.get(id).emails.length)) delete v.alarms[id];
      for (const e of v.events) e.alarms = e.alarms.filter(id => v.alarms[id]);
      v.events = v.events.filter(e => e.alarms.length);
    }
    visits = visits.filter(v => v.events.length);

    const saw = (v, e, at) => { for (const id of e.alarms) v.alarms[id].lastSeen = Math.max(v.alarms[id].lastSeen, at); };
    for (const v of visits) for (const e of v.events) {
      if (e.until) continue;
      const seen = deps.isDetecting(e.entity);
      if (seen) saw(v, e, t);
      else if (seen === false) {
        const at = deps.changedAt?.(e.entity);
        e.until = at >= e.at && at <= t ? at : t;
        saw(v, e, e.until);
      }
    }
    for (const id of on) if (deps.isDetecting(id.split("|").pop()) === false) on.delete(id);

    const quietFor = (v, id) => t - v.alarms[id].lastSeen >= byId.get(id).gapMs;
    const isOver = v => Object.keys(v.alarms).every(id => quietFor(v, id));
    const finish = (v, part) => {
      const own = Object.keys(v.alarms).map(id => ({ id, name: byId.get(id).name, emails: byId.get(id).emails }));
      const targets = [...new Set(own.filter(a => !part || byId.get(a.id).soFar !== false).flatMap(a => a.emails))];
      if (!targets.length) return;
      const ended = v.events.every(e => e.until) ? Math.max(...v.events.map(e => e.until)) : v.lastSeen;
      emails.push({ targets, id: v.id, ...(v.all && { all: v.all }), name: v.name, alarms: own, home: v.home ?? null, events: v.events, started: Math.min(...v.events.map(e => e.at)), part, ended: part ? null : ended });
    };
    const want = (e, first) => {
      const by = e.alarms.filter(id => byId.get(id).emails.length);
      const had = pictures.get(e.key);   // in the report of an alarm that has everything in one, too
      if (by.length) pictures.set(e.key, { key: e.key, entity: e.entity, zoneId: e.zoneId, at: e.at, first: first || !!had?.first, alarms: [...new Set([...(had?.alarms || []), ...by])] });
    };
    for (const v of visits) {
      v.lastSeen = Math.max(...Object.values(v.alarms).map(a => a.lastSeen));
      v.name = namesOf(v);
      if (isOver(v)) { over.push(v); finish(v, false); }
    }
    visits = visits.filter(v => !over.includes(v));

    // What has just begun, once for all alarms that report it.
    const fresh = new Map();
    // Whether another alarm's report has it already, for all the same people. Then one that puts everything in one report leaves it out.
    const hasIt = (b, a, d) => (!b.all || alarms.indexOf(b) < alarms.indexOf(a)) && b !== a && b.allowed && (b.everything || !a.everything)
      && a.phones.every(x => b.phones.includes(x)) && a.emails.every(x => b.emails.includes(x)) && b.active.some(x => x.entity === d.entity && x.report);
    for (const a of alarms) for (const d of a.active) {
      if (!d.report || !a.allowed || on.has(dealt(a, d)) || t - (d.counted ?? d.at) > NEW_MS || !(a.phones.length || a.emails.length)) continue;
      if (a.all && alarms.some(b => hasIt(b, a, d))) continue;
      const key = a.all ? `${a.id}|${d.entity}` : d.entity;
      if (fresh.has(key)) fresh.get(key).alarms.push(a.id); else fresh.set(key, { d, alarms: [a.id], all: a.all ? a.id : null });
    }
    const added = [];   // the events that are new now
    const told = new Map();   // an event that more alarms report since now -> who was told already
    const phonesOf = ids => ids.flatMap(id => byId.get(id).phones);
    // The same zone within the quiet time, or a zone near it soon after.
    const close = (e, d) => (e.zoneId === d.zoneId && d.at - (e.until || t) < Math.max(...e.alarms.map(id => byId.get(id).gapMs)))
      || (JOINS.includes(d.type) && JOINS.includes(e.type) && join.near?.(e.zoneId, d.zoneId) && d.at - (NO_STILLS.includes(e.type) ? e.at : e.until || t) <= join.gapMs);
    const belongs = (v, d, ids, all) => {
      if (all || v.all) return v.all === all && !quietFor(v, all) && t - v.started < MAX_ALL_MS && v.events.length < MAX_EVENTS;
      const own = ids.some(id => v.alarms[id] && !quietFor(v, id));
      if (!own && t - v.started >= JOIN_FOR_MS) return false;
      return v.events.some(e => close(e, d) || (own && SPREADS.includes(d.type) && SPREADS.includes(e.type)));
    };
    for (const { d, alarms: ids, all } of [...fresh.values()].sort((a, b) => a.d.at - b.d.at)) {
      const mine = visits.filter(v => belongs(v, d, ids, all));
      let v = mine[0];
      if (!v) visits.push(v = { id: `${t}-${++lastId}`, name: "", started: t, lastSeen: t, part: false, ...(all && { all }), alarms: {}, tags: {}, home: deps.home?.() ?? null, events: [] });
      for (const other of mine.slice(1)) { mergeInto(v, other); merged.push({ id: other.id, into: v.id }); }
      visits = visits.filter(x => !mine.slice(1).includes(x));
      for (const id of ids) v.alarms[id] = { name: byId.get(id).name, lastSeen: t };
      v.lastSeen = t;
      v.name = namesOf(v);
      if (v.events.length >= MAX_EVENTS) continue;
      const at = Math.min(d.at, t), key = `${d.entity}@${at}`, same = v.events.find(e => e.key === key);
      if (same) {   // another alarm counted it sooner
        told.set(same, phonesOf(same.alarms));
        same.alarms = [...new Set([...same.alarms, ...ids])];
        added.push(same);
        want(same, true);
        continue;
      }
      const e = { key, entity: d.entity, type: d.type, name: d.name, zoneId: d.zoneId, zone: d.zone, armed: d.armed, alarms: ids, at, until: null, stills: 0, also: [] };
      Object.assign(e, deps.severity?.(e));
      v.events.push(e);
      added.push(e);
      want(e, true);
    }
    for (const a of alarms) for (const d of a.active) on.add(dealt(a, d));

    const isNew = (e, target) => added.includes(e) && !told.get(e)?.includes(target);
    for (const v of visits) {
      for (const e of v.events) if (!e.until) noteAlso(e, e.alarms.flatMap(id => byId.get(id).active));
      const phones = new Set(Object.keys(v.alarms).flatMap(id => byId.get(id).phones));
      for (const target of phones) {
        const own = v.events.filter(e => e.alarms.some(id => byId.get(id).phones.includes(target)));
        // What another report told this phone already.
        const elsewhere = e => v.all && visits.some(o => !o.all && o.events.some(x => x.key === e.key && phonesOf(x.alarms).includes(target)));
        const mine = own.filter(e => isNew(e, target) && !elsewhere(e)), had = own.filter(e => !isNew(e, target));
        // With everything in one report, the phone still sounds for each new place.
        const sound = mine.some(e => !had.some(x => x.type === e.type && (!v.all || close(x, e))));
        if (!mine.length || !(sound || mine.some(e => !had.some(x => x.zoneId === e.zoneId)))) continue;
        const name = listNames([...new Set(own.flatMap(e => e.alarms))].filter(id => byId.get(id).phones.includes(target)).map(id => byId.get(id).name));
        alerts.push({ targets: [target], name, tag: v.tags[target] ||= v.id, id: v.id, quiet: !sound, events: [...own].reverse() });
      }
      for (const e of v.events) {
        if (NO_STILLS.includes(e.type)) continue;
        const due = Math.min(MAX_STILLS, Math.floor((t - e.at) / STILL_MS));
        if (e.until || due <= e.stills) continue;
        e.stills = due;
        want(e, false);
      }
      // Not while it only waits to see whether anything more comes: the report follows soon then (D-136).
      const going = v.events.some(e => !e.until && t - e.at >= GOING_MS && deps.isDetecting(e.entity));
      if (!v.part && going && t - v.started >= PART_MS) { v.part = true; finish(v, true); }
    }
    if (JSON.stringify([visits, [...on]]) !== before) deps.save({ visits, on: [...on], lastId });
    return JSON.parse(JSON.stringify({ alerts: together(alerts), emails, over, merged, pictures: [...pictures.values()] }));
  }

  return { update, open: () => visits };
}

// What is remembered as dealt with. An alarm for which a detection has to last counts it later than the others do.
const dealt = (alarm, d) => (d.counted === undefined ? d.entity : `${alarm.id}|${d.entity}`);
const listNames = names => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const namesOf = v => listNames(Object.values(v.alarms).map(a => a.name));

function mergeInto(v, other) {
  const had = new Set(v.events.map(e => e.key));
  v.events = [...v.events, ...other.events.filter(e => !had.has(e.key))].sort((a, b) => a.at - b.at);
  for (const [id, a] of Object.entries(other.alarms)) v.alarms[id] = { ...a, lastSeen: Math.max(a.lastSeen, v.alarms[id]?.lastSeen || 0) };
  v.tags = { ...other.tags, ...v.tags };
  v.started = Math.min(v.started, other.started);
  v.part ||= other.part;
}

// Visits that were open when 0.05.37.17 or older stopped: one for each person and alarm.
function fromBefore(saved) {
  const out = new Map();
  for (const v of saved) {
    if (v.alarms) { out.set(v.id, v); continue; }
    const same = out.get(v.id), tags = v.kind === "phones" ? { [v.target]: v.id } : {};
    if (same) Object.assign(same.tags, tags);
    else out.set(v.id, { id: v.id, name: v.name, started: v.started, lastSeen: v.lastSeen, part: v.part, alarms: { [v.alarm]: { name: v.name, lastSeen: v.lastSeen } }, tags, events: v.events.map(e => ({ ...e, alarms: [v.alarm] })) });
  }
  return [...out.values()];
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

module.exports = { cleanDetectionReports, isReported, alarmTellsAll, limitsHold, createDetectionVisits, listNames, TYPES, PART_MS };
