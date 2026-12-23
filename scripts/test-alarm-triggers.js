#!/usr/bin/env node
/* When an alarm is Pending or Triggered (D-044): entry delay, instant zones, triggered-for time. No HA needed. */
"use strict";
const assert = require("assert");
const { createAlarmTriggers, MIN_TRIGGERED_MS } = require("../ha-overwatch/overwatch/server-modules/core/alarm-triggers");

const hit = (zone, ...sensors) => ({ zone_raw_id: zone, zone_name: zone, matches: sensors.map(s => ({ entity_id: s, type: "motion", name: s, last_changed: "t" })) });
function world(opts = {}) {
  const w = { t: 1000000, file: null, on: true, zones: { a: true, b: true }, hits: [], entry: 0, hold: 0, instant: [], ...opts };
  w.start = () => { w.m = createAlarmTriggers({ load: () => w.file && JSON.parse(w.file), save: d => { w.file = JSON.stringify(d); }, log() {}, now: () => w.t }); };
  w.run = (seconds = 0, hits = w.hits) => {
    w.t += seconds * 1000; w.hits = hits;
    return w.m.update({ id: "x", on: w.on, entryMs: w.entry * 1000, holdMs: w.hold * 1000, instant: new Set(w.instant), hits: hits.filter(h => w.on && w.zones[h.zone_raw_id]) },
      z => (z in w.zones ? w.zones[z] : false));
  };
  w.is = (state, seconds, hits) => assert.strictEqual(w.run(seconds, hits)?.state || null, state);
  w.start();
  return w;
}
const A = [hit("a", "s1")], B = [hit("b", "s2")];
let failed = 0;
function test(name, fn) { try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.error(`FAIL ${name}\n     ${e.message}`); } }

test("without settings it is Triggered exactly while something is detected", () => {
  const w = world(); w.is(null); w.is("triggered", 1, A); w.is("triggered", 100);
  const v = w.run(1, B); assert.deepStrictEqual(v.zones.map(z => z.zone_name), ["b"]); w.is(null, 1, []);
});
test("a Disarmed alarm or zone does nothing", () => {
  const w = world({ on: false }); w.is(null, 0, A); w.on = true; w.zones.a = false; w.is(null, 0, A);
});
test("triggered-for counts from the last detection and keeps every reason", () => {
  const w = world({ hold: 60 }); w.is("triggered", 0, A); w.is("triggered", 10, []); w.is("triggered", 59);
  w.is("triggered", 0, B); w.is("triggered", 1, []); w.is("triggered", 59);
  assert.strictEqual(w.run().zones.length, 2); w.is(null, 1);
});
test("disarming ends Triggered at once; arming again starts clean", () => {
  const w = world({ hold: 60 }); w.is("triggered", 0, A); w.on = false; w.is(null, 1); w.on = true; w.is(null, 1, []);
});
test("disarming the zone that set it off ends it, another zone keeps it", () => {
  const w = world({ hold: 60 }); w.is("triggered", 0, [...A, ...B]); w.zones.a = false; w.is("triggered", 1, B); w.zones.b = false; w.is(null, 1);
});
test("entry delay: Pending, then Triggered even though the sensor cleared", () => {
  const w = world({ entry: 30 }); w.is("pending", 0, A); w.is("pending", 5, []); w.is("pending", 24); w.is("triggered", 1);
  w.is("triggered", MIN_TRIGGERED_MS / 1000 - 1); w.is(null, 1);
});
test("disarming during the entry delay cancels it, with no notice", () => {
  const w = world({ entry: 30 }); w.is("pending", 0, A); w.on = false; w.is(null, 5); w.is(null, 60); assert.strictEqual(w.m.notice("x"), null);
});
test("more detections do not restart the entry delay", () => {
  const w = world({ entry: 30 }); w.is("pending", 0, A); w.is("pending", 20, B); w.is("triggered", 10);
});
test("an instant zone skips the delay, also halfway through it", () => {
  const w = world({ entry: 30, instant: ["b"] }); w.is("triggered", 0, B); w.is(null, 1, []); w.is("pending", 1, A); w.is("triggered", 1, [...A, ...B]);
});
test("a delay that ends while HA is away triggers once HA is back", () => {
  const w = world({ entry: 30 }); w.is("pending", 0, A); w.on = null; w.is("pending", 60, []); w.start(); w.is("pending", 1);
  w.on = true; w.zones.a = null; w.is("pending", 1); w.zones.a = true; w.is("triggered", 1);
});
test("unless it was disarmed meanwhile", () => {
  const w = world({ entry: 30 }); w.is("pending", 0, A); w.on = null; w.run(60, []); w.on = false; w.is(null, 1);
});
test("missing information starts nothing", () => { const w = world({ on: null }); w.is(null, 0, A); });
test("a restart keeps the triggered-for time", () => {
  const w = world({ hold: 60 }); w.is("triggered", 0, A); w.t += 5000; w.start(); w.is("triggered", 0, []); w.is("triggered", 59); w.is(null, 1);
});
test("the notice counts triggers and stays until dismissed", () => {
  const w = world(); w.is("triggered", 0, A); w.is(null, 1, []); w.is("triggered", 1, B); w.is(null, 1, []); w.start();
  const n = w.m.notice("x"); assert.strictEqual(n.count, 2); assert.strictEqual(n.reasons[0].zone, "b");
  w.m.dismiss("x", n.at - 1); assert.strictEqual(w.m.notice("x"), n, "a newer trigger than the one seen stays");
  w.m.dismiss("x", n.at); w.start(); assert.strictEqual(w.m.notice("x"), null);
});
test("a deleted alarm is forgotten, and only Pending has a deadline", () => {
  const w = world({ entry: 30 }); const t = w.t; w.is("pending", 0, A); assert.strictEqual(w.m.nextDeadline(), t + 30000);
  w.m.keepOnly(new Set()); assert.strictEqual(w.m.nextDeadline(), null); assert.strictEqual(w.file, '{"entries":{},"notices":{}}');
});
if (failed) process.exit(1);
