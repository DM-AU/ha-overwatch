// Tests for alarm timers (server-modules/core/alarm-timers.js). Run: node scripts/test-alarm-timers.js
const assert = require("assert");
const path = require("path");
const { createAlarmTimers } = require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core", "alarm-timers"));
const MIN = 60000;

function home({ on = true, armed = ["a", "b"], saved = [], levels = false, timerDisarm } = {}) {
  const h = { clock: 1e12, connected: true, known: true, on, armed: new Set(armed), saved, sets: [], levels: [], doors: {}, told: [], withLevels: levels, alarm: { id: "front", zones: ["a", "b"], timerDisarm } };
  h.make = () => createAlarmTimers({
    findAlarm: id => h.alarm && h.alarm.id === id ? h.alarm : null,
    stateOf: a => h.known ? { on: h.on, armedZones: a.zones.filter(z => h.armed.has(z)), zoneCount: a.zones.length } : null,
    setAlarm: (a, val, zones, exact) => { h.sets.push(exact ? [val, zones, true] : [val, zones]); h.on = val; h.armed = new Set(val ? zones || a.zones : []); },
    ...(h.withLevels ? { disarmTo: (a, level) => { h.levels.push(level); h.on = false; h.armed = new Set(level === "zones_on" ? a.zones : []); } } : {}),
    moving: () => !!h.moves, timeUp: () => !!h.decides, doorOpen: id => h.doors[id] ?? null, doorsOf: () => h.chosen || [], nameOf: id => id[0].toUpperCase() + id.slice(1), stillOpen: (a, doors) => h.told.push(doors),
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
// Disarmed for a door (D-144): it waits while the door is open, and the whole time starts again when it closes.
const waiting = () => h.t.get("front")?.waiting || null;
h = home(); h.doors = { gate: true }; h.t.pause("front", 15, "Sam", { gate: true }); assert.deepStrictEqual([h.on, waiting(), h.t.get("front").waiting_min], [false, "Gate closes", 15]);
h.pass(40); assert.strictEqual(h.on, false); const ends = h.t.get("front").ends_at; h.pass(5); assert.strictEqual(h.t.get("front").ends_at, ends, "the time does not move while it waits");
h.doors.gate = false; h.pass(0); assert.strictEqual(waiting(), null); h.pass(14); assert.strictEqual(h.on, false);
h.doors.gate = true; h.pass(3); assert.deepStrictEqual([h.on, waiting()], [false, "Gate closes"], "opened again"); h.doors.gate = false; h.pass(0); h.pass(14); assert.strictEqual(h.on, false); h.pass(1); assert.deepStrictEqual([h.on, h.kind()], [true, null]);
// A gate opens a moment after someone is let in. One that never opens: the time just runs.
h = home(); h.doors = { gate: false }; h.t.pause("front", 15, "Sam", { gate: false }); assert.strictEqual(waiting(), null); h.doors.gate = true; h.pass(0.05); assert.strictEqual(waiting(), "Gate closes"); h.pass(60); assert.strictEqual(h.on, false);
h = home(); h.doors = { gate: false }; h.t.pause("front", 15, "Sam", { gate: false }); h.pass(15); assert.strictEqual(h.on, true);
// Every door that was used counts, and one that opens later joins; a timer that someone started waits for none.
h = home(); h.doors = { gate: true, side: true }; h.t.pause("front", 15, "Sam", { gate: true }); h.t.join("front", "side"); assert.strictEqual(waiting(), "Gate and Side close");
h.doors.gate = false; h.pass(20); assert.deepStrictEqual([h.on, waiting()], [false, "Side closes"]); h.doors.side = false; h.pass(0); h.pass(15); assert.strictEqual(h.on, true);
h = home(); h.doors = { gate: true }; h.t.add("front", 15); h.t.join("front", "gate"); assert.strictEqual(waiting(), null); h.pass(15); assert.strictEqual(h.on, true);
// Time that someone added, or a longer timer, is not cut short.
h = home(); h.doors = { gate: true }; h.t.add("front", 60); h.t.pause("front", 15, "Sam", { gate: true }); h.pass(5); h.doors.gate = false; h.pass(0); h.pass(54); assert.strictEqual(h.on, false); h.pass(1); assert.strictEqual(h.on, true);
// Arming by hand ends it, Stop arms at once, both with the door open.
h = home(); h.doors = { gate: true }; h.t.pause("front", 15, "Sam", { gate: true }); h.t.onCommand("front"); assert.strictEqual(h.kind(), null);
h = home(); h.doors = { gate: true }; h.t.pause("front", 15, "Sam", { gate: true }); h.t.stop("front"); assert.strictEqual(h.on, true);
// Home Assistant and the add-on restart meanwhile: a door that does not report stays as it was last seen.
h = home(); h.doors = { gate: true }; h.t.pause("front", 15, "Sam", { gate: true }); h.pass(20); h.doors = {}; h.pass(0); h.t = h.make(); h.pass(20); assert.deepStrictEqual([h.on, waiting()], [false, "Gate (not reporting) closes"]);
h.doors = { gate: true }; h.pass(50); assert.deepStrictEqual([h.on, waiting()], [false, "Gate closes"]); h.doors.gate = false; h.pass(0); h.pass(15); assert.strictEqual(h.on, true);
// One that stays away does not leave the alarm Disarmed for good: after an hour the time runs.
h = home(); h.doors = { gate: true }; h.t.pause("front", 15, "Sam", { gate: true }); h.doors = {}; h.pass(0); h.pass(59); assert.ok(waiting()); h.pass(1); assert.strictEqual(waiting(), null); h.pass(14); assert.strictEqual(h.on, false); h.pass(1); assert.strictEqual(h.on, true);
// People are told once when it has been open for an hour.
h = home(); h.doors = { gate: true }; h.t.pause("front", 15, "Sam", { gate: true }); h.pass(59); assert.deepStrictEqual(h.told, []); h.pass(1); h.pass(90); assert.deepStrictEqual(h.told, [["gate"]]);
// "set by" names whatever last changed the time (D-148).
const by = () => h.t.get("front").by, out = (door, min = 15) => { h.doors[door] = true; h.t.join("front", door); h.t.pause("front", min, `${door} opening`, { [door]: true }, { opening: true }); };
h = home(); out("gate"); h.pass(1); h.doors.gate = false; h.pass(1); assert.strictEqual(by(), "gate opening");
h.pass(14); out("side"); assert.strictEqual(by(), "side opening", "another door"); h.pass(1); h.doors.side = false; h.pass(1); assert.strictEqual(by(), "side opening");
h.t.add("front", 15, "Sam"); assert.strictEqual(by(), "Sam", "a button");
h.doors.gate = true; h.pass(1); assert.strictEqual(by(), "Sam", "more time was left"); h.pass(20); assert.strictEqual(by(), "Sam"); h.doors.gate = false; h.pass(1); assert.strictEqual(by(), "Gate opening", "the door made it longer");
h.pass(5); h.doors.gate = true; h.pass(1); h.doors.gate = false; h.pass(1); assert.strictEqual(by(), "Gate opening");
h = home(); h.doors.gate = false; h.t.pause("front", 15, "Sam", { gate: false }); out("gate"); h.pass(1); assert.strictEqual(by(), "Sam", "let in, then the gate opens");
h.doors.gate = false; h.pass(1); assert.strictEqual(by(), "Sam"); h.pass(1); out("gate"); assert.strictEqual(by(), "gate opening", "opened again later");
h.clock += 1000; h.t.pause("front", 15, "Kim", { gate: true }); assert.strictEqual(by(), "Kim", "let in while it is open");
h = home({ on: false, armed: [] }); h.t.add("front", 5, "Sam"); h.t.add("front", 5, "Kim"); assert.strictEqual(by(), "Kim");
// Time that someone adds while a door is open counts in the notice.
h = home(); out("gate"); assert.strictEqual(h.t.get("front").waiting_min, 15); h.t.add("front", 30, "Sam"); assert.strictEqual(h.t.get("front").waiting_min, 45);
// Armed by hand with a door open, then another door disarms it: it waits for both (D-151). One that does not report is not waited for.
h = home(); h.chosen = ["dining", "bedroom", "dead"]; h.doors = { dining: true }; h.t.pause("front", 15, "x", { dining: true }); h.pass(1); h.t.stop("front"); assert.strictEqual(h.on, true);
h.doors.bedroom = true; h.t.pause("front", 15, "bedroom opening", { bedroom: true }, { opening: true }); assert.strictEqual(waiting(), "Dining and Bedroom close");
h.doors.bedroom = false; h.pass(20); assert.deepStrictEqual([h.on, waiting()], [false, "Dining closes"]);
h.doors.dining = false; h.pass(0); assert.strictEqual(waiting(), null); h.pass(14); assert.strictEqual(h.on, false); h.pass(1); assert.strictEqual(h.on, true);
h = home(); h.chosen = ["dining"]; h.doors = { dining: true }; h.t.pause("front", 15, "Sam", {}); assert.strictEqual(waiting(), "Dining closes", "let in at a gate without a sensor");
h = home(); h.chosen = ["dining"]; h.doors = { dining: true }; h.t.add("front", 15, "Sam"); h.pass(15); assert.strictEqual(h.on, true, "a person's own time");
// The words of the notice: one door, more, a lock, and one that no longer reports.
const notice = () => { const t = h.t.get("front"); return `${t.waiting_open}, after ${t.waiting_then}`; };
h = home(); h.doors = { gate: true, side: true }; h.t.pause("front", 15, "Sam", { gate: true }); assert.strictEqual(notice(), "Gate is open, after it closes");
h.t.join("front", "side"); assert.strictEqual(notice(), "Gate and Side are open, after they close");
h = home(); h.doors = { "lock.a": true }; h.t.pause("front", 15, "Sam", { "lock.a": true }); assert.strictEqual(notice(), "Lock.a is unlocked, after it is locked");
h = home(); h.doors = {}; h.t.pause("front", 15, "Sam", { gate: true }); h.pass(1); assert.strictEqual(notice(), "Gate was open and no longer reports, after it closes");
// An alarm that is Disarmed already gets no timer.
h = home({ on: false, armed: [] }); h.doors = { gate: true }; h.t.pause("front", 15, "Sam", { gate: true }); h.pass(20); assert.deepStrictEqual([h.on, h.kind()], [false, null]);
// "When nobody is there any more" (D-149): movement in its zones starts the minutes again, a set time takes no notice of it.
h = home(); h.moves = true; h.t.pause("front", 15, "Door opening", { door: false }); h.pass(15); assert.strictEqual(h.on, true, "a set time");
h = home(); h.t.pause("front", 15, "Door opening", { door: false }, { still: true }); h.pass(10); h.moves = true; for (let i = 0; i < 40; i++) h.pass(1);
assert.deepStrictEqual([h.on, h.t.get("front").by], [false, "movement"]); h.moves = false; h.pass(0); h.pass(14.9); assert.strictEqual(h.on, false); h.pass(0.1); assert.strictEqual(h.on, true, "15 min after the last movement");
// It is not written down every second, and a let-in without a door does the same.
h = home(); h.moves = true; h.t.pause("front", 15, "Sam", undefined, { still: true }); { let n = 0; const before = h.saved; for (let i = 0; i < 120; i++) { const was = JSON.stringify(h.saved); h.pass(1 / 60); if (JSON.stringify(h.saved) !== was) n++; } assert.ok(n >= 3 && n <= 5, String(n)); assert.notStrictEqual(before, h.saved); }
// An open door still holds it, after a restart too, and time that someone added is not taken away.
h = home(); h.doors = { gate: true }; h.t.pause("front", 15, "Sam", { gate: true }, { still: true }); h.t = h.make(); h.pass(60); assert.strictEqual(h.on, false); h.doors.gate = false; h.pass(0); h.moves = true; h.pass(10); h.moves = false; h.pass(0); h.pass(14); assert.strictEqual(h.on, false); h.pass(1); assert.strictEqual(h.on, true);
h = home(); h.t.add("front", 60); h.t.pause("front", 15, "Sam", undefined, { still: true }); h.moves = true; h.pass(1); h.moves = false; h.pass(0); h.pass(58); assert.strictEqual(h.on, false); h.pass(1); assert.strictEqual(h.on, true);
// The automatic rules can decide at the end instead.
h = home(); h.decides = true; h.t.add("front", 15); h.pass(15); assert.deepStrictEqual([h.on, h.kind()], [false, null]);
console.log("alarm timers ok");
