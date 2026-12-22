/* HA Overwatch server: stops an alarm's sirens when it is disarmed (D-050).
 * Generated automations in HA start the sirens, and stop them when the alarm clears if it is set up to. Disarming must not
 * wait for that, so the server stops them itself, however the alarm or the zone that set it off was disarmed.
 * createAlarmSirens() has no I/O of its own, so scripts/test-alarm-sirens.js can run it without HA. */

const REPEAT_MS = 8000;         // HA sees Triggered up to 5 s late, so its automation may start a siren just after we stopped it
const EXPIRY_MARGIN_MS = 30000;

/* deps: load() -> saved, save(data), log(text), now(), later(fn, ms),
 *       isOn(entity id) -> true only when HA says the siren is sounding (many sirens never say),
 *       turnOff([entity ids])
 * update(alarms, zoneOn): alarms = [{ id, on: true | false | null, triggered, zones: [ids that are Triggered],
 *                                     sirens: [{ id, armed, clearMs }] }]
 *   armed: used while the alarm is Triggered, not only for detections while Disarmed.
 *   clearMs: how long after the alarm clears HA stops the siren; null when only a disarm stops it.
 *   on, zoneOn(id): null when HA has not reported it, so nothing is decided. */
function createAlarmSirens(deps) {
  const now = deps.now || Date.now;
  const later = deps.later || ((fn, ms) => setTimeout(fn, ms));
  // alarm id -> { zones, already_on, cleared_at }, from Triggered until it is disarmed or its sirens have been stopped
  const records = new Map(Object.entries(deps.load() || {}));
  let latest = [];

  // Another alarm that is still Triggered keeps the sirens it uses.
  const inUse = () => new Set(latest.filter(a => a.on && a.triggered).flatMap(a => a.sirens.filter(s => s.armed).map(s => s.id)));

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
        const ids = a.sirens.filter(stillOn).map(s => s.id).filter(id => !r.already_on.includes(id));
        if (ids.length) stops.push([ids, `${a.id} disarmed`]);
        records.delete(a.id);
        changed = true;
      } else if (a.on && a.triggered && a.zones.length) {
        if (!r) {
          // A siren that was sounding before this alarm went off is someone else's, unless another alarm started it.
          const started = new Set(alarms.filter(o => records.has(o.id)).flatMap(o => o.sirens.map(s => s.id).filter(id => !records.get(o.id).already_on.includes(id))));
          records.set(a.id, { zones: [...a.zones], already_on: a.sirens.map(s => s.id).filter(id => deps.isOn(id) && !started.has(id)), cleared_at: null });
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
  }

  return { update };
}

module.exports = { createAlarmSirens, REPEAT_MS };
