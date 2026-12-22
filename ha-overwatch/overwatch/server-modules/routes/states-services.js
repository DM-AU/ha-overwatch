"use strict";
/* HA Overwatch server routes: triggered zones, HA states, call-service.
 * Split from the request handler in server.js. init(ctx) runs once, on the first request, with the
 * server's shared helpers and state; handle() returns true when it answered the request. */
let ctx;
const S = require("../core/shared");
let PORT, URL, buildTriggeredDetailSnapshot, buildTriggeredSnapshot, checkPanelServiceCall, err, http, json, refreshServerHaStatesFromSupervisor, serverHaStates, serverHaStatesNeedRefresh;

function init(c) {
  ctx = c;
  ({ PORT, URL, buildTriggeredDetailSnapshot, buildTriggeredSnapshot, checkPanelServiceCall, err, http, json, refreshServerHaStatesFromSupervisor, serverHaStates, serverHaStatesNeedRefresh } = c);
}

async function handle(req, res, pathname, requestSearch, who) {

  /* ── /ow/triggered — coordinator polls for zone triggered states ── */
  if (pathname === "/ow/triggered" && req.method === "GET") {
    try { json(res, buildTriggeredSnapshot()); }
    catch (e) { err(res, e.message, 500); }
    return true;
  }

  /* ── /ow/triggered-detail — debug why a zone is considered triggered ── */
  if (pathname === "/ow/triggered-detail" && req.method === "GET") {
    try { json(res, buildTriggeredDetailSnapshot()); }
    catch (e) { err(res, e.message, 500); }
    return true;
  }

  /* ── /ow/states — direct mode frontend polls for full HA entity states ── */
  if (pathname === "/ow/states" && req.method === "GET") {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const force = url.searchParams.get("force") === "1" || url.searchParams.get("refresh") === "1";
    if (process.env.SUPERVISOR_TOKEN && serverHaStatesNeedRefresh(force)) {
      await refreshServerHaStatesFromSupervisor(force ? "forced /ow/states" : "stale /ow/states", { force });
    }
    // ?since=N: only what changed (see S.haStatesSince). Without it, the full
    // map as before, for other callers.
    if (url.searchParams.has("since")) { json(res, S.haStatesSince(parseInt(url.searchParams.get("since"), 10))); return true; }
    json(res, serverHaStates);
    return true;
  }

  /* ── /ow/call-service — direct mode frontend calls HA services via backend ── */
  if (pathname === "/ow/call-service" && req.method === "POST") {
    if (!process.env.SUPERVISOR_TOKEN) { res.writeHead(503); res.end("Not in addon mode"); return true; }
    let body = "";
    req.on("data", c => body += c);
    req.on("end", async () => {
      try {
        const { domain, service, entity_id, pin, pressed } = JSON.parse(body), asked = Date.now();
        const ids = (Array.isArray(entity_id) ? entity_id : [entity_id]).filter(Boolean).map(String);
        if (who.role !== "admin") {
          const denied = checkPanelServiceCall(who, String(domain || ""), String(service || ""), ids);
          if (denied) {
            console.warn(`[HA-Overwatch] call-service refused for ${who.ip}: ${domain}.${service} ${ids.join(",")} (${denied.error})`);
            err(res, denied.error, denied.status);
            return;
          }
        }
        // Turning an alarm or zone off, also with toggle, may need a PIN (D-048).
        let person = null;
        if (domain === "switch" && service !== "turn_on") {
          try { person = await S.pinForDisarm(who, ids, pin); }
          catch (e) { json(res, { error: e.message, pin: e.pin }, e.status || 500); return; }
        }
        const payload = JSON.stringify({ entity_id });
        const haReq = http.request({
          hostname: "supervisor", port: 80,
          path: `/core/api/services/${domain}/${service}`,
          method: "POST",
          headers: {
            "Authorization": `Bearer ${process.env.SUPERVISOR_TOKEN}`,
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
          },
        }, haRes => {
          haRes.resume();
          // pressed: someone used a button. A dashboard also repeats a zone's switch by itself.
          if (pressed && domain === "switch" && ids.some(id => /^switch\.overwatch_(zone|alarm)_/.test(id))) S.noteDashboardUse(who, person, asked);
          if (person && haRes.statusCode < 300) S.notePinUse(who, person, ids);
          json(res, { person }, haRes.statusCode);
        });
        haReq.on("error", () => { res.writeHead(502); res.end(); });
        haReq.write(payload);
        haReq.end();
      } catch { res.writeHead(400); res.end("Bad request"); }
    });
    return true;
  }

  return false;
}

module.exports = { init, handle };
