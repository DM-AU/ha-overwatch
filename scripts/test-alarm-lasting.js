#!/usr/bin/env node
/* How long a detection must last before an alarm counts it (D-126). No HA needed. */
"use strict";
const assert = require("assert");
const core = "../ha-overwatch/overwatch/server-modules/core/";
const { cleanDetectionTime, createDetectionTimes, SHOWN_MS } = require(core + "alarm-lasting");
const { spans } = require(core + "detection-lengths");

const alarm = detection_time => ({ id: "a", name: "Yard", detection_time });
const zone = { id: "z", name: "Front" };
function world(a, options = {}) {
  const w = { t: 1e12, short: [] }, times = createDetectionTimes({ now: () => w.t, tooShort: x => w.short.push(x) });
  const since = {};
  // What is detected from now on: w.see("person") or w.see().
  w.see = (...types) => { for (const type of types) since[type] ??= w.t; for (const type of Object.keys(since)) if (!types.includes(type)) delete since[type]; return w.look(); };
  w.look = (known = true) => { w.r = times.look(a, zone, Object.entries(since).map(([type, at]) => ({ type, entity_id: `s.${type}`, name: type, last_changed: new Date(at).toISOString() })), { known, ...options }); return w.r.since("person"); };
  w.wait = s => { w.t += s * 1000; return w.look(); };
  w.times = times;
  return w;
}

{
  const { needMs, againMs, any } = cleanDetectionTime({});
  assert.deepStrictEqual([any, againMs, Math.max(...Object.values(needMs))], [false, 10000, 0], "an alarm from before counts everything at once");
  const own = cleanDetectionTime(alarm({ seconds: 7, again: 0, kinds: { animal: 20, door: "alarm", smoke: 9, vehicle: "x", window: 3 } }));
  assert.deepStrictEqual(own.needMs, { person: 7000, animal: 20000, motion: 7000, door: 7000, window: 3000, vehicle: 7000, smoke: 0, gas: 0, sound: 0 });
  assert.strictEqual(own.againMs, 0);
  assert.strictEqual(world(alarm()).see("person"), 0);
  console.log("ok   the setting: per alarm, per kind, doors and sounds at once unless chosen, smoke and gas always");
}
{
  const w = world(alarm({ seconds: 10 }));
  assert.strictEqual(w.see("person"), null);
  assert.strictEqual(w.times.nextDeadline(), w.t + 10000, "looked at again when it has lasted");
  assert.strictEqual(w.wait(9), null);
  assert.strictEqual(w.wait(1), w.t, "counts after 10 seconds");
  w.wait(60);
  assert.strictEqual(w.look(), 1e12 + 10000, "and goes on counting from then");
  const q = world(alarm({ seconds: 10 }));
  q.see("person"); q.wait(10); q.t += 2000; q.see();
  assert.deepStrictEqual([q.look(), q.r.keep.length], [null, 1], "gone, but kept a moment for Home Assistant to see");
  q.wait(SHOWN_MS / 1000);
  assert.deepStrictEqual([q.r.keep.length, q.short, w.short], [0, [], []]);
  console.log("ok   long enough");
}
{
  const w = world(alarm({ seconds: 10 }));
  w.see("person"); w.wait(4); w.see(); w.wait(3); w.see("person");
  assert.strictEqual(w.wait(2), null, "9 seconds so far");
  assert.strictEqual(w.wait(1), w.t, "a gap of 3 seconds counts towards the time");
  const g = world(alarm({ seconds: 10 }));
  g.see("person"); g.wait(4); g.see();
  assert.strictEqual(g.wait(7), null, "it never counts while nothing is seen");
  g.wait(3);
  assert.deepStrictEqual(g.short.map(x => [x.type, x.ms, x.need_ms, x.zone_name, x.alarm_name]), [["person", 4000, 10000, "Front", "Yard"]]);
  g.see("person");
  assert.strictEqual(g.wait(9), null, "a new one starts at nothing");
  assert.strictEqual(g.wait(1), g.t);
  const z = world(alarm({ seconds: 10, again: 0 }));
  z.see("person"); z.wait(9); z.see(); z.wait(1); z.see("person");
  assert.strictEqual(z.wait(9), null, "0 switches seen again off");
  console.log("ok   seen again within the time is the same detection; too short is reported once");
}
{
  const w = world(alarm({ seconds: 10 }), { counts: () => false });
  w.see("person"); w.wait(2); w.see(); w.wait(20);
  assert.deepStrictEqual(w.short, [], "what the alarm ignores is not worth listing");
  const u = world(alarm({ seconds: 10 }));
  u.see("person"); u.t += 20000;
  assert.strictEqual(u.look(false), null, "nothing is decided while Home Assistant has not reported the alarm");
  u.look(); u.times.sweep(); u.times.sweep();
  assert.strictEqual(u.times.nextDeadline(), null, "a deleted alarm or zone is forgotten");
  console.log("ok   ignored kinds, a restart and deleted alarms");
}
assert.deepStrictEqual(spans([[{ at: 1, on: true }, { at: 5, on: false }, { at: 20, on: true }], [{ at: 4, on: true }, { at: 9, on: false }]], 30), [[1, 9], [20, 30]]);
console.log("ok   when any sensor of a zone was on");
