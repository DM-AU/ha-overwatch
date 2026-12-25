// Tests for the Alarm Summary (server-modules/core/summary-email.js, alarm-summary.js and what history.js gives it, D-105).
// Run: node scripts/test-alarm-summary.js
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { joinEvents, summaryContent, buildSummaryEmail, summaryPdfReport } = require(path.join(core, "summary-email"));
const { eventPaths } = require(path.join(core, "event-path"));
const { incidentPdf } = require(path.join(core, "incident-pdf"));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "ow-summary-"));
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));

// The zones a, b, c and d lie in a row.
const steps = (a, b) => Math.abs(a.charCodeAt(0) - b.charCodeAt(0)), join = { near: (a, b) => steps(a, b) <= 2, gapMs: 60000 };
const MIN = 60000, DAY = 1440 * MIN, from = Date.UTC(2026, 4, 11, 21, 30);   // 7:00 am in Adelaide, half an hour off the others
let n = 0;
const ev = (zone, min, sec = 20, type = "person", more) => ({ key: `k${++n}`, entity: `s.${zone}.${type}`, type, name: `${zone} camera`, zoneId: zone, zone: `Zone ${zone.toUpperCase()}`, at: from + min * MIN, until: from + min * MIN + sec * 1000,
  pictures: [{ name: "Cam", at: from + min * MIN + 1000, bytes: 100, file: `/x/${n}.jpg`, media_id: `m${n}`, content_type: "image/jpeg" }], ...more });

const events = [ev("a", 30), ev("b", 30.5), ev("a", 34), ev("d", 30.2, 10, "animal"), ev("a", 200, 20, "animal"), ev("b", 201, 20, "animal"), ev("a", 300, 20, "animal"), ev("b", 301, 20, "animal"), ev("c", 374)];
const groups = joinEvents(events, join);
assert.deepStrictEqual(groups.map(g => g.map(e => e.zoneId).join("")), ["adba", "ab", "ab", "c"], "next to each other, or back in the same zone within 5 minutes");
assert.strictEqual(joinEvents(Array.from({ length: 60 }, (_, i) => ev("a", i)), join).length, 2, "a busy street is not one event all day");

const at = min => from + min * MIN, off = (a, b) => ({ name: "Yard cam", zones: ["Zone D"], from: at(a), to: at(b) });
const summary = { from, to: from + DAY, test: false, off: [{ from: at(100), to: at(110) }], offline: [off(320, 334), off(400, 410)],
  alarms: [{ name: "Night", state: "disarmed", triggered: 1, seen: 0 }, { name: "Yard <1>", state: "partial", triggered: 0, seen: 3 }],
  triggered: [{ at: at(500), ended: at(504), title: "Night alarm", what: "Person detected in Zone C", way: ["Zone A"], disarmed: at(504), by: "by Alex", reported: true, picture: { ...ev("c", 500).pictures[0], media_id: "main" } }],
  changes: [{ name: "Night", on: true, at: at(400), by: "by Sam" }, { name: "Yard", on: true, at: at(400) + 500, by: "by Sam" }, { name: "Yard", on: false, at: at(450), by: "for 15 minutes, because Side Door opened" }],
  groups: groups.map((events, i) => ({ events, by: i === 3 ? [] : ["Yard <1>"], path: eventPaths(events, { steps, gapMs: 60000 }) })) };
const opts = { timeZone: "Australia/Adelaide", locale: "en-AU" }, c = summaryContent(summary, opts), rows = Object.fromEntries(c.sections.map(s => [s.title, s.rows]));
assert.strictEqual(c.line, "1 alarm triggered, 4 other detections");
assert.deepStrictEqual(Object.keys(rows), ["Triggered", "Other detections", "Needs a look"]);
assert.deepStrictEqual([rows.Triggered[0].time, rows.Triggered[0].head, rows.Triggered[0].text], ["3:20 pm, for 4 min", "Night alarm: person detected in Zone C", "Someone came through Zone A. It was disarmed at 3:24 pm by Alex. The full report was sent then."]);
assert.deepStrictEqual(rows["Other detections"].map(r => [r.time, r.times]), [["7:30 am to 7:34 am", 1], ["2 times", 2], ["1:14 pm", 1]]);
assert.ok(/^Yard <1> alarm\. .*At 10:20 am and 12:00 pm\. The pictures are of one/.test(rows["Other detections"][1].text) && rows["Other detections"][2].text === "No alarm reports this.", rows["Other detections"][1].text);
assert.deepStrictEqual(rows["Needs a look"].map(l => [l.time, l.head]), [["8:40 am to 8:50 am", "Overwatch was not running"], ["2 times", "Yard cam was offline for 24 min in all"]]);
assert.deepStrictEqual(c.changes.map(x => x.text), ["Night and Yard armed by Sam", "Yard disarmed for 15 minutes, because Side Door opened"]);

const mail = buildSummaryEmail(summary, opts);
assert.ok(mail.html.includes("Yard &#60;1&#62;") && !mail.html.includes("<1>") && !/undefined|NaN|null/.test(mail.html + mail.text), mail.text);
assert.ok(mail.subject.startsWith("Alarm Summary: 1 alarm triggered, 4 other detections, ") && /Yard <1>: Partial\. Triggered: 0\. Detections: 3/.test(mail.text), mail.subject);
assert.ok(mail.pictures.length > 4 && mail.pictures.every(p => mail.html.includes(`cid:${p.cid}`)));
const less = buildSummaryEmail(summary, { ...opts, maxBytes: 300, pdf: { pictures: 9 } });
assert.ok(less.pictures.length === 3 && less.pictures[0].media_id === "main" && /This email shows 3 of \d+ pictures\. The attached PDF has more/.test(less.text), "the alarm's first, then one of each line");
const quiet = { ...summary, groups: [], triggered: [], offline: [], off: [], changes: [] };
assert.strictEqual(summaryContent(quiet, opts).line, "No alarm was triggered, no detections");

// The server's own part, with what is around it replaced.
process.env.OW_NO_TIMERS = "1";
const S = require(path.join(core, "shared")), sent = [], history = [];
let camera = "idle", now = from - 60 * MIN, seen = [], went = [];
fs.mkdirSync(path.join(root, "config"));
fs.writeFileSync(path.join(root, "config", "night_summary.json"), JSON.stringify({ enabled: true, targets: ["notify.sam"], from: "20:00", until: "06:30", zones: ["a"], empty: true }));
const alarms = [{ id: "n", name: "Night", report: { enabled: true, targets: ["notify.sam", "notify.kim"] } }, { id: "y", name: "Yard", detection_reports: { armed: ["person"], emails: ["notify.kim"] } }];
Object.assign(S, {
  DATA_DIR: root, haListenerConnected: true, serverHaStates: { get "camera.d"() { return { state: camera }; } }, cameraMerges: { working: id => id }, cameraName: id => id, zoneCameraIds: ids => ids.map(id => `camera.${id}`),
  loadZones: () => ["a", "b", "d", "in"].map(id => ({ id, name: `Zone ${id}` })), loadGroups: () => [], loadFloors: () => [], loadAlarms: () => alarms, alarmSelectedZones: (a, zones) => zones.filter(z => (a.id === "y" ? ["d"] : ["b"]).includes(z.id)),
  mailOptions: async () => opts, messageTargets: async () => [{ id: "notify.sam", name: "Sam", email: true }], incidentSettings: () => ({ max_email_mb: 20 }), notifyTargetName: t => t.slice(7),
  eventJoin: () => join, eventPath: (events, now) => ({ path: eventPaths(events, { steps, gapMs: 60000, now }), plan: [] }), buildAlarmEffectiveState: () => ({ alarms: [{ raw_id: "n", state: "armed" }] }),
  alarmChanges: (a, b, wanted) => [{ id: "n", name: "Night", on: true, at: a + MIN, by: "by Sam" }].filter(x => wanted(x.id)),
  historyAlarms: (a, b, chosen) => went.filter(x => x.at >= a && x.at < b && x.alarms.some(id => chosen.has(id))), historyDetections: (a, b, chosen) => seen.filter(x => x.ended > a && x.ended <= b && x.alarms.some(id => chosen.has(id))),
  historySummary: (summary, targets) => { history.push(summary); return `night-${summary.to}`; }, historySent() {}, historyPdf() {},
  mediaFile: async name => { const file = path.join(root, path.basename(name)); return { file, media_id: `x/${name}` }; }, sendHaMessage: async (target, m) => { sent.push([target, m]); },
});
require(path.join(core, "alarm-summary"));
const settle = () => new Promise(r => setTimeout(r, 80)), tick = async to => { now = to; await S.summaryTick(now); };
(async () => {
  for (const x of [summary, quiet]) assert.strictEqual((await incidentPdf(summaryPdfReport(x, opts))).subarray(0, 5).toString(), "%PDF-");
  const real = Date.now; Date.now = () => now;

  // The overnight summary goes on as it was.
  let set = await S.summarySettings();
  assert.deepStrictEqual([set.enabled, set.at, set.span, set.night_from, set.zones, set.empty, set.alarms], [true, "06:30", "night", "20:00", ["a"], true, null]);
  await tick(from + 5 * 60 * MIN); assert.ok(!S.summaryWants("a"), "not by day");
  await tick(from + 13.5 * 60 * MIN); assert.ok(S.summaryWants("a") && !S.summaryWants("b"), "in the evening, only the chosen zones");

  // A whole day, for one alarm.
  for (const bad of [{ at: "25:00" }, { span: "week" }, { mode: { alarm: "x", kind: "seen", value: "sum" } }, { mode: { kind: "seen", value: "x" } }]) assert.throws(() => S.saveSummarySettings(bad), e => e.status === 400);
  S.saveSummarySettings({ enabled: false }); await settle();
  assert.deepStrictEqual(S.summaryTakes("y", "seen"), { now: true, summary: false }, "off: every alarm emails at once");
  S.saveSummarySettings({ mode: { kind: "seen", value: "sum" } });
  assert.strictEqual(S.summaryTakes("y", "seen").now, true, "summary only, but there is no summary");
  now = from - 30 * MIN;
  S.saveSummarySettings({ enabled: true, targets: ["notify.sam", "bad"], span: "day", at: "07:00", alarms: ["y", "gone"], empty: false }); await settle();
  assert.deepStrictEqual([S.summaryTakes("y", "seen"), S.summaryTakes("y", "triggered"), S.summaryTakes("n", "seen")], [{ now: false, summary: true }, { now: true, summary: true }, { now: true, summary: false }], "an alarm that is not in it emails at once");
  set = await S.summarySettings();
  assert.deepStrictEqual([set.missing, set.alarms_known.map(a => [a.triggered.can, a.seen.can, a.seen.any]), set.targets], [[{ name: "kim", alarms: ["Yard"] }], [[true, false, false], [false, true, true]], ["notify.sam"]]);

  for (let m = -30; m < 0; m += 2) await tick(from + m * MIN);
  assert.strictEqual(sent.length, 0);
  await tick(from); await settle(); assert.strictEqual(sent.length, 0, "nothing happened: nothing is sent");
  const own = { ...ev("a", 5), used: false }; S.summaryEvent(own); S.summaryEvent(ev("b", 6)); S.summaryEvent(ev("a", 7, 20, "motion")); assert.strictEqual(own.used, true, "its pictures are kept");
  const visit = (id, min, alarms = ["y"]) => ({ id, ended: from + min * MIN + 20000, alarms, path: { tracks: [], two: false }, events: [ev("d", min)] });
  seen = [visit("one", 60), visit("other alarm", 61, ["n"]), { ...visit("same", 5), events: [own] }];
  went = [{ alarms: ["n"], at: from + 70 * MIN, entity: "", seen: 0 }];
  for (let m = 1; m <= 1439; m += 2) { camera = m > 200 && m < 212 ? "unavailable" : "idle"; await tick(from + m * MIN); }
  const kept = JSON.parse(fs.readFileSync(path.join(root, "config", "summary_log.json"), "utf8")); assert.strictEqual(kept.events.length, 1, "a restart finds the day");
  assert.strictEqual(sent.length, 0);
  await tick(from + DAY); await settle(); await settle();
  assert.deepStrictEqual([sent.length, sent[0][0], sent[0][1].files.length, history[0].triggered.length, history[0].groups.map(g => g.by), history[0].offline.map(o => (o.to - o.from) / MIN), history[0].off.length, history[0].from, history[0].to], [1, "notify.sam", 1, 0, [["Yard"], ["Yard"]], [12], 0, from, from + DAY]);
  await tick(from + DAY + MIN); await settle(); assert.strictEqual(sent.length, 1, "once");
  // One that ended just before, and was ready just after it, is in the next.
  seen.push(visit("late", 1439));
  await tick(from + DAY + 300 * MIN); await tick(from + 2 * DAY); await settle(); await settle();
  assert.deepStrictEqual([sent.length, history[1].groups.length, history[1].groups[0].events[0].zoneId, history[1].off.length], [2, 1, "d", 2]);
  // Another time: the next one goes on from the last.
  S.saveSummarySettings({ at: "09:00" }); await settle(); seen.push(visit("early", 2 * 1440 + 30));
  await tick(from + 2 * DAY + 60 * MIN); await tick(from + 2 * DAY + 120 * MIN); await settle(); await settle();
  assert.deepStrictEqual([sent.length, history[2].from, history[2].to], [3, from + 2 * DAY, from + 2 * DAY + 120 * MIN]);
  assert.deepStrictEqual(await S.testAlarmSummary(), { sent: 1 }); assert.ok(sent[3][1].subject.startsWith("Test: Alarm Summary"));
  Date.now = real;
  console.log("Alarm Summary tests passed");
})().catch(e => { console.error(e); process.exit(1); });
