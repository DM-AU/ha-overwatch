"use strict";
/* HA Overwatch server routes: floors and integration reload.
 * Split from the request handler in server.js. init(ctx) runs once, on the first request, with the
 * server's shared helpers and state; handle() returns true when it answered the request. */
let ctx;
let err, http, json, loadFloors, readBody, saveFloors;

function init(c) {
  ctx = c;
  ({ err, http, json, loadFloors, readBody, saveFloors } = c);
}

async function handle(req, res, pathname, requestSearch, who) {

  
/* ── /ow/floors — floor list r/w ───────────────────────────── */
  if (pathname === "/ow/floors" && req.method === "GET") {
    json(res, loadFloors());
    return true;
  }

  if (pathname === "/ow/save-floor" && req.method === "POST") {
    try {
      const body   = await readBody(req);
      const floors = loadFloors();
      const idx    = floors.findIndex(f => f.id === body.id);
      if (idx >= 0) {
        floors[idx] = { ...floors[idx], ...body };
      } else {
        // New floor — generate id from name
        const id = "floor_" + (body.name || "floor").toLowerCase().replace(/[^a-z0-9]+/g, "_") + "_" + Date.now();
        floors.push({ id, name: body.name || "New Floor", floorplan: body.floorplan || "" });
      }
      saveFloors(floors);
      json(res, { ok: true, floors });
    } catch (e) { err(res, e.message); }
    return true;
  }

  if (pathname === "/ow/delete-floor" && req.method === "POST") {
    try {
      const body   = await readBody(req);
      const floors = loadFloors().filter(f => f.id !== body.id);
      saveFloors(floors);
      json(res, { ok: true, floors });
    } catch (e) { err(res, e.message); }
    return true;
  }

  if (pathname === "/ow/reorder-floors" && req.method === "POST") {
    try {
      const body = await readBody(req); // expects { ids: ["floor_a", "floor_b", ...] }
      const floors = loadFloors();
      const ordered = (body.ids || []).map(id => floors.find(f => f.id === id)).filter(Boolean);
      // Append any floors not in the ids list at the end
      floors.forEach(f => { if (!ordered.find(o => o.id === f.id)) ordered.push(f); });
      saveFloors(ordered);
      json(res, { ok: true, floors: ordered });
    } catch (e) { err(res, e.message); }
    return true;
  }

  /* ── /ow/reload — trigger HA to reload ha_overwatch config entries ── */
  if (pathname === "/ow/reload" && req.method === "POST") {
    if (!process.env.SUPERVISOR_TOKEN) { json(res, { ok: false, reason: "not in addon mode" }); return true; }
    // Step 1: GET /api/config/config_entries to find the ha_overwatch entry_id
    const listReq = http.request({
      hostname: "supervisor", port: 80,
      path: "/core/api/config/config_entries",
      method: "GET",
      headers: { "Authorization": `Bearer ${process.env.SUPERVISOR_TOKEN}` },
    }, listRes => {
      let body = "";
      listRes.on("data", c => body += c);
      listRes.on("end", () => {
        try {
          const entries = JSON.parse(body);
          const entry = entries.find(e => e.domain === "ha_overwatch");
          if (!entry) {
            console.warn("[HA-Overwatch] /ow/reload: ha_overwatch config entry not found");
            json(res, { ok: false, reason: "entry not found" });
            return;
          }
          // Step 2: POST /api/config/config_entries/{entry_id}/reload
          const reloadReq = http.request({
            hostname: "supervisor", port: 80,
            path: `/core/api/config/config_entries/${entry.entry_id}/reload`,
            method: "POST",
            headers: { "Authorization": `Bearer ${process.env.SUPERVISOR_TOKEN}` },
          }, reloadRes => {
            reloadRes.resume();
            console.log(`[HA-Overwatch] /ow/reload → entry ${entry.entry_id} → HA responded ${reloadRes.statusCode}`);
            json(res, { ok: reloadRes.statusCode < 300 });
          });
          reloadReq.on("error", e => { console.error("[HA-Overwatch] /ow/reload error:", e.message); json(res, { ok: false, reason: e.message }); });
          reloadReq.end();
        } catch (e) {
          console.error("[HA-Overwatch] /ow/reload parse error:", e.message);
          json(res, { ok: false, reason: e.message });
        }
      });
    });
    listReq.on("error", e => json(res, { ok: false, reason: e.message }));
    listReq.end();
    return true;
  }

  return false;
}

module.exports = { init, handle };
