// Tests for PINs (server-modules/core/alarm-pins.js). Run: node scripts/test-alarm-pins.js
const assert = require("assert");
const path = require("path");
const { createAlarmPins, pinNeeded } = require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core", "alarm-pins"));

const fails = (promise, status, pin) => assert.rejects(promise, e => { assert.strictEqual(e.status, status, e.message); assert.strictEqual(e.pin, pin); return true; });
const hall = { key: "dev_hall", name: "Hall tablet" }, office = { key: "dev_office", name: "Office" };

(async () => {
  let clock = 1e12, saved = null;
  const open = () => createAlarmPins({ load: () => saved && JSON.parse(saved), save: d => { saved = JSON.stringify(d); }, now: () => clock });
  let pins = open();
  assert.strictEqual(pins.any(), false);
  await pins.savePerson({ name: "Ana", pin: "1234" });
  await pins.savePerson({ name: "Ben", pin: "56789" });

  // What is refused when adding.
  for (const bad of [{ name: "", pin: "1111" }, { name: "Cas", pin: "123" }, { name: "Cas", pin: "123456789" }, { name: "Cas", pin: "12a4" }, { name: "Cas" }, { name: "ana", pin: "1111" }, { name: "Cas", pin: "1234" }])
    await fails(pins.savePerson(bad), 400);

  // The PIN says who it is, also after a restart, and is not stored or listed.
  pins = open();
  assert.strictEqual(await pins.check("1234", hall), "Ana");
  assert.strictEqual(await pins.check("56789", hall), "Ben");
  // Ids, salts and hashes are random hex, which now and then contains "1234" by chance: check their form, then the rest for a PIN.
  const { people, ...others } = JSON.parse(saved);
  const plain = people.map(({ id, salt, hash, ...p }) => {
    assert.match(id, /^pin_[0-9a-f]{12}$/); assert.match(salt, /^[0-9a-f]{32}$/); assert.match(hash, /^[0-9a-f]{64}$/);
    return p;
  });
  assert.doesNotMatch(JSON.stringify([plain, others]), /1234|56789/);
  assert.ok(!/salt|hash/.test(JSON.stringify(pins.list())));

  await fails(pins.check(undefined, hall), 403, "needed");
  await fails(pins.check("0000", hall), 403, "wrong");
  await fails(pins.check({ length: 4 }, hall), 403, "wrong");

  // Five wrong in five minutes block that device, even for a right PIN; not another device; a right one starts over.
  await pins.check("1234", hall);
  for (let i = 0; i < 5; i++) await fails(pins.check("0000", hall), 403, "wrong");
  await fails(pins.check("1234", hall), 429, "blocked");
  assert.strictEqual(await pins.check("1234", office), "Ana");
  assert.strictEqual(pins.list().log[0].what, "too many wrong PINs");
  clock += 5 * 60000;
  assert.strictEqual(await pins.check("1234", hall), "Ana");
  // Guesses sent all at once count too.
  const burst = await Promise.allSettled(Array.from({ length: 20 }, () => pins.check("0000", hall)));
  assert.strictEqual(burst.filter(r => r.reason.pin === "wrong").length, 5);
  clock += 5 * 60000;

  // A new PIN replaces the old one; keeping the same is fine; a removed person's stops working.
  const ana = pins.list().people[0].id;
  await pins.savePerson({ id: ana, pin: "1234" });
  await pins.savePerson({ id: ana, pin: "4321" });
  await fails(pins.check("1234", hall), 403, "wrong");
  assert.strictEqual(await pins.check("4321", hall), "Ana");
  pins.removePerson(ana);
  await fails(pins.check("4321", hall), 403, "wrong");

  // More time straight after a PIN: same device and alarm, for a minute.
  pins.allowMoreTime(hall, "front", "Ben");
  assert.strictEqual(pins.mayAddTime(hall, "front"), "Ben");
  assert.strictEqual(pins.mayAddTime(office, "front"), null);
  assert.strictEqual(pins.mayAddTime(hall, "home"), null);
  clock += 60000;
  assert.strictEqual(pins.mayAddTime(hall, "front"), null);

  // What needs a PIN: a and b are in "home", which asks; b and c in "yard", which does not; d in neither.
  const z = n => `switch.overwatch_zone_${n}`, HOME = "switch.overwatch_alarm_home", YARD = "switch.overwatch_alarm_yard";
  const needs = (entity, { on = true, off = [], ask = true, extend = false } = {}) => pinNeeded({
    entities: [].concat(entity), extend,
    alarms: [{ entity: HOME, zones: [z("a"), z("b")], ask_pin: ask, on }, { entity: YARD, zones: [z("b"), z("c")], ask_pin: false, on: true }],
    isArmed: zone => !off.includes(zone),
    scopeZones: e => e === z("master") ? ["a", "b", "c", "d"].map(z) : e === z("group_far") ? [z("c"), z("d")] : /zone_[abcd]$/.test(e) ? [e] : null,
  });
  assert.strictEqual(needs(HOME), true);
  assert.strictEqual(needs(z("a")), true);
  assert.strictEqual(needs(YARD), true, "it would take b out of home");
  assert.strictEqual(needs(z("master")), true);
  assert.strictEqual(needs([z("d"), z("a")]), true);
  assert.strictEqual(needs(z("floor_unknown")), true, "a scope it can't resolve may hold any zone");
  assert.strictEqual(needs(z("c")), false);
  assert.strictEqual(needs(z("group_far")), false);
  assert.strictEqual(needs("switch.garden_light"), false);
  assert.strictEqual(needs(YARD, { off: [z("b")] }), false, "b is already Disarmed");
  assert.strictEqual(needs(HOME, { on: null }), true, "not reported counts as on");
  assert.strictEqual(needs(HOME, { on: false }), false);
  assert.strictEqual(needs(HOME, { on: false, extend: true }), true, "staying Disarmed for longer");
  assert.strictEqual(needs(HOME, { ask: false }), false);
  console.log("ok   alarm PINs");
})().catch(e => { console.error(e); process.exit(1); });
