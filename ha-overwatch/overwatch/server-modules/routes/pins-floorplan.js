"use strict";
/* HA Overwatch server routes: pinned cameras, arm allow-list (save), camera and door pins, floor plan upload.
 * Split from the request handler in server.js. init(ctx) runs once, on the first request, with the
 * server's shared helpers and state; handle() returns true when it answered the request. */
let ctx;
let DATA_DIR, bumpDataVersion, deletePin, err, fs, json, loadPins, path, readBody, safeDataPath, savePin;

function init(c) {
  ctx = c;
  ({ DATA_DIR, bumpDataVersion, deletePin, err, fs, json, loadPins, path, readBody, safeDataPath, savePin } = c);
}

async function handle(req, res, pathname, requestSearch, who) {



  /* ── /ow/cam-pinned ──────────────────────────────────────── */
  if (pathname === "/ow/cam-pinned" && req.method === "GET") {
    const f = path.join(DATA_DIR, "config", "cam_pinned.json");
    try { json(res, JSON.parse(fs.readFileSync(f, "utf8"))); }
    catch { json(res, []); }
    return true;
  }
  if (pathname === "/ow/arm-allowed-ips" && req.method === "POST") {
    try {
      const b = await readBody(req);
      const f = path.join(DATA_DIR, "config", "arm_allowed_ips.json");
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(b, null, 2), "utf8");
      bumpDataVersion();
      json(res, { ok: true });
    } catch(e) { err(res, e.message); }
    return true;
  }
  if (pathname === "/ow/save-camera-pin" && req.method === "POST") {
    try { const b = await readBody(req); savePin("camera_pins", b); json(res, { ok: true }); }
    catch (e) { err(res, e.message); } return true;
  }
  if (pathname === "/ow/delete-camera-pin" && req.method === "POST") {
    try { const b = await readBody(req); deletePin("camera_pins", b.id); json(res, { ok: true }); }
    catch (e) { err(res, e.message); } return true;
  }

  /* ── /ow/door-pins ───────────────────────────────────────── */
  if (pathname === "/ow/door-pins" && req.method === "GET") { json(res, loadPins("door_pins")); return true; }
  if (pathname === "/ow/save-door-pin" && req.method === "POST") {
    try { const b = await readBody(req); savePin("door_pins", b); json(res, { ok: true }); }
    catch (e) { err(res, e.message); } return true;
  }
  if (pathname === "/ow/delete-door-pin" && req.method === "POST") {
    try { const b = await readBody(req); deletePin("door_pins", b.id); json(res, { ok: true }); }
    catch (e) { err(res, e.message); } return true;
  }

  /* ── /api/upload-floorplan ───────────────────────────────── */
  if (pathname === "/ow/upload-floorplan" && req.method === "POST") {
    const imgDir = safeDataPath("img");
    fs.mkdirSync(imgDir, { recursive: true });

    const boundary = (req.headers["content-type"] || "").split("boundary=")[1];
    if (!boundary) { err(res, "No boundary"); return true; }

    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks);
        const sep = Buffer.from("\r\n--" + boundary);
        let start = raw.indexOf("--" + boundary) + boundary.length + 4;
        while (start < raw.length) {
          const end = raw.indexOf(sep, start);
          if (end < 0) break;
          const part      = raw.slice(start, end);
          const headerEnd = part.indexOf("\r\n\r\n");
          if (headerEnd >= 0) {
            const header    = part.slice(0, headerEnd).toString();
            const fileData  = part.slice(headerEnd + 4);
            const nameMatch = header.match(/filename="([^"]+)"/);
            if (nameMatch) {
              const fname   = path.basename(nameMatch[1]);
              const outPath = path.join(imgDir, fname);
              fs.writeFileSync(outPath, fileData);
              json(res, { ok: true, path: "img/" + fname });
              return;
            }
          }
          start = end + sep.length + 2;
        }
        err(res, "No file found in upload");
      } catch (e) { err(res, e.message); }
    });
    return true;
  }

  return false;
}

module.exports = { init, handle };
