"use strict";
/* HA Overwatch server routes: alarms, alarm timers, effective and triggered alarm state, automation error acknowledge, automation on/off, alarm response sync.
 * Split from the request handler in server.js. init(ctx) runs once, on the first request, with the
 * server's shared helpers and state; handle() returns true when it answered the request. */
const S = require("../core/shared");
let ctx;
let buildAlarmEffectiveState, buildAlarmTriggeredState, canArm, err, json, loadAlarms, loadAutomationErrors, readBody, saveAlarms, saveAutomationErrors, setManagedAutomationEnabled, syncAlarmResponseAutomations;

function init(c) {
  ctx = c;
  ({ buildAlarmEffectiveState, buildAlarmTriggeredState, canArm, err, json, loadAlarms, loadAutomationErrors, readBody, saveAlarms, saveAutomationErrors, setManagedAutomationEnabled, syncAlarmResponseAutomations } = c);
}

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
  return { now: new Date().toISOString(), timers: S.alarmTimers?.list() || [], triggers, notices, not_watched };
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
      const alarms = Array.isArray(body) ? body : (body?.alarms || []);
      saveAlarms(alarms);
      S.alarmRules?.scheduleEvaluate();
      let response_sync = null;
      try { response_sync = await syncAlarmResponseAutomations(alarms); }
      catch (syncErr) {
        console.warn("[OW-AlarmResponse] sync after alarm save failed:", syncErr.message);
        response_sync = { ok: false, errors: [{ error: syncErr.message }] };
      }
      json(res, { ok: true, response_sync });
    } catch (e) { err(res, e.message, 500); }
    return true;
  }

  /* ── Alarm timers. `now` lets a tablet with a wrong clock show the right countdown. ── */
  if (pathname === "/ow/alarms/timers" && req.method === "GET") {
    json(res, alarmLiveState());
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
  if (pathname === "/ow/alarms/timer" && req.method === "POST") {
    // Same rule as arming through /ow/call-service: a panel must be on the allow-list.
    if (who.role !== "admin" && !canArm(who)) { err(res, "This device is not on the arm/disarm allow-list", 403); return true; }
    if (!S.alarmTimers) { err(res, "Not connected to Home Assistant", 503); return true; }
    try {
      const { alarm_id, action, minutes } = await readBody(req) || {};
      const id = String(alarm_id || "");
      if (action === "add") S.alarmTimers.add(id, minutes, who.device?.name || "dashboard");
      else if (action === "stop") S.alarmTimers.stop(id);
      else if (action === "stay") S.alarmTimers.stay(id);
      else { err(res, "action must be add, stop or stay", 400); return true; }
      json(res, { ok: true, ...alarmLiveState() });
    } catch (e) { err(res, e.message, e.status || 500); }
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

if (pathname === "/ow/automation-errors/ack" && req.method === "POST") { try { const body = await readBody(req); const now = new Date().toISOString(); const ids = new Set((body?.ids || []).map(String)); const owId = String(body?.ow_id || ""); const all = body?.all === true; const entries = loadAutomationErrors().map(e => { const match = all || ids.has(String(e.id || "")) || (owId && (e.ow_id === owId || e.ha_entity_id === owId || e.ow_name === owId)); return match ? { ...e, acknowledged:true, acknowledged_at:now } : e; }); saveAutomationErrors(entries); json(res, { ok:true, acknowledged: entries.filter(e => e.acknowledged === true).length }); } catch (e) { err(res, e.message); } return true; }
if (pathname === "/ow/set-automation-enabled" && req.method === "POST") { try { const body = await readBody(req); const owId = String(body?.ow_id || body?.id || ""); const owName = String(body?.ow_name || body?.name || ""); if (!owId) { err(res, "ow_id required", 400); return true; } json(res, await setManagedAutomationEnabled(owId, owName, body?.enabled !== false)); } catch (e) { err(res, e.message, 500); } return true; }

if (pathname === "/ow/alarms/responses/sync" && req.method === "POST") {
  try { json(res, await syncAlarmResponseAutomations(loadAlarms())); }
  catch (e) { err(res, e.message, 500); }
  return true;
}

  return false;
}

module.exports = { init, handle };
