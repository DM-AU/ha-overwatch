// Tests for disarming when someone is let in at a gate (server-modules/core/gate-access.js, D-145). Run: node scripts/test-gate-access.js
const assert = require("assert");
const path = require("path");
const { createGateAccess, readAccess, minutesOf } = require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core", "gate-access"));

const event = (at, attributes, types = ["unifi_access_entry", "unifi_access_exit"]) => ({ entity_id: "event.gate", state: new Date(at).toISOString(), attributes: { event_types: types, ...attributes } });
const OWN = ["access_granted", "access_denied"];

function home(let_in = {}) {
  const h = { clock: 1e12, open: null, arming: false, got: [], people: [] };
  const access = createGateAccess({
    listAlarms: () => [{ id: "yard", let_in: { gates: ["event.gate"], ...let_in } }, { id: "other" }],
    doorOf: () => "binary_sensor.gate", deviceOf: id => (["event.gate", "lock.gate", "binary_sensor.gate"].includes(id) ? "d1" : id === "lock.shed" ? "d2" : null),
    openSince: () => h.open, isArming: () => h.arming, nameOf: () => "Gate", now: () => h.clock,
    letIn: (id, minutes, x) => h.got.push([id, minutes, x.why]), learn: name => h.people.push(name),
  });
  h.entry = (more = {}, at = h.clock) => { access.onState("event.gate", event(at, { event_type: "unifi_access_entry", actor: "Sam", authentication: "FACE", result: "ACCESS", ...more })); return h; };
  h.raw = state => { access.onState("event.gate", state); return h; };
  h.call = (data, by = "by Alex in Home Assistant") => { access.onCall(data, by); return h; };
  h.pass = s => { h.clock += s * 1000; return h; };
  h.count = () => h.got.length;
  return h;
}
const REMOTE = { authentication: "REMOTE_THROUGH_UAH", actor: "API token" };
const unlock = (more = {}) => ({ domain: "lock", service: "unlock", service_data: { entity_id: ["lock.gate"] }, ...more });

// Someone is let in, with either integration.
assert.deepStrictEqual(home().entry().got, [["yard", 15, "Sam was let in at Gate"]]);
const granted = (more, type = "access_granted") => home().raw(event(1e12, { event_type: type, actor: "Sam", authentication: "NFC", result: "ACCESS", ...more }, OWN)).count();
assert.strictEqual(granted(), 1); assert.strictEqual(granted({ result: undefined }), 1);
// Refused, unfinished, going out, a button to get out, and a door that just opens: never.
assert.strictEqual(granted({}, "access_denied"), 0); assert.strictEqual(granted({ result: "BLOCKED" }), 0); assert.strictEqual(granted({ direction: "exit" }), 0);
for (const no of [{ result: "BLOCKED" }, { result: "INCOMPLETE" }, { result: undefined }, { event_type: "unifi_access_exit" }, { actor: "", authentication: "REX" }, { actor: "N/A", authentication: "" }]) assert.strictEqual(home().entry(no).count(), 0, JSON.stringify(no));
assert.strictEqual(readAccess({ state: "on", attributes: { device_class: "door" } }), null);
assert.strictEqual(readAccess({ state: new Date().toISOString(), attributes: { event_types: ["ring"], event_type: "ring" } }), null);
// Unticked in the editor: what was chosen is kept and does nothing (D-149).
assert.strictEqual(home({ off: true }).entry().count(), 0); assert.strictEqual(home({ off: false }).entry().count(), 1);
// A PIN without a name is still someone, but nobody who was chosen.
assert.deepStrictEqual(home().entry({ actor: "", authentication: "PIN_CODE" }).got[0][2], "Someone was let in at Gate");
assert.strictEqual(home({ who: "listed", people: ["Sam"] }).entry({ actor: "", authentication: "PIN_CODE" }).count(), 0);
// Home Assistant gives the last event again after a restart, sometimes an older one; it also repeats one that counted.
assert.strictEqual(home().entry({}, 1e12 - 31000).count(), 0);
let h = home().entry(); h.pass(1).entry({}, 1e12).entry({}, 1e12 - 5000); assert.strictEqual(h.count(), 1); h.pass(5).entry(); assert.strictEqual(h.count(), 2);
for (const state of ["unavailable", "unknown"]) assert.strictEqual(home().raw({ state, attributes: { event_types: OWN } }).count(), 0);
// Chosen people only, whatever the capitals.
assert.strictEqual(home({ who: "listed", people: ["sam "] }).entry().count(), 1); assert.strictEqual(home({ who: "listed", people: ["Kim"] }).entry().count(), 0);
assert.deepStrictEqual(home({ who: "listed", people: [] }).entry().people, ["Sam"], "remembered for the list");
// Opened from Home Assistant: its own tick, whoever is chosen, and the name of the access system's token is nobody.
h = home({ who: "listed", people: [] }).call(unlock()).pass(2).entry(REMOTE); assert.deepStrictEqual([h.got[0][2], h.people], ["Gate was opened by Alex in Home Assistant", []]);
assert.strictEqual(home({ ha: false }).call(unlock()).pass(2).entry(REMOTE).count(), 0);
assert.strictEqual(home({ ha: false }).call(unlock()).pass(2).entry().count(), 1, "a face at the gate meanwhile");
assert.strictEqual(home({ who: "listed", people: [] }).call(unlock({ service_data: { entity_id: "lock.shed" } })).entry(REMOTE).count(), 0, "another gate");
assert.strictEqual(home({ who: "listed", people: [] }).call(unlock({ service: "lock" })).entry(REMOTE).count(), 0);
assert.strictEqual(home({ who: "listed", people: [] }).call(unlock({ service_data: { device_id: "d1" } })).entry(REMOTE).count(), 1);
assert.strictEqual(home({ who: "listed", people: [] }).call(unlock()).pass(21).entry(REMOTE).count(), 0, "long ago");
// The same press closes a gate that is open. At the gate itself someone is there.
h = home(); h.open = h.clock - 60000; assert.strictEqual(h.call(unlock()).entry(REMOTE).count(), 0); assert.strictEqual(h.pass(1).entry().count(), 1);
h = home(); h.open = h.clock - 2000; assert.strictEqual(h.entry(REMOTE).count(), 1, "its sensor was a moment earlier");
// Not while people get the time to leave; off until a gate is chosen.
h = home(); h.arming = true; assert.strictEqual(h.entry().count(), 0); assert.strictEqual(home({ gates: [] }).entry().count(), 0);
// The minutes: its own, or those of the first plus button.
assert.deepStrictEqual([{}, { timer_steps: [20, 40] }, { timer_steps: [20], let_in: { minutes: 5 } }, { let_in: { minutes: 9999 } }].map(minutesOf), [15, 20, 5, 1440]);
// A door without access control, such as a garage door (D-146): only when it opens right after Home Assistant was told to open it.
{
  let clock = 1e12, got;
  const run = (let_in, ...steps) => {
    got = [];
    const access = createGateAccess({
      listAlarms: () => [{ id: "yard", let_in: { gates: ["binary_sensor.garage"], ...let_in } }], doorOf: () => null, openSince: () => null, isArming: () => false, now: () => clock,
      deviceOf: id => ({ "switch.garage": "d9" })[id] || null, nameOf: () => "Garage", isOpen: s => ["on", "open", "opening", "unlocked"].includes(s),
      openable: () => [{ id: "binary_sensor.garage", door: "binary_sensor.garage", watch: ["binary_sensor.garage"], openers: ["switch.garage"] }],
      letIn: (id, minutes, x) => got.push(x),
    });
    for (const s of steps) typeof s === "number" ? clock += s * 1000 : Array.isArray(s) ? access.onState(s[0], { entity_id: s[0], state: s[2], attributes: {} }, s[1]) : access.onCall(s, "by Alex in Home Assistant");
    return got.length;
  };
  const turn = { domain: "switch", service: "turn_on", service_data: { entity_id: "switch.garage" } }, opens = ["binary_sensor.garage", "off", "on"];
  assert.strictEqual(run({}, turn, 3, opens), 1); assert.deepStrictEqual([got[0].why, got[0].door, got[0].by], ["Garage was opened by Alex in Home Assistant", "binary_sensor.garage", "Garage opening"]);
  assert.strictEqual(run({ who: "listed", people: [] }, turn, 3, opens), 1); assert.strictEqual(run({ ha: false }, turn, 3, opens), 0);
  assert.strictEqual(run({}, opens), 0, "a wall button or remote"); assert.strictEqual(run({}, turn, 21, opens), 0, "long ago");
  assert.strictEqual(run({}, { ...turn, service: "turn_off" }, 1, opens), 0); assert.strictEqual(run({}, { ...turn, service_data: { entity_id: "switch.lamp" } }, 1, opens), 0);
  assert.strictEqual(run({}, { ...turn, service_data: { device_id: ["d9"] } }, 1, opens), 1);
  assert.strictEqual(run({}, turn, 3, ["binary_sensor.garage", "on", "off"]), 0, "closing"); assert.strictEqual(run({}, turn, 1, ["binary_sensor.garage", "unavailable", "on"]), 0, "back online");
}
// What a door is called: its name in the Zone Editor, its device when that is about this one door, or the sensor's own name.
const S = require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core", "shared"));
const { doorName } = require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core", "gate-access-run"));
const sensors = { a: ["Front Gate", "Front Gate Position Sensor"], b: ["Garage Doors", "Garage Door Left"], c: ["Garage Doors", "Garage Door Right"], d: ["Shed", "Shed Status"], e: ["Side Door", "Side Door Contact"] };
S.haRegistry = { devices: Object.values(sensors).map(([name]) => ({ id: name, name })), entities: Object.entries(sensors).map(([id, [device]]) => ({ entity_id: `binary_sensor.${id}`, device_id: device })) };
S.serverHaStates = Object.fromEntries(Object.entries(sensors).map(([id, [, name]]) => [`binary_sensor.${id}`, { state: "off", attributes: { friendly_name: name, device_class: "door" } }]));
S.loadPins = () => [{ sensor_entity: "binary_sensor.a", name: "Front Gate Position Sensor" }, { sensor_entity: "binary_sensor.e", name: "Kitchen door" }];
assert.deepStrictEqual(Object.keys(sensors).map(id => doorName(`binary_sensor.${id}`)), ["Front Gate", "Garage Door Left", "Garage Door Right", "Shed Status", "Kitchen door"]);
console.log("gate access ok");
