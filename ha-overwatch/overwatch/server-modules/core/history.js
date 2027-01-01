/* HA Overwatch server: the history of alarms and reports (D-092): every alarm that was Triggered, every detection report and
 * daily report, and what was sent to whom. Part of the server, loaded by server.js after incident-reports.js. Names shared
 * with other parts are on S (see README.md in this folder).
 *
 * incident-reports.js, detection-reports.js, device-changes.js and notify-send.js tell it what happens. It keeps their own
 * records (history-store.js), so an old report is drawn by the same code as the email, and can be sent again. An alarm that does
 * not report is recorded too, without pictures. Pictures and PDFs are not copied: they are deleted when their time is up. */
const fs = require("fs");
const path = require("path");
const S = require("./shared");
const { createHistoryStore } = require("./history-store");
const { buildIncidentEmail, incidentHeadline, plain } = require("./incident-email");
const { headline, detectionPdfReport } = require("./detection-email");
const { allRows } = require("./report-blocks");
const { summaryContent } = require("./summary-email");
const { createReview } = require("./review");

const store = createHistoryStore({ dir: path.join(S.DATA_DIR, "config", "history"), log: text => { console.error(text); S.noteProblem?.("save", "file", { error: text.replace("[HA-Overwatch] ", "") }); } });
const PAGE = 60;
const MISSED_MS = 30 * 86400000;    // a report that was not sent is news for this long
const ALERT_AFTER_MS = 60000;      // an alert that was slow to go out still belongs to an alarm that ended this recently
const TYPES = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".pdf": "application/pdf" };

S.historyOpenIncidents = noteOpenIncidents;
S.historyIncident = noteIncident;
S.historyVisits = noteVisits;
S.historyJoined = noteJoined;
S.historyDetectionReport = noteDetectionReport;
S.historyDaily = noteDaily;
S.historyTooShort = noteTooShort;
S.historySummary = noteSummary;
S.historyAlarms = alarmsBetween;
S.historyDetections = detectionsBetween;
S.historyAlarmAlert = noteAlarmAlert;
S.historySent = noteSent;
S.historyMissed = missedSince;
S.notifyTargetName = targetName;
S.historyPdf = (id, file) => { if (store.get(id)) store.put(id, { pdf: file }); };
S.historyList = list;
S.historyEntry = entry;
S.historyFile = fileOf;
S.historySendAgain = sendAgain;

// The history must never stop an alarm or a report.
const safely = fn => { try { return fn(); } catch (e) { console.error("[HA-Overwatch] The history could not be kept:", e); return null; } };

/* ── Alarms ── */
const incidentId = (incident, quiet) => `alarm-${incident.id}${quiet ? "-q" : ""}`;   // quiet: of alarms that do not report
const triggeredIds = incident => Object.entries(incident.alarms).filter(([, r]) => r.triggered).map(([id]) => id);
const incidentFields = incident => ({ kind: "alarm", at: incident.triggeredAt, ...incidentHeadline(incident), alarm_ids: triggeredIds(incident) });
const noted = new Map();   // entry id -> what was noted while it goes on
function noteOpenIncidents(incidents, quiet = false) {
  safely(() => {
    for (const incident of incidents) {
      if (!incident.triggeredAt) continue;
      const id = incidentId(incident, quiet), key = triggeredIds(incident).join();
      if (noted.get(id) === key) continue;
      noted.set(id, key);
      store.put(id, { ...incidentFields(incident), ongoing: true, ended: null, ...(quiet && { reason: "off" }) });
    }
  });
}
// part: a report while the alarm goes on. targets: who gets the report.
function noteIncident(incident, { part = false, quiet = false, targets = [], summary = false } = {}) {
  safely(() => {
    const id = incidentId(incident, quiet);
    const { held, due, detecting, cameraAt, keptAt, ...rest } = incident;
    if (!part) noted.delete(id);
    store.put(id, { ...incidentFields(incident), ongoing: part, ended: part ? null : incident.endedAt, reason: quiet ? "off" : targets.length ? "" : summary ? "summary" : "nobody", pdf: null }, { type: "incident", incident: rest });
    for (const target of targets) noteSent(id, { target, channel: "report", part, state: "waiting" });
  });
  if (!part) noteReview(incidentId(incident, quiet));
}
// results: [{ target, ok, error }], of an instant alert about these alarms.
function noteAlarmAlert(alarmIds, results) {
  safely(() => {
    const { entries } = store.find({ limit: 10, after: Date.now() - 8 * 86400000, fits: e => e.kind === "alarm" && e.alarm_ids?.some(id => alarmIds.includes(id)) && (e.ended ? Date.now() - e.ended < ALERT_AFTER_MS : isGoing(e)) });
    for (const e of entries) noteAlert(e.id, results);
  });
}
const noteAlert = (id, results) => { for (const r of results) noteSent(id, { target: r.target, channel: "alert", state: r.ok ? "sent" : "failed", error: r.error }); };

/* ── Detection reports ── */
const reportId = visit => `seen-${visit.id}`;
// The title is about what was reported, not about the zones next to it (D-104).
const visitFields = v => ({ kind: "seen", at: v.started, title: headline(v.events, v.beside?.length ? S.eventPath(v.events).path : v.path), what: `Reported by ${v.name}, not an alarm` });
const hasPictures = d => Object.values(d?.report?.pictures || {}).some(p => p.length);
function putReport(report, fields) {
  const id = reportId(report), before = store.detail(id);
  // The one that was emailed has the pictures.
  const less = before && (hasPictures(before) && !hasPictures({ report }) || before.report.events.length > report.events.length);
  store.put(id, less ? fields : { ...visitFields(report), ...fields }, less ? null : { type: "detection", report });
}
const asReport = v => ({ id: v.id, name: v.name, events: v.events, started: v.started, ended: v.lastSeen, part: false, home: v.home, pictures: {}, notes: null, ...S.eventPath?.(v.events) });
// open: visits going on, over: those that just ended. onlySummary(visit): whether it is only in the Alarm Summary.
function noteVisits(open, over, onlySummary = () => false) {
  const reason = v => (onlySummary(v) ? "summary" : "");
  safely(() => {
    for (const v of over) { noted.delete(reportId(v)); putReport(asReport(v), { ongoing: open.some(o => o.id === v.id), ended: v.lastSeen, reason: reason(v) }); }
    for (const v of open) {
      if (noted.get(reportId(v)) >= v.events.length) continue;
      noted.set(reportId(v), v.events.length);
      putReport({ ...asReport(v), ended: null, part: true }, { ongoing: true, ended: null, reason: reason(v) });
    }
  });
  for (const v of over) noteReview(reportId(v));
}
// merged: [{ id, into }], visits that turned out to be one: the entry of the first goes, and what was sent moves.
function noteJoined(merged) {
  safely(() => {
    for (const { id, into } of merged) {
      const old = store.get(`seen-${id}`), one = store.get(`seen-${into}`);
      if (!old || !one) continue;
      store.put(one.id, { sent: [...one.sent, ...old.sent.filter(o => !one.sent.some(s => s.target === o.target && s.channel === o.channel && !!s.part === !!o.part))] });
      store.remove(old.id);
      noted.delete(old.id);
    }
  });
}
// held: nobody is emailed, because nothing in it needs checking (D-115).
function noteDetectionReport(report, targets, held = false) {
  safely(() => {
    putReport(report, report.part ? {} : { ended: report.ended, ...(held && { reason: "ordinary" }) });
    for (const target of targets) noteSent(reportId(report), { target, channel: "report", part: report.part, state: "waiting" });
  });
  if (!report.part) noteReview(reportId(report));
}

/* ── Detections that were over too soon for an alarm (D-127) ── */
const TOO_SHORT_JOIN_MS = 3600000, TOO_SHORT_MAX = 100;
const lengthText = ms => { const s = Math.round(ms / 1000); return s < 1 ? "under 1 second" : s === 1 ? "1 second" : `${s} seconds`; };
const KIND_WORDS = { person: "Person", animal: "Animal", vehicle: "Vehicle", motion: "Motion", door: "Door", window: "Window", sound: "Sound" };
// x: see alarm-lasting.js. Those of one kind in one zone within an hour are one entry, so that a busy camera does not fill the list.
function noteTooShort(x) {
  safely(() => {
    const old = store.find({ after: x.at - 86400000, limit: 1, fits: e => e.kind === "short" && e.zone === x.zone && e.type === x.type }).entries[0];
    const joins = old && x.at - old.ended < TOO_SHORT_JOIN_MS, times = joins ? store.detail(old.id)?.times || [] : [];
    const alarm = { name: x.alarm_name, need_ms: x.need_ms }, same = times.find(t => Math.abs(t.at - x.at) < 1000);
    if (same) { same.ms = Math.max(same.ms, x.ms); same.alarms = [...same.alarms.filter(a => a.name !== alarm.name), alarm]; }
    else times.push({ at: x.at, ms: x.ms, names: x.names, alarms: [alarm] });
    const id = joins ? old.id : `short-${x.at}-${Math.random().toString(36).slice(2, 8)}`, count = (joins ? old.count : 0) + (same ? 0 : 1);
    store.put(id, {
      kind: "short", at: joins ? old.at : x.at, ended: Math.max(joins ? old.ended : 0, x.at + x.ms), zone: x.zone, type: x.type, count, reason: "short",
      title: `Too short: ${KIND_WORDS[x.type] || x.type} in ${x.zone_name}, ${count === 1 ? lengthText(times[0].ms) : `${count} times`}`,
      what: `It did not last long enough for ${[...new Set(times.flatMap(t => t.alarms.map(a => a.name)))].join(", ")}`,
    }, { type: "short", times: times.slice(-TOO_SHORT_MAX) });
  });
}

/* ── The daily report ── */
// day: "2026-12-25". error: why it could not be sent.
function noteDaily({ day, target, what, text, error = "" }) {
  safely(() => {
    const id = `daily-${Date.parse(day)}`;
    store.put(id, { kind: "daily", at: Date.now(), ended: Date.now(), title: "Daily report", what }, { type: "daily", text });
    noteSent(id, { target, channel: "report", state: error ? "trying" : "sent", error });
  });
}

/* ── The Alarm Summary (D-105) ── */
function noteSummary(summary, targets) {
  const id = `night-${summary.to}`;
  safely(() => {
    store.put(id, { kind: "night", at: summary.to, ended: summary.to, title: "Alarm Summary", what: summaryContent(summary).line }, { type: "summary", summary });
    for (const target of targets) noteSent(id, { target, channel: "report", state: "waiting" });
  });
  noteReview(id);
  return id;
}
const EVERY = { has: () => true };   // every alarm
const shared = (ids, chosen) => (ids || []).filter(id => chosen.has(id));
// The main picture of an alarm's report and up to three more, not the same camera at about the same time.
function bestPictures({ main, rows }) {
  const chosen = [];
  for (const p of [main, ...rows.filter(r => !r.small).flatMap(r => r.pictures)].filter(Boolean)) if (chosen.length < 4 && there(p.file) && !chosen.some(c => c.name === p.name && Math.abs(c.at - p.at) < 10000)) chosen.push(p);
  return chosen.sort((a, b) => a.at - b.at);
}
// An alarm that was triggered, as summary-email.js wants it. chosen: a Set of alarm ids. item: for "To check" (review.js).
function alarmOf(e, chosen = EVERY) {
  const incident = detailOf(e)?.incident, first = incident?.events.filter(x => x.kind === "detected").sort((a, b) => a.at - b.at)[0], disarmed = incident?.events.filter(x => x.kind === "disarmed").at(-1);
  const way = incident?.walk ? incident.walk.path.tracks[0].slice(0, incident.walk.alarm).map(s => s.zone) : [], shown = incident?.pictures.length ? buildIncidentEmail(incident).report : null;
  return {
    item: e.id, alarms: shared(e.alarm_ids, chosen), at: e.at, ended: e.ended || null, title: /alarms?$/i.test(e.title) ? e.title : `${e.title} alarm`, what: e.what || "It is not known what triggered it", way: [...new Set(way)],
    entity: first?.entity || "", seen: first?.at || 0, kind: first?.type || "", zone: first?.zone || "", times: incident?.events.filter(x => x.kind === "triggered").length || 1, disarmed: disarmed?.at || null, by: disarmed?.by || "", reported: e.sent.some(s => s.channel === "report" && s.state === "sent"), pictures: shown ? bestPictures(shown) : [],
  };
}
function alarmsBetween(from, to, chosen) {
  return safely(() => store.find({ after: from, before: to, limit: 100, fits: e => e.kind === "alarm" && shared(e.alarm_ids, chosen).length }).entries.reverse().map(e => alarmOf(e, chosen))) || [];
}
// A detection report, or null when none of it is about the chosen alarms: { id, item, alarms: [ids], events with their pictures, path }.
function groupOf(e, chosen = EVERY) {
  const report = store.detail(e.id)?.report, events = (report?.events || []).filter(x => shared(x.alarms, chosen).length || chosen === EVERY);
  if (!events.length) return null;
  const path = events.length === report.events.length && report.path ? report.path : S.eventPath?.(events, e.ended).path;
  return { id: e.id, item: e.id, alarms: [...new Set(events.flatMap(x => shared(x.alarms, chosen)))], path, events: events.map(x => ({ key: x.key, entity: x.entity, type: x.type, name: x.name, zoneId: x.zoneId, zone: x.zone, armed: x.armed, ...(x.level ? { level: x.level, why: x.why } : S.severityThen?.(x)), alarms: shared(x.alarms, chosen), also: x.also, note: report.pictures?.[x.key]?.length && !report.pictures[x.key].some(p => there(p.file)) ? "Its picture is no longer kept." : report.notes?.[x.key] ?? null, at: x.at, until: x.until, pictures: (report.pictures?.[x.key] || []).filter(p => there(p.file)) })) };
}
// The detection reports that ended between two times, sent or not.
function detectionsBetween(from, to, chosen) {
  return safely(() => store.find({ after: from - 86400000, before: to, limit: 500, fits: e => e.kind === "seen" && e.ended > from && e.ended <= to }).entries.reverse().map(e => groupOf(e, chosen)).filter(Boolean)) || [];
}

/* ── "To check" (review.js) ── */
const withNames = e => {
  const g = groupOf(e), names = new Map((S.loadAlarms?.() || []).map(a => [a.id, a.name]));
  return g && { ...g, alarms: g.alarms.map(id => ({ id, name: names.get(id) || "an alarm that was deleted" })) };
};
const review = createReview({ store, detail: e => detailOf(e), alarmOf: e => alarmOf(e), groupOf: withNames, there: file => there(file), isGoing: e => isGoing(e) });
const noteReview = id => safely(() => review.note(id));
S.reviewList = review.list;
S.reviewItem = async id => review.item(id, await S.mailOptions().catch(() => ({})));
S.reviewMark = review.mark;

/* ── What was sent ── */
// "Alex's iPhone" for notify.mobile_app_alex_s_iphone, or the name of a notify entity.
function targetName(target) {
  const named = S.serverHaStates[target]?.attributes?.friendly_name;
  if (named) return named;
  const words = target.replace(/^notify\.(mobile_app_)?/, "").replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
/* sent: { target, channel: "report" (by email) or "alert" (at once, to a phone), part: the first part of a report,
 *         state: "waiting" | "sent" | "trying" (failed, tried again at `next`) | "failed", error, next } */
function noteSent(id, sent) {
  safely(() => {
    const e = store.get(id);
    if (!e) return;
    const same = s => s.target === sent.target && s.channel === sent.channel && !!s.part === !!sent.part;
    const old = e.sent.find(same);
    if (old?.state === "sent" && sent.state === "sent" && sent.channel === "alert") return;   // an update of the same alert
    const next = { ...sent, name: targetName(sent.target), phone: sent.target.startsWith("notify.mobile_app_"), at: Date.now(), error: sent.error || "" };
    store.put(id, { sent: old ? e.sent.map(s => (s === old ? next : s)) : [...e.sent, next] });
  });
}
const missed = s => s.state === "failed" || s.state === "trying";
// What could not be sent since then, as report-problems.js wants it. Not today's daily report: it is being sent now.
function missedSince(from, today) {
  const { entries } = store.find({ after: from - 2 * 86400000, limit: 1000, fits: e => e.sent.some(missed) && e.id !== `daily-${Date.parse(today)}` });
  return entries.flatMap(e => e.sent.filter(s => missed(s) && s.at >= from).map(s => ({ ...s, title: e.title })));
}

/* ── For the page ── */
const liveOf = e => (e.kind === "alarm" ? S.openIncident(...incidentKey(e.id)) : e.kind === "seen" ? S.openDetectionReport(e.id.slice(5)) : null);
const incidentKey = id => { const [, ms, quiet] = id.split("-"); return [ms, !!quiet]; };
const isGoing = e => !!e.ongoing && !!liveOf(e);
const shown = e => ({ id: e.id, kind: e.kind, at: e.at, ended: e.ended || null, ongoing: isGoing(e), title: e.title, what: e.what, reason: e.reason || "", missed: e.sent.some(missed), sent: e.sent });

function list({ kind = "", before = Infinity } = {}) {
  const fits = { alarm: e => e.kind === "alarm", seen: e => e.kind === "seen", daily: e => ["daily", "night"].includes(e.kind), missed: e => e.sent.some(missed), short: e => e.kind === "short" }[kind] || (e => e.kind !== "short"), after = Date.now() - MISSED_MS;
  const { entries, more } = store.find({ fits, before, limit: PAGE, ...(kind === "missed" && { after }) });
  const { keep_days, history_months } = S.incidentSettings();
  return { entries: entries.map(shown), more, missed: store.find({ after, fits: e => e.sent.some(missed), limit: 99 }).entries.length, keep_days, history_months };
}

function detailOf(e) {
  const live = isGoing(e) && liveOf(e);
  if (live) return e.kind === "alarm" ? { type: "incident", incident: live } : { type: "detection", report: live };
  return store.detail(e.id);
}
const picturesOf = d => (d?.type === "incident" ? d.incident.pictures : d?.type === "detection" ? Object.values(d.report.pictures || {}).flat() : d?.type === "summary" ? [...d.summary.triggered.flatMap(alarmPictures), ...d.summary.groups.flatMap(g => g.events.flatMap(x => x.pictures))] : []);
const alarmPictures = a => a.pictures || (a.picture ? [a.picture] : []);   // one picture: from 0.05.37.35 and .37
const there = file => !!file && fs.existsSync(file);
function pdfOf(e) {
  const files = e.pdf ? [e.pdf] : e.kind === "alarm" && !e.id.endsWith("-q") ? ["report", "report-so-far"].map(n => S.mediaPath(`incidents/${incidentKey(e.id)[0]}/${n}.pdf`)) : [];
  return files.find(there) || null;
}
const recipients = e => [...new Set(e.sent.filter(s => s.channel === "report").map(s => s.target))];
const once = pictures => [...new Map(pictures.map(p => [p.file, p])).values()];   // the path's are in the timeline as well
const without = files => p => !files.has(p.file);
// gone: none is left, which is said once and not on every line.
const withoutPictures = (summary, files, gone = false) => ({ ...summary, triggered: summary.triggered.map(a => ({ ...a, picture: null, pictures: alarmPictures(a).filter(without(files)) })),
  groups: summary.groups.map(g => ({ ...g, events: g.events.map(x => ({ ...x, pictures: x.pictures.filter(without(files)), note: gone ? null : x.pictures.length && !x.pictures.some(without(files)) ? "Its picture is no longer kept." : x.note })) })) });
const canSend = (e, d, gone) => ["alarm", "seen", "night"].includes(e.kind) && !!d && d.type !== "night" && !isGoing(e) && !gone && recipients(e).length > 0;

// Everything about one entry, in words and pictures. null: there is none.
async function entry(id) {
  const e = store.get(id);
  if (!e) return null;
  const d = detailOf(e), options = await S.mailOptions().catch(() => ({}));
  const all = picturesOf(d), missing = new Set(all.map(p => p.file).filter(f => !there(f))), gone = all.length > 0 && missing.size >= new Set(all.map(p => p.file)).size;
  let report = { summary: "", facts: [], rows: [], pictures: [], open: "" };
  if (d?.type === "incident") {
    const incident = { ...d.incident, pictures: d.incident.pictures.filter(without(missing)) };
    const r = buildIncidentEmail(incident, { ...options, part: isGoing(e), pdf: "plain" }).report;
    report = { ...r, pictures: once([...r.rows.flatMap(x => x.pictures), ...(r.stops || []).map(s => s.picture).filter(Boolean), ...(r.main ? [r.main] : [])]) };
  } else if (d?.type === "detection") {
    const r = detectionPdfReport({ ...d.report, pictures: Object.fromEntries(Object.entries(d.report.pictures || {}).map(([k, ps]) => [k, ps.filter(without(missing))])), notes: gone ? null : d.report.notes }, options);
    report = { ...r, pictures: once(r.rows.flatMap(x => x.pictures)),
      facts: [...r.alarms.rows.map(a => [a.name, `${a.state.word}${a.note ? `, then ${a.note}` : ""}. Detected in ${a.zones}`]), ...r.facts] };
  }
  else if (d?.type === "summary") {
    const c = summaryContent(withoutPictures(d.summary, missing, gone), options);
    report = { summary: `${c.when}. ${c.line}.`, open: "", facts: [], pictures: once(c.rows.flatMap(r => r.pictures)), rows: c.rows };
  }
  else if (d?.type === "short") report.rows = d.times.map(t => ({ at: t.at, head: `${lengthText(t.ms).replace(/^./, c => c.toUpperCase())}. It had to last ${t.alarms.map(a => `${lengthText(a.need_ms)} for ${a.name}`).join(", and ")}.`, devices: t.names.join(", "), pictures: [] })).reverse();
  return {
    ...shown(e), text: d?.text || "", summary: plain(report.summary), open: report.open || "",
    facts: report.facts.map(([k, v, word]) => [k, `${word ? `${word.word}. ` : ""}${plain(v)}`]),
    rows: (report.every ? allRows(report.rows) : report.rows).map(r => ({ time: r.time, at: r.at, text: plain(r.head), devices: r.devices || "" })),
    pictures: report.pictures.map(p => ({ file: path.basename(p.file), caption: p.caption })),
    gone, pdf: !!pdfOf(e), detail: !!d, can_send: canSend(e, d, gone), keep_days: S.incidentSettings().keep_days,
  };
}

// A picture of an entry, by its file name, or its "pdf": { file, type }, or null. Only what the entry itself names.
function fileOf(id, name) {
  const e = store.get(id);
  if (!e) return null;
  const file = name === "pdf" ? pdfOf(e) : picturesOf(detailOf(e)).find(p => p.file && path.basename(p.file) === name)?.file;
  const type = TYPES[path.extname(file || "").toLowerCase()], inside = path.relative(S.mediaPath(""), file || "/");
  return type && !inside.startsWith("..") && !path.isAbsolute(inside) && there(file) ? { file, type } : null;
}

// To those who did not get it, or to everyone when all did.
function sendAgain(id) {
  const e = store.get(id), d = e && store.detail(id);
  const all = picturesOf(d), left = all.filter(p => there(p.file));
  if (!e || !canSend(e, d, all.length > 0 && !left.length)) throw Object.assign(new Error("This report cannot be sent again"), { status: 400 });
  const late = e.sent.filter(s => s.channel === "report" && !s.part && missed(s)).map(s => s.target), targets = late.length ? late : recipients(e);
  for (const target of targets) noteSent(id, { target, channel: "report", state: "waiting" });
  const files = new Set(all.map(p => p.file).filter(f => !there(f)));
  if (d.type === "incident") S.queueIncidentReport({ ...d.incident, again: true, pictures: d.incident.pictures.filter(without(files)) }, targets);
  else if (d.type === "summary") S.queueAlarmSummary({ ...withoutPictures(d.summary, files), again: true }, targets, id);
  else S.queueDetectionReport({ ...d.report, again: true, pictures: Object.fromEntries(Object.entries(d.report.pictures || {}).map(([k, ps]) => [k, ps.filter(without(files))])) }, targets);
  return { targets: targets.map(targetName) };
}

/* ── Old entries, and what was there before the history ── */
function forgetOld() {
  const first = new Date();
  first.setUTCMonth(first.getUTCMonth() - S.incidentSettings().history_months);
  safely(() => store.forgetBefore(first.getTime()));
}
S.historyForgetOld = forgetOld;

// Once: the PDFs of reports from before 0.05.37.16 that are still in the media folder. Nothing else is known of them.
function addOldReports() {
  if (store.exists()) return;
  const old = { ended: null, reason: "old" }, files = dir => { try { return fs.readdirSync(S.mediaPath(dir)); } catch { return []; } };
  for (const id of files("incidents").filter(n => /^\d{13}$/.test(n))) {
    const pdf = ["report.pdf", "report-so-far.pdf"].map(n => S.mediaPath(`incidents/${id}/${n}`)).find(there);
    if (pdf) store.put(`alarm-${id}`, { ...old, kind: "alarm", at: Number(id), title: "Alarm", what: "From before the history was kept", alarm_ids: [], pdf });
  }
  for (const day of files("detections")) for (const n of files(`detections/${day}`).filter(n => /^report-[a-z0-9]+\.pdf$/.test(n))) {
    const pdf = S.mediaPath(`detections/${day}/${n}`), at = Math.round(fs.statSync(pdf).mtimeMs);
    store.put(`seen-${at}-${n.slice(7, -4)}`, { ...old, kind: "seen", at, title: "Detection report", what: "From before the history was kept", pdf });
  }
}
if (!process.env.OW_NO_TIMERS) {
  safely(addOldReports);
  setTimeout(forgetOld, 90000).unref?.();
  setTimeout(() => safely(review.catchUp), 30000).unref?.();
  setInterval(forgetOld, 12 * 3600000).unref?.();
}
