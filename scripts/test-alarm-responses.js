#!/usr/bin/env node
/* Saving alarms sends Home Assistant only what changed (issue #99). Runs the real sync against a small stand-in for
 * HA's automation config API that keeps automations.yaml the way HA does. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const core = path.join(__dirname, "../ha-overwatch/overwatch/server-modules");
const YAML = require(require.resolve("yaml", { paths: [path.join(__dirname, "../ha-overwatch")] }));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-resp-"));
const file = path.join(dir, "automations.yaml");
const read = () => YAML.parse(fs.readFileSync(file, "utf8")) || [];
const write = list => fs.writeFileSync(file, YAML.stringify(list));
const own = { id: "1700000000000", alias: "Porch light", triggers: [], actions: [] };
write([own, { id: "ow_alarm_gone_shared_response", alias: "Left behind" }]);

let calls = [];
let refuse = false;
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", c => body += c).on("end", () => {
    calls.push(`${req.method} ${req.url}`);
    const id = req.url.match(/config\/automation\/config\/(.+)$/)?.[1];
    if (refuse) res.statusCode = 500;
    else if (id && req.method === "POST") write([...read().filter(a => a.id !== id), { id, ...JSON.parse(body) }]);
    else if (id && req.method === "DELETE") write(read().filter(a => a.id !== id));
    res.end("{}");
  });
});

const alarm = (id, name, message) => ({
  id, name, members: { floor_ids: [], group_ids: [], zone_ids: [] },
  responses: message ? { triggered_armed: { actions: [{ id: "a1", type: "notify", enabled: true, targets: ["notify.notify"], message }] } } : {},
});

server.listen(0, "127.0.0.1", async () => {
  delete process.env.SUPERVISOR_TOKEN;
  process.env.OW_HA_CONFIG_DIR = dir;
  const S = require(path.join(core, "core/shared"));
  S.DATA_DIR = dir;
  S.loadConfig = () => ({});
  S.getHAConfig = () => ({ ha_url: `http://127.0.0.1:${server.address().port}`, ha_token: "x" });
  S.nameSlug = n => String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  S.alarmSwitchEntityIds = a => [`switch.overwatch_alarm_${S.nameSlug(a.name)}`];
  S.automationsFileReader = require(path.join(core, "ha-automations-file")).createAutomationsFileReader();
  require(path.join(core, "core/alarm-responses"));
  const sync = async alarms => { calls = []; const r = await S.syncAlarmResponseAutomations(alarms); return r; };
  const reload = "POST /api/services/automation/reload";
  try {
    // One-time update after starting (D-050): only what HA has, nothing added or deleted.
    S.haRegistry = { entities: [{ entity_id: "siren.x" }] };
    S.serverHaStates = {};
    const sirenAlarm = (id, name) => ({ ...alarm(id, name), responses: { triggered_armed: { actions: [{ id: "s", type: "siren", enabled: true, entities: ["siren.x"], clear_mode: "when_alarm_clears" }] } } });
    const two = [sirenAlarm("a", "One"), sirenAlarm("b", "Two")];
    S.loadAlarms = () => two;
    const before = read();
    const cleanup = "ow_alarm_one_triggered_armed_cleanup_response";
    write([...before, { id: cleanup, alias: "Made by an older version" }]);
    await S.updateAlarmResponseAutomations();
    assert.deepStrictEqual(read().map(a => a.id), [...before.map(a => a.id), cleanup]);
    const off = read().find(a => a.id === cleanup).actions[0].choose[0].sequence;
    assert.strictEqual(off[0].if[0].conditions[0].entity_id, "binary_sensor.overwatch_alarm_two_triggered_armed");
    calls = []; await S.updateAlarmResponseAutomations(); assert.deepStrictEqual(calls, []);
    write(before);
    console.log("ok   an update rewrites existing automations once; a siren another alarm uses stays on while that one is Triggered");

    // Only when a toggle or sensor is on or off (D-056); one saved before the choice existed means on.
    const only = async state => {
      const a = alarm("c", "Cond", "Hi");
      Object.assign(a.responses.triggered_armed.actions[0], { condition_mode: "entity", condition_entity: "input_boolean.holiday", condition_state: state });
      await sync([a]);
      return JSON.stringify(read().find(x => x.id === "ow_alarm_cond_triggered_armed_response")).match(/"entity_id":"input_boolean.holiday","state":"(\w+)"/)?.[1];
    };
    assert.deepStrictEqual([await only(undefined), await only("off"), await only("on")], ["on", "off", "on"]);
    // No stop depends on it, because the toggle can change meanwhile. A light has an automation of its own that starts only
    // when the alarm turned it on (D-083).
    const stop = async type => {
      const a = sirenAlarm("d", "Stops");
      Object.assign(a.responses.triggered_armed.actions[0], { type, entities: [`${type}.x`], condition_mode: "entity", condition_entity: "input_boolean.holiday" });
      S.haRegistry.entities.push({ entity_id: "light.x" });
      await sync([a]);
      return ["", "_cleanup"].map(kind => JSON.stringify(read().find(x => x.id === `ow_alarm_stops_triggered_armed${kind}_response`) || "").includes("input_boolean.holiday"));
    };
    assert.deepStrictEqual([await stop("siren"), await stop("light")], [[true, false], [true, false]]);
    const parts = () => read().filter(a => a.id.startsWith("ow_alarm_stops")).map(a => a.id.replace("ow_alarm_stops_triggered_armed_", ""));
    assert.deepStrictEqual(parts(), ["response", "response_turn_off_s"]);
    const made = read(), [main, lightOff] = made.filter(a => a.id.startsWith("ow_alarm_stops")), armed = "binary_sensor.overwatch_alarm_stops_triggered_armed";
    assert.deepStrictEqual(main.actions[0].choose[0].sequence[1].event_data.action_id, lightOff.triggers[0].event_data.action_id);
    assert.strictEqual(main.id, lightOff.triggers[0].event_data.ow_id);
    assert.strictEqual(lightOff.actions[0].wait_template, `{{ is_state('${armed}', 'off') }}`);
    assert.deepStrictEqual(lightOff.actions.at(-1), { action: "light.turn_off", target: { entity_id: "light.x" }, continue_on_error: true });
    // From the version before: its clean-up gives way to the new one, once; an alarm HA has nothing for gets nothing.
    const light = (id, name, cond) => { const a = sirenAlarm(id, name); Object.assign(a.responses.triggered_armed.actions[0], { type: "light", entities: ["light.x"] }, cond); return a; };
    const atNight = { condition_mode: "night" };
    S.loadAlarms = () => [light("d", "Stops", atNight), light("e", "Other", atNight)];
    write([...before, { id: "ow_alarm_stops_triggered_armed_response" }, { id: "ow_alarm_stops_triggered_armed_cleanup_response" }]);
    fs.writeFileSync(path.join(dir, "config", "alarm_response_version.json"), '{"version":2}');
    delete require.cache[require.resolve(path.join(core, "core/alarm-responses"))]; require(path.join(core, "core/alarm-responses"));
    await S.updateAlarmResponseAutomations();
    assert.deepStrictEqual(read().filter(a => /alarm_(stops|other)/.test(a.id)).map(a => a.id).sort(), ["ow_alarm_stops_triggered_armed_response", "ow_alarm_stops_triggered_armed_response_turn_off_s"]);
    const lightStop = () => read().find(a => a.id === "ow_alarm_stops_triggered_armed_response_turn_off_s");
    assert.strictEqual(lightStop().triggers.length, 1);
    await sync([light("d", "Stops", { ...atNight, off_when_limit_ends: true })]);
    assert.deepStrictEqual(lightStop().triggers[1], { trigger: "state", entity_id: "sun.sun", to: "above_horizon", id: "limit_ended" });
    assert.strictEqual(lightStop().actions[0].then[0].action, "light.turn_off");
    await sync([light("d", "Stops")]);
    assert.deepStrictEqual(parts().sort(), ["cleanup_response", "response"], "a light without a condition works as before");
    console.log("ok   a light with a condition goes off when the alarm turned it on, whatever the condition says by then");
    write(before);
    console.log("ok   an action can depend on a toggle being on or off");

    // Its own list for a zone that is off (D-099). An alarm that was not saved since has one list, as before.
    const lists = async responses => {
      await sync([{ ...alarm("z", "Lists"), responses }]);
      return read().filter(x => x.id.startsWith("ow_alarm_lists")).map(x => [x.id.replace("ow_alarm_lists_", ""), x.triggers[0]]);
    };
    const on = id => ({ actions: [{ id, type: "light", enabled: true, entities: ["light.x"], clear_mode: "when_alarm_clears", clear_for: "00:01:00" }] });
    const sensor = "binary_sensor.overwatch_alarm_lists_triggered_disarmed";
    assert.deepStrictEqual((await lists({ triggered_disarmed: on("a") }))[0], ["triggered_disarmed_response", { trigger: "state", entity_id: sensor, to: "on", id: "response_a_0" }]);
    const split = await lists({ triggered_disarmed: on("a"), zone_off: on("b") });
    assert.deepStrictEqual(split.map(x => x[0]), ["triggered_disarmed_response", "triggered_disarmed_cleanup_response", "zone_off_response", "zone_off_cleanup_response"]);
    assert.ok(split.every(([, t]) => t.trigger === "template" && t.value_template.includes(sensor)) && split[0][1].value_template.includes("'disarmed'") && split[2][1].value_template.includes("'off'"));
    assert.deepStrictEqual([split[2][1].for, split[3][1].for], [undefined, "00:01:00"]);
    assert.deepStrictEqual(await lists({ triggered_disarmed: on("a"), zone_off: { actions: [] } }).then(x => x.map(y => y[0])), ["triggered_disarmed_response", "triggered_disarmed_cleanup_response"]);
    write(before);
    console.log("ok   Disarmed and a zone that is off each start their own list");

    // One action in several situations (D-127), a light that is kept on and a siren that sounds again (D-128).
    const made2 = async action => {
      await sync([{ ...alarm("z", "Lists"), responses: { shared: { actions: [{ id: "a", enabled: true, ...action }] }, zone_off: { actions: [] } } }]);
      return Object.fromEntries(read().filter(x => x.id.startsWith("ow_alarm_lists_shared_")).map(x => [x.id.replace("ow_alarm_lists_shared_", ""), x]));
    };
    const bulb = { type: "light", entities: ["light.x"], clear_mode: "when_alarm_clears", clear_for: "00:01:00" };
    let both = await made2({ ...bulb, scopes: ["triggered_armed", "zone_off"] });
    assert.deepStrictEqual(Object.keys(both), ["response", "cleanup_response"]);
    assert.ok(both.response.triggers.length === 2 && both.response.triggers[0].entity_id.endsWith("_triggered_armed") && both.response.triggers[1].value_template.includes("'off'"));
    assert.ok(/triggered_armed', 'off'\).* and .*'off'/.test(JSON.stringify(both.cleanup_response.actions[0].choose[0].conditions)), "off only when neither goes on");
    both = await made2({ ...bulb, scopes: ["triggered_armed"], maintain_state: true });
    assert.deepStrictEqual(Object.keys(both), ["response", "response_turn_off_a"]);
    const kept = JSON.stringify(both.response_turn_off_a.actions);
    assert.ok(kept.includes("light.turn_on") && kept.includes("00:00:20") && kept.lastIndexOf("light.turn_off") > kept.lastIndexOf("light.turn_on"));
    const horn = { type: "siren", entities: ["siren.x"], clear_mode: "when_alarm_clears_or_disarmed", repeat_s: 30 };
    both = await made2({ ...horn, scopes: ["triggered_armed"] });
    assert.ok(JSON.stringify(both.response).includes("ha_overwatch_action_started") && both.cleanup_response.triggers.every(t => !t.id.includes("_clear_")), "only a disarm ends it");
    const sirens = scopes => S.alarmSirenList({ ...alarm("z", "Lists"), responses: { shared: { actions: [{ id: "a", enabled: true, ...horn, scopes }] } } }).map(s => [s.armed, s.repeatMs, s.clearMs]);
    assert.deepStrictEqual([sirens(["triggered_armed"]), sirens(["zone_off"])], [[[true, 30000, null]], [[false, 0, 0]]], "there is nothing to disarm while the zone is off");
    assert.deepStrictEqual(Object.keys(await made2({ ...bulb, scopes: [] })), [], "no situation ticked: nothing is made");
    // Actions per kind while Armed (D-129).
    const perKind = async (armed, action) => {
      await sync([{ ...alarm("z", "Lists"), trigger_filters: { ...Object.fromEntries(["animal", "motion", "window", "vehicle", "smoke", "gas"].map(k => [k, false])), person: true, door: true }, detection_actions: { armed, disarmed: [], off: [] }, responses: { shared: { actions: [{ id: "a", enabled: true, ...action }] }, zone_off: { actions: [] } } }]);
      return Object.fromEntries(read().filter(x => x.id.startsWith("ow_alarm_lists_shared_")).map(x => [x.id.replace("ow_alarm_lists_shared_", ""), x]));
    };
    const armedSensor = "binary_sensor.overwatch_alarm_lists_triggered_armed";
    both = await perKind(["person", "door", "animal"], { ...bulb, scopes: ["triggered_armed"] });
    assert.deepStrictEqual(both.response.triggers, [{ trigger: "state", entity_id: armedSensor, to: "on", id: "response_a_0" }], "all that triggers runs actions: as before");
    both = await perKind(["person"], { ...bulb, scopes: ["triggered_armed"] });
    assert.ok(both.response.triggers.length === 1 && both.response.triggers[0].trigger === "template" && both.response.triggers[0].value_template.includes(armedSensor) && both.response.triggers[0].value_template.includes("'triggered'"));
    both = await perKind(["person", "door", "animal"], { ...bulb, scopes: ["armed_not_triggered"] });
    assert.ok(both.response.triggers.length === 1 && both.response.triggers[0].value_template.includes(sensor) && both.response.triggers[0].value_template.includes("'armed'"), "never on the sensors themselves");
    assert.strictEqual(both.cleanup_response.triggers[0].for, "00:01:00");
    both = await perKind(["person", "door", "animal"], { ...bulb, scopes: ["triggered_armed", "armed_not_triggered", "zone_off"] });
    assert.deepStrictEqual([both.response.triggers.length, both.cleanup_response.triggers.length], [3, 3]);
    assert.ok(both.cleanup_response.actions[0].choose[0].conditions[0].id.includes("cleanup_a_clear_2"));
    both = await perKind(["animal"], { ...horn, scopes: ["armed_not_triggered", "triggered_disarmed"] });
    assert.ok(/trigger\.id in \["response_a_1"\]/.test(both.response.actions[0].choose[0].conditions.at(-1).value_template), JSON.stringify(both.response.actions[0].choose[0].conditions));
    // Only the zone where something is detected (D-130).
    Object.assign(S, { loadZones: () => [{ id: "a", lights: ["light.a", "light.both"], sirens: ["siren.a"] }, { id: "b", lights: ["light.b", "light.both", "light.x"], sirens: ["siren.b"] }], loadGroups: () => [], loadFloors: () => [], alarmSelectedZones: () => S.loadZones() });
    const zoned = { auto_zones: true, only_detected: true };
    both = await made2({ ...bulb, ...zoned, scopes: ["triggered_armed", "triggered_disarmed"] });
    assert.deepStrictEqual(Object.keys(both), ["response", "cleanup_response"]);
    assert.deepStrictEqual(both.response.actions[0].choose.map(c => c.sequence[0].target.entity_id).flat().sort(), ["light.a", "light.b", "light.both", "light.x"], "a light in two zones has one of its own, and so has what was picked by hand");
    assert.deepStrictEqual([both.response.triggers.length, both.response.triggers.filter(t => t.trigger === "template").length, both.response.mode, both.cleanup_response.mode], [8, 7, "parallel", "parallel"]);
    assert.ok(both.response.triggers[0].value_template.includes('["triggered_zone"]') && both.response.triggers.some(t => t.value_template?.includes('["a", "b"]') || t.value_template?.includes('["a","b"]')));
    both = await made2({ ...bulb, ...zoned, entities: [], clear_mode: "when_alarm_clears_or_disarmed", scopes: ["triggered_armed"] });
    assert.deepStrictEqual([Object.keys(both).length, Object.keys(both).some(k => k.startsWith("cleanup"))], [4, false], "disarming only turns off zones that were turned on");
    both = await made2({ ...horn, ...zoned, entities: [], repeat_s: 0, scopes: ["triggered_armed"] });
    assert.ok(both.cleanup_response.triggers.every(t => t.id.includes("_clear_0")), "the add-on itself stops them on disarming");
    // Each zone by itself, also while the alarm is triggered (D-132).
    const plain = await made2({ ...bulb, ...zoned, entities: [], scopes: ["triggered_armed", "zone_off"] }), alone = await made2({ ...bulb, ...zoned, entities: [], off_per_zone: true, scopes: ["triggered_armed", "zone_off"] });
    assert.strictEqual(JSON.stringify(alone), JSON.stringify(plain).replaceAll("triggered_zone\\\"]", "triggered_now\\\"]"), "only what it looks at is different");
    assert.ok(JSON.stringify(alone).includes("triggered_now") && !JSON.stringify(plain).includes("triggered_now"));
    const byHand = { ...bulb, entities: ["light.x"], scopes: ["triggered_armed"] };
    assert.deepStrictEqual(await made2({ ...byHand, off_per_zone: true }), await made2(byHand), "what was picked by hand is for the whole alarm");
    // Only for these zones, and lights to leave out (D-133).
    const some = async more => made2({ ...bulb, entities: [], scopes: ["triggered_armed", "zone_off"], ...more });
    const lit = made => made.response?.actions[0].choose.map(c => [].concat(c.sequence[0].target.entity_id).join()).sort();
    const together = await some({ auto_zones: true, zone_ids: ["a", "b"], skip_entities: ["light.x"] });
    assert.deepStrictEqual(lit(together), ["light.a,light.both,light.b"]);
    assert.ok(together.response.triggers.every(t => t.value_template.replaceAll(" ", "").includes('["a","b"]')), "any of them starts it");
    assert.deepStrictEqual(lit(await some({ ...zoned, zone_ids: ["b"], skip_entities: ["light.both"] })), ["light.b,light.x"]);
    const other = await some({ entities: ["light.far"], zone_ids: ["a"], off_per_zone: true });
    assert.deepStrictEqual(lit(other), ["light.far"], "ticked by hand, started by a zone");
    assert.ok(JSON.stringify(other).includes("triggered_now") && !JSON.stringify(other).includes('\\"b\\"'));
    assert.strictEqual((await some({ auto_zones: true, zone_ids: ["gone"] })).response, undefined, "never for every zone when its own are gone");
    assert.deepStrictEqual(lit(await some({ auto_zones: true, skip_entities: ["light.a", "light.x"] })), ["light.both,light.b"], "left out of all the zones too");
    assert.deepStrictEqual(await some({ auto_zones: true, zone_ids: [], skip_entities: [] }), await some({ auto_zones: true }), "nothing chosen changes nothing");
    const zonal = { ...alarm("z", "Lists"), responses: { shared: { actions: [{ id: "a", enabled: true, ...horn, ...zoned, entities: [], scopes: ["triggered_armed"] }] } } };
    assert.deepStrictEqual(S.alarmSirenList(zonal).map(s => [s.id, s.zones]), [["siren.a", ["a"]], ["siren.b", ["b"]]]);
    assert.deepStrictEqual(S.alarmSirenPlan(zonal, null, ["b"]).map(s => s.id), ["siren.b"]);
    write(before);
    console.log("ok   one action in several situations, a light kept on, a siren until disarmed");

    const many = Array.from({ length: 10 }, (_, i) => alarm(`p${i}`, `Plain ${i}`));
    let r = await sync([...many, alarm("f", "Front", "Hello")]);
    assert(r.ok && r.pushed.length === 1 && r.stale_deleted.length === 1, JSON.stringify(r));
    assert.strictEqual(calls.length, 3, calls.join("\n"));
    console.log("ok   a new response is sent and a left-over one removed, nothing else");

    r = await sync([...many, alarm("f", "Front", "Hello"), alarm("n", "New")]);
    assert(r.ok); assert.deepStrictEqual(calls, []);
    console.log("ok   adding an alarm without responses sends nothing");

    await sync([alarm("f", "Front", "Changed")]);
    assert.strictEqual(calls.filter(c => c !== reload).length, 1);
    assert(JSON.stringify(read()).includes("Changed"));
    console.log("ok   a changed response is sent");

    refuse = true;
    r = await sync([alarm("f", "Front", "Refused")]);
    assert(!r.ok && r.errors.length === 1);
    refuse = false;
    await Promise.all([S.syncAlarmResponseAutomations([alarm("f", "Front", "One")]), S.syncAlarmResponseAutomations([alarm("f", "Front", "Two")])]);
    assert(JSON.stringify(read()).includes("Two"));
    console.log("ok   a refusal is reported, and of two quick saves the last one stays");

    await sync([alarm("f", "Front")]);
    assert.deepStrictEqual(read(), [own]);
    console.log("ok   a removed response is deleted and the owner's automation is untouched");

    delete process.env.OW_HA_CONFIG_DIR;
    r = await sync([alarm("f", "Front", "Hello")]);
    assert(r.ok && r.pushed.length === 1);
    console.log("ok   without the file every response is still sent");

    // Whether HA would run an action now, from the same conditions.
    const states = S.serverHaStates;
    S.serverHaStates = { "input_boolean.quiet": { state: "on", attributes: { friendly_name: "Quiet" } }, "sun.sun": { state: "above_horizon" } };
    const runs = (a, clock) => S.responseActionCheck(a, clock).runs;
    const night = { condition_mode: "time", time_after: "22:00", time_before: "06:00" }, day = { condition_mode: "time", time_after: "08:00", time_before: "17:00" };
    assert.deepStrictEqual([runs(night, "21:59:59"), runs(night, "23:00:00"), runs(night, "05:00:00"), runs(night, "06:00:00")], [false, true, true, false]);
    assert.deepStrictEqual([runs(day, "08:00:00"), runs(day, "17:00:00"), runs(day, null), runs({}, null), runs({ condition_mode: "night" })], [true, false, null, true, false]);
    const toggle = { condition_mode: "entity", condition_entity: "input_boolean.quiet" };
    assert.deepStrictEqual([runs(toggle), runs({ ...toggle, condition_state: "off" }), runs({ ...toggle, condition_entity: "input_boolean.gone" })], [true, false, null]);
    assert.strictEqual(S.responseActionCheck({ ...toggle, condition_state: "off" }).why, "Quiet was on");
    S.serverHaStates = states;
    console.log("ok   the check of an action follows its conditions");
  } catch (e) { console.error("FAIL", e.message); process.exitCode = 1; }
  server.close();
  server.closeAllConnections?.();
  fs.rmSync(dir, { recursive: true, force: true });
});
