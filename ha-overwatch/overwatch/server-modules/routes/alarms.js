"use strict";
/* HA Overwatch server routes: alarms, alarm timers, effective and triggered alarm state, automation error acknowledge, automation on/off, alarm response sync.
 * Split from the request handler in server.js. init(ctx) runs once, on the first request, with the
 * server's shared helpers and state; handle() returns true when it answered the request. */
const S = require("../core/shared");
const { LEVELS } = require("../core/alarm-rules");
const { modeOf } = require("../core/alarm-auto");
const { detectionLengths } = require("../core/detection-lengths");
let ctx;
let automationProblems, buildAlarmEffectiveState, buildAlarmTriggeredState, canArm, err, json, loadAlarms, readBody, saveAlarms, setManagedAutomationEnabled, syncAlarmResponseAutomations;

function init(c) {
  ctx = c;
  ({ automationProblems, buildAlarmEffectiveState, buildAlarmTriggeredState, canArm, err, json, loadAlarms, readBody, saveAlarms, setManagedAutomationEnabled, syncAlarmResponseAutomations } = c);
}

const zoneSwitchesOf = alarm => S.alarmSelectedZones(alarm, S.loadZones(), S.loadGroups(), S.loadFloors()).map(z => S.zoneSwitchEntityIds(z)[0]);

// What the dashboards poll: timers, alarms that are Pending or Triggered, and undismissed notices.
function alarmLiveState() {
  const triggers = [], notices = [];
  for (const a of S.recentAlarmTriggeredState().alarms) {
    if (a.state === "pending" || a.triggered_armed || a.arming_ends_at) {
      triggers.push({
        alarm_id: a.raw_id,
        state: a.state === "pending" ? "pending" : a.triggered_armed ? "triggered" : "arming",
        ends_at: a.pending_ends_at || (a.triggered_armed ? null : a.arming_ends_at),
        zones: a.triggered_zones.filter(z => z.armed).map(z => z.zone_name),
      });
    }
    if (a.notice) notices.push({ alarm_id: a.raw_id, ...a.notice });
  }
  const not_watched = Object.fromEntries(S.buildAlarmEffectiveState().alarms.filter(a => a.not_watched.length).map(a => [a.raw_id, a.not_watched]));
  return { now: new Date().toISOString(), timers: S.alarmTimers?.list() || [], zone_timers: S.zoneTimers?.list() || [], triggers, notices, not_watched, pins: S.pinsInUse(), auto: S.alarmAuto?.status() || [], guests: S.alarmAuto?.guests() || null };
}

// An alarm that lost a siren or an alert is found in the log: "Alarm Front Yard saved: actions siren, notify -> none".
function logActionChanges(before, after) {
  const actions = a => Object.values(a?.responses || {}).flatMap(set => (set?.actions || []).map(x => x.type)).join(", ") || "none";
  for (const old of before) {
    const now = after.find(a => a.id === old.id);
    if (!now) console.log(`[HA-Overwatch] Alarm ${old.name} deleted on a dashboard`);
    else if (actions(old) !== actions(now)) console.log(`[HA-Overwatch] Alarm ${now.name} saved: actions ${actions(old)} -> ${actions(now)}`);
  }
}

// "Disarm for" and keeping an alarm Disarmed need a PIN like disarming does. More time straight after a PIN does not ask again.
async function pinForTimer(who, id, action, pin) {
  const alarm = loadAlarms().find(a => a.id === id);
  const running = S.alarmTimers.get(id);
  const first = !running;
  if (!alarm || action === "stop" || (running && running.kind !== "disarm")) return { first };
  if (first && S.serverHaStates[S.alarmSwitchEntityIds(alarm)[0]]?.state === "off") return { first };   // a timer to arm it
  const device = S.pinDevice(who);
  const recent = action === "add" && running && S.alarmPins.mayAddTime(device, id);
  if (recent) return { person: recent, first };
  const person = await S.pinForDisarm(who, S.alarmSwitchEntityIds(alarm).slice(0, 1), pin, !!running);
  if (person && action === "add") S.alarmPins.allowMoreTime(device, id, person);
  return { person, first };
}

async function handle(req, res, pathname, requestSearch, who) {

  /* ── /ow/alarms — alarm definitions ─────────────────────── */
  if (pathname === "/ow/alarms" && req.method === "GET") {
    json(res, loadAlarms());
    return true;
  }
  if (pathname === "/ow/alarms" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const sent = Array.isArray(body) ? body : body?.alarms;
      if (!Array.isArray(sent)) { err(res, "No list of alarms", 400); return true; }   // an empty list deletes them all
      const before = loadAlarms(), alarms = S.withNewerChoices(S.withoutRevived(sent, before), before);
      saveAlarms(alarms);
      logActionChanges(before, alarms);
      S.alarmRules?.scheduleEvaluate();
      let response_sync = null;
      try { response_sync = await syncAlarmResponseAutomations(alarms); }
      catch (syncErr) {
        console.warn("[OW-AlarmResponse] sync after alarm save failed:", syncErr.message);
        response_sync = { ok: false, errors: [{ error: syncErr.message }] };
      }
      try { await S.renameAlarmsInAutomations(before, alarms); }
      catch (e) { console.warn("[OW-Auto] renaming an alarm in automations failed:", e.message); }
      json(res, { ok: true, response_sync });
    } catch (e) { err(res, e.message, 500); }
    return true;
  }

  /* ── Alarm timers. `now` lets a tablet with a wrong clock show the right countdown. ── */
  if (pathname === "/ow/alarms/timers" && req.method === "GET") {
    json(res, alarmLiveState());
    return true;
  }
  // How long detections lasted lately, for the alarm editor (D-127).
  if (pathname === "/ow/alarms/detection-lengths" && req.method === "GET") {
    if (who.role !== "admin") { err(res, "Administrators only", 403); return true; }
    try { json(res, await detectionLengths((new URLSearchParams(requestSearch || "").get("zones") || "").split(","))); }
    catch (e) { err(res, e.message, 502); }
    return true;
  }
  // What is open or offline in an alarm's zones, asked before arming it by hand.
  if (pathname === "/ow/alarms/arm-check" && req.method === "GET") {
    const problems = S.alarmArmCheck(new URLSearchParams(requestSearch || "").get("alarm_id") || "");
    if (problems) json(res, { problems }); else err(res, "No such alarm", 404);
    return true;
  }
  if (pathname === "/ow/alarms/notice/dismiss" && req.method === "POST") {
    if (who.role !== "admin" && !canArm(who)) { err(res, "This device is not on the arm/disarm allow-list", 403); return true; }
    try {
      S.alarmTriggers.dismiss(String((await readBody(req))?.alarm_id || ""));
      S.buildAlarmTriggeredState();
      json(res, { ok: true, ...alarmLiveState() });
    } catch (e) { err(res, e.message, 500); }
    return true;
  }
  // Disarm one zone for a while (#83). Same rules as disarming the zone from a dashboard:
  // the allow-list for a panel, and a PIN where an alarm covering the zone asks for one.
  if (pathname === "/ow/zones/timer" && req.method === "POST") {
    if (who.role !== "admin" && !canArm(who)) { err(res, "This device is not on the arm/disarm allow-list", 403); return true; }
    if (!S.zoneTimers) { err(res, "Not connected to Home Assistant", 503); return true; }
    try {
      const { zone_id, action, minutes, pin } = await readBody(req) || {};
      const zone = S.loadZones().find(z => z.id === String(zone_id || ""));
      if (!zone) { err(res, "No such zone", 404); return true; }
      const entity = `switch.overwatch_zone_${S.nameSlug(zone.name) || zone.id}`;
      let person = null;
      if (action === "add" || action === "stay") person = await S.pinForDisarm(who, [entity], pin);
      if (action === "add") S.zoneTimers.add(zone.id, minutes, person || who.device?.name || who.user || "dashboard");
      else if (action === "stop") S.zoneTimers.stop(zone.id);
      else if (action === "stay") S.zoneTimers.stay(zone.id);
      else { err(res, "action must be add, stop or stay", 400); return true; }
      S.noteDashboardUse(who, person);
      json(res, { ok: true, ...alarmLiveState() });
    } catch (e) { json(res, { error: e.message, pin: e.pin }, e.status || 500); }
    return true;
  }

  if (pathname === "/ow/alarms/timer" && req.method === "POST") {
    // Same rule as arming through /ow/call-service: a panel must be on the allow-list.
    if (who.role !== "admin" && !canArm(who)) { err(res, "This device is not on the arm/disarm allow-list", 403); return true; }
    if (!S.alarmTimers) { err(res, "Not connected to Home Assistant", 503); return true; }
    try {
      const { alarm_id, action, minutes, pin, level } = await readBody(req) || {};
      const id = String(alarm_id || "");
      const { person, first } = await pinForTimer(who, id, action, pin);
      if (action === "add") S.alarmTimers.add(id, minutes, person || who.device?.name || "dashboard", level);
      else if (action === "stop") S.alarmTimers.stop(id);
      else if (action === "stay") S.alarmTimers.stay(id);
      else { err(res, "action must be add, stop or stay", 400); return true; }
      if (action === "stay") S.alarmAuto?.onHand(zoneSwitchesOf(loadAlarms().find(a => a.id === id)));
      S.noteDashboardUse(who, person);
      if (person) {
        const alarm = loadAlarms().find(a => a.id === id);
        S.notePinUse(who, person, S.alarmSwitchEntityIds(alarm).slice(0, 1), action === "stay" ? " until armed again" : first ? ` for ${minutes} min` : ` for ${minutes} min more`);
      }
      json(res, { ok: true, ...alarmLiveState() });
    } catch (e) { json(res, { error: e.message, pin: e.pin }, e.status || 500); }
    return true;
  }

  // One of the levels of an alarm (D-106). Same rules as arming and disarming it, or its zones, from a dashboard.
  if (pathname === "/ow/alarms/level" && req.method === "POST") {
    if (who.role !== "admin" && !canArm(who)) { err(res, "This device is not on the arm/disarm allow-list", 403); return true; }
    if (!S.alarmRules) { err(res, "Not connected to Home Assistant", 503); return true; }
    try {
      const { alarm_id, level, pin } = await readBody(req) || {};
      const alarm = loadAlarms().find(a => a.id === String(alarm_id || ""));
      if (!alarm) { err(res, "No such alarm", 404); return true; }
      if (!LEVELS.includes(level)) { err(res, `level must be ${LEVELS.join(", ")}`, 400); return true; }
      const entity = S.alarmSwitchEntityIds(alarm)[0];
      const zones = zoneSwitchesOf(alarm);
      const disarms = level === "zones_off" ? [entity, ...zones] : level === "zones_on" && S.serverHaStates[entity]?.state !== "off" ? [entity] : [];
      const person = disarms.length ? await S.pinForDisarm(who, disarms, pin) : null;
      if (!S.alarmRules.setLevel(entity, level, true)) { err(res, "Home Assistant has not reported all zones of this alarm yet", 503); return true; }
      S.noteDashboardUse(who, person);
      if (person) S.notePinUse(who, person, [entity], level === "zones_on" ? " and left its zones on" : "");
      json(res, { ok: true, person, ...alarmLiveState() });
    } catch (e) { json(res, { error: e.message, pin: e.pin }, e.status || 500); }
    return true;
  }

  // Guests are here (D-111): alarms with automatic rules may then do less. Like disarming, it may need a PIN and only an allowed device may do it.
  if (pathname === "/ow/guests" && req.method === "POST") {
    if (who.role !== "admin" && !canArm(who)) { err(res, "This device is not on the arm/disarm allow-list", 403); return true; }
    if (!S.setGuests) { err(res, "Not connected to Home Assistant", 503); return true; }
    try {
      const { on, until, pin } = await readBody(req) || {};
      const lowers = on === true ? loadAlarms().filter(a => modeOf(a.auto) === "on" && a.auto.guests !== "arm").map(a => S.alarmSwitchEntityIds(a)[0]) : [];
      const person = lowers.length ? await S.pinForDisarm(who, lowers, pin) : null;
      await S.setGuests(on === true, until, person || who.device?.name || who.user || "dashboard");
      S.noteDashboardUse(who, person);
      json(res, { ok: true, person, ...alarmLiveState() });
    } catch (e) { json(res, { error: e.message, pin: e.pin }, e.status || 500); }
    return true;
  }
  // What the automatic rules did, or would have done, administrators only. The latest first.
  if (pathname === "/ow/alarm-auto" && req.method === "GET") {
    const names = new Map(loadAlarms().map(a => [a.id, a.name || a.id]));
    json(res, { log: (S.alarmAuto?.log() || []).filter(e => names.has(e.alarm_id)).map(e => ({ ...e, name: names.get(e.alarm_id) })).reverse(), alarms: (S.alarmAuto?.status() || []).map(a => ({ ...a, name: names.get(a.alarm_id) })) });
    return true;
  }

  // The gates and doors that say who was let in, and the people they named, for the alarm editor, administrators only (D-145).
  if (pathname === "/ow/gate-access" && req.method === "GET") { json(res, S.gateAccess ? S.gateAccess() : { gates: [], people: [] }); return true; }

  // Who can be notified, for the notification settings, administrators only.
  if (pathname === "/ow/notify-targets" && req.method === "GET") {
    try { json(res, await S.notifyTargets()); }
    catch (e) { err(res, e.message, 502); }
    return true;
  }
  // "Send test" beside notification settings (D-053), administrators only.
  if (pathname === "/ow/notify-test" && req.method === "POST") {
    try { json(res, await S.testNotification(await readBody(req) || {})); }
    catch (e) { err(res, e.message, e.status || 502); }
    return true;
  }

  /* ── People and their PINs (D-048), administrators only ── */
  if (pathname === "/ow/alarm-pins" && req.method === "GET") { json(res, S.alarmPins.list()); return true; }
  if ((pathname === "/ow/alarm-pins" || pathname === "/ow/alarm-pins/remove") && req.method === "POST") {
    try {
      const body = await readBody(req) || {};
      if (pathname.endsWith("/remove")) S.alarmPins.removePerson(String(body.id || ""));
      else await S.alarmPins.savePerson(body);
      json(res, { ok: true, ...S.alarmPins.list() });
    } catch (e) { err(res, e.message, e.status || 500); }
    return true;
  }

  /* ── Incident reports (D-054), administrators only ── */
  if (pathname === "/ow/alarm-reports" && req.method === "GET") {
    try { json(res, { ...S.incidentSettings(), targets: await S.messageTargets() }); }
    catch (e) { err(res, e.message, 500); }
    return true;
  }
  if (pathname === "/ow/alarm-reports" && req.method === "POST") {
    try { S.saveIncidentSettings(await readBody(req)); json(res, S.incidentSettings()); }
    catch (e) { err(res, e.message, 400); }
    return true;
  }
  if (pathname === "/ow/alarm-reports/test" && req.method === "POST") {
    try { json(res, await S.sendTestReport(await readBody(req))); }
    catch (e) { err(res, e.message, 502); }
    return true;
  }

  // "Send a test report" for detections that are not an alarm (D-076), administrators only.
  if (pathname === "/ow/detection-reports/test" && req.method === "POST") {
    try { json(res, await S.testDetectionReport(await readBody(req) || {})); }
    catch (e) { err(res, e.message, e.status || 502); }
    return true;
  }

  if (pathname === "/ow/alarms/effective" && req.method === "GET") {
    try { json(res, buildAlarmEffectiveState()); }
    catch (e) { err(res, e.message, 500); }
    return true;
  }

if (pathname === "/ow/alarms/triggered" && req.method === "GET") {
try { json(res, buildAlarmTriggeredState()); }
catch (e) { err(res, e.message, 500); }
return true;
}

if (pathname === "/ow/automation-errors/ack" && req.method === "POST") { try { json(res, { ok:true, cleared: automationProblems.clear(await readBody(req) || {}) }); } catch (e) { err(res, e.message); } return true; }
if (pathname === "/ow/set-automation-enabled" && req.method === "POST") { try { const body = await readBody(req); const owId = String(body?.ow_id || body?.id || ""); const owName = String(body?.ow_name || body?.name || ""); if (!owId) { err(res, "ow_id required", 400); return true; } json(res, await setManagedAutomationEnabled(owId, owName, body?.enabled !== false)); } catch (e) { err(res, e.message, 500); } return true; }

if (pathname === "/ow/alarms/responses/sync" && req.method === "POST") {
  try { json(res, await syncAlarmResponseAutomations(loadAlarms())); }
  catch (e) { err(res, e.message, 500); }
  return true;
}

  return false;
}

module.exports = { init, handle };
