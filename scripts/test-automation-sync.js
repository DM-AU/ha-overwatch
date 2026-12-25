#!/usr/bin/env node
/* What is ticked in an automation covers what is added to it later (D-078): what is generated from a ticked floor, group,
 * zone or device, and updating Home Assistant's copy when the home changes. A small stand-in keeps automations.yaml as HA does. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const core = path.join(__dirname, "../ha-overwatch/overwatch/server-modules");
const YAML = require(require.resolve("yaml", { paths: [path.join(__dirname, "../ha-overwatch")] }));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-sync-"));
fs.mkdirSync(path.join(dir, "config"));
const file = path.join(dir, "automations.yaml");
const read = () => YAML.parse(fs.readFileSync(file, "utf8")) || [];
const write = list => fs.writeFileSync(file, YAML.stringify(list));
const inHA = id => read().find(a => a.id === id);
let calls = [], refuse = false;
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", c => body += c).on("end", () => {
    const id = req.url.match(/config\/automation\/config\/(.+)$/)?.[1];
    calls.push(`${req.method} ${id || req.url}`);
    if (refuse) { res.statusCode = 500; return res.end("no"); }
    if (id && req.method === "POST") write([...read().filter(a => a.id !== id), { id, ...JSON.parse(body) }]);
    if (id && req.method === "DELETE") write(read().filter(a => a.id !== id));
    res.end("{}");
  });
});

const KEYS = ["person", "animal", "motion", "door", "window", "vehicle", "smoke", "gas"];
const start = () => ({
  floors: [{ id: "up", name: "Up" }, { id: "down", name: "Down" }],
  groups: [{ id: "yard", name: "Yard", zone_ids: ["gate", "drive"] }],
  zones: [
    { id: "gate", name: "Gate", floor_id: "up", sensors: ["binary_sensor.gate_motion"], lights: ["light.gate"], sirens: [], cameras: ["camera.gate"] },
    { id: "drive", name: "Drive", floor_id: "up", sensors: ["binary_sensor.drive_motion", "binary_sensor.drive_animal"], lights: ["light.drive"], sirens: [], cameras: [] },
    { id: "den", name: "Den", floor_id: "down", sensors: ["binary_sensor.den_motion"], lights: ["light.den", "light.den_lamp"], sirens: ["siren.den"], cameras: [] },
  ],
  pins: [{ id: "p", linked_zone_ids: ["den"], sensor_entity: "binary_sensor.den_contact" }],
});
let home = start();
const S = require(path.join(core, "core/shared"));
delete process.env.SUPERVISOR_TOKEN;
process.env.OW_HA_CONFIG_DIR = dir;
Object.assign(S, {
  DATA_DIR: dir, server: { on() {}, listen() {} }, haRegistry: { entities: [{ entity_id: "light.gate" }] }, haListenerConnected: true,
  serverHaStates: { "switch.overwatch_zone_group_yard": { state: "off" }, "switch.overwatch_zone_gate": { state: "off" }, "light.gate": { state: "off" }, "light.den": { state: "off" }, "light.den_lamp": { state: "off" }, "person.sam": { state: "home" }, "person.kim": { state: "Work" }, "device_tracker.car": { state: "home" } },
  loadConfig: () => ({}), getHAConfig: () => ({ ha_url: `http://127.0.0.1:${server.address().port}`, ha_token: "x" }),
  nameSlug: n => String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""),
  alarmSwitchEntityIds: a => [`switch.overwatch_alarm_${S.nameSlug(a.name)}`],
  ALARM_TRIGGER_FILTER_KEYS: KEYS, normaliseAlarmTriggerFilters: f => Object.fromEntries(KEYS.map(k => [k, f?.[k] !== false])),
  classifyAlarmTriggerType: id => KEYS.find(k => id.endsWith(`_${k}`)) || null,
  automationsFileReader: require(path.join(core, "ha-automations-file")).createAutomationsFileReader(),
});
require(path.join(core, "core/zones-pins-floors"));
Object.assign(S, { loadZones: () => home.zones, loadGroups: () => home.groups, loadFloors: () => home.floors, loadPins: () => home.pins, loadAlarms: () => [], });
require(path.join(core, "core/alarm-responses"));
require(path.join(core, "core/automation-builder"));
require(path.join(core, "core/automation-sync"));

const set = d => S.buildHAAutomationSet({ id: "auto_x", name: "X", triggers: [], conditions: [], actions: [], ...d });
const trigger = t => set({ triggers: [{ id: "t", type: "zone", event: "triggered", ...t }] })[0].triggers[0];
const target = a => [].concat(set({ actions: [{ id: "a", service: "turn_on", ...a }] })[0].actions[0]?.sequence[0].target.entity_id || []);
const zoneOn = (...z) => z.map(x => `binary_sensor.overwatch_zone_${x}_triggered`);
const zoneSw = (...z) => z.map(x => `switch.overwatch_zone_${x}`);
const NEVER = "{{ false }}";

function generated() {
  assert.deepStrictEqual(trigger({ floor_ids: ["up"] }).entity_id, zoneOn("gate", "drive"));
  assert.deepStrictEqual(trigger({ group_ids: ["yard"], zone_ids: ["gate", "drive"] }).entity_id, zoneOn("gate", "drive"), "one trigger for one detection");
  assert.deepStrictEqual(trigger({ zone_ids: ["gate"], device_ids: ["light.den"] }).entity_id, [...zoneOn("gate"), "light.den"]);
  assert.deepStrictEqual(trigger({}).entity_id, ["binary_sensor.overwatch_zone_master_triggered"], "nothing ticked still means any zone");
  assert.strictEqual(trigger({ zone_ids: ["gone"] }).value_template, NEVER, "a deleted zone does not become any zone");
  assert.strictEqual(trigger({ type: "zone_arm", state: "armed", zone_ids: ["gone"] }).value_template, NEVER);
  const quiet = { trigger_filters: { animal: false } };
  assert.deepStrictEqual(trigger({ group_ids: ["yard"], ...quiet }).entity_id, ["binary_sensor.gate_motion", "binary_sensor.drive_motion"]);
  assert.deepStrictEqual(trigger({ floor_ids: ["down"], ...quiet }).entity_id, ["binary_sensor.den_motion", "binary_sensor.den_contact"], "a door still counts with another type unticked");
  assert.deepStrictEqual(trigger({ type: "sensor", group_ids: ["yard"] }).entity_id, ["binary_sensor.gate_motion", "binary_sensor.drive_motion", "binary_sensor.drive_animal"]);
  assert.deepStrictEqual(trigger({ type: "door", floor_ids: ["down"] }).entity_id, ["binary_sensor.den_contact"]);

  // A sensor about the device itself (D-089): the zone does not light by it, a trigger on the zone leaves it out, one that names it keeps it.
  const link = "binary_sensor.speaker_connected", is = (id, state, device_class) => { S.serverHaStates[id] = { state, attributes: { device_class } }; };
  home.zones[0].sensors.push(link);
  is(link, "on", "connectivity"); is("binary_sensor.gate_motion", "off", "motion");
  const lights = () => S.zoneTriggerSourceIds(home.zones[0], home.pins);
  assert.deepStrictEqual(lights(), ["binary_sensor.gate_motion"]);
  assert.deepStrictEqual(trigger({ type: "sensor", zone_ids: ["gate"] }).entity_id, ["binary_sensor.gate_motion"]);
  assert.deepStrictEqual(trigger({ type: "sensor", device_ids: [link] }).entity_id, [link]);
  is(link, "on", "motion");
  assert.deepStrictEqual(lights(), ["binary_sensor.gate_motion", link], "the device class decides, not the name");
  home.zones[0].sensors.pop(); delete S.serverHaStates[link]; delete S.serverHaStates["binary_sensor.gate_motion"];
  assert.deepStrictEqual(set({ conditions: [{ id: "c", type: "zone_arm", state: "disarmed", floor_ids: ["up"] }] })[0].conditions.map(c => [c.entity_id, c.state]), zoneSw("gate", "drive").map(e => [e, "off"]));
  assert.strictEqual(set({ conditions: [{ id: "c", type: "zone_arm", state: "disarmed", zone_ids: ["gone"] }] })[0].conditions[0].value_template, NEVER);
  console.log("ok   triggers and conditions follow the zones of what is ticked");

  assert.deepStrictEqual(target({ type: "arm", floor_ids: ["up"] }), ["switch.overwatch_zone_floor_up", "switch.overwatch_zone_group_yard", ...zoneSw("gate", "drive")]);
  assert.deepStrictEqual(target({ type: "arm", zone_ids: ["gate", "drive"] }), zoneSw("gate", "drive"), "zones ticked one by one leave the group's switch alone");
  assert.deepStrictEqual(target({ type: "light", zone_ids: ["gate"], device_ids: ["light.den"] }), ["light.gate", "light.den"], "a light of another zone is kept");
  assert.deepStrictEqual(target({ type: "light", zone_ids: ["gate"], entity_ids_zone: ["light.gate"] }), ["light.gate"]);
  assert.deepStrictEqual(target({ type: "camera_view", floor_ids: ["up"] }), ["switch.overwatch_camera_gate"], "camera views are Overwatch's switches");
  console.log("ok   actions follow the zones of what is ticked");
}

// Away is anywhere but home (D-079).
function away() {
  const who = ["person.sam", "person.kim"], step = { entity_ids: who, state: "not_home" };
  const light = { id: "a", type: "light", service: "turn_on", zone_ids: ["den"], clear_mode: "source_clears", clear_for: "00:05:00" };
  const [main, off] = set({ triggers: [{ id: "t", type: "person", ...step, for_duration: "00:02:00" }], conditions: [{ id: "c", type: "person", ...step }], actions: [light] });
  assert.deepStrictEqual(main.triggers, who.map(w => ({ trigger: "template", value_template: `{{ states('${w}') not in ['home', 'unknown', 'unavailable'] }}`, for: "00:02:00" })));
  assert.deepStrictEqual(main.conditions, who.map(w => ({ condition: "not", conditions: [{ condition: "state", entity_id: w, state: ["home", "unknown", "unavailable"] }] })));
  assert(JSON.stringify(off.actions).includes("states('person.sam') in ['home', 'unknown', 'unavailable'] and states('person.kim') in"), "back home turns it off");
  const [home] = set({ triggers: [{ id: "t", type: "person", entity_ids: who, state: "home" }], conditions: [{ id: "c", type: "device", entity_ids: ["device_tracker.car"], state: "home" }] });
  assert.deepStrictEqual([home.triggers[0].to, home.conditions[0].state], ["home", "home"]);
  console.log("ok   away is anywhere but home, and never someone whose place is not known");
}

// One made before that is sent again by itself; one changed in Home Assistant, and the owner's own, are not.
async function awayUpdated() {
  const who = ["person.sam", "person.kim"], step = { entity_ids: who, state: "not_home" };
  const before = id => {
    const [a] = JSON.parse(JSON.stringify(set({ id, name: id, triggers: [{ id: "t", type: "person", ...step }], conditions: [{ id: "c", type: "person", ...step }], actions: [{ id: "a", type: "arm", service: "turn_on", zone_ids: ["den"] }] })));
    delete a.variables.ow_built;
    a.triggers = [{ trigger: "state", entity_id: who, to: "not_home" }];
    a.conditions = who.map(w => ({ condition: "state", entity_id: w, state: "not_home" }));
    return a;
  };
  const added = before("auto_added"); added.triggers[0].entity_id = [...who, "person.guest"];
  const own = { id: "18", alias: "Mine", triggers: [{ trigger: "state", entity_id: who, to: "not_home" }], conditions: [], actions: [] };
  write([own, before("auto_leave"), added]); home = start(); await S.syncAutomations(); // the home itself was noted before
  write([own, before("auto_leave"), added]); calls = [];
  assert.strictEqual(await S.syncAutomations(), true);
  assert.deepStrictEqual(calls, ["POST auto_leave", "POST /api/services/automation/reload"]);
  assert.strictEqual(inHA("auto_leave").triggers.length, 2); assert.strictEqual(inHA("auto_leave").conditions[0].condition, "not");
  assert.deepStrictEqual(inHA("auto_leave").actions, before("auto_leave").actions);
  assert.deepStrictEqual([inHA("18"), inHA("auto_added")], [own, added]);
  calls = []; await S.syncAutomations(); assert.deepStrictEqual(calls, [], "only once");
  console.log("ok   an automation made before that gets the new meaning once, by itself");
}

// A light goes off although nothing starts its automation again, such as when "Only run" stopped holding at sunset (D-081).
async function goesOff() {
  const trig = [{ id: "t", type: "zone", event: "triggered", zone_ids: ["den"] }];
  const light = { id: "a", type: "light", service: "turn_on", device_ids: ["light.den"], condition_mode: "night", clear_mode: "source_clears", clear_for: "00:02:00", maintain_state: false };
  const off = x => set({ id: "auto_off", name: "Off", triggers: trig, actions: [].concat(x) }).slice(1);
  const last = { action: "light.turn_off", target: { entity_id: "light.den" }, continue_on_error: true };
  for (const a of [light, { ...light, maintain_state: true }]) {
    const steps = off(a)[0].actions, again = steps.at(-2).repeat;
    assert.deepStrictEqual(steps.at(-1), last);
    assert.strictEqual(again.while[0].value_template, "{{ not (not is_state('binary_sensor.overwatch_zone_den_triggered', 'on')) }}");
    assert.deepStrictEqual([again.sequence[2].timeout, again.sequence[2].continue_on_timeout], ["00:02:00", true]);
    assert(!JSON.stringify(again).includes("turn_on"), "nothing is turned on again by then");
  }
  assert.deepStrictEqual(off({ ...light, clear_for: "00:00:00" })[0].actions.length, 2, "without a time it goes off at once");
  const timed = { ...light, id: "b", clear_mode: "after_delay" };
  assert.deepStrictEqual(off(timed), [], "a fixed time stays in the automation itself");
  assert.deepStrictEqual(off([light, timed])[1].actions, [{ delay: "00:02:00" }, last], "unless a new detection restarts that one");
  assert(!JSON.stringify(set({ id: "auto_off", triggers: trig, actions: [light, timed] })[0].actions).includes("turn_off"));

  // "Also turn off when Only run ends" (D-100): an extra start that counts only while it is waiting to turn off.
  const limited = x => off({ ...light, off_when_limit_ends: true, ...x })[0];
  const day = { condition_mode: "entity", condition_entity: "binary_sensor.day" };
  const ends = { night: [{ }, { trigger: "state", entity_id: "sun.sun", to: "above_horizon" }], on: [day, { trigger: "state", entity_id: "binary_sensor.day", to: "off" }],
    off: [{ ...day, condition_state: "off" }, { trigger: "state", entity_id: "binary_sensor.day", to: "on" }], time: [{ condition_mode: "time", time_after: "08:00", time_before: "18:00" }, { trigger: "time", at: "18:00" }] };
  for (const [name, [x, trigger]] of Object.entries(ends)) {
    const a = limited(x), plain = off({ ...light, ...x })[0];
    assert.deepStrictEqual(a.triggers, [...plain.triggers, { ...trigger, id: "limit_ended" }], name);
    assert.deepStrictEqual(a.actions.slice(1), plain.actions);
    assert.deepStrictEqual(a.actions[0].then, [last, { stop: "Only run ended" }]);
    assert(JSON.stringify(a.conditions).includes("this.attributes.current"));
    assert.deepStrictEqual(plain.conditions, []);
  }
  assert.strictEqual(limited({ condition_mode: "always" }).triggers.length, 1, "without a limit the tick does nothing");
  assert.strictEqual(limited({ clear_mode: "after_delay" }).triggers.length, 2, "a fixed time ends early too");

  const made = JSON.parse(JSON.stringify(set({ id: "auto_night", name: "Night", triggers: trig, actions: [light] })));
  made.forEach(a => delete a.variables.ow_built);
  made[1].actions = [{ wait_template: "x", continue_on_timeout: false }, { delay: "00:02:00" }, { condition: "template", value_template: "x" }, last];
  home = start(); write(made); await S.syncAutomations(); write(made); calls = [];
  assert.strictEqual(await S.syncAutomations(), true);
  assert.deepStrictEqual(calls, ["POST auto_night", "POST auto_night_turn_off_a", "POST /api/services/automation/reload"]);
  calls = []; await S.syncAutomations(); assert.deepStrictEqual(calls, [], "only once");
  console.log("ok   a light goes off when its condition stopped holding meanwhile, also in automations made before");
}

async function synced() {
  const light = { id: "a", type: "light", service: "turn_on", clear_mode: "source_clears", clear_for: "00:05:00" };
  const own = { id: "17", alias: "Mine", triggers: [{ trigger: "state", entity_id: zoneOn("gate") }], actions: [] };
  const made = [
    set({ id: "auto_yard", name: "Yard", triggers: [{ id: "t", type: "zone", event: "triggered", group_ids: ["yard"] }], actions: [{ ...light, group_ids: ["yard"] }] }),
    set({ id: "auto_den", name: "Den", triggers: [{ id: "t", type: "zone", event: "triggered", zone_ids: ["den"] }], actions: [{ ...light, zone_ids: ["den"] }] }),
    set({ id: "auto_arm", name: "Arm", actions: [{ id: "a", type: "arm", service: "turn_on", entity_ids: ["switch.overwatch_zone_group_yard", "switch.overwatch_zone_gate"] }] }),
    set({ id: "auto_hand", name: "Hand", triggers: [{ id: "t", type: "zone", event: "triggered", group_ids: ["yard"] }], actions: [{ ...light, clear_mode: "none", group_ids: ["yard"] }] }),
  ].flat();
  const plain = JSON.parse(JSON.stringify(made));
  plain.find(a => a.id === "auto_hand").conditions = [{ condition: "state", entity_id: "input_boolean.guests", state: "off" }];
  write([own, ...plain]);

  assert.strictEqual(await S.syncAutomations(), true); assert.deepStrictEqual(calls, []);
  assert.strictEqual(await S.syncAutomations(), true); assert.deepStrictEqual(calls, [], "nothing is sent when nothing changed");

  const before = Object.fromEntries(read().map(a => [a.id, a]));
  home = start(); home.zones.push({ id: "shed", name: "Shed", floor_id: "up", sensors: ["binary_sensor.shed_motion"], lights: ["light.shed"], sirens: [], cameras: [] }); home.groups[0].zone_ids.push("shed");
  assert.strictEqual(await S.syncAutomations(), true);
  assert.deepStrictEqual(calls, ["POST auto_yard", "POST auto_yard_turn_off_a", "POST /api/services/automation/reload"]);
  assert.deepStrictEqual(inHA("auto_yard").triggers[0].entity_id, zoneOn("gate", "drive", "shed"));
  assert(JSON.stringify(inHA("auto_yard").actions).includes("light.shed")); assert(JSON.stringify(inHA("auto_yard_turn_off_a").actions).includes("light.shed"));
  for (const id of ["17", "auto_den", "auto_arm", "auto_hand"]) assert.deepStrictEqual(inHA(id), before[id], id);
  console.log("ok   a zone added to a ticked group joins the automation, and one changed in Home Assistant is left alone");

  // A new device in a ticked zone; the zone then goes away, and with it the part that turns the light off.
  calls = []; home.zones[2].lights.push("light.den_new");
  await S.syncAutomations();
  assert(JSON.stringify(inHA("auto_den").actions).includes("light.den_new"));
  home.zones.splice(2, 1);
  await S.syncAutomations();
  assert.strictEqual(inHA("auto_den").triggers[0].value_template, NEVER); assert.strictEqual(inHA("auto_den_turn_off_a"), undefined);
  console.log("ok   devices follow too, and a deleted zone leaves nothing behind");

  calls = []; home.zones.find(z => z.id === "gate").name = "Front gate"; home.groups[0].name = "Garden";
  await S.syncAutomations();
  assert.deepStrictEqual(inHA("auto_arm").actions[0].sequence[0].target.entity_id, ["switch.overwatch_zone_group_garden", "switch.overwatch_zone_front_gate"]);
  assert(inHA("auto_yard").triggers[0].entity_id.includes("binary_sensor.overwatch_zone_front_gate_triggered"));
  console.log("ok   a renamed zone or group is followed, also where an older automation names its switch");

  // Missing information and refusals: wait, then catch up.
  const add = () => { home.zones.push({ id: "pool", name: "Pool", floor_id: "up", sensors: [], lights: ["light.pool"], sirens: [], cameras: [] }); home.groups[0].zone_ids.push("pool"); };
  calls = []; const all = home.zones; home.zones = [];
  assert.strictEqual(await S.syncAutomations(), false);
  home.zones = all; add(); S.haListenerConnected = false;
  assert.strictEqual(await S.syncAutomations(), false); assert.deepStrictEqual(calls, []);
  S.haListenerConnected = true; refuse = true;
  assert.strictEqual(await S.syncAutomations(), false);
  refuse = false;
  assert.strictEqual(await S.syncAutomations(), true); assert(JSON.stringify(inHA("auto_yard").actions).includes("light.pool"));
  console.log("ok   nothing is changed on missing information, and a refused update is tried again");

  // From before Overwatch stamped what it sends: told apart by its steps.
  const old = read().map(a => { if (a.variables) delete a.variables.ow_built; return a; });
  old.find(a => a.id === "auto_yard").triggers[0].entity_id.unshift("binary_sensor.overwatch_zone_group_garden_triggered");
  write(old); calls = []; home.zones.pop(); home.groups[0].zone_ids.pop();
  await S.syncAutomations();
  assert.deepStrictEqual(calls.filter(c => c.startsWith("POST auto")), ["POST auto_yard", "POST auto_yard_turn_off_a"]);
  assert.deepStrictEqual(inHA("auto_yard").triggers[0].entity_id, zoneOn("front_gate", "drive", "shed"));
  console.log("ok   automations saved by an older version are kept up to date as well");
}

server.listen(0, "127.0.0.1", async () => {
  try { generated(); away(); await synced(); await awayUpdated(); await goesOff(); }
  catch (e) { console.error("FAIL", e.message, e.stack); process.exitCode = 1; }
  server.close();
});
