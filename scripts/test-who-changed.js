// Who or what armed and disarmed, for the incident report (D-065).
const assert = require("assert");
const { createWhoChanged } = require("../ha-overwatch/overwatch/server-modules/core/who-changed");

let now = 1000000;
const who = createWhoChanged({ now: () => now, personOf: id => ({ u1: "Sam" })[id] || null });
who.setUsers([{ id: "u1", name: "sam_login" }, { id: "u2", name: "Alex" }, { id: "own", name: "Supervisor", system_generated: true }, { id: "cloud", name: "Home Assistant Cloud", system_generated: true }], null);
const by = context => who.sourceOf(context).by;

// People
assert.strictEqual(by({ id: "a", user_id: "u1" }), "by Sam in Home Assistant");
assert.strictEqual(by({ id: "a", user_id: "u2" }), "by Alex in Home Assistant", "a user without a person entity");
assert.strictEqual(by({ id: "a", user_id: "cloud" }), "through Home Assistant Cloud");
assert.deepStrictEqual(who.sourceOf({ id: "a", user_id: "own" }), { by: "by another add-on in Home Assistant", sure: false }, "a dashboard press is a better answer");
assert.strictEqual(who.sourceOf({ id: "a", user_id: "gone" }).sure, false);

// Automations and scripts; the automation says more than the script it calls
who.onRun("automation", "Good morning", { id: "c1", parent_id: "door" });
who.onRun("script", "Disarm all", { id: "c1" });
assert.strictEqual(by({ id: "c1" }), 'by the automation "Good morning"');
assert.strictEqual(by({ id: "c2", parent_id: "c1" }), 'by the automation "Good morning"');
who.onRun("script", "Night", { id: "c3" });
assert.strictEqual(by({ id: "c3" }), 'by the script "Night"');
assert.strictEqual(by({ id: "x" }), "by an unidentified source in Home Assistant");
assert.strictEqual(by(undefined), "by an unidentified source in Home Assistant");
for (let i = 0; i < 600; i++) who.onRun("automation", "Busy", { id: `b${i}` });
assert.strictEqual(who.sourceOf({ id: "c1" }).sure, false, "old runs are dropped");

// What Overwatch turns has the same source, also when something in it fails
who.during({ by: "outer" }, () => {
  assert.throws(() => who.during({ by: "inner" }, () => { assert.strictEqual(who.current().by, "inner"); throw new Error("x"); }));
  assert.strictEqual(who.current().by, "outer");
});
assert.strictEqual(who.current(), null);

// An alarm that follows its zones: the last zone decided it
who.noteZone("z1", false, { by: "by Sam in Home Assistant", sure: true }); now += 100;
who.noteZone("z2", false, { by: "by Alex in Home Assistant", sure: true });
who.noteZone("z3", true, { by: "no", sure: true });
assert.strictEqual(who.followed(["z1", "z2", "z3"], false).by, "by Alex in Home Assistant");
now += 60000;
assert.strictEqual(who.followed(["z1", "z2"], false).by, "because all its zones were turned off", "not a change from long ago");
who.noteZone("z1", false, null);
assert.strictEqual(who.followed(["z1", "z2"], false), null);
// The sensor that started an automation (D-104)
who.noteSensor("binary_sensor.gate", { id: "g1" });
who.onRun("automation", "Gate opened", { id: "g2", parent_id: "g1" });
assert.deepStrictEqual(who.sourceOf({ id: "g2", parent_id: "g1" }), { by: 'by the automation "Gate opened"', sure: true, entity: "binary_sensor.gate" });
assert.ok(!("entity" in who.sourceOf({ id: "b599" })), "started by something else");
console.log("Who changed tests passed");
