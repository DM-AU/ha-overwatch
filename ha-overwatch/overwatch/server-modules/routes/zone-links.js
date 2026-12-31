"use strict";
/* HA Overwatch server routes: which zones are next to each other, for reports of an event over several zones (D-094),
 * and the Alarm Summary (D-105).
 * Administrators only: the GET is in ADMIN_ONLY_GET in core/automation-monitor.js, POSTs are admin-only by default. The logic is in
 * core/joined-events.js.
 *   GET  /ow/zone-links    { pairs, touching, stairs, gap_s, skip_one, ask_stairs, people }
 *   POST /ow/zone-links    any of { zones: [id, id], linked }, { gap_s }, { skip_one }, { ask_stairs }, { target, own_part }. Answers like the GET
 *   GET  /ow/alarm-summary   the settings of the Alarm Summary (D-105), the email addresses to choose from, and each alarm's choices
 *   POST /ow/alarm-summary   any of { enabled, targets, at, span, night_from, alarms, zones, empty, public_links, check: { kinds, out, on, night, from, to } }. Answers like the GET
 *   POST /ow/alarm-summary/test   sends one about the time until now */
const S = require("../core/shared");

function init() {}

async function handle(req, res, pathname) {
  if (pathname.startsWith("/ow/alarm-summary")) return summary(req, res, `${req.method} ${pathname}`);
  if (pathname !== "/ow/zone-links" || !["GET", "POST"].includes(req.method)) return false;
  try { S.json(res, req.method === "GET" ? S.zoneLinkSettings() : S.saveZoneLinks(await S.readBody(req) || {})); }
  catch (e) { S.err(res, e.message, e.status || 400); }
  return true;
}

async function summary(req, res, route) {
  try {
    if (route === "POST /ow/alarm-summary/test") S.json(res, await S.testAlarmSummary());
    else if (route === "POST /ow/alarm-summary") { S.saveSummarySettings(await S.readBody(req) || {}); S.json(res, await S.summarySettings()); }
    else if (route === "GET /ow/alarm-summary") S.json(res, await S.summarySettings());
    else return false;
  } catch (e) { S.err(res, e.message, e.status || 502); }
  return true;
}

module.exports = { init, handle };
