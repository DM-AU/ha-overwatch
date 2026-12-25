"use strict";
/* HA Overwatch server routes: device changes report (issue #39). The logic is in
 * server-modules/core/device-changes.js; these routes read it through the shared object S.
 *   GET  /ow/device-changes?since=<seq>   changes after seq (any paired dashboard, for its event log)
 *   GET  /ow/device-changes/settings      HA notification and daily email settings (admin)
 *   POST /ow/device-changes/settings      save them (admin)
 *   POST /ow/device-changes/test-email    send a test email now (admin)
 *   POST /ow/device-changes/check         compare against HA now (admin)
 *   GET  /ow/device-inbox                 devices waiting to be added or ghosted, moved, or in no zone (admin)
 *   POST /ow/device-inbox                 what to do with them, see changeDeviceInbox (admin)
 *   GET  /ow/camera-merges                cameras merged into one (any paired dashboard)
 *   POST /ow/camera-merges                merge, change or separate them, see changeCameraMerges (admin)
 * POSTs are admin-only through the access policy in automation-monitor.js. */
const S = require("../core/shared");

function init() {}

async function handle(req, res, pathname, requestSearch, who) {
  if (pathname === "/ow/device-inbox" && req.method === "GET") { S.json(res, S.deviceInbox()); return true; }
  if (pathname === "/ow/device-inbox" && req.method === "POST") {
    try { S.json(res, await S.changeDeviceInbox(await S.readBody(req))); }
    catch (e) { S.err(res, e.message, 400); }
    return true;
  }
  if (pathname === "/ow/camera-merges" && req.method === "GET") {
    S.json(res, { merges: S.cameraMerges.all.map(({ before, touched, lowBefore, ...m }) => m) });
    return true;
  }
  if (pathname === "/ow/camera-merges" && req.method === "POST") {
    try { const { merges, ...answer } = S.changeCameraMerges(await S.readBody(req)); S.json(res, { ok: true, ...answer }); }
    catch (e) { S.err(res, e.message, 400); }
    return true;
  }
  if (!pathname.startsWith("/ow/device-changes")) return false;

  if (pathname === "/ow/device-changes" && req.method === "GET") {
    const since = Number(new URLSearchParams(requestSearch || "").get("since"));
    const st = S.loadDeviceChanges();
    const changes = Number.isFinite(since) && since > 0
      ? st.changes.filter(c => c.seq > since)
      : st.changes.slice(-100);
    S.json(res, { seq: st.seq, last_email_date: st.last_email_date, changes });
    return true;
  }

  if (pathname === "/ow/device-changes/settings" && req.method === "GET") {
    S.json(res, S.loadDeviceChangeSettings());
    return true;
  }

  if (pathname === "/ow/device-changes/settings" && req.method === "POST") {
    try { S.json(res, S.saveDeviceChangeSettings(await S.readBody(req))); }
    catch (e) { S.err(res, e.message, 400); }
    return true;
  }

  if (pathname === "/ow/device-changes/test-email" && req.method === "POST") {
    try { S.json(res, await S.sendDeviceChangesEmail({ test: true })); }
    catch (e) { S.err(res, e.message, 502); }
    return true;
  }

  if (pathname === "/ow/device-changes/check" && req.method === "POST") {
    await S.deviceChangesOnRegistry();
    S.json(res, { ok: true, seq: S.deviceChangesSeq });
    return true;
  }

  return false;
}

module.exports = { init, handle };
