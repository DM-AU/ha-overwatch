// An incident is recorded while other zones detect something, also through a sensor group (server-modules/core/incident-reports.js).
// Run: node scripts/test-incident-watch.js
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "ow-watch-"));
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));
process.env.OW_NO_TIMERS = "1";
const S = require(path.join(core, "shared"));
const { createSensorGroups } = require(path.join(core, "sensor-groups"));

const now = new Date().toISOString(), on = (name, extra) => ({ state: "on", last_changed: now, last_updated: now, attributes: { friendly_name: name, ...extra } });
const states = { person: on("Gate person"), door: on("Porch door"), group: on("Porch doors and motion", { entity_id: ["door"] }) };
const types = { person: "person", door: "door", group: "motion" };
const zones = [{ id: "gate", name: "Gate" }, { id: "porch", name: "Porch" }, { id: "deck", name: "Deck" }];
const hit = (id, sensor) => ({ zone_raw_id: id, zone_name: id, matches: [{ entity_id: sensor, type: types[sensor], name: states[sensor].attributes.friendly_name, last_changed: now }] });
const alarm = { id: "a", name: "Outside", report: { enabled: true, targets: ["notify.x"] } }, seen = [];
Object.assign(S, {
  DATA_DIR: root, serverHaStates: states, alarmWatchers: [],
  withMembers: createSensorGroups({ states: () => states, isOn: s => s === "on", typeOf: id => types[id] }).withMembers,
  isDetecting: id => states[id]?.state === "on", detectionChangedAt: id => Date.parse(states[id]?.last_changed) || null,
  loadZones: () => zones, loadGroups: () => [], loadFloors: () => [], loadAlarms: () => [alarm], alarmSelectedZones: () => zones,
  alarmSirenPlan: () => [], alarmArmCheck: () => [], detectingCameraIds: () => [], otherCameraIds: () => [], zoneCameraIds: () => [],
  walkTo: () => null, _haApiRequest: async () => ({ status: 200, body: "{}" }), historyIncident() {}, historyOpenIncidents: list => seen.push(...list),
});
require(path.join(core, "incident-reports"));

const others = ["porch", "deck"].map(id => ({ ...hit(id, "group"), disarmed: true }));   // a door that stays open in Disarmed zones
S.alarmWatchers[0]([{ alarm, on: true, phase: "triggered", since: Date.now(), ends_at: null, hits: [hit("gate", "person")], zones: [hit("gate", "person")], others }], id => id === "gate");
assert.ok(seen.some(i => i.alarms.a?.triggered), "the alarm that went off has an incident");
console.log("incident watch ok");
