/* HA Overwatch server: camera snapshot cache, live stream setup, automations.yaml block splitter.
 * Part of server.js, split out in Phase 2. Runs once, in order, when server.js loads.
 * Names shared with other parts are on S (see README.md in this folder). */
const http    = require("http");
const https   = require("https");
const { URL } = require("url");
const { createCameraStreams } = require("../camera-stream");
const { createAutomationsFileReader } = require("../ha-automations-file");
const S = require("./shared");

S.snapshotCorsHeaders = snapshotCorsHeaders;
S.fetchSnapshotFromHA = fetchSnapshotFromHA;
S.fetchReportStill = fetchReportStill;
S.sendSnapshotPlaceholder = sendSnapshotPlaceholder;
S.sendSnapshotBuffer = sendSnapshotBuffer;
S.resolveCameraEntityIdFromSnapshotKey = resolveCameraEntityIdFromSnapshotKey;
S.refreshSnapshotSingleFlight = refreshSnapshotSingleFlight;

/* ── Camera snapshot cache ───────────────────────────────────────
 * Shared across all browser clients — 5 browsers requesting the same
 * camera snapshot within the TTL window get one upstream HA request.
 * ────────────────────────────────────────────────────────────── */
S.SNAPSHOT_CACHE_TTL_MS   = Math.max(1000, parseInt(process.env.OW_SNAPSHOT_CACHE_TTL_MS || "2000", 10));   // per-camera upstream min interval
S.SNAPSHOT_STALE_TTL_MS   = 45000;  // v1.3: longer stale fallback for slow 180 cameras
const CAMERA_429_BACKOFF_MS   = 8000;   // v1.3: short 429 backoff; stale served during backoff
const REPORT_TIMEOUT_MS       = 12000;  // Home Assistant itself gives up after 10 s, so nothing it still sends is missed (D-097)
const CAMERA_ERROR_BACKOFF_MS = 3000;   // v1.3: transient error backoff

S.cameraSnapshotCache   = new Map(); // entityId → { buf, contentType, fetchedAt }
S.cameraSnapshotInflight = new Map(); // entityId → Promise<void>
S.cameraBackoff         = new Map(); // entityId → { until, reason, lastStatus }

S.SNAPSHOT_MAX_BYTES = 12 * 1024 * 1024; // v1.3: Reolink 180 snapshots can be >5MB
S.SNAPSHOT_GLOBAL_CONCURRENCY = Math.max(1, parseInt(process.env.OW_SNAPSHOT_CONCURRENCY || "6", 10));
S.snapshotReportFetches = 0;   // pictures for reports and alerts being fetched now: dashboards then ask for less at once
const DASHBOARDS_MEANWHILE = 2;
S.snapshotActiveFetches = 0;
S.snapshotQueue = [];

function snapshotCorsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    "Pragma": "no-cache",
    "Expires": "0",
    ...extra,
  };
}

function sendSnapshotPlaceholder(res, entity, status = 503, reason = "snapshot_unavailable") {
  const safe = String(entity || 'camera').replace(/[<>&"']/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="506" viewBox="0 0 900 506">
    <rect width="900" height="506" fill="#101010"/>
    <rect x="36" y="36" width="828" height="434" rx="18" fill="#151515" stroke="#333" stroke-width="2"/>
    <text x="450" y="214" fill="#aaa" font-family="Arial, sans-serif" font-size="28" text-anchor="middle">Snapshot temporarily unavailable</text>
    <text x="450" y="258" fill="#666" font-family="Arial, sans-serif" font-size="16" text-anchor="middle">${safe}</text>
    <text x="450" y="300" fill="#555" font-family="Arial, sans-serif" font-size="14" text-anchor="middle">${reason}</text>
  </svg>`;
  const buf = Buffer.from(svg, 'utf8');
  res.writeHead(status, snapshotCorsHeaders({
    "Content-Type": "image/svg+xml;charset=utf-8",
    "Content-Length": buf.length,
    "X-OW-Snapshot-Cache": reason,
  }));
  res.end(buf);
}

function sendSnapshotBuffer(res, entity, entry, cacheState) {
  res.writeHead(200, snapshotCorsHeaders({
    "Content-Type": entry.contentType || "image/jpeg",
    "Content-Length": entry.buf.length,
    "X-OW-Snapshot-Cache": cacheState,
    "X-OW-Snapshot-Age-Ms": String(Date.now() - entry.fetchedAt),
  }));
  res.end(entry.buf);
}

function scheduleSnapshotJob(fn) {
  return new Promise((resolve, reject) => {
    const run = () => {
      S.snapshotActiveFetches++;
      Promise.resolve().then(fn).then(resolve, reject).finally(() => {
        S.snapshotActiveFetches--;
        startSnapshotJobs();
      });
    };
    S.snapshotQueue.push(run);
    startSnapshotJobs();
  });
}

function startSnapshotJobs() {
  const most = S.snapshotReportFetches ? Math.min(DASHBOARDS_MEANWHILE, S.SNAPSHOT_GLOBAL_CONCURRENCY) : S.SNAPSHOT_GLOBAL_CONCURRENCY;
  while (S.snapshotQueue.length && S.snapshotActiveFetches < most) S.snapshotQueue.shift()();
}

// For the Daily Report. One that is in fault, or while Home Assistant is away, says nothing about the camera.
function noteCamera(entity, error, forReport = false) {
  const state = S.serverHaStates?.[entity]?.state;
  if (S.haListenerConnected && state && state !== "unavailable") S.appHealth?.camera(entity, error, forReport);
}

// A still picture for a report or an alert, ahead of the dashboards. Two that want it from one camera at once share the request,
// also when one of them would do with a smaller picture.
const reportFetches = new Map();
function fetchReportStill(entity, size) {
  const larger = [...reportFetches.keys()].find(k => { const [e, s] = JSON.parse(k); return e === entity && s && size && s.width >= size.width && s.height >= size.height; });
  const key = larger || JSON.stringify([entity, size]);
  if (!reportFetches.has(key)) {
    const askedAt = Date.now();
    S.snapshotReportFetches++;
    reportFetches.set(key, fetchSnapshotFromHA(entity, size, { timeoutMs: REPORT_TIMEOUT_MS }).then(r => { noteCamera(entity, "", true); return { ...r, askedAt }; }, e => { noteCamera(entity, e.message, true); throw e; }).finally(() => {
      reportFetches.delete(key);
      S.snapshotReportFetches--;
      startSnapshotJobs();
    }));
  }
  return reportFetches.get(key);
}


function isCameraEntityId(value) {
  return /^camera\.[a-zA-Z0-9_]+$/.test(String(value || "").trim());
}

function normaliseCameraLookupText(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function resolveCameraEntityIdFromSnapshotKey(rawKey) {
  let key = String(rawKey || "").trim();
  if (!key) return null;
  try { key = decodeURIComponent(key); } catch {}
  key = key.trim();

  if (isCameraEntityId(key)) return { entityId: key, label: key, source: "entity_id" };

  const target = normaliseCameraLookupText(key);
  const cameraStates = Object.values(S.serverHaStates || {}).filter(st => st && isCameraEntityId(st.entity_id));

  const friendlyMatches = cameraStates.filter(st => normaliseCameraLookupText(st.attributes?.friendly_name) === target);
  if (friendlyMatches.length === 1) {
    return { entityId: friendlyMatches[0].entity_id, label: friendlyMatches[0].attributes?.friendly_name || key, source: "friendly_name" };
  }

  const slug = target.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (slug) {
    const slugMatches = cameraStates.filter(st => {
      const eidSlug = String(st.entity_id || "").replace(/^camera\./, "").toLowerCase();
      const friendlySlug = normaliseCameraLookupText(st.attributes?.friendly_name).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
      return eidSlug === slug || friendlySlug === slug;
    });
    if (slugMatches.length === 1) {
      return { entityId: slugMatches[0].entity_id, label: slugMatches[0].attributes?.friendly_name || key, source: "slug_alias" };
    }
  }

  return null;
}

// size: { width, height } asks HA for a smaller picture. from: { path: another address in HA to get it from, timeoutMs }; also
// without a path, it does not wait for the pictures dashboards ask for.
function fetchSnapshotFromHA(entity, size = null, from = null) {
  const resolvedCamera = resolveCameraEntityIdFromSnapshotKey(entity);
  if (!resolvedCamera) return Promise.reject(new Error(`invalid camera entity: ${entity}`));
  entity = resolvedCamera.entityId;
  const cfg = S.getHAConfig(S.loadConfig());
  if (!cfg.ha_url || !cfg.ha_token) return Promise.reject(new Error("HA not configured"));
  const userCfg = S.loadConfig();
  const userToken = userCfg.ha_token || "";
  const proxyHaUrl = (userToken ? userCfg.ha_url : cfg.ha_url || "").replace(/\/$/, "");
  const authToken = userToken || cfg.ha_token;
  let parsed;
  try { parsed = new URL(proxyHaUrl); } catch { return Promise.reject(new Error("Invalid HA URL")); }
  const isHttps = parsed.protocol === "https:";
  const lib = isHttps ? https : http;
  const endpoint = from?.path || `/api/camera_proxy/${encodeURIComponent(entity)}${size ? `?width=${size.width}&height=${size.height}` : ""}`;
  const job = () => new Promise((resolve, reject) => {
    const haReq = lib.request({
      hostname: parsed.hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      path: endpoint,
      method: "GET",
      headers: { "Authorization": `Bearer ${authToken}`, "Accept": "image/jpeg,image/*,*/*" },
    }, haRes => {
      const status = haRes.statusCode || 0;
      const chunks = [];
      let total = 0;
      haRes.on("data", c => {
        total += c.length;
        if (total > S.SNAPSHOT_MAX_BYTES) { haReq.destroy(new Error("snapshot too large")); return; }
        chunks.push(c);
      });
      haRes.on("error", reject);   // cut off halfway: the request itself no longer says so
      haRes.on("end", () => {
        if (status === 429) { const e = new Error("snapshot 429"); e.statusCode = 429; reject(e); return; }
        if (status < 200 || status >= 300) { const e = new Error(`snapshot upstream ${status}`); e.statusCode = status; reject(e); return; }
        const buf = Buffer.concat(chunks);
        if (!buf.length) { reject(new Error("empty snapshot")); return; }
        resolve({ buf, contentType: haRes.headers["content-type"] || "image/jpeg", fetchedAt: Date.now(), ageMs: Number(haRes.headers["x-overwatch-picture-age-ms"]) || 0 });
      });
    });
    haReq.setTimeout(from?.timeoutMs || 6000, () => haReq.destroy(new Error("snapshot timeout")));
    haReq.on("error", reject);
    haReq.end();
  });
  return from ? job() : scheduleSnapshotJob(job);
}

function refreshSnapshotSingleFlight(entity) {
  if (S.cameraSnapshotInflight.has(entity)) return S.cameraSnapshotInflight.get(entity);
  const p = fetchSnapshotFromHA(entity)
    .then(entry => { noteCamera(entity, ""); S.cameraSnapshotCache.set(entity, entry); S.cameraBackoff.delete(entity); return entry; })
    .catch(e => {
      noteCamera(entity, e.message);
      const status = e.statusCode || 0;
      const backoffMs = status === 429 ? CAMERA_429_BACKOFF_MS : CAMERA_ERROR_BACKOFF_MS;
      S.cameraBackoff.set(entity, { until: Date.now() + backoffMs, reason: e.message, lastStatus: status });
      throw e;
    })
    .finally(() => S.cameraSnapshotInflight.delete(entity));
  S.cameraSnapshotInflight.set(entity, p);
  return p;
}


// Live camera video (HLS through HA's stream integration). Uses the same HA
// address and token as the snapshot fetch above.
S.cameraStreams = createCameraStreams({
  haWsRequest: (payload, timeoutMs) => S.haWsRequest(payload, timeoutMs),
  haHttpConfig: () => {
    const userCfg = S.loadConfig();
    const cfg = S.getHAConfig(userCfg);
    const userToken = userCfg.ha_token || "";
    return { url: (userToken ? userCfg.ha_url : cfg.ha_url) || "", token: userToken || cfg.ha_token || "" };
  },
  isCameraEntity: isCameraEntityId,
});

// Declared at module scope so /ow/triggered works before startHAListener connects
S.globalTriggeredZones = {};

/* ── Parse HA automations.yaml without a YAML library ─────────
 * HA's automations.yaml is a YAML list of objects. We need to
 * extract enough fields to identify and round-trip OW automations:
 * id, alias, description, triggers/trigger, conditions/condition,
 * actions/action, mode, state.
 * We use JSON.parse on the description field which is stored as a
 * JSON string inside the YAML.
 * Rather than writing a full YAML parser, we use the fact that HA
 * writes automations.yaml in a predictable format when using the
 * config flow, and we can safely use a line-by-line state machine
 * for the fields we care about. For the full structure we rely on
 * the REST API to provide the parsed version when individual
 * automations are fetched by ID.
 *
 * Returns array of {id, alias, description, state, _raw_yaml}
 * The _raw_yaml is the per-automation YAML block for later parsing.
 * ──────────────────────────────────────────────────────────────── */
function parseAutomationsYaml(yamlText) {
  const results = [];
  // Split into individual automation blocks — each starts with "- " or "- id:"
  // at column 0 (list items at root level)
  const lines = yamlText.split("\n");
  let currentBlock = [];
  let currentObj = {};

  function commitBlock() {
    if (!currentBlock.length) return;
    const blockText = currentBlock.join("\n");
    // Extract simple scalar fields via regex
    const getId    = blockText.match(/^(?:\s*-\s+)?id:\s*['""]?([^\s'""\n]+)['""]?/m);
    const getAlias = blockText.match(/^(?:\s+)?alias:\s*(.+)/m);
    const getDesc  = blockText.match(/^(?:\s+)?description:\s*(.+)/m);
    const getMode  = blockText.match(/^(?:\s+)?mode:\s*(.+)/m);
    const getState = blockText.match(/^(?:\s+)?state:\s*(.+)/m);
    // Extract ow_id/ow_name from variables block (new metadata format)
    const getVarOwId   = blockText.match(/^\s+ow_id:\s*(.+)/m);
    const getVarOwName = blockText.match(/^\s+ow_name:\s*(.+)/m);

    function unquote(s) {
      if (!s) return "";
      s = s.trim();
      if ((s.startsWith("'") && s.endsWith("'")) ||
          (s.startsWith('"') && s.endsWith('"'))) {
        return s.slice(1,-1);
      }
      return s;
    }

    const obj = {
      id:          getId   ? unquote(getId[1])    : "",
      alias:       getAlias? unquote(getAlias[1]) : "",
      description: getDesc ? unquote(getDesc[1])  : "",
      mode:        getMode ? unquote(getMode[1])  : "single",
      state:       getState? unquote(getState[1]) : "on",
      variables:   getVarOwId ? { ow_id: unquote(getVarOwId[1]), ow_name: getVarOwName ? unquote(getVarOwName[1]) : "" } : null,
      _raw_yaml:   blockText,
    };

    // description may be a JSON string with escaped quotes — try unescaping
    try {
      // HA writes: description: '{"ow_meta":"1",...}'
      // or:        description: "{\"ow_meta\":\"1\",...}"
      if (obj.description.includes("ow_meta")) {
        // already readable
      }
    } catch {}

    if (obj.id || obj.alias) results.push(obj);
    currentBlock = [];
  }

  for (const line of lines) {
    // A new root-level list item starts a new automation block
    if (line.match(/^- /) || line.match(/^- *$/)) {
      commitBlock();
      currentBlock.push(line);
    } else {
      currentBlock.push(line);
    }
  }
  commitBlock();
  return results;
}
S.automationsFileReader = createAutomationsFileReader({ parseBlocks: parseAutomationsYaml });
