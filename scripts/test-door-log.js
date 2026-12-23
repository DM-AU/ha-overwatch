// Tests for the door and lock log (server-modules/core/door-log.js, #33).
// Run: node scripts/test-door-log.js
"use strict";
const path = require("path");
const assert = require("assert");
const { createDoorLog, describe, doorEntities, KEEP_DAYS } = require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core", "door-log"));

// What counts as a change.
assert.strictEqual(describe("binary_sensor.front", "off", "on").text, "opened");
assert.strictEqual(describe("binary_sensor.front", "on", "off").text, "closed");
assert.strictEqual(describe("binary_sensor.front", "unavailable", "off"), null, "coming back from offline is not a close");
assert.strictEqual(describe("binary_sensor.front", "off", "unavailable").action, "offline", "offline is a Fault, not closed");
assert.strictEqual(describe("lock.front", "locked", "unlocking"), null, "wait for the lock to finish");
assert.strictEqual(describe("lock.front", "unlocking", "unlocked").text, "unlocked");
assert.strictEqual(describe("lock.front", "unlocked", "jammed").text, "jammed");
assert.strictEqual(describe("cover.garage", "closed", "opening"), null);
assert.strictEqual(describe("cover.garage", "opening", "open").text, "opened");
assert.strictEqual(describe("binary_sensor.front", "on", "on"), null);

// Which entities are logged.
const zones = [
  { id: "z1", name: "Front", sensors: ["binary_sensor.front", "binary_sensor.motion", "lock.front", "cover.garage", "binary_sensor.ghost"], ha_excluded_entities: ["binary_sensor.ghost"] },
  { id: "z2", name: "Back", sensors: [] },
];
const pins = [{ zone_ids: ["z2"], sensor_entity: "binary_sensor.back_door", control_entity: "lock.back" }];
const states = {
  "binary_sensor.front": { attributes: { device_class: "door" } },
  "binary_sensor.motion": { attributes: { device_class: "motion" } },
  "binary_sensor.ghost": { attributes: { device_class: "door" } },
  "cover.garage": { attributes: { device_class: "garage" } },
};
const list = doorEntities(zones, pins, states);
assert.deepStrictEqual([...list.keys()].sort(), ["binary_sensor.back_door", "binary_sensor.front", "cover.garage", "lock.back", "lock.front"]);
assert.deepStrictEqual([...list.get("lock.back")], ["Back"]);

// Who did it.
let t = Date.parse("2026-12-23T10:00:00Z"), saved = null;
const log = createDoorLog({ load: () => [], save: e => { saved = e; }, now: () => t });
const rec = (id, from, to, extra = {}) => log.record({ entity_id: id, name: id, zones: ["Front"], old_state: from, new_state: to, ...extra });
assert.strictEqual(rec("binary_sensor.front", "off", "on").by, null, "a sensor has no who");
assert.strictEqual(rec("lock.front", "locked", "unlocked", { source: { by: "by Sam in Home Assistant", sure: true } }).by, "by Sam in Home Assistant");
log.notePress(["lock.front"], "on Kitchen tablet");
t += 3000;
assert.strictEqual(rec("lock.front", "unlocked", "locked", { source: { by: "by another add-on in Home Assistant", sure: false } }).by, "on Kitchen tablet", "a dashboard press names the device");
assert.strictEqual(rec("lock.front", "locked", "unlocked", { source: { by: "by an unidentified source in Home Assistant", sure: false }, attributes: { changed_by: "Keypad user 2" } }).by, "by Keypad user 2");
assert.strictEqual(rec("lock.front", "unlocked", "locked", { source: { by: "by an unidentified source in Home Assistant", sure: false } }).by, "at the lock, or by its own app");
log.notePress(["lock.front"], "on Kitchen tablet");
t += 60000;
assert.strictEqual(rec("lock.front", "locked", "unlocked", { source: { by: "by the automation \"Night\"", sure: true } }).by, "by the automation \"Night\"", "an old press is not used");
assert.strictEqual(rec("lock.front", "unlocked", "unlocked"), null);

log.notePress(["binary_sensor.garage"], "on Kitchen tablet");
assert.strictEqual(rec("binary_sensor.garage", "off", "on").by, "on Kitchen tablet", "a door opened with its pin's control names the dashboard");
assert.strictEqual(rec("binary_sensor.garage", "on", "off").by, null, "and only once");

// Listing and keeping.
const all = log.list();
assert.strictEqual(all.length, 8);
assert.ok(all[0].seq > all[1].seq, "newest first");
assert.strictEqual(log.list({ since: all[1].seq }).length, 1);
assert.strictEqual(saved.length, 8);
t += (KEEP_DAYS + 1) * 86400000;
rec("binary_sensor.front", "on", "off");
assert.strictEqual(log.list().length, 1, "old entries are dropped");

// A saved log carries on after a restart.
const again = createDoorLog({ load: () => saved, now: () => t });
assert.strictEqual(again.list()[0].text, "closed");
assert.strictEqual(again.seq(), saved[0].seq);

console.log("Door log tests passed");
