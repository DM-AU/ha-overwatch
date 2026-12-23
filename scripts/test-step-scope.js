#!/usr/bin/env node
/* What is ticked in an automation step's tree (features/automations/ow-auto-scope.js, D-078). */
"use strict";
const assert = require("assert");
const path = require("path");
const P = require(path.join(__dirname, "../ha-overwatch/overwatch/features/automations/ow-auto-scope.js"));

const home = {
  floors: [{ id: "up", name: "Up" }, { id: "down", name: "Down" }],
  groups: [{ id: "yard", name: "Yard", zone_ids: ["gate", "drive"] }],
  zones: [{ id: "gate", name: "Gate", floor_id: "up", lights: ["light.gate"] }, { id: "drive", name: "Drive", floor_id: "up", lights: ["light.a", "light.b"] },
    { id: "den", name: "Den", floor_id: "down", lights: ["light.den"] }],
};
const lights = z => z.lights || [], none = () => [];
const slug = n => String(n).toLowerCase().replace(/[^a-z0-9]+/g, "_");
const open = (step, d = lights) => P.view(step, home, d, slug);
const st = (v, type, id, d = lights) => P.state(v, home, d, type, id);
const stored = (v, step = { type: "light" }) => { P.store(step, v); return step; };

let v = open({ type: "light" });
P.set(v, home, lights, "floor", "up", true);
assert.deepStrictEqual(["floor up", "group yard", "zone gate", "device light.a", "floor down"].map(x => st(v, ...x.split(" "))), ["on", "on", "on", "on", "off"]);
assert.deepStrictEqual(stored(v), { type: "light", floor_ids: ["up"], group_ids: [], zone_ids: [], device_ids: [], entity_ids_zone: [] });
home.zones.push({ id: "shed", name: "Shed", floor_id: "up", lights: ["light.shed"] });
assert.deepStrictEqual([st(v, "floor", "up"), st(v, "zone", "shed"), P.devices(v, home, lights).includes("light.shed")], ["on", "on", true]);
home.zones.pop();
console.log("ok   a ticked floor stays ticked and takes in a zone added later");

P.set(v, home, lights, "device", "light.a", false);
assert.deepStrictEqual([st(v, "floor", "up"), st(v, "zone", "drive"), st(v, "device", "light.b"), st(v, "device", "light.a")], ["some", "some", "on", "off"]);
assert.deepStrictEqual([v.floor_ids, v.group_ids, v.zone_ids, v.device_ids], [[], [], ["gate"], ["light.b"]]);
P.set(v, home, lights, "zone", "drive", true);
assert.deepStrictEqual([v.device_ids, st(v, "device", "light.a")], [[], "on"]);
P.set(v, home, lights, "floor", "up", false);
assert.deepStrictEqual(P.devices(v, home, lights), []);
P.set(v, home, lights, "zone", "gate", true); P.set(v, home, lights, "device", "light.den", true);
assert.deepStrictEqual(P.devices(v, home, lights), ["light.gate", "light.den"]);
console.log("ok   taking one device out keeps the rest, and single devices can be mixed with whole zones");

// Saved before: the same boxes are ticked, and nothing is stored differently until something is changed.
const old = { type: "light", group_ids: ["yard"], zone_ids: ["gate", "drive"], entity_ids_zone: ["light.gate", "light.a", "light.b"] };
v = open(old);
assert.deepStrictEqual([st(v, "group", "yard"), st(v, "floor", "up"), v.device_ids], ["on", "some", []]);
assert.deepStrictEqual(old.entity_ids_zone.length, 3);
assert.deepStrictEqual(open({ type: "sensor", entity_ids: ["light.gate", "light.gone"] }).device_ids, ["light.gate", "light.gone"]);
const arm = { type: "arm", entity_ids: ["switch.overwatch_zone_group_yard", "switch.overwatch_zone_gate", "switch.overwatch_zone_den", "switch.other"] };
v = open(arm, none);
assert.deepStrictEqual([v.group_ids, v.zone_ids, v.other], [["yard"], ["den"], ["switch.other"]]);
P.set(v, home, none, "floor", "down", true);
const now = stored(v, arm);
assert.deepStrictEqual([now.floor_ids, now.group_ids, now.zone_ids, now.entity_ids], [["down"], ["yard"], [], ["switch.other"]]);
console.log("ok   steps saved before are read as they were");
