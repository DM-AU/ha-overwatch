/* HA Overwatch server: the doors and movement sensors an alarm watches for someone going out (D-142).
 * An alarm's `pause` and `auto` can name whole zones, groups and floors (`doors_in`, `motion_in`). alarmsWithSensors() gives the
 * saved alarms with the sensors those have now added to `doors` and `motion`, worked out by the same function as the alarm editor
 * shows them with (features/alarms/ow-alarm-sensor-picker.js). Do not save what it returns. */
const picker = require("../../features/alarms/ow-alarm-sensor-picker");
const S = require("./shared");

const LIST_FOR_MS = 60000;
// It is asked for at every state change, and reading every zone file then would be slow: only after something was saved, and once
// a minute because what a sensor is can become known later.
let list = [], version = null, listAt = 0;

const hasZones = part => !!part && (picker.anyScope(part.doors_in) || picker.anyScope(part.motion_in));

function alarmsWithSensors() {
  if (version === S.dataVersion && Date.now() - listAt < LIST_FOR_MS) return list;
  const alarms = S.loadAlarms();
  if (alarms.some(a => hasZones(a.pause) || hasZones(a.auto))) {
    const decide = S.deviceInbox().decide;
    const home = {
      zones: S.loadZones(), groups: S.loadGroups(), floors: S.loadFloors(), pins: S.loadPins("door_pins"),
      waiting: id => new Set(decide.filter(i => i.zone_id === id).flatMap(i => i.entities.map(e => e.id))),
    };
    const full = part => (hasZones(part) ? picker.expand(part, S.serverHaStates || {}, home) : part);
    list = alarms.map(a => ({ ...a, pause: full(a.pause), auto: full(a.auto) }));
  } else list = alarms;
  version = S.dataVersion;
  listAt = Date.now();
  return list;
}

module.exports = { alarmsWithSensors };
