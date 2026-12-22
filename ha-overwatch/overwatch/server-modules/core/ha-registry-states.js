/* HA Overwatch server: name slugs, HA registry cache and refresh, HA WebSocket requests, server-side HA states.
 * Part of server.js, split out in Phase 2. Runs once, in order, when server.js loads.
 * Names shared with other parts are on S (see README.md in this folder). */
const http    = require("http");
const S = require("./shared");

S.isSwitchFlip = isSwitchFlip;
S.nameSlug = nameSlug;
S.haWsRequest = haWsRequest;
S.settleHaWsRequest = settleHaWsRequest;
S.rejectAllHaWsRequests = rejectAllHaWsRequests;
S.scheduleHARegistryRefresh = scheduleHARegistryRefresh;
S.handleHARegistryResult = handleHARegistryResult;
S.refetchHARegistry = refetchHARegistry;
S.waitForHARegistryRefresh = waitForHARegistryRefresh;
S.replaceServerHaStatesFromArray = replaceServerHaStatesFromArray;
S.latestHAStateActivityAt = latestHAStateActivityAt;
S.serverHaStatesNeedRefresh = serverHaStatesNeedRefresh;
S.refreshServerHaStatesFromSupervisor = refreshServerHaStatesFromSupervisor;

/* ─── NAME SLUG ────────────────────────────────────────────── */
// "Asphalt Right" -> "asphalt_right" — used for predictable entity IDs
// True only for a real on<->off change of a switch. Transitions from or to
// unavailable/unknown (HA restarting, integration reloading) are not flips.
function isSwitchFlip(oldState, newState) {
  const o = String(oldState || '').toLowerCase();
  const n = String(newState || '').toLowerCase();
  return (o === 'on' || o === 'off') && (n === 'on' || n === 'off') && o !== n;
}

// Must match nameSlug() in /ow/zones endpoint and app.js
function nameSlug(name) {
  return (name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

// Zone triggered states — written by startHAListener, read by /ow/triggered endpoint
// HA registry cache — populated by startHAListener on auth_ok, and refreshed
// whenever HA reports a floor/area/device/entity registry change (issue #8).
// A refresh fills haRegistryPending and swaps it in only once all four lists
// have arrived, so readers never see a half-empty registry mid-refresh.
// `revision` goes up on every completed refresh; /ow/health reports it so
// dashboards know to re-read the registry without an add-on restart.
S.haRegistry = { floors: [], areas: [], devices: [], entities: [], loaded: false, refreshing: false, refresh_id: 0, revision: 0, requested_at: null, completed_at: null };
S.haRegistryCallbacks = {}; // msgId -> { kind, refreshId } for registry list requests
let haRegistryPending = null;   // { floors, areas, devices, entities } being collected for the current refresh_id
S.haMsgId = 1; // module-scoped so IDs are unique across restarts
S.haListenerSend = null; // set by startHAListener once connected — used to trigger re-fetches
S.haListenerConnected = false;
S.haListenerLastMessageAt = 0;
S.haListenerLastEventAt = 0;
S.haListenerLastFullStateAt = 0;
S.haListenerReconnectCount = 0;
S.haListenerEventCount = 0;

// One-off request/response commands over the server's HA WebSocket (e.g.
// camera/stream). msgId -> { resolve, reject, timer }. Rejected on disconnect,
// because HA never answers a request sent on a previous socket.
const haWsPending = new Map();
function haWsRequest(payload, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    if (!S.haListenerSend) { const e = new Error("HA WebSocket not connected"); e.code = "ha_not_connected"; reject(e); return; }
    const id = S.haListenerSend(payload);
    if (id == null) { const e = new Error("HA WebSocket send failed"); e.code = "ha_not_connected"; reject(e); return; }
    const timer = setTimeout(() => { haWsPending.delete(id); const e = new Error("HA did not answer in time"); e.code = "ha_timeout"; reject(e); }, timeoutMs);
    haWsPending.set(id, { resolve, reject, timer });
  });
}
function settleHaWsRequest(msg) {
  const p = haWsPending.get(msg.id);
  if (!p) return false;
  haWsPending.delete(msg.id);
  clearTimeout(p.timer);
  if (msg.success === false) {
    const e = new Error(msg.error?.message || "HA request failed");
    e.code = msg.error?.code || "ha_error";
    p.reject(e);
  } else p.resolve(msg.result);
  return true;
}
function rejectAllHaWsRequests(reason) {
  for (const [id, p] of haWsPending) { clearTimeout(p.timer); const e = new Error(reason); e.code = "ha_not_connected"; p.reject(e); }
  haWsPending.clear();
}

// HA bus events that mean the registry has changed.
S.HA_REGISTRY_EVENTS = ["floor_registry_updated", "area_registry_updated", "device_registry_updated", "entity_registry_updated"];
const HA_REGISTRY_DEBOUNCE_MS = 3000;   // HA fires bursts of these (e.g. adding a device); refresh once per burst
const HA_REGISTRY_MAX_WAIT_MS = 15000;  // but never wait longer than this during a long burst
let haRegistryDebounceTimer = null;
let haRegistryFirstChangeAt = 0;

// Called for every registry-changed event. Debounces into one refetch.
function scheduleHARegistryRefresh(reason) {
  const now = Date.now();
  if (!haRegistryFirstChangeAt) haRegistryFirstChangeAt = now;
  if (haRegistryDebounceTimer) clearTimeout(haRegistryDebounceTimer);
  const wait = Math.max(0, Math.min(HA_REGISTRY_DEBOUNCE_MS, haRegistryFirstChangeAt + HA_REGISTRY_MAX_WAIT_MS - now));
  haRegistryDebounceTimer = setTimeout(() => {
    haRegistryDebounceTimer = null;
    haRegistryFirstChangeAt = 0;
    console.log(`[HA-Overwatch] HA registry changed (${reason}) — refreshing registry cache`);
    refetchHARegistry();
  }, wait);
}

// Handles a registry list response. Returns true if msg was a registry response
// (current or superseded), so the caller does not mistake it for get_states.
function handleHARegistryResult(msg) {
  const cb = S.haRegistryCallbacks[msg.id];
  if (!cb) return false;
  delete S.haRegistryCallbacks[msg.id];
  if (cb.refreshId !== S.haRegistry.refresh_id || !haRegistryPending) return true; // superseded refresh
  haRegistryPending[cb.kind] = Array.isArray(msg.result) ? msg.result : [];
  const p = haRegistryPending;
  if (p.floors && p.areas && p.devices && p.entities) {
    S.haRegistry.floors = p.floors; S.haRegistry.areas = p.areas;
    S.haRegistry.devices = p.devices; S.haRegistry.entities = p.entities;
    haRegistryPending = null;
    S.haRegistry.loaded = true;
    S.haRegistry.refreshing = false;
    S.haRegistry.revision = (S.haRegistry.revision || 0) + 1;
    S.haRegistry.completed_at = new Date().toISOString();
    // Record devices that joined or left zones (device-changes.js, issue #39).
    setImmediate(() => { if (S.deviceChangesOnRegistry) S.deviceChangesOnRegistry(); });
    console.log(`[HA-Overwatch] Registry loaded (rev ${S.haRegistry.revision}): ${S.haRegistry.floors.length} floors, ${S.haRegistry.areas.length} areas, ${S.haRegistry.devices.length} devices, ${S.haRegistry.entities.length} entities`);
  }
  return true;
}

// Trigger a fresh fetch of all registry data from HA.
// The previous lists stay served until the new ones are complete.
function refetchHARegistry() {
  if (!S.haListenerSend) return false;
  S.haRegistry.refreshing = true;
  S.haRegistry.refresh_id = (S.haRegistry.refresh_id || 0) + 1;
  S.haRegistry.requested_at = new Date().toISOString();
  S.haRegistry.completed_at = null;
  haRegistryPending = { floors: null, areas: null, devices: null, entities: null };
  const refreshId = S.haRegistry.refresh_id;

  const requestRegistry = (kind, type) => {
    const msgId = S.haListenerSend({ type });
    if (msgId == null) return false;
    S.haRegistryCallbacks[msgId] = { kind, refreshId };
    return true;
  };

  const ok = [
    requestRegistry('floors',   'config/floor_registry/list'),
    requestRegistry('areas',    'config/area_registry/list'),
    requestRegistry('devices',  'config/device_registry/list'),
    requestRegistry('entities', 'config/entity_registry/list'),
  ].every(Boolean);

  if (!ok) {
    S.haRegistry.refreshing = false;
    haRegistryPending = null;
  }
  return ok;
}

function waitForHARegistryRefresh(refreshId, timeoutMs = 5000) {
  const started = Date.now();
  return new Promise(resolve => {
    const tick = () => {
      const done = S.haRegistry.loaded && !S.haRegistry.refreshing && S.haRegistry.refresh_id >= refreshId;
      if (done) return resolve(true);
      if (Date.now() - started >= timeoutMs) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
}

// Full HA entity state cache — written by startHAListener, read by /ow/states endpoint
// Keyed by entity_id, value is the full HA state object {entity_id, state, attributes, ...}
S.serverHaStates = {};

// Direct-mode wall tablets depend entirely on /ow/states. If the HA websocket
// listener silently stalls during a Home Assistant reboot, the cache may still
// be non-empty but stale. These helpers let /ow/states self-heal by doing a
// throttled REST refresh from HA Core instead of serving old cache forever.
S.HA_STATES_REST_REFRESH_MIN_MS = Math.max(500, parseInt(process.env.OW_STATES_REST_REFRESH_MIN_MS || "1500", 10));
S.HA_STATES_STALE_MS = Math.max(2000, parseInt(process.env.OW_STATES_STALE_MS || "10000", 10));
S.haStatesRestRefreshInFlight = null;
S.haStatesLastRestRefreshAt = 0;
S.haStatesLastRestRefreshError = "";

/* Change log for /ow/states?since=N (direct-mode dashboards). Every state
 * change gets a sequence number; a dashboard asks for what changed since the
 * last number it saw instead of downloading every entity each second, which on
 * a large HA is megabytes a second, blocks this server while it serialises and
 * leaves no room for camera video. A full rebuild of the cache starts a new
 * log, and a dashboard that is too far behind gets everything again. */
S.haStatesSeq = 0;
S.haStatesResetSeq = 0;
S.haStateChangeLog = [];   // [seq, entityId], oldest first
const HA_STATE_LOG_MAX = 20000;
S.noteHaStateChange = function noteHaStateChange(entityId) {
  S.haStatesSeq++;
  S.haStateChangeLog.push([S.haStatesSeq, entityId]);
  if (S.haStateChangeLog.length > HA_STATE_LOG_MAX) S.haStateChangeLog.splice(0, S.haStateChangeLog.length - HA_STATE_LOG_MAX / 2);
};
S.markHaStatesReset = function markHaStatesReset() {
  S.haStatesSeq++;
  S.haStatesResetSeq = S.haStatesSeq;
  S.haStateChangeLog = [];
};
// { seq, full: true, states } or { seq, full: false, changes: { id: state or null } }
S.haStatesSince = function haStatesSince(since) {
  const seq = S.haStatesSeq;
  const log = S.haStateChangeLog;
  const oldest = log.length ? log[0][0] : seq + 1;
  const usable = Number.isFinite(since) && since >= S.haStatesResetSeq && since <= seq && since >= oldest - 1;
  if (!usable) return { seq, full: true, states: S.serverHaStates };
  const changes = {};
  for (let i = log.length - 1; i >= 0 && log[i][0] > since; i--) {
    const id = log[i][1];
    if (!(id in changes)) changes[id] = S.serverHaStates[id] || null;
  }
  return { seq, full: false, changes };
};

function replaceServerHaStatesFromArray(states, source = "unknown") {
  if (!Array.isArray(states)) return 0;
  const prev = { ...S.serverHaStates };
  const hadStates = Object.keys(prev).length > 0;
  if (!hadStates) S.markHaStatesReset();
  Object.keys(S.serverHaStates).forEach(k => delete S.serverHaStates[k]);
  states.forEach(st => { if (st && st.entity_id) S.serverHaStates[st.entity_id] = st; });
  if (hadStates) {
    // A refresh of a filled cache: log only what differs, so dashboards
    // polling with ?since= get a small change list, not everything again.
    for (const [id, st] of Object.entries(S.serverHaStates)) {
      const old = prev[id];
      if (!old || old.state !== st.state || old.last_updated !== st.last_updated) S.noteHaStateChange(id);
    }
    for (const id of Object.keys(prev)) if (!(id in S.serverHaStates)) S.noteHaStateChange(id);
  }
  S.haListenerLastFullStateAt = Date.now();
  S.haStatesLastRestRefreshError = "";
  console.log(`[HA-Overwatch] State cache rebuilt from ${source}: ${Object.keys(S.serverHaStates).length} entities`);
  return Object.keys(S.serverHaStates).length;
}

function latestHAStateActivityAt() {
  return Math.max(S.haListenerLastEventAt || 0, S.haListenerLastFullStateAt || 0, S.haStatesLastRestRefreshAt || 0);
}

function serverHaStatesNeedRefresh(force = false) {
  if (force) return true;
  if (Object.keys(S.serverHaStates).length === 0) return true;
  const last = latestHAStateActivityAt();
  if (!last) return true;
  return Date.now() - last > S.HA_STATES_STALE_MS;
}

function refreshServerHaStatesFromSupervisor(reason = "manual", opts = {}) {
  if (!process.env.SUPERVISOR_TOKEN) return Promise.resolve(false);
  const force = opts.force === true;
  const now = Date.now();
  if (!force && !serverHaStatesNeedRefresh(false)) return Promise.resolve(true);
  if (!force && now - S.haStatesLastRestRefreshAt < S.HA_STATES_REST_REFRESH_MIN_MS && Object.keys(S.serverHaStates).length > 0) {
    return Promise.resolve(true);
  }
  if (S.haStatesRestRefreshInFlight) return S.haStatesRestRefreshInFlight;

  S.haStatesRestRefreshInFlight = new Promise(resolve => {
    let settled = false;
    const finish = ok => {
      if (settled) return;
      settled = true;
      S.haStatesRestRefreshInFlight = null;
      resolve(ok);
    };

    const haReq = http.request({
      hostname: "supervisor",
      port: 80,
      path: "/core/api/states",
      method: "GET",
      headers: {
        "Authorization": `Bearer ${process.env.SUPERVISOR_TOKEN}`,
        "Accept": "application/json",
      },
    }, haRes => {
      let body = "";
      haRes.on("data", c => body += c);
      haRes.on("end", () => {
        S.haStatesLastRestRefreshAt = Date.now();
        if ((haRes.statusCode || 0) < 200 || (haRes.statusCode || 0) >= 300) {
          S.haStatesLastRestRefreshError = `HA REST states returned ${haRes.statusCode || 0}`;
          console.warn(`[HA-Overwatch] /ow/states REST refresh failed (${reason}): ${S.haStatesLastRestRefreshError}`);
          finish(false);
          return;
        }
        try {
          const states = JSON.parse(body);
          if (Array.isArray(states)) {
            replaceServerHaStatesFromArray(states, `REST ${reason}`);
            finish(true);
            return;
          }
          S.haStatesLastRestRefreshError = "HA REST states response was not an array";
        } catch (e) {
          S.haStatesLastRestRefreshError = e.message || String(e);
        }
        console.warn(`[HA-Overwatch] /ow/states REST refresh failed (${reason}): ${S.haStatesLastRestRefreshError}`);
        finish(false);
      });
    });
    haReq.setTimeout(5000, () => haReq.destroy(new Error("HA REST states timeout")));
    haReq.on("error", e => {
      S.haStatesLastRestRefreshAt = Date.now();
      S.haStatesLastRestRefreshError = e.message || String(e);
      console.warn(`[HA-Overwatch] /ow/states REST refresh error (${reason}): ${S.haStatesLastRestRefreshError}`);
      finish(false);
    });
    haReq.end();
  });
  return S.haStatesRestRefreshInFlight;
}
