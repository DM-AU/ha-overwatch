/* HA Overwatch server: alarm timers, "disarm for a time, then arm again" and "arm in a while" (D-041).
 * A timer is saved with the time it ends, so it survives a restart of the add-on, HA or the machine.
 * createAlarmTimers() has no I/O of its own, so scripts/test-alarm-timers.js can run it without HA. */

const TICK_MS = 1000;
const LOST_MS = 60 * 60000;              // how long to wait for a door that was open and no longer reports
const TELL_MS = 60 * 60000;              // after this long waiting for a door, people are told
const STEP_MS = 30000;                   // how often movement moves the end of a timer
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
 *       moving(alarm) -> bool: something moves in its own zones, for a timer with `still`
 *       timeUp(alarm) -> true when something else decided what the alarm does now that its time is over
 *       doorOpen(entity) -> bool, or null while it does not report; nameOf(entity)   for the doors a timer waits for
 *       doorsOf(alarm) -> [entity]: the doors and gates chosen for the alarm
 *       stillOpen(alarm, doors: [entity])  a door has kept it waiting for an hour
 *       connected(), load() -> [timer], save([timer]), log(text), now()
 * timer: { alarm_id, kind: "disarm" | "arm", ends_at, started_at, by: who or what last changed ends_at, zones, level,
 *   hold, waiting, told: see look(), still: the minutes without movement that it waits for, see follows() } (times in ms) */
const DISARM_LEVELS = ["zones_on", "zones_off"];
function createAlarmTimers(deps) {
  const now = deps.now || Date.now;
  const timers = new Map();
  for (const t of deps.load()) if (t && t.alarm_id && Number.isFinite(t.ends_at)) timers.set(t.alarm_id, t);

  const save = () => deps.save([...timers.values()]);
  // The doors a timer waits for (D-144): a door that opened while the alarm was disarmed for it is not secured until it closes.
  // hold: { minutes, doors: { entity: { open, lost } } }, lost: since when a door that was open does not report. waiting: since
  // when one of them is open, told: people were told that it still is.
  function look(t) {
    let open = false;
    for (const [id, d] of Object.entries(t.hold.doors)) {
      const is = deps.doorOpen ? deps.doorOpen(id) : null;
      if (is !== null) {
        if (is && d.shut) { delete d.shut; changed(t, `${deps.nameOf?.(id) || id} opening`); }
        else if (!is && d.open) d.shut = true;
        d.open = is; delete d.lost;
      }
      else if (d.open) {
        d.lost ||= now();
        if (now() - d.lost >= LOST_MS) { d.open = false; delete d.lost; deps.log(`Timer for ${t.alarm_id}: ${id} has not reported for an hour, no longer waiting for it`); }
      }
      open ||= d.open;
    }
    return open;
  }
  // A door keeps the alarm Disarmed for longer. by: "set by" always names whatever last changed when the alarm arms (D-148).
  function changed(t, by) {
    t.hold.by = by;
    if (now() + t.hold.minutes * 60000 > t.ends_at) t.by = by;
  }
  // Returns whether the timer waits for a door now. After the last one closes, the whole time starts again.
  function waits(t, alarm) {
    if (!t.hold) return false;
    const before = JSON.stringify(t);
    if (look(t)) {
      t.waiting ||= now();
      if (!t.told && now() - t.waiting >= TELL_MS) { t.told = true; deps.stillOpen?.(alarm, openDoors(t)); }
    } else if (t.waiting) {
      delete t.waiting; delete t.told;
      const end = now() + t.hold.minutes * 60000;
      if (end > t.ends_at) { t.ends_at = end; if (t.hold.by) t.by = t.hold.by; }
      deps.log(`Timer for ${t.alarm_id}: everything is closed, arming in ${t.hold.minutes} min`);
    }
    if (JSON.stringify(t) !== before) save();
    return !!t.waiting;
  }
  /* "When nobody is there any more" (D-149): with movement in the alarm's own zones the whole time starts again. Written down
   * every half minute while it lasts and once when it ends, so that the file and the dashboards are not told every second. */
  const inMotion = new Set();
  function follows(t, alarm) {
    if (!t.still) return;
    const is = !!deps.moving?.(alarm), was = inMotion.has(t.alarm_id), end = now() + t.still * 60000;
    if (is) inMotion.add(t.alarm_id); else inMotion.delete(t.alarm_id);
    if ((!is && !was) || end <= t.ends_at || (is && was && end - t.ends_at < STEP_MS)) return;
    t.ends_at = end;
    t.by = "movement";
    save();
  }
  const openDoors = t => Object.keys(t.hold.doors).filter(id => t.hold.doors[id].open);
  // "Front Gate closes", "Front Gate and Side Door close"
  function waitingText(t) {
    const doors = openDoors(t).map(id => (deps.nameOf?.(id) || id) + (t.hold.doors[id].lost ? " (not reporting)" : ""));
    if (doors.length === 1 && openDoors(t)[0].startsWith("lock.")) return `${doors[0]} is locked`;
    return `${doors.join(", ").replace(/, ([^,]*)$/, " and $1")} close${doors.length === 1 ? "s" : ""}`;
  }

  // The same for a notice: { open: "Front Gate is open", then: "it closes" }
  function waitingNotice(t) {
    const ids = openDoors(t), one = ids.length === 1, locks = one && ids[0].startsWith("lock."), lost = one && t.hold.doors[ids[0]].lost;
    const names = ids.map(id => deps.nameOf?.(id) || id).join(", ").replace(/, ([^,]*)$/, " and $1");
    return { open: lost ? `${names} was ${locks ? "unlocked" : "open"} and no longer reports` : `${names} ${one ? "is" : "are"} ${locks ? "unlocked" : "open"}`, then: locks ? "it is locked" : one ? "it closes" : "they close" };
  }

  function remove(id, why) {
    if (!timers.delete(id)) return;
    inMotion.delete(id);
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
      running.by = by || null;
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
  // doors: { entity: whether it is open }, which it waits for as long as they are (D-144). opening: by is that door opening;
  // when someone was let in at it just before, it is still their doing. still: movement in the alarm's own zones starts the minutes again.
  function pause(id, minutes, by, doors, { opening = false, still = false } = {}) {
    const running = timers.get(id), before = running?.hold;
    if (opening && before?.by && Object.keys(doors).every(d => before.doors[d] && !before.doors[d].open && !before.doors[d].shut)) by = before.by;
    if (!running) {
      const alarm = deps.findAlarm(id);
      const state = alarm && deps.connected() ? deps.stateOf(alarm) : null;
      if (state?.on) add(id, minutes, by);
    } else if (running.kind === "disarm") {
      const end = now() + minutes * 60000;
      if (end > running.ends_at) { running.ends_at = end; running.by = by || null; }
      save();
    }
    const t = timers.get(id);
    if (t?.kind !== "disarm") return;
    if (still && t.still !== minutes) { t.still = minutes; save(); }
    if (!doors) return;
    // A door that was open already, such as when the alarm was armed with it open, is not secured either (D-151).
    const others = (deps.doorsOf?.(deps.findAlarm(id)) || []).filter(door => !t.hold?.doors[door] && deps.doorOpen?.(door));
    t.hold = { minutes, by, doors: { ...Object.fromEntries(others.map(door => [door, { open: true }])), ...t.hold?.doors, ...Object.fromEntries(Object.entries(doors).map(([door, open]) => [door, { open }])) } };
    if (others.length || Object.values(doors).includes(true)) t.waiting ||= now();
    save();
  }

  // Another door of the alarm opened while it is disarmed because of a door: wait for that one too.
  function join(id, door) {
    const t = timers.get(id);
    if (!t?.hold || t.hold.doors[door]) return;
    t.hold.doors[door] = { open: true };
    changed(t, `${deps.nameOf?.(door) || door} opening`);
    t.waiting ||= now();
    save();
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
      if (!alarm) { if (now() >= t.ends_at) remove(t.alarm_id, "the alarm no longer exists"); continue; }
      if (!deps.connected()) continue;
      const state = deps.stateOf(alarm);
      // Armed another way, such as every zone by an automation or through a larger alarm.
      if (state && state.on && now() - t.started_at > SETTLE_MS) { remove(t.alarm_id, "the alarm is on"); continue; }
      follows(t, alarm);
      if (waits(t, alarm)) continue;
      const due = now() - t.ends_at;
      if (due < 0 || (!state && due < FORCE_AFTER_MS)) continue;
      const decided = deps.timeUp?.(alarm) === true;
      if (!decided) deps.setAlarm(alarm, true, t.zones, t.level === "zones_on");
      remove(t.alarm_id, decided ? "time is up, its automatic rules decide" : "time is up, arming");
    }
  }

  function get(id) {
    const t = timers.get(id);
    return t ? { kind: t.kind, ends_at: new Date(t.ends_at).toISOString(), by: t.by, level: t.level || null, ...(t.waiting && { waiting: waitingText(t), waiting_min: Math.max(t.hold.minutes, Math.ceil((t.ends_at - now()) / 60000)), waiting_open: waitingNotice(t).open, waiting_then: waitingNotice(t).then }) } : null;
  }
  const list = () => [...timers.keys()].map(id => ({ alarm_id: id, ...get(id) }));

  return { add, pause, join, stop, stay, onCommand, tick, get, list };
}

module.exports = { createAlarmTimers, TICK_MS, DEFAULT_STEPS, DISARM_LEVELS };
