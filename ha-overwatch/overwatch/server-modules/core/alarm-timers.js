/* HA Overwatch server: alarm timers, "disarm for a time, then arm again" and "arm in a while" (D-041).
 * A timer is saved with the time it ends, so it survives a restart of the add-on, HA or the machine.
 * createAlarmTimers() has no I/O of its own, so scripts/test-alarm-timers.js can run it without HA. */

const TICK_MS = 1000;
const SETTLE_MS = 10000;                 // HA may still be reporting the switches from before a disarm
const FORCE_AFTER_MS = 5 * 60000;        // a due change waits this long for switches HA does not report
const MAX_STEP_MIN = 24 * 60;
const MAX_TOTAL_MS = 7 * 24 * 60 * 60000;
const DEFAULT_STEPS = [15, 30, 60];

/* deps: findAlarm(id) -> alarm or null
 *       stateOf(alarm) -> { on, armedZones: [switch], zoneCount } or null while HA has not reported it all
 *       setAlarm(alarm, on, zones, exact)  zones: only these zone switches; null: every zone in the alarm;
 *         exact: also turn off its other zones (a Partial alarm whose zones were left on while it was Disarmed)
 *       disarmTo(alarm, level)  optional: start a disarm timer at "zones_on" or "zones_off" (#222)
 * alarm.timerDisarm: the alarm's own choice for a timed disarm, "zones_on" or "zones_off" (default)
 *       connected(), load() -> [timer], save([timer]), log(text), now()
 * timer: { alarm_id, kind: "disarm" | "arm", ends_at, started_at, by, zones, level } (times in ms) */
const DISARM_LEVELS = ["zones_on", "zones_off"];
function createAlarmTimers(deps) {
  const now = deps.now || Date.now;
  const timers = new Map();
  for (const t of deps.load()) if (t && t.alarm_id && Number.isFinite(t.ends_at)) timers.set(t.alarm_id, t);

  const save = () => deps.save([...timers.values()]);
  function remove(id, why) {
    if (!timers.delete(id)) return;
    save();
    deps.log(`Timer for ${id} ended: ${why}`);
  }
  function fail(message, status) { const e = new Error(message); e.status = status; throw e; }

  // Start a timer, or add time to the running one. level: how a timed disarm leaves the zones, "zones_on" or
  // "zones_off"; left out, the alarm's own choice (#222). It only matters when the timer starts.
  function add(id, minutes, by, level) {
    const ms = Math.round(Number(minutes) * 60000);
    if (!(ms > 0) || ms > MAX_STEP_MIN * 60000) fail(`minutes must be between 1 and ${MAX_STEP_MIN}`, 400);
    const alarm = deps.findAlarm(id);
    if (!alarm) fail("No such alarm", 404);
    const running = timers.get(id);
    if (running) {
      running.ends_at = Math.min(Math.max(running.ends_at, now()) + ms, now() + MAX_TOTAL_MS);
    } else {
      const state = deps.connected() ? deps.stateOf(alarm) : null;
      if (!state) fail("Home Assistant has not reported this alarm yet", 503);
      const to = DISARM_LEVELS.includes(level) ? level : DISARM_LEVELS.includes(alarm.timerDisarm) ? alarm.timerDisarm : "zones_off";
      // A partial alarm goes back to Partial, with the same zones.
      const zones = state.on && state.armedZones.length < state.zoneCount ? state.armedZones : null;
      // Disarm first: disarming counts as a command to the alarm, which ends any timer it has.
      if (state.on) {
        if (deps.disarmTo) deps.disarmTo(alarm, to);
        else deps.setAlarm(alarm, false, null);
      }
      timers.set(id, {
        alarm_id: id,
        kind: state.on ? "disarm" : "arm",
        started_at: now(),
        ends_at: now() + ms,
        by: by || null,
        zones,
        level: state.on ? to : null,
      });
    }
    save();
    deps.log(`Timer for ${id}: ${timers.get(id).kind}, +${Math.round(ms / 60000)} min${by ? ` (${by})` : ""}`);
  }

  // Disarm for this long from now. A running pause is only ever made longer, so going out again starts it over.
  function pause(id, minutes, by) {
    const running = timers.get(id);
    if (!running) {
      const alarm = deps.findAlarm(id);
      const state = alarm && deps.connected() ? deps.stateOf(alarm) : null;
      if (state?.on) add(id, minutes, by);
    } else if (running.kind === "disarm") {
      running.ends_at = Math.max(running.ends_at, now() + minutes * 60000);
      save();
    }
  }

  // End the timer and put the alarm back as it was before.
  function stop(id) {
    const t = timers.get(id);
    if (!t) return;
    const alarm = deps.findAlarm(id);
    if (t.kind === "disarm" && alarm) {
      if (!deps.connected()) fail("Home Assistant is not connected", 503);
      deps.setAlarm(alarm, true, t.zones, t.level === "zones_on");
    }
    remove(id, "stopped");
  }

  // Drop the countdown and leave the alarm as it is now: Disarmed.
  function stay(id) { remove(id, "alarm stays Disarmed"); }

  // Someone armed or disarmed the alarm itself: that is newer than the timer.
  function onCommand(id) { remove(id, "the alarm was armed or disarmed"); }

  function tick() {
    for (const t of [...timers.values()]) {
      const alarm = deps.findAlarm(t.alarm_id);
      const due = now() - t.ends_at;
      if (!alarm) { if (due >= 0) remove(t.alarm_id, "the alarm no longer exists"); continue; }
      if (!deps.connected()) continue;
      const state = deps.stateOf(alarm);
      // Armed another way, such as every zone by an automation or through a larger alarm.
      if (state && state.on && now() - t.started_at > SETTLE_MS) { remove(t.alarm_id, "the alarm is on"); continue; }
      if (due < 0 || (!state && due < FORCE_AFTER_MS)) continue;
      deps.setAlarm(alarm, true, t.zones, t.level === "zones_on");
      remove(t.alarm_id, "time is up, arming");
    }
  }

  function get(id) {
    const t = timers.get(id);
    return t ? { kind: t.kind, ends_at: new Date(t.ends_at).toISOString(), by: t.by, level: t.level || null } : null;
  }
  const list = () => [...timers.keys()].map(id => ({ alarm_id: id, ...get(id) }));

  return { add, pause, stop, stay, onCommand, tick, get, list };
}

module.exports = { createAlarmTimers, TICK_MS, DEFAULT_STEPS, DISARM_LEVELS };
