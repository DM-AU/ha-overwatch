/* HA Overwatch server: reports detections that are not an alarm, such as an animal or a vehicle, by phone and email (D-076).
 * Part of the server, loaded by server.js after incident-reports.js. Names shared with other parts are on S (see README.md).
 *
 * detection-visits.js decides what is one visit and who has been told, detection-email.js writes the messages. This file
 * joins them to the zones, the cameras and Home Assistant. It never touches an alarm: no state, sirens or actions. */
const fs = require("fs");
const crypto = require("crypto");
const S = require("./shared");
const { jsonFile } = require("./json-file");
const { cleanDetectionReports, isReported, alarmTellsAll, limitsHold, createDetectionVisits, listNames } = require("./detection-visits");
const { detectionText, buildDetectionEmail, detectionPdfReport } = require("./detection-email");
const { detectionReason } = require("./report-reason");
const { incidentPdf, paperFor, reportFileName } = require("./incident-pdf");
const { createDetectionPictures } = require("./detection-pictures");
const { makeRoom } = require("./picture-room");
const { whoIsTold } = require("./severity");

const FOLDER = "detections";
const PICTURE_SIZE = { width: 1920, height: 1080 };
const MAX_BODY_BYTES = 5e6;                // pictures in the email itself; the rest of the email is for the PDF
const PDF_WORDS_BYTES = 3e5;               // what a PDF needs besides its pictures
const RETRY_MIN = [1, 5, 15, 60];          // then every hour
const GIVE_UP_MS = 24 * 3600000;
const log = text => console.log(`[HA-Overwatch] ${text}`);

S.testDetectionReport = testDetectionReport;
S.queueDetectionReport = queueReport;
S.openDetectionReport = openReport;
const photographed = new Set();   // the detections that pictures were asked for
S.reportsDetection = key => photographed.has(key);

const visits = createDetectionVisits({
  ...jsonFile("detection_visits.json"),
  isDetecting: id => S.isDetecting(id),
  changedAt: id => S.detectionChangedAt(id),
  severity: e => S.severityNow(e),
  home: () => S.whoIsHome(),
});

const file = jsonFile("detection_reports.json");
// pictures: event key -> its pictures; notes: event key -> why it has none of its own
// alarms: alarm id -> [{ at, state }], how each alarm was in the last day; outbox: emails to send [{ target, report, tries, next, since }]
const state = { pictures: {}, notes: {}, alarms: {}, outbox: [], ...(file.load() || {}) };
const save = () => file.save(state);
const SUMMARY = "summary";   // stands for the Alarm Summary among those who get a report by email (alarm-summary.js, D-105)
const forSummary = (alarm, set) => [...set.emails, ...(S.summaryTakes?.(alarm.id) ? [SUMMARY] : [])];
const zonesOf = alarm => S.alarmSelectedZones(alarm, S.loadZones(), S.loadGroups(), S.loadFloors());
const folderToday = () => `${FOLDER}/${new Date().toISOString().slice(0, 10)}`;

let _checkSoon = null;
S.alarmWatchers.push((rows, zoneOn) => {
  const mine = rows.map(r => ({ alarm: r.alarm, on: r.on, set: cleanDetectionReports(r.alarm) })).map(r => ({ ...r, emails: forSummary(r.alarm, r.set) }))
    .filter(({ set, emails }) => (set.armed.length || set.disarmed.length || set.off.length) && (set.phones.length || emails.length));
  if (!mine.length && !visits.open().length) return;
  noteAlarmStates(rows);
  const { alerts, emails, over, merged, pictures } = visits.update(mine.map(({ alarm, on, set, emails }) => ({
    id: alarm.id, name: alarm.name || alarm.id, phones: set.phones, emails, gapMs: set.gap_min * 60000, all: set.join === "all", everything: set.email_all, soFar: set.so_far,
    allowed: limitsHold(set, S.serverHaStates),
    active: zonesOf(alarm).flatMap(zone => {
      const armed = zoneOn(zone.id);
      if (armed === null) return [];   // not known while Home Assistant starts: looked at again once it is
      return S.zoneDetections(zone).map(m => ({
        entity: m.entity_id, type: m.type, name: m.name || m.entity_id, zoneId: zone.id, zone: zone.name || zone.id, armed,
        at: Date.parse(m.last_changed) || Date.now(), report: isReported(set, m.type, armed, on, () => alarmTellsAll(rows, m.entity_id, set)),
        counts: S.detectionCounts(alarm.id, zone.id, m.type),
      })).filter(d => d.report !== null && d.counts !== null).map(({ counts, ...d }) => (counts ? { ...d, counted: counts } : d));
    }),
  })), S.eventJoin());
  // Those that nobody gets an email about: their alarms have no email address ticked, and the Alarm Summary has them.
  const emailsOf = new Map(mine.map(r => [r.alarm.id, r.emails])), told = v => Object.keys(v.alarms).flatMap(id => emailsOf.get(id) || []);
  S.historyVisits(visits.open(), over, v => told(v).includes(SUMMARY) && told(v).every(t => t === SUMMARY));
  S.historyJoined(merged);
  for (const a of alerts) {
    S.sendPhoneMessage({
      alarms: [], tag: `report-${a.tag}`, quiet: a.quiet, text: time => detectionText(a.events, time),
      zones: byZone(a.events), fresh: byZone(a.events.slice(0, 1)),
      options: { targets: a.targets, critical: false, picture: true, buttons: [], minutes: 30 },
    }).then(r => { for (const x of r.results) S.historySent(`seen-${a.id}`, { target: x.target, channel: "alert", state: x.ok ? "sent" : "failed", error: x.error }); })
      .catch(e => console.error("[HA-Overwatch] Detection report to a phone failed:", e));
  }
  if (photographed.size > 500) photographed.clear();
  for (const p of pictures) { photographed.add(p.key); takePicture(p); }
  const everything = id => mine.find(r => r.alarm.id === id)?.set.email_all === true;
  for (const { targets: all, ...report } of emails) {
    // What needs no checking is only emailed for an alarm that is set to email everything (D-115).
    report.alarms = whoIsTold(report.alarms, report.events, everything, t => t === SUMMARY);
    const targets = all.filter(t => t !== SUMMARY && report.alarms.some(a => a.emails.includes(t))), held = !targets.length && all.some(t => t !== SUMMARY);
    if (report.part && !targets.length) continue;   // the summary waits until it is over
    report.pictures = Object.fromEntries(report.events.map(e => [e.key, state.pictures[e.key] || []]));
    report.notes = Object.fromEntries(report.events.map(e => [e.key, state.notes[e.key] || ""]));
    Object.assign(report, alarmsAt(report), { beside: besideOf(report) });
    Object.assign(report, pathOf(report), { changes: changesIn(report), joined: joinedBy(report) });
    S.historyDetectionReport(report, targets, held);
    if (targets.length) queueReport(report, targets);
  }
  if (emails.length) { forgetPictures(); save(); }
  // Time alone ends a visit, and pictures are due while it goes on.
  if (visits.open().length && !_checkSoon && !process.env.OW_NO_TIMERS) {
    _checkSoon = setTimeout(() => { _checkSoon = null; S.scheduleAlarmTriggerCheck(); }, 5000);
    _checkSoon.unref?.();
  }
});

const DAY_MS = 24 * 3600000;
function noteAlarmStates(rows) {
  const now = Date.now(), effective = new Map(S.buildAlarmEffectiveState().alarms.map(a => [a.raw_id, a]));
  let changed = false;
  for (const { alarm, on, phase } of rows) {
    if (on === null) continue;   // not known
    const e = effective.get(alarm.id), is = phase || (!on ? "disarmed" : Date.parse(e?.arming_ends_at) > now ? "arming" : e?.state || "armed"), had = state.alarms[alarm.id] || [];
    if (had.at(-1)?.state === is) continue;
    const old = had.findLastIndex(x => x.at < now - DAY_MS);
    state.alarms[alarm.id] = [...had.slice(Math.max(0, old)), { at: now, state: is }].slice(-100);
    changed = true;
  }
  if (changed) save();
}
// How the alarms of a report were from its start to its end, and the other alarms that cover its zones: { alarms, others }.
function alarmsAt(report) {
  const during = id => {
    const all = state.alarms[id] || [], from = Math.max(0, all.findLastIndex(x => x.at <= report.started + 1000));
    return all.slice(from).filter((x, i) => !i || x.at <= (report.ended || Date.now()));
  };
  const seen = new Set(report.events.map(e => e.zoneId)), mine = new Set(report.alarms.map(a => a.id));
  return {
    alarms: report.alarms.map(a => ({ ...a, states: during(a.id) })),
    others: S.loadAlarms().filter(a => !mine.has(a.id) && zonesOf(a).some(z => seen.has(z.id))).map(a => ({ id: a.id, name: a.name || a.id, states: during(a.id) })),
  };
}

// What the zones next to it detected (D-104), when one of its alarms shows that (D-138).
const besideOf = r => (S.loadAlarms().some(a => r.alarms.some(x => x.id === a.id) && cleanDetectionReports(a).nearby) ? S.zonesBeside(r.events) : []);
const pathOf = r => S.eventPath([...r.events, ...(r.beside || []).filter(e => !e.ended)].sort((a, b) => a.at - b.at));
// Alarms that were armed or disarmed meanwhile: those that report this or cover its zones, and any other because of what was seen (D-104).
function changesIn(report) {
  const own = new Set([...report.alarms, ...report.others].map(a => a.id)), end = report.ended || Date.now();
  return S.alarmChanges(report.started - 1000, Date.now(), (id, entity, at) => (own.has(id) && at <= end) || causedBy(report.events, entity, at));
}
const causedBy = (events, entity, at) => events.some(e => e.entity === entity && at >= e.at - 1000);

const byZone = events => [...new Set(events.map(e => e.zoneId))].map(id => {
  const own = events.filter(e => e.zoneId === id);
  return { zone_raw_id: id, zone_name: own[0].zone, matches: own.map(e => ({ entity_id: e.entity, type: e.type, name: e.name })) };
});

function queueReport(report, targets) {
  state.outbox = state.outbox.filter(x => !(x.report.id === report.id && !!x.report.part === !!report.part && targets.includes(x.target)));
  const parts = new Map();   // who gets the same is sent the same report, which is then made once
  for (const target of targets) {
    const part = ownPart(report, target), key = part === report ? "" : part.alarms.map(a => a.id).join();
    if (!parts.has(key)) parts.set(key, part);
    state.outbox.push({ target, report: parts.get(key), tries: 0, next: 0, since: Date.now() });
  }
  save();
  setImmediate(sendWaiting);   // after the others of this moment
}
// The whole event, or for someone who chose so only what their own alarms report (D-094).
function ownPart(report, target) {
  if (!report.alarms || !S.getsOwnPart(target)) return report;   // no alarms: from before 0.05.37.18
  const alarms = report.alarms.filter(a => a.emails.includes(target)), mine = report.events.filter(e => e.alarms.some(id => alarms.some(a => a.id === id)));
  if (!mine.length || alarms.length === report.alarms.length) return report;
  // Pictures from other cameras nearby: only from zones that these alarms cover.
  const covered = new Set(S.loadAlarms().filter(a => alarms.some(x => x.id === a.id)).flatMap(zonesOf).map(z => z.id));
  const pictures = Object.fromEntries(mine.map(e => [e.key, (report.pictures[e.key] || []).filter(p => !p.around || p.zoneIds?.some(id => covered.has(id)))]));
  const ended = report.part ? null : Math.max(...mine.map(e => e.until || report.ended));
  return { ...report, alarms, name: listNames(alarms.map(a => a.name)), events: mine, pictures, started: Math.min(...mine.map(e => e.at)), ended, beside: [], changes: (report.changes || []).filter(c => alarms.some(a => a.id === c.id) || causedBy(mine, c.entity, c.at)), ...S.eventPath(mine) };
}
// Which rule put the detections in one report (D-135): { alarm, minutes } when it is everything that alarm saw, else { seconds }.
function joinedBy({ all }) {
  const alarm = all && S.loadAlarms().find(a => a.id === all);
  return alarm ? { alarm: alarm.name || all, minutes: cleanDetectionReports(alarm).gap_min } : { seconds: Math.round(S.eventJoin().gapMs / 1000) };
}
// A visit that is still going on, as a report so far, or null.
function openReport(id) {
  const v = visits.open().find(v => v.id === id);
  if (!v) return null;
  const report = { events: v.events, home: v.home ?? null, started: v.started, ended: null, alarms: Object.entries(v.alarms).map(([id, a]) => ({ id, name: a.name })) };
  Object.assign(report, alarmsAt(report), { beside: besideOf(report) });
  return { id, name: v.name, ...report, changes: changesIn(report), joined: joinedBy(v), part: true, pictures: Object.fromEntries(v.events.map(e => [e.key, state.pictures[e.key] || []])), notes: null, ...pathOf(report) };
}

/* ── Pictures ── */
const MAX_AROUND = 3;
const zonesWith = camera => S.loadZones().filter(z => (z.cameras || []).includes(camera)).map(z => z.id);
// The other cameras of the zone, then those of its smallest zone group, as far as they are covered by one of these alarms that
// has "Also show the other cameras in the area" ticked (D-134).
function camerasAround(zoneId, seen, alarmIds) {
  const wanting = S.loadAlarms().filter(a => alarmIds.includes(a.id) && a.report?.area_cameras === true);
  if (!wanting.length) return [];
  const covered = new Set(wanting.flatMap(zonesOf).map(z => z.id));
  const group = S.loadGroups().filter(g => g.zone_ids.includes(zoneId)).sort((a, b) => a.zone_ids.length - b.zone_ids.length)[0];
  const near = (group?.zone_ids || []).filter(id => id !== zoneId && covered.has(id));
  return S.otherCameraIds([zoneId], seen).concat(S.otherCameraIds(near, [...seen, ...S.zoneCameraIds([zoneId])])).slice(0, MAX_AROUND);
}
const keep = p => ({ name: p.name, at: p.at, bytes: p.bytes, media_id: p.media_id, file: p.file, content_type: p.content_type, ...(p.small && { small: true }) });
const shooter = createDetectionPictures({
  log,
  camerasOf: S.detectingCameraIds, aroundOf: camerasAround, detecting: id => S.isDetecting(id), backupsOf: S.backupCameraIds, nameOf: S.cameraName, remove: S.deleteCameraPicture,
  offline: id => ["unavailable", undefined].includes(S.serverHaStates[id]?.state),
  still: camera => S.recentWalkShot(camera) || S.saveCameraPicture(camera, folderToday(), PICTURE_SIZE),
  low: camera => S.saveLowPicture(camera, folderToday()),
  video: camera => S.saveStreamPicture(camera, folderToday()),
  add(key, p, backup, around) {
    state.pictures[key] = [...(state.pictures[key] || []), { ...keep(p), ...(around && { around: true, zoneIds: zonesWith(p.entity_id) }) }];
    if (!backup && !around) { delete state.notes[key]; S.walkPicture(key, keep(p)); }
    save();
  },
  note(key, text) { if (state.pictures[key]?.some(p => !p.around)) return; state.notes[key] = text; save(); },   // an earlier round may have had one
});
const takePicture = p => shooter.take(p).catch(e => console.error("[HA-Overwatch] Picture for a detection report failed:", e));
function forgetPictures() {
  const used = new Set(visits.open().flatMap(v => v.events.map(e => e.key)));
  for (const of of [state.pictures, state.notes]) for (const key of Object.keys(of)) if (!used.has(key)) delete of[key];
}
let tidying = false;
async function deleteOldPictures() {
  const keep = S.incidentSettings().keep_days * 86400000;
  S.deleteAlarmPictures(FOLDER, (name, modified) => Date.now() - modified > keep);
  if (tidying) return;
  tidying = true;
  try { await makeRoom(S.mediaPath(FOLDER), { keep: folderToday().slice(FOLDER.length + 1), log }); }
  catch (e) { console.warn(`[HA-Overwatch] Old report pictures could not be tidied: ${e.message}`); }
  finally { tidying = false; }
}

/* ── Email ── */
// The report as a PDF in the media folder: { file, pictures: how many it has }. The same report always has the same file name,
// so that trying again does not fill the disk.
// Or { link, text } when it does not fit in an email and there are links without a sign-in (shared-reports.js).
async function makePdf(report, { ...options }, maxBytes) {
  options.reason = detectionReason(report, { test: options.test, again: report.again });
  const content = detectionPdfReport(report, { ...options, maxBytes: maxBytes - PDF_WORDS_BYTES }), paper = paperFor(options.locale);
  const id = crypto.createHash("sha256").update(JSON.stringify(report)).digest("hex").slice(0, 12);
  const { file, media_id } = await S.mediaFile(`${folderToday()}/report-${id}.pdf`);
  await incidentPdf(content, { paper, file });
  if (report.id && !report.part) S.historyPdf(`seen-${report.id}`, file);
  const { size } = await fs.promises.stat(file);
  const linked = async () => {
    if (!S.incidentSettings().public_links) return null;
    await incidentPdf(detectionPdfReport(report, { ...options, max: Infinity }), { paper, file });
    return S.shareReport(file, options);
  };
  if (size > maxBytes || content.count < detectionPdfReport(report, options).count) {
    const link = await linked();
    if (link) return link;
    await incidentPdf(content, { paper, file });
  }
  if (size > maxBytes) throw new Error(`it is too big to email (${(size / 1e6).toFixed(1)} MB)`);
  return { linked, file: { media_id, content_type: "application/pdf", filename: reportFileName("Detection Report", content.name, report.started, report.ended, { ...options, part: report.part }) }, pictures: content.count };
}

// The email and what to send instead when it is refused, best first. One can be a function that makes it.
async function compose(report, test) {
  const options = { ...await S.mailOptions(), test };
  const room = S.incidentSettings().max_email_mb * 1e6 / 1.37 - 1e5, maxBytes = Math.min(MAX_BODY_BYTES, room / 3);
  const build = pdf => buildDetectionEmail(report, { ...options, maxBytes, pdf });
  let pdf = null;
  try { pdf = await makePdf(report, options, room - build(null).bytes); }
  catch (e) { console.error("[HA-Overwatch] The PDF of the detection report could not be made:", e); }
  const link = pdf?.link ? pdf : null;
  return [
    ...(pdf ? [{ ...build(pdf), files: link ? [] : [pdf.file] }] : []),
    ...(link ? [] : [async () => build((pdf && await pdf.linked()) || "failed")]),
    buildDetectionEmail({ ...report, pictures: {}, notes: null }, { ...options, pdf: link || "failed" }),
  ];
}

// made: report -> its emails, so that one for several people is made once.
async function send(target, report, test = false, made = new Map()) {
  if (!S.isEmailTarget(target)) return S.sendHaMessage(target, buildDetectionEmail(report, { ...await S.mailOptions(), test }));
  if (!made.has(report)) made.set(report, await compose(report, test));
  const emails = made.get(report);
  // The words matter more than the PDF and the pictures, one of which may have been deleted.
  for (const [i, email] of emails.entries()) {
    try { return await S.sendHaMessage(target, typeof email === "function" ? await (emails[i] = email()) : await email); }
    catch (e) {
      if (i === emails.length - 1) throw e;
      console.warn(`[HA-Overwatch] Detection report refused, trying a simpler one: ${e.message}`);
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
        await send(item.target, item.report, false, made);
        state.outbox = state.outbox.filter(x => x !== item);
        S.historySent(`seen-${item.report.id}`, { target: item.target, channel: "report", part: item.report.part, state: "sent" });
        log(`Detection report sent through ${item.target}`);
      } catch (e) {
        item.tries += 1;
        item.next = Date.now() + (RETRY_MIN[item.tries - 1] || 60) * 60000;
        console.error(`[HA-Overwatch] Detection report through ${item.target} failed (try ${item.tries}): ${e.message}`);
        const over = Date.now() - item.since > GIVE_UP_MS;
        if (over) state.outbox = state.outbox.filter(x => x !== item);
        S.historySent(`seen-${item.report.id}`, { target: item.target, channel: "report", part: item.report.part, state: over ? "failed" : "trying", error: e.message, next: item.next });
      }
      save();
    }
  } finally { sending = false; }
}

// "Send a test report" in the alarm editor: the settings as they are on screen, whatever the limits say.
async function testDetectionReport(alarm) {
  const set = cleanDetectionReports(alarm || {});
  if (!set.phones.length && !set.emails.length) throw Object.assign(new Error("Choose who gets the reports first"), { status: 400 });
  const own = zonesOf(alarm), zone = own.find(z => S.zoneCameraIds([z.id]).length) || own[0] || { id: "none", name: "a zone" };
  const now = Date.now(), type = set.armed[0] || set.disarmed[0] || set.off[0] || "animal";
  const event = { key: "test", entity: "", type, name: "This is only a test", zoneId: zone.id, zone: zone.name || zone.id, armed: S.serverHaStates[S.zoneSwitchEntityIds(zone)[0]]?.state === "on", alarms: [alarm.id], at: now, until: null };
  const results = [];
  if (set.phones.length) {
    results.push(...(await S.sendPhoneMessage({
      alarms: [], tag: `report-test-${now}`, text: time => detectionText([event], time), zones: byZone([event]),
      options: { targets: set.phones, critical: false, picture: true, buttons: [], minutes: 30 },
    }, { test: true })).results);
  }
  let pictures = [];
  if (set.emails.length) {
    pictures = (await Promise.all(S.zoneCameraIds([zone.id]).slice(0, 2).map(c => S.saveCameraPicture(c, folderToday(), PICTURE_SIZE).catch(e => { log(`No picture for the test report from ${c}: ${e.message}`); return null; })))).filter(Boolean);
  }
  const report = { name: String(alarm.name || "Alarm"), events: [event], started: now, ended: now, part: false, pictures: { test: pictures } };
  Object.assign(report, alarmsAt({ ...report, alarms: [{ id: alarm.id, name: report.name }] }));
  const made = new Map();
  for (const target of set.emails) {
    try {
      await send(target, report, true, made);
      results.push({ target, ok: true });
    } catch (e) { results.push({ target, ok: false, error: e.message }); }
  }
  return { results };
}

if (!process.env.OW_NO_TIMERS) {
  setInterval(() => { if (state.outbox.length && S.haListenerConnected) sendWaiting(); }, 30000).unref?.();
  setInterval(deleteOldPictures, 6 * 3600000).unref?.();
  setTimeout(() => {   // visits that were open before a restart, and old pictures
    if (visits.open().length) S.scheduleAlarmTriggerCheck();
    deleteOldPictures();
  }, 60000).unref?.();
}
