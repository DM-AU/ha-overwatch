/* HA Overwatch server: automation problems, access policy.
 * Part of server.js, split out in Phase 2. Runs once, in order, when server.js loads.
 * Names shared with other parts are on S (see README.md in this folder). */
const fs      = require("fs");
const path    = require("path");
const { createAuth, ipAllowed } = require("../auth");
const { createAutomationProblems } = require("./automation-problems");
const { jsonFile } = require("./json-file");
const S = require("./shared");

S.startAutomationMonitor = startAutomationMonitor;
S.setManagedAutomationEnabled = setManagedAutomationEnabled;
S.apiAllowed = apiAllowed;
S.canArm = canArm;
S.checkPanelServiceCall = checkPanelServiceCall;
S.redactUiYaml = redactUiYaml;
S.mergeUiYamlSecrets = mergeUiYamlSecrets;

/* ─── AUTOMATION PROBLEMS ─────────────────────────────────── */
// What went wrong in Overwatch's automations (automation-problems.js, D-077). A check runs within a
// minute of any automation running: Home Assistant keeps only the last few runs of each.
const AUTOMATION_SCAN_INTERVAL_MS = 60000;
S.automationsRan = false;   // set by ha-listener.js
S.automationProblems = createAutomationProblems({
  request: payload => S.haWsRequest(payload, 20000),
  managed: async () => new Map((await _getAutomationConfigs()).filter(c => c?.id && c.variables?.ow_id).map(c => {
    const v = c.variables, parent = v.ow_parent_automation_id;
    return [String(c.id), { owner: String(parent || v.ow_id), name: String((parent && v.ow_draft?.name) || v.ow_name || c.alias || ""), child: !!parent }];
  })),
  nameOf: id => S.serverHaStates[id]?.attributes?.friendly_name || id,
  ...jsonFile("automation_problems.json"),
  onChange: () => S.bumpDataVersion(),
});
function startAutomationMonitor() {
  // The error log before D-077: it counted normal runs as errors.
  ["automation_errors.json", "automation_trace_scan.json"].forEach(f => fs.unlink(path.join(S.DATA_DIR, "config", f), () => {}));
  setInterval(() => {
    if (!S.haListenerConnected || !(S.automationsRan || S.automationProblems.needsScan())) return;
    S.automationsRan = false;
    S.automationProblems.scan().catch(e => { S.automationsRan = true; console.warn(`[HA-Overwatch] automation check failed: ${e.message}`); });
  }, AUTOMATION_SCAN_INTERVAL_MS);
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
const ADMIN_ONLY_GET  = new Set(["/ow/arm-allowed-ips", "/ow/auth/devices", "/ow/ha-automations", "/ow/ha-services", "/ow/automations", "/ow/automation-errors", "/ow/automation-errors/status", "/ow/device-changes/settings", "/ow/device-inbox", "/ow/alarm-pins", "/ow/alarm-reports", "/ow/notify-targets"]);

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
