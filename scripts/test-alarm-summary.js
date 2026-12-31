// Tests for the Alarm Summary (server-modules/core/summary-email.js, alarm-summary.js and what history.js gives it, D-105).
// Run: node scripts/test-alarm-summary.js
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { joinEvents, summaryContent, buildSummaryEmail, summaryPdfReport } = require(path.join(core, "summary-email"));
const { plain } = require(path.join(core, "incident-email"));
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

const armed = { alarms: ["y"], armed: true };
const events = [ev("a", 30), ev("b", 30.5), ev("a", 34), ev("d", 30.2, 10, "animal"), ev("a", 200, 20, "animal"), ev("b", 201, 20, "animal"), ev("a", 300, 20, "animal"), ev("b", 301, 20, "animal"), ev("c", 374)];
const groups = joinEvents(events, join);
assert.deepStrictEqual(groups.map(g => g.map(e => e.zoneId).join("")), ["adba", "ab", "ab", "c"], "next to each other, or back in the same zone within 5 minutes");
assert.strictEqual(joinEvents(Array.from({ length: 60 }, (_, i) => ev("a", i)), join).length, 2, "a busy street is not one event all day");

const at = min => from + min * MIN, off = (a, b) => ({ name: "Yard cam", zones: ["Zone D"], from: at(a), to: at(b) });
const summary = { from, to: from + DAY, test: false, off: [{ from: at(100), to: at(110) }], offline: [off(320, 334), off(400, 410)],
  triggered: [{ at: at(500), ended: at(504), title: "Night alarm", what: "Person detected in Zone C", way: ["Zone A"], disarmed: at(504), by: "by Alex", reported: true, pictures: [{ ...ev("c", 500).pictures[0], media_id: "main" }] }],
  changes: [{ name: "Night", on: true, at: at(400), by: "by Sam" }, { name: "Yard", on: true, at: at(400) + 500, by: "by Sam" }, { name: "Yard", on: false, at: at(450), by: "for 15 minutes, because Side Door opened" }],
  groups: groups.map((events, i) => ({ events: events.map(e => ({ ...e, ...(i < 3 ? armed : { armed: false }) })), alarms: i === 3 ? [] : [{ id: "y", name: "Yard <1>" }], path: eventPaths(events, { steps, gapMs: 60000 }) })) };
const opts = { timeZone: "Australia/Adelaide", locale: "en-AU" }, c = summaryContent(summary, opts), words = r => plain(r.head), line = (time, text) => c.rows.find(r => r.time === time && words(r).startsWith(text));
assert.deepStrictEqual([c.line, c.more], ["1 alarm triggered, nothing to check", "8 ordinary visits"], "without a severity: ordinary");
const unknown = summaryContent({ ...summary, groups: summary.groups.map(g => ({ ...g, events: g.events.map(e => ({ ...e, level: undefined, why: undefined })) })) }, opts);
assert.deepStrictEqual([unknown.line, unknown.more], [c.line, c.more], "also when the history hands over a severity that is not there");
assert.ok(c.rows.every((r, i) => !i || r.at >= c.rows[i - 1].at) && c.blocks.every((b, i) => !i || b.at >= c.blocks[i - 1].at), "the oldest first");
assert.deepStrictEqual([c.rows, c.blocks].map(x => x.map(r => r.section).filter(Boolean)), [["Tuesday 12 May"], ["Tuesday 12 May"]]);
assert.strictEqual(c.rows.filter(r => r.kind).length, 8, "every visit has its own line");
assert.ok(c.rows.filter(r => r.kind).every(r => r.pictures.length), "with its own pictures");
assert.strictEqual(line("7:30 am", "Person in Zone A").devices, "7:30 am to 7:34 am\na camera, 2 detections\nAlarm: Yard <1>");
assert.ok(line("1:14 pm", "Person in Zone C").devices.endsWith("No alarm reports this"));
assert.strictEqual(line("3:20 pm", "Night alarm triggered").devices, "Person detected in Zone C\nSomeone came through Zone A\nLasted 4 min. Disarmed at 3:24 pm by Alex\nThe full report was sent then");
assert.ok(line("8:40 am", "Overwatch was not running for 10 min") && line("12:20 pm", "Yard cam was offline for 24 min in all, 2 times"));
assert.deepStrictEqual(c.rows.filter(r => r.state).map(words), ["Night and Yard alarms armed by Sam", "Yard alarm disarmed for 15 minutes, because Side Door opened"]);
// What matters has a block of its own, and the visits between are folded.
assert.deepStrictEqual(c.blocks.map(b => [b.mark.word, words(b), b.grid?.length || 0]), [["Ordinary", "3 ordinary visits", 3], ["Check", "Overwatch was not running for 10 min", 0], ["Ordinary", "4 ordinary visits", 2],
  ["Check", "Yard cam was offline for 24 min in all, 2 times", 0], ["Ordinary", "1 ordinary visit", 1], ["Alarm", "Night alarm triggered", 0]]);
const checked = summaryContent({ ...summary, triggered: [{ ...summary.triggered[0], kind: "vehicle", zone: "Zone C", times: 3 }], groups: summary.groups.map((g, i) => (i ? g : { ...g, events: g.events.map(e => (e.zoneId === "d" ? e : { ...e, level: "check", why: "it was night" })) })) }, opts);
assert.deepStrictEqual([checked.line, checked.look.map(l => [l.mark.word, l.time, plain(l.head)]).slice(0, 1)], ["1 alarm triggered, 1 to check", [["Check", "7:30 am", "Person in Zone A, then Zone B"]]], "what belongs together is one");
const ck = checked.blocks[0], al = checked.blocks.find(b => b.level === "alarm");
assert.ok(ck.sub[0] === "Why: it was night" && ck.pictures.length === 3 && ck.time === "7:30 am to 7:34 am", JSON.stringify(ck));
assert.ok(words(al) === "Vehicle in Zone C triggered the Night alarm" && al.sub[0] === "Why: the zone was on, and Vehicle is set to Trigger this alarm" && al.sub[1] === "Triggered 3 times");
const night = min => ({ alarms: [{ id: "y", name: "Yard" }], path: null, events: [{ ...ev("b", min, 20, "vehicle"), level: "check", why: "it was night" }] }), twice = summaryContent({ ...summary, triggered: [], offline: [], off: [], groups: [night(600), night(690), night(1000)] }, opts);
assert.deepStrictEqual(twice.look.map(l => [l.time, plain(l.head)]), [["5:00 pm", "Vehicle in Zone B"], ["6:30 pm", "Vehicle in Zone B"], ["11:40 pm", "Vehicle in Zone B"]], "each has its own line");
assert.ok(twice.look.every(l => l.id && twice.blocks.some(b => b.id === l.id && b.at === l.at) && twice.rows.some(r => r.id === l.id && r.at === l.at)), "and leads to its block, and in the PDF to its row");
const linked = buildSummaryEmail({ ...summary, triggered: [], offline: [], off: [], groups: [night(600), night(690)] }, opts).html;
assert.ok(["look1", "look2"].every(id => linked.includes(`href="#${id}"`) && linked.includes(`name="${id}"`)), "in the email too");
const near = { ...ev("d", 600), alarms: ["y"], armed: false, note: "" }, other = { ...near.pictures[0], name: "Other", media_id: "o", around: true };
const picturesOf = pictures => summaryContent({ ...summary, groups: [{ ...summary.groups[0], events: [{ ...near, pictures }] }] }, opts).rows.find(r => r.kind);
assert.deepStrictEqual([picturesOf([other, near.pictures[0]]).pictures.map(p => p.name), picturesOf([other]).pictures.map(p => p.name), /No picture was received/.test(picturesOf([]).devices)], [["Cam"], ["Other"], true], "a camera nearby only when there is no other");

const mail = buildSummaryEmail(summary, opts);
assert.ok(buildSummaryEmail({ ...summary, offline: [{ ...off(320, 334), name: "Yard <1>" }] }, opts).html.includes("Yard &#60;1&#62;") && !mail.html.includes("<1>") && !/undefined|NaN|null/.test(mail.html + mail.text), mail.text);
assert.ok(mail.subject.startsWith("Alarm Summary: 1 alarm triggered, nothing to check, ") && !/Partial/.test(mail.text + mail.html), "not how the alarms are now");
assert.ok(mail.pictures.length > 4 && mail.pictures.every(p => mail.html.includes(`cid:${p.cid}`)));
// With links to "To check" in the History: each line to its own, what only the summary knows by the summary's id. Without: within the email.
{
  const review = { to: item => `https://ha.example/app/x?overwatch=${item || "review"}`, note: "" }, items = { ...summary, triggered: summary.triggered.map(a => ({ ...a, item: "alarm-1" })) }, linked = buildSummaryEmail(items, { ...opts, review }), look = summaryContent(items, opts).look;
  assert.ok(look.length > 1 && look.every(l => linked.html.includes(`href="https://ha.example/app/x?overwatch=${l.item}"`)) && look.some(l => l.item === "alarm-1") && look.some(l => l.item === `night-${summary.to}.g0`), JSON.stringify(look));
  assert.ok(linked.html.includes("Review these in HA Overwatch</a>") && linked.text.includes("overwatch=review") && !/href="#look/.test(linked.html) && /href="#look1"/.test(mail.html) && !/overwatch=/.test(mail.html + mail.text));
  assert.ok(/href="#look/.test(buildSummaryEmail({ ...items, test: true }, { ...opts, review }).html), "a test is not in the History, so what only it knows stays in the email");
}
const less = buildSummaryEmail(summary, { ...opts, maxBytes: 300, pdf: { pictures: 8 } });
assert.ok(less.pictures.length === 3 && less.pictures.some(p => p.media_id === "main") && /Every visit has its own line in the attached PDF, with 8 of \d+ pictures/.test(less.text), less.text);
// A busy morning does not take the pictures and lines of the rest of the day.
const visitAt = (min, count) => ({ events: Array.from({ length: count }, (_, i) => ev("a", min + i / 2, 10)), alarms: [{ id: "y", name: "Yard" }], path: null });
const busy = { ...summary, triggered: [], offline: [], off: [], changes: [], groups: [visitAt(0, 250), visitAt(600, 3), visitAt(900, 1)] };
const few = buildSummaryEmail(busy, opts), firsts = busy.groups.map(g => g.events[0].pictures[0].media_id), less2 = summaryPdfReport(busy, { ...opts, maxBytes: 300 });
assert.ok(firsts.every(id => few.pictures.some(p => p.media_id === id)) && few.pictures.length === 4, "a few of each visit");
assert.deepStrictEqual([less2.count, less2.rows.map(r => r.pictures.length)], [3, [1, 1, 1]], "one of each visit first");
assert.ok(few.text.split("\n").length < 25 && /3 ordinary visits/.test(few.text), few.text);
const quiet = { ...summary, groups: [], triggered: [], offline: [], off: [], changes: [] };
assert.strictEqual(summaryContent(quiet, opts).line, "No alarm was triggered, nothing to check");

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
  mailOptions: async () => opts, messageTargets: async () => [{ id: "notify.sam", name: "Sam", email: true }], incidentSettings: () => ({ max_email_mb: 20 }), notifyTargetName: t => t.slice(7), saveIncidentSettings: x => { if (x.max_email_mb > 50) throw new Error("Choose between 5 and 50 MB"); },
  eventJoin: () => join, eventPath: (events, now) => ({ path: eventPaths(events, { steps, gapMs: 60000, now }), plan: [] }), buildAlarmEffectiveState: () => ({ alarms: [{ raw_id: "n", state: "armed" }] }),
  alarmChanges: (a, b, wanted) => [{ id: "n", name: "Night", on: true, at: a + MIN, by: "by Sam" }].filter(x => wanted(x.id)),
  historyAlarms: (a, b, chosen) => went.filter(x => x.at >= a && x.at < b && x.alarms.some(id => chosen.has(id))), historyDetections: (a, b, chosen) => seen.filter(x => x.ended > a && x.ended <= b && x.alarms.some(id => chosen.has(id))),
  historySummary: (summary, targets) => { history.push(summary); return `night-${summary.to}`; }, historySent() {}, historyPdf() {},
  mediaFile: async name => { const file = path.join(root, path.basename(name)); return { file, media_id: `x/${name}` }; }, sendHaMessage: async (target, m) => { sent.push([target, m]); },
});
require(path.join(core, "severity-now"));
require(path.join(core, "alarm-summary"));
assert.deepStrictEqual(["sound", "person"].map(type => S.severityThen({ type, name: "Siren", armed: true, at: from }).level), ["ordinary", "check"], "of an old detection: by the same choices");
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
  for (const bad of [{ at: "25:00" }, { span: "week" }, { max_email_mb: 99 }]) assert.throws(() => S.saveSummarySettings(bad), e => e.status === 400);
  S.saveSummarySettings({ enabled: false }); await settle();
  assert.strictEqual(S.summaryTakes("y"), false, "off");
  now = from - 30 * MIN;
  S.saveSummarySettings({ enabled: true, targets: ["notify.sam", "bad"], span: "day", at: "07:00", alarms: ["y", "gone"], empty: false }); await settle();
  assert.deepStrictEqual([S.summaryTakes("y"), S.summaryTakes("n")], [true, false], "only the chosen alarms");
  set = await S.summarySettings();
  assert.deepStrictEqual([set.modes, set.alarms_known.map(a => a.name), set.targets], [undefined, ["Night", "Yard"], ["notify.sam"]]);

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
  assert.deepStrictEqual([sent.length, sent[0][0], sent[0][1].files.length, history[0].triggered.length, history[0].groups.map(g => g.alarms.map(a => a.name)), history[0].offline.map(o => (o.to - o.from) / MIN), history[0].off.length, history[0].from, history[0].to], [1, "notify.sam", 1, 0, [["Yard"], ["Yard"]], [12], 0, from, from + DAY]);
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
