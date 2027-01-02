/* HA Overwatch server: runs the automatic rules and the Guests switch (alarm-auto.js, D-111) on the live home.
 * startAlarmAuto() is called once by ha-listener.js, which also passes on state changes and changes made by hand. */
const { createAlarmAuto, guestsUntil, placeOf, TICK_MS } = require("./alarm-auto");
const { alarmsWithSensors } = require("./alarm-sensors");
const { jsonFile } = require("./json-file");
const S = require("./shared");

const MOVES = ["person", "motion", "vehicle"];   // an animal must not keep an area Disarmed
const LIST_FOR_MS = 60000;

/* zoneSwitch(zone) -> its switch, alarmRules, alarmTimers, who, stillOpen(alarm id, doors): as in ha-listener.js */
function startAlarmAuto({ zoneSwitch, alarmRules, alarmTimers, who, stillOpen }) {
  // Reading every zone and alarm file at each look would be slow: only after something was saved, and once a minute because
  // what a sensor is can become known later.
  let list = [], version = null, listAt = 0;
  function listAlarms() {
    if (version === S.dataVersion && Date.now() - listAt < LIST_FOR_MS) return list;
    version = S.dataVersion;
    listAt = Date.now();
    const zones = S.loadZones(), groups = S.loadGroups(), floors = S.loadFloors();
    list = alarmsWithSensors().filter(a => a.auto || a.rearm === "quiet").map(a => {
      const own = S.alarmSelectedZones(a, zones, groups, floors);
      const hidden = new Set(own.flatMap(z => z.ha_excluded_entities || []));
      const movement = [...new Set(own.flatMap(z => z.sensors || []).filter(id => !hidden.has(id)).flatMap(S.movementSensorsIn))];
      return {
        id: a.id, entity: S.alarmSwitchEntityIds(a)[0], auto: a.auto, rearm: a.rearm, place: placeOf(own), zones: own.map(zoneSwitch),
        movement: movement.filter(id => MOVES.includes(S.classifyAlarmTriggerType(id, S.serverHaStates[id]))),
      };
    });
    return list;
  }

  const file = jsonFile("alarm_auto.json"), logFile = jsonFile("alarm_auto_log.json");
  const auto = createAlarmAuto({
    listAlarms,
    getState: id => S.serverHaStates[id]?.state,
    changedAt: id => Date.parse(S.serverHaStates[id]?.last_changed) || null,
    nameOf: id => S.serverHaStates[id]?.attributes?.friendly_name || id,
    // Someone without a phone or other tracker is "unknown" in Home Assistant for good, so they can't count.
    people: () => Object.keys(S.serverHaStates).filter(id => id.startsWith("person.") && S.serverHaStates[id].attributes?.device_trackers?.length !== 0),
    isActive: S.isTriggeredStateValue, stillOpen,
    movementIn: S.movementSensorsIn,
    isTriggered: id => !!S.recentAlarmTriggeredState().alarms.find(a => a.raw_id === id)?.triggered_armed,
    hasTimer: id => !!alarmTimers.get(id),
    connected: () => S.haListenerConnected,
    setLevel: (alarm, level, why, keep) => {
      const done = who.during({ by: `by its automatic rules, because ${why}`, sure: true }, () => alarmRules.setLevel(alarm.entity, level, false, keep));
      if (done) console.log(`[HA-Overwatch] Automatic rules: ${alarm.entity} to ${level}, because ${why}`);
      return done;
    },
    load: file.load, save: file.save,
    loadLog: () => { const saved = logFile.load(); return Array.isArray(saved) ? saved : []; }, saveLog: logFile.save,
  });

  S.alarmAuto = auto;
  // on: true or false. choice: "3h", "tonight", "tomorrow", a time in the home's time zone, or nothing for no end.
  S.setGuests = async (on, choice, by) => {
    const until = on && choice ? guestsUntil(choice, (await S.mailOptions()).timeZone) : null;
    auto.setGuests(on, until, by);
    console.log(`[HA-Overwatch] Guests turned ${on ? `on${until ? ` until ${new Date(until).toISOString()}` : ""}` : "off"}${by ? ` (${by})` : ""}`);
    auto.evaluate();
  };
  setInterval(() => { try { auto.evaluate(); } catch (e) { console.error("[HA-Overwatch] Automatic rules failed:", e.message); } }, TICK_MS);
  return auto;
}

module.exports = { startAlarmAuto };
