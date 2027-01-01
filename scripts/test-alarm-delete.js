"use strict";
// Home and Away are ordinary alarms (D-124): a deleted one stays away, also with no alarms left. Run: node scripts/test-alarm-delete.js
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const mods = path.join(__dirname, "../ha-overwatch/overwatch/server-modules");
const S = require(path.join(mods, "core/shared"));
const dir = S.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ow-del-")), file = path.join(dir, "config/alarms.json");
S.bumpDataVersion = () => {};
require(path.join(mods, "core/zones-pins-floors"));
const routes = require(path.join(mods, "routes/alarms"));
const quiet = console.log, errors = console.error;
console.log = () => {};

const names = () => S.loadAlarms().map(a => a.name);
let answer;
routes.init({ json: (_, x) => { answer = x; }, err: (_, message, status) => { answer = { status, message }; }, readBody: async req => req.body,
  loadAlarms: S.loadAlarms, saveAlarms: S.saveAlarms, syncAlarmResponseAutomations: async () => ({ ok: true }) });
S.renameAlarmsInAutomations = async () => {};
const post = body => routes.handle({ method: "POST", body }, {}, "/ow/alarms", "", { role: "admin" });
const yard = { id: "alarm_1", name: "Yard", role: "custom", members: { floor_ids: [], group_ids: [], zone_ids: [] } };
// What a page from before D-124 puts in front of everything it saves.
const old = [{ id: "home", name: "Home", role: "home", builtin: true }, { id: "away", name: "Away", role: "away", builtin: true }];

(async () => {
  assert.deepStrictEqual(names(), ["Away", "Home"], "a new home starts with both");
  const [away, home] = S.loadAlarms();
  await post([home, yard]);
  assert.deepStrictEqual(names(), ["Home", "Yard"], "Away deleted");
  await post([...old, yard]);
  assert.deepStrictEqual(names(), ["Home", "Yard"], "a page that was already open does not bring Away back, and keeps Home");
  await post([yard]);
  await post([...old, { ...yard, name: "Garden" }]);
  assert.deepStrictEqual(names(), ["Garden"], "what such a page saves does count");
  await post([yard, away]);
  assert.deepStrictEqual(names(), ["Yard", "Away"], "someone who was editing it may save it again");
  // Nor does such a page lose what it does not know of an action (D-127); a newer one may take it away.
  const light = { id: "l", type: "light", entities: ["light.x"] }, saved = () => S.loadAlarms()[0].responses.shared.actions[0];
  await post([{ ...yard, responses: { shared: { actions: [{ ...light, scopes: ["zone_off"], maintain_state: true, repeat_s: 0 }] } } }]);
  await post([{ ...yard, responses: { shared: { actions: [light] } } }]);
  assert.deepStrictEqual([saved().scopes, saved().maintain_state], [["zone_off"], true]);
  await post([{ ...yard, responses: { shared: { actions: [{ ...light, scopes: [], maintain_state: false, repeat_s: 0 }] } } }]);
  assert.deepStrictEqual([saved().scopes, saved().maintain_state], [[], false]);
  await post([]);
  assert.deepStrictEqual(names(), [], "no alarms left");
  assert.strictEqual(fs.readFileSync(file, "utf8"), "[]", "and none after a restart");
  await post([yard]);
  await post(null);
  assert.strictEqual(answer.status, 400);
  assert.deepStrictEqual(names(), ["Yard"], "a request without a list deletes nothing");
  console.error = () => {};
  fs.writeFileSync(file, "[{");
  assert.deepStrictEqual(names(), ["Yard"], "a file that cannot be read changes nothing");
  console.error = errors;
  fs.rmSync(dir, { recursive: true });
  quiet("alarm delete tests passed");
})().catch(e => { console.error(e); process.exit(1); });
