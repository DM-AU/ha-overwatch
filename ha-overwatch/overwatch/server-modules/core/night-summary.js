/* HA Overwatch server: the overnight summary (D-095), an email each morning about what was seen at night, with the paths in pictures.
 * Part of the server, loaded by server.js after detection-reports.js. Names shared with other parts are on S (see README.md).
 *
 * joined-events.js tells it what every zone detects; this file keeps the night in config/night_log.json, so a restart loses little,
 * and night-email.js writes the summary. Off until someone turns it on. It never touches an alarm: no state, sirens or actions. */
const fs = require("fs");
const S = require("./shared");
const { jsonFile } = require("./json-file");
const { nightEvents, buildNightEmail, nightPdfReport } = require("./night-email");
const { incidentPdf, paperFor, reportFileName } = require("./incident-pdf");

const KINDS = ["person", "animal", "vehicle", "door"];      // motion alone is too often a tree
const TICK_MS = 30000;
const OFF_MS = 3 * 60000;               // not running for longer than this is told
const CAMERA_OFF_MS = 5 * 60000;        // shorter than this is a restart
const MAX_EVENTS = 1500, MAX_BODY_BYTES = 5e6, PDF_WORDS_BYTES = 4e5;
const RETRY_MIN = [1, 5, 15, 60], GIVE_UP_MS = 12 * 3600000;
const log = text => console.log(`[HA-Overwatch] ${text}`);

const settingsFile = jsonFile("night_summary.json"), logFile = jsonFile("night_log.json");
// zones: ids, or null when nobody has chosen yet
const settings = { enabled: false, targets: [], from: "20:00", until: "06:30", zones: null, empty: false, ...(settingsFile.load() || {}) };
/* night: { from, alive: when it was last running, events: [...], offline: [{ camera, name, zones, from, to: null while it lasts }], off: [{ from, to }] } or null by day
 * outbox: [{ id, target, night, tries, next, since }] */
const state = { night: null, outbox: [], ...(logFile.load() || {}) };
const save = () => logFile.save(state);

S.nightWants = zoneId => !!state.night && !!settings.zones?.includes(zoneId);
S.nightEvent = e => {
  if (!S.nightWants(e.zoneId) || !KINDS.includes(e.type) || state.night.events.length >= MAX_EVENTS) return;
  e.used = true;   // so its pictures stay
  state.night.events.push(e);
};
S.nightSettings = nightSettings;
S.saveNightSettings = saveNightSettings;
S.testNightSummary = testNightSummary;
S.queueNightSummary = queueSummary;

/* ── The night ── */
const minutes = text => { const [h, m] = text.split(":").map(Number); return h * 60 + m; };
function inWindow(now, timeZone) {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now).split(":").map(Number);
  const t = h * 60 + m, from = minutes(settings.from), until = minutes(settings.until);
  return from < until ? t >= from && t < until : t >= from || t < until;
}
const on = () => settings.enabled && settings.targets.length > 0 && settings.zones?.length > 0;

async function tick(now = Date.now()) {
  if (!on()) { if (state.night) { state.night = null; save(); } return; }
  const { timeZone } = await S.mailOptions(), night = state.night;
  if (night && now - night.alive > OFF_MS) night.off.push({ from: night.alive, to: now });
  if (!inWindow(now, timeZone) || (night && now - night.from > 24 * 3600000)) {   // a day later: this is the next night
    if (night) { state.night = null; finish(night, now); }
    return;
  }
  if (!night) state.night = { from: Math.floor(now / 60000) * 60000, alive: now, events: [], offline: [], off: [] };
  state.night.alive = now;
  noteCameras(state.night, now);
  save();
}
function noteCameras(night, now) {
  if (!S.haListenerConnected) return;   // then nothing is known of any camera
  const zones = S.loadZones().filter(z => settings.zones.includes(z.id)), offline = new Map();
  for (const z of zones) for (const c of S.zoneCameraIds([z.id])) {
    if (S.serverHaStates[S.cameraMerges.working(c)]?.state !== "unavailable") continue;
    if (!offline.has(c)) offline.set(c, []);
    offline.get(c).push(z.name || z.id);
  }
  for (const o of night.offline) if (!o.to && !offline.has(o.camera)) o.to = now;
  for (const [camera, names] of offline) if (!night.offline.some(o => o.camera === camera && !o.to)) night.offline.push({ camera, name: S.cameraName(camera), zones: names, from: now, to: null });
}

// Everything the summary says, from what was kept.
function summaryOf(night, to, test = false) {
  const events = night.events.map(({ used, ...e }) => ({ ...e, until: e.until || Math.min(to, e.at + 60000) })), zones = S.loadZones().filter(z => settings.zones?.includes(z.id));
  const offline = night.offline.map(o => ({ ...o, to: o.to || to })).filter(o => o.to - o.from >= CAMERA_OFF_MS), byName = new Map();
  for (const o of offline) {   // two streams of one camera are one
    const key = `${o.name} ${o.zones} ${Math.round(o.from / 120000)}`;
    if (!byName.has(key)) byName.set(key, o);
  }
  return {
    from: night.from, to, test, zones: zones.map(z => z.name || z.id), offline: [...byName.values()], off: night.off, alarms: test ? [] : S.historyAlarms(night.from, to),
    groups: nightEvents(events, S.eventJoin()).map(events => ({ events, path: S.eventPath(events, to).path })),
  };
}
function finish(night, now) {
  const summary = summaryOf(night, now);
  if (!settings.empty && !summary.groups.length && !summary.alarms.length && !summary.offline.length && !summary.off.length) { save(); log("No overnight summary: nothing was seen"); return; }
  const id = S.historyNight(summary, settings.targets);
  queueSummary(summary, settings.targets, id);
}

/* ── Sending ── */
function queueSummary(night, targets, id) {
  state.outbox = state.outbox.filter(x => !(x.id === id && targets.includes(x.target)));
  for (const target of targets) state.outbox.push({ id, target, night, tries: 0, next: 0, since: Date.now() });
  save();
  setImmediate(sendWaiting);
}
// The email and what to send instead when it is refused, best first.
async function compose(night, id) {
  const options = await S.mailOptions(), room = S.incidentSettings().max_email_mb * 1e6 / 1.37 - 1e5, maxBytes = Math.min(MAX_BODY_BYTES, room / 3);
  const build = pdf => buildNightEmail(night, { ...options, maxBytes, pdf });
  let pdf = null;
  try {
    const content = nightPdfReport(night, { ...options, maxBytes: room - build(null).bytes - PDF_WORDS_BYTES });
    const { file, media_id } = await S.mediaFile(`walks/${new Date().toISOString().slice(0, 10)}/summary-${night.to}.pdf`);
    await incidentPdf(content, { paper: paperFor(options.locale), file });
    if (id) S.historyPdf(id, file);
    if (fs.statSync(file).size > room - build(null).bytes) throw new Error("it is too big to email");
    pdf = { pictures: content.count, file: { media_id, content_type: "application/pdf", filename: reportFileName("Overnight Summary", "", night.from, night.to, options) } };
  } catch (e) { console.error("[HA-Overwatch] The PDF of the overnight summary could not be made:", e); }
  const bare = { ...night, groups: night.groups.map(g => ({ ...g, events: g.events.map(e => ({ ...e, pictures: [] })) })) };
  return [...(pdf ? [{ ...build(pdf), files: [pdf.file] }] : []), build("failed"), buildNightEmail(bare, { ...options, pdf: "failed" })];
}
async function send(target, emails) {
  for (const [i, email] of emails.entries()) {
    try { return await S.sendHaMessage(target, email); }
    catch (e) {
      if (i === emails.length - 1) throw e;
      console.warn(`[HA-Overwatch] Overnight summary refused, trying a simpler one: ${e.message}`);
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
        if (!made.has(item.id)) made.set(item.id, await compose(item.night, item.id));
        await send(item.target, made.get(item.id));
        state.outbox = state.outbox.filter(x => x !== item);
        S.historySent(item.id, { target: item.target, channel: "report", state: "sent" });
        log(`Overnight summary sent through ${item.target}`);
      } catch (e) {
        item.tries += 1;
        item.next = Date.now() + (RETRY_MIN[item.tries - 1] || 60) * 60000;
        const over = Date.now() - item.since > GIVE_UP_MS;
        console.error(`[HA-Overwatch] Overnight summary through ${item.target} failed (try ${item.tries}): ${e.message}`);
        if (over) state.outbox = state.outbox.filter(x => x !== item);
        S.historySent(item.id, { target: item.target, channel: "report", state: over ? "failed" : "trying", error: e.message, next: item.next });
      }
      save();
    }
  } finally { sending = false; }
}

/* ── Settings ── */
async function nightSettings() {
  return { ...settings, targets_known: (await S.messageTargets()).filter(t => t.email).map(({ id, name }) => ({ id, name })) };
}
function saveNightSettings(input = {}) {
  const bad = text => { throw Object.assign(new Error(text), { status: 400 }); };
  const next = { ...settings }, clock = /^([01]\d|2[0-3]):[0-5]\d$/;
  for (const key of ["from", "until"]) if (input[key] !== undefined) { if (!clock.test(input[key])) bad("Choose a time"); next[key] = input[key]; }
  if (next.from === next.until) bad("Choose two different times");
  if (input.targets !== undefined) next.targets = [...new Set((Array.isArray(input.targets) ? input.targets : []).map(String).filter(t => /^notify\.[a-z0-9_]+$/.test(t)))];
  if (input.zones !== undefined) { const ids = new Set(S.loadZones().map(z => z.id)); next.zones = [...new Set((Array.isArray(input.zones) ? input.zones : []).map(String).filter(id => ids.has(id)))]; }
  if (input.empty !== undefined) next.empty = input.empty === true;
  if (input.enabled !== undefined) next.enabled = input.enabled === true;
  Object.assign(settings, next);
  settingsFile.save(settings);
  tick().catch(e => log(`The overnight summary could not start: ${e.message}`));
}
// "Send one now": the last hour, to those who are chosen.
async function testNightSummary() {
  if (!settings.targets.length || !settings.zones?.length) throw Object.assign(new Error("Choose who gets it and which zones first"), { status: 400 });
  const now = Date.now(), events = S.recentDetections().filter(e => settings.zones.includes(e.zoneId) && KINDS.includes(e.type));
  const emails = await compose(summaryOf({ from: now - 3600000, events, offline: [], off: [] }, now, true));
  for (const target of settings.targets) await send(target, emails);
  return { sent: settings.targets.length };
}

S.nightTick = tick;
if (!process.env.OW_NO_TIMERS) {
  setInterval(() => {
    if (!S.haListenerConnected) return;
    tick().catch(e => log(`Overnight summary: ${e.message}`));
    if (state.outbox.length) sendWaiting();
  }, TICK_MS).unref?.();
}
