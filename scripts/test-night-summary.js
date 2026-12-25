// Tests for the overnight summary (server-modules/core/night-email.js, night-pdf.js, night-summary.js, D-095).
// Run: node scripts/test-night-summary.js
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { nightEvents, nightContent, buildNightEmail, nightPdfReport } = require(path.join(core, "night-email"));
const { eventPaths } = require(path.join(core, "event-path"));
const { incidentPdf } = require(path.join(core, "incident-pdf"));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "ow-night-"));
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));

// The zones a, b, c and d lie in a row.
const steps = (a, b) => Math.abs(a.charCodeAt(0) - b.charCodeAt(0)), join = { near: (a, b) => steps(a, b) <= 2, gapMs: 60000 };
const from = Date.UTC(2026, 4, 12, 10, 30), MIN = 60000;   // 8:00 pm in Adelaide, half an hour off the others
let n = 0;
const ev = (zone, min, sec = 20, type = "person", more) => ({ key: `k${++n}`, entity: `s.${zone}.${type}`, type, name: `${zone} camera`, zoneId: zone, zone: `Zone ${zone.toUpperCase()}`, at: from + min * MIN, until: from + min * MIN + sec * 1000,
  pictures: [{ name: "Cam", at: from + min * MIN + 1000, bytes: 100, file: `/x/${n}.jpg`, media_id: `m${n}`, content_type: "image/jpeg" }], ...more });

const events = [ev("a", 30), ev("b", 30.5), ev("a", 34), ev("d", 30.2, 10, "animal"), ev("a", 200, 20, "animal"), ev("b", 201, 20, "animal"), ev("a", 300, 20, "animal"), ev("b", 301, 20, "animal"), ev("c", 374)];
const groups = nightEvents(events, join);
assert.deepStrictEqual(groups.map(g => g.map(e => e.zoneId).join("")), ["adba", "ab", "ab", "c"], "next to each other, or back in the same zone within 5 minutes");
assert.strictEqual(nightEvents([ev("a", 0), ev("a", 6)], join).length, 2);
assert.strictEqual(nightEvents(Array.from({ length: 60 }, (_, i) => ev("a", i)), join).length, 2, "a busy street is not one event all night");

const night = { from, to: from + 630 * MIN, zones: ["Zone A", "Zone B", "Zone C", "Zone D", "Zone <E>"], off: [{ from: from + 100 * MIN, to: from + 110 * MIN }],
  offline: [{ name: "Yard cam", zones: ["Zone D"], from: from + 320 * MIN, to: from + 334 * MIN }],
  alarms: [{ at: from + 374 * MIN, title: "Night alarm", what: "Person detected in Zone C", way: ["Zone A"], entity: "s.c.person", seen: from + 374 * MIN, disarmed: from + 375 * MIN, by: "by Alex", reported: true }],
  groups: groups.map(events => ({ events, path: eventPaths(events, { steps, gapMs: 60000 }) })) };
const opts = { timeZone: "Australia/Adelaide", locale: "en-AU" }, c = nightContent(night, opts);
assert.ok(c.when.startsWith("Tuesday 12 May, 8:00 pm to Wednesday 13 May 2026, 6:30 am") || c.when.startsWith("Tuesday, 12 May"), c.when);
assert.deepStrictEqual([c.hours.length, c.hours[0].label, c.hours.map(h => h.count).join("")], [11, "8 pm", "10010110000"]);
assert.deepStrictEqual(c.look.map(l => l.head), ["Overwatch was not running", "Yard cam was offline", "Night alarm was triggered"]);
assert.ok(/those 14 minutes/.test(c.look[1].text) && c.look[2].text === "Person detected in Zone C. Someone came through Zone A. It was disarmed at 2:15 am by Alex. The full alarm report was sent then.", c.look[2].text);
assert.ok(c.summary.startsWith("There were 4 events, with people and animals. One of them triggered an alarm. Three things need a look."), c.summary);
assert.deepStrictEqual([c.quiet, c.paths.length, c.paths[1].time, c.paths[2].alarm], [["Zone <E>"], 3, "2 times", true]);
assert.ok(/^At 11:20 pm and 1:00 am\. The pictures are of one/.test(c.paths[1].note) && c.paths[2].note === "This triggered an alarm.", c.paths[1].note);

const mail = buildNightEmail(night, opts);
assert.ok(mail.html.includes("Zone &#60;E&#62;") && !mail.html.includes("<E>") && !/undefined|NaN|null/.test(mail.html + mail.text));
assert.ok(mail.pictures.length > 4 && mail.pictures.every(p => mail.html.includes(`cid:${p.cid}`)));
const less = buildNightEmail(night, { ...opts, maxBytes: 300, pdf: { pictures: 9 } });
assert.ok(less.pictures.length === 3 && less.pictures[0].media_id === "m9" && /This email shows 3 of \d+ pictures\. The attached PDF has more/.test(less.text), "the alarm's first, then one of each path");
const quiet = { ...night, groups: [], alarms: [], offline: [], off: [] };
assert.ok(/Nothing was seen\./.test(buildNightEmail(quiet, opts).text) && !/Paths/.test(buildNightEmail(quiet, opts).html));

// The server's own part: from the first tick of the night to the email in the morning.
process.env.OW_NO_TIMERS = "1";
const S = require(path.join(core, "shared")), sent = [], history = [];
let state = "idle", now = from - 5 * MIN;
Object.assign(S, {
  DATA_DIR: root, haListenerConnected: true, serverHaStates: { get "camera.d"() { return { state }; } }, cameraMerges: { working: id => id }, cameraName: id => id, zoneCameraIds: ids => ids.map(id => `camera.${id}`),
  loadZones: () => ["a", "b", "d", "in"].map(id => ({ id, name: `Zone ${id}` })), mailOptions: async () => opts, messageTargets: async () => [{ id: "notify.sam", name: "Sam", email: true }], incidentSettings: () => ({ max_email_mb: 20 }),
  eventJoin: () => join, eventPath: (events, now) => ({ path: eventPaths(events, { steps, gapMs: 60000, now }), plan: [] }), historyAlarms: () => [], historyNight: (night, targets) => { history.push(night); return `night-${night.to}`; }, historySent() {}, historyPdf() {},
  recentDetections: () => [], mediaFile: async name => { const file = path.join(root, path.basename(name)); return { file, media_id: `x/${name}` }; }, sendHaMessage: async (target, m) => { sent.push([target, m]); },
});
require(path.join(core, "night-summary"));
const settle = () => new Promise(r => setTimeout(r, 60));
(async () => {
  for (const report of [nightPdfReport(night, opts), nightPdfReport(quiet, opts)]) assert.strictEqual((await incidentPdf(report)).subarray(0, 5).toString(), "%PDF-");
  await S.nightTick(from + MIN); S.nightEvent(ev("a", 2)); assert.ok(!S.nightWants("a"), "off until turned on");
  for (const bad of [{ from: "25:00" }, { from: "06:30" }]) assert.throws(() => S.saveNightSettings(bad), e => e.status === 400);
  const day = Date.now; Date.now = () => now;
  S.saveNightSettings({ enabled: true, targets: ["notify.sam", "bad"], zones: ["a", "b", "d", "nowhere"] }); await settle();
  assert.ok(!S.nightWants("a"), "not by day");
  now = from; await S.nightTick(now); assert.ok(S.nightWants("a") && !S.nightWants("in"), "indoor zones only when chosen");
  const seen = { ...ev("a", 5), used: false }; S.nightEvent(seen); S.nightEvent(ev("in", 6)); S.nightEvent(ev("b", 5.5, 20, "motion")); assert.strictEqual(seen.used, true, "its pictures are kept");
  state = "unavailable"; now += 10 * MIN; await S.nightTick(now); state = "idle"; now += 10 * MIN; await S.nightTick(now); state = "unavailable"; now += MIN; await S.nightTick(now); state = "idle"; now += MIN; await S.nightTick(now);
  const kept = JSON.parse(fs.readFileSync(path.join(root, "config", "night_log.json"), "utf8")).night; assert.strictEqual(kept.events.length, 1, "a restart finds the night");
  now = from + 630 * MIN; await S.nightTick(now); await settle(); await settle();
  assert.deepStrictEqual([sent.length, sent[0][0], sent[0][1].files.length, history[0].groups.length, history[0].offline.map(o => (o.to - o.from) / MIN), history[0].off.length], [1, "notify.sam", 1, 1, [10], 3]);
  assert.ok(!S.nightWants("a"));
  now += 14 * 60 * MIN; await S.nightTick(now); now += MIN; await S.nightTick(now); now = from + (1440 + 630) * MIN; S.nightEvent(ev("in", 0));
  Date.now = day;
  console.log("Overnight summary tests passed");
})().catch(e => { console.error(e); process.exit(1); });
