"use strict";
/*
 * HA Overwatch: live camera video through Home Assistant (HLS).
 *
 * Why HLS through HA, and not MJPEG: the earlier live mode used HA's MJPEG
 * proxy. For cameras without a native MJPEG feed (UniFi Protect, Reolink and
 * most RTSP cameras) HA builds that MJPEG stream by fetching a new snapshot
 * for every frame, per viewer. With several tablets that hammered the camera
 * system's snapshot API into rate limits (HTTP 429) and frozen streams, and
 * each open MJPEG connection also used up one of the browser's six
 * connections to the add-on. See D-032 in docs/DECISIONS.md.
 *
 * HLS comes from HA's `stream` integration: HA opens ONE RTSP connection per
 * camera and cuts it into short video segments that any number of viewers
 * share. No snapshot polling, and each segment is an ordinary short request.
 *
 * Routes (both GET, both need a paired panel or admin, like every /ow/ route):
 *   /ow/camera-stream/<camera entity>  ask HA to start (or reuse) the stream;
 *                                      returns { ok, url } with a relative URL
 *   /ow/hls/<token>/<file>             proxy for HA's /api/hls/<token>/<file>
 *   /ow/vendor/hls.light.min.js        the hls.js player, for browsers
 *                                      without built-in HLS
 *
 * The HLS proxy only forwards tokens this module was handed by HA for a
 * camera, and only plain file paths, so it cannot be used to reach any other
 * HA API. Live video needs the add-on's HA WebSocket connection (add-on mode);
 * without it the route answers 503 and the dashboard stays on snapshots.
 */

const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");

const TOKEN_RE = /^[A-Za-z0-9_-]{8,128}$/;
// Plain relative file paths such as master_playlist.m3u8 or segment/12.m4s; no
// segment may start with a dot, so ".." can never appear as a path step.
const FILE_RE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/;
const TOKEN_IDLE_MS = 10 * 60 * 1000;   // forget a token unused for 10 minutes
const UPSTREAM_TIMEOUT_MS = 30000;      // LL-HLS playlist requests block for a few seconds

function resolveHlsJs() {
  try {
    const pkg = require.resolve("hls.js/package.json");
    const file = path.join(path.dirname(pkg), "dist", "hls.light.min.js");
    return fs.existsSync(file) ? file : null;
  } catch { return null; }
}

function createCameraStreams({ haWsRequest, haHttpConfig, isCameraEntity, log = console }) {
  const tokens = new Map(); // token -> { entity, lastUsed }
  const hlsJsFile = resolveHlsJs();
  let hlsJsCache = null;

  function sendJson(res, status, body) {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  }

  function pruneTokens() {
    const now = Date.now();
    for (const [t, v] of tokens) if (now - v.lastUsed > TOKEN_IDLE_MS) tokens.delete(t);
  }

  async function startStream(res, rawEntity) {
    let entity = rawEntity;
    try { entity = decodeURIComponent(rawEntity); } catch {}
    entity = String(entity || "").trim();
    if (!isCameraEntity(entity)) { sendJson(res, 400, { ok: false, reason: "not_a_camera" }); return; }
    let result;
    try {
      result = await haWsRequest({ type: "camera/stream", entity_id: entity, format: "hls" }, 15000);
    } catch (e) {
      // Common reasons: HA not connected (standalone mode), camera has no
      // stream source, stream integration not loaded, camera offline.
      log.warn(`[LIVE] ${entity}: HA could not start a stream: ${e.message}`);
      sendJson(res, 503, { ok: false, reason: e.code || "stream_unavailable", message: e.message });
      return;
    }
    const m = /^\/api\/hls\/([^/]+)\/(.+)$/.exec(String(result?.url || ""));
    if (!m || !TOKEN_RE.test(m[1]) || !FILE_RE.test(m[2])) {
      log.warn(`[LIVE] ${entity}: unexpected stream URL from HA`);
      sendJson(res, 502, { ok: false, reason: "bad_stream_url" });
      return;
    }
    pruneTokens();
    tokens.set(m[1], { entity, lastUsed: Date.now() });
    sendJson(res, 200, { ok: true, entity, url: `ow/hls/${m[1]}/${m[2]}` });
  }

  function proxyHls(req, res, pathname, search) {
    const m = /^\/ow\/hls\/([^/]+)\/(.+)$/.exec(pathname);
    if (!m || !TOKEN_RE.test(m[1]) || !FILE_RE.test(m[2]) || m[2].includes("..")) {
      sendJson(res, 400, { ok: false, reason: "bad_path" }); return;
    }
    const entry = tokens.get(m[1]);
    if (!entry) { sendJson(res, 404, { ok: false, reason: "unknown_stream" }); return; }
    entry.lastUsed = Date.now();

    const cfg = haHttpConfig();
    let base;
    try { base = new URL(cfg.url); } catch { sendJson(res, 503, { ok: false, reason: "ha_not_configured" }); return; }
    const lib = base.protocol === "https:" ? https : http;
    const upstreamPath = `${base.pathname.replace(/\/$/, "")}/api/hls/${m[1]}/${m[2]}${search || ""}`;

    const upReq = lib.request({
      hostname: base.hostname,
      port: base.port || (base.protocol === "https:" ? 443 : 80),
      path: upstreamPath,
      method: "GET",
      headers: { "Authorization": `Bearer ${cfg.token}`, "Accept": "*/*" },
    }, upRes => {
      const status = upRes.statusCode || 502;
      // HA ends a stream after it has been idle; the player asks for a new one.
      if (status === 404) tokens.delete(m[1]);
      res.writeHead(status, {
        "Content-Type": upRes.headers["content-type"] || "application/octet-stream",
        "Cache-Control": "no-cache",
      });
      upRes.pipe(res);
    });
    upReq.setTimeout(UPSTREAM_TIMEOUT_MS, () => upReq.destroy(new Error("timeout")));
    upReq.on("error", e => {
      if (!res.headersSent) sendJson(res, 502, { ok: false, reason: "upstream_error", message: e.message });
      else res.destroy();
    });
    // Tablet navigated away or the player cancelled: stop the upstream request too.
    res.on("close", () => { if (!res.writableEnded) upReq.destroy(); });
    upReq.end();
  }

  function sendHlsJs(res) {
    if (!hlsJsFile) { sendJson(res, 404, { ok: false, reason: "hls_js_missing" }); return; }
    try {
      if (!hlsJsCache) hlsJsCache = fs.readFileSync(hlsJsFile);
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "public, max-age=604800" });
      res.end(hlsJsCache);
    } catch (e) { sendJson(res, 500, { ok: false, reason: "hls_js_read_failed" }); }
  }

  // Returns true when the request was one of ours.
  function handle(req, res, pathname, search) {
    if (req.method !== "GET" && req.method !== "HEAD") return false;
    if (pathname.startsWith("/ow/camera-stream/")) { startStream(res, pathname.slice("/ow/camera-stream/".length)); return true; }
    if (pathname.startsWith("/ow/hls/")) { proxyHls(req, res, pathname, search); return true; }
    if (pathname === "/ow/vendor/hls.light.min.js") { sendHlsJs(res); return true; }
    return false;
  }

  return { handle, status: () => ({ activeTokens: tokens.size, hlsJs: !!hlsJsFile }) };
}

module.exports = { createCameraStreams };
