/* HA Overwatch server: emails a report after an alarm went off (D-054, issue #26).
 * Part of the server, loaded by server.js after device-changes.js. Names shared with other parts are on S (see README.md in
 * this folder).
 *
 * alarm-incidents.js records an incident, incident-email.js writes the email and ha-email.js sends it. This file joins them
 * to the alarms, the cameras and Home Assistant, notes who armed and disarmed, retries an email that could not be sent, and
 * deletes old pictures. An alarm reports when its `report` setting says so: { enabled, targets: [notify entity or action] }. */
const S = require("./shared");
const { jsonFile } = require("./json-file");
const { createAlarmIncidents } = require("./alarm-incidents");
const { buildIncidentEmail } = require("./incident-email");

const FOLDER = "incidents";
const RETRY_MIN = [1, 5, 15, 60];          // then every hour
const GIVE_UP_MS = 24 * 3600000;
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

function sirensOf(alarm) {
  return S.alarmSirenList(alarm).filter(s => s.armed).map(({ id }) => ({ id, name: S.serverHaStates[id]?.attributes?.friendly_name || id, on: S.serverHaStates[id]?.state === "on" }));
}

const reports = alarm => alarm.report?.enabled === true;
S.alarmWatchers.push(rows => {
  const mine = rows.filter(r => reports(r.alarm));
  if (!incidents.current() && !mine.some(r => r.phase)) return;
  incidents.update(mine.map(r => {
    const armed = (state.flips[r.alarm.id] || []).at(-1);
    return {
      id: r.alarm.id, name: r.alarm.name || r.alarm.id, on: r.on, phase: r.phase, since: r.since, ends_at: r.ends_at,
      armedAt: armed?.on ? armed.at : null, hits: r.hits, zones: r.zones,
      camerasOf: zoneId => S.zoneCameraIds([zoneId]),
      sirens: sirensOf(r.alarm),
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

let sending = false;
async function sendWaiting() {
  if (sending) return;
  sending = true;
  try {
    for (const item of [...state.outbox]) {
      if (item.next > Date.now()) continue;
      try {
        await S.sendHaMessage(item.target, buildIncidentEmail(item.incident, { ...await mailOptions(), part: item.part }));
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
  const zones = S.alarmSelectedZones(alarm, S.loadZones(), S.loadGroups(), S.loadFloors());
  const now = Date.now(), id = `test-${now}`, failed = [];
  const pictures = (await Promise.all(S.zoneCameraIds(zones.map(z => z.id)).slice(0, 3).map(camera =>
    S.saveCameraPicture(camera, `${FOLDER}/${id}`).catch(e => { failed.push(`${camera}: ${e.message}`); return null; })))).filter(Boolean);
  const incident = {
    id, started: now, triggeredAt: now, endedAt: now, alarms: { x: { name: String(alarm.name || "Alarm"), triggered: true, on: false } },
    events: [{ id: 1, kind: "triggered", at: now, name: String(alarm.name || "Alarm") }],
    pictures: pictures.map(p => ({ ...p, event: 1 })), open: [],
  };
  const email = buildIncidentEmail(incident, { ...await mailOptions(), test: true });
  for (const target of targets) await S.sendHaMessage(target, email);
  return { sent: targets.length, pictures: pictures.length, failed };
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
