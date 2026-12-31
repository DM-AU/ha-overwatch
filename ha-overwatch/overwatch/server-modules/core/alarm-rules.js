/* HA Overwatch server: how alarms and zones change each other (D-038).
 * Zone switches in HA are the truth. An alarm switch is a command that arms or disarms every zone in
 * the alarm, and it follows its zones: on when all of them are armed (unless the alarm says otherwise, D-102), off when none is.
 * createAlarmRules() has no I/O of its own, so scripts/test-alarm-rules.js can run it without HA. */

const SETTLE_MS = 300;        // wait for a batch of zone changes (an automation arming every zone) to finish
const OWN_WRITE_MS = 15000;   // how long to expect HA to report back a switch we turned ourselves
const SAME_COMMAND_MS = 1000; // one press arrives as a switch change and as a command event
const ZONE_BATCH_MS = 5000;   // "every zone on" by an automation arrives as one command for each zone
const LEVELS = ["armed", "partial", "zones_on", "zones_off"]; // the last two are Disarmed (D-106)

/* deps: listAlarms() -> [{ id, entity, zones: [zone switch entity], zonesArm }], zonesArm false: only arming it turns it on
 *       getState(entity) -> "on" | "off" | null (null: HA has not reported it)
 *       write(entities, on), onCommand(alarm, on, person) when someone arms or disarms an alarm, now(), setTimer(fn, ms), clearTimer(handle)
 *       onHand([zone switch]) when a person arms or disarms an alarm, or chooses its level: the zones it was about
 *       loadHeld() -> [alarm id], saveHeld([alarm id]): alarms kept Disarmed with their zones on (D-106) */
function createAlarmRules(deps) {
  const now = deps.now || Date.now;
  const setTimer = deps.setTimer || setTimeout;
  const clearTimer = deps.clearTimer || clearTimeout;
  const ownFlips = new Map();     // alarm switch -> { on, until }: switch change our own write will cause
  const ownCommands = new Map();  // the same for the command event the HA integration sends
  const lastCommand = new Map();  // alarm switch -> { on, at }
  const remembered = new Map();   // alarm id -> last known on/off, so a renamed alarm keeps its state
  // Alarms that stay Disarmed although all their zones are on, because someone chose that. Until they are
  // armed, their zones are all turned on by something else, or their last zone is turned off.
  const held = new Set(deps.loadHeld ? deps.loadHeld() : []);
  const zoneOns = new Map();      // zone switch -> when it was last told to turn on
  let timer = null;

  function hold(ids, on) {
    const before = held.size;
    ids.forEach(id => { if (on) held.add(id); else held.delete(id); });
    if (held.size !== before && deps.saveHeld) deps.saveHeld([...held]);
  }
  // These zones are turned on to arm something, so the alarms that have only these may follow them again.
  function release(zones, except = []) {
    if (held.size) hold(deps.listAlarms().filter(a => held.has(a.id) && !except.includes(a.id) && a.zones.every(z => zones.includes(z))).map(a => a.id), false);
  }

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
    if (person && deps.onHand) deps.onHand(alarm.zones);
    if (on) release(alarm.zones);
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

  // Someone told a zone switch to turn on, even if it was on already.
  function onZoneCommand(entity, on) {
    if (!held.size || takeOwn(ownCommands, entity, on)) return;
    if (!on) { zoneOns.delete(entity); return; }
    zoneOns.set(entity, now());
    release([...zoneOns].filter(([, at]) => now() - at < ZONE_BATCH_MS).map(([zone]) => zone));
    scheduleEvaluate();
  }

  function evaluate() {
    const alarms = deps.listAlarms();
    for (const alarm of alarms) {
      const current = deps.getState(alarm.entity);
      const states = alarm.zones.map(deps.getState);
      // Decide nothing on missing information: HA may still be starting.
      if (current === null || !states.length || states.includes(null)) continue;
      if (held.has(alarm.id) && states.every(s => s === "off")) hold([alarm.id], false);
      const on = states.every(s => s === "on") && alarm.zonesArm !== false && !held.has(alarm.id) ? true : states.every(s => s === "off") ? false : current === "on";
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
  // exact: also turn off the alarm's other zones, which a timed disarm with zones on had turned on (#222).
  function set(alarm, on, zones, exact = false) {
    const targets = zones ? alarm.zones.filter(z => zones.includes(z)) : alarm.zones;
    if (on) release(alarm.zones);
    if (targets.length) deps.write(targets, on);
    const rest = exact && zones ? alarm.zones.filter(z => !zones.includes(z)) : [];
    if (rest.length) deps.write(rest, !on);
    writeAlarm(alarm, on);
    scheduleEvaluate();
  }

  // Someone chose one of the LEVELS for an alarm (D-106). Moving between the two Disarmed ones leaves its timer running.
  // Returns false, changing nothing, while HA has not reported the alarm and all its zones.
  // keep: ids of other alarms that stay as they are, with their zones (the automatic rules, D-111).
  function setLevel(entity, level, person, keep = []) {
    const alarm = deps.listAlarms().find(a => a.entity === entity);
    const states = alarm ? alarm.zones.map(deps.getState) : [];
    if (!LEVELS.includes(level) || !states.length || states.includes(null) || deps.getState(entity) === null) return false;
    const wasOn = deps.getState(entity) === "on", on = level === "armed" || level === "partial";
    const kept = keep.length ? new Set(deps.listAlarms().filter(a => keep.includes(a.id)).flatMap(a => a.zones)) : new Set();
    const zones = alarm.zones.filter(z => !kept.has(z));
    if ((on || wasOn) && deps.onCommand) deps.onCommand(alarm, on, person);
    if (person && deps.onHand) deps.onHand(alarm.zones);
    if (on) release(alarm.zones, keep);
    if (level === "zones_on") {
      const others = deps.listAlarms().filter(a => a.id !== alarm.id && !keep.includes(a.id) && a.zones.some(z => alarm.zones.includes(z)));
      // Disarming an alarm also disarms those that have only its zones, as it does when the zones are turned off.
      const inside = wasOn ? others.filter(a => deps.getState(a.entity) === "on" && a.zones.every(z => alarm.zones.includes(z))) : [];
      inside.forEach(a => writeAlarm(a, false));
      // Its zones must not arm the other Disarmed alarms that have them.
      hold([alarm, ...others.filter(a => deps.getState(a.entity) === "off" || inside.includes(a))].map(a => a.id), true);
      zones.forEach(z => ownCommands.set(z, { on: true, until: now() + OWN_WRITE_MS }));
    }
    // The alarm first: turning zones off or on must not look like a change to an Armed alarm.
    if (wasOn !== on) writeAlarm(alarm, on);
    if (zones.length && (level !== "partial" || !states.includes("on"))) deps.write(zones, level !== "zones_off");
    scheduleEvaluate();
    return true;
  }

  function scheduleEvaluate() {
    if (timer) clearTimer(timer);
    timer = setTimer(() => { timer = null; evaluate(); }, SETTLE_MS);
    if (timer && timer.unref) timer.unref();
  }

  return { set, setLevel, onAlarmFlip, onAlarmCommand, onZoneCommand, scheduleEvaluate, evaluate, wasOn: id => remembered.get(id) };
}

/* Alarm state from its own switch and its zones: "armed", "partial" or "disarmed". */
function alarmStateOf(isOn, zoneCount, armedCount) {
  if (!isOn) return "disarmed";
  return armedCount < zoneCount ? "partial" : "armed";
}

module.exports = { createAlarmRules, alarmStateOf, SETTLE_MS, LEVELS };
