// Tests for "disarm one zone for a set time" (server-modules/core/zone-timers.js, #83).
// Run: node scripts/test-zone-timers.js
"use strict";
const path = require("path");
const assert = require("assert");
const { createZoneTimers } = require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core", "zone-timers"));

let t = 1_000_000, connected = true, saved = [];
const states = { "switch.overwatch_zone_gate": "on", "switch.overwatch_zone_road": "off" };
const writes = [];
const zones = { gate: { id: "gate", entity: "switch.overwatch_zone_gate" }, road: { id: "road", entity: "switch.overwatch_zone_road" } };
const make = load => createZoneTimers({
  findZone: id => zones[id] || null,
  stateOf: e => (e in states ? states[e] : null),
  setZone: (z, on) => { writes.push(`${z.id}:${on}`); states[z.entity] = on ? "on" : "off"; },
  connected: () => connected, load: () => load || [], save: l => { saved = l; }, log: () => {}, now: () => t,
});
let zt = make();
const min = 60000;

// Disarms an armed zone at once and arms it again when the time is up.
zt.add("gate", 15, "Sam");
assert.deepStrictEqual(writes, ["gate:false"]);
assert.strictEqual(saved[0].by, "Sam");
t += 10 * min; zt.add("gate", 15);          // adds time
t += 10 * min; zt.tick();
assert.deepStrictEqual(writes, ["gate:false"], "not due yet");
t += 11 * min; zt.tick();
assert.deepStrictEqual(writes, ["gate:false", "gate:true"]);
assert.strictEqual(zt.get("gate"), null);

// A zone already Disarmed gets a timer to arm it later, with no write now.
zt.add("road", 5); assert.strictEqual(writes.length, 2);
// Arming it another way (by hand, an automation) cancels the timer.
t += 20000; states["switch.overwatch_zone_road"] = "on"; zt.tick();
assert.strictEqual(zt.get("road"), null); assert.strictEqual(writes.length, 2);

// An alarm covering the zone is armed or disarmed: the newer action wins.
zt.add("gate", 30); zt.onCommand(["gate"]); assert.strictEqual(zt.get("gate"), null);
// Stop arms it now; Stay leaves it Disarmed.
states["switch.overwatch_zone_gate"] = "on"; writes.length = 0;
zt.add("gate", 30); zt.stop("gate"); assert.deepStrictEqual(writes, ["gate:false", "gate:true"]);
zt.add("gate", 30); zt.stay("gate"); assert.strictEqual(states["switch.overwatch_zone_gate"], "off"); assert.strictEqual(zt.get("gate"), null);

// Survives a restart, and a timer due while HA is away waits for it (never changes on missing information).
zt.add("gate", 10); const kept = saved.slice();
zt = make(kept); assert.ok(zt.get("gate"));
connected = false; t += 30 * min; writes.length = 0; zt.tick(); assert.deepStrictEqual(writes, []);
connected = true; delete states["switch.overwatch_zone_gate"]; zt.tick(); assert.deepStrictEqual(writes, [], "HA has not reported the zone yet");
states["switch.overwatch_zone_gate"] = "off"; zt.tick(); assert.deepStrictEqual(writes, ["gate:true"]);

// Bad input.
assert.throws(() => zt.add("gate", 0), /minutes/);
assert.throws(() => zt.add("nope", 5), /No such zone/);
connected = false; assert.throws(() => zt.add("road", 5), /not reported/);
console.log("Zone timer tests passed");
