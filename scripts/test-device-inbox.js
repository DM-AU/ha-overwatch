// Tests for the devices to sort out (ha-overwatch/overwatch/server-modules/core/device-inbox.js, D-069).
// Run: node scripts/test-device-inbox.js
"use strict";
process.env.OW_NO_TIMERS = "1";
const fs = require("fs"), path = require("path"), assert = require("assert");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const S = require(path.join(core, "shared"));
const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "ow-inbox-"));
S.DATA_DIR = tmp;
S.safeDataPath = rel => path.join(tmp, rel);
let bumps = 0;
S.bumpDataVersion = () => { S.dataVersion = ++bumps; };
for (const part of ["zones-pins-floors", "device-changes", "device-inbox"]) require(path.join(core, part));

// Only the lists of a zone file change; the shape and unknown lines stay, and older ways to write a list are read.
const yaml = "id: k\nname: \"Kitchen\"\nha_area_id: kit\npoints:\n - [1, 2]\n - [3, 4]\nsensors:\n - binary_sensor.pir\ncameras:\nlights: [light.a, light.b]\nsirens:\n";
let out = S.editZoneLists(yaml, { add: { sensors: ["binary_sensor.new", "binary_sensor.pir"], ha_excluded_entities: ["light.a"] }, remove: { lights: ["light.b"] } });
assert.strictEqual(out, "id: k\nname: \"Kitchen\"\nha_area_id: kit\npoints:\n - [1, 2]\n - [3, 4]\nsensors:\n - binary_sensor.new\n - binary_sensor.pir\ncameras:\nlights:\n - light.a\nsirens:\nha_excluded_entities:\n - light.a\n");
assert.ok(!S.editZoneLists("id: k\nsensor_ids:\n  - entity_id: binary_sensor.x\n", { remove: { sensors: ["binary_sensor.x"] } }).includes("binary_sensor.x"));

const zones = path.join(tmp, "config", "zones");
fs.mkdirSync(zones, { recursive: true });
fs.writeFileSync(path.join(zones, "index.json"), '["k.yaml","h.yaml","y.yaml"]');
fs.writeFileSync(path.join(zones, "k.yaml"), yaml.replace("lights: [light.a, light.b]", "lights:\n - light.shed"));
fs.writeFileSync(path.join(zones, "h.yaml"), "id: h\nname: Hallway\nha_area_id: hall\nfloor_id: f1\nsensors:\n");
fs.writeFileSync(path.join(zones, "y.yaml"), "id: y\nname: Yard\nsensors:\n");
const file = id => fs.readFileSync(path.join(zones, `${id}.yaml`), "utf8");

const state = (dc, name) => ({ state: "off", attributes: { device_class: dc, friendly_name: name } });
S.serverHaStates = {
  "binary_sensor.pir": state("motion"), "binary_sensor.door": state("door", "Back door"), "camera.cam": state(), "binary_sensor.cam_person_detected": state(undefined, "Cam person detected"),
  "light.shed": state(), "binary_sensor.leak": state("moisture"), "switch.plug": state(), "camera.overwatch_alert_1": state(), "binary_sensor.attic": state("motion"),
};
const device = (id, area_id, name = id) => ({ id, name, area_id });
S.haRegistry = {
  loaded: true, areas: [{ area_id: "kit", name: "Kitchen" }, { area_id: "hall", name: "Hall" }, { area_id: "shed", name: "Shed" }, { area_id: "attic", name: "Attic" }],
  devices: [device("pir", "kit"), device("door", "kit"), device("cam", "kit"), device("shed", "shed"), device("leak", null), device("plug", "kit"), device("attic", "attic")],
  entities: [["binary_sensor.pir", "pir"], ["binary_sensor.door", "door"], ["camera.cam", "cam"], ["binary_sensor.cam_person_detected", "cam"], ["light.shed", "shed"], ["binary_sensor.leak", "leak"], ["switch.plug", "plug"], ["camera.overwatch_alert_1", "plug"], ["binary_sensor.attic", "attic"]]
    .map(([entity_id, device_id]) => ({ entity_id, device_id })),
};
const names = list => list.map(i => `${i.zone || "-"}:${i.name}:${i.what}`);
const act = (action, entity_ids, more = {}) => S.changeDeviceInbox({ action, entity_ids, ...more });

(async () => {
  // A device is one item. What a zone uses, also by hand from another area, does not wait; a plug is nothing for a zone.
  let box = S.deviceInbox();
  assert.deepStrictEqual(names(box.waiting), ["Kitchen:cam:Camera, detection", "Kitchen:door:Door sensor"]);
  assert.deepStrictEqual(names(box.loose), ["-:attic:Motion sensor", "-:leak:Moisture sensor"]);
  assert.strictEqual(box.count, 2);
  assert.strictEqual(S.deviceInboxCount(), 2);

  // Waiting means not watched.
  assert.ok(!S.allZoneTriggerSourceIds().has("binary_sensor.door"));

  // Add: sensors to the zone file, a door as a door pin.
  box = await act("add", ["binary_sensor.door"], { zone_id: "k" });
  let pins = S.loadPins("door_pins");
  assert.deepStrictEqual([pins.length, pins[0].name, pins[0].zone_ids, pins[0].x], [1, "Back door", ["k"], null]);
  assert.ok(S.allZoneTriggerSourceIds().has("binary_sensor.door"));
  assert.deepStrictEqual(names(box.waiting), ["Kitchen:cam:Camera, detection"]);
  assert.strictEqual(S.deviceInboxCount(), 1);

  // One part of a device; ghosting keeps it in the zone's list, ignored.
  box = await act("add", ["camera.cam"], { zone_id: "k" });
  assert.deepStrictEqual(names(box.waiting), ["Kitchen:cam:Detection"]);
  box = await act("ghost", ["binary_sensor.cam_person_detected"], { zone_id: "k" });
  assert.strictEqual(box.count, 0);
  assert.strictEqual(file("k").split("binary_sensor.cam_person_detected").length, 3);
  assert.ok(file("k").includes("points:\n - [1, 2]\n - [3, 4]\n") && !S.allZoneTriggerSourceIds().has("binary_sensor.cam_person_detected"));

  // No zone: ignore, show again, or a zone of choice.
  box = await act("ignore", ["binary_sensor.leak"]);
  assert.deepStrictEqual([names(box.loose).length, names(box.ignored)], [1, ["-:leak:Moisture sensor"]]);
  box = await act("unignore", ["binary_sensor.leak"]);
  assert.strictEqual(box.ignored.length, 0);
  box = await act("add", ["binary_sensor.leak"], { zone_id: "y" });
  assert.deepStrictEqual(names(box.loose), ["-:attic:Motion sensor"]);
  assert.ok(file("y").includes("binary_sensor.leak"));

  // Moved in Home Assistant: keep, or move with it. One added by hand (light.shed) is never asked about.
  await S.deviceChangesOnRegistry();
  S.haRegistry.devices.find(d => d.id === "door").area_id = "hall";
  S.haRegistry.devices.find(d => d.id === "pir").area_id = "hall";
  await S.deviceChangesOnRegistry();
  box = S.deviceInbox();
  assert.deepStrictEqual(box.decide.map(i => `${i.name}:${i.reason}:${i.to_zone}`), ["door:moved to area Hall:Hallway", "pir:moved to area Hall:Hallway"]);
  assert.strictEqual(box.waiting.length, 0, "it is still used in the old zone, so it does not wait in the new one");
  box = await act("keep", ["binary_sensor.pir"], { zone_id: "k" });
  assert.strictEqual(box.decide.length, 1);
  box = await act("move", ["binary_sensor.door"], { zone_id: "k", to_zone_id: "h" });
  pins = S.loadPins("door_pins");
  assert.deepStrictEqual([box.count, pins.length, pins[0].zone_ids], [0, 1, ["h"]]);
  S.haRegistry.devices.find(d => d.id === "pir").area_id = "shed";
  assert.strictEqual(S.deviceInbox().decide.length, 1, "it moved again, so the question is back");

  // Gone from Home Assistant.
  S.haRegistry.entities = S.haRegistry.entities.filter(e => e.entity_id !== "camera.cam");
  delete S.serverHaStates["camera.cam"];
  await S.deviceChangesOnRegistry();
  assert.ok(S.deviceInbox().decide.some(i => /removed/.test(i.reason) && !i.to_zone_id));
  await act("remove", ["camera.cam"], { zone_id: "k" });
  assert.ok(!file("k").includes("camera.cam"));

  // A door that two zones use only leaves the one.
  S.savePin("door_pins", { ...S.loadPins("door_pins")[0], zone_ids: ["h", "k"], zone_id: "h" });
  await act("remove", ["binary_sensor.door"], { zone_id: "h" });
  assert.deepStrictEqual(S.loadPins("door_pins")[0].zone_ids, ["k"]);

  // Refused: what a zone cannot use, a zone that is gone, bad input, and everything while the lists are not loaded.
  await assert.rejects(act("add", ["switch.plug"], { zone_id: "k" }), /cannot use/);
  await assert.rejects(act("add", ["binary_sensor.attic"], { zone_id: "nope" }), /no longer exists/);
  await assert.rejects(act("add", ["binary_sensor.x\n - y"], { zone_id: "k" }), /No devices/);
  await assert.rejects(act("burn", ["binary_sensor.attic"]), /Unknown/);
  S.haRegistry = { ...S.haRegistry, loaded: false };
  assert.deepStrictEqual([S.deviceInbox().ready, S.deviceInbox().count], [false, 0]);
  await assert.rejects(act("ignore", ["binary_sensor.attic"]), /not loaded/);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("device inbox tests passed");
})().catch(e => { console.error(e); process.exit(1); });
