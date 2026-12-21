"use strict";
/* HA Overwatch server routes: zone save and delete; light, siren and camera pin lists; camera low-res map; arm allow-list (read).
 * Split from the request handler in server.js. init(ctx) runs once, on the first request, with the
 * server's shared helpers and state; handle() returns true when it answered the request. */
let ctx;
let DATA_DIR, bumpDataVersion, deletePin, err, fs, json, loadPins, path, readBody, safeDataPath, savePin;

function init(c) {
  ctx = c;
  ({ DATA_DIR, bumpDataVersion, deletePin, err, fs, json, loadPins, path, readBody, safeDataPath, savePin } = c);
}

async function handle(req, res, pathname, requestSearch, who) {

  /* ── /api/save-zone ──────────────────────────────────────── */
  if (pathname === "/ow/save-zone" && req.method === "POST") {
    try {
      const body     = await readBody(req);
      const fname    = path.basename(body.filename);
      const filePath = safeDataPath(path.join("config", "zones", fname));
      if (who.role === "panel") {
        // A panel may only show or hide an existing zone: apply just its "hidden" flag.
        if (!/\.yaml$/.test(fname) || !fs.existsSync(filePath)) { err(res, "Not allowed for this device", 403); return true; }
        const hidden = /^hidden:\s*true\s*$/m.test(String(body.content || ""));
        let text = fs.readFileSync(filePath, "utf8");
        if (/^hidden:.*$/m.test(text)) text = text.replace(/^hidden:.*$/m, `hidden: ${hidden}`);
        else text = text.replace(/\n?$/, `\nhidden: ${hidden}\n`);
        fs.writeFileSync(filePath, text, "utf8");
        bumpDataVersion();
        json(res, { ok: true });
        return true;
      }
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, body.content, "utf8");

      // Keep index.json up to date
      const idxPath = safeDataPath(path.join("config", "zones", "index.json"));
      let index = [];
      try { index = JSON.parse(fs.readFileSync(idxPath, "utf8")); } catch {}
      if (!index.includes(fname)) {
        index.push(fname);
        fs.writeFileSync(idxPath, JSON.stringify(index, null, 2), "utf8");
      }
      bumpDataVersion();
      json(res, { ok: true });
    } catch (e) { err(res, e.message); }
    return true;
  }

  /* ── /api/delete-zone ────────────────────────────────────── */
  if (pathname === "/ow/delete-zone" && req.method === "POST") {
    try {
      const body  = await readBody(req);
      const fname = path.basename(body.filename);
      try { fs.unlinkSync(safeDataPath(path.join("config", "zones", fname))); } catch {}

      const idxPath = safeDataPath(path.join("config", "zones", "index.json"));
      let index = [];
      try { index = JSON.parse(fs.readFileSync(idxPath, "utf8")); } catch {}
      index = index.filter(f => f !== fname);
      fs.writeFileSync(idxPath, JSON.stringify(index, null, 2), "utf8");
      bumpDataVersion();
      json(res, { ok: true });
    } catch (e) { err(res, e.message); }
    return true;
  }

  /* ── /ow/lights & /ow/sirens — map pin CRUD ─────────────── */
  if (pathname === "/ow/lights"  && req.method === "GET") { json(res, loadPins("lights"));  return true; }
  if (pathname === "/ow/sirens"  && req.method === "GET") { json(res, loadPins("sirens"));  return true; }
  if (pathname === "/ow/save-light"   && req.method === "POST") {
    try { const b = await readBody(req); savePin("lights", b); json(res, { ok: true }); }
    catch (e) { err(res, e.message); } return true;
  }
  if (pathname === "/ow/save-siren"   && req.method === "POST") {
    try { const b = await readBody(req); savePin("sirens", b); json(res, { ok: true }); }
    catch (e) { err(res, e.message); } return true;
  }
  if (pathname === "/ow/delete-light" && req.method === "POST") {
    try { const b = await readBody(req); deletePin("lights", b.id); json(res, { ok: true }); }
    catch (e) { err(res, e.message); } return true;
  }
  if (pathname === "/ow/delete-siren" && req.method === "POST") {
    try { const b = await readBody(req); deletePin("sirens", b.id); json(res, { ok: true }); }
    catch (e) { err(res, e.message); } return true;
  }

  /* ── /ow/camera-pins ─────────────────────────────────────── */
  if (pathname === "/ow/camera-pins" && req.method === "GET") { json(res, loadPins("camera_pins")); return true; }
  if (pathname === "/ow/cam-low-res-map" && req.method === "GET") {
    const f = path.join(DATA_DIR, "config", "cam_low_res.json");
    try { json(res, JSON.parse(fs.readFileSync(f, "utf8"))); }
    catch { json(res, {}); }
    return true;
  }

  /* ── /ow/arm-allowed-ips ─────────────────────────────────── */
  if (pathname === "/ow/arm-allowed-ips" && req.method === "GET") {
    const f = path.join(DATA_DIR, "config", "arm_allowed_ips.json");
    try { json(res, JSON.parse(fs.readFileSync(f, "utf8"))); }
    catch { json(res, { ips: [] }); }
    return true;
  }

  return false;
}

module.exports = { init, handle };
