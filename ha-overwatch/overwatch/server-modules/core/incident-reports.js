/* HA Overwatch server: emails a report after an alarm went off (D-054, issue #26).
 * Part of the server, loaded by server.js after device-changes.js. Names shared with other parts are on S (see README.md in
 * this folder).
 *
 * alarm-incidents.js records an incident, incident-email.js writes the email and ha-email.js sends it. This file joins them
 * to the alarms, the cameras and Home Assistant, notes who armed and disarmed, retries an email that could not be sent, and
 * deletes old pictures. An alarm reports when its `report` setting says so: { enabled, targets: [notify entity or action],
 * disarmed_zones: false to leave out what its disarmed zones detected }. */
const S = require("./shared");
const { jsonFile } = require("./json-file");
const { createAlarmIncidents } = require("./alarm-incidents");
const { buildIncidentEmail } = require("./incident-email");
const { incidentPdf } = require("./incident-pdf");

const FOLDER = "incidents";
const RETRY_MIN = [1, 5, 15, 60];          // then every hour
const GIVE_UP_MS = 24 * 3600000;
const MAX_PICTURE_BYTES = 7 * 1024 * 1024;   // they are sent twice, in the email and in the PDF, and many mailboxes stop at 25 MB
const NEAR_MS = 5000;                      // a dashboard's press and HA's report of the switch belong together
const log = text => console.log(`[HA-Overwatch] ${text}`);

S.noteAlarmFlip = noteAlarmFlip;
S.noteDashboardUse = noteDashboardUse;
S.incidentSettings = () => ({ keep_days: settings.keep_days, last: state.last || null, waiting: state.outbox.length });
S.saveIncidentSettings = saveIncidentSettings;
S.sendTestReport = sendTestReport;

const file = jsonFile("incident_reports.json");
const settingsFile = jsonFile("incident_settings.json");
const settings = { keep_days: 30, ...(settingsFile.load() || {}) };
// flips: alarm id -> its last few changes [{ on, at, user }]; uses: presses on dashboards; outbox: emails to send
const state = { flips: {}, uses: [], outbox: [], last: null, ...(file.load() || {}) };
const save = () => file.save(state);

function saveIncidentSettings(input) {
  const days = Math.round(Number(input?.keep_days));
  if (!(days >= 1 && days <= 365)) throw new Error("Choose between 1 and 365 days");
  settings.keep_days = days;
  settingsFile.save(settings);
  deleteOldPictures();
}

/* ── Who armed or disarmed ── */
function noteAlarmFlip(switchId, on, userId) {
  const alarm = S.loadAlarms().find(a => S.alarmSwitchEntityIds(a).includes(switchId));
  if (!alarm) return;
  state.flips[alarm.id] = [...(state.flips[alarm.id] || []), { on, at: Date.now(), user: userId || null }].slice(-6);
  save();
}
// A press on a dashboard. HA only sees the add-on's own user behind it, so note the device, and the person when a PIN was used.
function noteDashboardUse(who, person = null) {
  state.uses = [...state.uses, { at: Date.now(), device: who.device?.name || null, person }].slice(-40);
  save();
}
function byText(alarmId, on, at) {
  const near = xs => xs.filter(x => Math.abs(x.at - at) <= NEAR_MS).sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at));
  const uses = near(state.uses);
  const use = uses.find(u => u.person) || uses[0];
  if (use) return [use.person && `by ${use.person}`, use.device ? `on ${use.device}` : "in Home Assistant"].filter(Boolean).join(" ");
  const user = near((state.flips[alarmId] || []).filter(f => f.on === on))[0]?.user;
  const person = user && Object.values(S.serverHaStates).find(st => st.entity_id?.startsWith("person.") && st.attributes?.user_id === user);
  return person ? `by ${person.attributes.friendly_name || person.entity_id} in Home Assistant` : "";
}

/* ── Recording ── */
const incidents = createAlarmIncidents({
  ...jsonFile("alarm_incident.json"),
  log,
  takePictures(incidentId, eventId, cameras) {
    for (const camera of cameras) {
      S.saveCameraPicture(camera, `${FOLDER}/${incidentId}`)
        .catch(e => { log(`No picture for the report from ${camera}: ${e.message}`); return null; })
        .then(picture => incidents.addPicture(incidentId, eventId, picture));
    }
  },
  isDetecting(id) {
    const st = S.serverHaStates[id];
    return !st || ["unavailable", "unknown"].includes(st.state) ? null : S.isTriggeredStateValue(st.state);
  },
  discard: id => S.deleteAlarmPictures(FOLDER, name => name === id),
  finish(incident, part) {
    incident.asOf = Date.now();
    for (const e of incident.events) if (["armed", "disarmed"].includes(e.kind)) e.by = byText(e.alarm, e.kind === "armed", e.at);
    incident.open = stillOpen(Object.keys(incident.alarms));
    const targets = new Set(S.loadAlarms().filter(a => incident.alarms[a.id]).flatMap(a => a.report?.targets || []));
    if (!targets.size) log("No report sent: nobody is chosen to get it");
    for (const target of targets) state.outbox.push({ target, part, incident, tries: 0, next: 0, since: Date.now() });
    save();
    sendWaiting();
  },
});

function stillOpen(alarmIds) {
  return [...new Set(alarmIds.flatMap(id => S.alarmArmCheck(id) || []).filter(p => p.problem === "open").map(p => p.name))];
}

let _timeZone = null;
function learnTimeZone() { mailOptions().then(o => { _timeZone = o.timeZone; }).catch(() => {}); }   // tried again at the next check

function sirensOf(alarm) {
  const clock = _timeZone && new Intl.DateTimeFormat("en-GB", { timeZone: _timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(new Date());
  return S.alarmSirenPlan(alarm, clock).map(({ id, uses }) => ({ id, uses, name: S.serverHaStates[id]?.attributes?.friendly_name || id, on: S.serverHaStates[id]?.state === "on" }));
}

const zonesOf = alarm => S.alarmSelectedZones(alarm, S.loadZones(), S.loadGroups(), S.loadFloors());
const reports = alarm => alarm.report?.enabled === true;
S.alarmWatchers.push((rows, zoneOn) => {
  const mine = rows.filter(r => reports(r.alarm));
  if (mine.length && !_timeZone) learnTimeZone();
  if (!incidents.current() && !mine.length) return;
  incidents.update(mine.map(r => {
    const armed = (state.flips[r.alarm.id] || []).at(-1);
    return {
      id: r.alarm.id, name: r.alarm.name || r.alarm.id, on: r.on, phase: r.phase, since: r.since, ends_at: r.ends_at,
      armedAt: armed?.on ? armed.at : null, hits: r.hits, zones: r.zones, others: r.others.filter(z => !z.disarmed || r.alarm.report.disarmed_zones !== false),
      get disarmedZones() { return zonesOf(r.alarm).filter(z => zoneOn(z.id) === false).map(z => z.name || z.id); },
      camerasOf: zoneId => S.zoneCameraIds([zoneId]), zoneOn,
      get sirens() { return sirensOf(r.alarm); },
    };
  }));
});

/* ── Sending ── */
let _locale = null;
async function mailOptions() {
  if (!_locale) {
    const r = await S._haApiRequest("GET", "/api/config");
    const cfg = JSON.parse(r.body);
    const locale = [`${cfg.language || "en"}-${cfg.country || ""}`, cfg.language, "en"].find(l => { try { return l && Intl.DateTimeFormat.supportedLocalesOf(l).length; } catch { return false; } });
    _locale = { locale, timeZone: cfg.time_zone || "UTC" };
  }
  return _locale;
}

// Pictures that would make the email too large are left out: first those of something still or no longer detected, last those
// from when the alarm went off.
function fitPictures(incident) {
  const triggers = new Set(incident.events.filter(e => e.kind === "triggered").map(e => e.id));
  const keep = new Set();
  let total = 0;
  const starts = new Set(incident.events.filter(e => e.kind === "detected").map(e => e.id));
  const others = new Map((incident.aside || []).map(o => [o.id, o.zone]));
  const firsts = new Set([...new Set(others.values())].map(zone => incident.pictures.find(p => others.get(p.event) === zone)));   // one of each other zone
  const rank = p => (triggers.has(p.event) ? 0 : starts.has(p.event) || firsts.has(p) ? 1 : others.has(p.event) ? 3 : 2);
  for (const p of [...incident.pictures].sort((a, b) => rank(a) - rank(b))) {
    if (total + p.bytes > MAX_PICTURE_BYTES) continue;
    total += p.bytes;
    keep.add(p);
  }
  if (keep.size < incident.pictures.length) log(`${incident.pictures.length - keep.size} pictures left out of the report: too large to email`);
  return { ...incident, pictures: incident.pictures.filter(p => keep.has(p)) };
}

// The email with the PDF. When that could not be made, the email says so.
async function compose(incident, options) {
  const { locale, timeZone } = await mailOptions();
  const fitted = fitPictures(incident);
  const email = buildIncidentEmail(fitted, { locale, timeZone, ...options });
  email.withoutPdf = () => buildIncidentEmail(fitted, { locale, timeZone, ...options, pdfFailed: true });
  try {
    const paper = /-(US|CA|MX|PH)$/.test(locale) ? "LETTER" : "A4";
    const { media_id } = await S.saveMediaFile(`${FOLDER}/${incident.id}/${options.part ? "report-so-far" : "report"}.pdf`, await incidentPdf(email.report, { paper }));
    const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(incident.triggeredAt || incident.started));
    email.files = [{ media_id, content_type: "application/pdf", filename: `Incident report ${day}.pdf` }];
  } catch (e) {
    console.error("[HA-Overwatch] The PDF of the incident report could not be made:", e);
    return email.withoutPdf();
  }
  return email;
}

// The report matters more than the PDF: when Home Assistant refuses the email, try once more without it.
async function send(target, email) {
  try { await S.sendHaMessage(target, email); return true; }
  catch (e) {
    if (!email.files?.length) throw e;
    await S.sendHaMessage(target, email.withoutPdf());
    console.warn(`[HA-Overwatch] Incident report sent without its PDF: ${e.message}`);
    return false;
  }
}

let sending = false;
async function sendWaiting() {
  if (sending) return;
  sending = true;
  try {
    for (const item of [...state.outbox]) {
      if (item.next > Date.now()) continue;
      try {
        await send(item.target, await compose(item.incident, { part: item.part }));
        state.outbox = state.outbox.filter(x => x !== item);
        state.last = { at: Date.now(), ok: true, target: item.target };
        log(`Incident report sent through ${item.target}`);
      } catch (e) {
        item.tries += 1;
        item.next = Date.now() + (RETRY_MIN[item.tries - 1] || 60) * 60000;
        state.last = { at: Date.now(), ok: false, target: item.target, error: e.message };
        console.error(`[HA-Overwatch] Incident report through ${item.target} failed (try ${item.tries}): ${e.message}`);
        if (Date.now() - item.since > GIVE_UP_MS) state.outbox = state.outbox.filter(x => x !== item);
      }
      save();
    }
  } finally { sending = false; }
}

// Sends a report now, for the alarm as it is in the editor, with pictures from its first cameras.
async function sendTestReport(alarm) {
  const targets = [...new Set((alarm?.report?.targets || []).map(String))];
  if (!targets.length) throw new Error("Choose who gets the report first");
  const zones = zonesOf(alarm);
  const now = Date.now(), id = `test-${now}`, failed = [];
  const pictures = (await Promise.all(S.zoneCameraIds(zones.map(z => z.id)).slice(0, 3).map(camera =>
    S.saveCameraPicture(camera, `${FOLDER}/${id}`).catch(e => { failed.push(`${camera}: ${e.message}`); return null; })))).filter(Boolean);
  const incident = {
    id, started: now, triggeredAt: now, endedAt: now, alarms: { x: { name: String(alarm.name || "Alarm"), triggered: true, on: false } },
    events: [{ id: 1, kind: "triggered", at: now, name: String(alarm.name || "Alarm") }],
    pictures: pictures.map(p => ({ ...p, event: 1 })), open: [],
  };
  const email = await compose(incident, { test: true });
  let pdf = !!email.files;
  for (const target of targets) pdf = await send(target, email) && pdf;
  return { sent: targets.length, pictures: pictures.length, pdf, failed };
}

function deleteOldPictures() {
  const keep = settings.keep_days * 86400000, busy = new Set([incidents.current()?.id, ...state.outbox.map(x => x.incident.id)]);
  S.deleteAlarmPictures(FOLDER, (name, modified) => !busy.has(name) && Date.now() - modified > keep);
}

if (!process.env.OW_NO_TIMERS) {
  // While an incident is open, time alone can end it.
  setInterval(() => { if (incidents.current()) S.scheduleAlarmTriggerCheck(); }, 5000).unref?.();
  setInterval(() => { if (state.outbox.length && S.haListenerConnected) sendWaiting(); }, 30000).unref?.();
  setInterval(deleteOldPictures, 6 * 3600000).unref?.();
  setTimeout(deleteOldPictures, 60000).unref?.();
}
