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
  assert.deepStrictEqual(Object.keys(s).filter(id => editor.isMovement(s, id)), ["hall", "both", "nested", "unknown", "loop"]);
  assert.deepStrictEqual(Object.keys(s).filter(id => editor.isDoor(s, id)), ["door", "doors"]);
  assert.deepStrictEqual(editor.problems({ pause: { minutes: 15, motion: ["hall", "doors", "both", "gone"] } }, s).map(x => x.entity_id), ["doors"]);
  assert.strictEqual(editor.summary({ pause: { minutes: 15, doors: ["door"], motion: ["hall", "doors"] } }, s), "Disarms for 15 min, but Hall - Doors and Motion has no movement sensor in it");
}

// The lists under "Disarm when someone goes out": the doors and movement sensors of the Zone Editor, the rest apart (D-139).
{
  const editor = require("../ha-overwatch/overwatch/features/alarms/ow-alarm-pause-editor.js");
  const st = (name, device_class) => ({ state: "off", attributes: { friendly_name: name, device_class } });
  const s = { "binary_sensor.front": st("Front contact", "opening"), "binary_sensor.lock": st("Lock"), "binary_sensor.horn": st("Side Gate - House Car horn detected"), "binary_sensor.alarm": st("Side Gate Car alarm detected"), "binary_sensor.seen": st("Side Gate Person detected"), "binary_sensor.bell": st("Side Gate Doorbell", "occupancy"), "binary_sensor.new": st("New motion", "motion"), "binary_sensor.back": st("Back door", "door"), "binary_sensor.win": st("Window", "window"), "binary_sensor.hall": st("Hall", "motion"),
    "binary_sensor.hall2": st("Hall copy", "motion"), "binary_sensor.ghost": st("Ghost", "motion"), "binary_sensor.fridge": st("Fridge door", "door"), "binary_sensor.wifi": st("Wifi", "connectivity"), "binary_sensor.overwatch_x": st("Own", "motion"), "light.x": st("Lamp"), "binary_sensor.hold": st("Hold"),
    "binary_sensor.doors": { state: "off", attributes: { friendly_name: "All doors", entity_id: ["binary_sensor.front"] } } };
  const from = { zones: [{ id: "a", name: "Entry", sensors: ["binary_sensor.hall", "binary_sensor.hall2", "binary_sensor.ghost", "binary_sensor.win", "binary_sensor.back", "binary_sensor.horn", "binary_sensor.alarm", "binary_sensor.seen", "binary_sensor.bell", "binary_sensor.new"], ha_excluded_entities: ["binary_sensor.ghost", "binary_sensor.hold"] }, { id: "b", name: "Yard", sensors: [] }],
    pins: [{ name: "Front door", sensor_entity: "binary_sensor.front", zone_ids: ["a", "b"] }, { name: "Front lock", sensor_entity: "binary_sensor.lock", zone_id: "a" }, { name: "Front hold open", sensor_entity: "binary_sensor.hold", zone_id: "a" }],
    waiting: id => new Set(id === "a" ? ["binary_sensor.new"] : []),
    copies: id => (id.startsWith("binary_sensor.hall") ? ["binary_sensor.hall", "binary_sensor.hall2"] : [id]) };
  const rows = (kind, chosen) => editor.sensors(s, kind, chosen, from).map(r => `${r.name} | ${r.where}`);
  assert.deepStrictEqual(rows("doors", []), ["Front door | Entry, Yard", "Front lock | Entry"], "the doors of the Zone Editor, less what is ghosted, and nothing that only looks like one");
  assert.deepStrictEqual(rows("motion", []), ["Hall | Entry", "Side Gate Person detected | Entry"], "one row for the copies of a merged camera, none for sounds, a doorbell, or what is ghosted or waits");
  // What an alarm already has stays in sight and on top, whatever it is.
  assert.deepStrictEqual(rows("doors", ["binary_sensor.wifi", "binary_sensor.front", "binary_sensor.gone", "binary_sensor.hold"]),
    ["binary_sensor.gone | Not in Home Assistant now", "Front door | Entry, Yard", "Front hold open | Ignored in the Zone Editor", "Wifi | Not a door in the Zone Editor", "Front lock | Entry"]);
  const other = kind => editor.others(s, kind, ["binary_sensor.front"]).map(r => r.name);
  assert.deepStrictEqual(other("doors").slice(0, 3), ["All doors", "Back door", "Fridge door"], "doors first");
  assert.ok(other("doors").includes("Wifi") && !other("doors").includes("Own") && !other("doors").includes("Lamp"));
  assert.ok(!other("motion").includes("All doors"), "a group with only doors can never count as movement");
}
console.log("sensor groups ok");
