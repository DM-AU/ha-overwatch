// Tests for how much a detection matters (server-modules/core/severity.js, D-115). Run: node scripts/test-severity.js
const assert = require("assert");
const path = require("path");
const { DEFAULTS, cleanCheck, isNight, severityOf, highest, whoIsTold } = require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core", "severity"));

// The night goes past midnight, or not.
assert.deepStrictEqual(["21:59", "22:00", "00:10", "05:59", "06:00"].map(t => isNight(t, "22:00", "06:00")), [false, true, true, true, false]);
assert.deepStrictEqual(["00:30", "01:00", "05:00"].map(t => isNight(t, "01:00", "05:00")), [false, true, false]);

const day = { out: false, time: "14:00", night: "10 pm to 6 am" }, level = (e, now = {}, check = DEFAULTS) => { const r = severityOf({ armed: false, name: "", ...e }, check, { ...day, ...now }); return `${r.level}: ${r.why}`; };
assert.strictEqual(level({ type: "person" }), "ordinary: someone was home, the zone was off and it was not night");
assert.strictEqual(level({ type: "person", armed: true }), "check: the zone was on");
assert.strictEqual(level({ type: "vehicle" }, { out: true }), "check: everyone was out");
assert.strictEqual(level({ type: "door", armed: true }, { time: "02:00" }), "check: the zone was on and it was night (10 pm to 6 am)");
assert.strictEqual(level({ type: "animal", armed: true }, { time: "02:00", out: true }), "ordinary: animal is not among the kinds that need checking");
assert.strictEqual(level({ type: "animal" }, { out: true }, cleanCheck({ kinds: ["animal"] })), "check: everyone was out");
assert.strictEqual(level({ type: "smoke" }), "alarm: smoke always counts as an alarm");
assert.strictEqual(level({ type: "sound", name: "Hall Glass break" }), "check: breaking glass always needs checking");
// Not known is not a reason.
assert.strictEqual(level({ type: "person", armed: undefined }, { out: null, time: "" }), "ordinary: nothing said that it needs checking");
assert.ok(level({ type: "person", armed: true }, {}, cleanCheck({ on: false })).startsWith("ordinary"));

// Settings: only what can be, the rest stays.
assert.deepStrictEqual(cleanCheck({ kinds: ["person", "x"], night: "yes", from: "25:00", to: "07:00" }), { ...DEFAULTS, kinds: ["person"], to: "07:00" });
assert.deepStrictEqual(cleanCheck(null), DEFAULTS);
assert.deepStrictEqual(cleanCheck({ kinds: [] }).kinds, []);

// Several: the highest, with its own reasons once. From before the update: to be checked.
assert.deepStrictEqual(highest([{ level: "ordinary", why: "a" }, { level: "check", why: "b" }, { level: "check", why: "b" }]), { level: "check", why: "b" });
assert.strictEqual(highest([{}]).level, "check");
assert.strictEqual(highest([{ level: "ordinary" }]).level, "ordinary");

// Who is emailed: an alarm that reported something to check, or that emails everything. The summary always hears of it.
const alarms = [{ id: "a", emails: ["x", "summary"] }, { id: "b", emails: ["y"] }, { id: "c", emails: ["z"] }];
const told = whoIsTold(alarms, [{ alarms: ["a"], level: "ordinary" }, { alarms: ["b"], level: "check" }, { alarms: ["c"], level: "ordinary" }], id => id === "c", t => t === "summary");
assert.deepStrictEqual(told.map(a => a.emails), [["summary"], ["y"], ["z"]]);
console.log("Severity: OK");
