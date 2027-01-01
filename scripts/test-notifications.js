// Tests for phone notifications (server-modules/core/notify-message.js, alarm-alerts.js, notify-buttons.js). Run: node scripts/test-notifications.js
const assert = require("assert");
const path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { cleanOptions, alarmText, fromOverwatch, makeButtons, readButton, phoneData } = require(path.join(core, "notify-message"));
const { createAlarmAlerts, QUIET_MS } = require(path.join(core, "alarm-alerts"));
const MIN = 60000;

// Settings: only notify services, at most three buttons, off without a target.
assert.deepStrictEqual(cleanOptions(undefined), { targets: [], critical: false, picture: true, buttons: [], minutes: 30 });
const messy = cleanOptions({ targets: ["notify.a", "notify.a", "switch.b", "notify.x/../y"], critical: "yes", picture: false, buttons: ["silence", "nope", "pause", "disarm_alarm", "disarm_zone"], minutes: 9999 });
assert.deepStrictEqual(messy, { targets: ["notify.a"], critical: false, picture: false, buttons: ["disarm_zone", "pause", "disarm_alarm"], minutes: 30 });

// When an alarm alerts.
let clock = 1e12, saved = {};
const make = () => createAlarmAlerts({ load: () => JSON.parse(JSON.stringify(saved)), save: d => { saved = d; }, now: () => clock });
let alerts = make();
const alarm = (id, alert = { targets: ["notify.mobile_app_p"] }) => ({ id, name: id, alert });
const zone = (id, type = "person") => ({ zone_raw_id: id, zone_name: id.toUpperCase(), matches: [{ entity_id: `binary_sensor.${id}`, type, name: `${id} sensor` }] });
const row = (a, phase, since, zones, on = true) => ({ alarm: a, on, phase, since, zones });
const front = alarm("front"), whole = alarm("whole");
assert.strictEqual(alerts.update([row(front, null, null, [])]).length, 0);
assert.strictEqual(alerts.update([row(front, "pending", 1, [zone("a")])]).length, 0, "not while Pending");
assert.strictEqual(alerts.update([row(alarm("none", null), "triggered", 1, [zone("a")])]).length, 0, "off until someone is chosen");
assert.strictEqual(alerts.update([row(front, "triggered", 1, [zone("a")])]).length, 1);
assert.strictEqual(alerts.update([row(front, "triggered", 1, [zone("a")])]).length, 0, "once");
alerts = make();
assert.strictEqual(alerts.update([row(front, "triggered", 1, [zone("a")])]).length, 0, "not again after a restart");
assert.deepStrictEqual(alerts.update([row(front, "triggered", 1, [zone("a"), zone("b")])]).map(a => [a.fresh.map(z => z.zone_raw_id), a.quiet]), [[["b"], false]], "a person in a new zone sounds");
clock += MIN; alerts.update([row(front, null, null, [])]);
assert.strictEqual(alerts.update([row(front, "triggered", 2, [zone("a")])]).length, 0, "a sensor that comes and goes is one alert");
clock += QUIET_MS; assert.strictEqual(alerts.update([row(front, "triggered", 3, [zone("a")])]).length, 1);
alerts.update([row(front, null, null, [], null)]);
assert.strictEqual(alerts.update([row(front, "triggered", 4, [zone("a")])]).length, 0, "Home Assistant away is not a disarm");
alerts.update([row(front, null, null, [], false)]);
assert.strictEqual(alerts.update([row(front, "triggered", 5, [zone("a")])]).length, 1, "disarmed in between");
// One sound per event (D-072): an animal walks through three zones, then a person comes.
alerts = createAlarmAlerts({ load: () => ({}), save() {}, now: () => clock });
const show = list => list.map(a => [a.zones.map(z => z.zone_raw_id).join(), a.quiet, a.tag]);
const first = clock;
assert.deepStrictEqual(show(alerts.update([row(front, "triggered", 1, [zone("a", "animal")])])), [["a", false, first]]);
clock += MIN; assert.deepStrictEqual(show(alerts.update([row(front, "triggered", 2, [zone("b", "animal")])])), [["b,a", true, first]], "same notification, quietly");
assert.deepStrictEqual(alerts.update([row(front, "triggered", 3, [zone("a", "animal")])]), [], "nothing new");
clock += MIN; assert.deepStrictEqual(show(alerts.update([row(front, "triggered", 4, [zone("b")])])), [["b,a", false, first]], "a person where an animal was");
clock += QUIET_MS - 1; assert.deepStrictEqual(show(alerts.update([row(front, "triggered", 5, [zone("c", "animal")])])), [["c,b,a", true, first]]);
clock += 1; assert.deepStrictEqual(show(alerts.update([row(front, "triggered", 5, [zone("c", "animal"), zone("d", "animal")])])), [["d", false, clock]], "after 5 minutes it is a new event");
assert.deepStrictEqual(show(alerts.update([row(front, "triggered", 5, [zone("d", "animal")]), row(whole, "triggered", 5, [zone("d", "animal")])])), [["d", false, clock]], "another alarm goes off");
// Two alarms for one thing: one message per phone.
alerts = createAlarmAlerts({ load: () => ({}), save() {}, now: () => clock });
let out = alerts.update([row(front, "triggered", 1, [zone("a")]), row(whole, "triggered", 1, [zone("a"), zone("b")])]);
assert.deepStrictEqual([out.length, out[0].alarms.map(a => a.id), out[0].zones.length, out[0].options.targets], [1, ["front", "whole"], 2, ["notify.mobile_app_p"]]);

// The words.
assert.deepStrictEqual(alarmText({ alarms: [{ name: "Front Yard" }], zones: [zone("a"), zone("b", "door")] }, "9:14 PM"),
  { title: "Front Yard alarm", message: "Person in A, Door open in B at 9:14 PM. a sensor, b sensor" });

// Buttons: what is chosen and possible, unlocked phones only, and they expire.
const options = cleanOptions({ buttons: ["disarm_zone", "pause", "silence"], minutes: 15 });
const parts = { options, zones: [{ id: "a", name: "Porch" }], alarms: [{ id: "front", name: "Front Yard" }], at: clock };
const buttons = makeButtons(parts);
assert.deepStrictEqual(buttons.map(b => b.title), ["Turn off Porch zone", "Disarm alarm for 15 min", "Silence sirens"]);
assert(buttons.every(b => b.authenticationRequired === true));
assert.deepStrictEqual(readButton(buttons[1].action, clock + MIN), { kind: "pause", ids: ["front"], at: clock, minutes: 15, expired: false });
assert.strictEqual(readButton(buttons[0].action, clock + 31 * MIN).expired, true);
assert.strictEqual(readButton("OW|disarm_zone|a|x", clock).expired, true);
assert.strictEqual(readButton("OPEN_GARAGE", clock), null, "other automations' buttons are left alone");
assert.deepStrictEqual(makeButtons({ ...parts, blocked: new Set(["disarm_zone", "pause"]) }).map(b => b.title), ["Silence sirens"]);
assert(makeButtons({ ...parts, test: true }).every(b => readButton(b.action, clock).kind === "test"));

// The phone options.
const loud = phoneData({ tag: "t", critical: true });
assert.deepStrictEqual([loud.channel, loud.push.sound.critical, loud.push.sound.volume, loud.alert_once], ["alarm_stream", 1, 1, undefined]);
const quiet = phoneData({ tag: "t", critical: true, quiet: true, image: "/media/local/x.jpg", camera: "camera.a", buttons });
assert.deepStrictEqual([quiet.push.sound.volume, quiet.alert_once, quiet.image, quiet.entity_id, quiet.actions.length], [0, true, "/media/local/x.jpg", "camera.a", 3]);
assert.strictEqual(phoneData({ tag: "t", quiet: true }).push.sound, "none");

// From Overwatch on an iPhone: no word is lost, and the other options stay.
const mine = fromOverwatch({ title: "Front Yard alarm", message: "Person in A at 9:14 PM.", data: loud });
assert.deepStrictEqual([mine.title, mine.message, mine.data.push, mine.data.tag], ["Overwatch", "Front Yard alarm\nPerson in A at 9:14 PM.", loud.push, "t"]);
assert(mine.data.notification_icon && !loud.notification_icon);

/* ── The camera a phone plays live ── */
const S = require(path.join(core, "shared"));
const fs = require("fs");
S.DATA_DIR = fs.mkdtempSync(path.join(require("os").tmpdir(), "ow-notify-"));
fs.mkdirSync(path.join(S.DATA_DIR, "config"));
fs.writeFileSync(path.join(S.DATA_DIR, "config", "cam_low_res.json"), JSON.stringify({ "camera.gate": "camera.gate_small", "camera.pool_high_resolution_channel": "camera.gone" }));
const cam = (id, device_id, width, height, supported_features = 2) => { S.serverHaStates[id] = { entity_id: id, state: "idle", attributes: { width, height, supported_features } }; S.haRegistry.entities.push({ entity_id: id, device_id }); };
Object.assign(S, { serverHaStates: {}, haRegistry: { entities: [] } });
cam("camera.gate", "d1", 3840, 2160); cam("camera.gate_small", "d9", 640, 360);
cam("camera.pool_high_resolution_channel", "d2", 2688, 1512); cam("camera.renamed", "d2", 640, 360); cam("camera.pool_package", "d2", 400, 400);
cam("camera.yard_clear_lens_0", "d3"); cam("camera.yard_fluent_lens_0", "d3"); cam("camera.yard_fluent_lens_1", "d3");
cam("camera.alone", "d4", 3840, 2160); cam("camera.still", "d5", 4608, 1728, 0); cam("camera.modest", "d6", 1280, 720);
require(path.join(core, "live-camera"));
const live = id => Object.values(S.liveCamera(id));
assert.deepStrictEqual(live("camera.gate"), ["camera.gate_small", null], "the one chosen in the Zone Editor");
assert.deepStrictEqual(live("camera.pool_high_resolution_channel"), ["camera.renamed", null], "chosen one is gone: same device, same shape");
assert.deepStrictEqual(live("camera.yard_clear_lens_0"), ["camera.yard_fluent_lens_0", null], "same lens, by name");
assert.deepStrictEqual([live("camera.alone"), live("camera.still"), live("camera.modest")], [["camera.alone", "large"], ["camera.still", "no video"], ["camera.modest", null]]);

/* ── What a button does ── */
const replies = [], did = [];
const state = (id, st, changed = 0) => { S.serverHaStates[id] = { entity_id: id, state: st, last_changed: new Date(changed).toISOString() }; };
const zonesAll = [{ id: "a", name: "Porch", sensors: ["binary_sensor.a"], sirens: ["siren.porch"] }, { id: "b", name: "Shed", sensors: [] }];
let pin = false;
Object.assign(S, {
  serverHaStates: {}, haListenerConnected: true,
  nameSlug: n => String(n || "").toLowerCase().replace(/ /g, "_"),
  loadZones: () => zonesAll, loadGroups: () => [{ id: "g", name: "Outside", zone_ids: ["a", "b"] }], loadFloors: () => [],
  loadAlarms: () => [{ id: "front", name: "Front Yard", zones: ["a"] }, { id: "off", name: "Night", zones: ["a", "b"] }],
  alarmSelectedZones: a => zonesAll.filter(z => a.zones.includes(z.id)),
  zoneSwitchEntityIds: z => [`switch.overwatch_zone_${S.nameSlug(z.name)}`], alarmSwitchEntityIds: a => [`switch.overwatch_alarm_${S.nameSlug(a.name)}`],
  buildTriggeredSnapshot: () => ({ porch: true }),
  alarmSirenList: a => a.id === "front" ? [{ id: "siren.front" }] : [],
  pinForDisarm: async () => { if (pin) throw Object.assign(new Error("PIN"), { pin: true }); },
  setOverwatchSwitches: (ids, on) => did.push([...ids, on]), turnOffEntities: ids => did.push(["off", ...ids]),
  alarmTimers: { get: () => null, pause: (...a) => did.push(["pause", ...a]) },
  replyToNotification: async (at, text, { failed }) => { replies.push([!!failed, text]); },
});
S.whoChanged = { during: (source, fn) => { because = source.by; return fn(); } };
require(path.join(core, "notify-buttons"));
let because = null;
const press = async (kind, ids, { age = MIN, minutes, by } = {}) => {
  did.length = replies.length = 0;
  S.onNotifyButton({ action: ["OW", kind, ids, Date.now() - age, ...(minutes ? [minutes] : [])].join("|") }, { user_id: by });
  await new Promise(r => setTimeout(r, 5));
  return { did: did[0], failed: replies[0]?.[0], text: replies[0]?.[1] };
};
(async () => {
  state("switch.overwatch_zone_porch", "on"); state("switch.overwatch_alarm_front_yard", "on"); state("switch.overwatch_alarm_night", "off");
  S.serverHaStates["person.sam"] = { entity_id: "person.sam", state: "home", attributes: { user_id: "u1", friendly_name: "Sam" } };
  let r = await press("disarm_zone", "a", { by: "u1" });
  assert.deepStrictEqual([r.did, r.failed, r.text], [["switch.overwatch_zone_porch", false], false, "Porch turned off by Sam."]);
  assert.strictEqual(because, "by Sam from a phone notification");
  r = await press("disarm_alarm", "front"); assert.deepStrictEqual(r.did, ["switch.overwatch_alarm_front_yard", false]);
  // An alarm that leaves its zones on when disarmed (D-131); while HA has not reported them all, the plain way.
  const plain = S.loadAlarms; let able = true;
  S.loadAlarms = () => plain().map(a => a.id === "front" ? { ...a, disarm_to: "zones_on" } : a);
  S.alarmRules = { setLevel: (...a) => able && !!did.push(a) };
  r = await press("disarm_alarm", "front"); assert.deepStrictEqual([r.did, did.length, r.failed], [["switch.overwatch_alarm_front_yard", "zones_on", true], 1, false]);
  able = false; r = await press("disarm_alarm", "front"); assert.deepStrictEqual(r.did, ["switch.overwatch_alarm_front_yard", false]);
  r = await press("disarm_zone", "a"); assert.deepStrictEqual(r.did, ["switch.overwatch_zone_porch", false], "a zone is turned off");
  S.loadAlarms = plain;
  r = await press("pause", "front", { minutes: 15 }); assert.deepStrictEqual(r.did, ["pause", "front", 15, "a phone"]);
  r = await press("pause", "off", { minutes: 15 }); assert.strictEqual(r.did, undefined, "a Disarmed alarm gets no timer that would arm it");
  r = await press("silence", "a:front,z:a"); assert.deepStrictEqual(r.did, ["off", "siren.porch", "siren.front"]);
  // Refused, with a reason: too old, armed again since, a PIN, gone, no connection, a test.
  r = await press("disarm_zone", "a", { age: 40 * MIN }); assert.deepStrictEqual([r.did, r.failed], [undefined, true]);
  state("switch.overwatch_zone_porch", "on", Date.now()); r = await press("disarm_zone", "a"); assert.deepStrictEqual([r.did, r.failed], [undefined, true]);
  state("switch.overwatch_zone_porch", "on"); pin = true; r = await press("disarm_zone", "a"); assert.deepStrictEqual([r.did, r.failed], [undefined, true]);
  assert.deepStrictEqual([...await S.buttonsNeedingPin(["a"], ["front"])], ["disarm_zone", "disarm_alarm", "pause"]); pin = false;
  r = await press("disarm_zone", "gone"); assert.deepStrictEqual([r.did, r.failed], [undefined, true]);
  r = await press("open_door", "a"); assert.strictEqual(r.did, undefined);
  S.haListenerConnected = false; r = await press("disarm_zone", "a"); assert.strictEqual(r.did, undefined); S.haListenerConnected = true;
  r = await press("test", "", {}); assert.strictEqual(r.did, undefined);
  state("switch.overwatch_zone_porch", "off"); r = await press("disarm_zone", "a"); assert.deepStrictEqual([r.did, r.text], [undefined, "Porch was already off."]);
  // Which zones and alarms an automation's trigger is about.
  const about = id => { const x = S.zonesAndAlarmsOf(id); return [x.zones.map(z => z.id), x.alarms.map(a => a.id)]; };
  assert.deepStrictEqual(about("binary_sensor.overwatch_zone_porch_triggered"), [["a"], ["front"]]);
  assert.deepStrictEqual(about("binary_sensor.a"), [["a"], ["front"]]);
  assert.deepStrictEqual(about("binary_sensor.overwatch_zone_group_outside_triggered"), [["a"], ["front"]]);
  assert.deepStrictEqual(about("binary_sensor.overwatch_alarm_front_yard_triggered_armed"), [["a"], ["front"]]);
  assert.deepStrictEqual(about("sun.sun"), [[], []]);
  console.log("notifications ok");
})().catch(e => { console.error(e); process.exit(1); });
