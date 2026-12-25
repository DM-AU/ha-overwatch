// Tests for one camera from several integrations (core/ow-camera-merges.js and server-modules/core/camera-merges.js, D-091).
// Run: node scripts/test-camera-merges.js
"use strict";
process.env.OW_NO_TIMERS = "1";
const fs = require("fs"), path = require("path"), assert = require("assert");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const S = require(path.join(core, "shared"));
const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "ow-merge-"));
S.DATA_DIR = tmp;
S.safeDataPath = rel => path.join(tmp, rel);
S.bumpDataVersion = () => { S.dataVersion = (S.dataVersion || 0) + 1; };
S.nameSlug = n => String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, "_");
S.loadConfig = () => ({});
for (const part of ["zones-pins-floors", "alarm-state", "alarm-pictures", "device-changes", "device-inbox", "live-camera"]) require(path.join(core, part));
const scopes = require(path.join(core, "automation-scopes"));

// A porch camera three times: a recorder's copy that cannot be told by its hardware, the camera's own integration, and a
// leftover of the recorder that is offline. A yard camera with two lenses, and a shed camera that is nobody's twin.
const T0 = Date.parse("2026-01-01T08:00:00Z"), iso = ms => new Date(ms).toISOString();
const states = S.serverHaStates = {}, devices = [], entities = [];
const mac = m => ({ connections: [["mac", m]] });
function device(id, name, platform, list, extra = {}) {
  devices.push({ id, name, area_id: "front", ...extra });
  for (const [entity_id, original_name, state = entity_id.startsWith("camera.") ? "idle" : "off"] of list) {
    entities.push({ entity_id, device_id: id, platform, original_name });
    states[entity_id] = { state, last_changed: iso(T0), attributes: { friendly_name: `${name} ${original_name}` } };
  }
}
device("nvr", "Porch", "unifiprotect", [["camera.porch_high", "High resolution channel"], ["camera.porch_low", "Low resolution channel"], ["binary_sensor.porch_person", "Person detected"], ["binary_sensor.porch_vehicle", "Vehicle detected"], ["binary_sensor.porch_barking", "Barking detected"]], mac("02:52:4c:00:00:01"));
device("own", "Porch camera", "reolink", [["camera.porch_clear", "Clear"], ["camera.porch_fluent", "Fluent"], ["binary_sensor.porch_own_person", "Person"], ["binary_sensor.porch_own_vehicle", "Vehicle"], ["binary_sensor.porch_own_animal", "Animal"], ["light.porch_floodlight", "Floodlight"]], { serial_number: "SN12345678", ...mac("ec:71:db:00:12:34") });
device("old", "Porch camera", "unifiprotect", [["camera.porch_old", "High resolution channel", "unavailable"], ["binary_sensor.porch_old_person", "Person detected", "unavailable"]], mac("EC71DB001234"));
device("yard", "Yard", "reolink", [["camera.yard_clear_lens_0", "Clear lens 0"], ["camera.yard_clear_lens_1", "Clear lens 1"], ["camera.yard_fluent_lens_0", "Fluent lens 0"], ["binary_sensor.yard_own_person", "Person"]]);
device("yardmain", "Yard Main", "unifiprotect", [["camera.yard_main", "High resolution channel"], ["binary_sensor.yard_main_person", "Person detected"]]);
device("yardzoom", "Yard Zoom", "unifiprotect", [["camera.yard_zoom", "High resolution channel"]]);
device("shed", "Shed", "onvif", [["camera.shed", "Main"], ["binary_sensor.shed_person", "Person"]]);
S.haRegistry = { loaded: true, areas: [{ area_id: "front", name: "Front" }], devices, entities };

const dir = path.join(tmp, "config", "zones");
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, "index.json"), '["f.yaml","y.yaml"]');
const front = `id: f
name: "Front"
ha_area_id: front
camera_order: "camera.porch_clear=2,camera.shed=1"
points:
 - [1, 2]
sensors:
 - binary_sensor.porch_person
 - binary_sensor.porch_vehicle
 - binary_sensor.porch_own_person
 - binary_sensor.porch_own_vehicle
 - binary_sensor.porch_old_person
 - binary_sensor.shed_person
cameras:
 - camera.porch_clear
 - camera.porch_high
 - camera.porch_old
 - camera.shed
lights:
 - light.porch_floodlight
ha_excluded_entities:
 - camera.porch_high
 - camera.porch_old
 - binary_sensor.porch_vehicle
 - binary_sensor.porch_own_vehicle
`;
const yard = "id: y\nname: \"Yard\"\ncameras:\n - camera.yard_main\n - camera.yard_clear_lens_0\nsensors:\n - binary_sensor.yard_main_person\n";
fs.writeFileSync(path.join(dir, "f.yaml"), front);
fs.writeFileSync(path.join(dir, "y.yaml"), yard);
const file = id => fs.readFileSync(path.join(dir, `${id}.yaml`), "utf8"), lists = id => S.zoneFileLists(file(id));
const zone = id => S.loadZones().find(z => z.id === id);
const set = (id, state, at = Date.now()) => { const was = states[id].state; states[id] = { ...states[id], state, last_changed: iso(at) }; S.noteDetectionStart(id, was, states[id]); };

// Finding them. The hardware alone finds only the leftover, and a merge needs two that work.
assert.deepEqual(S.cameraSuggestions(), []);
let t = T0;
const visit = (ids, gaps) => { t += 120000; ids.forEach((id, i) => set(id, "on", t + gaps[i])); ids.forEach(id => set(id, "off", t + 9000)); };
for (let i = 0; i < 5; i++) visit(["binary_sensor.porch_own_person", "binary_sensor.porch_person"], [0, 900]);
assert.deepEqual(S.cameraSuggestions(), [], "five times can be chance");
visit(["binary_sensor.porch_person", "binary_sensor.porch_own_person"], [0, 1200]);
for (let i = 0; i < 9; i++) visit(["binary_sensor.shed_person", "binary_sensor.porch_person"], [0, i < 4 ? 500 : 6000]);   // the next camera sees people walk on
let found = S.cameraSuggestions();
assert.equal(found.length, 1);
assert.deepEqual(found[0].plan.copies.map(c => `${c.device}:${c.used ? "used" : "unused"}`).sort(), ["nvr:used", "old:unused", "own:used"], "the leftover joins through the camera it was, and is not used");
assert.match(found[0].why, /same moments/);
assert.deepEqual(found[0].zone_ids, ["f"]);
const plan = found[0].plan;
assert.deepEqual([plan.name, plan.video, plan.source, plan.views[0].camera, plan.views[0].backup, plan.low[0]], ["Porch", "unifiprotect", "both", "camera.porch_high", "camera.porch_clear", "camera.porch_low"], "the recorder's picture first, the other as its backup");
assert.deepEqual(plan.sensors.map(g => `${g.label}:${g.on}:${g.ids.length}`), ["Person:true:2", "Vehicle:false:2", "Animal:true:1"], "what the zone ignored stays ignored, barking keeps waiting to be added");
assert.deepEqual(plan.controls, [{ name: "Floodlight", source: "Reolink" }]);
assert.equal(S.deviceInbox().same.length, 1);
assert.ok(S.deviceInbox().waiting.flatMap(i => i.entities.map(e => e.id)).includes("binary_sensor.porch_barking"));

// "Not the same" is remembered, and merging them after all still works.
const three = ["nvr", "own", "old"];
S.changeCameraMerges({ action: "apart", devices: three });
assert.deepEqual(S.cameraSuggestions(), []);
fs.writeFileSync(path.join(tmp, "config", "cam_low_res.json"), '{"camera.shed":"camera.x"}');
S.changeCameraMerges({ action: "merge", devices: three, choice: { name: "Front porch" } });
const id = S.cameraMerges.all[0].id;
assert.deepEqual(lists("f"), {
  sensors: ["binary_sensor.porch_person", "binary_sensor.porch_own_person", "binary_sensor.porch_vehicle", "binary_sensor.porch_own_vehicle", "binary_sensor.porch_own_animal", "binary_sensor.shed_person"],
  cameras: ["camera.porch_high", "camera.shed"], lights: ["light.porch_floodlight"], ha_excluded_entities: ["binary_sensor.porch_vehicle", "binary_sensor.porch_own_vehicle"],
});
assert.match(file("f"), /^camera_order: "camera.porch_high=2,camera.shed=1"$/m, "its place in the grid stays");
assert.match(file("f"), /points:\n - \[1, 2\]/);
assert.equal(file("y"), yard, "a zone without the camera is not touched");
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, "config", "cam_low_res.json"))), { "camera.shed": "camera.x", "camera.porch_high": "camera.porch_low" });
const waiting = S.deviceInbox().waiting.flatMap(i => i.entities.map(e => e.id));
assert.deepEqual(waiting.filter(e => /porch/.test(e)), ["binary_sensor.porch_barking"], "nothing of the other copies waits to be sorted out");

// One detection, however many copies report it.
const seen = () => S.zoneDetections(zone("f")).map(m => [m.entity_id, m.type, Date.parse(m.last_changed) - T0].join());
set("binary_sensor.porch_own_person", "on", T0 + 1000);
assert.deepEqual(seen(), ["binary_sensor.porch_person,person,1000"], "under one id, whichever copy saw it");
set("binary_sensor.porch_person", "on", T0 + 1900);
assert.deepEqual(seen(), ["binary_sensor.porch_person,person,1000"], "from when the first one saw it");
set("binary_sensor.porch_person", "off", T0 + 5000);
assert.equal(S.isDetecting("binary_sensor.porch_person"), true, "on until the last copy stops");
assert.equal(S.buildTriggeredSnapshot().front, true);
set("binary_sensor.porch_own_person", "off", T0 + 7000);
assert.deepEqual([S.isDetecting("binary_sensor.porch_person"), S.detectionChangedAt("binary_sensor.porch_person"), seen().length], [false, T0 + 7000, 0]);
set("binary_sensor.porch_person", "unavailable");
assert.equal(S.isDetecting("binary_sensor.porch_person"), false, "one copy offline: the other one says");
assert.ok(!S.alarmArmCheck || !JSON.stringify((S.loadAlarms = () => [{ id: "a", members: { zone_ids: ["f"] } }], S.loadGroups = () => [], S.loadFloors = () => [], S.alarmArmCheck("a"))).includes("porch"), "and it does not stop an alarm from being armed cleanly");
set("binary_sensor.porch_own_person", "unavailable");
assert.equal(S.isDetecting("binary_sensor.porch_person"), null);
set("binary_sensor.porch_own_person", "off"); set("binary_sensor.porch_person", "off");

// Pictures: from the chosen copy, or the other while it is offline.
assert.deepEqual(S.detectingCameraIds("f", "binary_sensor.porch_own_person"), ["camera.porch_high"]);
assert.deepEqual(S.otherCameraIds(["f"], ["camera.porch_clear"]), ["camera.shed"]);
assert.deepEqual(S.backupCameraIds("f", ["camera.porch_high"]), [{ id: "camera.porch_clear", same: true }, { id: "camera.shed", same: false }]);
assert.equal(S.cameraMerges.working("camera.porch_high"), "camera.porch_high");
set("camera.porch_high", "unavailable");
assert.equal(S.cameraMerges.working("camera.porch_high"), "camera.porch_clear");
assert.deepEqual(S.backupCameraIds("f", ["camera.porch_high"])[0], { id: "camera.porch_high", same: true });
set("camera.porch_high", "idle");

// Live video comes from the copy that has it, and such a copy is suggested first.
const features = (e, n) => { states[e] = { ...states[e], attributes: { ...states[e].attributes, supported_features: n } }; };
features("camera.porch_high", 0); features("camera.porch_low", 0); features("camera.porch_clear", 2);
assert.deepEqual([S.cameraMerges.live("camera.porch_high"), S.cameraMerges.working("camera.porch_high"), S.cameraMerges.live("camera.shed")], ["camera.porch_clear", "camera.porch_high", "camera.shed"]);
assert.equal(S.changeCameraMerges({ action: "plan", devices: ["nvr", "own"] }).plan.video, "reolink");
set("camera.porch_clear", "unavailable");
assert.equal(S.cameraMerges.live("camera.porch_high"), "camera.porch_high", "still pictures are better than none");
set("camera.porch_clear", "idle");
features("camera.porch_high", 2); features("camera.porch_low", 2);

// Automations start once for both, and only name what was chosen.
const two = ["binary_sensor.porch_person", "binary_sensor.porch_own_person"];
let made = scopes.stateTriggers([...two, "binary_sensor.shed_person"], "on", "00:00:05");
assert.deepEqual(made, [{ trigger: "state", entity_id: ["binary_sensor.shed_person"], to: "on", for: "00:00:05" }, { trigger: "template", value_template: "{{ is_state('binary_sensor.porch_person', 'on') or is_state('binary_sensor.porch_own_person', 'on') }}", for: "00:00:05" }]);
assert.deepEqual(scopes.copiesTriggerOf(made[1]), { entity_id: two, to: "on" });
assert.deepEqual(scopes.copiesTriggerOf(scopes.stateTriggers(two, "off")[0]), { entity_id: two, to: "off" });
assert.equal(scopes.copiesTriggerOf({ trigger: "template", value_template: "{{ is_state('a.b', 'on') }}" }), null);
assert.deepEqual(scopes.withCopies([], () => scopes.stateTriggers(two, "on")), [{ trigger: "state", entity_id: two, to: "on" }], "as before the merge");
assert.deepEqual(scopes.stateTriggers(["light.a"], "on"), [{ trigger: "state", entity_id: ["light.a"], to: "on" }]);

// One source only: the other one counts while the chosen one is offline.
S.changeCameraMerges({ action: "change", merge: id, choice: { source: "unifiprotect" } });
assert.equal(S.cameraMerges.all[0].name, "Front porch");
set("binary_sensor.porch_own_person", "on");
assert.deepEqual([seen().length, S.buildTriggeredSnapshot().front], [0, false]);
assert.deepEqual(scopes.sourcesOf(zone("f")).trigger_ids, ["binary_sensor.porch_person", "binary_sensor.porch_own_animal", "binary_sensor.shed_person"], "the only copy that has a detection counts");
set("binary_sensor.porch_person", "unavailable");
assert.deepEqual([seen().length, S.buildTriggeredSnapshot().front], [1, true]);
assert.ok(!scopes.sourcesOf(zone("f")).trigger_ids.includes("binary_sensor.porch_own_person"), "an automation is not made again for a copy that is offline");
set("binary_sensor.porch_person", "off"); set("binary_sensor.porch_own_person", "off");

// Another picture, then back to separate cameras: the zones and low-res choices are exactly as they were.
S.changeCameraMerges({ action: "change", merge: id, choice: { video: "reolink", source: "both" } });
assert.deepEqual(lists("f").cameras, ["camera.porch_clear", "camera.shed"]);
assert.match(file("f"), /camera_order: "camera.porch_clear=2,camera.shed=1"/);
assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, "config", "cam_low_res.json")))["camera.porch_clear"], "camera.porch_fluent");
S.changeCameraMerges({ action: "separate", merge: id });
const sorted = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [...v].sort()]));
assert.deepEqual(sorted(lists("f")), sorted(S.zoneFileLists(front)));
assert.match(file("f"), /camera_order: "camera.porch_clear=2,camera.shed=1"/);
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, "config", "cam_low_res.json"))), { "camera.shed": "camera.x" });
assert.deepEqual([S.cameraMerges.all, S.cameraSuggestions()], [[], []], "and it is not suggested again at once");

// The leftover joins later: it is still a leftover, and not a second view of the camera.
const joined = () => S.cameraMerges.all[0], unusedOf = m => m.copies.filter(c => !c.used).map(c => c.device);
S.changeCameraMerges({ action: "merge", devices: ["nvr", "own"] });
assert.equal(S.changeCameraMerges({ action: "plan", merge: joined().id, devices: ["old"] }).plan.views.length, 1);
S.changeCameraMerges({ action: "change", merge: joined().id, devices: ["old"] });
assert.deepEqual([joined().views.map(v => v.camera), unusedOf(joined()), lists("f").cameras], [["camera.porch_high"], ["old"], ["camera.porch_high", "camera.shed"]]);
// 0.05.37.15 to .20 made it a second view, shown with the picture of the first. That is put right, once it is surely offline.
S.changeCameraMerges({ action: "change", merge: joined().id, choice: { unused: [] } });
const asBefore = () => S.saveCameraMerges(S.cameraMerges.all.map(({ checked, ...m }) => m));
asBefore();
assert.deepEqual([joined().views.length, lists("f").cameras.length], [2, 3]);
set("camera.porch_old", "unavailable");
S.repairCameraMerges();
assert.equal(joined().views.length, 2, "offline for a moment only, as after a restart of Home Assistant");
set("camera.porch_old", "unavailable", T0);
S.repairCameraMerges();
assert.deepEqual([joined().views.map(v => v.camera), unusedOf(joined()), lists("f").cameras], [["camera.porch_high"], ["old"], ["camera.porch_high", "camera.shed"]]);
S.changeCameraMerges({ action: "separate", merge: joined().id });
assert.deepEqual(sorted(lists("f")), sorted(S.zoneFileLists(front)));

// Two lenses: one device of its own integration, two of the recorder. Both views stay.
S.changeCameraMerges({ action: "merge", devices: ["yard", "yardmain", "yardzoom"] });
const m = S.cameraMerges.all[0];
assert.deepEqual([m.name, ...m.views.map(v => `${v.label}=${v.camera}/${v.backup}`)], ["Yard", "Main=camera.yard_main/camera.yard_clear_lens_0", "Zoom=camera.yard_zoom/camera.yard_clear_lens_1"]);
assert.deepEqual(lists("y"), { cameras: ["camera.yard_main", "camera.yard_zoom"], sensors: ["binary_sensor.yard_main_person", "binary_sensor.yard_own_person"] });
assert.equal(S.cameraMerges.nameOf("camera.yard_zoom"), "Yard Zoom");
assert.throws(() => S.changeCameraMerges({ action: "merge", devices: ["yard", "shed"] }), /already part/);
S.changeCameraMerges({ action: "change", merge: m.id, choice: { video: "reolink" } });
assert.deepEqual(S.cameraMerges.all[0].views.map(v => `${v.label}=${v.camera}/${v.backup}`), ["Main=camera.yard_clear_lens_0/camera.yard_main", "Zoom=camera.yard_clear_lens_1/camera.yard_zoom"]);
asBefore();
set("camera.yard_zoom", "unavailable", T0);
S.repairCameraMerges();
assert.equal(joined().views.length, 2, "a lens that is offline is not a leftover");
set("camera.yard_zoom", "idle");
S.changeCameraMerges({ action: "separate", merge: m.id });
assert.deepEqual(sorted(lists("y")), sorted(S.zoneFileLists(yard)));
// The zoom lens is left out: it stays a camera of its own, also where the other integration has both lenses in one device.
for (const video of ["unifiprotect", "reolink"]) {
  S.changeCameraMerges({ action: "merge", devices: ["yard", "yardmain"], choice: { without: ["yardzoom"], video } });
  assert.deepEqual(joined().views.map(v => [v.camera, v.backup]), [video === "reolink" ? ["camera.yard_clear_lens_0", "camera.yard_main"] : ["camera.yard_main", "camera.yard_clear_lens_0"]]);
  assert.equal(S.cameraMerges.ofCamera("camera.yard_zoom"), undefined);
  assert.equal(S.cameraMerges.ofCamera("camera.yard_clear_lens_1"), undefined);
  assert.deepEqual(lists("y").cameras.length, 1);
  assert.ok(S.coveredByMerges().includes("camera.yard_clear_lens_1") && !S.coveredByMerges().includes("camera.yard_zoom"));
  S.changeCameraMerges({ action: "change", merge: joined().id, choice: { name: "Garden" } });
  assert.equal(joined().views.length, 1, "still left out after a change");
  S.changeCameraMerges({ action: "separate", merge: joined().id });
}
devices.find(d => d.id === "yardmain").name = "Yard - Main"; devices.find(d => d.id === "yardzoom").name = "Yard - Zoom";
S.haRegistry = { ...S.haRegistry, entities: [...entities] };
assert.equal(S.changeCameraMerges({ action: "plan", devices: ["yard", "yardmain", "yardzoom"] }).plan.name, "Yard");
fs.rmSync(tmp, { recursive: true });
console.log("Camera merge tests passed");
