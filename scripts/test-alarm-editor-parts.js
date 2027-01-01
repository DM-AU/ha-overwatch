#!/usr/bin/env node
/* The parts of the alarm editor that only work things out (D-127): actions as one list, the summary, and what sensors would have done. */
"use strict";
const assert = require("assert");
const dir = "../ha-overwatch/overwatch/";
const actions = require(dir + "features/alarms/ow-alarm-actions.js");
const glance = global.OW_AlarmGlance = require(dir + "features/alarms/ow-alarm-glance.js");
const { OW_AlarmTimesEditor: times } = require(dir + "features/alarms/ow-alarm-times-editor.js");
const { cleanDetectionTime } = require(dir + "server-modules/core/alarm-lasting");
const { withChoices } = require(dir + "server-modules/core/alarm-choices");
const { ALL } = actions, set = (...list) => ({ actions: list });

// One list and back again leaves every action where it was.
const stored = { shared: set({ id: "s", scopes: ["triggered_armed", "zone_off"] }), triggered_armed: set({ id: "a" }, { id: "b" }), triggered_disarmed: set({ id: "c" }), zone_off: set({ id: "c_off" }) };
const joined = actions.join(stored);
assert.deepStrictEqual(joined.shared.actions.map(a => [a.id, a.scopes.length]), [["a", 1], ["b", 1], ["c", 1], ["c_off", 1], ["s", 2]]);
assert.deepStrictEqual(actions.split(joined), stored);
const old = actions.join({ shared: set({ id: "x" }), triggered_armed: set({ id: "x" }), triggered_disarmed: set(), zone_off: set() });
assert.deepStrictEqual(old.shared.actions, [{ id: "x", scopes: ["triggered_armed"] }, { id: "x_2", scopes: ALL }], "an old shared action runs always; ids stay apart");
old.shared.actions[1].scopes = [];
assert.deepStrictEqual(actions.split(old).shared.actions, [{ id: "x_2", scopes: [] }], "nothing ticked is kept, and runs never");
assert.strictEqual(actions.when(["triggered_armed", "zone_off"]), "the alarm is triggered, or something is detected in a zone that is off");
console.log("ok   actions as one list, stored as before");

// The editor and the server agree on the time of every kind.
for (const detection_time of [undefined, { seconds: 8 }, { seconds: 8, kinds: { person: 0, door: "alarm", sound: 4, gas: 9 } }]) {
  const { needMs } = cleanDetectionTime({ detection_time });
  for (const kind of Object.keys(needMs)) assert.strictEqual(glance.needOf({ detection_time }, kind) * 1000, needMs[kind], kind);
}
const draft = withChoices({ trigger_filters: { person: true, door: true }, detection_time: { seconds: 10 }, entry_delay_s: 30, alert: { targets: ["notify.a"] }, report: { enabled: true, targets: ["notify.b"] },
  responses: { shared: set({ type: "siren", scopes: ["triggered_armed"], trigger_for: "00:00:10", repeat_s: 45 }, { type: "light", scopes: ALL, condition_mode: "night" }, { type: "light", scopes: ["zone_off"] }) } });
const show = (kind, more) => glance.glance(draft, kind, { nameOf: a => a.type, ...more });
assert.deepStrictEqual(show("person").steps.map(s => s.text), ["Person seen", "10 s: it lasts", "30 s: entry delay", "Triggered: phone told; light, at night", "10 s later: siren, again every 45 s until disarmed", "When over: email report"]);
assert.strictEqual(show("person").total, "Triggered 40 seconds after a person is first seen.");
assert.strictEqual(show("door", { skips: true }).total, "Triggered 30 seconds after a door is opened. In zones that skip the entry delay: at once.");
assert.strictEqual(show("animal").kind, "person", "only what triggers it");
assert.deepStrictEqual(glance.glance({ trigger_filters: {} }, "", {}).steps, []);
assert.strictEqual(glance.time(3661), "1 hour 1 minute 1 second");
console.log("ok   the summary");

assert.strictEqual(times.summary({ detection_time: { seconds: 10, kinds: { person: 15 } } }), "10 seconds, Person 15 seconds, Door at once, Window at once, Sound at once");
assert.strictEqual(times.summary({}), "At once");
const s = (from, to) => [from * 1000, to * 1000], found = [{ zone: "z", type: "person", spans: [s(0, 5), s(8, 12), s(100, 104)] }, { zone: "y", type: "person", spans: [s(6, 7)] }];
assert.deepStrictEqual([times.wouldCount(found, "person", 10, 10), times.wouldCount(found, "person", 10, 0), times.wouldCount(found, "person", 0, 10)], [{ total: 3, counted: 1 }, { total: 4, counted: 0 }, { total: 3, counted: 3 }]);
console.log("ok   what the sensors would have done");
