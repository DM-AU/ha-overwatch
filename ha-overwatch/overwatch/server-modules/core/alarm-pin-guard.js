/* HA Overwatch server: applies the PIN rules (alarm-pins.js, D-048) to what dashboards ask for.
 * Runs once when server.js loads. Names shared with other parts are on S (see README.md in this folder). */
const { createAlarmPins, pinNeeded } = require("./alarm-pins");
const { jsonFile } = require("./json-file");
const S = require("./shared");

S.pinForDisarm = pinForDisarm;
S.notePinUse = notePinUse;
S.pinsInUse = () => S.alarmPins.any() && S.loadAlarms().some(a => a.ask_pin);
S.pinDevice = pinDevice;
S.alarmPins = createAlarmPins(jsonFile("alarm_pins.json", 0o600));

function pinDevice(who) {
  return { key: who.device?.id || `${who.role}:${who.ip}`, name: who.device?.name || "Home Assistant panel" };
}

// Resolves to the name of the person whose PIN was given, or null when none is needed. Throws when it is missing or wrong.
async function pinForDisarm(who, entities, pin, extend = false) {
  if (!S.pinsInUse()) return null;
  const zones = S.loadZones(), groups = S.loadGroups(), floors = S.loadFloors();
  const switchOf = zone => S.zoneSwitchEntityIds(zone)[0];
  const stateOf = entity => S.serverHaStates[entity]?.state;
  const slug = x => S.nameSlug(x.name) || x.id;
  const needed = pinNeeded({
    entities, extend,
    alarms: S.loadAlarms().map(a => {
      const entity = S.alarmSwitchEntityIds(a)[0], state = stateOf(entity);
      return { entity, ask_pin: !!a.ask_pin, zones: S.alarmSelectedZones(a, zones, groups, floors).map(switchOf), on: state === "on" ? true : state === "off" ? false : null };
    }),
    isArmed: zone => stateOf(zone) !== "off",
    scopeZones: entity => {
      if (entity === "switch.overwatch_zone_master") return zones.map(switchOf);
      const group = groups.find(g => entity === `switch.overwatch_zone_group_${slug(g)}`);
      if (group) return zones.filter(z => (group.zone_ids || []).includes(z.id)).map(switchOf);
      const zone = zones.find(z => S.zoneSwitchEntityIds(z).includes(entity));
      return zone ? [switchOf(zone)] : null;   // a floor counts as every zone
    },
  });
  return needed ? S.alarmPins.check(pin, pinDevice(who)) : null;
}

// Write down whose PIN disarmed what, naming the widest of the switches.
function notePinUse(who, person, entities, detail) {
  const names = entities.map(entity => {
    if (entity === "switch.overwatch_zone_master") return "all zones";
    const own = S.loadAlarms().find(a => S.alarmSwitchEntityIds(a).includes(entity))
      || S.loadGroups().find(g => entity === `switch.overwatch_zone_group_${S.nameSlug(g.name) || g.id}`)
      || S.loadZones().find(z => S.zoneSwitchEntityIds(z).includes(entity));
    return own?.name || entity;
  });
  const what = names.includes("all zones") ? "all zones" : names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
  S.alarmPins.note(person, `disarmed ${what}${detail || ""}`, pinDevice(who));
  console.log(`[HA-Overwatch] ${person} disarmed ${what}${detail || ""} with a PIN (${pinDevice(who).name})`);
}
