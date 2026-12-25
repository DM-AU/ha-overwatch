"use strict";
/* HA Overwatch server routes: which zones are next to each other, for reports of an event over several zones (D-094).
 * Administrators only: the GET is in ADMIN_ONLY_GET in core/automation-monitor.js, POSTs are admin-only by default. The logic is in
 * core/joined-events.js.
 *   GET  /ow/zone-links    { pairs, touching, stairs, gap_s, skip_one, people }
 *   POST /ow/zone-links    any of { zones: [id, id], linked }, { gap_s }, { skip_one }, { target, own_part }. Answers like the GET */
const S = require("../core/shared");

function init() {}

async function handle(req, res, pathname) {
  if (pathname !== "/ow/zone-links" || !["GET", "POST"].includes(req.method)) return false;
  try { S.json(res, req.method === "GET" ? S.zoneLinkSettings() : S.saveZoneLinks(await S.readBody(req) || {})); }
  catch (e) { S.err(res, e.message, e.status || 400); }
  return true;
}

module.exports = { init, handle };
