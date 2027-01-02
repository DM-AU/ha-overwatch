/* HA Overwatch server: runs "Disarm when someone is let in" (gate-access.js, D-145) on the live home.
 * startGateAccess() is called once by ha-listener.js, which also passes on state changes and service calls. */
const { createGateAccess, isGate } = require("./gate-access");
const { jsonFile } = require("./json-file");
const S = require("./shared");

const KEEP_PEOPLE = 200;
const DOOR_CLASSES = ["door", "garage_door", "opening", "gate", "garage"];

const entities = () => S.haRegistry.entities || [];
const friendly = id => S.serverHaStates[id]?.attributes?.friendly_name || id;
const deviceOf = id => entities().find(e => e.entity_id === id)?.device_id || null;
function deviceName(id) {
  const device = (S.haRegistry.devices || []).find(d => d.id === deviceOf(id));
  return device?.name_by_user || device?.name || null;
}
const beside = id => { const device = deviceOf(id); return device ? entities().filter(e => e.device_id === device).map(e => e.entity_id) : []; };
// The gate's own sensor for open and closed, on the same device in Home Assistant.
const doorOf = gate => {
  const fits = beside(gate).filter(id => /^(binary_sensor|cover)\./.test(id) && DOOR_CLASSES.includes(S.serverHaStates[id]?.attributes?.device_class));
  return fits.find(id => id.startsWith("binary_sensor.")) || fits[0] || null;
};
const gateName = gate => deviceName(gate) || friendly(gate);
/* As the Zone Editor calls a door, or as its gate is called. A pin that only has the sensor's own name says nothing better: then
 * the device's name, when that is about this one door: "Front Door", not "Front Door Contact Sensor". */
const isDoor = id => DOOR_CLASSES.includes(S.serverHaStates[id]?.attributes?.device_class);
function doorName(id) {
  const own = S.loadPins("door_pins").find(p => (p.sensor_entity || p.control_entity) === id && p.name)?.name, near = beside(id), device = deviceName(id);
  if (own && own !== friendly(id)) return own;
  const only = /\b(door|gate)\b/i.test(device || "") && near.filter(isDoor).length < 2;
  return ((only || near.some(e => isGate(S.serverHaStates[e]))) && device) || friendly(id);
}

/* Doors in the Zone Editor with a control, such as a garage door, that are not at a gate with access control. Some doors have
 * several buttons: those on the same device that say open or unlock count as well. */
function openable() {
  const own = pin => [pin.sensor_entity, pin.control_entity].filter(Boolean);
  return S.loadPins("door_pins").flatMap(pin => {
    const control = pin.control_entity, moves = /^(lock|cover)\./.test(control || ""), id = pin.sensor_entity || (moves && control);
    if (!control || !id || own(pin).some(e => beside(e).some(x => isGate(S.serverHaStates[x])))) return [];
    const buttons = control.startsWith("button.") ? beside(control).filter(e => e.startsWith("button.") && /\b(open|unlock)\b/i.test(friendly(e))) : [];
    return [{ id, door: id, watch: [pin.sensor_entity, moves && control].filter(Boolean), openers: [control, ...buttons] }];
  });
}

// The doors of the gates where someone is let in for this alarm.
const letInDoors = alarm => (alarm.let_in?.off ? [] : alarm.let_in?.gates || []).map(id => (isGate(S.serverHaStates[id]) ? doorOf(id) : id)).filter(Boolean);

/* alarmRules, alarmTimers, alarmAuto, who: as in ha-listener.js */
function startGateAccess({ alarmRules, alarmTimers, alarmAuto, who }) {
  const file = jsonFile("gate_people.json", 0o600), saved = file.load();
  let people = Array.isArray(saved) ? saved.filter(n => typeof n === "string") : [];   // who was let in lately, the last one first
  const live = id => S.recentAlarmTriggeredState().alarms.find(a => a.raw_id === id);

  const access = createGateAccess({
    listAlarms: S.loadAlarms, doorOf, deviceOf, openable, isOpen: S.isTriggeredStateValue,
    nameOf: id => (isGate(S.serverHaStates[id]) ? gateName(id) : doorName(id)),
    openSince: id => (S.isTriggeredStateValue(S.serverHaStates[id]?.state) ? Date.parse(S.serverHaStates[id].last_changed) || null : null),
    isArming: id => !!live(id)?.arming_ends_at,
    learn: name => {
      if (people[0] === name) return;
      people = [name, ...people.filter(n => n !== name)].slice(0, KEEP_PEOPLE);
      file.save(people);
    },
    letIn: (id, minutes, { gate, door, why, by }) => {
      console.log(`[HA-Overwatch] ${why}: alarm ${id} is disarmed if it is on`);
      const level = alarmAuto.onAccess(id, why, door), source = { by: `because ${why}`, sure: true, entity: gate };
      const alarm = S.loadAlarms().find(a => a.id === id), still = alarm?.rearm === "quiet";
      if (!level) { who.during(source, () => alarmTimers.pause(id, minutes, by, door ? { [door]: S.isTriggeredStateValue(S.serverHaStates[door]?.state) } : {}, { still })); return; }
      // Its automatic rules leave a triggered alarm to people, and someone who was let in is one.
      const now = live(id);
      if (now?.triggered_armed || now?.pending_ends_at) who.during(source, () => alarmRules.setLevel(S.alarmSwitchEntityIds(alarm)[0], level, false));
      alarmAuto.evaluate();
    },
  });

  // For the alarm editor: the gates and doors that say who was let in, and the people they named.
  S.gateAccess = () => ({
    gates: Object.values(S.serverHaStates).filter(isGate).map(s => { const door = doorOf(s.entity_id); return { id: s.entity_id, name: gateName(s.entity_id), door: door && doorName(door) }; })
      .concat(openable().map(d => ({ id: d.id, name: doorName(d.id), door: doorName(d.door), only_ha: true })))
      .sort((a, b) => !!a.only_ha - !!b.only_ha || a.name.localeCompare(b.name, undefined, { numeric: true })),
    people: [...people].sort((a, b) => a.localeCompare(b)),
  });
  return { onState: access.onState, onCall: (data, context) => access.onCall(data, who.sourceOf(context).by) };
}

module.exports = { startGateAccess, doorName, letInDoors };
