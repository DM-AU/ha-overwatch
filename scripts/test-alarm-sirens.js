#!/usr/bin/env node
/* Sirens stop when a Triggered alarm is disarmed (D-050). No HA needed. */
"use strict";
const assert = require("assert");
const { createAlarmSirens, REPEAT_MS } = require("../ha-overwatch/overwatch/server-modules/core/alarm-sirens");

const again = (id, s) => ({ id, armed: true, clearMs: null, repeatMs: s * 1000 });
const siren = (id, clearS = 15, armed = true) => ({ id, armed, clearMs: clearS === null ? null : clearS * 1000 });
function world(alarms) {
  const w = { t: 1e6, file: null, zones: { a: true, b: true }, sounding: [], off: [], on: [], pending: [], alarms };
  for (const a of Object.values(alarms)) Object.assign(a, { on: true, triggered: false, zones: [], ...a });
  w.start = () => {
    w.m = createAlarmSirens({ load: () => w.file && JSON.parse(w.file), save: d => { w.file = JSON.stringify(d); }, log() {}, now: () => w.t,
      later: (fn, ms) => w.pending.push({ fn, at: w.t + ms }), isOn: id => w.sounding.includes(id), turnOff: ids => w.off.push(...ids), turnOn: ids => w.on.push(...ids) });
  };
  w.go = (id, ...zones) => { Object.assign(alarms[id], { triggered: zones.length > 0, zones }); w.run(); };
  w.run = (seconds = 0) => {
    w.t += seconds * 1000;
    w.m.update(Object.entries(alarms).map(([id, a]) => ({ id, ...a })), z => w.zones[z]);
    const due = w.pending.filter(p => p.at <= w.t);
    w.pending = w.pending.filter(p => p.at > w.t);
    due.forEach(p => p.fn());
  };
  w.disarm = id => { alarms[id].on = false; w.go(id); };
  w.stopped = (...ids) => { assert.deepStrictEqual(w.off, ids); w.off = []; };
  w.start();
  return w;
}
let failed = 0;
function test(name, fn) { try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.error(`FAIL ${name}\n     ${e.message}`); } }

test("disarming stops the sirens at once, and once more in case HA started one late", () => {
  const w = world({ x: { sirens: [siren("s1"), siren("s2")] } });
  w.go("x", "a"); w.stopped(); w.disarm("x"); w.stopped("s1", "s2"); w.run(REPEAT_MS / 1000); w.stopped("s1", "s2"); w.run(60); w.stopped();
});
test("disarming the zone that set it off stops them, another zone does not", () => {
  const w = world({ x: { sirens: [siren("s1")] } });
  w.go("x", "a"); w.zones.b = false; w.run(1); w.stopped(); w.zones.a = false; w.go("x"); w.stopped("s1");
});
test("set off by two zones, both have to be disarmed", () => {
  const w = world({ x: { sirens: [siren("s1")] } });
  w.go("x", "a", "b"); w.zones.a = false; w.go("x", "b"); w.stopped(); w.zones.b = false; w.go("x"); w.stopped("s1");
});
test("clearing on its own stops nothing here; disarming while it still sounds does", () => {
  const w = world({ x: { sirens: [siren("s1", 15), siren("s2", null)] } });
  w.go("x", "a"); w.go("x"); w.run(5); w.stopped(); w.run(3600); w.stopped(); w.disarm("x"); w.stopped("s2");
  w.alarms.x.on = true; w.go("x", "a"); w.go("x"); w.run(5); w.disarm("x"); w.stopped("s1", "s2");
});
test("an alarm that did not go off stops nothing", () => {
  const w = world({ x: { sirens: [siren("s1")] } });
  w.sounding = ["s1"]; w.run(); w.disarm("x"); w.stopped();
  w.alarms.x.on = true; w.go("x", "a"); w.go("x"); w.run(600); w.run(1); w.disarm("x"); w.stopped();
});
test("another alarm that is still Triggered keeps its siren, until it is disarmed too", () => {
  const w = world({ x: { sirens: [siren("s1"), siren("s2")] }, y: { sirens: [siren("s1")] }, z: { sirens: [siren("s2", 15, false)] } });
  w.go("x", "a"); w.sounding = ["s1", "s2"]; w.go("y", "b"); w.go("z", "b");
  w.disarm("x"); w.stopped("s2"); w.run(8); w.stopped("s2"); w.disarm("y"); w.stopped("s1");
});
test("disarming both together stops the siren", () => {
  const w = world({ x: { sirens: [siren("s1")] }, y: { sirens: [siren("s1")] } });
  w.go("x", "a"); w.go("y", "a"); Object.assign(w.alarms.x, { on: false, triggered: false }); w.disarm("y"); assert.deepStrictEqual([...new Set(w.off)], ["s1"]);
});
test("a siren that was already sounding is left alone", () => {
  const w = world({ x: { sirens: [siren("s1"), siren("s2")] } });
  w.sounding = ["s1"]; w.go("x", "a"); w.disarm("x"); w.stopped("s2");
});
test("a new alarm within seconds is not silenced by the repeat", () => {
  const w = world({ x: { sirens: [siren("s1")] } });
  w.go("x", "a"); w.disarm("x"); w.stopped("s1"); w.alarms.x.on = true; w.go("x", "a"); w.run(8); w.stopped();
});
test("HA restarting decides nothing", () => {
  const w = world({ x: { sirens: [siren("s1")] } });
  w.go("x", "a"); w.alarms.x.on = null; w.go("x"); w.stopped(); w.alarms.x.on = true; w.zones.a = null; w.run(); w.stopped(); w.zones.a = false; w.run(); w.stopped("s1");
});
test("the add-on restarting remembers", () => {
  const w = world({ x: { sirens: [siren("s1")] } });
  w.go("x", "a"); w.start(); w.disarm("x"); w.stopped("s1");
});
// Sound again until disarmed (D-128).
test("a siren sounds again every so many seconds, also when it is clear, until the alarm is disarmed", () => {
  const w = world({ x: { sirens: [again("s1", 30), siren("s2")] } }), on = (...ids) => { assert.deepStrictEqual(w.on, ids); w.on = []; };
  w.go("x", "a"); w.run(60); on();
  w.m.started("x", ["s1"]); w.run(29); on(); w.run(1); on("s1"); w.go("x"); w.run(30); on("s1");
  w.pending = []; w.start(); w.run(30); on("s1");   // the add-on restarted
  w.disarm("x"); w.stopped("s1"); w.run(8); w.stopped("s1"); w.run(300); on();
});
test("silenced by hand it stays quiet until the alarm is triggered anew; while HA is away nothing sounds", () => {
  const w = world({ x: { sirens: [again("s1", 30)] } });
  w.go("x", "a"); w.m.started("x", ["s1"]); w.m.quiet(["s1"]); w.run(90); assert.deepStrictEqual(w.on, []);
  w.m.started("x", ["s1"]); w.alarms.x.on = null; w.run(90); assert.deepStrictEqual(w.on, []);
});
test("started without triggering the alarm (D-129): sounds once, and disarming stops only those", () => {
  const w = world({ x: { sirens: [{ ...again("s1", 30), quiet: true }, siren("s2")] } });
  const hit = quiet => { Object.assign(w.alarms.x, { quiet, zones: quiet ? ["a"] : [] }); w.run(); };
  hit(true); w.m.started("x", ["s1"]); w.run(90); assert.deepStrictEqual(w.on, [], "not again while the alarm is not triggered");
  w.disarm("x"); w.stopped("s1"); w.run(8); w.stopped("s1");
  w.alarms.x.on = true; hit(true); hit(false); w.go("x", "b"); w.m.started("x", ["s1"]); w.run(30); assert.deepStrictEqual(w.on, ["s1"], "again once it is");
  w.disarm("x"); w.stopped("s1", "s2");
});
test("only a siren for that case is followed", () => {
  const w = world({ x: { sirens: [siren("s1")] } });
  Object.assign(w.alarms.x, { quiet: true, zones: ["a"] }); w.run(); w.disarm("x"); w.stopped();
});
test("a siren for one zone (D-130): disarming leaves the others alone, and another alarm holds it only when it can sound", () => {
  const w = world({ x: { sirens: [{ ...siren("s1"), zones: ["a"] }, { ...siren("s2"), zones: ["b"] }] }, y: { sirens: [{ ...siren("s1"), zones: ["a"] }] } });
  w.go("y", "b"); w.go("x", "a"); w.disarm("x"); w.stopped("s1");
});
process.exit(failed ? 1 : 0);
