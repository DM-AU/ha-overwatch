// Tests for alarms that change by themselves and Guests (server-modules/core/alarm-auto.js). Run: node scripts/test-alarm-auto.js
const assert = require("assert");
const path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { createAlarmAuto, guestsUntil, placeOf, levelsOf } = require(path.join(core, "alarm-auto"));
const { createAlarmRules } = require(path.join(core, "alarm-rules"));

const MIN = 60000;
// A garden (outside), a house (inside) and an alarm with both, on the real alarm rules.
function home(settings = {}, saved = null) {
  const h = { clock: 1e12, timers: new Set(), triggered: new Set(), disk: saved, log: [], connected: true };
  h.states = { "sun.sun": "above_horizon", "person.a": "home", "person.b": "home", door: "off", hall: "off", yard: "off", garden: "off", house: "off", all: "off", g1: "off", g2: "off", h1: "off" };
  const on = ({ own = true, rearm, ...more }) => ({ mode: "on", ...(own && { doors: ["door"], motion: ["hall"] }), ...more });
  const list = [
    { id: "garden", entity: "garden", zones: ["g1", "g2"], place: "outside", movement: ["yard"], rearm: settings.garden?.rearm, auto: settings.garden && on(settings.garden) },
    { id: "house", entity: "house", zones: ["h1"], place: "inside", movement: ["hall"], auto: settings.house && on(settings.house) },
    { id: "all", entity: "all", zones: ["g1", "g2", "h1"], place: "inside", movement: ["yard", "hall"], auto: settings.all && on(settings.all) },
  ];
  h.list = list;
  let settle = [];
  h.rules = createAlarmRules({
    listAlarms: () => list, getState: id => h.states[id], write: (ids, v) => { h.writes = (h.writes || 0) + 1; ids.forEach(id => { h.states[id] = v ? "on" : "off"; }); },
    onHand: zones => h.auto.onHand(zones), now: () => h.clock, setTimer: fn => { settle.push(fn); return 1; }, clearTimer: () => { settle = []; },
  });
  h.start = () => {
    h.auto = createAlarmAuto({
      listAlarms: () => list, getState: id => h.states[id], changedAt: id => h.changed?.[id] ?? h.clock, nameOf: id => id, people: () => ["person.a", "person.b"],
      isActive: s => ["on", "home"].includes(s), movementIn: id => [id], isTriggered: id => h.triggered.has(id), hasTimer: id => h.timers.has(id), connected: () => h.connected,
      setLevel: (alarm, level, why, keep) => { h.why = why; return h.rules.setLevel(alarm.entity, level, false, keep); },
      load: () => (h.disk ? JSON.parse(JSON.stringify(h.disk)) : null), save: d => { h.disk = JSON.parse(JSON.stringify(d)); }, loadLog: () => h.log, saveLog: l => { h.log = l; }, stillOpen: (id, doors) => { (h.told ||= []).push([id, doors]); }, now: () => h.clock,
    });
    return h;
  };
  h.look = () => { h.auto.evaluate(); settle.splice(0).forEach(fn => fn()); return h; };
  h.set = (id, to) => { h.auto.onState(id, h.states[id], to); h.states[id] = to; return h.look(); };
  h.pass = min => { for (let i = 0; i < min * 4; i++) { h.clock += MIN / 4; h.look(); } return h; };
  h.level = id => { const z = list.find(a => a.id === id).zones.map(x => h.states[x]); return h.states[id] === "on" ? (z.includes("off") ? "partial" : "armed") : !z.includes("off") ? "zones_on" : z.includes("on") ? "mixed" : "zones_off"; };
  h.is = (want, text) => { for (const [id, level] of Object.entries(want)) assert.strictEqual(h.level(id), level, `${text || ""} ${id}`); return h; };
  return h.start();
}
const leave = h => h.set("person.a", "not_home").set("person.b", "not_home").pass(2.5);

// The table: day, night, everyone out, back home.
let h = home({ garden: {}, house: {} }).look().is({ garden: "zones_on", house: "zones_off" }, "day");
h.set("sun.sun", "below_horizon").is({ garden: "armed", house: "zones_off" }, "night");
h.set("person.a", "not_home").pass(5).is({ garden: "armed", house: "zones_off" }, "one out");
h.set("person.b", "not_home").pass(1).is({ house: "zones_off" }, "not for long enough");
h.pass(1.5).is({ garden: "armed", house: "armed" }, "everyone out");
h.set("person.a", "home").is({ garden: "zones_off", house: "zones_off" }, "came home");
assert.match(h.why, /home/);
h.pass(14).is({ garden: "zones_off" }).pass(1.5).is({ garden: "armed" }, "15 min without movement");

// Going out: only after movement inside, never because of movement outside. Movement there then keeps it down.
h = home({ garden: { still_min: 10 } }); h.set("sun.sun", "below_horizon").is({ garden: "armed" });
h.set("yard", "on").pass(3).is({ garden: "armed" }, "a stranger");
h.set("yard", "off").set("door", "on").is({ garden: "armed" }, "nobody seen inside").set("door", "off");
h.set("hall", "on").set("hall", "off").set("door", "on").is({ garden: "zones_off" }, "went out").set("door", "off");
h.pass(9).set("yard", "on").set("yard", "off").pass(9).is({ garden: "zones_off" }, "still there").pass(1.5).is({ garden: "armed" });
// A sensor that is stuck on is not someone moving.
h.set("hall", "on").set("door", "off").set("door", "on").is({ garden: "zones_off" }).set("door", "off"); h.changed = { yard: h.clock - 2 * 60 * MIN }; h.states.yard = "on"; h.pass(10.5).is({ garden: "armed" }, "stuck");
// A door that stays open keeps the level down, and people are told after an hour; the time starts again when it closes (D-144).
h = home({ garden: {} }); h.set("sun.sun", "below_horizon"); h.set("hall", "on").set("hall", "off").set("door", "on").is({ garden: "zones_off" });
h.pass(59).is({ garden: "zones_off" }); assert.strictEqual(h.told, undefined); h.pass(62); assert.deepStrictEqual(h.told, [["garden", ["door"]]], "told once");
h.set("door", "off").pass(14).is({ garden: "zones_off" }).pass(1.5).is({ garden: "armed" }, "closed");
// A door that no longer reports keeps nothing down for good.
h.set("hall", "on").set("hall", "off").set("door", "on").set("door", "unavailable").pass(15.5).is({ garden: "armed" }, "a dead door");
// Someone is let in: the area is in use until the gate has closed.
h = home({ garden: {}, house: {} }); h.set("sun.sun", "below_horizon").is({ garden: "armed" });
assert.strictEqual(h.auto.onAccess("garden", "Sam was let in", "gate"), "zones_off"); h.look().is({ garden: "zones_off" }); assert.match(h.why, /Sam/);
h.set("gate", "on").pass(30).is({ garden: "zones_off" }).set("gate", "off").pass(14).is({ garden: "zones_off" }).pass(1.5).is({ garden: "armed" });
// With everyone out the rules say Armed, and an alarm inside does not use the area: a timer is for those.
assert.strictEqual(h.auto.onAccess("house", "Sam was let in", "gate"), null);
leave(h); assert.strictEqual(h.auto.onAccess("garden", "Sam was let in", "gate"), null);

// A short loss of a phone's place changes nothing, also not when it comes back.
h = home({ garden: {}, house: {} }); h.set("sun.sun", "below_horizon");
h.set("person.a", "not_home").set("person.b", "not_home").pass(1).set("person.a", "home").set("person.b", "home").pass(3).is({ garden: "armed", house: "zones_off" }, "blip");
// Missing information changes nothing.
let before = h.writes; h.set("person.a", "unavailable").set("person.b", "unavailable").pass(10); h.set("sun.sun", "unavailable").pass(5); h.connected = false; h.set("sun.sun", "above_horizon");
assert.strictEqual(h.writes, before);
h = home({ garden: { people: ["person.b"] } }); h.set("person.b", "not_home").pass(3).is({ garden: "armed" }, "only the chosen people count");

// By hand: holds until night starts, someone arrives, or everyone leaves.
h = home({ garden: {} }).look(); h.rules.setLevel("garden", "zones_off", true); h.pass(30).is({ garden: "zones_off" }, "by hand");
assert.strictEqual(h.auto.status()[0].held, true);
h.set("sun.sun", "below_horizon").is({ garden: "armed" }); assert.strictEqual(h.auto.status()[0].held, false);
h.rules.setLevel("garden", "zones_on", true); h.set("hall", "on").set("door", "on").pass(20).is({ garden: "zones_on" }, "by hand, also when someone goes out");
leave(h).is({ garden: "armed" }, "everyone left");
// Another automation is not a person, but the rules do not fight it: they wait for the next change.
h = home({ garden: {} }).look(); h.rules.onAlarmFlip("garden", true, false); h.states.garden = "on"; h.pass(30).is({ garden: "armed" });
h.set("sun.sun", "below_horizon").set("sun.sun", "above_horizon").is({ garden: "zones_on" });

// A timer and a triggered alarm come first.
h = home({ garden: {} }).look(); h.timers.add("garden"); h.set("sun.sun", "below_horizon").is({ garden: "zones_on" }); h.timers.clear(); h.look().is({ garden: "armed" });
h.triggered.add("garden"); h.set("sun.sun", "above_horizon").is({ garden: "armed" }); h.triggered.clear(); h.look().is({ garden: "zones_on" });

// One set of doors and sensors (D-149): going out and being let in are left to the timer, also with the rules On.
const one = more => home({ garden: { own: false, still_min: 15, ...more } });
h = one(); h.set("sun.sun", "below_horizon").is({ garden: "armed" }); h.set("hall", "on").set("door", "on").set("door", "off").is({ garden: "armed" }, "not by the rules");
assert.strictEqual(h.auto.ownsDoor("garden", "door"), false); assert.strictEqual(h.auto.onAccess("garden", "Sam was let in", "gate"), null);
// Coming home disarms it for a set time, whoever is still there, or until nobody is there any more.
for (const [rearm, text, want] of [["time", "a set time", "armed"], ["quiet", "still there", "zones_off"]]) {
  h = one({ rearm }); h.set("sun.sun", "below_horizon"); leave(h); h.set("person.a", "home").is({ garden: "zones_off" }); h.pass(10).set("yard", "on").set("yard", "off").pass(5.5).is({ garden: want }, text); h.pass(10).is({ garden: "armed" }, text);
}
h = one({ levels: { area: "none" } }); h.set("sun.sun", "below_horizon"); leave(h); h.set("person.a", "home").is({ garden: "armed" }, "coming home not ticked");
// Disarmed already when someone goes out, so there is no timer: dusk does not arm it on them.
h = one().look().is({ garden: "zones_on" }); h.auto.onPassed("garden", "Door opened after movement inside", "door"); h.set("door", "on").set("sun.sun", "below_horizon").pass(20).is({ garden: "zones_on" }, "the door is open");
h.set("door", "off").pass(14).is({ garden: "zones_on" }).pass(1.5).is({ garden: "armed" }, "and then it is night");
// The end of a timer: the rules decide, and where they say Armed, or someone chose by hand, the timer arms it as before.
h = one().look(); h.rules.setLevel("garden", "zones_off", false); assert.strictEqual(h.auto.onTimeUp("garden"), true); h.look().is({ garden: "zones_on" });
h.states["sun.sun"] = "below_horizon"; assert.strictEqual(h.auto.onTimeUp("garden"), false);
h = one().look(); h.rules.setLevel("garden", "zones_off", true); assert.strictEqual(h.auto.onTimeUp("garden"), false);
h = one({ mode: "report" }).look(); assert.strictEqual(h.auto.onTimeUp("garden"), false); h = home({ garden: {} }).look(); assert.strictEqual(h.auto.onTimeUp("garden"), false);
h.states.yard = "on"; assert.strictEqual(h.auto.moving("garden"), true); h.states.yard = "off"; assert.strictEqual(h.auto.moving("garden"), false);

// Guests: no more than Disarmed with zones on, unless the alarm may still be armed. Its end brings the rules back.
h = home({ garden: { guests: "arm" }, house: {} }); h.auto.setGuests(true, h.clock + 60 * MIN); h.set("sun.sun", "below_horizon").is({ garden: "armed", house: "zones_off" }, "guests at night");
leave(h).is({ garden: "armed", house: "zones_on" }, "guests, everyone out");
h.set("hall", "on").set("door", "on").is({ garden: "zones_off" }, "a guest went out"); h.set("hall", "off").set("door", "off");
h.pass(16).is({ garden: "armed" }); assert.strictEqual(h.auto.guests().on, true);
h.pass(45).is({ garden: "armed", house: "armed" }, "guests over"); assert.strictEqual(h.auto.guests().on, false);
assert.throws(() => h.auto.setGuests(true, h.clock - 1));

// An alarm with zones of another one: the smaller decides about its own zones.
h = home({ garden: {}, all: {} }); h.look().is({ garden: "zones_on", all: "mixed" }, "both, day"); assert.strictEqual(h.states.h1, "off");
h.set("sun.sun", "below_horizon").is({ garden: "armed" }); leave(h).is({ garden: "armed", all: "armed" });
h.set("person.a", "home").is({ garden: "zones_off", all: "zones_off" }).pass(16).is({ garden: "armed", all: "mixed" });
h.set("sun.sun", "above_horizon").is({ garden: "zones_on" });
h = home({ garden: {}, all: {} }); h.set("sun.sun", "below_horizon"); leave(h); h.rules.setLevel("garden", "armed", true); h.set("person.a", "home");
h = home({ garden: { guests: "arm" }, all: { guests: "arm" } }); h.auto.setGuests(true, null); h.set("sun.sun", "below_horizon"); leave(h).is({ all: "armed" });
h.set("hall", "on").set("door", "on").is({ garden: "zones_off", all: "partial" }, "a guest in the garden of an armed home");
// One changed by hand keeps its zones when a larger one changes.
h = home({ garden: {}, all: { levels: { day: "zones_off", night: "zones_on" } } }).look(); h.rules.setLevel("garden", "zones_off", true); h.list[2].auto.levels.day = "zones_on"; h.look();
assert.deepStrictEqual([h.states.g1, h.states.h1], ["off", "off"], "a choice by hand holds for every alarm with those zones");

// Only report writes nothing and says what it would have done. Turning it on then acts at once.
h = home({ garden: { mode: "report" } }); before = h.writes; h.look().set("sun.sun", "below_horizon"); assert.strictEqual(h.writes, before);
assert.deepStrictEqual(h.log.map(e => [e.level, e.did, e.was]), [["zones_on", false, "zones_off"], ["armed", false, "zones_off"]]);
assert.strictEqual(h.auto.ownsDoor("garden", "door"), false);
h.list[0].auto.mode = "on"; h.look().is({ garden: "armed" }); assert.strictEqual(h.log.at(-1).did, true); assert.strictEqual(h.auto.ownsDoor("garden", "door"), true);
h.list[0].auto.mode = "off"; h.set("sun.sun", "above_horizon").is({ garden: "armed" }, "off");
// "No change" leaves it alone.
h = home({ garden: { levels: { night: "none" } } }).look(); h.set("sun.sun", "below_horizon").is({ garden: "zones_on" });

// A restart keeps what was changed by hand, and catches up with what changed meanwhile.
h = home({ garden: {} }).look(); h.rules.setLevel("garden", "zones_off", true); h.start().pass(5).is({ garden: "zones_off" }, "held over a restart");
h.states["sun.sun"] = "below_horizon"; h.start().look().is({ garden: "armed" }, "night came during the restart");

assert.strictEqual(placeOf([{ outside: true }, {}]), "inside"); assert.strictEqual(placeOf([{ outside: true }]), "outside"); assert.strictEqual(placeOf([]), "inside");
assert.strictEqual(levelsOf({ levels: { night: "zones_on", day: "nonsense" } }, "inside").night, "zones_on");
assert.strictEqual(levelsOf({ levels: { day: "nonsense" } }, "inside").day, "zones_off");
// Guests ends at 11 pm in the home's time zone, whatever the clock of the server or the dashboard says.
const at = Date.parse("2026-12-26T05:00:00Z");
assert.strictEqual(new Date(guestsUntil("tonight", "Australia/Brisbane", at)).toISOString(), "2026-12-26T13:00:00.000Z");
assert.strictEqual(new Date(guestsUntil("tomorrow", "America/New_York", at)).toISOString(), "2026-12-28T04:00:00.000Z");
assert.strictEqual(new Date(guestsUntil("2026-12-31T18:00", "Europe/Berlin", at)).toISOString(), "2026-12-31T17:00:00.000Z");
assert.strictEqual(guestsUntil("3h", "UTC", at) - at, 3 * 3600000);
assert.throws(() => guestsUntil("soon", "UTC", at));
assert.deepStrictEqual(require(path.join(core, "..", "..", "features", "alarms", "ow-alarm-auto-editor.js")).DEFAULTS, require(path.join(core, "alarm-auto")).DEFAULTS);
console.log("alarm auto ok");
