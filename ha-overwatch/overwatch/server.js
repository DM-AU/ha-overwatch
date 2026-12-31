// HA-Overwatch 0.05.35.50-server-zone-linked-door-trigger-fix
/* ============================================================
 * HA-Overwatch — server.js
 *
 * Lightweight Node.js server:
 *  - Serves static files (app.js, style.css, modules/, etc.)
 *  - Provides API endpoints for config/zone file management
 *  - Provides API endpoints for HA entity (input_boolean) management
 *
 * Usage:
 *   Standalone:  node server.js [port]
 *   HA Add-on:   node server.js 8099 /config/ha-overwatch
 *
 * Arguments:
 *   argv[2] = port         (default 8099)
 *   argv[3] = data dir     (default: same as script dir)
 *             Static app files always served from script dir.
 *             Config, zones, and uploads read/written from data dir.
 * ============================================================ */

const S = require("./server-modules/core/shared");
const http    = require("http");
const fs      = require("fs");
const path    = require("path");
const https   = require("https");
const net     = require("net");
const { URL } = require("url");
const { createHAConnection } = require("./server-modules/ha-connection");
const { createCameraStreams } = require("./server-modules/camera-stream");

S.PORT     = parseInt(process.argv[2] || process.env.PORT || "8099", 10);
S.APP_DIR  = __dirname;                          // static files (app.js, style.css, …)
S.DATA_DIR = process.argv[3] || __dirname;       // persistent data (config, zones, img)
S.SERVER_BUILD_ID = Date.now();                  // unique per server start — triggers client reload
S.dataVersion = Date.now();                        // bumped on every data write — triggers client data refresh
function bumpDataVersion() { S.dataVersion = Date.now(); S.homeChanged?.(); }

/* ─── ACCESS CONTROL (server-modules/auth.js) ─────────────────────── */
const { createAuth, ipAllowed } = require("./server-modules/auth");
const { createAutomationsFileReader } = require("./server-modules/ha-automations-file");
S.IS_ADDON = !!process.env.SUPERVISOR_TOKEN;
S.auth = createAuth({
  dataDir: S.DATA_DIR,
  isAddon: S.IS_ADDON,
  // Standalone (development) only: treat this machine as admin. Set
  // OW_LOOPBACK_ADMIN=0 to test pairing locally.
  loopbackAdmin: process.env.OW_LOOPBACK_ADMIN !== "0",
});

/* ─── MIME TYPES ──────────────────────────────────────────── */
S.MIME = {
  ".html": "text/html",
  ".css":  "text/css",
  ".js":   "application/javascript",
  ".json": "application/json",
  ".yaml": "text/yaml",
  ".yml":  "text/yaml",
  ".png":  "image/png",
  ".jpg":  "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg":  "image/svg+xml",
  ".ico":  "image/x-icon",
  ".webp": "image/webp",
};

/* ─── HELPERS ─────────────────────────────────────────────── */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString())); }
      catch { resolve({}); }
    });
    req.on("error", reject);
  });
}

function json(res, data, status = 200) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(body);
}

function err(res, msg, status = 400) {
  json(res, { error: msg }, status);
}

function escapeAttr(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Safely resolve a path under DATA_DIR (prevents path traversal)
function safeDataPath(rel) {
  const abs = path.resolve(S.DATA_DIR, rel);
  if (!abs.startsWith(path.resolve(S.DATA_DIR))) throw new Error("Path traversal denied");
  return abs;
}

/* ─── CONFIG ──────────────────────────────────────────────── */
function loadConfig() {
  try {
    const text = fs.readFileSync(path.join(S.DATA_DIR, "config", "ui.yaml"), "utf8");
    const cfg  = {};
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const colonIdx = line.indexOf(":");
      if (colonIdx < 0) continue;
      const key = line.slice(0, colonIdx).trim();
      if (!key || key.includes(" ")) continue;
      let v = line.slice(colonIdx + 1).trim().replace(/\s+#.*$/, "");
      v = v.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
      cfg[key] = v;
    }
    return cfg;
  } catch {
    return {};
  }
}

// Returns HA connection config — prefers supervisor injection when running as add-on
function getHAConfig(userCfg) {
  const supervisorToken = process.env.SUPERVISOR_TOKEN;
  if (supervisorToken) {
    // Running as HA add-on — use internal supervisor API (no user config needed)
    return {
      ha_url:   "http://supervisor/core",
      ha_token: supervisorToken,
      isAddon:  true,
    };
  }
  // Standalone mode — use values from ui.yaml
  return {
    ha_url:   userCfg.ha_url   || "",
    ha_token: userCfg.ha_token || "",
    isAddon:  false,
  };
}

S.bumpDataVersion = bumpDataVersion;
S.readBody = readBody;
S.json = json;
S.err = err;
S.escapeAttr = escapeAttr;
S.safeDataPath = safeDataPath;
S.loadConfig = loadConfig;
S.getHAConfig = getHAConfig;

/* ─── THE REST OF THE SERVER (server-modules/core/) ─────────────────── */
// Loaded in this order; each part runs as if it followed on in this file.
// Names used by more than one part live on S (server-modules/core/shared.js).
require("./server-modules/core/app-health-watch");
require("./server-modules/core/zones-pins-floors");
require("./server-modules/core/alarm-state");
require("./server-modules/core/ha-registry-states");
require("./server-modules/core/camera-snapshots");
require("./server-modules/core/alarm-pictures");
require("./server-modules/core/severity-now");
require("./server-modules/core/joined-events");
require("./server-modules/core/automation-monitor");
require("./server-modules/core/alarm-pin-guard");
require("./server-modules/core/live-camera");
require("./server-modules/core/notify-send");
require("./server-modules/core/notify-buttons");
require("./server-modules/core/http-server");
require("./server-modules/core/ha-listener");
require("./server-modules/core/alarm-responses");
require("./server-modules/core/automation-builder");
require("./server-modules/core/automation-sync");
require("./server-modules/core/ha-email");
require("./server-modules/core/device-changes");
require("./server-modules/core/device-inbox");
require("./server-modules/core/incident-reports");
require("./server-modules/core/history");
require("./server-modules/core/detection-reports");
require("./server-modules/core/shared-reports");
require("./server-modules/core/alarm-summary");
