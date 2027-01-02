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

// Movement in a group: never its doors, also in a group inside it (the pause of an alarm, D-047).
{
  const st = (cls, members) => ({ state: "off", attributes: { device_class: cls, entity_id: members } });
  const s = { door: st("door"), hall: st("motion"), odd: st(), doors: st(undefined, ["door"]), both: st("motion", ["door", "hall"]),
    nested: st(undefined, ["doors", "both"]), unknown: st("motion", ["odd"]), loop: st(undefined, ["loop", "hall"]) };
  Object.entries(s).forEach(([id, x]) => { x.attributes.friendly_name = { doors: "Hall - Doors and Motion" }[id] || id; if (!x.attributes.entity_id) delete x.attributes.entity_id; });
  const g = createSensorGroups({ states: () => s, isOn: x => x === "on", typeOf: (id, x) => x?.attributes.device_class || null });
  const want = { door: ["door"], hall: ["hall"], doors: [], both: ["hall"], nested: ["hall"], unknown: ["unknown"], loop: ["hall"] };
  for (const [id, sensors] of Object.entries(want)) assert.deepStrictEqual(g.movementIn(id), sensors, id);
  const editor = require("../ha-overwatch/overwatch/features/alarms/ow-alarm-pause-editor.js");
  const picker = require("../ha-overwatch/overwatch/features/alarms/ow-alarm-sensor-picker.js");
  assert.deepStrictEqual(Object.keys(s).filter(id => picker.isMovement(s, id)), ["hall", "both", "nested", "unknown", "loop"]);
  assert.deepStrictEqual(Object.keys(s).filter(id => picker.isDoor(s, id)), ["door", "doors"]);
  assert.deepStrictEqual(editor.problems({ pause: { minutes: 15, motion: ["hall", "doors", "both", "gone"] } }, s).map(x => x.entity_id), ["doors"]);
  assert.strictEqual(editor.summary({ pause: { minutes: 15, doors: ["door"], motion: ["hall", "doors"] } }, s), "Disarms for 15 min, but Hall - Doors and Motion has no movement sensor in it");
}
console.log("sensor groups ok");
