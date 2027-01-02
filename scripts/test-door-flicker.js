// A door sensor that flickers (server-modules/core/door-flicker.js, D-152). Run: node scripts/test-door-flicker.js
const assert = require("assert"), path = require("path");
const core = f => require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core", f));
const { createDoorFlicker, SETTLE_MS } = core("door-flicker"), { createAlarmPause } = core("alarm-pause"), { createAlarmArming } = core("alarm-arming");

const D = "binary_sensor.door", active = s => ["on", "unlocked"].includes(s);
function home() {
  const h = { t: 1e12, jobs: [], settled: [], paused: [], state: { [D]: "off", hall: "on" } };
  const f = createDoorFlicker({ isActive: active, now: () => h.t, later: (fn, ms) => h.jobs.push([h.t + ms, fn]), settled: id => h.settled.push(id) });
  const p = createAlarmPause({ now: () => h.t, isActive: active, isBusy: () => false, getState: id => h.state[id], pauseFor: (id, min, door) => h.paused.push(door),
    listAlarms: () => [{ id: "a", on: true, pause: { minutes: 15, doors: [D], motion: ["hall"] } }] });
  h.f = f;
  h.to = (state, after = 0, id = D) => {
    h.t += after; h.jobs = h.jobs.filter(([at, fn]) => at > h.t || fn());
    const from = h.state[id], flicker = f.onState(id, from, state); p.onState(id, from, state, flicker); h.state[id] = state; return flicker;
  };
  return h;
}
// Opening a closed door counts at once; while it moves it flickers, and closing it flickers too.
let h = home(); assert.strictEqual(h.to("on"), false); assert.strictEqual(h.paused.length, 1);
assert.strictEqual(h.to("off", 22), false); assert.strictEqual(h.to("on", 110), true); h.to("off", 60000); assert.strictEqual(h.to("on", 205), true); h.to("off", 17);
assert.strictEqual(h.paused.length, 1); assert.ok(h.f.justClosed(D)); assert.deepStrictEqual(h.settled, []);
// Once it has stayed closed, opening it counts again.
assert.strictEqual(h.to("on", SETTLE_MS), false); assert.strictEqual(h.paused.length, 2); assert.deepStrictEqual(h.settled, [D]);
// A sensor that comes back online says nothing, and a lock does not flicker.
h = home(); h.to("unavailable"); h.to("on", 100); assert.strictEqual(h.paused.length, 0); assert.ok(!h.f.justClosed(D));
h = home(); h.state["lock.x"] = "unlocked"; h.to("locked", 0, "lock.x"); assert.strictEqual(h.to("unlocked", 100, "lock.x"), false);
// Armed with the door open: it is not watched until it has stayed closed.
h = home(); h.to("on"); const arming = createAlarmArming({ load: () => null, save() {}, log() {}, now: () => h.t }); arming.onZoneFlip("z", true, [D]);
const look = () => { arming.refresh(id => active(h.state[id]) || h.f.justClosed(id)); return arming.openIn("z").length; };
h.to("off", 40000); assert.strictEqual(look(), 1); h.to("on", 100); assert.strictEqual(look(), 1); h.to("off", 20); h.t += SETTLE_MS - 1; assert.strictEqual(look(), 1); h.t += 1; assert.strictEqual(look(), 0);
console.log("door flicker ok");
