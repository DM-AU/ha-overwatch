// Tests for the device changes report (ha-overwatch/overwatch/server-modules/core/device-changes.js).
// Run: node scripts/test-device-changes.js
"use strict";
process.env.OW_NO_TIMERS = "1";
const path = require("path");
const assert = require("assert");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const S = require(path.join(core, "shared"));
const tmp = require("fs").mkdtempSync(path.join(require("os").tmpdir(), "ow-devchg-"));
S.safeDataPath = rel => path.join(tmp, rel);
require(path.join(core, "device-changes"));

const reg = (devices, entities) => ({
  loaded: true,
  areas: [{ area_id: "hall", name: "Hall" }, { area_id: "shed", name: "Shed" }],
  devices, entities,
});
const zone = { id: "z_hall", name: "Hallway", ha_area_id: "hall", sensors: ["binary_sensor.hall_pir"], cameras: [], lights: [], sirens: [] };
const pins = [{ id: "d1", zone_ids: ["z_hall"], sensor_entity: "binary_sensor.front_door" }];
S.serverHaStates = { "binary_sensor.hall_pir": {}, "binary_sensor.front_door": {} };

const reg1 = reg(
  [{ id: "dev_pir", name: "Hall PIR", area_id: "hall" }, { id: "dev_door", name: "Front door", area_id: "hall" }],
  [{ entity_id: "binary_sensor.hall_pir", device_id: "dev_pir" }, { entity_id: "binary_sensor.front_door", device_id: "dev_door" }],
);

// First run: baseline only, nothing reported.
let st = { baseline: false, areas: {}, flagged: [] };
let r = S.diffDeviceChanges(reg1, [zone], pins, st);
assert.deepStrictEqual(r.changes, []);
st = { baseline: true, areas: r.areas, flagged: r.flagged };

// Nothing changed: nothing reported.
r = S.diffDeviceChanges(reg1, [zone], pins, st);
assert.deepStrictEqual(r.changes, []);

// A new device joins the hall; the door is moved to the shed.
const reg2 = reg(
  [{ id: "dev_pir", name: "Hall PIR", area_id: "hall" }, { id: "dev_door", name: "Front door", area_id: "shed" }, { id: "dev_new", name: "New sensor", area_id: "hall" }],
  [{ entity_id: "binary_sensor.hall_pir", device_id: "dev_pir" }, { entity_id: "binary_sensor.front_door", device_id: "dev_door" }],
);
r = S.diffDeviceChanges(reg2, [zone], pins, st);
const kinds = r.changes.map(c => `${c.kind}:${c.name}`).sort();
assert.deepStrictEqual(kinds, ["joined:New sensor", "left:Front door", "needs_decision:binary_sensor.front_door"]);
st = { baseline: true, areas: r.areas, flagged: r.flagged };

// Same state again: the needs-decision item is not repeated.
r = S.diffDeviceChanges(reg2, [zone], pins, st);
assert.deepStrictEqual(r.changes, []);

// The PIR is deleted from HA altogether.
const reg3 = reg(
  [{ id: "dev_door", name: "Front door", area_id: "shed" }, { id: "dev_new", name: "New sensor", area_id: "hall" }],
  [{ entity_id: "binary_sensor.front_door", device_id: "dev_door" }],
);
delete S.serverHaStates["binary_sensor.hall_pir"];
r = S.diffDeviceChanges(reg3, [zone], pins, st);
assert.ok(r.changes.some(c => c.kind === "left" && c.name === "Hall PIR"));
assert.ok(r.changes.some(c => c.kind === "needs_decision" && c.entity_id === "binary_sensor.hall_pir" && /removed/.test(c.reason)));

// Ghosted entities are ignored.
r = S.diffDeviceChanges(reg3, [{ ...zone, ha_excluded_entities: ["binary_sensor.hall_pir"] }], pins, { baseline: true, areas: r.areas, flagged: [] });
assert.ok(!r.changes.some(c => c.entity_id === "binary_sensor.hall_pir"));

// A zone newly linked to an area is reported once as a new zone.
r = S.diffDeviceChanges(reg3, [zone, { id: "z_shed", name: "Shed", ha_area_id: "shed" }], [], { baseline: true, areas: { z_hall: r.areas.z_hall }, flagged: [] });
assert.ok(r.changes.some(c => c.kind === "new_zone" && c.zone === "Shed"));

// Template placeholders.
const text = S.renderDeviceChangesTemplate("{date} {count}\n{joined}\n{left}\n{needs_decision}\n{new_zones}", [
  { kind: "joined", name: "New sensor", zone: "Hallway", area: "Hall" },
], "2026-12-21");
assert.ok(text.startsWith("2026-12-21 1\n- New sensor joined HA area Hall (zone Hallway)\n- none\n- none\n- none"), text);

// Unavailable devices: missing or unavailable entities a zone uses, ghosted ones left out.
const unav = S.unavailableZoneDevices(
  [{ id: "z1", name: "Hallway", sensors: ["binary_sensor.a", "binary_sensor.b", "binary_sensor.c", "binary_sensor.g"], ha_excluded_entities: ["binary_sensor.g"] }],
  [{ zone_ids: ["z1"], sensor_entity: "binary_sensor.door" }],
  { "binary_sensor.a": { state: "off" }, "binary_sensor.b": { state: "unavailable", attributes: { friendly_name: "Bee" } }, "binary_sensor.door": { state: "unavailable" } },
);
assert.deepStrictEqual(unav.map(u => `${u.entity_id}:${u.state}`), ["binary_sensor.b:unavailable", "binary_sensor.c:missing", "binary_sensor.door:unavailable"]);
const unavText = S.renderDeviceChangesTemplate("{unavailable_count}\n{unavailable}", [], "2026-12-21", unav);
assert.ok(!/: unavailable/.test(unavText), unavText);   // every entry is unavailable: not repeated
assert.ok(unavText.includes("- binary_sensor: Bee (binary_sensor.b)"), unavText);
assert.ok(unavText.includes("binary_sensor.c, not found in Home Assistant"), unavText);
// Grouped by zone (sorted), then type, then name.
const multi = S.renderDeviceChangesTemplate("{unavailable}", [], "2026-12-21", [
  { entity_id: "light.z", name: "Zed", state: "unavailable", type: "light", zones: ["Back"] },
  { entity_id: "binary_sensor.m", name: "Motion", state: "unavailable", type: "motion", zones: ["Back", "Alpha"] },
  { entity_id: "binary_sensor.d", name: "Door", state: "unavailable", type: "door", zones: ["Back"] },
]);
assert.strictEqual(multi, "Alpha:\n- motion: Motion (binary_sensor.m)\n\nBack:\n- door: Door (binary_sensor.d)\n- light: Zed (light.z)\n- motion: Motion (binary_sensor.m)");
assert.ok(S.loadDeviceChangeSettings().email_body.includes("{unavailable}"));

// Settings validation.
assert.throws(() => S.saveDeviceChangeSettings({ email_service: "light.kitchen" }));
assert.throws(() => S.saveDeviceChangeSettings({ email_time: "8am" }));
const saved = S.saveDeviceChangeSettings({ email_service: "notify.smtp", email_time: "07:30", ha_notification: true });
assert.strictEqual(saved.email_service, "notify.smtp");
assert.strictEqual(S.loadDeviceChangeSettings().email_time, "07:30");

require("fs").rmSync(tmp, { recursive: true, force: true });
console.log("device changes tests passed");
