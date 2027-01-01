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
assert.deepStrictEqual(old.shared.actions, [{ id: "x", scopes: ["triggered_armed"] }, { id: "x_2", scopes: ALL.filter(x => x !== "armed_not_triggered") }], "an old shared action runs always; ids stay apart");
old.shared.actions[1].scopes = [];
assert.deepStrictEqual(actions.split(old).shared.actions, [{ id: "x_2", scopes: [] }], "nothing ticked is kept, and runs never");
assert.strictEqual(actions.when(["triggered_armed", "zone_off"]), "the alarm is triggered, or something is detected in a zone that is off");
const quiet = actions.join({ shared: set({ id: "q", scopes: ["armed_not_triggered"] }) });
assert.deepStrictEqual(actions.split(quiet).shared.actions, [{ id: "q", scopes: ["armed_not_triggered"] }], "the new situation has no list of its own");
assert.strictEqual(actions.when(ALL), "something is detected, whether the alarm is Armed or not");
console.log("ok   actions as one list, stored as before");

// The turn-off says outright when each zone's lights go off (D-132).
{
  const off = (more, wait = "2 minutes") => actions.off({ type: "light", auto_zones: true, only_detected: true, entities: [], clear_mode: "when_alarm_clears", scopes: ALL, ...more }, wait);
  const again = "If something is detected again in that time, the time starts again.", stays = "Disarming the alarm does not turn them off while something is still detected.";
  assert.deepStrictEqual(off(), ["While the alarm is triggered: the lights of every zone where something was detected stay on. They go off 2 minutes after the alarm is no longer triggered.", "While it is not triggered: each zone's lights go off 2 minutes after nothing is detected in that zone any more.", again, stays]);
  assert.deepStrictEqual(off({ off_per_zone: true }), ["Each zone's lights go off 2 minutes after nothing is detected in that zone any more, also while the alarm is still triggered.", again, stays]);
  assert.deepStrictEqual(off({ scopes: ["triggered_disarmed", "zone_off"], off_per_zone: true }, ""), ["Each zone's lights go off as soon as nothing is detected in that zone any more.", stays]);
  assert.ok(off({ clear_mode: "when_alarm_clears_or_disarmed" }).at(-1).includes("2 minutes later, even while something is still detected"));
  assert.strictEqual(off({ only_detected: false })[0], "All of these lights go off together, 2 minutes after the alarm is no longer triggered and nothing is detected in any of the alarm's zones any more.");
  assert.ok(off({ type: "siren", scopes: ["triggered_armed"] })[0].includes("They stop 2 minutes after"));
  assert.deepStrictEqual(off({ type: "siren", off_per_zone: true }), off({ type: "siren" }), "lights only");
  const some = { only_detected: false, zone_ids: ["a"] };   // only for some zones (D-133)
  assert.strictEqual(off(some)[0], "All of these lights go off together, 2 minutes after the alarm is no longer triggered and nothing is detected in any of these zones any more.");
  assert.strictEqual(off({ ...some, off_per_zone: true })[0], "All of these lights go off together, 2 minutes after nothing is detected in any of these zones any more, also while the alarm is still triggered.");
  assert.deepStrictEqual(off({ clear_mode: "none" }), ["The alarm never turns these lights off."]);
}
console.log("ok   when the lights go off, in words");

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
draft.detection_actions.armed = ["person"];
assert.ok(show("door").steps.some(s => s.text === "Triggered: phone told; no actions"), "a kind that only triggers the alarm");
assert.deepStrictEqual(glance.glance({ trigger_filters: {} }, "", {}).steps, []);
assert.strictEqual(glance.time(3661), "1 hour 1 minute 1 second");
console.log("ok   the summary");

assert.strictEqual(times.summary({ detection_time: { seconds: 10, kinds: { person: 15 } } }), "10 seconds, Person 15 seconds, Door at once, Window at once, Sound at once");
assert.strictEqual(times.summary({}), "At once");
const s = (from, to) => [from * 1000, to * 1000], found = [{ zone: "z", type: "person", spans: [s(0, 5), s(8, 12), s(100, 104)] }, { zone: "y", type: "person", spans: [s(6, 7)] }];
assert.deepStrictEqual([times.wouldCount(found, "person", 10, 10), times.wouldCount(found, "person", 10, 0), times.wouldCount(found, "person", 0, 10)], [{ total: 3, counted: 1 }, { total: 4, counted: 0 }, { total: 3, counted: 3 }]);
console.log("ok   what the sensors would have done");

// The buttons for "Armed, zone on" (D-129).
const react = new Function(`${require("fs").readFileSync(require("path").join(__dirname, dir, "features/alarms/ow-alarm-react-editor.js"), "utf8")}; return OW_AlarmReactEditor;`)();
{
  const d = withChoices({ trigger_filters: { person: true, animal: false }, detection_reports: { armed: ["animal"], disarmed: [], off: [] }, responses: { shared: set() } });
  const pressed = type => ["trigger", "report", "actions"].filter(v => react.isChosen(d, type, "armed", v)).join();
  const press = (type, value) => { react.choose(d, type, "armed", value); return pressed(type); };
  assert.deepStrictEqual([pressed("person"), pressed("animal")], ["trigger,actions", "report"], "an alarm from before");
  assert.deepStrictEqual([press("animal", "actions"), press("animal", "report"), press("animal", "actions")], ["report,actions", "actions", ""]);
  assert.deepStrictEqual([press("person", "actions"), press("person", "report"), press("person", "trigger"), press("person", "trigger")], ["trigger", "report", "trigger,actions", ""], "Actions goes along with Trigger, and can be changed");
  press("animal", "actions");
  assert.ok(react.quietWithout(d).startsWith("Animal"));
  d.responses.shared.actions.push({ scopes: ["armed_not_triggered"] });
  assert.strictEqual(react.quietWithout(d), "");
}
console.log("ok   Trigger, Report and Actions while Armed");
