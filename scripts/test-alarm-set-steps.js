#!/usr/bin/env node
/* An alarm's own actions made into the steps of an action set (D-082). */
"use strict";
const assert = require("assert");
const { steps, canMove } = require("../ha-overwatch/overwatch/features/alarms/ow-alarm-set-steps.js");

const home = { floors: [{ id: "f" }, { id: "g" }], groups: [], zones: [{ id: "gate", lights: ["light.gate"], sirens: ["siren.gate"] }] };
let n = 0;
const make = (actions, alarm = {}, scope = "triggered_armed") => steps({ name: "House", members: { floor_ids: [], group_ids: ["yard"], zone_ids: ["gate"] }, ...alarm }, scope, actions.map(a => ({ entities: [], targets: [], title: "", message: "", clear_mode: "none", clear_for: "00:00:00", ...a })), home, () => `s${n++}`);

let [light, siren] = make([{ type: "light", auto_zones: true, entities: ["light.gate", "light.porch"], clear_mode: "when_alarm_clears", clear_for: "00:05:00" }, { type: "siren", entities: ["siren.gate"] }]);
assert.deepStrictEqual([light.group_ids, light.zone_ids, light.device_ids, light.entity_ids_other, light.undo, light.undo_for], [["yard"], ["gate"], ["light.gate"], ["light.porch"], true, "00:05:00"]);
assert.deepStrictEqual([siren.group_ids, siren.device_ids, siren.undo], [[], ["siren.gate"], false]);
assert.deepStrictEqual(make([{ type: "light", auto_zones: true }], { role: "away" })[0].floor_ids, ["f", "g"], "the alarm of every zone");
console.log("ok   lights and sirens, also those that follow the alarm's zones");

const [told, told2] = make([{ type: "notify", targets: ["notify.phone"], message: "{{ alarm_name }} went off" }, { type: "notify", targets: ["notify.phone"] }]);
assert.deepStrictEqual([told.message, told.phone.targets, told.title], ["House went off", ["notify.phone"], "HA-Overwatch - Alarm - House"]);
assert.strictEqual(told2.message, "Alarm House triggered.");
assert.deepStrictEqual(make([{ type: "script", entities: ["script.a", "script.b"] }]).map(s => [s.type, s.entity_id]), [["entity", "script.a"], ["entity", "script.b"]]);
assert.deepStrictEqual([make([{ type: "automation", entities: ["automation.x"] }]), canMove({ type: "set" }), canMove({ type: "siren", repeat_s: 30 }), canMove({ type: "light", maintain_state: true })], [[], false, false, false]);
console.log("ok   messages and scripts; an automation stays in the alarm");
