"use strict";
/* HA Overwatch server routes: pairing and paired devices (/ow/auth/*).
 * Split from the request handler in server.js. init(ctx) runs once, on the first request, with the
 * server's shared helpers and state; handle() returns true when it answered the request. */
let ctx;
let IS_ADDON, auth, canArm, err, json, readBody;

function init(c) {
  ctx = c;
  ({ IS_ADDON, auth, canArm, err, json, readBody } = c);
}

async function handle(req, res, pathname, requestSearch, who) {

  /* ── /ow/auth/* — pairing and paired devices ─────────────── */
  if (pathname === "/ow/auth/status" && req.method === "GET") {
    json(res, { role: who.role, paired: who.role !== "none", device: who.device || null, ip: who.ip, can_arm: who.role === "none" ? false : canArm(who), is_addon: IS_ADDON });
    return true;
  }
  if (pathname === "/ow/auth/pair" && req.method === "POST") {
    const body = await readBody(req);
    const r = auth.pair(body?.code, body?.name, who.ip);
    if (!r.ok) { err(res, r.error, r.status); return true; }
    console.log(`[HA-Overwatch] Paired device "${r.device.name}" (${who.ip})`);
    res.writeHead(200, { "Content-Type": "application/json", "Set-Cookie": auth.deviceCookie(r.token), "Cache-Control": "no-store" });
    res.end(JSON.stringify({ ok: true, device: r.device }));
    return true;
  }
  if (pathname === "/ow/auth/unpair" && req.method === "POST") {
    if (who.device) auth.revokeDevice(who.device.id);
    res.writeHead(200, { "Content-Type": "application/json", "Set-Cookie": auth.clearCookie() });
    res.end(JSON.stringify({ ok: true }));
    return true;
  }
  if (pathname === "/ow/auth/devices" && req.method === "GET") { json(res, auth.listDevices()); return true; }
  if (pathname === "/ow/auth/pairing-code" && req.method === "POST") { json(res, { ok: true, ...auth.createPairingCode() }); return true; }
  if (pathname === "/ow/auth/pairing-code/cancel" && req.method === "POST") { auth.cancelPairingCode(); json(res, { ok: true }); return true; }
  if (pathname === "/ow/auth/revoke" && req.method === "POST") {
    const body = await readBody(req);
    json(res, { ok: auth.revokeDevice(String(body?.id || "")) });
    return true;
  }
  if (pathname === "/ow/auth/rename" && req.method === "POST") {
    const body = await readBody(req);
    json(res, { ok: auth.renameDevice(String(body?.id || ""), body?.name) });
    return true;
  }

  return false;
}

module.exports = { init, handle };
