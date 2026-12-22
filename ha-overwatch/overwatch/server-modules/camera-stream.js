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
 *   /ow/camera-stream-check/<camera>   diagnostics: starts the stream and
 *                                      fetches its playlists server-side,
 *                                      reporting each HTTP status and time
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
const zlib = require("zlib");

const TOKEN_RE = /^[A-Za-z0-9_-]{8,128}$/;
// Plain relative file paths such as master_playlist.m3u8 or segment/12.m4s; no
// segment may start with a dot, so ".." can never appear as a path step.
const FILE_RE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/;
const TOKEN_IDLE_MS = 10 * 60 * 1000;   // forget a token unused for 10 minutes
// Reuse connections to HA: without this every playlist and segment request
// opened a new connection (and a new TLS handshake when HA's address is https),
// adding a wait before the first byte of every segment.
// No cap on open connections: with several dashboards each tile holds a playlist
// and a segment request, and a cap made requests queue (0.05.36.15 had 32).
const KEEP_ALIVE = { keepAlive: true, maxFreeSockets: 16 };
const httpAgent = new http.Agent(KEEP_ALIVE);
const httpsAgent = new https.Agent(KEEP_ALIVE);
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
    log.log(`[LIVE] ${entity}: stream ready from HA`);
    sendJson(res, 200, { ok: true, entity, url: `ow/hls/${m[1]}/${m[2]}` });
  }

  // Starts a GET to HA's /api/hls/<token>/<file>. Returns the request (already
  // sent), or null when HA's address is not configured.
  function haHlsRequest(token, file, search, onResponse) {
    const cfg = haHttpConfig();
    let base;
    try { base = new URL(cfg.url); } catch { return null; }
    const lib = base.protocol === "https:" ? https : http;
    const upReq = lib.request({
      hostname: base.hostname,
      port: base.port || (base.protocol === "https:" ? 443 : 80),
      path: `${base.pathname.replace(/\/$/, "")}/api/hls/${token}/${file}${search || ""}`,
      method: "GET",
      agent: base.protocol === "https:" ? httpsAgent : httpAgent,
      headers: { "Authorization": `Bearer ${cfg.token}`, "Accept": "*/*" },
    }, onResponse);
    upReq.setTimeout(UPSTREAM_TIMEOUT_MS, () => upReq.destroy(new Error(`no answer within ${UPSTREAM_TIMEOUT_MS / 1000} s`)));
    upReq.end();
    return upReq;
  }

  // One request, buffered, for diagnostics: { status, ms, bytes, text? , error? }
  function fetchHls(token, file) {
    const t0 = Date.now();
    return new Promise(resolve => {
      const r = haHlsRequest(token, file, "", upRes => {
        const chunks = [];
        upRes.on("data", c => chunks.push(c));
        upRes.on("end", () => {
          let buf = Buffer.concat(chunks);
          const enc = String(upRes.headers["content-encoding"] || "").toLowerCase();
          try {
            if (enc === "gzip") buf = zlib.gunzipSync(buf);
            else if (enc === "deflate") buf = zlib.inflateSync(buf);
            else if (enc === "br") buf = zlib.brotliDecompressSync(buf);
          } catch { /* report the raw bytes */ }
          const isText = /mpegurl|text|json/i.test(upRes.headers["content-type"] || "");
          resolve({ file, status: upRes.statusCode, ms: Date.now() - t0, bytes: buf.length, contentEncoding: enc || undefined, contentType: upRes.headers["content-type"] || "", text: isText ? buf.toString("utf8").slice(0, 1500) : undefined });
        });
      });
      if (!r) { resolve({ file, error: "HA address not configured" }); return; }
      r.on("error", e => resolve({ file, ms: Date.now() - t0, error: e.message }));
    });
  }

  async function checkStream(res, rawEntity) {
    let entity = rawEntity;
    try { entity = decodeURIComponent(rawEntity); } catch {}
    entity = String(entity || "").trim();
    if (!isCameraEntity(entity)) { sendJson(res, 400, { ok: false, reason: "not_a_camera" }); return; }
    const report = { entity, steps: [] };
    const t0 = Date.now();
    let url;
    try {
      const result = await haWsRequest({ type: "camera/stream", entity_id: entity, format: "hls" }, 15000);
      url = String(result?.url || "");
      report.steps.push({ step: "camera/stream", ok: true, ms: Date.now() - t0, url: url.replace(/\/api\/hls\/[^/]+\//, "/api/hls/<token>/") });
    } catch (e) {
      report.steps.push({ step: "camera/stream", ok: false, ms: Date.now() - t0, error: e.message, code: e.code });
      sendJson(res, 200, report); return;
    }
    const m = /^\/api\/hls\/([^/]+)\/(.+)$/.exec(url);
    if (!m) { report.steps.push({ step: "parse", ok: false }); sendJson(res, 200, report); return; }
    tokens.set(m[1], { entity, lastUsed: Date.now() });
    const master = await fetchHls(m[1], m[2]);
    report.steps.push(master);
    if (master.status === 200) {
      report.steps.push(await fetchHls(m[1], "playlist.m3u8"));
      report.steps.push(await fetchHls(m[1], "init.mp4"));
    }
    report.ok = report.steps.every(s => s.ok !== false && !s.error && (s.status == null || s.status === 200));
    sendJson(res, 200, report);
  }

  function proxyHls(req, res, pathname, search) {
    const m = /^\/ow\/hls\/([^/]+)\/(.+)$/.exec(pathname);
    if (!m || !TOKEN_RE.test(m[1]) || !FILE_RE.test(m[2]) || m[2].includes("..")) {
      sendJson(res, 400, { ok: false, reason: "bad_path" }); return;
    }
    const entry = tokens.get(m[1]);
    if (!entry) {
      log.warn(`[LIVE] unknown stream token for ${m[2]} (add-on restarted or token expired)`);
      sendJson(res, 404, { ok: false, reason: "unknown_stream" }); return;
    }
    entry.lastUsed = Date.now();

    const t0 = Date.now();
    const upReq = haHlsRequest(m[1], m[2], search, upRes => {
      const status = upRes.statusCode || 502;
      // Not fatal on its own: HA answers 404 while a stream is still starting or
      // after it ended, and the player asks again. Logged so failures can be traced.
      if (status >= 400) log.warn(`[LIVE] ${entry.entity}: HA answered HTTP ${status} for ${m[2]}`);
      // Answer once HA's first bytes of the body arrive, so X-OW-HA-Wait (shown
      // in the stream diagnostics) is HA's real time to first byte, not just to
      // its headers.
      let started = false;
      const start = first => {
        if (started) return;
        started = true;
        const waitMs = Date.now() - t0;
        // A segment that HA takes seconds to start sending shows up on the
        // dashboards as buffering; log it (once a minute per camera).
        if (waitMs > 3000 && !/\.m3u8$/.test(m[2]) && Date.now() - (entry.slowLoggedAt || 0) > 60000) {
          entry.slowLoggedAt = Date.now();
          log.warn(`[LIVE] ${entry.entity}: HA took ${(waitMs / 1000).toFixed(1)} s to start sending ${m[2]}`);
        }
        // HA gzips its playlists whatever the request asks for, so the encoding
        // header must travel with the body or the browser reads gzip bytes as text.
        const headers = {
          "Content-Type": upRes.headers["content-type"] || "application/octet-stream",
          "Cache-Control": "no-cache",
          "X-OW-HA-Wait": String(waitMs),
        };
        if (upRes.headers["content-encoding"]) headers["Content-Encoding"] = upRes.headers["content-encoding"];
        if (upRes.headers["content-length"]) headers["Content-Length"] = upRes.headers["content-length"];
        res.writeHead(status, headers);
        if (first) res.write(first);
      };
      upRes.once("data", chunk => {
        upRes.pause();
        start(chunk);
        upRes.pipe(res);
        upRes.resume();
      });
      upRes.once("end", () => { if (!started) { start(null); res.end(); } });
    });
    if (!upReq) { sendJson(res, 503, { ok: false, reason: "ha_not_configured" }); return; }
    upReq.on("error", e => {
      log.warn(`[LIVE] ${entry.entity}: request for ${m[2]} failed: ${e.message}`);
      if (!res.headersSent) sendJson(res, 502, { ok: false, reason: "upstream_error", message: e.message });
      else res.destroy();
    });
    // Tablet navigated away or the player cancelled: stop the upstream request too.
    res.on("close", () => { if (!res.writableEnded) upReq.destroy(); });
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
    if (pathname.startsWith("/ow/camera-stream-check/")) { checkStream(res, pathname.slice("/ow/camera-stream-check/".length)); return true; }
    if (pathname.startsWith("/ow/camera-stream/")) { startStream(res, pathname.slice("/ow/camera-stream/".length)); return true; }
    if (pathname.startsWith("/ow/hls/")) { proxyHls(req, res, pathname, search); return true; }
    if (pathname === "/ow/vendor/hls.light.min.js") { sendHlsJs(res); return true; }
    return false;
  }

  return { handle, status: () => ({ activeTokens: tokens.size, hlsJs: !!hlsJsFile }) };
}

module.exports = { createCameraStreams };
