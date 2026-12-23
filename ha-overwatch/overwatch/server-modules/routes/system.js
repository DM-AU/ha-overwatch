"use strict";
/* HA Overwatch server routes: UI config, zone files, health, automation error monitor, save-config.
 * Split from the request handler in server.js. init(ctx) runs once, on the first request, with the
 * server's shared helpers and state; handle() returns true when it answered the request. */
let ctx;
let APP_DIR, DATA_DIR, HA_STATES_REST_REFRESH_MIN_MS, HA_STATES_STALE_MS, IS_ADDON, PORT, SERVER_BUILD_ID, URL, auth, automationProblems, bumpDataVersion, err, fs, haRegistry, json, latestHAStateActivityAt, mergeUiYamlSecrets, path, readBody, redactUiYaml, safeDataPath, serverHaStates;
// Read through ctx because server.js reassigns them: dataVersion, haListenerConnected, haListenerLastEventAt, haListenerLastFullStateAt, haListenerLastMessageAt, haListenerReconnectCount, haStatesLastRestRefreshAt, haStatesLastRestRefreshError, haStatesRestRefreshInFlight

function init(c) {
  ctx = c;
  ({ APP_DIR, DATA_DIR, HA_STATES_REST_REFRESH_MIN_MS, HA_STATES_STALE_MS, IS_ADDON, PORT, SERVER_BUILD_ID, URL, auth, automationProblems, bumpDataVersion, err, fs, haRegistry, json, latestHAStateActivityAt, mergeUiYamlSecrets, path, readBody, redactUiYaml, safeDataPath, serverHaStates } = c);
}

async function handle(req, res, pathname, requestSearch, who) {

  /* ── /ow/ui-config — ui.yaml with secrets redacted ───────── */
  if (pathname === "/ow/ui-config" && req.method === "GET") {
    let text = "";
    try { text = fs.readFileSync(path.join(DATA_DIR, "config", "ui.yaml"), "utf8"); }
    catch { try { text = fs.readFileSync(path.join(APP_DIR, "config", "ui.yaml"), "utf8"); } catch {} }
    // Standalone mode connects the browser straight to HA, so a local admin needs the real token.
    if (!(who.role === "admin" && !IS_ADDON)) text = redactUiYaml(text);
    res.writeHead(200, { "Content-Type": "text/yaml; charset=utf-8", "Cache-Control": "no-store" });
    res.end(text);
    return true;
  }

  /* ── /ow/zone-files/<name> — zone and group files for the UI ─ */
  if (pathname.startsWith("/ow/zone-files/") && req.method === "GET") {
    let name = pathname.slice("/ow/zone-files/".length);
    try { name = decodeURIComponent(name); } catch {}
    name = path.basename(name);
    if (!/^[A-Za-z0-9_.-]+\.(json|yaml)$/.test(name)) { err(res, "Not found", 404); return true; }
    try {
      const text = fs.readFileSync(safeDataPath(path.join("config", "zones", name)), "utf8");
      res.writeHead(200, { "Content-Type": name.endsWith(".json") ? "application/json" : "text/yaml; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(text);
    } catch { err(res, "Not found", 404); }
    return true;
  }

  /* ── /ow/health ──────────────────────────────────────────── */
  if (pathname === "/ow/health" || pathname === "ow/health") {
    const isAddon = !!process.env.SUPERVISOR_TOKEN;
    if (who.role === "none") { json(res, { ok: true, app: "ha-overwatch", paired: false }); return true; }
    json(res, {
      ok: true,
      app: "ha-overwatch",
      version: "0.10",
      buildId: SERVER_BUILD_ID,
      dataVersion: ctx.dataVersion,
      haRegistryRevision: haRegistry.revision || 0,
      deviceChangesSeq: require("../core/shared").deviceChangesSeq || 0,
      ...(who.role === "admin" ? { devicesToSortOut: require("../core/shared").deviceInboxCount() } : {}),
      isAddon,
      appDir:  APP_DIR,
      dataDir: DATA_DIR,
      haListenerConnected: ctx.haListenerConnected,
      haListenerReconnectCount: ctx.haListenerReconnectCount,
      haStateCount: Object.keys(serverHaStates).length,
      haLastMessageAt: ctx.haListenerLastMessageAt ? new Date(ctx.haListenerLastMessageAt).toISOString() : null,
      haLastEventAt: ctx.haListenerLastEventAt ? new Date(ctx.haListenerLastEventAt).toISOString() : null,
      haLastFullStateAt: ctx.haListenerLastFullStateAt ? new Date(ctx.haListenerLastFullStateAt).toISOString() : null,
      haStateCacheAgeMs: latestHAStateActivityAt() ? Date.now() - latestHAStateActivityAt() : null,
      haStatesRestRefresh: {
        lastAt: ctx.haStatesLastRestRefreshAt ? new Date(ctx.haStatesLastRestRefreshAt).toISOString() : null,
        lastError: ctx.haStatesLastRestRefreshError || "",
        minMs: HA_STATES_REST_REFRESH_MIN_MS,
        staleMs: HA_STATES_STALE_MS,
        inFlight: !!ctx.haStatesRestRefreshInFlight,
      },
    });
    return true;
  }


  /* ── /ow/automation-errors: what went wrong in Overwatch's automations (D-077) ── */
  if (pathname === "/ow/automation-errors" && req.method === "GET") {
    json(res, { ok: true, entries: automationProblems.list(), last_runs: automationProblems.lastRuns() });
    return true;
  }
  if (pathname === "/ow/automation-errors/scan" && req.method === "POST") {
    try { json(res, await automationProblems.scan()); }
    catch (e) { err(res, e.message); }
    return true;
  }
  if (pathname === "/ow/automation-errors/status" && req.method === "GET") {
    json(res, { ok: true, ...automationProblems.status() });
    return true;
  }

  /* ── /api/save-config ────────────────────────────────────── */
  if (pathname === "/ow/save-config" && req.method === "POST") {
    try {
      const body     = await readBody(req);
      const filePath = safeDataPath(body.filename);
      if (path.resolve(filePath) === path.resolve(auth.file) || path.resolve(filePath).startsWith(path.resolve(auth.file))) { err(res, "Forbidden", 403); return true; }
      let content = body.content;
      if (path.resolve(filePath) === path.resolve(DATA_DIR, "config", "ui.yaml")) content = mergeUiYamlSecrets(content);
      console.log(`[HA-Overwatch] save-config → ${filePath}`);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, content, "utf8");
      console.log(`[HA-Overwatch] save-config ✓ saved ${filePath}`);
      bumpDataVersion();
      json(res, { ok: true });
    } catch (e) {
      console.error(`[HA-Overwatch] save-config ✗ ${e.message}`);
      err(res, e.message);
    }
    return true;
  }

  return false;
}

module.exports = { init, handle };
