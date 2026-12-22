#!/usr/bin/env node
/* Leaving delay, and doors that are open when their zone is armed (D-045). No HA needed. */
"use strict";
const assert = require("assert");
const { createAlarmArming } = require("../ha-overwatch/overwatch/server-modules/core/alarm-arming");

function world() {
  const w = { t: 1000, file: null };
  w.start = () => { w.m = createAlarmArming({ load: () => w.file && JSON.parse(w.file), save: d => { w.file = JSON.stringify(d); }, log() {}, now: () => w.t }); };
  w.arm = (id, zones, o = {}) => w.m.onCommand({ id, on: true, person: true, delayMs: 30000, zones: Object.entries(zones).map(([z, on]) => ({ id: z, on })), ...o });
  w.start();
  return w;
}
let failed = 0;
function test(name, fn) { try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.error(`FAIL ${name}\n     ${e.message}`); } }

test("a person arming starts the delay; it ends by itself, also after a restart", () => {
  const w = world(); w.arm("x", { a: false, b: false }); assert(w.m.isLeaving("a")); assert.strictEqual(w.m.endsAt("x"), 31000);
  w.start(); w.t = 30999; assert(w.m.isLeaving("b")); w.t = 31000; assert(!w.m.isLeaving("a")); assert.strictEqual(w.m.endsAt("x"), null);
  w.m.refresh(() => null); assert.strictEqual(w.m.nextDeadline(), null);
});
test("an automation, or an alarm without a delay, arms at once", () => {
  const w = world(); w.arm("x", { a: false }, { person: false }); assert(!w.m.isLeaving("a")); w.arm("x", { a: false }, { delayMs: 0 }); assert(!w.m.isLeaving("a"));
});
test("a zone that was already armed stays watched", () => { const w = world(); w.arm("x", { a: true, b: false }); assert(!w.m.isLeaving("a")); assert(w.m.isLeaving("b")); });
test("pressing Arm again does not restart the delay", () => { const w = world(); w.arm("x", { a: false }); w.t += 10000; w.arm("x", { a: true }); assert.strictEqual(w.m.endsAt("x"), 31000); });
test("disarming ends it, and arming again starts a new one", () => {
  const w = world(); w.arm("x", { a: false }); w.m.onCommand({ id: "x", on: false, zones: [{ id: "a", on: true }] }); assert.strictEqual(w.m.endsAt("x"), null);
  w.t += 5000; w.arm("x", { a: false }); assert.strictEqual(w.m.endsAt("x"), 36000);
});
test("a newer instruction from another alarm takes its zones out of the delay", () => {
  const w = world(); w.arm("x", { a: false, b: false }); w.arm("y", { a: true }, { person: false }); assert(!w.m.isLeaving("a")); assert(w.m.isLeaving("b"));
});
test("disarming a zone takes it out of the delay", () => { const w = world(); w.arm("x", { a: false }); w.m.onZoneFlip("a", false, []); assert.strictEqual(w.m.endsAt("x"), null); });
test("an open door is not watched until it closes", () => {
  const w = world(); w.m.onZoneFlip("a", true, ["d1", "d2"]); w.m.refresh(e => e === "d1"); assert.deepStrictEqual(w.m.openIn("a"), ["d1"]);
  w.start(); w.m.refresh(() => null); assert.deepStrictEqual(w.m.openIn("a"), ["d1"]); w.m.refresh(() => false); assert.deepStrictEqual(w.m.openIn("a"), []);
  w.m.refresh(() => true); assert.deepStrictEqual(w.m.openIn("a"), []);
});
test("disarming the zone forgets its open doors", () => { const w = world(); w.m.onZoneFlip("a", true, ["d"]); w.m.onZoneFlip("a", false, []); assert.deepStrictEqual(w.m.openIn("a"), []); });
if (failed) process.exit(1);
