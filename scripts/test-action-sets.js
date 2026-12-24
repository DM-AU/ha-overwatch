#!/usr/bin/env node
/* Action sets (D-082): what alarms and automations that use one are made into, which devices wait for another use, and
 * saving, deleting and losing a set. A small stand-in keeps automations.yaml as HA does. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const core = path.join(__dirname, "../ha-overwatch/overwatch/server-modules");
const YAML = require(require.resolve("yaml", { paths: [path.join(__dirname, "../ha-overwatch")] }));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-sets-"));
fs.mkdirSync(path.join(dir, "config"));
const file = path.join(dir, "automations.yaml");
const read = () => YAML.parse(fs.readFileSync(file, "utf8")) || [];
const write = list => fs.writeFileSync(file, YAML.stringify(list));
const inHA = id => read().find(a => a.id === id);
const copy = v => JSON.parse(JSON.stringify(v));
let calls = [], refuse = false;
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", c => body += c).on("end", () => {
    const id = req.url.match(/config\/automation\/config\/(.+)$/)?.[1];
    if (req.method === "GET") { const a = inHA(id); res.statusCode = a ? 200 : 404; return res.end(JSON.stringify(a || {})); }
    calls.push(`${req.method} ${id || req.url}`);
    if (refuse) { res.statusCode = 500; return res.end("no"); }
    if (id && req.method === "POST") write([...read().filter(a => a.id !== id), { id, ...JSON.parse(body) }]);
    if (id && req.method === "DELETE") write(read().filter(a => a.id !== id));
    res.end("{}");
  });
});

const KEYS = ["person", "animal", "motion", "door", "window", "vehicle", "smoke", "gas"];
const home = {
  floors: [{ id: "up", name: "Up" }], groups: [{ id: "yard", name: "Yard", zone_ids: ["gate", "drive"] }], pins: [],
  zones: [
    { id: "gate", name: "Gate", floor_id: "up", sensors: ["binary_sensor.gate_motion"], lights: ["light.gate"], sirens: ["siren.gate"], cameras: ["camera.gate"] },
    { id: "drive", name: "Drive", floor_id: "up", sensors: [], lights: ["light.drive"], sirens: [], cameras: [] },
  ],
};
let alarms = [];
const S = require(path.join(core, "core/shared"));
delete process.env.SUPERVISOR_TOKEN;
process.env.OW_HA_CONFIG_DIR = dir;
Object.assign(S, {
  DATA_DIR: dir, server: { on() {}, listen() {} }, haRegistry: { entities: ["light.gate", "light.drive", "light.hall", "switch.overwatch_camera_gate"].map(entity_id => ({ entity_id })) }, haListenerConnected: true, serverHaStates: {},
  loadConfig: () => ({}), getHAConfig: () => ({ ha_url: `http://127.0.0.1:${server.address().port}`, ha_token: "x" }),
  nameSlug: n => String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""),
  alarmSwitchEntityIds: a => [`switch.overwatch_alarm_${S.nameSlug(a.name)}`],
  ALARM_TRIGGER_FILTER_KEYS: KEYS, normaliseAlarmTriggerFilters: f => Object.fromEntries(KEYS.map(k => [k, f?.[k] !== false])),
  classifyAlarmTriggerType: id => KEYS.find(k => id.endsWith(`_${k}`)) || null,
  automationsFileReader: require(path.join(core, "ha-automations-file")).createAutomationsFileReader(),
});
require(path.join(core, "core/zones-pins-floors"));
Object.assign(S, { loadZones: () => home.zones, loadGroups: () => home.groups, loadFloors: () => home.floors, loadPins: () => home.pins, loadAlarms: () => alarms, saveAlarms: a => { alarms = copy(a); } });
require(path.join(core, "core/alarm-responses"));
require(path.join(core, "core/automation-builder"));
const { usesOfSets, saveSet, deleteSet } = require(path.join(core, "core/action-set-sync"));

const LIGHTS = { id: "light1", type: "light", service: "turn_on", group_ids: ["yard"], undo: true, undo_for: "00:05:00" };
const TELL = { id: "tell1", type: "notify", message: "Someone is there", target: "notify.phone" };
const STAY = { id: "stay1", type: "light", service: "turn_on", device_ids: ["light.hall"], undo: false };
const SCREEN = { id: "scr1", type: "camera_view", service: "turn_on", entity_ids: ["switch.overwatch_camera_gate"], undo: true, undo_for: "00:00:00" };
const outside = (actions = [LIGHTS, TELL, STAY]) => ({ id: "outside", name: "Outside", actions });
const use = (extra = {}) => ({ id: "u", type: "set", set_id: "outside", trigger_for: "00:00:00", condition_mode: "always", clear_mode: "source_clears", clear_for: "00:00:00", ...extra });
const draft = (id, extra = {}, more = {}) => ({ id, name: id, triggers: [{ id: "t", type: "zone", event: "triggered", zone_ids: ["gate"] }], conditions: [], actions: [use(extra)], ...more });
const alarm = (extra = {}, scope = "triggered_armed") => ({ id: "house", name: "House", responses: { [scope]: { actions: [use({ clear_mode: "when_alarm_clears_or_disarmed", ...extra })] } } });
const steps = list => list.map(({ variables, ...rest }) => rest);
const ACTIVE = "is_state('binary_sensor.overwatch_zone_gate_triggered', 'on')";

function automations() {
  S.saveActionSets([outside()]);
  const list = S.buildHAAutomationSet(draft("auto_a"));
  assert.deepStrictEqual(list.map(a => a.id), ["auto_a", "auto_a_turn_off_u_light1"], "only what is to be turned off has an automation for that");
  const [main, off] = list;
  assert.strictEqual(main.mode, "restart");
  assert.deepStrictEqual(main.variables.ow_draft.actions, [use({ maintain_interval: undefined })].map(copy), "the link is kept, not the actions");
  const text = JSON.stringify(main.actions);
  for (const s of ["light.gate", "light.drive", "light.hall", "Someone is there", '"action_id":"u_light1"']) assert(text.includes(s), s);
  assert(!text.includes('"action_id":"u_stay1"'));
  assert.deepStrictEqual(off.triggers, [{ trigger: "event", event_type: "ha_overwatch_action_started", event_data: { ow_id: "auto_a", action_id: "u_light1" } }]);
  assert.strictEqual(off.mode, "parallel");
  const [clear, back, stays, others, last] = off.actions;
  assert(clear.wait_template.includes(`not ${ACTIVE}`) || clear.wait_template.includes("overwatch_zone_gate_triggered"), clear.wait_template);
  assert.strictEqual(back.timeout, "00:05:00"); assert(stays.repeat);
  assert(others.wait_template.includes("_turn_off_.+_(light1)$") && others.wait_template.includes("'lt', 'auto_a_turn_off_u_light1'"));
  assert(last.if[0].value_template.includes("'ne', 'auto_a_turn_off_u_light1'"));
  assert.deepStrictEqual(last.then.map(c => [c.action, c.target.entity_id]), [["light.turn_off", "{{ trigger.event.data.lit | select('in', ['light.gate', 'light.drive']) | list }}"]]);
  assert(text.includes("(['light.gate', 'light.drive'] | reject('is_state', 'on') | list) + (['light.gate', 'light.drive'] if states.automation"), "not what was on, unless another use has yet to turn it off");
  console.log("ok   an automation gets the set's actions, and one more for each thing to turn off");

  const [, after] = S.buildHAAutomationSet(draft("auto_a", { clear_mode: "after_delay", clear_for: "00:01:30" }));
  assert.strictEqual(after.actions[0].repeat.sequence[0].timeout, "00:06:30", "the time to the end, and then the set's own");
  assert.deepStrictEqual(S.buildHAAutomationSet(draft("auto_a", { clear_mode: "none" })).length, 1);
  assert.deepStrictEqual(S.buildHAAutomationSet(draft("auto_a", {}, { triggers: [{ id: "t", type: "alarm", event: "enabled", alarm_ids: [] }] })).filter(a => /turn_off/.test(a.id) && !a.actions.length), []);
  const night = S.buildHAAutomationSet(draft("auto_a", { condition_mode: "night", trigger_for: "00:00:10" }))[0];
  for (const branch of night.actions) { assert(JSON.stringify(branch).includes("sun")); assert(JSON.stringify(branch).includes("00:00:10")); }
  console.log("ok   when it starts, Only run and the end come from the automation");
}

function shared() {
  S.saveActionSets([outside(), { id: "porch", name: "Porch", actions: [{ id: "p1", type: "light", service: "turn_on", device_ids: ["light.gate"], undo: true, undo_for: "00:00:00" }, SCREEN] }]);
  const off = S.buildHAAutomationSet(draft("auto_a")).find(a => a.id.endsWith("light1"));
  const parts = off.actions.at(-1).parallel.map(p => [p.sequence[0].wait_template.match(/_turn_off_\.\+_\((.*?)\)/)[1], p.sequence[1].then[0].target.entity_id.match(/light\.\w+/g).join()]);
  assert.deepStrictEqual(parts, [["light1|p1", "light.gate"], ["light1", "light.drive"]], "a light waits only for the sets that use it");
  const screen = S.buildHAAutomationSet({ ...draft("auto_b"), actions: [use({ set_id: "porch" })] }).find(a => a.id.endsWith("scr1"));
  assert.deepStrictEqual(screen.actions.at(-1).then.map(c => c.target.entity_id), ["{{ trigger.event.data.lit | select('in', ['switch.overwatch_camera_gate']) | list }}"]);
  assert(!JSON.stringify(S.buildHAAutomationSet({ ...draft("auto_c"), actions: [{ ...LIGHTS, clear_mode: "source_clears", clear_for: "00:01:00" }] })).includes("states.automation"), "an ordinary action is made as before");
  console.log("ok   what two sets both turn on waits for the last of them");
}

async function inAlarms() {
  S.saveActionSets([outside([LIGHTS, TELL, STAY, { id: "sir1", type: "siren", service: "turn_on", zone_ids: ["gate"], undo: true, undo_for: "00:00:00" }])]);
  const own = { id: "mine", type: "light", enabled: true, entities: ["light.porch"], clear_mode: "when_alarm_clears", clear_for: "00:01:00" };
  alarms = [alarm({ trigger_for: "00:00:05" })]; alarms[0].responses.triggered_armed.actions.push(own); write([]);
  assert.deepStrictEqual((await S.syncAlarmResponseAutomations()).errors, []);
  const main = read().find(a => a.variables.ow_trigger_scope === "triggered_armed" && !a.variables.ow_cleanup), offs = read().filter(a => a.id.startsWith(`${main.id}_turn_off_`));
  assert.deepStrictEqual(offs.map(a => a.id.slice(main.id.length)), ["_turn_off_mine", "_turn_off_u_light1", "_turn_off_u_sir1"]);
  assert(main.triggers.filter(t => t.id.includes("_u_")).every(t => t.for)); assert(JSON.stringify(main).includes("Someone is there"));
  assert(offs[1].actions[0].wait_template.includes("binary_sensor.overwatch_alarm_house_triggered_armed', 'off'"), offs[1].actions[0].wait_template);
  const porch = read().find(a => a.id.endsWith("_turn_off_mine"));
  assert(JSON.stringify(porch).includes("light.porch") && !JSON.stringify(porch).includes("light.gate"), "the alarm's own light has its own");
  alarms = [alarm({ clear_mode: "when_alarm_disarmed" })]; await S.syncAlarmResponseAutomations();
  assert(read().find(a => a.id.endsWith("light1")).actions[0].wait_template.includes("switch.overwatch_alarm_house', 'off'"));
  assert(!read().some(a => JSON.stringify(a).includes("light.porch")));
  console.log("ok   an alarm gets the set's actions, and they end when the alarm clears or is disarmed");
}

// One automation as Overwatch made it, one changed in Home Assistant, one with a set of its own, and an alarm.
async function setUp() {
  S.saveActionSets([outside(), { id: "other", name: "Other", actions: [STAY] }]);
  const made = [...S.buildHAAutomationSet(draft("auto_a")), ...S.buildHAAutomationSet(draft("auto_hand")), ...S.buildHAAutomationSet(draft("auto_o", { set_id: "other" }))].map(copy);
  made.find(a => a.id === "auto_hand").conditions = [{ condition: "state", entity_id: "input_boolean.guests", state: "off" }];
  write([{ id: "17", alias: "Mine", triggers: [], actions: [] }, ...made]);
  alarms = [alarm()]; await S.syncAlarmResponseAutomations(); calls = [];
}

async function saving() {
  await setUp();
  assert.deepStrictEqual(usesOfSets(), { complete: true, uses: { outside: [{ kind: "alarm", id: "house", name: "House" }, { kind: "automation", id: "auto_a", name: "auto_a" }, { kind: "automation", id: "auto_hand", name: "auto_hand" }], other: [{ kind: "automation", id: "auto_o", name: "auto_o" }] } });
  const hand = inHA("auto_hand"), other = inHA("auto_o");
  const r = await saveSet(outside([{ ...LIGHTS, undo: false }, { ...TELL, message: "New words" }]));
  assert.deepStrictEqual([r.updated, r.left, r.errors], [["auto_a"], ["auto_hand"], []]);
  assert(JSON.stringify(inHA("auto_a")).includes("New words") && !JSON.stringify(inHA("auto_a").actions).includes("light.hall"));
  assert.strictEqual(inHA("auto_a_turn_off_u_light1"), undefined, "nothing is turned off any more");
  assert(read().some(a => a.variables?.ow_alarm_id === "house" && JSON.stringify(a).includes("New words")));
  assert.deepStrictEqual([inHA("auto_hand"), inHA("auto_o"), inHA("17").alias], [hand, other, "Mine"]);
  calls = []; await saveSet(outside([{ ...LIGHTS, undo: false }, { ...TELL, message: "New words" }]));
  assert.deepStrictEqual(calls, [], "nothing is sent when nothing changed");
  await assert.rejects(saveSet({ id: "new", name: "outside", actions: [] }), /already an action set/);
  await assert.rejects(saveSet({ id: "new", name: " ", actions: [] }), /name/);
  await assert.rejects(saveSet({ id: "new", name: "N", actions: [use()] }), /cannot be used/, "no set in a set");
  console.log("ok   saving a set updates every place that uses it, except one changed in Home Assistant");
}

async function deleting() {
  await setUp();
  const before = steps(read());
  let r = await deleteSet("outside", "copy");
  assert.deepStrictEqual([r.deleted, r.errors], [true, []]);
  assert.deepStrictEqual(steps(read()).sort((a, b) => a.id < b.id ? -1 : 1), before.sort((a, b) => a.id < b.id ? -1 : 1), "with a copy, Home Assistant does the same as before");
  for (const u of [inHA("auto_a").variables.ow_draft.actions[0], inHA("auto_hand").variables.ow_draft.actions[0], alarms[0].responses.triggered_armed.actions[0]]) assert.deepStrictEqual([u.set_id, u.own.name, u.own.actions.length], ["", "Outside", 3]);
  assert.deepStrictEqual([S.loadActionSets().map(s => s.id), usesOfSets().uses.outside], [["other"], undefined]);

  await setUp();
  r = await deleteSet("outside", "remove");
  assert.deepStrictEqual([r.deleted, r.updated, r.left], [true, ["auto_a"], ["auto_hand"]]);
  assert.deepStrictEqual([inHA("auto_a").actions, inHA("auto_a").variables.ow_draft.actions, alarms[0].responses.triggered_armed.actions], [[], [], []]);
  assert(!read().some(a => a.variables?.ow_alarm_id === "house"), "an alarm with nothing left to do has no automation");
  assert.strictEqual(inHA("auto_a_turn_off_u_light1"), undefined);
  assert(inHA("auto_o").actions.length, "other sets are left alone");
  console.log("ok   deleting a set leaves each place a copy, or takes the actions out everywhere");

  await setUp(); refuse = true;
  r = await deleteSet("outside", "remove"); refuse = false;
  assert.strictEqual(r.deleted, false); assert(r.errors.length); assert(S.loadActionSets().some(s => s.id === "outside"));
  await assert.rejects(deleteSet("gone", "copy"), /no longer exists/);
  console.log("ok   a set stays when Home Assistant refuses");
}

async function lost() {
  await setUp();
  const before = read();
  S.saveActionSets([{ id: "other", name: "Other", actions: [STAY] }]); calls = [];
  await S.syncAlarmResponseAutomations(); await saveSet({ id: "third", name: "Third", actions: [LIGHTS] });
  assert.deepStrictEqual(calls.filter(c => /POST auto|DELETE/.test(c)), []); assert.deepStrictEqual(read(), before);
  console.log("ok   nothing is taken away when a set is missing from the file");
}

server.listen(0, "127.0.0.1", async () => {
  try { automations(); shared(); await inAlarms(); await saving(); await deleting(); await lost(); }
  catch (e) { console.error("FAIL", e.message, e.stack); process.exitCode = 1; }
  server.close();
});
