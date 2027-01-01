#!/usr/bin/env node
/* What the zone pop-up says would happen if a person is detected now (D-099). No HA needed. */
const assert = require("assert");
const { zoneOutlook } = require("../ha-overwatch/overwatch/features/zones/ow-zone-outlook.js");
const kinds = { person: true }, light = { actions: [{ type: "light", enabled: true }] };
const alarm = (name, armed, extra = {}) => ({ armed, alarm: { id: name, name, trigger_filters: kinds, responses: {}, ...extra } });

assert.strictEqual(zoneOutlook("z", true, []), "No alarm covers this zone.");
assert.strictEqual(zoneOutlook("z", true, [alarm("Yard", true), alarm("Shed", false)]), "Yard is triggered.");
assert.strictEqual(zoneOutlook("z", true, [alarm("Yard", true), alarm("Shed", true)]), "Yard and Shed are triggered.");
assert.strictEqual(zoneOutlook("z", true, [alarm("Yard", true, { entry_delay_s: 30 })]), "Yard is triggered after the entry delay.");
assert.strictEqual(zoneOutlook("z", true, [alarm("Yard", true, { entry_delay_s: 30, instant_zone_ids: ["z"] })]), "Yard is triggered.");
assert.strictEqual(zoneOutlook("z", true, [alarm("Yard", false)]), "No alarm is triggered, because Yard is Disarmed.");

// Report and Actions follow the case, and need someone to report to and something to do.
const full = { detection_reports: { armed: ["person"], disarmed: ["person"], off: [], phones: ["notify.a"] }, detection_actions: { disarmed: ["person"], off: ["person"] }, responses: { triggered_disarmed: light, zone_off: { actions: [] } } };
assert.strictEqual(zoneOutlook("z", true, [alarm("Yard", false, full)]), "No alarm is triggered, because Yard is Disarmed. Yard can send a report. Yard runs its actions for Disarmed.");
assert.strictEqual(zoneOutlook("z", false, [alarm("Yard", false, full)]), "No alarm is triggered, because this zone is off.");
assert.strictEqual(zoneOutlook("z", true, [alarm("Yard", true, { ...full, trigger_filters: { person: false } })]), "No alarm is triggered. Yard can send a report.");
assert.strictEqual(zoneOutlook("z", true, [alarm("Yard", false, { detection_reports: { disarmed: ["person"], phones: [] } })]), "No alarm is triggered, because Yard is Disarmed.");
// Last saved before the third set of choices: one list for both cases.
assert.strictEqual(zoneOutlook("z", false, [alarm("Yard", true, { ...full, responses: { triggered_disarmed: light } })]), "No alarm is triggered, because this zone is off. Yard runs its actions for Zone off.");
// An action ticked for some situations, and how long it must last (D-127).
const ticked = scopes => ({ ...full, responses: { shared: { actions: [{ type: "light", enabled: true, scopes }] }, zone_off: { actions: [] } } });
assert.ok(zoneOutlook("z", false, [alarm("Yard", false, ticked(["zone_off"]))]).endsWith("runs its actions for Zone off."));
assert.ok(!zoneOutlook("z", false, [alarm("Yard", false, ticked(["triggered_armed"]))]).includes("actions"));
assert.strictEqual(zoneOutlook("z", true, [alarm("Yard", true, { detection_time: { seconds: 10 } })]), "Yard is triggered. Only if it lasts 10 seconds.");
assert.strictEqual(zoneOutlook("z", true, [alarm("Yard", true, { detection_time: { seconds: 10 } }), alarm("Shed", true)]), "Yard and Shed are triggered. Some alarms wait until it has lasted up to 10 seconds.");
// Actions per kind while Armed (D-129).
const armedActs = (person, armed, scopes) => zoneOutlook("z", true, [alarm("Yard", true, { trigger_filters: { person }, detection_actions: { armed, disarmed: [], off: [] }, responses: ticked(scopes).responses })]);
assert.strictEqual(armedActs(false, ["person"], ["armed_not_triggered"]), "No alarm is triggered. Yard runs its actions for Armed, not triggered.");
assert.strictEqual(armedActs(false, ["person"], ["triggered_armed"]), "No alarm is triggered.");
assert.strictEqual(armedActs(true, ["person"], ["triggered_armed"]), "Yard is triggered.");
assert.strictEqual(armedActs(true, [], ["triggered_armed"]), "Yard is triggered. Yard runs no actions for a person.");
console.log("ok   what a detection would do, by the state of the zone and its alarms");
