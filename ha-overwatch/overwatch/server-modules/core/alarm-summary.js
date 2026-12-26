/* HA Overwatch server: the Alarm Summary (D-105), one email a day about all alarms or the chosen ones: what was triggered, what was
 * detected, and when they were armed and disarmed. It took the place of the overnight summary.
 * Part of the server, loaded by server.js after detection-reports.js. Names shared with other parts are on S (see README.md).
 *
 * What the alarms report is read from the history (history.js) when the summary is made. Zones that no alarm reports can be added:
 * joined-events.js tells what they detect, and that is kept here, in config/summary_log.json, with which cameras were offline.
 * summary-email.js writes it. Off until someone turns it on. It never touches an alarm: no state, sirens or actions. */
const fs = require("fs");
const S = require("./shared");
const { jsonFile } = require("./json-file");
const { joinEvents, summaryContent, buildSummaryEmail, summaryPdfReport } = require("./summary-email");
const { smallerPictures } = require("./small-pictures");
const { incidentPdf, paperFor, reportFileName } = require("./incident-pdf");

const KINDS = ["person", "animal", "vehicle", "door"];      // in zones that no alarm reports: motion alone is too often a tree
const MODES = ["both", "now", "sum"];   // an email at once and in the summary, only at once, only in the summary
const TICK_MS = 30000, MIN = 60000, DAY = 1440 * MIN;
const OFF_MS = 3 * MIN;                 // not running for longer than this is told
const CAMERA_OFF_MS = 5 * MIN;          // shorter than this is a restart
const LATE_MS = 2 * 60 * MIN;           // a report that ends just before the summary is sent may only be ready after it: then it is in the next
const SAME_SCHEDULE_MS = 3 * 60 * MIN;  // clocks that change do not send it twice
const MAX_EVENTS = 1500, MAX_BODY_BYTES = 5e6, PDF_WORDS_BYTES = 4e5, ALL_PICTURES = 1500;
const RETRY_MIN = [1, 5, 15, 60], GIVE_UP_MS = 12 * 3600000;
const log = text => console.log(`[HA-Overwatch] ${text}`);

const settingsFile = jsonFile("alarm_summary.json"), logFile = jsonFile("summary_log.json");
/* at: when it is sent. span: "day", or "night" from night_from on. alarms: ids, or null for all, also those added later.
 * zones: ids of zones that are in it although no alarm reports them. empty: send it also when nothing happened.
 * modes: { alarm id: { triggered, seen } }, each one of MODES; none is "both" */
const settings = { enabled: false, targets: [], at: "07:00", span: "day", night_from: "20:00", alarms: null, zones: [], empty: false, modes: {}, ...(settingsFile.load() || fromOvernight()) };
function fromOvernight() {   // the settings of the overnight summary, from before 0.05.37.35
  const old = jsonFile("night_summary.json").load();
  return old ? { enabled: old.enabled === true && old.targets?.length > 0, targets: old.targets || [], at: old.until || "06:30", span: "night", night_from: old.from || "20:00", zones: old.zones || [], empty: old.empty === true } : {};
}
/* due: the last time it was to be sent; to: until when the last one went; done: [{ id, at }] of the history that was in one;
 * alive: when it was last running; events, offline: [{ camera, name, zones, from, to: null while it lasts }], off: [{ from, to }]
 * outbox: [{ id, target, summary, tries, next, since }] */
const state = { due: null, to: null, done: [], alive: null, events: [], offline: [], off: [], outbox: [], ...(logFile.load() || {}) };
const save = () => logFile.save(state);
const on = () => settings.enabled && settings.targets.length > 0;
const covers = id => !settings.alarms || settings.alarms.includes(id);
const modeOf = (id, kind) => settings.modes[id]?.[kind] || "both";

// Whether an alarm's report ("triggered") or its detections ("seen") are emailed at once, and whether they are in the summary.
S.summaryTakes = (id, kind) => {
  const mode = on() && covers(id) ? modeOf(id, kind) : "now";
  return { now: mode !== "sum", summary: mode !== "now" };
};
let inHours = true;   // between night_from and the time it is sent, or always
S.summaryWants = zoneId => on() && inHours && settings.zones.includes(zoneId);
S.summaryEvent = e => {
  if (!S.summaryWants(e.zoneId) || !KINDS.includes(e.type) || state.events.length >= MAX_EVENTS) return;
  e.used = true;   // so its pictures stay
  state.events.push(e);
};
S.summarySettings = summarySettings;
S.saveSummarySettings = saveSummarySettings;
S.testAlarmSummary = testAlarmSummary;
S.queueAlarmSummary = queueSummary;

/* ── When ── */
const minutes = text => { const [h, m] = text.split(":").map(Number); return h * 60 + m; };
const back = (from, to) => (from - to + 1440) % 1440;
// The last time that it was due: now or before.
async function lastDue(now) {
  const { timeZone } = await S.mailOptions(), [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now).split(":").map(Number), t = h * 60 + m;
  inHours = settings.span !== "night" || back(minutes(settings.at), t) <= (back(minutes(settings.at), minutes(settings.night_from)) || 1440);
  return Math.floor(now / MIN) * MIN - back(t, minutes(settings.at)) * MIN;
}
async function tick(now = Date.now()) {
  if (!on()) { if (state.due) { Object.assign(state, { due: null, to: null, done: [], alive: null, events: [], offline: [], off: [] }); save(); } return; }
  const due = await lastDue(now);
  if (state.alive && now - state.alive > OFF_MS) state.off.push({ from: state.alive, to: now });
  state.alive = now;
  noteCameras(now);
  if (state.due && due - state.due >= SAME_SCHEDULE_MS) finish(due, now);
  if (!state.due) state.due = due;   // turned on just now: the first one is the next
  save();
}
const zonesIn = () => {
  const zones = S.loadZones(), all = new Set(settings.zones), groups = S.loadGroups(), floors = S.loadFloors();
  for (const a of S.loadAlarms().filter(a => covers(a.id))) for (const z of S.alarmSelectedZones(a, zones, groups, floors)) all.add(z.id);
  return zones.filter(z => all.has(z.id));
};
function noteCameras(now) {
  if (!S.haListenerConnected) return;   // then nothing is known of any camera
  const offline = new Map();
  for (const z of zonesIn()) for (const c of S.zoneCameraIds([z.id])) {
    if (S.serverHaStates[S.cameraMerges.working(c)]?.state !== "unavailable") continue;
    if (!offline.has(c)) offline.set(c, []);
    offline.get(c).push(z.name || z.id);
  }
  for (const o of state.offline) if (!o.to && !offline.has(o.camera)) o.to = now;
  for (const [camera, names] of offline) if (!state.offline.some(o => o.camera === camera && !o.to)) state.offline.push({ camera, name: S.cameraName(camera), zones: names, from: now, to: null });
}

/* ── What is in it ── */
// last: when the last summary ended. Reports that it could not have yet, although they ended before that, are in this one.
function summaryOf(from, to, { test = false, last = null } = {}) {
  const alarms = S.loadAlarms().filter(a => covers(a.id)), taking = kind => new Set(alarms.filter(a => modeOf(a.id, kind) !== "now").map(a => a.id));
  const done = new Set(test ? [] : state.done.map(d => d.id)), names = new Map(alarms.map(a => [a.id, a.name || a.id]));
  const triggered = S.historyAlarms(from, to, taking("triggered"));
  const seen = [...(last ? S.historyDetections(last - LATE_MS, Math.min(last, from), taking("seen")) : []), ...S.historyDetections(from, to, taking("seen"))].filter(r => !done.has(r.id));
  // What the reports have is not told twice.
  const told = [...seen.flatMap(r => r.events), ...triggered.map(a => ({ entity: a.entity, at: a.seen }))];
  const rest = state.events.filter(e => e.at >= from && e.at < to && !told.some(x => x.entity === e.entity && Math.abs(x.at - e.at) < 5000)).map(({ used, ...e }) => ({ ...e, until: e.until || Math.min(to, e.at + MIN) }));
  const groups = [...seen.map(r => ({ events: r.events, path: r.path, alarms: r.alarms.map(id => ({ id, name: names.get(id) })) })), ...joinEvents(rest, S.eventJoin()).map(events => ({ events, path: S.eventPath(events, to).path, alarms: [] }))];
  const times = (list, least) => list.map(o => ({ ...o, from: Math.max(o.from, from), to: Math.min(o.to || to, to) })).filter(o => o.to - o.from >= least), byName = new Map();
  for (const o of times(state.offline, CAMERA_OFF_MS)) {   // two streams of one camera are one
    const key = `${o.name} ${o.zones} ${Math.round(o.from / 120000)}`;
    if (!byName.has(key)) byName.set(key, { name: o.name, zones: o.zones, from: o.from, to: o.to });
  }
  const states = new Map(S.buildAlarmEffectiveState().alarms.map(a => [a.raw_id, a.state]));
  return {
    ids: seen.map(r => r.id),
    summary: {
      from, to, test, sent: { at: settings.at, night: settings.span === "night", on: on() }, triggered: triggered.map(({ entity, seen, alarms, ...a }) => a), groups, offline: [...byName.values()], off: times(state.off, MIN),
      alarms: alarms.map(a => ({ name: names.get(a.id), state: states.get(a.id) || "", triggered: triggered.filter(x => x.alarms.includes(a.id)).length, seen: seen.flatMap(r => r.events).filter(e => (e.alarms || []).includes(a.id)).length })),
      changes: S.alarmChanges(from, to, id => names.has(id)).map(({ name, on, at, by }) => ({ name, on, at, by })),
    },
  };
}
function windowTo(to, last = null) {
  if (settings.span === "night") return to - (back(minutes(settings.at), minutes(settings.night_from)) || 1440) * MIN;
  return last && to - last < 1.5 * DAY ? last : to - DAY;   // from the last one on, also when its time was changed
}
function finish(due, now) {
  const { ids, summary } = summaryOf(windowTo(due, state.to), due, { last: state.to });
  Object.assign(state, {
    due, to: due, done: [...state.done.filter(d => d.at > now - 3 * DAY), ...ids.map(id => ({ id, at: now }))],
    events: state.events.filter(e => e.at >= due), off: state.off.filter(o => o.to > due), offline: state.offline.filter(o => !o.to || o.to > due),
  });
  if (!settings.empty && !summary.triggered.length && !summary.groups.length && !summary.offline.length && !summary.off.length) { log("No Alarm Summary: nothing happened"); return; }
  queueSummary(summary, settings.targets, S.historySummary(summary, settings.targets));
}

/* ── Sending ── */
function queueSummary(summary, targets, id) {
  state.outbox = state.outbox.filter(x => !(x.id === id && targets.includes(x.target)));
  for (const target of targets) state.outbox.push({ id, target, summary, tries: 0, next: 0, since: Date.now() });
  save();
  setImmediate(sendWaiting);
}
// The same with other pictures. made: a Map of file to picture, or null for none.
function withPictures(summary, made) {
  const change = list => (made ? list.map(p => made.get(p.file) || p) : []);
  return { ...summary, triggered: summary.triggered.map(a => ({ ...a, picture: null, pictures: change(a.pictures || (a.picture ? [a.picture] : [])) })), groups: summary.groups.map(g => ({ ...g, events: g.events.map(e => ({ ...e, pictures: change(e.pictures), ...(!made && { note: null }) })) })) };
}
// The email and what to send instead when it is refused, best first. One can be a function that makes it.
async function compose(full, id) {
  const options = await S.mailOptions(), summary = withPictures(full, await smallerPictures(summaryContent(full, options).rows.flatMap(r => r.pictures))), room = S.incidentSettings().max_email_mb * 1e6 / 1.37 - 1e5, maxBytes = Math.min(MAX_BODY_BYTES, room / 3);
  const build = (pdf, of = summary) => buildSummaryEmail(of, { ...options, maxBytes, pdf }), bare = withPictures(summary, null), left = room - build(null).bytes;
  const { file, media_id } = await S.mediaFile(`detections/${new Date().toISOString().slice(0, 10)}/summary-${summary.to}.pdf`), paper = paperFor(options.locale);
  // With everything and a link to it, or null when there are no links.
  const linked = async () => {
    if (!S.incidentSettings().public_links) return null;
    await incidentPdf(summaryPdfReport(summary, { ...options, max: ALL_PICTURES }), { paper, file });
    return S.shareReport(file, options);
  };
  let pdf = null;
  try {
    const content = summaryPdfReport(summary, { ...options, maxBytes: left - PDF_WORDS_BYTES });
    await incidentPdf(content, { paper, file });
    if (id) S.historyPdf(id, file);
    const big = fs.statSync(file).size > left;
    if ((big || content.count < summaryPdfReport(summary, options).count)) {
      const link = await linked();
      if (link) return [build(link), build(link, bare)];
      await incidentPdf(content, { paper, file });
    }
    if (big) throw new Error("it is too big to email");
    pdf = { pictures: content.count, file: { media_id, content_type: "application/pdf", filename: reportFileName("Alarm Summary", "", summary.from, summary.to, options) } };
  } catch (e) { console.error("[HA-Overwatch] The PDF of the Alarm Summary could not be made:", e); }
  return [...(pdf ? [{ ...build(pdf), files: [pdf.file] }] : []), async () => build((pdf && await linked()) || "failed"), build("failed", bare)];
}
async function send(target, emails) {
  for (const [i, email] of emails.entries()) {
    try { return await S.sendHaMessage(target, typeof email === "function" ? await (emails[i] = email()) : await email); }
    catch (e) {
      if (i === emails.length - 1) throw e;
      console.warn(`[HA-Overwatch] Alarm Summary refused, trying a simpler one: ${e.message}`);
    }
  }
}
let sending = false;
async function sendWaiting() {
  if (sending) return;
  sending = true;
  const made = new Map();
  try {
    for (const item of [...state.outbox]) {
      if (item.next > Date.now()) continue;
      try {
        const key = `${item.id} ${!!item.summary.again}`;   // one that is sent again says so
        if (!made.has(key)) made.set(key, await compose(item.summary, item.id));
        await send(item.target, made.get(key));
        state.outbox = state.outbox.filter(x => x !== item);
        S.historySent(item.id, { target: item.target, channel: "report", state: "sent" });
        log(`Alarm Summary sent through ${item.target}`);
      } catch (e) {
        item.tries += 1;
        item.next = Date.now() + (RETRY_MIN[item.tries - 1] || 60) * 60000;
        const over = Date.now() - item.since > GIVE_UP_MS;
        console.error(`[HA-Overwatch] Alarm Summary through ${item.target} failed (try ${item.tries}): ${e.message}`);
        if (over) state.outbox = state.outbox.filter(x => x !== item);
        S.historySent(item.id, { target: item.target, channel: "report", state: over ? "failed" : "trying", error: e.message, next: item.next });
      }
      save();
    }
  } finally { sending = false; }
}

/* ── Settings ── */
const recipients = (alarm, kind) => {
  const from = kind === "triggered" ? (alarm.report?.enabled === true ? alarm.report.targets : []) : alarm.detection_reports?.emails;
  return (Array.isArray(from) ? from : []).filter(t => typeof t === "string");
};
/* What the page shows: the settings, links: about links without a sign-in (shared-reports.js), the addresses to choose from, each alarm with both of its choices, and who would get no email about
 * an alarm any more. can: an email at once is set up for it. any: something is set to be reported. */
async function summarySettings() {
  const { public_links, keep_days } = S.incidentSettings(), links = { on: public_links, keep_days, problem: public_links ? await S.sharingProblem() : "" };
  const { modes, ...rest } = settings, alarms = S.loadAlarms(), known = (await S.messageTargets()).filter(t => t.email).map(({ id, name }) => ({ id, name })), missing = new Map();
  for (const a of alarms) for (const kind of ["triggered", "seen"]) if (!S.summaryTakes(a.id, kind).now) for (const t of recipients(a, kind)) if (!settings.targets.includes(t)) missing.set(t, new Set([...(missing.get(t) || []), a.name || a.id]));
  const reported = a => ["armed", "disarmed", "off"].some(k => a.detection_reports?.[k]?.length);
  return {
    ...rest, links, targets_known: known,
    alarms_known: alarms.map(a => ({ id: a.id, name: a.name || a.id, triggered: { mode: modeOf(a.id, "triggered"), can: recipients(a, "triggered").length > 0, any: true }, seen: { mode: modeOf(a.id, "seen"), can: recipients(a, "seen").length > 0, any: reported(a) } })),
    missing: [...missing].map(([t, names]) => ({ name: S.notifyTargetName(t), alarms: [...names] })),
  };
}
// mode: { alarm: its id, or "" for all, kind: "triggered" or "seen", value: one of MODES }
function saveSummarySettings(input = {}) {
  const bad = text => { throw Object.assign(new Error(text), { status: 400 }); };
  const next = { ...settings }, clock = /^([01]\d|2[0-3]):[0-5]\d$/, ids = (list, known) => { const all = new Set(known.map(x => x.id)); return [...new Set((Array.isArray(list) ? list : []).map(String).filter(id => all.has(id)))]; };
  for (const key of ["at", "night_from"]) if (input[key] !== undefined) { if (!clock.test(input[key])) bad("Choose a time"); next[key] = input[key]; }
  if (input.span !== undefined) { if (!["day", "night"].includes(input.span)) bad("Choose what it covers"); next.span = input.span; }
  if (next.span === "night" && next.at === next.night_from) bad("Choose two different times");
  if (input.targets !== undefined) next.targets = [...new Set((Array.isArray(input.targets) ? input.targets : []).map(String).filter(t => /^notify\.[a-z0-9_]+$/.test(t)))];
  if (input.alarms !== undefined) next.alarms = input.alarms === null ? null : ids(input.alarms, S.loadAlarms());
  if (input.zones !== undefined) next.zones = ids(input.zones, S.loadZones());
  for (const key of ["empty", "enabled"]) if (input[key] !== undefined) next[key] = input[key] === true;
  if (input.mode !== undefined) {
    const { alarm = "", kind, value } = input.mode || {}, some = S.loadAlarms().filter(a => !alarm || a.id === alarm);
    if (!some.length || !["triggered", "seen"].includes(kind) || !MODES.includes(value)) bad("That choice is not known");
    next.modes = { ...next.modes };
    for (const a of some) next.modes[a.id] = { ...next.modes[a.id], [kind]: value };
  }
  if (input.public_links !== undefined) S.saveIncidentSettings({ public_links: input.public_links });   // for all reports, not only this one
  if (next.at !== settings.at) state.due = null;   // the next one is at the new time
  Object.assign(settings, next);
  settingsFile.save(settings);
  tick().catch(e => log(`The Alarm Summary could not start: ${e.message}`));
}
// "Send one now": until now, to those who are chosen.
async function testAlarmSummary() {
  if (!settings.targets.length) throw Object.assign(new Error("Choose who gets it first"), { status: 400 });
  const now = Date.now(), emails = await compose(summaryOf(settings.span === "night" ? now - DAY / 2 : now - DAY, now, { test: true }).summary);
  for (const target of settings.targets) await send(target, emails);
  return { sent: settings.targets.length };
}

S.summaryTick = tick;
if (!process.env.OW_NO_TIMERS) {
  setInterval(() => {
    if (!S.haListenerConnected) return;
    tick().catch(e => log(`Alarm Summary: ${e.message}`));
    if (state.outbox.length) sendWaiting();
  }, TICK_MS).unref?.();
}
