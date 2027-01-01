/* HA Overwatch server: stops an alarm's sirens when it is disarmed (D-050).
 * Generated automations in HA start the sirens, and stop them when the alarm clears if it is set up to. Disarming must not
 * wait for that, so the server stops them itself, however the alarm or the zone that set it off was disarmed.
 * A siren may also sound again every so many seconds until the alarm is disarmed (D-128): many sirens stop by themselves. That runs
 * here too, so that it goes on after Home Assistant restarts and ends at the same moment.
 * createAlarmSirens() has no I/O of its own, so scripts/test-alarm-sirens.js can run it without HA. */

const REPEAT_MS = 8000;         // HA sees Triggered up to 5 s late, so its automation may start a siren just after we stopped it
const EXPIRY_MARGIN_MS = 30000;

/* deps: load() -> saved, save(data), log(text), now(), later(fn, ms),
 *       isOn(entity id) -> true only when HA says the siren is sounding (many sirens never say),
 *       turnOff([entity ids]), turnOn([entity ids])
 * update(alarms, zoneOn): alarms = [{ id, on: true | false | null, triggered, quiet, zones: [ids that started either],
 *                                     sirens: [{ id, armed, quiet, zones, clearMs, repeatMs }] }]
 *   triggered: the alarm is Triggered and runs its actions. quiet: it runs those for "Armed, not triggered" (D-129).
 *   armed, quiet: whether the siren is used then. Neither: only for detections while Disarmed or in a zone that is off.
 *   zones: it sounds only for these zones (D-130). null: for any.
 *   clearMs: how long after the alarm clears HA stops the siren; null when only a disarm stops it.
 *   repeatMs: sound it again this often until the alarm is disarmed; 0 is once.
 *   on, zoneOn(id): null when HA has not reported it, so nothing is decided.
 * started(alarm id, [siren ids]): Home Assistant has just started these for the alarm, and they are to sound again
 * quiet([siren ids]): someone silenced them by hand, so they do not sound again until the alarm is triggered anew */
function createAlarmSirens(deps) {
  const now = deps.now || Date.now;
  const later = deps.later || ((fn, ms) => setTimeout(fn, ms));
  // alarm id -> { zones, already_on, cleared_at, sounded: { siren id: when it last was started, for those that repeat }, quiet: it was not Triggered yet }, from Triggered until it is disarmed or its sirens have been stopped
  const records = new Map(Object.entries(deps.load() || {}));
  let latest = [];

  // Whether it can have been started by what the alarm has seen so far.
  const forZones = (s, r) => !s.zones || !r || s.zones.some(z => r.zones.includes(z));

  // Another alarm that is still Triggered keeps the sirens it uses.
  const inUse = () => new Set(latest.filter(a => a.on && (a.triggered || a.quiet)).flatMap(a => a.sirens.filter(s => ((a.triggered && s.armed) || (a.quiet && s.quiet)) && forZones(s, records.get(a.id))).map(s => s.id)));

  function stop(ids, why) {
    const held = inUse();
    const off = ids.filter(id => !held.has(id));
    if (!off.length) return;
    deps.log(`Sirens stopped, ${why}: ${off.join(", ")}`);
    deps.turnOff(off);
    later(() => {
      const heldNow = inUse();
      const again = off.filter(id => !heldNow.has(id));
      if (again.length) deps.turnOff(again);
    }, REPEAT_MS);
  }

  let _again = null;
  // Sounds what is due, and looks again when the next one is.
  function soundAgain() {
    const t = now(), due = new Set();
    let next = Infinity;
    for (const a of latest) {
      const sounded = records.get(a.id)?.sounded;
      if (!sounded || a.on !== true) continue;
      for (const s of a.sirens) {
        if (!s.repeatMs || !sounded[s.id]) continue;
        if (t >= sounded[s.id] + s.repeatMs) { sounded[s.id] = t; due.add(s.id); }
        next = Math.min(next, sounded[s.id] + s.repeatMs);
      }
    }
    if (due.size) deps.turnOn([...due]);
    if (next === Infinity || (_again && _again.at <= next && _again.at > t)) return;
    const mine = _again = { at: next };
    later(() => { if (_again === mine) { _again = null; soundAgain(); } }, next - t);
  }
  function started(id, ids) {
    const r = records.get(id);
    if (!r || r.quiet) return;   // only a triggered alarm sounds them again
    r.sounded ||= {};
    // One that was on before is this alarm's from now on, so disarming stops it.
    for (const s of ids) { r.sounded[s] = now(); r.already_on = r.already_on.filter(x => x !== s); }
    deps.save(Object.fromEntries(records));
    soundAgain();
  }
  function quiet(ids) {
    for (const r of records.values()) for (const s of ids) if (r.sounded) delete r.sounded[s];
    deps.save(Object.fromEntries(records));
  }

  function update(alarms, zoneOn) {
    latest = alarms;
    const t = now(), stops = [];
    let changed = false;
    for (const id of [...records.keys()]) if (!alarms.some(a => a.id === id)) { records.delete(id); changed = true; }

    for (const a of alarms) {
      if (a.on === null) continue;
      const r = records.get(a.id);
      const stillOn = s => !r.cleared_at || s.clearMs === null || t < r.cleared_at + s.clearMs + EXPIRY_MARGIN_MS;
      if (r && (!a.on || r.zones.every(z => zoneOn(z) === false))) {
        const ids = a.sirens.filter(s => stillOn(s) && (!r.quiet || s.quiet) && forZones(s, r)).map(s => s.id).filter(id => !r.already_on.includes(id));
        if (ids.length) stops.push([ids, `${a.id} disarmed`]);
        records.delete(a.id);
        changed = true;
      } else if (a.on && a.zones.length && (a.triggered || (a.quiet && a.sirens.some(s => s.quiet)))) {
        if (!r || (r.quiet && a.triggered)) {
          // A siren that was sounding before this alarm went off is someone else's, unless another alarm started it.
          const started = new Set(alarms.filter(o => records.has(o.id)).flatMap(o => o.sirens.map(s => s.id).filter(id => !records.get(o.id).already_on.includes(id))));
          records.set(a.id, { zones: [...a.zones], already_on: a.sirens.map(s => s.id).filter(id => deps.isOn(id) && !started.has(id)), cleared_at: null, ...(!a.triggered && { quiet: true }) });
          changed = true;
        } else {
          const added = a.zones.filter(z => !r.zones.includes(z));
          if (added.length || r.cleared_at) { r.zones.push(...added); r.cleared_at = null; changed = true; }
        }
      } else if (r && !r.cleared_at) {
        r.cleared_at = t;
        changed = true;
      } else if (r && !a.sirens.some(stillOn)) {
        records.delete(a.id);
        changed = true;
      }
    }
    if (changed) deps.save(Object.fromEntries(records));
    for (const [ids, why] of stops) stop(ids, why);
    soundAgain();
  }

  return { update, started, quiet };
}

module.exports = { createAlarmSirens, REPEAT_MS };
