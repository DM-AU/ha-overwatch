// Tests for alarm timers (server-modules/core/alarm-timers.js). Run: node scripts/test-alarm-timers.js
const assert = require("assert");
const path = require("path");
const { createAlarmTimers } = require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core", "alarm-timers"));
const MIN = 60000;

function home({ on = true, armed = ["a", "b"], saved = [], levels = false, timerDisarm } = {}) {
  const h = { clock: 1e12, connected: true, known: true, on, armed: new Set(armed), saved, sets: [], levels: [], withLevels: levels, alarm: { id: "front", zones: ["a", "b"], timerDisarm } };
  h.make = () => createAlarmTimers({
    findAlarm: id => h.alarm && h.alarm.id === id ? h.alarm : null,
    stateOf: a => h.known ? { on: h.on, armedZones: a.zones.filter(z => h.armed.has(z)), zoneCount: a.zones.length } : null,
    setAlarm: (a, val, zones, exact) => { h.sets.push(exact ? [val, zones, true] : [val, zones]); h.on = val; h.armed = new Set(val ? zones || a.zones : []); },
    ...(h.withLevels ? { disarmTo: (a, level) => { h.levels.push(level); h.on = false; h.armed = new Set(level === "zones_on" ? a.zones : []); } } : {}),
    connected: () => h.connected,
    load: () => JSON.parse(JSON.stringify(h.saved)),
    save: t => { h.saved = JSON.parse(JSON.stringify(t)); },
    log: () => {}, now: () => h.clock,
  });
  h.t = h.make();
  h.pass = min => { h.clock += min * MIN; h.t.tick(); return h; };
  h.kind = () => h.t.get("front")?.kind || null;
  return h;
}

// Disarm for a time, then arm again.
let h = home(); h.t.add("front", 15); assert.deepStrictEqual([h.on, h.kind()], [false, "disarm"]);
h.pass(14); assert.strictEqual(h.on, false); h.pass(1); assert.deepStrictEqual([h.on, h.kind(), h.saved], [true, null, []]);
// Each press adds time.
h = home(); h.t.add("front", 15); h.t.add("front", 15); h.pass(20); assert.strictEqual(h.on, false); h.pass(10); assert.strictEqual(h.on, true);
// Arm in a while; Stop leaves it Disarmed.
h = home({ on: false, armed: [] }); h.t.add("front", 5); assert.deepStrictEqual([h.on, h.kind()], [false, "arm"]); h.pass(5); assert.strictEqual(h.on, true);
h = home({ on: false, armed: [] }); h.t.add("front", 5); h.t.stop("front"); h.pass(9); assert.deepStrictEqual([h.on, h.sets], [false, []]);
// Stop arms again; staying Disarmed does not.
h = home(); h.t.add("front", 15); h.t.stop("front"); assert.deepStrictEqual([h.on, h.kind()], [true, null]);
h = home(); h.t.add("front", 15); h.t.stay("front"); h.pass(20); assert.deepStrictEqual([h.on, h.kind()], [false, null]);
// A Partial alarm goes back to the same zones.
h = home({ armed: ["b"] }); h.t.add("front", 15); h.pass(15); assert.deepStrictEqual([h.on, [...h.armed]], [true, ["b"]]);
// A newer command ends the timer, and so does the alarm coming on another way.
h = home(); h.t.add("front", 15); h.t.onCommand("front"); h.pass(20); assert.strictEqual(h.on, false);
h = home(); h.t.add("front", 15); h.pass(1); h.on = true; h.pass(1); assert.strictEqual(h.kind(), null);
// HA still reporting the old state just after the press does not end it.
h = home(); h.t.add("front", 15); h.on = true; h.t.tick(); assert.strictEqual(h.kind(), "disarm");
// Restart: same end time; one that ran out waits for HA, then arms.
h = home(); h.t.add("front", 15); h.clock += 5 * MIN; h.t = h.make(); h.pass(9); assert.strictEqual(h.on, false); h.pass(1); assert.strictEqual(h.on, true);
h = home(); h.t.add("front", 15); h.connected = false; h.clock += 60 * MIN; h.t = h.make();
h.t.tick(); assert.strictEqual(h.on, false); h.clock += 0; h.connected = true; h.t.tick(); assert.strictEqual(h.on, true);
h = home(); h.t.add("front", 15); h.known = false; h.pass(16); assert.strictEqual(h.on, false, "waits for HA to report");
h.pass(5); assert.strictEqual(h.on, true, "one missing switch does not leave the alarm off for good");
// Refused.
h = home(); for (const bad of [0, -5, NaN, "x", 5000]) assert.throws(() => h.t.add("front", bad)); assert.throws(() => h.t.add("nope", 5));
h.connected = false; assert.throws(() => h.t.add("front", 5)); assert.deepStrictEqual(h.saved, []);
// Which disarm a timed disarm uses (#222): the alarm's own choice, a press may override it, zones off by default.
h = home({ levels: true }); h.t.add("front", 15); assert.deepStrictEqual([h.levels, h.t.get("front").level], [["zones_off"], "zones_off"]);
h = home({ levels: true, timerDisarm: "zones_on" }); h.t.add("front", 15); assert.deepStrictEqual([h.levels, [...h.armed], h.kind()], [["zones_on"], ["a", "b"], "disarm"]);
h.pass(15); assert.deepStrictEqual([h.on, h.sets], [true, [[true, null, true]]]);
h = home({ levels: true, timerDisarm: "zones_on" }); h.t.add("front", 15, null, "zones_off"); assert.deepStrictEqual(h.levels, ["zones_off"]);
h = home({ levels: true }); h.t.add("front", 15, null, "nonsense"); assert.deepStrictEqual(h.levels, ["zones_off"]);
// More time does not disarm again; an "arm in" timer has no level.
h = home({ levels: true }); h.t.add("front", 15, null, "zones_on"); h.t.add("front", 15, null, "zones_off"); assert.deepStrictEqual(h.levels, ["zones_on"]);
h = home({ levels: true, on: false, armed: [] }); h.t.add("front", 5, null, "zones_on"); assert.deepStrictEqual([h.levels, h.t.get("front").level], [[], null]);
// A Partial alarm disarmed with its zones on goes back to the same zones, the others off again.
h = home({ levels: true, armed: ["b"] }); h.t.add("front", 15, null, "zones_on"); h.pass(15); assert.deepStrictEqual(h.sets, [[true, ["b"], true]]);
console.log("alarm timers ok");
