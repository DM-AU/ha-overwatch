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

// Another alarm that was disarmed because of a sensor in the incident is in its report; one disarmed by a person is not (D-104).
const yard = { id: "y", name: "Yard" }, shed = { id: "s", name: "Shed" };
S.loadAlarms = () => [alarm, yard, shed];
S.alarmSwitchEntityIds = a => [`switch.${a.id}`];
S.noteAlarmFlip("switch.y", false, { by: "for 15 minutes, because Gate person opened", sure: true, entity: "person" });
S.noteAlarmFlip("switch.s", false, { by: "by Sam in Home Assistant", sure: true });
S.noteAlarmFlip("switch.a", false, { by: 'by the automation "Leave"', sure: true, entity: "person" });
const all = S.alarmChanges(0, Date.now(), () => true);
assert.deepStrictEqual(all.map(c => [c.name, c.on, c.by]).sort(), [["Outside", false, 'by the automation "Leave", started by Gate person'], ["Shed", false, "by Sam in Home Assistant"], ["Yard", false, "for 15 minutes, because Gate person opened"]]);
const { buildIncidentEmail } = require(path.join(core, "incident-email"));
const open = S.openIncident(seen.find(i => i.alarms.a).id);
assert.deepStrictEqual(open.changes.map(c => c.name), ["Yard"]);
assert.ok(buildIncidentEmail(open, { part: true }).text.includes("Disarmed: Yard alarm disarmed for 15 minutes, because Gate person opened"));

// Without what is nearby (D-138): no way to it, and no other zones, unless the alarm was triggered there.
{
  const before = { events: 0 };
  S.walkTo = () => { before.events += 1; return null; };
  const look = (id, report, rows) => {
    const a = { id, name: id, report: { enabled: true, targets: ["notify.x"], ...report } };
    S.loadAlarms = () => [a];
    for (const [hits, others] of rows) S.alarmWatchers[0]([{ alarm: a, on: true, phase: hits.length ? "triggered" : null, since: Date.now(), ends_at: null, hits, zones: hits, others }], () => true);
    return S.openIncident(seen.findLast(i => i.alarms[id]).id).aside.filter(o => o.alarms.includes(id)).map(o => o.zoneId);   // they all share one report
  };
  const gate = hit("gate", "person"), porch = hit("porch", "door");
  assert.deepStrictEqual([look("c", { nearby: false }, [[[gate], [porch]]]), before.events], [[], 0]);
  assert.deepStrictEqual(look("d", { nearby: false }, [[[gate], []], [[], [{ ...hit("gate", "door") }, { ...hit("deck", "group") }]]]), ["gate"], "where it was triggered still counts");
  const all = look("b", {}, [[[gate], []], [[gate], [porch]]]);
  assert.deepStrictEqual([all.includes("porch"), before.events > 0], [true, true]);
}
console.log("incident watch ok");
