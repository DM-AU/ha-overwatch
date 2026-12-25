"use strict";
/* HA Overwatch server routes: which zones are next to each other, for reports of an event over several zones (D-094).
 * Administrators only: the GET is in ADMIN_ONLY_GET in core/automation-monitor.js, POSTs are admin-only by default. The logic is in
 * core/joined-events.js.
 *   GET  /ow/zone-links    { pairs, touching, stairs, gap_s, skip_one, ask_stairs, people }
 *   POST /ow/zone-links    any of { zones: [id, id], linked }, { gap_s }, { skip_one }, { ask_stairs }, { target, own_part }. Answers like the GET
 *   GET  /ow/night-summary   the settings of the overnight summary (D-095), and the email addresses to choose from
 *   POST /ow/night-summary   any of { enabled, targets, from, until, zones, empty }. Answers like the GET
 *   POST /ow/night-summary/test   sends one about the last hour */
const S = require("../core/shared");

function init() {}

async function handle(req, res, pathname) {
  if (pathname.startsWith("/ow/night-summary")) return night(req, res, `${req.method} ${pathname}`);
  if (pathname !== "/ow/zone-links" || !["GET", "POST"].includes(req.method)) return false;
  try { S.json(res, req.method === "GET" ? S.zoneLinkSettings() : S.saveZoneLinks(await S.readBody(req) || {})); }
  catch (e) { S.err(res, e.message, e.status || 400); }
  return true;
}

async function night(req, res, route) {
  try {
    if (route === "POST /ow/night-summary/test") S.json(res, await S.testNightSummary());
    else if (route === "POST /ow/night-summary") { S.saveNightSettings(await S.readBody(req) || {}); S.json(res, await S.nightSettings()); }
    else if (route === "GET /ow/night-summary") S.json(res, await S.nightSettings());
    else return false;
  } catch (e) { S.err(res, e.message, e.status || 502); }
  return true;
}

module.exports = { init, handle };
