/* HA Overwatch server: emails a report after an alarm went off (D-054, issue #26).
 * Part of the server, loaded by server.js after device-changes.js. Names shared with other parts are on S (see README.md in
 * this folder).
 *
 * alarm-incidents.js records an incident, incident-email.js writes the email and ha-email.js sends it. This file joins them
 * to the alarms, the cameras and Home Assistant, notes who armed and disarmed, retries an email that could not be sent, and
 * deletes old pictures. A report that is too big to email gets a link that needs a Home Assistant sign-in (D-057). An alarm reports when its `report` setting says so: { enabled, targets: [notify entity or action],
 * nearby: false for only the zones where it was triggered, without the way there and its other zones (D-138),
 * disarmed_zones: false to leave out what its disarmed zones detected, lead_min: minutes before it that its other zones
 * are included, 1 when not set, area_cameras: true for a picture from the other cameras nearby when it is triggered }. */
const fs = require("fs");
const S = require("./shared");
const { jsonFile } = require("./json-file");
const { createAlarmIncidents } = require("./alarm-incidents");
const { buildIncidentEmail } = require("./incident-email");
const { firstPicture } = require("./first-picture");
const { incidentPdf, paperFor, reportFileName } = require("./incident-pdf");

const FOLDER = "incidents";
const RETRY_MIN = [1, 5, 15, 60];          // then every hour
const GIVE_UP_MS = 24 * 3600000;
const PICTURE_SIZE = { width: 1920, height: 1080 };   // enough to recognise someone
const MAX_BODY_BYTES = 5e6;                // pictures in the email itself, which also has to open on a phone
const MIN_BODY_BYTES = 1.5e6;
const ENCODING = 1.37;                     // files grow by this much in an email
const MAX_FOLDER_BYTES = 2 * 1024 ** 3;    // all reports together, so that they never fill the disk
const CAMERA_REST_MS = 8000;              // UniFi Protect refuses quicker requests
const NEAR_MS = 5000;                      // a dashboard's press and HA's report of the switch belong together
const log = text => console.log(`[HA-Overwatch] ${text}`);

S.noteAlarmFlip = noteAlarmFlip;
S.noteDashboardUse = noteDashboardUse;
S.incidentSettings = () => ({ ...settings, last: state.last || null, waiting: state.outbox.length });
S.saveIncidentSettings = saveIncidentSettings;
S.sendTestReport = sendTestReport;
S.haWebAddress = webAddress;
S.mailOptions = mailOptions;
S.queueIncidentReport = queueReport;
S.openIncident = openIncident;

const file = jsonFile("incident_reports.json");
const settingsFile = jsonFile("incident_settings.json");
// max_email_mb: the whole email. Gmail takes 25 MB, Outlook.com and iCloud about 20. link_url: "" to use Home Assistant's own.
// public_links: a report that is too big gets a link that needs no sign-in (shared-reports.js).
// history_months: how long the history lists them (history.js).
const settings = { keep_days: 30, history_months: 12, max_email_mb: 20, link_url: "", public_links: false, ...(settingsFile.load() || {}) };
// flips: alarm id -> its last changes [{ on, at, by, sure }]; uses: presses on dashboards; outbox: emails to send
const state = { flips: {}, uses: [], outbox: [], last: null, ...(file.load() || {}) };
const save = () => file.save(state);

function saveIncidentSettings(input) {
  const next = { ...settings };
  const number = (key, min, max, what) => {
    if (input?.[key] === undefined) return;
    next[key] = Math.round(Number(input[key]));
    if (!(next[key] >= min && next[key] <= max)) throw new Error(`Choose between ${min} and ${max} ${what}`);
  };
  number("keep_days", 1, 365, "days");
  number("history_months", 1, 60, "months");
  number("max_email_mb", 5, 50, "MB");
  if (input?.link_url !== undefined) {
    next.link_url = String(input.link_url).trim().replace(/\/+$/, "");
    if (next.link_url && !/^https?:\/\/[^\s/?#@]+$/.test(next.link_url)) throw new Error("Enter an address such as https://home.example.com");
  }
  if (input?.public_links !== undefined) next.public_links = input.public_links === true;
  Object.assign(settings, next);
  settingsFile.save(settings);
  deleteOldPictures();
}

/* ── Who armed or disarmed ── */
// source: who or what did it, from who-changed.js.
function noteAlarmFlip(switchId, on, source) {
  const alarm = S.loadAlarms().find(a => S.alarmSwitchEntityIds(a).includes(switchId));
  if (!alarm) return;
  state.flips[alarm.id] = [...(state.flips[alarm.id] || []), { on, at: Date.now(), ...source }].slice(-60);   // a day of them, for the Alarm Summary
  save();
}
// A press on a dashboard. HA only sees the add-on's own user behind it, so note the device, and the person when a PIN was
// used or the dashboard is open in Home Assistant, which says who is signed in.
function noteDashboardUse(who, person = null, at = Date.now()) {
  state.uses = [...state.uses, { at, device: who.device?.name || null, person: person || who.user || null }].slice(-200);
  save();
}
function byText(alarmId, on, at) {
  const near = xs => xs.filter(x => Math.abs(x.at - at) <= NEAR_MS).sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at));
  const flip = near((state.flips[alarmId] || []).filter(f => f.on === on))[0];
  if (flip?.sure) return flip.by;
  const uses = near(state.uses);
  const use = uses.find(u => u.person) || uses[0];
  if (use) return [use.person && `by ${use.person}`, use.device ? `on ${use.device}` : "on the Overwatch dashboard in Home Assistant"].filter(Boolean).join(" ");
  return flip?.by || "by an unidentified source";
}

/* Alarms that were armed or disarmed from `from` to `to`: [{ id, name, on, at, by }], when wanted(alarm id, entity, at) says so.
 * entity: the sensor that led to it, if known. */
S.alarmChanges = (from, to, wanted) => S.loadAlarms().flatMap(a => (state.flips[a.id] || [])
  .filter(f => f.at >= from && f.at <= to && wanted(a.id, f.entity, f.at))
  .map(f => {
    const by = byText(a.id, f.on, f.at), started = f.entity && by.startsWith("by the automation") ? `, started by ${S.serverHaStates[f.entity]?.attributes?.friendly_name || f.entity}` : "";
    return { id: a.id, name: a.name || a.id, on: f.on, at: f.at, by: by + started, entity: f.entity || null };
  })).sort((a, b) => a.at - b.at);

/* ── Recording ── */
const smallCameras = new Set();   // these only give Home Assistant small pictures
const incidents = createAlarmIncidents({
  ...jsonFile("alarm_incident.json"),
  log,
  takePictures(incidentId, eventId, cameras, { at, cause }) {
    const folder = `${FOLDER}/${incidentId}`, held = eventId === "held", s = ms => (ms / 1000).toFixed(1);
    for (const camera of cameras) {
      const asked = Date.now();
      const add = picture => {
        if (!held) log(`Report picture from ${camera}${picture.small ? " (small)" : ""}${cause ? ", which set the alarm off" : ""}: asked ${s(asked - (at || asked))} s after the detection, taken ${s(picture.at - asked)} s later, here after ${s(Date.now() - asked)} s`);
        incidents.addPicture(incidentId, eventId, picture);
        const event = !held && incidents.open().find(i => i.id === incidentId)?.events.find(e => e.id === eventId);
        if (event?.entity) S.walkPictureOf(event.entity, event.at, picture);
        return picture;
      };
      const take = () => S.saveCameraPicture(camera, folder, PICTURE_SIZE);
      // One it took a moment ago for another report, and a new one as soon as the camera allows it.
      const earlier = !held && S.recentWalkShot(camera);
      if (earlier) setTimeout(() => take().then(add).catch(e => log(`No second picture from ${camera}: ${e.message}`)), CAMERA_REST_MS).unref?.();
      const now = () => earlier || take();
      const sharp = () => S.saveStreamPicture(camera, folder);
      // A held picture may come from the live video, which then runs already.
      if (held) { (smallCameras.has(camera) ? sharp().catch(now) : now()).then(add).catch(e => log(`No picture for the report from ${camera}: ${e.message}`)); continue; }
      firstPicture({ now, sharp, low: () => S.saveLowPicture(camera, folder), drop: S.deleteCameraPicture, add, log: text => log(`${text} (${camera})`) }).then(got => {
        if (!got.length) incidents.addPicture(incidentId, eventId, null, camera);
        if (got.some(p => p.small && !p.low)) smallCameras.add(camera);
      });
    }
  },
  deletePicture: S.deleteCameraPicture,
  changedAt: id => S.detectionChangedAt(id),
  isDetecting: id => S.isDetecting(id),
  home: () => S.whoIsHome?.() ?? null,
  discard: id => S.deleteAlarmPictures(FOLDER, name => name === id),
  finish(incident, part) {
    complete(incident);
    addWalk(incident);
    addChanges(incident);
    if (!part) walks.delete(incident.id);
    const targets = new Set(S.loadAlarms().filter(a => incident.alarms[a.id]).flatMap(a => a.report?.targets || []));
    const summary = Object.keys(incident.alarms).some(id => S.summaryTakes?.(id));
    if (!targets.size) log(summary ? "No report sent: nobody is chosen to get it. It is in the Alarm Summary" : "No report sent: nobody is chosen to get it");
    S.historyIncident(incident, { part, targets: [...targets], summary });
    queueReport(incident, [...targets], part);
    deleteOldPictures();
  },
});
// Alarms that do not report are recorded for the history only (D-092), without pictures.
const quietIncidents = createAlarmIncidents({
  ...jsonFile("alarm_incident_quiet.json"),
  log() {}, takePictures() {}, discard() {},
  changedAt: id => S.detectionChangedAt(id),
  isDetecting: id => S.isDetecting(id),
  home: () => S.whoIsHome?.() ?? null,
  finish(incident, part) { complete(incident); addChanges(incident); S.historyIncident(incident, { part, quiet: true }); },
});

// What is only known when the report is made: who armed and disarmed, and what is still open.
function complete(incident) {
  incident.asOf = Date.now();
  for (const e of incident.events) if (["armed", "disarmed"].includes(e.kind)) e.by = byText(e.alarm, e.kind === "armed", e.at);
  incident.open = stillOpen(Object.keys(incident.alarms));
}
// A copy of an incident that is still going on, or null.
function openIncident(id, quiet) {
  const found = (quiet ? quietIncidents : incidents).open().find(i => i.id === id);
  if (!found) return null;
  const copy = JSON.parse(JSON.stringify(found));
  complete(copy);
  if (!quiet) addWalk(copy);
  addChanges(copy);
  return copy;
}

// Whether a report of an alarm is recording what this sensor detects now.
S.recordsDetection = entity => incidents.open().some(i => i.detecting?.[entity]?.on);

/* ── The way to it (D-094) ── */
const walks = new Map();   // incident id -> the way to it, as it was when the alarm went off
// Looked at when it goes off, so that its pictures are kept, and again for the report, because it goes on.
function walkOf(incident) {
  const wanted = S.loadAlarms().some(a => incident.alarms[a.id]?.triggered && a.report?.disarmed_zones !== false && a.report?.nearby !== false);
  const first = incident.events.filter(e => e.kind === "detected").sort((a, b) => a.at - b.at)[0];
  const walk = (wanted && first && S.walkTo(first.entity, first.at)) || walks.get(incident.id) || null;
  walks.set(incident.id, walk);
  return walk;
}
// Adds what was seen on the way to what the alarm's other zones detected, with one picture each.
function addWalk(incident) {
  const walk = walkOf(incident);
  if (!walk) return;
  incident.walk = { path: walk.path, plan: walk.plan, alarm: walk.alarm };
  incident.aside ||= [];
  walk.before.forEach((e, i) => {
    let aside = incident.aside.find(o => o.entity === e.entity && Math.abs(o.at - e.at) < 1000);
    if (!aside) incident.aside.push(aside = { id: `w${i + 1}`, entity: e.entity, type: e.type, name: e.name, zoneId: e.zoneId, zone: e.zone, disarmed: !e.armed, at: e.at, until: e.until, on: !e.until });
    aside.walk = e.key;
    const picture = e.pictures.find(p => !p.small) || e.pictures[0];
    if (picture && !incident.pictures.some(p => p.event === aside.id || p.file === picture.file)) incident.pictures.push({ ...picture, event: aside.id });
  });
}
// Other alarms that were armed or disarmed because of something in this incident (D-104). Its own alarms have events for that.
function addChanges(incident) {
  const seen = [...incident.events.filter(e => e.kind === "detected"), ...(incident.aside || [])];
  incident.changes = S.alarmChanges(Math.min(incident.started, ...seen.map(e => e.at)) - 1000, Date.now(), (id, entity, at) => !incident.alarms[id] && seen.some(e => e.entity === entity && at >= e.at - 1000));
}
// incident.again: someone sends it again from the History.
function queueReport(incident, targets, part = false) {
  state.outbox = state.outbox.filter(x => !(x.incident.id === incident.id && x.part === part && targets.includes(x.target)));
  for (const target of targets) state.outbox.push({ target, part, incident, tries: 0, next: 0, since: Date.now() });
  save();
  setImmediate(sendWaiting);
}

function stillOpen(alarmIds) {
  return [...new Set(alarmIds.flatMap(id => S.alarmArmCheck(id) || []).filter(p => p.problem === "open").map(p => p.name))];
}

let _timeZone = null;
function learnTimeZone() { mailOptions().then(o => { _timeZone = o.timeZone; }).catch(() => {}); }   // tried again at the next check

function sirensOf(alarm, zoneIds) {
  const clock = _timeZone && new Intl.DateTimeFormat("en-GB", { timeZone: _timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(new Date());
  return S.alarmSirenPlan(alarm, clock, zoneIds).map(({ id, uses }) => ({ id, uses, name: S.serverHaStates[id]?.attributes?.friendly_name || id, on: S.serverHaStates[id]?.state === "on" }));
}

const zonesOf = alarm => S.alarmSelectedZones(alarm, S.loadZones(), S.loadGroups(), S.loadFloors());
const leadMs = report => { const min = Number(report.lead_min ?? 1); return (min >= 0 ? Math.min(min, 60) : 1) * 60000; };
const reports = alarm => alarm.report?.enabled === true;
S.alarmWatchers.push((rows, zoneOn) => {
  const mine = rows.filter(r => reports(r.alarm)), quiet = rows.filter(r => !reports(r.alarm));
  if (mine.length && !_timeZone) learnTimeZone();
  if (!incidents.open().length && !quietIncidents.open().length && !mine.length && !quiet.some(r => r.phase)) return;
  // The smallest zone group a zone is in, such as "Driveway".
  let groups;
  const groupOf = zoneId => {
    groups ||= S.loadGroups().filter(g => g?.name).sort((a, b) => a.zone_ids.length - b.zone_ids.length);
    return groups.find(g => g.zone_ids.includes(zoneId));
  };
  const areaOf = zoneId => groupOf(zoneId)?.name || null;
  // The other cameras in the zone group of these zones, as far as the alarm covers it, or of the zone itself without a group.
  const camerasAround = alarm => (zoneIds, seen) => {
    const near = new Set(zoneIds.flatMap(id => [id, ...(groupOf(id)?.zone_ids || [])]));
    return S.otherCameraIds(zonesOf(alarm).map(z => z.id).filter(id => near.has(id) && (zoneOn(id) !== false || alarm.report.disarmed_zones !== false)), seen);
  };
  // Whether the report of this alarm shows what another sensor detects in this zone. Without what is nearby: only where it was triggered.
  const shows = r => {
    const { disarmed_zones, nearby } = r.alarm.report;
    const there = nearby === false && new Set([...r.hits.map(z => z.zone_raw_id), ...incidents.open().flatMap(i => Object.keys(i.alarms[r.alarm.id]?.zones || {}))]);
    return z => (!z.disarmed || disarmed_zones !== false) && (!there || there.has(z.zone_raw_id));
  };
  const asSeen = silent => r => {
    const armed = (state.flips[r.alarm.id] || []).at(-1);
    return {
      id: r.alarm.id, name: r.alarm.name || r.alarm.id, leadMs: silent ? 0 : leadMs(r.alarm.report), on: r.on, phase: r.phase, since: r.since, ends_at: r.ends_at,
      armedAt: armed?.on ? armed.at : null, hits: r.hits, zones: r.zones, others: silent ? [] : r.others.filter(shows(r)).map(z => S.withMembers(z)),
      get disarmedZones() { return zonesOf(r.alarm).filter(z => zoneOn(z.id) === false).map(z => z.name || z.id); },
      camerasOf: silent ? () => [] : S.detectingCameraIds, areaOf, zoneOn, around: !silent && r.alarm.report.area_cameras === true ? camerasAround(r.alarm) : null,
      get sirens() { return r.acts ? sirensOf(r.alarm, r.acted) : []; },
    };
  };
  incidents.update(mine.map(asSeen(false)));
  quietIncidents.update(quiet.map(asSeen(true)));
  for (const i of incidents.open()) if (i.triggeredAt && !walks.has(i.id)) walkOf(i);
  S.historyOpenIncidents(incidents.open());
  S.historyOpenIncidents(quietIncidents.open(), true);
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

// The page in Home Assistant that gives the PDF after a sign-in (integration/ha_overwatch/report.py): { link, note }. note
// says why there is no link, or that it only works at home.
const WHERE = "Enter it in Home Assistant under Settings, System, Network, or in the alarm editor.";
async function reportLink(incident, name) {
  try {
    const ready = await S._haApiRequest("GET", "/api/ha_overwatch/reports");
    if (ready.status === 404) return { link: "", note: "There is no link to the report, because Home Assistant has not been restarted since Overwatch was updated. Restart Home Assistant once." };
    if (ready.status !== 200) throw new Error(`Home Assistant answered ${ready.status}`);
    const { base, outside } = await webAddress();
    if (!base) return { link: "", note: `There is no link to the report, because Home Assistant has no address for use away from home. ${WHERE}` };
    return { link: `${base}/overwatch-report/${incident.id}/${name}`, note: outside ? "" : `The link only works at home, because Home Assistant has no address for use away from home. ${WHERE}` };
  } catch (e) { log(`No link for the report: ${e.message}`); return { link: "", note: `There is no link to the report: ${e.message}.` }; }
}
// The address of Home Assistant for links in an email: { base, outside: whether it works away from home }.
async function webAddress() {
  const config = JSON.parse((await S._haApiRequest("GET", "/api/config")).body);
  const outside = settings.link_url || config.external_url || await cloudAddress();
  return { base: String(outside || config.internal_url || "").replace(/\/+$/, ""), outside: !!outside };
}
async function cloudAddress() {
  try {
    const cloud = await S.haWsRequest({ type: "cloud/status" }, 5000);
    return cloud?.remote_domain && cloud.prefs?.remote_enabled !== false ? `https://${cloud.remote_domain}` : "";
  } catch { return ""; }   // not set up
}

/* The email with the PDF, or with a link to it when the two are too big together. email.simpler() is for when Home Assistant
 * or the mail server refuses that one: the link, or neither. `sent`: how the PDF goes with it. */
async function compose(incident, { part = false, test = false, plain = false } = {}) {
  const { locale, timeZone } = await mailOptions();
  const room = settings.max_email_mb * 1e6 / ENCODING - 1e5;
  const build = (pdf, link = "", linkNote = "", maxBytes = Math.min(MAX_BODY_BYTES, room)) => ({ ...buildIncidentEmail(incident, { locale, timeZone, part, test, pdf, link, linkNote, maxBytes }), sent: pdf });
  const name = part ? "report-so-far" : "report";
  let file;
  try {
    file = await S.mediaFile(`${FOLDER}/${incident.id}/${name}.pdf`);
    await incidentPdf(build("attached").report, { paper: paperFor(locale), file: file.file });
  } catch (e) {
    console.error("[HA-Overwatch] The PDF of the incident report could not be made:", e);
    return build(plain ? "plain" : "failed");
  }
  const { link, note } = await reportLink(incident, name);
  if (note) log(note);
  if (plain) return build("plain", link, link || test ? note : "");

  const linked = async () => {
    const shared = await S.shareReport(file.file, { locale, timeZone });
    return shared ? build("shared", shared.link, shared.text) : build(link ? "link" : "no_link", link, note);
  };
  const left = room - fs.statSync(file.file).size;
  if (left < MIN_BODY_BYTES) { log(`The report is too big to attach: ${link ? "sent with a link" : "there is no link to it that asks for a sign-in"}`); return linked(); }
  const recs = Object.values(incident.alarms), names = (recs.some(r => r.triggered) ? recs.filter(r => r.triggered) : recs).map(r => r.name).join(" ");
  return {
    ...build(!test ? "attached" : link ? "test" : "test_no_link", test ? link : "", test ? note : "", Math.min(MAX_BODY_BYTES, left)),
    files: [{ media_id: file.media_id, content_type: "application/pdf", filename: reportFileName("Alarm Report", names, incident.triggeredAt || incident.started, incident.endedAt || null, { timeZone, locale, part }) }],
    simpler: async () => { const email = await linked(); return email.sent === "no_link" ? build("failed") : email; },
  };
}

// The report matters more than the PDF: when Home Assistant refuses the email, try once more without it.
async function send(target, email) {
  try { await S.sendHaMessage(target, email); return email.sent; }
  catch (e) {
    if (!email.simpler) throw e;
    const simpler = await email.simpler();
    await S.sendHaMessage(target, simpler);
    console.warn(`[HA-Overwatch] Incident report sent without its PDF attached: ${e.message}`);
    return simpler.sent;
  }
}

let sending = false;
async function sendWaiting() {
  if (sending) return;
  sending = true;
  const made = {};   // the same report for several people is made once
  try {
    for (const item of [...state.outbox]) {
      if (item.next > Date.now()) continue;
      try {
        const plain = !S.isEmailTarget(item.target), key = `${item.incident.id}/${item.part}/${plain}/${!!item.incident.again}`;
        await send(item.target, await (made[key] ||= compose(item.incident, { part: item.part, plain })));
        state.outbox = state.outbox.filter(x => x !== item);
        state.last = { at: Date.now(), ok: true, target: item.target };
        S.historySent(`alarm-${item.incident.id}`, { target: item.target, channel: "report", part: item.part, state: "sent" });
        log(`Incident report sent through ${item.target}`);
      } catch (e) {
        item.tries += 1;
        item.next = Date.now() + (RETRY_MIN[item.tries - 1] || 60) * 60000;
        state.last = { at: Date.now(), ok: false, target: item.target, error: e.message };
        console.error(`[HA-Overwatch] Incident report through ${item.target} failed (try ${item.tries}): ${e.message}`);
        const over = Date.now() - item.since > GIVE_UP_MS;
        if (over) state.outbox = state.outbox.filter(x => x !== item);
        S.historySent(`alarm-${item.incident.id}`, { target: item.target, channel: "report", part: item.part, state: over ? "failed" : "trying", error: e.message, next: item.next });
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
    S.saveCameraPicture(camera, `${FOLDER}/${id}`, PICTURE_SIZE).catch(e => { failed.push(`${camera}: ${e.message}`); return null; })))).filter(Boolean);
  const incident = {
    id, started: now, triggeredAt: now, endedAt: now, alarms: { x: { name: String(alarm.name || "Alarm"), triggered: true, on: false } },
    events: [{ id: 1, kind: "triggered", at: now, name: String(alarm.name || "Alarm") }],
    pictures: pictures.map(p => ({ ...p, event: 1 })), open: [],
  };
  const made = {}, sent = [];
  for (const target of targets) {
    const plain = !S.isEmailTarget(target);
    sent.push(await send(target, await (made[plain] ||= compose(incident, { test: true, plain }))));
  }
  const emails = sent.filter(x => x !== "plain");
  return { sent: targets.length, pictures: pictures.length, pdf: !emails.some(x => !["attached", "test", "test_no_link"].includes(x)), link_note: (await reportLink(incident, "report")).note, failed };
}

function deleteOldPictures() {
  const keep = settings.keep_days * 86400000, busy = new Set([...incidents.open().map(i => i.id), ...state.outbox.map(x => x.incident.id)]);
  S.deleteAlarmPictures(FOLDER, (name, modified) => !busy.has(name) && Date.now() - modified > keep);
  S.trimMediaFolder(FOLDER, MAX_FOLDER_BYTES, name => busy.has(name));
  S.tidySharedReports?.();
}

if (!process.env.OW_NO_TIMERS) {
  // While an incident is open, time alone can end it, and pictures are due.
  setInterval(() => { if (incidents.open().length || quietIncidents.open().length) S.scheduleAlarmTriggerCheck(); }, 2000).unref?.();
  setInterval(() => { if (state.outbox.length && S.haListenerConnected) sendWaiting(); }, 30000).unref?.();
  setInterval(deleteOldPictures, 6 * 3600000).unref?.();
  setTimeout(deleteOldPictures, 60000).unref?.();
}
