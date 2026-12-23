/* HA Overwatch server: disarm one zone for a set time, then arm it again (#83, D-066).
 * Like the alarm timers (D-041), a timer is saved with the time it ends, so it survives a restart,
 * and ends early when something newer happens to the zone. createZoneTimers() has no I/O of its
 * own, so scripts/test-zone-timers.js can run it without HA.
 *
 * deps: findZone(id) -> { id, name, entity } or null   (entity: the zone's switch)
 *       stateOf(entity) -> "on" | "off" | null while HA has not reported it
 *       setZone(zone, on), connected(), load() -> [timer], save([timer]), log(text), now()
 * timer: { zone_id, ends_at, started_at, by } (times in ms) */

const SETTLE_MS = 10000;                 // HA may still report the zone as armed just after the disarm
const MAX_STEP_MIN = 24 * 60;
const MAX_TOTAL_MS = 7 * 24 * 60 * 60000;
const ZONE_TIMER_STEPS = [15, 30, 60];

function createZoneTimers(deps) {
  const now = deps.now || Date.now;
  const timers = new Map();
  for (const t of deps.load()) if (t && t.zone_id && Number.isFinite(t.ends_at)) timers.set(t.zone_id, t);
  const save = () => deps.save([...timers.values()]);
  function remove(id, why) {
    if (!timers.delete(id)) return;
    save();
    deps.log(`Zone timer for ${id} ended: ${why}`);
  }
  function fail(message, status) { const e = new Error(message); e.status = status; throw e; }

  // Disarm the zone for this long, or add the time to its running timer.
  function add(id, minutes, by) {
    const ms = Math.round(Number(minutes) * 60000);
    if (!(ms > 0) || ms > MAX_STEP_MIN * 60000) fail(`minutes must be between 1 and ${MAX_STEP_MIN}`, 400);
    const zone = deps.findZone(id);
    if (!zone) fail("No such zone", 404);
    const running = timers.get(id);
    if (running) running.ends_at = Math.min(Math.max(running.ends_at, now()) + ms, now() + MAX_TOTAL_MS);
    else {
      if (!deps.connected() || deps.stateOf(zone.entity) === null) fail("Home Assistant has not reported this zone yet", 503);
      timers.set(id, { zone_id: id, started_at: now(), ends_at: now() + ms, by: by || null });
      if (deps.stateOf(zone.entity) === "on") deps.setZone(zone, false);
    }
    save();
    deps.log(`Zone timer for ${id}: disarmed, +${Math.round(ms / 60000)} min${by ? ` (${by})` : ""}`);
  }

  // Arm the zone now and end the timer.
  function stop(id) {
    if (!timers.has(id)) return;
    const zone = deps.findZone(id);
    if (zone) {
      if (!deps.connected()) fail("Home Assistant is not connected", 503);
      deps.setZone(zone, true);
    }
    remove(id, "armed now");
  }

  // Leave the zone Disarmed and drop the countdown.
  function stay(id) { remove(id, "the zone stays Disarmed"); }

  // Someone armed or disarmed something that covers these zones (an alarm, a group, a floor): newer.
  function onCommand(zoneIds, why = "an alarm covering it was armed or disarmed") {
    for (const id of zoneIds || []) remove(id, why);
  }

  function tick() {
    for (const t of [...timers.values()]) {
      const zone = deps.findZone(t.zone_id);
      const due = now() - t.ends_at;
      if (!zone) { if (due >= 0) remove(t.zone_id, "the zone no longer exists"); continue; }
      if (!deps.connected()) continue;              // a timer due while HA is away waits for it
      const state = deps.stateOf(zone.entity);
      // Armed another way, such as by hand or by an automation: that is newer than the timer.
      if (state === "on" && now() - t.started_at > SETTLE_MS) { remove(t.zone_id, "the zone was armed"); continue; }
      if (due < 0 || state === null) continue;
      deps.setZone(zone, true);
      remove(t.zone_id, "time is up, arming");
    }
  }

  const get = id => { const t = timers.get(id); return t ? { ends_at: new Date(t.ends_at).toISOString(), by: t.by } : null; };
  const list = () => [...timers.keys()].map(id => ({ zone_id: id, ...get(id) }));
  return { add, stop, stay, onCommand, tick, get, list };
}

module.exports = { createZoneTimers, ZONE_TIMER_STEPS };
