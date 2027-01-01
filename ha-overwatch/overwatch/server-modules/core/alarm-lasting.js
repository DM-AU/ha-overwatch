/* HA Overwatch server: how long a detection must last before an alarm counts it (D-126). An alarm keeps the choice as
 * detection_time: { seconds, again, kinds: { person: 15, door: "alarm" } }: `seconds` for the alarm, 0 is at once; `kinds` for a
 * kind with its own time, or "alarm" to follow the alarm. Doors, windows and sounds count at once unless chosen otherwise, because
 * they are often short; smoke and gas always do. `again`: a detection that is lost and back within this many seconds is the same one.
 *
 * The time runs for each kind in each zone of an alarm: one person seen by two cameras of a zone, or by a sensor that lets go
 * for a moment, is one detection. The time in between counts, but it only passes while something is detected, so that a short
 * glimpse never triggers an alarm later on.
 * No I/O, so scripts/test-alarm-lasting.js can run it without HA. */
const { KINDS } = require("./alarm-choices");

const AT_ONCE = ["smoke", "gas"];
const SHORT = ["door", "window", "sound"];     // at once unless the alarm says otherwise
const MAX_S = 3600;
const SHOWN_MS = 10000;                        // one that lasted runs actions for this long: HA looks every 5 s

const whole = (x, fallback) => { const n = Math.round(Number(x)); return x === "" || x === null || !Number.isFinite(n) ? fallback : Math.min(Math.max(n, 0), MAX_S); };

// The setting made safe to use: { needMs: { kind: ms }, againMs, any: at least one kind has to last }.
function cleanDetectionTime(alarm) {
  const d = alarm.detection_time || {}, all = whole(d.seconds, 0), kinds = d.kinds || {};
  const of = k => AT_ONCE.includes(k) ? 0 : kinds[k] === "alarm" ? all : whole(kinds[k], SHORT.includes(k) ? 0 : all);
  const needMs = Object.fromEntries(KINDS.map(k => [k, of(k) * 1000]));
  return { needMs, againMs: whole(d.again, 10) * 1000, any: Object.values(needMs).some(Boolean) };
}

/* deps: now(), tooShort({ alarm, alarm_name, zone, zone_name, type, at, ms, need_ms, names }): one that was over too soon
 * look(alarm, zone, matches, { known, counts }): call for every zone of an alarm at every check, also when nothing is detected.
 *   matches: [{ type, name, entity_id, last_changed }]. known: false while HA has not reported the alarm, so nothing is decided.
 *   counts(type): the alarm would do something with it now, so that one that is too short is worth listing.
 *   Returns { since(type): 0 when it counts at once, when it had lasted long enough in ms, or null when it has not,
 *             keep: those that lasted but are gone again, for SHOWN_MS }.
 * sweep(): forgets alarms, zones and kinds that were not looked at since the last sweep.
 * nextDeadline(): when something changes without a sensor changing, or null. */
function createDetectionTimes(deps) {
  const now = deps.now || Date.now;
  const open = new Map();   // "alarm|zone|type" -> { at, last, on, lastedAt, matches, counted, looked }
  let round = 0;

  function look(alarm, zone, matches, { known = true, counts = () => true } = {}) {
    const set = cleanDetectionTime(alarm), t = now(), since = {}, keep = [];
    if (!set.any) return { since: () => 0, keep };
    for (const type of KINDS) {
      const need = set.needMs[type], key = `${alarm.id}|${zone.id}|${type}`;
      if (!need) { since[type] = 0; open.delete(key); continue; }
      const seen = matches.filter(m => m.type === type);
      let e = open.get(key);
      if (e) e.looked = round;
      if (!known) { since[type] = e?.on && e.lastedAt || null; continue; }
      const at = seen.length ? Math.min(t, ...seen.map(m => Date.parse(m.last_changed) || t)) : t;
      if (e && !e.on && (seen.length ? at - e.last > set.againMs : t - e.last >= set.againMs)) {
        if (!e.lastedAt) {
          if (e.counted) deps.tooShort?.({ alarm: alarm.id, alarm_name: alarm.name || alarm.id, zone: zone.id, zone_name: zone.name || zone.id, type, at: e.at, ms: e.last - e.at, need_ms: need, names: e.names });
        } else if (!seen.length && t < e.lastedAt + SHOWN_MS) { keep.push(...e.matches); since[type] = null; continue; }
        open.delete(key);
        e = null;
      }
      if (seen.length) {
        if (!e) open.set(key, e = { at, last: t, on: true, lastedAt: null, matches: [], names: [], counted: false, looked: round });
        e.on = true;
        e.last = t;
        e.matches = seen;
        e.need = need;
        e.again = set.againMs;
        e.names = [...new Set([...e.names, ...seen.map(m => m.name || m.entity_id)])].slice(0, 5);
        e.counted ||= counts(type);
        if (!e.lastedAt && t - e.at >= need) e.lastedAt = t;
      } else if (e) {
        if (e.on) { e.on = false; e.last = t; }
        if (e.lastedAt && t < e.lastedAt + SHOWN_MS) keep.push(...e.matches);
      }
      since[type] = e?.on ? e.lastedAt : null;
    }
    return { since: type => since[type] ?? null, keep };
  }

  function sweep() {
    for (const [key, e] of open) if (e.looked !== round) open.delete(key);
    round++;
  }
  function nextDeadline() {
    const t = now(), times = [...open.values()].flatMap(e => [
      e.on && !e.lastedAt && e.at + e.need,
      !e.on && e.last + e.again,
      !e.on && e.lastedAt && e.lastedAt + SHOWN_MS,
    ]).filter(x => x > t);
    return times.length ? Math.min(...times) : null;
  }

  return { look, sweep, nextDeadline };
}

module.exports = { cleanDetectionTime, createDetectionTimes, SHOWN_MS, MAX_S };
