// Tests for pausing an alarm when someone goes out (server-modules/core/alarm-pause.js). Run: node scripts/test-alarm-pause.js
const assert = require("assert");
const path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { createAlarmPause } = require(path.join(core, "alarm-pause"));
const { createAlarmTimers } = require(path.join(core, "alarm-timers"));

function home(pause = {}) {
  const h = { clock: 1e12, busy: false, states: { door: "off", hall: "off", yard: "off" }, whole: false, on: true };
  const alarm = { id: "front", zones: ["a"] };
  let saved = [];
  h.timers = createAlarmTimers({
    findAlarm: () => alarm, stateOf: () => ({ on: h.on, armedZones: h.on ? ["a"] : [], zoneCount: 1 }), setAlarm: (a, on) => { h.on = on; },
    connected: () => true, load: () => saved, save: t => { saved = t; }, log: () => {}, now: () => h.clock,
  });
  const p = createAlarmPause({
    listAlarms: () => [{ id: "front", on: h.on, pause: { minutes: 10, doors: ["door"], motion: ["hall"], ...pause } }, { id: "whole", on: h.whole }],
    isActive: s => s === "on", isBusy: () => h.busy, getState: id => h.states[id],
    pauseFor: (id, min, door) => h.timers.pause(id, min, door), now: () => h.clock,
  });
  h.set = (id, to) => { p.onState(id, h.states[id], to); h.states[id] = to; return h; };
  h.pass = s => { h.clock += s * 1000; h.timers.tick(); return h; };
  return h;
}

// Inside motion, then the door: paused for the time, then armed again.
let h = home().set("hall", "on").set("door", "on");
assert.strictEqual(h.on, false); h.pass(599); assert.strictEqual(h.on, false); h.pass(1); assert.strictEqual(h.on, true);
// The sensor may have cleared shortly before the door opened, not long before.
assert.strictEqual(home().set("hall", "on").set("hall", "off").pass(59).set("door", "on").on, false);
assert.strictEqual(home().set("hall", "on").set("hall", "off").pass(61).set("door", "on").on, true);
// From outside: no motion inside, only in the yard.
assert.strictEqual(home().set("yard", "on").set("door", "on").on, true);
// The alarm is already going off, or still Arming.
h = home(); h.busy = true; assert.strictEqual(h.set("hall", "on").set("door", "on").on, true);
// Going out again starts the time over; coming back in does not.
h = home().set("hall", "on").set("door", "on").set("door", "off").pass(300).set("door", "on").pass(599);
assert.strictEqual(h.on, false); h.pass(1); assert.strictEqual(h.on, true);
h = home().set("hall", "on").set("door", "on").set("door", "off").set("hall", "off").pass(300).set("door", "on").pass(300); assert.strictEqual(h.on, true);
// A longer timer someone started stays; an alarm that is Disarmed gets no timer.
h = home(); h.timers.add("front", 60, "Sam"); h.pass(20).set("hall", "on").set("door", "on").pass(900); assert.strictEqual(h.on, false);
h = home(); h.on = false; h.set("hall", "on").set("door", "on"); assert.strictEqual(h.timers.get("front"), null);
// Not while a chosen other alarm is on.
h = home({ not_while: ["whole"] }); h.whole = true; assert.strictEqual(h.set("hall", "on").set("door", "on").on, true);
h.whole = false; assert.strictEqual(h.set("door", "off").set("door", "on").on, false);
// A door that opens with nobody seen inside is reported, so that the log can say why.
{
  const said = [];
  const p = createAlarmPause({ listAlarms: () => [{ id: "front", on: true, pause: { minutes: 10, doors: ["door"], motion: ["group"] } }],
    isActive: s => s === "on", isBusy: () => false, getState: () => "off", movementIn: id => id === "group" ? ["hall"] : [id],
    pauseFor: () => said.push("paused"), notPaused: (id, door) => said.push(`${id} ${door}`) });
  p.onState("group", "off", "on"); p.onState("group", "on", "off"); p.onState("door", "off", "on");   // the door itself turned the group on
  p.onState("hall", "off", "on"); p.onState("hall", "on", "off"); p.onState("door", "off", "on");
  assert.deepStrictEqual(said, ["front door", "paused"]);
}
// HA restarting, or devices coming back online, is nobody going out.
h = home(); h.states.hall = "unavailable"; h.set("hall", "off").set("door", "unavailable").set("door", "on"); assert.strictEqual(h.on, true);
h = home(); h.states.door = undefined; h.set("hall", "on").set("door", "on"); assert.strictEqual(h.on, true);
h = home().set("hall", "on").set("hall", "unavailable").set("door", "on"); assert.strictEqual(h.on, true);
// Off until minutes are set.
assert.strictEqual(home({ minutes: 0 }).set("hall", "on").set("door", "on").on, true);
// A chosen door that opens is passed on, also with nobody inside: an alarm disarmed for a door waits for that one too (D-144).
{
  const opened = [];
  const p = createAlarmPause({ listAlarms: () => [{ id: "front", on: false, pause: { minutes: 10, doors: ["door"], motion: ["hall"] } }],
    isActive: s => s === "on", isBusy: () => false, getState: () => "off", pauseFor: () => assert.fail("nobody inside"), doorOpened: (id, door) => opened.push(door) });
  p.onState("door", "off", "on"); p.onState("door", "on", "off"); p.onState("other", "off", "on");
  assert.deepStrictEqual(opened, ["door"]);
}
console.log("alarm pause ok");
