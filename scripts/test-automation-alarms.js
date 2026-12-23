#!/usr/bin/env node
/* Alarms in the Automation Editor (D-051): what is generated for Home Assistant, and renaming an alarm. A small stand-in
 * for HA's automation config API keeps automations.yaml the way HA does. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const core = path.join(__dirname, "../ha-overwatch/overwatch/server-modules");
const YAML = require(require.resolve("yaml", { paths: [path.join(__dirname, "../ha-overwatch")] }));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-auto-"));
const file = path.join(dir, "automations.yaml");
const read = () => YAML.parse(fs.readFileSync(file, "utf8")) || [];
const write = list => fs.writeFileSync(file, YAML.stringify(list));
let calls = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", c => body += c).on("end", () => {
    calls.push(`${req.method} ${req.url}`);
    const id = req.url.match(/config\/automation\/config\/(.+)$/)?.[1];
    if (id && req.method === "POST") write(read().map(a => a.id === id ? { id, ...JSON.parse(body) } : a));
    res.end("{}");
  });
});

let alarms = [{ id: "a1", name: "Front" }, { id: "a2", name: "Front Yard" }];
const S = require(path.join(core, "core/shared"));
delete process.env.SUPERVISOR_TOKEN;
process.env.OW_HA_CONFIG_DIR = dir;
const KEYS = ["person", "animal", "motion", "door", "window", "vehicle", "smoke", "gas"];
Object.assign(S, {
  DATA_DIR: dir, server: { on() {}, listen() {} }, haRegistry: { entities: [] }, 
  serverHaStates: Object.fromEntries(["switch.overwatch_alarm_front", "switch.overwatch_zone_group_house", "switch.overwatch_zone_hall", "alarm_control_panel.other"].map(id => [id, { state: "on" }])),
  loadConfig: () => ({}), getHAConfig: () => ({ ha_url: `http://127.0.0.1:${server.address().port}`, ha_token: "x" }),
  nameSlug: n => String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""),
  loadZones: () => [], loadGroups: () => [], loadFloors: () => [], loadPins: () => [], ghostedEntityIds: () => new Set(), loadAlarms: () => alarms,
  alarmSwitchEntityIds: a => [`switch.overwatch_alarm_${S.nameSlug(a.name)}`],
  ALARM_TRIGGER_FILTER_KEYS: KEYS, normaliseAlarmTriggerFilters: () => Object.fromEntries(KEYS.map(k => [k, true])),
  automationsFileReader: require(path.join(core, "ha-automations-file")).createAutomationsFileReader(),
});
require(path.join(core, "core/alarm-responses"));
require(path.join(core, "core/automation-builder"));

const build = d => S.buildHAAutomationSet({ id: "auto_x", name: "X", triggers: [], conditions: [], actions: [], ...d });
const trigger = (event, extra) => build({ triggers: [{ id: "t", type: "alarm", alarm_ids: ["a1", "a2"], event, ...extra }] })[0].triggers[0];
const condition = (state, ids = ["a1", "a2"]) => build({ conditions: [{ id: "c", type: "alarm", alarm_ids: ids, state }] })[0].conditions[0].value_template;
const arm = a => build({ actions: [{ id: "x", type: "arm", ...a }] })[0].actions[0]?.sequence?.[0];

server.listen(0, "127.0.0.1", async () => {
  try {
    const sw = ["switch.overwatch_alarm_front", "switch.overwatch_alarm_front_yard"];
    const both = ["front", "front_yard"].flatMap(s => [`binary_sensor.overwatch_alarm_${s}_triggered_armed`, `binary_sensor.overwatch_alarm_${s}_triggered_disarmed`]);
    assert.deepStrictEqual(trigger("enabled"), { trigger: "state", entity_id: sw, to: "on" });
    assert.deepStrictEqual(trigger("disabled"), { trigger: "state", entity_id: sw, to: "off" });
    assert.deepStrictEqual(trigger("triggered"), { trigger: "state", entity_id: both, to: "on" });
    assert.deepStrictEqual(trigger("cleared"), { trigger: "state", entity_id: both, to: "off" });
    assert.strictEqual(condition("enabled"), "{{ is_state('switch.overwatch_alarm_front','on') and is_state('switch.overwatch_alarm_front_yard','on') }}");
    assert.strictEqual(condition("cleared", ["a1"]), "{{ not is_state('binary_sensor.overwatch_alarm_front_triggered_armed','on') and not is_state('binary_sensor.overwatch_alarm_front_triggered_disarmed','on') }}");
    assert.deepStrictEqual(arm({ service: "turn_off", entity_ids: ["switch.overwatch_zone_group_house", "switch.overwatch_zone_hall"] }),
      { action: "switch.turn_off", target: { entity_id: ["switch.overwatch_zone_group_house", "switch.overwatch_zone_hall"] }, continue_on_error: true });
    assert.deepStrictEqual(arm({ service: "alarm_disarm", entity_id: "alarm_control_panel.other" }).action, "alarm_control_panel.alarm_disarm");
    console.log("ok   automations made before this are generated exactly as they were");

    assert.deepStrictEqual(trigger("triggered_armed", { for_duration: "00:00:10" }), { trigger: "state", entity_id: [both[0], both[2]], to: "on", from: "off", for: "00:00:10" });
    assert.deepStrictEqual(trigger("pending").entity_id, ["alarm_control_panel.overwatch_alarm_front", "alarm_control_panel.overwatch_alarm_front_yard"]);
    assert.strictEqual(trigger("partial").to, "armed_custom_bypass");
    assert.deepStrictEqual(build({ triggers: [{ id: "t", type: "alarm", alarm_ids: [], event: "pending" }] })[0].triggers, []);
    assert(condition("triggered_armed").includes("_triggered_armed','on') or ")); assert(condition("partial").includes("true)) and ("));
    assert.strictEqual(condition("arming", []), "{{ false }}");
    console.log("ok   the other alarm states work as triggers and conditions");

    assert.deepStrictEqual(arm({ service: "turn_on", alarm_ids: ["a2", "deleted"], entity_ids: ["switch.overwatch_zone_hall"] }).target.entity_id, [sw[1], "switch.overwatch_zone_hall"]);
    assert.strictEqual(arm({ service: "alarm_arm_away", alarm_ids: ["a1"] }).action, "switch.turn_on");
    assert.strictEqual(arm({ service: "turn_on", alarm_ids: ["deleted"] }), undefined);
    console.log("ok   an action arms alarms and zones together, and skips an alarm that no longer exists");

    // Only when a toggle or sensor is on or off (D-056); one saved before the choice existed means on.
    const only = extra => build({ actions: [{ id: "x", type: "arm", service: "turn_on", alarm_ids: ["a1"], condition_mode: "entity", condition_entity: "input_boolean.holiday", ...extra }] })[0].actions[0].choose[0].conditions;
    assert.deepStrictEqual(only({}), [{ condition: "state", entity_id: "input_boolean.holiday", state: "on" }]);
    assert.strictEqual(only({ condition_state: "off" })[0].state, "off");
    console.log("ok   an action can depend on a toggle being on or off");

    // Notifications (D-053): an older action is only its words; phone settings add a tag, and an event asking for the rest.
    const notify = extra => (build({ actions: [{ id: "x", type: "notify", title: "Gate", message: "Open", ...extra }] })[0].actions[0] || {}).sequence?.[0];
    const words = { message: "Open", title: "Gate" };
    assert.deepStrictEqual(notify({ target: "notify.everyone" }), { action: "notify.everyone", data: words, continue_on_error: true });
    S.serverHaStates["notify.sam"] = { state: "unknown" };
    assert.deepStrictEqual(notify({ target: "notify.sam" }), { action: "notify.send_message", target: { entity_id: "notify.sam" }, data: words, continue_on_error: true });
    const [vars, sends, ask] = notify({ target: "x", phone: { targets: ["notify.mobile_app_a", "notify.sam"], critical: true, picture: true, buttons: ["disarm_zone"], camera: "camera.gate" } }).sequence;
    assert(vars.variables.ow_at); assert.strictEqual(sends.parallel[0].data.data.tag, "overwatch-{{ ow_at }}"); assert.strictEqual(sends.parallel[0].data.data.push.sound.critical, 1);
    assert.deepStrictEqual([sends.parallel[1].action, sends.parallel[1].data.data], ["notify.send_message", undefined]);
    assert.deepStrictEqual([ask.event, ask.event_data.camera, ask.event_data.options.buttons], [S.NOTIFY_REQUEST_EVENT, "camera.gate", ["disarm_zone"]]);
    assert.strictEqual(notify({ phone: { targets: ["notify.everyone"] } }).sequence.length, 2, "nothing to add for a target that takes words only");
    assert.strictEqual(notify({ target: "notify.everyone", phone: { targets: [] } }), undefined);
    console.log("ok   notifications");

    const made = (id, d) => build({ id, ...d })[0];
    const own = { id: "17", alias: "Mine", triggers: [{ trigger: "state", entity_id: "switch.overwatch_alarm_front" }], actions: [] };
    write([own,
      made("auto_ids", { actions: [{ id: "x", type: "arm", service: "turn_on", alarm_ids: ["a1"] }] }),
      made("auto_entity", { actions: [{ id: "x", type: "entity", entity_id: "switch.overwatch_alarm_front", service: "turn_on" }] }),
      made("auto_other", { actions: [{ id: "x", type: "arm", service: "turn_on", alarm_ids: ["a2"] }] })]);
    const before = alarms, untouched = read();
    alarms = [{ id: "a1", name: "Back" }, before[1]];
    calls = [];
    assert.deepStrictEqual(await S.renameAlarmsInAutomations(before, alarms), ["auto_ids", "auto_entity"]);
    const after = Object.fromEntries(read().map(a => [a.id, a]));
    assert.strictEqual(after.auto_ids.actions[0].sequence[0].target.entity_id, "switch.overwatch_alarm_back");
    assert.strictEqual(after.auto_entity.actions[0].sequence[0].target.entity_id, "switch.overwatch_alarm_back");
    assert.deepStrictEqual([after["17"], after.auto_other], [untouched[0], untouched[3]]);
    assert.strictEqual(calls.length, 3);
    calls = [];
    assert.deepStrictEqual(await S.renameAlarmsInAutomations(alarms, alarms), []); assert.deepStrictEqual(calls, []);
    console.log("ok   renaming an alarm updates the automations that use it, and never the owner's own");
  } catch (e) { console.error("FAIL", e.message); process.exitCode = 1; }
  server.close();
});
