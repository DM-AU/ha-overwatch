/* HA Overwatch server: route context, HTTP request handler, static files, listen, custom component writer.
 * Part of server.js, split out in Phase 2. Runs once, in order, when server.js loads.
 * Names shared with other parts are on S (see README.md in this folder). */
const http    = require("http");
const fs      = require("fs");
const path    = require("path");
const https   = require("https");
const { URL } = require("url");
const S = require("./shared");

/* ─── ROUTES (server-modules/routes/) ─────────────────────── */
// Each route module gets the helpers and state it uses through one context object,
// built on the first request, when every declaration in this file has run.
// Names this file reassigns are exposed as getters and setters.
const ROUTE_MODULES = ["auth", "system", "zones-pins", "alarms", "pins-floorplan", "states-services", "automations", "floors", "zones-cameras", "device-changes"]
  .map(name => require("../routes/" + name));
let routeModulesReady = false;
function routeModules() {
  if (!routeModulesReady) {
    const ctx = {
      APP_DIR: S.APP_DIR,
      DATA_DIR: S.DATA_DIR,
      HA_STATES_REST_REFRESH_MIN_MS: S.HA_STATES_REST_REFRESH_MIN_MS,
      HA_STATES_STALE_MS: S.HA_STATES_STALE_MS,
      IS_ADDON: S.IS_ADDON,
      PORT: S.PORT,
      SERVER_BUILD_ID: S.SERVER_BUILD_ID,
      SNAPSHOT_CACHE_TTL_MS: S.SNAPSHOT_CACHE_TTL_MS,
      SNAPSHOT_GLOBAL_CONCURRENCY: S.SNAPSHOT_GLOBAL_CONCURRENCY,
      SNAPSHOT_MAX_BYTES: S.SNAPSHOT_MAX_BYTES,
      SNAPSHOT_STALE_TTL_MS: S.SNAPSHOT_STALE_TTL_MS,
      URL,
      _automationTurnOffId: S._automationTurnOffId,
      _haApiRequest: S._haApiRequest,
      _isTurnOffAutomationConfig: S._isTurnOffAutomationConfig,
      auth: S.auth,
      automationTraceCandidatePaths: S.automationTraceCandidatePaths,
      automationsFileReader: S.automationsFileReader,
      buildAlarmEffectiveState: S.buildAlarmEffectiveState,
      buildAlarmTriggeredState: S.buildAlarmTriggeredState,
      buildHAAutomationSet: S.buildHAAutomationSet,
      buildTriggeredDetailSnapshot: S.buildTriggeredDetailSnapshot,
      buildTriggeredSnapshot: S.buildTriggeredSnapshot,
      bumpDataVersion: S.bumpDataVersion,
      cameraBackoff: S.cameraBackoff,
      cameraSnapshotCache: S.cameraSnapshotCache,
      cameraSnapshotInflight: S.cameraSnapshotInflight,
      cameraStreams: S.cameraStreams,
      canArm: S.canArm,
      checkPanelServiceCall: S.checkPanelServiceCall,
      collectAutomationTraceErrors: S.collectAutomationTraceErrors,
      deletePin: S.deletePin,
      err: S.err,
      findAutomationTraceFile: S.findAutomationTraceFile,
      fs,
      getHAConfig: S.getHAConfig,
      haRegistry: S.haRegistry,
      http,
      https,
      json: S.json,
      latestHAStateActivityAt: S.latestHAStateActivityAt,
      loadAlarms: S.loadAlarms,
      loadAutomationErrors: S.loadAutomationErrors,
      loadAutomationTraceScanState: S.loadAutomationTraceScanState,
      loadConfig: S.loadConfig,
      loadFloors: S.loadFloors,
      loadGroups: S.loadGroups,
      loadPins: S.loadPins,
      loadZones: S.loadZones,
      mergeUiYamlSecrets: S.mergeUiYamlSecrets,
      path,
      readBody: S.readBody,
      redactUiYaml: S.redactUiYaml,
      refetchHARegistry: S.refetchHARegistry,
      refreshServerHaStatesFromSupervisor: S.refreshServerHaStatesFromSupervisor,
      refreshSnapshotSingleFlight: S.refreshSnapshotSingleFlight,
      resolveCameraEntityIdFromSnapshotKey: S.resolveCameraEntityIdFromSnapshotKey,
      safeDataPath: S.safeDataPath,
      saveAlarms: S.saveAlarms,
      saveAutomationErrors: S.saveAutomationErrors,
      saveFloors: S.saveFloors,
      savePin: S.savePin,
      sendSnapshotBuffer: S.sendSnapshotBuffer,
      sendSnapshotPlaceholder: S.sendSnapshotPlaceholder,
      serverHaStates: S.serverHaStates,
      serverHaStatesNeedRefresh: S.serverHaStatesNeedRefresh,
      setManagedAutomationEnabled: S.setManagedAutomationEnabled,
      snapshotCorsHeaders: S.snapshotCorsHeaders,
      snapshotQueue: S.snapshotQueue,
      syncAlarmResponseAutomations: S.syncAlarmResponseAutomations,
      waitForHARegistryRefresh: S.waitForHARegistryRefresh,
      get dataVersion() { return S.dataVersion; }, set dataVersion(v) { S.dataVersion = v; },
      get haListenerConnected() { return S.haListenerConnected; }, set haListenerConnected(v) { S.haListenerConnected = v; },
      get haListenerLastEventAt() { return S.haListenerLastEventAt; }, set haListenerLastEventAt(v) { S.haListenerLastEventAt = v; },
      get haListenerLastFullStateAt() { return S.haListenerLastFullStateAt; }, set haListenerLastFullStateAt(v) { S.haListenerLastFullStateAt = v; },
      get haListenerLastMessageAt() { return S.haListenerLastMessageAt; }, set haListenerLastMessageAt(v) { S.haListenerLastMessageAt = v; },
      get haListenerReconnectCount() { return S.haListenerReconnectCount; }, set haListenerReconnectCount(v) { S.haListenerReconnectCount = v; },
      get haStatesLastRestRefreshAt() { return S.haStatesLastRestRefreshAt; }, set haStatesLastRestRefreshAt(v) { S.haStatesLastRestRefreshAt = v; },
      get haStatesLastRestRefreshError() { return S.haStatesLastRestRefreshError; }, set haStatesLastRestRefreshError(v) { S.haStatesLastRestRefreshError = v; },
      get haStatesRestRefreshInFlight() { return S.haStatesRestRefreshInFlight; }, set haStatesRestRefreshInFlight(v) { S.haStatesRestRefreshInFlight = v; },
      get snapshotActiveFetches() { return S.snapshotActiveFetches; }, set snapshotActiveFetches(v) { S.snapshotActiveFetches = v; },
    };
    ROUTE_MODULES.forEach(m => m.init(ctx));
    routeModulesReady = true;
  }
  return ROUTE_MODULES;
}

/* ─── REQUEST HANDLER ─────────────────────────────────────── */
S.server = http.createServer(async (req, res) => {
  // CORS preflight
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin":  "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    res.end();
    return;
  }

  // Safely parse the request URL — ingress sends malformed URLs like '//' for health probes
  let pathname;
  let requestSearch = "";
  try {
    const url = new URL(req.url, `http://localhost:${S.PORT}`);
    pathname = url.pathname;
    requestSearch = url.search;
  } catch {
    // Malformed URL (e.g. '//' from ingress) — treat as root, serve index.html
    pathname = "/";
  }
  if (!pathname.startsWith("/")) pathname = "/" + pathname;
  // Collapse double slashes to single (ingress sometimes sends //)
  pathname = pathname.replace(/\/\/+/g, "/");

  // Log every request for debugging (not live video segments: several per second per viewer)
  if (!pathname.startsWith("/ow/hls/")) console.log(`[HA-Overwatch] ${req.method} ${pathname}`);

  /* ── Access control ──────────────────────────────────────── */
  const who = S.auth.identify(req);
  if (pathname.startsWith("/ow/") && !S.apiAllowed(who, req.method, pathname)) {
    if (who.role === "none") S.err(res, "This device is not paired with Overwatch", 401);
    else S.err(res, "Not allowed for this device", 403);
    return;
  }
  // Routes live in server-modules/routes/, tried in this order (see ROUTE_MODULES).
  for (const route of routeModules()) {
    if (await route.handle(req, res, pathname, requestSearch, who)) return;
  }

  /* ── Static file serving ─────────────────────────────────── */
  let reqPath = pathname === "/" ? "/index.html" : pathname;
  reqPath = reqPath.replace(/\.\./g, "");
  // Decode URL encoding so filenames with spaces work (e.g. Arial%20Image.png)
  try { reqPath = decodeURIComponent(reqPath); } catch { /* keep as-is */ }

  // Configuration files are never served as static files: the UI reads them
  // through /ow/ui-config and /ow/zone-files/ (secrets stay on the server).
  // Server-side code is not served either.
  if (reqPath.startsWith("/config/") || reqPath.startsWith("/server-modules/") || reqPath === "/server.js") {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("404 Not Found");
    return;
  }

  // Unpaired devices get the pairing page instead of the dashboard, and no images.
  const isHtmlPage = reqPath === "/index.html" || reqPath === "/cameras.html";
  if (who.role === "none" && isHtmlPage) {
    const html = fs.readFileSync(path.join(S.APP_DIR, "pair.html"), "utf8")
      .replace("<head>", `<head>\n    <meta name="ow-client-ip" content="${S.escapeAttr(who.ip)}" />`);
    res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
    res.end(html);
    return;
  }
  if (who.role === "none" && reqPath.startsWith("/img/")) { S.err(res, "This device is not paired with Overwatch", 401); return; }

  // Resolve file path — try DATA_DIR first for data paths, then APP_DIR
  let filePath;
  const isDataPath = reqPath.startsWith("/img/");

  if (isDataPath) {
    const dataCandidate = path.join(S.DATA_DIR, reqPath);
    if (!dataCandidate.startsWith(path.resolve(S.DATA_DIR))) { S.err(res, "Forbidden", 403); return; }
    // Try DATA_DIR first, fall back to APP_DIR (e.g. placeholder floorplan)
    filePath = fs.existsSync(dataCandidate) ? dataCandidate : path.join(S.APP_DIR, reqPath);
  } else {
    filePath = path.join(S.APP_DIR, reqPath);
    if (!filePath.startsWith(path.resolve(S.APP_DIR))) { S.err(res, "Forbidden", 403); return; }
  }

  try {
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) filePath = path.join(filePath, "index.html");

    const ext  = path.extname(filePath).toLowerCase();
    const mime = S.MIME[ext] || "application/octet-stream";

    // For HTML pages: inject <base> tag for ingress routing, or a data attribute for direct access
    if (ext === ".html") {
      let html = fs.readFileSync(filePath, "utf8");
      // Ingress path header is only trusted from the ingress proxy itself.
      const ingressPath = who.via === "ingress" ? String(req.headers["x-ingress-path"] || "") : "";
      const clientIp = S.escapeAttr(who.ip);
      if (ingressPath) {
        const base = ingressPath.replace(/\/?$/, "/");
        html = html.replace("<head>", `<head>\n    <base href="${base}" />\n    <meta name="ow-client-ip" content="${clientIp}" />`);
      } else {
        // Direct port access OR reverse proxy — both treated as non-admin (no SUPERVISOR_TOKEN)
        html = html.replace("<head>", `<head>\n    <meta name="ow-direct" content="true" />\n    <meta name="ow-client-ip" content="${clientIp}" />`);
      }
      res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-cache", "Access-Control-Allow-Origin": "*" });
      res.end(html);
      return;
    }

    const content = fs.readFileSync(filePath);
    res.writeHead(200, {
      "Content-Type":  mime,
      "Cache-Control": "no-cache",
      "Access-Control-Allow-Origin": "*",
    });
    res.end(content);
  } catch {
    console.log(`[HA-Overwatch] 404 ${pathname} (tried: ${filePath})`);
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("404 Not Found: " + pathname);
  }
});

// The HA integration polls every 5 s on connections it keeps open. Node's default closes an idle one
// after 5 s, so a poll could land on a closing connection and turn every entity unavailable until the next.
S.server.keepAliveTimeout = 65000;
S.server.headersTimeout = 70000;         // Node wants this above keepAliveTimeout
S.server.listen(S.PORT, "0.0.0.0", () => {
  console.log(`[HA-Overwatch] Server running at http://0.0.0.0:${S.PORT}`);
  console.log(`[HA-Overwatch] App directory:  ${S.APP_DIR}`);
  console.log(`[HA-Overwatch] Data directory: ${S.DATA_DIR}`);
  writeCustomComponent();
  setTimeout(S.startHAListener, 3000);
  S.startAutomationTraceMonitor();
});

/* ─── CUSTOM COMPONENT WRITER ──────────────────────────────── */
// The ha_overwatch integration lives as real files in ha-overwatch/integration/
// (copied to /opt/ha-overwatch/integration in the image, outside the served app
// folder). On start they are copied into HA's custom_components, with the
// integration key filled into const.py.
const INTEGRATION_DIR = process.env.OW_INTEGRATION_DIR || path.join(S.APP_DIR, "..", "integration", "ha_overwatch");

function listIntegrationFiles(dir, prefix = "") {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "__pycache__" || ent.name.startsWith(".")) continue;
    const rel = prefix ? prefix + "/" + ent.name : ent.name;
    if (ent.isDirectory()) out.push(...listIntegrationFiles(path.join(dir, ent.name), rel));
    else if (ent.isFile()) out.push(rel);
  }
  return out;
}

function writeCustomComponent() {
  if (!process.env.SUPERVISOR_TOKEN) return;
  const destDir = "/config/custom_components/ha_overwatch";
  try {
    const files = listIntegrationFiles(INTEGRATION_DIR);
    if (!files.includes("__init__.py")) throw new Error(`integration files not found in ${INTEGRATION_DIR}`);
    for (const fname of files) {
      const dest = path.join(destDir, fname);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const content = fs.readFileSync(path.join(INTEGRATION_DIR, fname));
      if (fname === "const.py") {
        fs.writeFileSync(dest, content.toString("utf8").replace("__OW_INTEGRATION_KEY__", S.auth.integrationKey()), "utf8");
      } else {
        fs.writeFileSync(dest, content);
      }
    }
    console.log(`[HA-Overwatch] Custom component written to ${destDir} (${files.length} files)`);

    // Also write icon to /config/www/brands/ — this is where HA loads custom integration icons from
    const brandsDir = "/config/www/brands/ha_overwatch";
    const iconPath = path.join(INTEGRATION_DIR, "icon.png");
    if (fs.existsSync(iconPath)) {
      fs.mkdirSync(brandsDir, { recursive: true });
      fs.copyFileSync(iconPath, path.join(brandsDir, "icon.png"));
      fs.copyFileSync(iconPath, path.join(brandsDir, "logo.png"));
      console.log(`[HA-Overwatch] Brand icon written to ${brandsDir}`);
    }

    console.log(`[HA-Overwatch] Restart Home Assistant to activate the HA Overwatch integration.`);
  } catch (e) {
    console.error("[HA-Overwatch] Failed to write custom component:", e.message);
  }
}
