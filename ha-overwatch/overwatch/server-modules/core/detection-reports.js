/* HA Overwatch server: reports detections that are not an alarm, such as an animal or a vehicle, by phone and email (D-076).
 * Part of the server, loaded by server.js after incident-reports.js. Names shared with other parts are on S (see README.md).
 *
 * detection-visits.js decides what is one visit and who has been told, detection-email.js writes the messages. This file
 * joins them to the zones, the cameras and Home Assistant. It never touches an alarm: no state, sirens or actions. */
const S = require("./shared");
const { jsonFile } = require("./json-file");
const { cleanDetectionReports, limitsHold, createDetectionVisits } = require("./detection-visits");
const { detectionText, buildDetectionEmail } = require("./detection-email");
const { firstPicture } = require("./first-picture");

const FOLDER = "detections";
const PICTURE_SIZE = { width: 1920, height: 1080 };
const CAMERA_GAP_MS = 8000;                // UniFi Protect refuses quicker requests
const MAX_BODY_BYTES = 5e6;
const MAX_FOLDER_BYTES = 1024 ** 3;
const RETRY_MIN = [1, 5, 15, 60];          // then every hour
const GIVE_UP_MS = 24 * 3600000;
const log = text => console.log(`[HA-Overwatch] ${text}`);

S.testDetectionReport = testDetectionReport;

function isDetecting(id) {
  const st = S.serverHaStates[id];
  return !st || ["unavailable", "unknown"].includes(st.state) ? null : S.isTriggeredStateValue(st.state);
}
const visits = createDetectionVisits({
  ...jsonFile("detection_visits.json"),
  isDetecting,
  changedAt: id => Date.parse(S.serverHaStates[id]?.last_changed) || null,
});

const file = jsonFile("detection_reports.json");
// pictures: event key -> its pictures; outbox: emails to send [{ target, report, tries, next, since }]
const state = { pictures: {}, outbox: [], ...(file.load() || {}) };
const save = () => file.save(state);
const zonesOf = alarm => S.alarmSelectedZones(alarm, S.loadZones(), S.loadGroups(), S.loadFloors());
const folderToday = () => `${FOLDER}/${new Date().toISOString().slice(0, 10)}`;

let _checkSoon = null;
S.alarmWatchers.push((rows, zoneOn) => {
  const mine = rows.map(r => ({ alarm: r.alarm, set: cleanDetectionReports(r.alarm) }))
    .filter(({ set }) => (set.armed.length || set.disarmed.length) && (set.phones.length || set.emails.length));
  if (!mine.length && !visits.open().length) return;
  const { alerts, emails, pictures } = visits.update(mine.map(({ alarm, set }) => ({
    id: alarm.id, name: alarm.name || alarm.id, phones: set.phones, emails: set.emails, gapMs: set.gap_min * 60000,
    allowed: limitsHold(set, S.serverHaStates),
    active: zonesOf(alarm).flatMap(zone => {
      const armed = zoneOn(zone.id);
      if (armed === null) return [];   // not known while Home Assistant starts: looked at again once it is
      return S.zoneDetections(zone).map(m => ({
        entity: m.entity_id, type: m.type, name: m.name || m.entity_id, zoneId: zone.id, zone: zone.name || zone.id, armed,
        at: Date.parse(m.last_changed) || Date.now(), report: (armed ? set.armed : set.disarmed).includes(m.type),
      }));
    }),
  })));
  for (const a of alerts) {
    S.sendPhoneMessage({
      alarms: [], tag: `report-${a.tag}`, quiet: a.quiet, text: time => detectionText(a.events, time),
      zones: byZone(a.events), fresh: byZone(a.events.slice(0, 1)),
      options: { targets: a.targets, critical: false, picture: true, buttons: [], minutes: 30 },
    }).catch(e => console.error("[HA-Overwatch] Detection report to a phone failed:", e));
  }
  pictures.forEach(takePicture);
  for (const { targets, ...report } of emails) {
    report.pictures = Object.fromEntries(report.events.map(e => [e.key, state.pictures[e.key] || []]));
    for (const target of targets) state.outbox.push({ target, report, tries: 0, next: 0, since: Date.now() });
  }
  if (emails.length) { forgetPictures(); save(); sendWaiting(); }
  // Time alone ends a visit, and pictures are due while it goes on.
  if (visits.open().length && !_checkSoon && !process.env.OW_NO_TIMERS) {
    _checkSoon = setTimeout(() => { _checkSoon = null; S.scheduleAlarmTriggerCheck(); }, 5000);
    _checkSoon.unref?.();
  }
});

const byZone = events => [...new Set(events.map(e => e.zoneId))].map(id => {
  const own = events.filter(e => e.zoneId === id);
  return { zone_raw_id: id, zone_name: own[0].zone, matches: own.map(e => ({ entity_id: e.entity, type: e.type, name: e.name })) };
});

/* ── Pictures ── */
const cameraAt = new Map(), smallCameras = new Set();
function takePicture({ key, entity, zoneId }) {
  for (const camera of S.detectingCameraIds(zoneId, entity).slice(0, 3)) {
    if (Date.now() - cameraAt.get(camera) < CAMERA_GAP_MS) continue;
    cameraAt.set(camera, Date.now());
    const now = () => S.saveCameraPicture(camera, folderToday(), PICTURE_SIZE);
    const sharp = () => S.saveStreamPicture(camera, folderToday());
    const add = p => {
      if (p.small) smallCameras.add(camera);
      state.pictures[key] = [...(state.pictures[key] || []), { name: p.name, at: p.at, bytes: p.bytes, media_id: p.media_id, content_type: p.content_type }];
      save();
      return p;
    };
    // A camera that only gives small stills gives a sharp one from its live video.
    if (smallCameras.has(camera)) sharp().catch(now).then(add).catch(e => log(`No picture for the detection report from ${camera}: ${e.message}`));
    else firstPicture({ now, sharp, add, log: text => log(`${text} (${camera})`) });
  }
}
function forgetPictures() {
  const used = new Set(visits.open().flatMap(v => v.events.map(e => e.key)));
  for (const key of Object.keys(state.pictures)) if (!used.has(key)) delete state.pictures[key];
}
function deleteOldPictures() {
  const keep = S.incidentSettings().keep_days * 86400000;
  S.deleteAlarmPictures(FOLDER, (name, modified) => Date.now() - modified > keep);
  S.trimMediaFolder(FOLDER, MAX_FOLDER_BYTES, name => folderToday().endsWith(name));
}

/* ── Email ── */
async function send(target, report, test = false) {
  const maxBytes = Math.min(MAX_BODY_BYTES, S.incidentSettings().max_email_mb * 1e6 / 1.37 - 1e5);
  const email = buildDetectionEmail(report, { ...await S.mailOptions(), maxBytes, test });
  try { await S.sendHaMessage(target, email); }
  catch (e) {
    // The words matter more than the pictures, one of which may have been deleted.
    if (!email.pictures.length || !S.isEmailTarget(target)) throw e;
    await S.sendHaMessage(target, buildDetectionEmail({ ...report, pictures: {} }, { ...await S.mailOptions(), test }));
    console.warn(`[HA-Overwatch] Detection report sent without its pictures: ${e.message}`);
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
        await send(item.target, item.report);
        state.outbox = state.outbox.filter(x => x !== item);
        log(`Detection report sent through ${item.target}`);
      } catch (e) {
        item.tries += 1;
        item.next = Date.now() + (RETRY_MIN[item.tries - 1] || 60) * 60000;
        console.error(`[HA-Overwatch] Detection report through ${item.target} failed (try ${item.tries}): ${e.message}`);
        if (Date.now() - item.since > GIVE_UP_MS) state.outbox = state.outbox.filter(x => x !== item);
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
  const now = Date.now(), type = set.armed[0] || set.disarmed[0] || "animal";
  const event = { key: "test", entity: "", type, name: "This is only a test", zoneId: zone.id, zone: zone.name || zone.id, armed: S.serverHaStates[S.zoneSwitchEntityIds(zone)[0]]?.state === "on", at: now, until: null };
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
  for (const target of set.emails) {
    try {
      await send(target, { name: String(alarm.name || "Alarm"), events: [event], started: now, ended: now, part: false, pictures: { test: pictures } }, true);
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
