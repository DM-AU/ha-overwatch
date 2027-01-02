// Tests for what "Automatic arming" says in the alarm editor (features/alarms/ow-alarm-arming-editor.js, D-149). Run: node scripts/test-alarm-arming-editor.js
const assert = require("assert");
const { read, sentence, summary } = require("../ha-overwatch/overwatch/features/alarms/ow-alarm-arming-editor.js");

const pause = { minutes: 15, doors: ["d"], motion: ["m"] }, let_in = { gates: ["g"] }, outside = [{ id: "z", outside: true }];
const part = (draft, zones) => { const { out, letIn, two, minutes, sets, home, quiet } = read(draft, zones); return { out, letIn, two, minutes, sets, home, quiet }; };
const off = { out: false, letIn: false, two: false, minutes: null, sets: false, home: false, quiet: false };
assert.deepStrictEqual(part({}), off);
assert.deepStrictEqual(part({ pause, let_in }), { ...off, out: true, letIn: true, minutes: 15 }, "as saved before, one time");
// Unticked keeps what was chosen; ticked with nothing chosen yet is ticked.
assert.deepStrictEqual(part({ pause: { ...pause, minutes: 0 }, let_in: { ...let_in, off: true } }), off);
assert.strictEqual(read({ let_in: { gates: [] } }).letIn, false); assert.strictEqual(read({ let_in: { gates: [], off: false } }).letIn, true);
// Two times stay until one is chosen.
assert.deepStrictEqual(part({ pause, let_in: { ...let_in, minutes: 30 } }), { ...off, out: true, letIn: true, two: true, minutes: 15 });
assert.strictEqual(read({ pause, let_in, timer_steps: [5, 10] }).inMin, 5, "the first plus button, as the server has it");
// Its own doors only count as a second set where the rules use them.
const auto = { mode: "on", doors: [], motion: [], still_min: 9 };
assert.strictEqual(read({ auto }, outside).sets, true); assert.strictEqual(read({ auto }, [{ id: "z" }]).sets, false); assert.strictEqual(read({ auto: { ...auto, mode: "off" } }, outside).sets, false);
assert.deepStrictEqual(part({ auto: { mode: "on", still_min: 9 } }, outside), { ...off, home: true, minutes: 9 });

const say = (draft, more = {}) => sentence({ name: "Yard", zones: ["Front", "Path"], doors: ["Hall", "Garage"], gates: ["Gate"], who: "", now: read(draft, outside), ...more });
assert.strictEqual(say({ pause, let_in }), "Yard is disarmed when someone goes out through Hall or Garage, or is let in at Gate. It arms again 15 minutes after everything is closed.");
assert.strictEqual(say({ pause: { ...pause, minutes: 1 }, rearm: "quiet" }), "Yard is disarmed when someone goes out through Hall or Garage. It arms again once everything is closed and there has been no movement in Front and Path for 1 minute.");
assert.strictEqual(say({ pause, let_in: { ...let_in, minutes: 30 } }), "Yard is disarmed when someone goes out through Hall or Garage, or is let in at Gate. It arms again 15 minutes after everything is closed, or 30 minutes when someone was let in.");
assert.strictEqual(say({}), "Nobody going out or coming in disarms this alarm."); assert.strictEqual(say({ pause }, { doors: [] }), "Nobody going out or coming in disarms this alarm.", "nothing chosen yet");
const rules = { mode: "on", still_min: 15 };
assert.strictEqual(say({ pause, let_in, auto: rules }), "Yard is disarmed when someone goes out through Hall or Garage, is let in at Gate, or comes home. It arms again 15 minutes after everything is closed. From then on, who is home and the time of day decide.");
assert.strictEqual(say({ auto: { ...rules, levels: { area: "none" } } }), "Nobody going out or coming in disarms this alarm. Who is home and the time of day decide.");
assert.strictEqual(say({ pause, auto: { ...rules, mode: "report" } }), say({ pause }), "Only report changes nothing");
assert.strictEqual(summary({ pause, let_in }, outside), "Disarmed when someone goes out or someone is let in. Arms again after 15 min. Who's home: off");
assert.strictEqual(summary({ auto: { ...rules, mode: "report" } }, outside), "Nobody going out or coming in disarms it. Who's home: Only report. Out: armed. Night: armed. Day: disarmed, zones on");
console.log("alarm arming editor ok");
