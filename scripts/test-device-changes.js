// Tests for the device changes report (ha-overwatch/overwatch/server-modules/core/device-changes.js).
// Run: node scripts/test-device-changes.js
"use strict";
process.env.OW_NO_TIMERS = "1";
const path = require("path");
const assert = require("assert");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const S = require(path.join(core, "shared"));
const tmp = require("fs").mkdtempSync(path.join(require("os").tmpdir(), "ow-devchg-"));
S.safeDataPath = rel => path.join(tmp, rel);
require(path.join(core, "device-changes"));

const reg = (devices, entities) => ({
  loaded: true,
  areas: [{ area_id: "hall", name: "Hall" }, { area_id: "shed", name: "Shed" }],
  devices, entities,
});
const zone = { id: "z_hall", name: "Hallway", ha_area_id: "hall", sensors: ["binary_sensor.hall_pir"], cameras: [], lights: [], sirens: [] };
const pins = [{ id: "d1", zone_ids: ["z_hall"], sensor_entity: "binary_sensor.front_door" }];
S.serverHaStates = { "binary_sensor.hall_pir": {}, "binary_sensor.front_door": {} };

const reg1 = reg(
  [{ id: "dev_pir", name: "Hall PIR", area_id: "hall" }, { id: "dev_door", name: "Front door", area_id: "hall" }],
  [{ entity_id: "binary_sensor.hall_pir", device_id: "dev_pir" }, { entity_id: "binary_sensor.front_door", device_id: "dev_door" }],
);

// First run: baseline only, nothing reported.
let st = { baseline: false, areas: {}, flagged: [] };
let r = S.diffDeviceChanges(reg1, [zone], pins, st);
assert.deepStrictEqual(r.changes, []);
st = { baseline: true, areas: r.areas, flagged: r.flagged };

// Nothing changed: nothing reported.
r = S.diffDeviceChanges(reg1, [zone], pins, st);
assert.deepStrictEqual(r.changes, []);

// A new device joins the hall; the door is moved to the shed.
const reg2 = reg(
  [{ id: "dev_pir", name: "Hall PIR", area_id: "hall" }, { id: "dev_door", name: "Front door", area_id: "shed" }, { id: "dev_new", name: "New sensor", area_id: "hall" }],
  [{ entity_id: "binary_sensor.hall_pir", device_id: "dev_pir" }, { entity_id: "binary_sensor.front_door", device_id: "dev_door" }, { entity_id: "light.shed", area_id: "shed" }],
);
r = S.diffDeviceChanges(reg2, [zone], pins, st);
const kinds = r.changes.map(c => `${c.kind}:${c.name}`).sort();
assert.deepStrictEqual(kinds, ["joined:New sensor", "left:Front door", "needs_decision:binary_sensor.front_door"]);
st = { baseline: true, areas: r.areas, flagged: r.flagged };

// Same state again: the needs-decision item is not repeated.
r = S.diffDeviceChanges(reg2, [zone], pins, st);
assert.deepStrictEqual(r.changes, []);

// A device that was never in the zone's area was added by hand: nothing to decide.
r = S.diffDeviceChanges(reg2, [{ ...zone, lights: ["light.shed"] }], pins, { ...st, areas: { z_hall: r.areas.z_hall } });
assert.deepStrictEqual(r.changes, []);

// The PIR is deleted from HA altogether.
const reg3 = reg(
  [{ id: "dev_door", name: "Front door", area_id: "shed" }, { id: "dev_new", name: "New sensor", area_id: "hall" }],
  [{ entity_id: "binary_sensor.front_door", device_id: "dev_door" }],
);
delete S.serverHaStates["binary_sensor.hall_pir"];
r = S.diffDeviceChanges(reg3, [zone], pins, st);
assert.ok(r.changes.some(c => c.kind === "left" && c.name === "Hall PIR"));
assert.ok(r.changes.some(c => c.kind === "needs_decision" && c.entity_id === "binary_sensor.hall_pir" && /removed/.test(c.reason)));

// Ghosted entities are ignored.
r = S.diffDeviceChanges(reg3, [{ ...zone, ha_excluded_entities: ["binary_sensor.hall_pir"] }], pins, { baseline: true, areas: r.areas, flagged: [] });
assert.ok(!r.changes.some(c => c.entity_id === "binary_sensor.hall_pir"));

// A zone newly linked to an area is reported once as a new zone.
r = S.diffDeviceChanges(reg3, [zone, { id: "z_shed", name: "Shed", ha_area_id: "shed" }], [], { baseline: true, areas: { z_hall: r.areas.z_hall }, flagged: [] });
assert.ok(r.changes.some(c => c.kind === "new_zone" && c.zone === "Shed"));

// Template placeholders.
const text = S.renderDeviceChangesTemplate("{date} {count}\n{joined}\n{left}\n{needs_decision}\n{new_zones}", [
  { kind: "joined", name: "New sensor", zone: "Hallway", area: "Hall" },
], "2026-12-21");
assert.ok(text.startsWith("2026-12-21 1\n- New sensor joined HA area Hall (zone Hallway)\n- none\n- none\n- none"), text);

// Unavailable devices: missing or unavailable entities a zone uses, ghosted ones left out.
const unav = S.unavailableZoneDevices(
  [{ id: "z1", name: "Hallway", sensors: ["binary_sensor.a", "binary_sensor.b", "binary_sensor.c", "binary_sensor.g"], ha_excluded_entities: ["binary_sensor.g"] }],
  [{ zone_ids: ["z1"], sensor_entity: "binary_sensor.door" }],
  { "binary_sensor.a": { state: "off" }, "binary_sensor.b": { state: "unavailable", attributes: { friendly_name: "Bee" } }, "binary_sensor.door": { state: "unavailable" } },
);
assert.deepStrictEqual(unav.map(u => `${u.entity_id}:${u.state}`), ["binary_sensor.b:unavailable", "binary_sensor.c:missing", "binary_sensor.door:unavailable"]);
const unavText = S.renderDeviceChangesTemplate("{unavailable_count}\n{unavailable}", [], "2026-12-21", unav);
assert.ok(!/: unavailable/.test(unavText), unavText);   // every entry is unavailable: not repeated
assert.ok(unavText.includes("- binary_sensor: Bee (binary_sensor.b)"), unavText);
assert.ok(unavText.includes("binary_sensor.c, not found in Home Assistant"), unavText);
// Grouped by zone (sorted), then type, then name.
const multi = S.renderDeviceChangesTemplate("{unavailable}", [], "2026-12-21", [
  { entity_id: "light.z", name: "Zed", state: "unavailable", type: "light", zones: ["Back"] },
  { entity_id: "binary_sensor.m", name: "Motion", state: "unavailable", type: "motion", zones: ["Back", "Alpha"] },
  { entity_id: "binary_sensor.d", name: "Door", state: "unavailable", type: "door", zones: ["Back"] },
]);
assert.strictEqual(multi, "Alpha:\n- motion: Motion (binary_sensor.m)\n\nBack:\n- door: Door (binary_sensor.d)\n- light: Zed (light.z)\n- motion: Motion (binary_sensor.m)");
assert.ok(S.loadDeviceChangeSettings().email_body.includes("{unavailable}"));

// Settings validation.
assert.throws(() => S.saveDeviceChangeSettings({ email_service: "light.kitchen" }));
assert.throws(() => S.saveDeviceChangeSettings({ email_time: "8am" }));
const saved = S.saveDeviceChangeSettings({ email_service: "notify.smtp", email_time: "07:30", ha_notification: true });
assert.strictEqual(saved.email_service, "notify.smtp");
assert.strictEqual(S.loadDeviceChangeSettings().email_time, "07:30");

// A saved copy of an earlier default text or subject becomes the new one; one that was changed stays.
const settingsPath = path.join(tmp, "config", "device-changes-settings.json");
require("fs").writeFileSync(settingsPath, JSON.stringify({ email_service: "notify.smtp", email_subject: "HA Overwatch: device changes for {date}", email_body: "Mine {joined}" }));
assert.ok(S.loadDeviceChangeSettings().email_subject.includes("daily report"));
assert.strictEqual(S.loadDeviceChangeSettings().email_body, "Mine {joined}");
S.saveDeviceChangeSettings({ email_body: "" });   // empty: back to the default

// The server reads a zone's area from its file (it did not before 0.05.36.70, so nothing ever joined or left), and a
// baseline from before that is taken again instead of reporting every zone as new.
S.DATA_DIR = tmp;
require(path.join(core, "zones-pins-floors"));
require("fs").mkdirSync(path.join(tmp, "config", "zones"), { recursive: true });
require("fs").writeFileSync(path.join(tmp, "config", "zones", "index.json"), '["a.yaml"]');
require("fs").writeFileSync(path.join(tmp, "config", "zones", "a.yaml"), "id: a\nname: A\nha_area_id: hall\nsensors:\n  - binary_sensor.x\n");
assert.strictEqual(S.loadZones()[0].ha_area_id, "hall");
require("fs").writeFileSync(path.join(tmp, "config", "device-changes.json"), JSON.stringify({ baseline: true, areas: {} }));
assert.strictEqual(S.loadDeviceChanges().baseline, false);
require(path.join(core, "device-inbox"));
// Version 2 flagged devices added by hand from another area without reporting them: only the reported ones stay.
require("fs").writeFileSync(path.join(tmp, "config", "device-changes.json"), JSON.stringify({ version: 2, baseline: true, flagged: ["a|light.hand", "a|light.moved"], changes: [{ kind: "needs_decision", zone_id: "a", entity_id: "light.moved" }] }));
assert.deepStrictEqual([S.loadDeviceChanges().baseline, S.loadDeviceChanges().flagged], [true, ["a|light.moved"]]);

// The daily report. What joined is judged by what is in the zone: nothing comes by itself.
const R = {
  loaded: true, areas: [{ area_id: "kit", name: "Kitchen" }],
  devices: [{ id: "pir", name: "Motion", area_id: "kit" }, { id: "door", name: "Back <door>", area_id: "kit" }, { id: "plug", name: "Plug", area_id: "kit" }, { id: "cam", name: "Yard cam" }],
  entities: [
    { entity_id: "binary_sensor.k_motion", device_id: "pir" }, { entity_id: "binary_sensor.k_door", device_id: "door" }, { entity_id: "switch.plug", device_id: "plug" },
    { entity_id: "camera.yard", device_id: "cam" }, { entity_id: "binary_sensor.yard_person_detected", device_id: "cam" },
  ],
};
const st8 = (dc, state = "off") => ({ state, attributes: { device_class: dc } });
S.serverHaStates = { "binary_sensor.k_motion": st8("motion"), "binary_sensor.k_door": st8("door"), "switch.plug": st8(), "camera.yard": st8(undefined, "unavailable"), "binary_sensor.yard_person_detected": st8(undefined, "unavailable") };
const Z = [
  { id: "k", name: "Kitchen", ha_area_id: "kit", sensors: ["binary_sensor.k_motion", "binary_sensor.old"] },
  { id: "y", name: "Yard", cameras: ["camera.yard"], sensors: ["binary_sensor.yard_person_detected"] }, { id: "e", name: "Empty" },
];
const status = (key, pins = [], zones = Z) => S.joinedStatus(R, zones, pins, { zone_id: "k", key });
assert.strictEqual(status("device:pir"), "added");
assert.strictEqual(status("device:door"), "waiting");
assert.strictEqual(status("device:door", [{ zone_ids: ["k"], sensor_entity: "binary_sensor.k_door" }]), "added");
assert.strictEqual(status("device:plug"), "unused");
assert.strictEqual(status("device:cam"), "gone");
assert.strictEqual(status("device:door", [], [{ ...Z[0], ha_excluded_entities: ["binary_sensor.k_door"] }]), "hidden");
assert.strictEqual(status(null), "waiting");   // the whole area, for a new zone
assert.deepStrictEqual(S.unlinkedZones(R, Z, []), [{ name: "Empty", devices: 0 }, { name: "Yard", devices: 1 }]);   // a camera with two entities is one device

const change = (seq, kind, extra) => ({ seq, ts: new Date().toISOString(), kind, zone_id: "k", zone: "Kitchen", area: "Kitchen", ...extra });
const file = path.join(tmp, "config", "device-changes.json"), read = () => JSON.parse(require("fs").readFileSync(file, "utf8"));
require("fs").writeFileSync(file, JSON.stringify({
  version: 2, baseline: true, seq: 4, last_email_seq: 1, areas: {}, flagged: ["k|binary_sensor.old"],
  changes: [change(1, "joined", { key: "device:door", name: "Back <door>" }), change(2, "joined", { key: "device:pir", name: "Motion" }), change(3, "left", { key: "device:lamp", name: "Lamp" }),
    change(4, "needs_decision", { entity_id: "binary_sensor.old", name: "binary_sensor.old", reason: "removed from Home Assistant" })],
}));
S.haRegistry = R; S.loadZones = () => Z; S.loadPins = () => [];
S.mailOptions = async () => ({ timeZone: "Australia/Brisbane", locale: "en-AU" });
S.overwatchPage = async () => "/app/x_ha_overwatch";
S.haWebAddress = async () => ({ base: "https://ha.example", outside: true });
let health = { off: [], away: [], notes: [], cameras: {} }, alarms = [];
S.loadAlarms = () => alarms; S.historyMissed = () => []; S.appHealth = { since: () => health }; S.automationProblems = { list: () => [] };
S.unloadedAutomations = async () => []; S.notifyTargetName = x => x; S.isPlainMessageTarget = () => false;
S._haApiRequest = async (_, url) => ({ body: JSON.stringify(url === "/api/config" ? { state: "RUNNING" } : [{ domain: "notify", services: { here: {} } }]) });
let sent, email = true;
S.isEmailTarget = () => email;
S.sendHaMessage = async (to, m) => { sent = m; };
const noted = [];
S.historyDaily = x => noted.push(x);
(async () => {
  assert.strictEqual((await S.sendDeviceChangesEmail({ test: true })).sent, true);
  assert.ok(sent.html.includes("Test: Daily Report") && sent.subject.startsWith("[Test] "));
  assert.strictEqual(read().last_email_seq, 1);   // a test marks nothing as sent
  assert.ok(!read().down && !/>New</.test(sent.html));   // before the first report nothing is known to be new

  await S.sendDeviceChangesEmail();
  const { html, text } = sent;
  assert.ok(noted.length === 1 && !noted[0].error && noted[0].text === text, "in the history, but not the test");
  assert.ok(html.includes("Back &#60;door&#62;") && !html.includes("<door>"), "names are escaped");
  assert.ok(html.includes('href="https://ha.example/config/devices/device/door"') && html.includes('href="https://ha.example/app/x_ha_overwatch"'));
  assert.ok(html.includes("2 items"), "the door, still waiting, and the removed sensor");
  assert.ok(html.includes("Kitchen: Door sensor. Waiting: add it or ignore it.") && html.includes("Kitchen: added to the zone"));
  assert.strictEqual(html.split("Yard cam").length, 2, "one line for a camera");
  assert.ok(html.includes("1 device in 1 zone<"), "a removed sensor is not unavailable as well");
  assert.ok(html.includes("2 of 3 zones") && html.includes("No devices"));
  assert.ok(text.includes("Needs action (2):") && text.includes("- Yard: 1 device"), text);
  assert.strictEqual(read().last_email_seq, 4);
  assert.deepStrictEqual(Object.keys(read().down).sort(), ["binary_sensor.yard_person_detected", "camera.yard"]);

  // The next day: known devices say since when, one that is new is marked, and what needs action stays.
  const later = read(); later.down = { "camera.yard": "2026-12-21", "binary_sensor.yard_person_detected": "2026-12-22" };
  require("fs").writeFileSync(file, JSON.stringify(later));
  S.serverHaStates["binary_sensor.k_motion"].state = "unavailable";
  await S.sendDeviceChangesEmail();
  assert.ok(sent.html.includes("in this report since 21 December") && sent.html.includes(", 1 new<") && />New</.test(sent.html) && sent.html.includes("2 items"));
  assert.strictEqual(read().down["camera.yard"], "2026-12-21");

  // Not an email account: only text. No address: the report goes without links.
  email = false; await S.sendDeviceChangesEmail(); assert.ok(!sent.html && sent.text);
  email = true; S.haWebAddress = async () => { throw new Error("away"); };
  await S.sendDeviceChangesEmail(); assert.ok(!sent.html.includes("href=") && sent.html.includes("There are no links"));

  // Nothing wrong: no report.
  for (const s of Object.values(S.serverHaStates)) s.state = "off";
  S.loadZones = () => [Z[1]];
  require("fs").writeFileSync(file, JSON.stringify({ ...read(), flagged: [] }));
  assert.strictEqual((await S.sendDeviceChangesEmail()).sent, false);

  // Only a problem: a report, with each kind under its own heading (D-103).
  S.dataVersion = (S.dataVersion || 0) + 1;   // as when alarms are saved
  alarms = [{ id: "y", name: "Yard <1>", trigger_filters: {}, alert: { targets: ["notify.here", "notify.gone"] } }];
  health = { ...health, notes: [{ kind: "crash", key: "server", name: "", error: "boom", times: [Date.now(), Date.now()] }] };
  assert.strictEqual((await S.sendDeviceChangesEmail()).sent, true);
  assert.ok(sent.html.includes("Alarms 1, Overwatch 1") && sent.html.includes("notify.gone can&#39;t get messages") && sent.html.includes("Yard &#60;1&#62; alarm") && sent.html.includes(">2 times<"), sent.html);
  assert.ok(sent.text.includes("Problems (2):\nAlarms:\n- notify.gone") && !sent.html.includes(">Automations<"), sent.text);
  // A part that cannot be read is said, not hidden.
  S.historyMissed = () => { throw new Error("broken"); };
  await S.sendDeviceChangesEmail(); assert.ok(sent.html.includes("Problems could not be looked up"));

  require("fs").rmSync(tmp, { recursive: true, force: true });
  console.log("device changes tests passed");
})().catch(e => { console.error(e); process.exit(1); });
