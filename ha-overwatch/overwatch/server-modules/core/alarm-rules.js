/* HA Overwatch server: how alarms and zones change each other (D-038).
 * Zone switches in HA are the truth. An alarm switch is a command that arms or disarms every zone in
 * the alarm, and it follows its zones: on when all of them are armed (unless the alarm says otherwise, D-102), off when none is.
 * createAlarmRules() has no I/O of its own, so scripts/test-alarm-rules.js can run it without HA. */

const SETTLE_MS = 300;        // wait for a batch of zone changes (an automation arming every zone) to finish
const OWN_WRITE_MS = 15000;   // how long to expect HA to report back a switch we turned ourselves
const SAME_COMMAND_MS = 1000; // one press arrives as a switch change and as a command event

/* deps: listAlarms() -> [{ id, entity, zones: [zone switch entity], zonesArm }], zonesArm false: only arming it turns it on
 *       getState(entity) -> "on" | "off" | null (null: HA has not reported it)
 *       write(entities, on), onCommand(alarm, on, person) when someone arms or disarms an alarm, now(), setTimer(fn, ms), clearTimer(handle) */
function createAlarmRules(deps) {
  const now = deps.now || Date.now;
  const setTimer = deps.setTimer || setTimeout;
  const clearTimer = deps.clearTimer || clearTimeout;
  const ownFlips = new Map();     // alarm switch -> { on, until }: switch change our own write will cause
  const ownCommands = new Map();  // the same for the command event the HA integration sends
  const lastCommand = new Map();  // alarm switch -> { on, at }
  const remembered = new Map();   // alarm id -> last known on/off, so a renamed alarm keeps its state
  let timer = null;

  function takeOwn(map, entity, on) {
    const own = map.get(entity);
    map.delete(entity);
    return !!own && own.on === on && own.until >= now();
  }

  function command(entity, on, person) {
    const last = lastCommand.get(entity);
    if (last && last.on === on && now() - last.at < SAME_COMMAND_MS) return false;
    const alarm = deps.listAlarms().find(a => a.entity === entity);
    if (!alarm) return false;
    lastCommand.set(entity, { on, at: now() });
    if (deps.onCommand) deps.onCommand(alarm, on, person);
    if (alarm.zones.length) deps.write(alarm.zones, on);
    scheduleEvaluate();
    return true;
  }

  // The alarm switch really changed between on and off.
  function onAlarmFlip(entity, on, person) {
    if (takeOwn(ownFlips, entity, on)) return false;
    ownCommands.delete(entity);
    return command(entity, on, person);
  }

  // Someone called turn_on or turn_off on the alarm switch, even if it already was in that state.
  // Arming an alarm that is Partial arrives only this way.
  function onAlarmCommand(entity, on, person) {
    if (takeOwn(ownCommands, entity, on)) return false;
    return command(entity, on, person);
  }

  function evaluate() {
    const alarms = deps.listAlarms();
    for (const alarm of alarms) {
      const current = deps.getState(alarm.entity);
      const states = alarm.zones.map(deps.getState);
      // Decide nothing on missing information: HA may still be starting.
      if (current === null || !states.length || states.includes(null)) continue;
      const on = states.every(s => s === "on") && alarm.zonesArm !== false ? true : states.every(s => s === "off") ? false : current === "on";
      remembered.set(alarm.id, on);
      if (on === (current === "on")) continue;
      writeAlarm(alarm, on);
    }
  }

  // Turn the alarm switch itself, without taking HA's report of it as a command.
  function writeAlarm(alarm, on) {
    const own = { on, until: now() + OWN_WRITE_MS };
    ownFlips.set(alarm.entity, own);
    ownCommands.set(alarm.entity, own);
    deps.write([alarm.entity], on);
  }

  // Arm or disarm an alarm from a timer. zones: only these zone switches (back to Partial).
  function set(alarm, on, zones) {
    const targets = zones ? alarm.zones.filter(z => zones.includes(z)) : alarm.zones;
    if (targets.length) deps.write(targets, on);
    writeAlarm(alarm, on);
    scheduleEvaluate();
  }

  function scheduleEvaluate() {
    if (timer) clearTimer(timer);
    timer = setTimer(() => { timer = null; evaluate(); }, SETTLE_MS);
    if (timer && timer.unref) timer.unref();
  }

  return { set, onAlarmFlip, onAlarmCommand, scheduleEvaluate, evaluate, wasOn: id => remembered.get(id) };
}

/* Alarm state from its own switch and its zones: "armed", "partial" or "disarmed". */
function alarmStateOf(isOn, zoneCount, armedCount) {
  if (!isOn) return "disarmed";
  return armedCount < zoneCount ? "partial" : "armed";
}

module.exports = { createAlarmRules, alarmStateOf, SETTLE_MS };
