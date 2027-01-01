// Tests for the history of alarms and reports (server-modules/core/history-store.js, history.js, D-092).
// Run: node scripts/test-history.js
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { createHistoryStore } = require(path.join(core, "history-store"));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "ow-history-"));
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));

// The files.
{
  const dir = path.join(root, "store"), make = () => createHistoryStore({ dir }), at = day => Date.parse(`${day}T10:00:00Z`);
  let store = make();
  assert.ok(!store.exists() && !store.find().entries.length);
  for (const day of ["2026-10-05", "2026-11-05", "2026-12-05", "2026-12-06"]) store.put(`alarm-${at(day)}`, { kind: "alarm", at: at(day) }, { day });
  store.put(`alarm-${at("2026-11-05")}`, { ended: 5 });
  store = make();   // a restart
  const days = r => r.entries.map(e => new Date(e.at).toISOString().slice(5, 10)).join();
  assert.strictEqual(days(store.find()), "12-06,12-05,11-05,10-05", "newest first");
  const page = store.find({ limit: 2 });
  assert.deepStrictEqual([days(page), page.more], ["12-06,12-05", true]);
  assert.deepStrictEqual([days(store.find({ before: page.entries[1].at })), store.find({ before: page.entries[1].at }).more], ["11-05,10-05", false], "the next page");
  assert.strictEqual(days(store.find({ after: at("2026-12-06") })), "12-06");
  const one = store.get(`alarm-${at("2026-11-05")}`);
  assert.deepStrictEqual([one.ended, one.at, store.detail(one.id)], [5, at("2026-11-05"), { day: "2026-11-05" }], "a change keeps the rest");
  store.forgetBefore(at("2026-11-20"));
  assert.strictEqual(days(store.find()), "12-06,12-05,11-05", "whole months only");
  assert.strictEqual(store.detail(`alarm-${at("2026-10-05")}`), null);
  for (const bad of ["../../auth", "alarm-../../x", "alarm-1766656800000-../x", ""]) assert.deepStrictEqual([store.get(bad), store.detail(bad)], [null, null], bad);
}

// What goes in, with the server's own parts around it replaced.
(async () => {
  process.env.OW_NO_TIMERS = "1";
  const S = require(path.join(core, "shared")), media = path.join(root, "media"), queued = [];
  let live = null, liveVisit = null;
  Object.assign(S, {
    DATA_DIR: root, serverHaStates: { "notify.sam": { attributes: { friendly_name: "Sam" } } },
    mediaPath: name => path.join(media, name), incidentSettings: () => ({ keep_days: 30, history_months: 12 }), mailOptions: async () => ({ timeZone: "UTC", locale: "en-AU" }),
    openIncident: () => live, openDetectionReport: () => liveVisit,
    queueIncidentReport: (i, targets) => queued.push(["incident", i.pictures.length, targets.join()]), queueDetectionReport: (r, targets) => queued.push(["detection", targets.join()]),
  });
  require(path.join(core, "history"));
  const t = Date.now() - 600000, picture = name => { const file = path.join(media, "incidents", String(t), name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, "x"); return file; };
  const file = picture("1.jpg"), second = picture("2.jpg");
  const incident = {
    id: String(t), started: t, triggeredAt: t, endedAt: null, alarms: { n: { name: "Night", triggered: true, on: true } }, held: { x: 1 },
    events: [{ id: 1, kind: "detected", at: t, type: "person", name: "Yard person", zone: "Back Yard" }, { id: 2, kind: "triggered", at: t, alarm: "n", name: "Night" }],
    pictures: [{ event: 1, at: t, name: "Yard", file }, { event: 1, at: t + 90000, name: "Yard", file: second }], open: [],
  };
  const id = `alarm-${t}`, only = (kind = "") => S.historyList({ kind }).entries;

  // In the list from the moment it goes off, and not before.
  S.historyOpenIncidents([{ ...incident, triggeredAt: null }]);
  assert.strictEqual(only().length, 0, "an entry delay is not an alarm");
  live = incident;
  S.historyOpenIncidents([incident]);
  assert.deepStrictEqual([only()[0].title, only()[0].what, only()[0].ongoing], ["Night alarm", "Person detected in Back Yard", true]);
  assert.ok((await S.historyEntry(id)).rows.length >= 2, "its timeline so far");
  live = null;
  assert.strictEqual(only()[0].ongoing, false, "not going on for ever when the add-on lost it");
  live = incident;
  S.historyAlarmAlert(["n"], [{ target: "notify.mobile_app_alex_phone", ok: true }]);
  S.historyAlarmAlert(["other"], [{ target: "notify.x", ok: true }]);
  live = null;
  S.historyIncident({ ...incident, endedAt: t + 240000 }, { targets: ["notify.sam", "notify.kim"] });
  assert.deepStrictEqual(only()[0].sent.map(s => [s.name, s.channel, s.state]), [["Alex phone", "alert", "sent"], ["Sam", "report", "waiting"], ["Kim", "report", "waiting"]]);
  S.historySent(id, { target: "notify.sam", channel: "report", part: false, state: "sent" });
  S.historySent(id, { target: "notify.kim", channel: "report", part: false, state: "trying", error: "refused", next: 1 });
  let e = await S.historyEntry(id);
  assert.deepStrictEqual([e.ended - e.at, e.missed, e.can_send, e.pdf, e.pictures.map(p => p.file)], [240000, true, true, false, ["1.jpg", "2.jpg"]]);
  assert.strictEqual(S.historyList().missed, 1);
  assert.ok(e.facts.some(([k, v]) => k === "Triggered by" && /^Person in .*, seen by Yard person$/.test(v)));

  // Files: only its own.
  fs.writeFileSync(path.join(root, "secret.jpg"), "x");
  assert.deepStrictEqual(S.historyFile(id, "1.jpg"), { file, type: "image/jpeg" });
  for (const bad of ["../../../secret.jpg", "secret.jpg", "pdf", ""]) assert.strictEqual(S.historyFile(id, bad), null, bad);
  picture("report.pdf");
  assert.strictEqual(S.historyFile(id, "pdf").type, "application/pdf");

  // Again: to who missed it, else to everyone, and without a picture that is gone.
  assert.deepStrictEqual(S.historySendAgain(id), { targets: ["Kim"] });
  S.historySent(id, { target: "notify.kim", channel: "report", part: false, state: "sent" });
  fs.rmSync(second);
  S.historySendAgain(id);
  assert.deepStrictEqual(queued, [["incident", 2, "notify.kim"], ["incident", 1, "notify.sam,notify.kim"]]);
  fs.rmSync(file);
  e = await S.historyEntry(id);
  assert.deepStrictEqual([e.gone, e.can_send, e.pictures.length, e.rows.length >= 2], [true, false, 0, true], "the words stay");
  assert.throws(() => S.historySendAgain(id));

  // Detections that were too short (D-127): one entry for those of an hour, only under their own button.
  const shortOne = { alarm: "n", alarm_name: "Night", zone: "y", zone_name: "Back Yard", type: "person", at: t - 3000000, ms: 4000, need_ms: 10000, names: ["Yard person"] };
  S.historyTooShort(shortOne); S.historyTooShort({ ...shortOne, alarm: "o", alarm_name: "Other", need_ms: 15000 });
  assert.deepStrictEqual(only("short").map(x => x.title), ["Too short: Person in Back Yard, 4 seconds"], "the same one, for two alarms");
  S.historyTooShort({ ...shortOne, at: shortOne.at + 600000, ms: 1000 }); S.historyTooShort({ ...shortOne, type: "animal" });
  assert.deepStrictEqual(only("short").map(x => [x.title, x.what]).sort(), [["Too short: Animal in Back Yard, 4 seconds", "It did not last long enough for Night"], ["Too short: Person in Back Yard, 2 times", "It did not last long enough for Night, Other"]]);
  const shortRows = (await S.historyEntry(only("short").find(x => x.title.includes("Person")).id)).rows;
  assert.deepStrictEqual(shortRows.map(r => r.text || r.head || r.title).length, 2);
  assert.ok(JSON.stringify(shortRows[1]).includes("It had to last 10 seconds for Night, and 15 seconds for Other."));
  assert.ok(only().every(x => x.kind !== "short") && !S.reviewList({ ordinary: true }).items.some(i => i.id.startsWith("short")));

  // An alarm that does not report.
  S.historyIncident({ ...incident, id: String(t + 1), triggeredAt: t + 1, endedAt: t + 5000, pictures: [] }, { quiet: true });
  assert.deepStrictEqual([only()[0].reason, only()[0].sent, (await S.historyEntry(`alarm-${t + 1}-q`)).can_send], ["off", [], false]);

  // Detection reports: one entry for a visit, whoever is told and however.
  const visit = { id: `${t + 5000}-1`, name: "Garden", started: t + 5000, lastSeen: t + 6000, events: [{ key: "k", entity: "b", type: "animal", name: "Yard animal", zoneId: "y", zone: "Back Yard", armed: false, at: t + 5000, until: null }] };
  liveVisit = { ...visit, pictures: {}, notes: null, part: true };
  S.historyVisits([visit], []);
  assert.deepStrictEqual([only("seen")[0].title, only("seen")[0].ongoing, only("seen")[0].reason], ["Animal in Back Yard", true, ""]);
  const quietOne = { ...visit, id: `${t + 5500}-2`, started: t + 5500 };
  S.historyVisits([visit, quietOne], [], v => v.id === quietOne.id);
  assert.deepStrictEqual(only("seen").map(x => x.reason), ["summary", ""], "only in the Alarm Summary, also while it goes on");
  S.historyVisits([visit], [quietOne], v => v.id === quietOne.id);
  assert.strictEqual(only("seen")[0].reason, "summary");
  assert.strictEqual(S.historyList({ kind: "seen" }).entries.length, 2);
  liveVisit = null;
  const seenPicture = path.join(media, "detections", "a.jpg");
  fs.mkdirSync(path.dirname(seenPicture), { recursive: true }); fs.writeFileSync(seenPicture, "x");
  S.historyVisits([], [visit, visit]);
  S.historyDetectionReport({ ...visit, ended: visit.lastSeen, part: false, pictures: { k: [{ name: "Yard", at: t + 5100, bytes: 1, media_id: "m", file: seenPicture }] }, notes: { k: "" } }, ["notify.sam"]);
  S.historyVisits([], [visit]);
  e = await S.historyEntry(`seen-${visit.id}`);
  assert.deepStrictEqual([e.pictures.length, e.ongoing, e.ended, e.sent.length], [1, false, visit.lastSeen, 1], "the pictures are not lost to a visit without");

  // "To check": the alarm, a visit that needs checking, and of a summary only what has no entry of its own.
  const alarmsLeft = S.reviewList().items.map(i => i.id);
  assert.deepStrictEqual(alarmsLeft, [id, `alarm-${t + 1}-q`], "an animal is ordinary, and nothing that goes on is in it");
  const person = { ...visit, id: `${t + 7000}-3`, started: t + 7000, lastSeen: t + 8000, events: [{ ...visit.events[0], key: "p", type: "person", name: "Yard person", at: t + 7000, until: t + 8000, level: "check", why: "it was night", alarms: ["n"] }] }, seen = `seen-${person.id}`;
  const reported = { ...person, ended: person.lastSeen, part: false, pictures: { p: [{ name: "Yard", at: t + 7100, bytes: 1, media_id: "m", file: seenPicture }] }, notes: null };
  liveVisit = person; S.historyVisits([person], []); liveVisit = null;
  S.historyVisits([], [person]); S.historyDetectionReport(reported, []);
  const offline = { name: "Gate camera", zones: ["Gate"], from: t + 500, to: t + 600500 }, other = { ...person.events[0], key: "q", zoneId: "s", zone: "Shed", at: t + 9000, until: t + 9500, alarms: [], pictures: [] };
  const night = S.historySummary({ from: t - 9000000, to: t + 700000, triggered: [], changes: [], offline: [offline], off: [], groups: [{ item: seen, alarms: [{ id: "n", name: "Night" }], events: person.events.map(x => ({ ...x, pictures: [] })) }, { alarms: [], events: [other] }] }, []);
  let todo = S.reviewList();
  assert.deepStrictEqual([todo.left, todo.items.map(i => [i.id, i.what, i.level, i.title])], [5, [
    [id, "alarm", "alarm", "Person in Back Yard triggered the Night alarm"], [`alarm-${t + 1}-q`, "alarm", "alarm", "Person in Back Yard triggered the Night alarm"], [`${night}.g0`, "gap", "check", "Gate camera was offline for 10 min"],
    [seen, "seen", "check", "Person in Back Yard"], [`${night}.s${t + 9000}`, "seen", "check", "Person in Shed"]]]);
  assert.deepStrictEqual(S.reviewList({ ordinary: true }).items.filter(i => i.level === "ordinary").map(i => i.title), ["Animal in Back Yard", "Animal in Back Yard"]);
  const one = await S.reviewItem(seen);
  assert.deepStrictEqual([one.lines[0], one.pictures.map(p => p.file), one.entry], ["Why: it was night", ["a.jpg"], seen]);
  assert.ok((await S.reviewItem(`${night}.g0`)).lines[0].includes("Gate") && (await S.reviewItem(id)).lines[0].startsWith("Why: the zone was on"));
  assert.strictEqual(await S.reviewItem("seen-1766656800000-9"), null);

  // Ticks: with who did it, kept by whoever was first, also when the report is made again, and taken away again.
  S.reviewMark([seen, `${night}.g0`], true, "Alex"); S.reviewMark([seen], true, "Sam"); S.reviewMark([`seen-${visit.id}`, "nothing", "../x"], true, "Sam");
  S.historyDetectionReport(reported, []);
  todo = S.reviewList();
  assert.deepStrictEqual([todo.left, todo.items.filter(i => i.reviewed).map(i => [i.id, i.reviewed.by])], [3, [[`${night}.g0`, "Alex"], [seen, "Alex"]]], "what is ordinary has no tick");
  S.reviewMark(todo.items.map(i => i.id), false);
  assert.strictEqual(S.reviewList().left, 5);

  // The daily report: one entry a day, also when it only goes out at a later try.
  const days = () => only("daily").filter(e => e.kind === "daily");
  S.historyDaily({ day: "2026-12-25", target: "notify.sam", what: "x", text: "Hello", error: "refused" });
  S.historyDaily({ day: "2026-12-25", target: "notify.sam", what: "x", text: "Hello" });
  assert.deepStrictEqual([days().length, days()[0].sent[0].state, (await S.historyEntry(days()[0].id)).text], [1, "sent", "Hello"]);
  assert.strictEqual(await S.historyEntry("alarm-1766656800000"), null);
  console.log("History tests passed");
})().catch(e => { console.error(e); process.exit(1); });
