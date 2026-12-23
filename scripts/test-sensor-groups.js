// Sensor groups in zones: what in them is on, for alerts, reports and doors open when a zone is armed.
const assert = require("assert");
const path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { createSensorGroups } = require(path.join(core, "sensor-groups"));
const { alarmText } = require(path.join(core, "notify-message"));

const st = (state, name, extra) => ({ state, attributes: { friendly_name: name, ...extra } });
const states = {
  g: st("on", "Doors and Motion", { entity_id: ["door", "person", "gone"] }),
  door: st("on", "Screen Door"), person: st("off", "Person"), odd: st("on", "Odd"),
  oddGroup: st("on", "Odd group", { entity_id: ["odd"] }),
};
const types = { g: "motion", door: "door", person: "person", oddGroup: "motion" };
const groups = createSensorGroups({ states: () => states, isOn: s => s === "on", typeOf: id => types[id] || null });
const hit = id => ({ zone_raw_id: "z", zone_name: "Garage", matches: [{ entity_id: id, type: types[id], name: states[id].attributes.friendly_name }] });
const ids = id => groups.withMembers(hit(id)).matches.map(m => m.entity_id);

assert.deepStrictEqual(groups.activeIn("g"), ["door"]);
assert.deepStrictEqual(groups.activeIn("door"), ["door"], "not a group");
assert.strictEqual(alarmText({ alarms: [{ name: "Store" }], zones: [groups.withMembers(hit("g"))] }, "6:26 PM").message, "Door open in Garage at 6:26 PM. Screen Door");
states.person.state = "on";
assert.deepStrictEqual(ids("g"), ["door", "person"]);
assert.deepStrictEqual(groups.withMembers(hit("g"), ["door"]).matches.map(m => m.entity_id), ["person"], "not the door that was open already");
// A detection is never lost: nothing usable inside means the group itself counts.
assert.deepStrictEqual(ids("oddGroup"), ["oddGroup"]);
states.person.state = states.door.state = "off";
assert.deepStrictEqual(ids("g"), ["g"]);
assert.deepStrictEqual(groups.activeIn("g"), ["g"]);
console.log("sensor groups ok");
