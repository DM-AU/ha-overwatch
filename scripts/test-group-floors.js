#!/usr/bin/env node
/* A group on several floors (features/pickers/ow-group-floors.js, D-059): ticked on one floor it means only that floor, in the
 * alarm editor and in what is generated for Home Assistant. */
"use strict";
const assert = require("assert");
const path = require("path");
const app = path.join(__dirname, "../ha-overwatch/overwatch");
const G = require(path.join(app, "features/pickers/ow-group-floors.js"));
const M = require(path.join(app, "features/alarms/ow-alarm-members.js"));

const home = {
  floors: [{ id: "ground", name: "Ground" }, { id: "lower", name: "Lower" }],
  groups: [{ id: "house", name: "House", zone_ids: ["hall", "store", "den"] }, { id: "yard", name: "Yard", zone_ids: ["gate"] }],
  zones: [{ id: "hall", name: "Hall", lights: ["light.hall"], sirens: [] }, { id: "store", name: "Store", floor_id: "ground", lights: ["light.store"] },
    { id: "gate", name: "Gate", floor_id: "ground" }, { id: "den", name: "Den", floor_id: "lower", lights: ["light.den"] }],
};
const mem = (g = [], z = [], f = []) => ({ floor_ids: f, group_ids: g, zone_ids: z });
const up = "house@ground", down = "house@lower";

assert.deepStrictEqual([G.ref(home, "house", "ground"), G.ref(home, "house", "lower"), G.ref(home, "yard", "ground"), G.ref(home, "house")], [up, down, "yard", "house"]);
assert.deepStrictEqual([G.zones(home, "house"), G.zones(home, up), G.zones(home, down)], [["hall", "store", "den"], ["hall", "store"], ["den"]]);
assert.strictEqual(G.name(home, down), "House (Lower)");
const odd = { ...home, groups: [{ id: "a@b", zone_ids: ["hall"] }] };
assert.deepStrictEqual([G.zones(odd, "a@b"), G.isPart(odd, "a@b")], [["hall"], false], "a group whose own id has the mark");
console.log("ok   a group on two floors has a part on each");

const state = m => [up, down].map(id => M.state(m, home, "group", id));
assert.deepStrictEqual(state(mem([], ["store"])), ["some", "off"], "one zone ticked shows on its own floor only");
let m = mem();
M.set(m, home, "group", up, true);
assert.deepStrictEqual([m, state(m), [...M.covered(m, home)]], [mem([up]), ["on", "off"], ["hall", "store"]]);
assert.strictEqual(M.state(m, home, "floor", "lower"), "off");
assert.deepStrictEqual(state(mem(["house"])), ["on", "on"], "saved before: the whole group");
m = mem(["house"]); M.set(m, home, "group", down, false);
assert.deepStrictEqual(m, mem([up]), "taking one floor out keeps the other as a group");
m = mem(["house"]); M.set(m, home, "zone", "store", false);
assert.deepStrictEqual(m, mem([down], ["hall"]));
m = mem([], [], ["ground"]); M.set(m, home, "group", "yard", false);
assert.deepStrictEqual(m, mem([up]), "less one group, a floor keeps its part of the others");
const one = { ...home, zones: home.zones.filter(z => z.id !== "den") };
assert.strictEqual(M.state(mem([up]), one, "group", "house"), "on", "the group is on one floor again");
console.log("ok   the alarm editor ticks each floor by itself, and older alarms still mean the whole group");

const S = require(path.join(app, "server-modules/core/shared"));
const KEYS = ["motion"];
Object.assign(S, {
  DATA_DIR: require("os").tmpdir(), server: { on() {}, listen() {} }, haRegistry: { entities: [] }, serverHaStates: {}, loadConfig: () => ({}),
  nameSlug: n => String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, "_"), loadFloors: () => home.floors, loadAlarms: () => [],
  ALARM_TRIGGER_FILTER_KEYS: KEYS, normaliseAlarmTriggerFilters: () => ({ motion: true }),
});
require(path.join(app, "server-modules/core/zones-pins-floors"));
S.loadFloors = () => home.floors;
const selected = m => S.alarmSelectedZones({ members: m }, home.zones, home.groups, home.floors).map(z => z.id);
assert.deepStrictEqual([selected(mem([up])), selected(mem([down])), selected(mem(["house"]))], [["hall", "store"], ["den"], ["hall", "store", "den"]]);
console.log("ok   the server arms the same zones");
require(path.join(app, "server-modules/core/alarm-responses"));
require(path.join(app, "server-modules/core/automation-builder"));
const build = d => S.buildHAAutomation({ id: "x", name: "X", triggers: [], conditions: [], actions: [], ...d }, home.zones, home.groups);
const ids = (type, g) => build({ triggers: [{ id: "t", type, state: "armed", event: "triggered", group_ids: [g] }] }).triggers[0].entity_id;
assert.deepStrictEqual(ids("zone", down), ["binary_sensor.overwatch_zone_den_triggered"]);
assert.deepStrictEqual(ids("zone_arm", up), ["switch.overwatch_zone_hall", "switch.overwatch_zone_store"]);
assert.deepStrictEqual(ids("zone_arm", "house"), ["hall", "store", "den"].map(z => `switch.overwatch_zone_${z}`), "zones are the truth, not the group's own switch");
assert.deepStrictEqual(build({ conditions: [{ id: "c", type: "zone_arm", state: "armed", group_ids: [down] }] }).conditions.map(c => c.entity_id), ["switch.overwatch_zone_den"]);
const lights = g => JSON.stringify(build({ actions: [{ id: "a", type: "light", service: "turn_on", group_ids: [g] }] }).actions).match(/light\.(?!turn)\w+/g);
assert.deepStrictEqual([lights(down), lights(up), lights("house")], [["light.den"], ["light.hall", "light.store"], ["light.hall", "light.store", "light.den"]]);
console.log("ok   automations use only the zones on the floor that was ticked");
