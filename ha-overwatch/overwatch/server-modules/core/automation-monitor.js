/* HA Overwatch server: automation trace and error monitor, access policy.
 * Part of server.js, split out in Phase 2. Runs once, in order, when server.js loads.
 * Names shared with other parts are on S (see README.md in this folder). */
const fs      = require("fs");
const path    = require("path");
const { createAuth, ipAllowed } = require("../auth");
const S = require("./shared");

S.loadAutomationErrors = loadAutomationErrors;
S.saveAutomationErrors = saveAutomationErrors;
S.loadAutomationTraceScanState = loadAutomationTraceScanState;
S.automationTraceCandidatePaths = automationTraceCandidatePaths;
S.findAutomationTraceFile = findAutomationTraceFile;
S.collectAutomationTraceErrors = collectAutomationTraceErrors;
S.startAutomationTraceMonitor = startAutomationTraceMonitor;
S.setManagedAutomationEnabled = setManagedAutomationEnabled;
S.apiAllowed = apiAllowed;
S.canArm = canArm;
S.checkPanelServiceCall = checkPanelServiceCall;
S.redactUiYaml = redactUiYaml;
S.mergeUiYamlSecrets = mergeUiYamlSecrets;

/* ─── AUTOMATION TRACE / ERROR MONITOR ────────────────────── */
const AUTOMATION_ERROR_LOG_REL = path.join("config", "automation_errors.json");
const AUTOMATION_TRACE_SCAN_REL = path.join("config", "automation_trace_scan.json");
const AUTOMATION_TRACE_SCAN_INTERVAL_MS = Math.max(60000, parseInt(process.env.OW_TRACE_SCAN_INTERVAL_MS || "300000", 10));
const AUTOMATION_ERROR_MAX_ENTRIES = Math.max(100, parseInt(process.env.OW_AUTOMATION_ERROR_MAX_ENTRIES || "500", 10));
let automationTraceScanTimer = null;
function _readJsonFile(filePath, fallback) { try { return JSON.parse(fs.readFileSync(filePath, "utf8")); } catch { return fallback; } }
function _writeJsonFile(filePath, data) { fs.mkdirSync(path.dirname(filePath), { recursive: true }); fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8"); }
function automationErrorLogPath() { return S.safeDataPath(AUTOMATION_ERROR_LOG_REL); }
function automationTraceScanStatePath() { return S.safeDataPath(AUTOMATION_TRACE_SCAN_REL); }
function loadAutomationErrors() { const data = _readJsonFile(automationErrorLogPath(), []); const now = new Date().toISOString(); let changed = false; const entries = (Array.isArray(data) ? data : []).map(e => { const out = { ...e }; if (!out.seen_at) { out.seen_at = out.time || out.timestamp || out.created_at || now; changed = true; } if (out.acknowledged !== true) out.acknowledged = false; return out; }); if (changed) { try { saveAutomationErrors(entries); } catch {} } return entries; }
function saveAutomationErrors(entries) { _writeJsonFile(automationErrorLogPath(), (entries || []).sort((a,b)=>String(b.time || '').localeCompare(String(a.time || ''))).slice(0, AUTOMATION_ERROR_MAX_ENTRIES)); }
function loadAutomationTraceScanState() { const data = _readJsonFile(automationTraceScanStatePath(), { seen: [] }); if (!Array.isArray(data.seen)) data.seen = []; return data; }
function saveAutomationTraceScanState(state) { state.seen = [...new Set(state.seen || [])].slice(-2000); state.last_scan = new Date().toISOString(); _writeJsonFile(automationTraceScanStatePath(), state); }
function automationTraceCandidatePaths() {
  return [...new Set([
    process.env.OW_HA_TRACE_FILE,
    path.join(S.DATA_DIR, ".storage", "trace.saved_traces"),
    path.join(S.DATA_DIR, "..", ".storage", "trace.saved_traces"),
    path.join(S.DATA_DIR, "..", "..", ".storage", "trace.saved_traces"),
    "/config/.storage/trace.saved_traces",
    "/homeassistant/.storage/trace.saved_traces",
    "/mnt/data/supervisor/homeassistant/.storage/trace.saved_traces",
  ].filter(Boolean).map(p => path.resolve(p)))];
}
function findAutomationTraceFile() { return automationTraceCandidatePaths().find(p => { try { return fs.existsSync(p) && fs.statSync(p).isFile(); } catch { return false; } }) || null; }
function _safeString(v) { if (v === null || v === undefined) return ""; if (typeof v === "string") return v; try { return JSON.stringify(v); } catch { return String(v); } }
function _walkTraceObjects(root, cb, pathParts = [], depth = 0) {
  if (depth > 16 || root === null || root === undefined) return;
  if (Array.isArray(root)) { root.forEach((item, idx) => _walkTraceObjects(item, cb, pathParts.concat(String(idx)), depth + 1)); return; }
  if (typeof root !== "object") return;
  cb(root, pathParts);
  Object.entries(root).forEach(([k, v]) => { if (v && typeof v === "object") _walkTraceObjects(v, cb, pathParts.concat(k), depth + 1); });
}
function _traceLooksLikeRun(obj) { return !!(obj && typeof obj === "object" && (obj.trace || obj.script_execution || obj.last_step || obj.run_id || obj.context || obj.timestamp || obj.config)); }
function _extractAutomationTraceInfo(trace, tracePath) {
  const config = trace.config || trace.trace?.config || trace.automation_config || {};
  const variables = trace.variables || trace.trace?.variables || config.variables || {};
  const owDraft = variables.ow_draft || config.variables?.ow_draft || {};
  const owId = variables.ow_id || config.variables?.ow_id || owDraft.id || trace.ow_id || "";
  const owName = variables.ow_name || config.variables?.ow_name || owDraft.name || trace.ow_name || config.alias || trace.alias || "";
  const alias = config.alias || trace.alias || trace.automation_alias || owName || "";
  const entityId = trace.entity_id || trace.automation_entity_id || trace.item_id || tracePath.find(p => p.startsWith("automation.")) || "";
  const runId = trace.run_id || trace.trace_id || trace.context?.id || tracePath.join("/");
  const time = trace.timestamp || trace.last_triggered || trace.start_time || trace.run_start || trace.context?.created_at || new Date().toISOString();
  const scriptExecution = String(trace.script_execution || trace.trace?.script_execution || trace.result?.script_execution || "");
  return { owId, owName, alias, entityId, runId, time, scriptExecution };
}
function _isOwAutomationTrace(info) {
  return !!(info.owId || String(info.alias || "").startsWith("HA-Overwatch") || String(info.owName || "").startsWith("HA-Overwatch") || String(info.entityId || "").startsWith("automation.ha_overwatch"));
}
function _extractTraceFailure(trace) {
  const failures = [];
  const exec = String(trace.script_execution || trace.trace?.script_execution || trace.result?.script_execution || "").toLowerCase();
  if (exec && exec !== "finished" && exec !== "cancelled" && /fail|error|exception|timeout|stopped|abort/.test(exec)) failures.push({ message: `script_execution=${exec}`, key: "script_execution" });
  _walkTraceObjects(trace, (obj, p) => {
    for (const key of ["error", "exception", "error_message", "message"]) {
      if (obj[key] && /error|fail|exception|unavailable|not found|timeout|invalid|service/i.test(_safeString(obj[key]))) failures.push({ message: _safeString(obj[key]).slice(0, 500), key, step: p.join("/") });
    }
    const result = _safeString(obj.result || obj.status || obj.state || "");
    if (/error|failed|exception|timeout/i.test(result)) failures.push({ message: result.slice(0, 500), key: "result", step: p.join("/") });
  });
  return failures;
}
function _extractFailedServiceAndEntity(trace) {
  let service = "", entityId = "", step = "";
  _walkTraceObjects(trace, (obj, p) => {
    if (service && entityId) return;
    const rawAction = obj.action || obj.service || obj.call_service || (obj.domain && obj.service ? `${obj.domain}.${obj.service}` : "");
    const targetEntity = obj.entity_id || obj.target?.entity_id || obj.data?.entity_id || obj.service_data?.entity_id || "";
    if (rawAction && !service) { service = Array.isArray(rawAction) ? rawAction.join(",") : String(rawAction); step = p.join("/"); }
    if (targetEntity && !entityId) { entityId = Array.isArray(targetEntity) ? targetEntity.join(",") : String(targetEntity); step = step || p.join("/"); }
  });
  return { service, entityId, step };
}
function collectAutomationTraceErrors() {
  const traceFile = findAutomationTraceFile();
  if (!traceFile) return { ok: false, traceFile: null, scanned: 0, added: 0, message: "trace.saved_traces not found" };
  const raw = _readJsonFile(traceFile, null);
  if (!raw) return { ok: false, traceFile, scanned: 0, added: 0, message: "trace.saved_traces unreadable" };
  const state = loadAutomationTraceScanState();
  const seen = new Set(state.seen || []);
  const existing = loadAutomationErrors();
  const existingKeys = new Set(existing.map(e => e.key).filter(Boolean));
  const additions = [];
  let scanned = 0;
  _walkTraceObjects(raw.data || raw, (obj, pathParts) => {
    if (!_traceLooksLikeRun(obj)) return;
    scanned++;
    const info = _extractAutomationTraceInfo(obj, pathParts);
    if (!_isOwAutomationTrace(info)) return;
    const failures = _extractTraceFailure(obj);
    if (!failures.length) return;
    const svc = _extractFailedServiceAndEntity(obj);
    const key = [info.owId || info.entityId || info.alias || "unknown", info.runId || info.time || pathParts.join("/"), failures[0].step || failures[0].key || "failure"].join("::");
    if (seen.has(key) || existingKeys.has(key)) return;
    seen.add(key);
    additions.push({ id:`autoerr_${Date.now()}_${Math.random().toString(36).slice(2,8)}`, key, time:info.time, seen_at:new Date().toISOString(), acknowledged:false, level:"error", category:"automation", source:"ha_trace", ow_id:info.owId, ow_name:info.owName || info.alias, ha_entity_id:info.entityId, run_id:info.runId, status:info.scriptExecution || failures[0].key || "error", failed_step:failures[0].step || svc.step || "", service:svc.service, entity_id:svc.entityId, message:failures[0].message || "Automation trace indicates a failed run" });
  });
  if (additions.length) saveAutomationErrors(existing.concat(additions));
  state.seen = [...seen]; state.trace_file = traceFile; state.scanned = scanned; state.added_last_scan = additions.length; saveAutomationTraceScanState(state);
  if (additions.length) S.bumpDataVersion();
  return { ok: true, traceFile, scanned, added: additions.length };
}
function startAutomationTraceMonitor() {
  if (automationTraceScanTimer) clearInterval(automationTraceScanTimer);
  setTimeout(() => { try { console.log("[HA-Overwatch] automation trace scan", collectAutomationTraceErrors()); } catch (e) { console.warn(`[HA-Overwatch] automation trace scan failed: ${e.message}`); } }, 15000);
  automationTraceScanTimer = setInterval(() => { try { collectAutomationTraceErrors(); } catch (e) { console.warn(`[HA-Overwatch] automation trace scan failed: ${e.message}`); } }, AUTOMATION_TRACE_SCAN_INTERVAL_MS);
}

// Every automation HA has. HA's REST API has no list of automation configs (that GET is a 404,
// so the on/off switch never found its automation, #23): read HA's own file, as the rest of
// Overwatch does (D-034).
async function _getAutomationConfigs() {
  const dir = process.env.SUPERVISOR_TOKEN ? "/config" : (process.env.OW_HA_CONFIG_DIR || null);
  const found = dir ? S.automationsFileReader?.read(dir) : null;
  if (found) return found.automations || [];
  const r = await S._haApiRequest('GET', '/api/config/automation/config', null);
  if (r.status < 200 || r.status >= 300) return [];
  try { const p = JSON.parse(r.body || '[]'); return Array.isArray(p) ? p : (Array.isArray(p?.automations) ? p.automations : []); } catch { return []; }
}
function _isOwlifecycleChildFor(parentId, cfg) {
  const id = String(cfg?.id || '');
  const vars = cfg?.variables || {};
  return id === S._automationTurnOffId(parentId) || id.startsWith(`${parentId}_turn_off_`) || (vars.ow_parent_automation_id === parentId && (vars.ow_child_type === 'turn_off' || vars.ow_cleanup === true));
}
async function _pushAutomationConfigById(id, cfg) { return S._haApiRequest('POST', `/api/config/automation/config/${encodeURIComponent(String(id))}`, cfg); }
async function _deleteAutomationConfigById(id) { return S._haApiRequest('DELETE', `/api/config/automation/config/${encodeURIComponent(String(id))}`, null); }
async function _findManagedAutomationDraft(owId) {
  const parentId = String(owId || '');
  // The parent automation is stored under the Overwatch id itself: ask HA for it first.
  try {
    const r = await S._haApiRequest('GET', `/api/config/automation/config/${encodeURIComponent(parentId)}`, null);
    if (r.status >= 200 && r.status < 300) { const c = JSON.parse(r.body || 'null'); if (c?.variables?.ow_draft) return JSON.parse(JSON.stringify(c.variables.ow_draft)); }
  } catch {}
  const configs = await _getAutomationConfigs();
  const parent = configs.find(c => String(c?.id || '') === parentId || c?.variables?.ow_id === parentId);
  if (parent?.variables?.ow_draft) return JSON.parse(JSON.stringify(parent.variables.ow_draft));
  return null;
}
async function _automationEntityIdsForConfigIds(configIds) {
  const ids = new Set((configIds || []).map(String).filter(Boolean));
  const out = new Set();
  try {
    const r = await S._haApiRequest('GET', '/api/states', null);
    if (r.status >= 200 && r.status < 300) {
      const states = JSON.parse(r.body || '[]');
      if (Array.isArray(states)) states.forEach(st => {
        if (!String(st?.entity_id || '').startsWith('automation.')) return;
        const attrs = st.attributes || {};
        if (ids.has(String(attrs.id || ''))) out.add(st.entity_id);
      });
    }
  } catch(e) { console.warn('[OW-Auto] automation entity lookup failed:', e.message); }
  return [...out];
}
async function setManagedAutomationEnabled(owId, owName, enabled) {
  const parentId = String(owId || '');
  const draft = await _findManagedAutomationDraft(parentId);
  if (!draft) return { ok:false, reason:'managed automation draft not found in HA config', ids:[parentId] };
  draft.enabled = enabled !== false;
  const haAutos = S.buildHAAutomationSet(draft, S.loadZones(), S.loadGroups());
  const generatedIds = new Set(haAutos.map(a => String(a.id)));
  const pushed = [];
  for (const cfg of haAutos) {
    const r = await _pushAutomationConfigById(cfg.id, cfg);
    pushed.push({ id:cfg.id, status:r.status, detail:r.body });
    if (r.status < 200 || r.status >= 300) return { ok:false, reason:'Failed to update HA automation config', enabled:draft.enabled, pushed };
  }
  const deleted = [];
  try {
    const configs = await _getAutomationConfigs();
    for (const cfg of configs) {
      const cid = String(cfg?.id || '');
      if (_isOwlifecycleChildFor(parentId, cfg) && !generatedIds.has(cid)) {
        const r = await _deleteAutomationConfigById(cid);
        deleted.push({ id:cid, status:r.status, detail:r.body });
      }
    }
  } catch(e) { deleted.push({ error:e.message }); }
  await S._reloadHAAutomations();
  const entityIds = await _automationEntityIdsForConfigIds([...generatedIds]);
  // Report a switch that did not take (#23), instead of answering ok and changing nothing.
  if (!entityIds.length) return { ok:false, reason:'Home Assistant has no automation for it yet. Save it once in the editor, then try again.', enabled:draft.enabled, ids:[...generatedIds], pushed, deleted };
  const want = draft.enabled ? 'on' : 'off';
  const serviceResult = await S._haApiRequest('POST', `/api/services/automation/${draft.enabled ? 'turn_on' : 'turn_off'}`, draft.enabled ? { entity_id:entityIds } : { entity_id:entityIds, stop_actions:false });
  if (serviceResult.status < 200 || serviceResult.status >= 300) return { ok:false, reason:`Home Assistant refused to turn it ${want} (${serviceResult.status})`, detail:serviceResult.body, enabled:draft.enabled, entity_ids:entityIds };
  // Wait for HA's state change to reach the server, so the list read next shows it.
  const reached = () => entityIds.every(id => (S.serverHaStates || {})[id]?.state === want);
  for (let i = 0; i < 30 && !reached(); i++) await new Promise(r => setTimeout(r, 100));
  if (!reached()) {
    const r = await S._haApiRequest('GET', '/api/states', null).catch(() => null);
    let live = [];
    try { live = JSON.parse(r?.body || '[]').filter(st => entityIds.includes(st.entity_id)); } catch {}
    if (live.length && live.some(st => st.state !== want)) return { ok:false, reason:`Home Assistant did not turn it ${want}`, enabled:draft.enabled, entity_ids:entityIds };
  }
  return { ok:true, enabled:draft.enabled, ids:[...generatedIds], entity_ids:entityIds, pushed, deleted, service_status:serviceResult.status };
}

/* ─── ACCESS POLICY ───────────────────────────────────────── */
// Which roles may call which /ow/* routes. Roles come from server-modules/auth.js.
const PUBLIC_API      = new Set(["/ow/health", "/ow/auth/status", "/ow/auth/pair"]);
const INTEGRATION_GET = new Set(["/ow/health", "/ow/zones", "/ow/triggered", "/ow/alarms/effective", "/ow/alarms/triggered"]);
const PANEL_POST      = new Set(["/ow/alarms/timer", "/ow/zones/timer", "/ow/alarms/notice/dismiss", "/ow/call-service", "/ow/save-zone", "/ow/auth/unpair"]);
const ADMIN_ONLY_GET  = new Set(["/ow/arm-allowed-ips", "/ow/auth/devices", "/ow/ha-automations", "/ow/ha-services", "/ow/automations", "/ow/automation-errors/status", "/ow/device-changes/settings", "/ow/device-inbox", "/ow/alarm-pins", "/ow/alarm-reports", "/ow/notify-targets"]);

function apiAllowed(who, method, pathname) {
  if (PUBLIC_API.has(pathname)) return true;
  if (who.role === "admin") return true;
  if (who.role === "integration") return method === "GET" && INTEGRATION_GET.has(pathname);
  if (who.role === "panel") {
    if (method === "GET" || method === "HEAD") return !ADMIN_ONLY_GET.has(pathname);
    return PANEL_POST.has(pathname);
  }
  return false;
}

function loadArmAllowedIps() {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(S.DATA_DIR, "config", "arm_allowed_ips.json"), "utf8"));
    return Array.isArray(d?.ips) ? d.ips.map(String) : [];
  } catch { return []; }
}
function canArm(who) { return ipAllowed(who.ip, loadArmAllowedIps()); }

// Service calls a paired panel may make through /ow/call-service.
const PANEL_SIMPLE_DOMAINS = new Set(["switch", "light", "siren", "input_boolean"]);
const PANEL_SIMPLE_SERVICES = new Set(["turn_on", "turn_off", "toggle"]);
const PANEL_CONTROL_SERVICES = { lock: ["lock", "unlock"], cover: ["open_cover", "close_cover", "stop_cover"], button: ["press"], switch: ["turn_on", "turn_off", "toggle"], input_boolean: ["turn_on", "turn_off", "toggle"] };
function isArmEntity(e) { return /^switch\.overwatch_(zone|alarm)_/.test(e) || e.startsWith("alarm_control_panel."); }
function doorControlEntityIds() {
  const ids = new Set();
  for (const p of S.loadPins("door_pins")) if (typeof p?.control_entity === "string") ids.add(p.control_entity);
  return ids;
}
// Returns null when allowed, otherwise { status, error }.
function checkPanelServiceCall(who, domain, service, entityIds) {
  if (!domain || !service || !entityIds.length) return { status: 400, error: "domain, service and entity_id required" };
  let doorIds = null;
  for (const e of entityIds) {
    if (typeof e !== "string" || e.split(".")[0] !== domain) return { status: 403, error: "Entity does not match domain" };
    let ok = PANEL_SIMPLE_DOMAINS.has(domain) && PANEL_SIMPLE_SERVICES.has(service);
    if (!ok && PANEL_CONTROL_SERVICES[domain]?.includes(service)) {
      doorIds = doorIds || doorControlEntityIds();
      ok = doorIds.has(e);          // locks, covers and buttons only if placed as a door control
    }
    if (!ok) return { status: 403, error: "Service not allowed from a panel" };
    if (isArmEntity(e) && !canArm(who)) return { status: 403, error: "This device is not on the arm/disarm allow-list" };
  }
  return null;
}

// ui.yaml as the browser may see it: secrets replaced by a placeholder.
const SECRET_PLACEHOLDER = "__saved__";
const SECRET_UI_KEYS = ["ha_token"];
function redactUiYaml(text) {
  return String(text).split("\n").map(line => {
    const m = line.match(/^(\s*)([A-Za-z0-9_]+)(\s*:\s*)(.*)$/);
    if (!m || !SECRET_UI_KEYS.includes(m[2])) return line;
    const val = m[4].replace(/\s+#.*$/, "").trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
    return `${m[1]}${m[2]}${m[3]}"${val ? SECRET_PLACEHOLDER : ""}"`;
  }).join("\n");
}
// On save, keep stored secrets when the browser sends the placeholder or a blank.
function mergeUiYamlSecrets(newText) {
  const stored = S.loadConfig();
  return String(newText).split("\n").map(line => {
    const m = line.match(/^(\s*)([A-Za-z0-9_]+)(\s*:\s*)(.*)$/);
    if (!m || !SECRET_UI_KEYS.includes(m[2])) return line;
    const val = m[4].replace(/\s+#.*$/, "").trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
    if ((val === "" || val === SECRET_PLACEHOLDER) && stored[m[2]]) return `${m[1]}${m[2]}${m[3]}"${stored[m[2]]}"`;
    if (val === SECRET_PLACEHOLDER) return `${m[1]}${m[2]}${m[3]}""`;
    return line;
  }).join("\n");
}
