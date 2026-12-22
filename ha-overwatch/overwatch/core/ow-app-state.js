/* HA Overwatch: dashboard runtime, part 1 of 10 (split from app.js). Config defaults and shared dashboard state (zones, search, HA states), module loader.
 * Classic script sharing globals with the other parts; load order is set in index.html and cameras.html. */
/* ─── CONFIG DEFAULTS ─────────────────────────────────────── */
/* v0.05.35.22: floorplan disarmed faults retained; robust zone popup click-toggle with drag guard. */
let uiConfig = {
  floorplan: "img/floorplan.png",
  sidebar_position: "right",
  hide_zone_status:   false,   // per-device: hide zone status dropdown button
  hide_camera_status: false,   // per-device: hide camera status dropdown button
  sidebar_collapsed: false,
  theme: "system",
  sidebar_icon_size: 28,
  sidebar_icon_padding: 12,
  map_icon_size: 24,
  polling_interval: 5,
  status: "HA-Overwatch",

  // HA connection
  ha_url: "",
  ha_token: "",
  ha_websocket: true,
  alarm_entity: "",
  alarm_entity_inverted: false,  // if true: entity OFF = armed, ON = disarmed
  alarm_label_armed:    "Armed",
  alarm_label_disarmed: "Disarmed",

  // Triggered zone colours — ALARM ON (alarm system is armed/triggered)
  color_on_person:  "#ff3b30",
  color_on_motion:  "#ff9500",
  color_on_door:    "#ff6b35",
  color_on_window:  "#ff9f0a",
  color_on_smoke:   "#ff2d55",
  color_on_co:      "#bf5af2",
  color_on_animal:  "#ff6b00",
  color_on_vehicle: "#ff3b80",
  color_on_default: "#ff3b30",

  // Triggered zone colours — ALARM OFF (alarm disarmed; sensor still active)
  color_off_person:  "#4cd964",
  color_off_motion:  "#5ac8fa",
  color_off_door:    "#ffcc00",
  color_off_window:  "#ffcc00",
  color_off_smoke:   "#ff6b6b",
  color_off_co:      "#cc73f8",
  color_off_animal:  "#aad400",
  color_off_vehicle: "#00c7be",
  color_off_default: "#4cd964",

  // Legacy keys kept for backward compat
  color_triggered_person:  "#ff3b30",
  color_triggered_motion:  "#ff9500",
  color_triggered_door:    "#ff6b35",
  color_triggered_window:  "#ff9f0a",
  color_triggered_smoke:   "#ff2d55",
  color_triggered_co:      "#bf5af2",
  color_triggered_default: "#ff3b30",

  // Zone state colours
  color_zone_normal:    "rgba(0,150,255,0.18)",
  color_zone_triggered: "rgba(255,59,48,0.45)",
  color_zone_fault:     "rgba(255,149,0,0.45)",
  color_zone_bypassed:  "rgba(100,100,100,0.35)",
  color_zone_armed:     "rgba(0,200,100,0.25)",

  // Zone fade-out after trigger clears (issue 9)
  zone_fade_duration: 3,  // seconds to fade from full to transparent after trigger clears

  // Camera dashboard
  cam_default_mode:       "snapshot",  // "snapshot" | "live"
  cam_snapshot_interval: 1,      // snapshot-grid-v1.2: browser refresh default seconds
  cam_cooldown:           30,          // seconds camera stays visible after zone clears
  cam_max_visible:        0,           // 0 = unlimited
  cam_sort_order:         "earliest_first",
  cam_fail_hide_seconds:  30,
  cam_low_res_map:        "{}",        // JSON: { "camera.high_res": "camera.low_res" }
  cam_pinned:             "[]",        // JSON: ["camera.entity_id", ...]
};

let zoom = { scale: 1, x: 0, y: 0 };
let lastConfig = "";
let pollingTimer = null;

/* ─── ZONES STATE ─────────────────────────────────────────── */
let zones = [];
let groups = [];          // Zone groups
let floors = [];          // Floor definitions [{id, name, floorplan}]
let activeFloorId = null; // Currently displayed floor id
// v0.05.35.07: suppress floor navigation while HA area assignment/sync refreshes data.
window._owSuppressFloorChange = window._owSuppressFloorChange || false;
let lights     = [];      // Map light pins [{id, name, entity_id, floor_id, x, y, direction}]
let sirens     = [];      // Map siren pins [{id, name, entity_id, floor_id, x, y}]
let cameraPins = [];      // Map camera pins [{id, name, entity_id, floor_id, x, y}]
let doorPins   = [];      // Map door pins [{id, name, sensor_entity, control_entity, floor_id, x, y, rotation}]
let camLowResMap = {};    // { "camera.high": "camera.low" } — persisted to ui.yaml


/* ─── DOOR PIN HELPERS moved to modules/ow-door-pins.js ───────────────────────── */
function getCamLowRes(highResId) {
  const forceHigh = localStorage.getItem('ow_cam_always_high_res') === 'true';
  if (forceHigh) return highResId;
  return camLowResMap[highResId] || highResId;
}

async function saveCamLowResMap() {
  uiConfig.cam_low_res_map = JSON.stringify(camLowResMap);
  // Save to a dedicated file so we don't need to rebuild all of ui.yaml
  try {
    await fetch(apiPath("ow/save-config"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: "config/cam_low_res.json", content: JSON.stringify(camLowResMap, null, 2) })
    });
    // Sync to cameras.js internal map
    if (window.setCamLowResMap) window.setCamLowResMap(camLowResMap);
    if (window.OW) window.OW.uiConfig = uiConfig;
    // Our own save bumps the server's data version: take it as the baseline so
    // the health check does not reload everything as an "external" change.
    try { const h = await fetch(apiPath("ow/health"), { cache: "no-store" }); const d = await h.json(); if (d.dataVersion && typeof _lastDataVersion !== "undefined") _lastDataVersion = d.dataVersion; } catch {}
  } catch(e) { console.warn('Failed to save cam low res map', e); }
}

// Multi-panel state
let activePanelIdx = 0;   // Which floor panel is "selected" (zoom/reset target)
let panelZooms = [        // Per-panel zoom state
  { scale: 1, x: 0, y: 0 },
  { scale: 1, x: 0, y: 0 },
];

/* ─── FLOOR PANEL TOP HELPERS moved to modules/ow-floors.js ───────────────────────── */
let selectedZoneId  = null;
let selectedGroupId = null; // "group" or "zone" selection in editor
let editorMode = false;
let undoStack = [];
let isCreatingZone = false;
let currentNewZone = null;
let draggingHandle = null;
let draggingZone = null;
let dragStart = null;
let isEditingPoints = false;

/* ─── SEARCH STATE ────────────────────────────────────────── */
let searchOpen = false;
let settingsOpen = false;
let highlightedZoneId  = null;
let highlightedUntil   = 0;
let highlightedGroupId = null;
let highlightedGroupUntil = 0;
let searchDebounce = null;

/* ─── HA STATE ────────────────────────────────────────────── */
let haSocket = null;
let haConnected = false;
let haEverConnected = false;  // true after first successful auth_ok
let haStates = {};        // entity_id -> state object
let haStatesLoaded = false; // true after first successful get_states response

// HA registry — floors, areas, devices, entities from HA config registries
let _haRegistry = { floors: [], areas: [], devices: [], entities: [], loaded: false };

// Returns true if entity is ghosted (excluded) in any zone — hides from search/automations
function isEntityGhosted(entityId) {
  return zones.some(z => (z.ha_excluded_entities||[]).includes(entityId));
}

function haRegistryFingerprint(reg = _haRegistry) {
  const areas = (reg.areas || []).map(a => `${a.area_id}:${a.floor_id || ''}`).sort().join('|');
  const devices = (reg.devices || []).map(d => `${d.id}:${d.area_id || ''}`).sort().join('|');
  const entities = (reg.entities || []).map(e => `${e.entity_id}:${e.area_id || ''}:${e.device_id || ''}:${e.disabled_by || ''}:${e.hidden_by || ''}`).sort().join('|');
  return `${reg.refresh_id || 0}::${areas}::${devices}::${entities}`;
}

async function loadHARegistry(force = false) {
  const beforeFingerprint = haRegistryFingerprint();
  try {
    let refreshInfo = null;
    if (force) {
      const rr = await fetch(apiPath('ow/ha-registry/refresh'), { method: 'POST', cache: 'no-store' }).catch(() => null);
      if (rr?.ok) refreshInfo = await rr.json().catch(() => null);
    }

    const attempts = force ? 24 : 1;
    for (let i = 0; i < attempts; i++) {
      const r = await fetch(apiPath('ow/ha-registry') + '?v=' + Date.now(), { cache: 'no-store' });
      if (r.ok) {
        const nextRegistry = await r.json();
        _haRegistry = nextRegistry;
        const freshEnough = !force
          || (nextRegistry.loaded && !nextRegistry.refreshing && (
            (refreshInfo?.refresh_id && nextRegistry.refresh_id >= refreshInfo.refresh_id)
            || haRegistryFingerprint(nextRegistry) !== beforeFingerprint
            || refreshInfo?.completed === true
          ));
        if (freshEnough) break;
      }
      if (force) await new Promise(resolve => setTimeout(resolve, 250));
    }

    if (force) {
      try {
        const sr = await fetch(apiPath('ow/states') + '?v=' + Date.now(), { cache: 'no-store' });
        if (sr.ok) {
          const states = await sr.json();
          Object.values(states || {}).forEach(st => { if (st?.entity_id) haStates[st.entity_id] = st; });
          haStatesLoaded = Object.keys(haStates).length > 0;
        }
      } catch {}
    }
    if (_haRegistry.loaded) {
      await autoAddNewHAAreas();
      if (force) await syncHAAreaZoneEntitiesFromRegistry();
    }

    if (force) {
      if (window.OW_Automations?.refreshEntityCache) await window.OW_Automations.refreshEntityCache(true).catch(()=>{});
      const prevActiveFloorId = activeFloorId;
      const prevSelectedZoneId = selectedZoneId;
      const prevSelectedGroupId = selectedGroupId;
      const prevSuppressFloorChange = window._owSuppressFloorChange === true;
      window._owSuppressFloorChange = true;
      try {
        await loadZones();
        await loadGroups();
        await loadFloors();
        if (prevActiveFloorId && floors.some(f => f.id === prevActiveFloorId)) activeFloorId = prevActiveFloorId;
        if (activeFloorId) localStorage.setItem("ow_active_floor", activeFloorId);
        if (prevSelectedZoneId && zones.some(z => z.id === prevSelectedZoneId)) selectedZoneId = prevSelectedZoneId;
        if (prevSelectedGroupId && groups.some(g => g.id === prevSelectedGroupId)) selectedGroupId = prevSelectedGroupId;
      } finally {
        window._owSuppressFloorChange = prevSuppressFloorChange;
      }
      subscribeHAEntities();
      renderZones();
      if (editorMode) renderZonesEditorStable(true, true);
      if (window._updateFloorBtn) window._updateFloorBtn();
      logEvent('ok', `HA registry sync complete: ${(_haRegistry.areas || []).length} areas, ${(_haRegistry.devices || []).length} devices, ${(_haRegistry.entities || []).length} entities.`, 'ha');
    }
  } catch (e) {
    if (force) logEvent('warn', `HA registry sync failed: ${e.message || e}`, 'ha');
    _haRegistry = { floors: [], areas: [], devices: [], entities: [], loaded: false, refreshing: false };
  }
}

// HA reported a registry change (server bumps haRegistryRevision; ow-log.js health check calls this).
// Re-reads the registry, adds zones for new areas on HA-linked floors, and adds new area devices to
// HA-linked zones. Additive only: never removes entities from a zone. Issue #8.
let _haRegistryChangeRunning = false;
let _haRegistryChangeQueued = false;
async function onHARegistryChanged() {
  if (_haRegistryChangeRunning) { _haRegistryChangeQueued = true; return; }
  _haRegistryChangeRunning = true;
  try {
    // Several tablets see the same change; spread them out so they don't write the same zone at once.
    await new Promise(r => setTimeout(r, Math.random() * 4000));
    await loadZones(); // act on the latest saved zones, not this tablet's copy
    const beforeZones = zones.length;
    await loadHARegistry(false); // also runs autoAddNewHAAreas()
    if (!_haRegistry.loaded) return;
    const { added } = await syncHAAreaZoneEntitiesFromRegistry();
    if (window.OW_Automations?.refreshEntityCache) await window.OW_Automations.refreshEntityCache(true).catch(() => {});
    if (zones.length !== beforeZones) scheduleHAReload();
    subscribeHAEntities();
    renderZones();
    if (editorMode) renderZonesEditorStable(true, true);
    if (window._updateFloorBtn) window._updateFloorBtn();
    logEvent('info', `HA registry changed — re-read ${(_haRegistry.areas || []).length} areas${added ? `, added ${added} new device entities to zones` : ''}.`, 'ha');
  } catch (e) {
    logEvent('warn', `HA registry change could not be applied: ${e.message || e}`, 'ha');
  } finally {
    _haRegistryChangeRunning = false;
    if (_haRegistryChangeQueued) { _haRegistryChangeQueued = false; onHARegistryChanged(); }
  }
}

// Check each linked floor for new HA areas and auto-create zones if ha_auto_add_areas is on
async function autoAddNewHAAreas() {
  for (const floor of floors) {
    if (!floor.ha_floor_id || floor.ha_auto_add_areas === false) continue;
    const haAreas = (_haRegistry.areas || []).filter(a => a.floor_id === floor.ha_floor_id);
    if (!floor.ha_linked_area_ids) floor.ha_linked_area_ids = [];
    for (const area of haAreas) {
      if (floor.ha_linked_area_ids.includes(area.area_id)) continue; // already linked
      // New area — auto-create zone and add to linked list
      floor.ha_linked_area_ids.push(area.area_id);
      const existing = zones.find(z => z.ha_area_id === area.area_id);
      if (!existing) {
        await createZoneFromHAArea(area.area_id, area.name, floor.id);
      }
      await saveFloor(floor);
      logEvent('info', `Auto-created zone for new HA area "${area.name}"`, 'system');
    }
  }
}

// Get all entity registry entries for a given area_id
function haEntitiesForArea(areaId) {
  if (!areaId || !_haRegistry.loaded) return [];
  // Find devices in this area
  const deviceIds = new Set(_haRegistry.devices.filter(d => d.area_id === areaId).map(d => d.id));
  // Get entities assigned directly to area OR via their device
  return _haRegistry.entities.filter(e =>
    e.area_id === areaId || (e.device_id && deviceIds.has(e.device_id))
  ).filter(e => !e.disabled_by && !e.hidden_by); // skip disabled/hidden entities
}

// Device class filters per OW tab
const HA_DOOR_CLASSES = new Set(['door','window','garage_door','opening','gate']);
const HA_ZONE_SENSOR_CLASSES = new Set([
  'motion','occupancy','presence','vibration','sound','moisture','smoke','carbon_monoxide','heat','cold','gas','tamper','connectivity','power','problem','safety','update','moving'
]);
// Camera/object-detection binary sensors often have no useful device_class.
// Include common AI/object detection entity names from cameras/NVRs when syncing HA areas.
const HA_OBJECT_DETECTION_RE = /(^|[._\s-])(person|people|human|animal|pet|dog|cat|vehicle|car|truck|bike|bicycle|motorbike|motorcycle|package|parcel|object)[._\s-]*(detect|detected|detection|occupancy|presence|alarm|motion)?([._\s-]|$)|(^|[._\s-])(detect|detected|detection)[._\s-]*(person|people|human|animal|pet|dog|cat|vehicle|car|truck|bike|bicycle|motorbike|motorcycle|package|parcel|object)([._\s-]|$)/;

// HA Area sync filter only. Runtime triggering must respect whatever the user has
// intentionally left in Sensors or Doors & Windows unless that entity is ghosted.
const HA_DOOR_INCLUDE_RE = /(^|[._\s-])((garage[._\s-]*door)|(screen[._\s-]*door)|(roller[._\s-]*door)|(door[._\s-]*(sensor|contact))|(window[._\s-]*(sensor|contact))|gate|garage_door|door|window|opening|reed|contact)([._\s-]|$)/;
const HA_DOOR_EXCLUDE_RE = /(^|[._\s-])(battery|batt|charger|chargers|charging|charge|status|controller|physical[._\s-]*switch|switch|light|lights|motion|occupancy|presence|illuminance|lux|temperature|humidity|voltage|current|power|energy|rssi|lqi|linkquality|signal|tamper|problem|update)([._\s-]|$)/;

function haEntityDeviceClass(e) {
  return String(e?.device_class || e?.original_device_class || haStates[e?.entity_id]?.attributes?.device_class || '').toLowerCase();
}

function haEntityText(e) {
  const st = haStates[e?.entity_id];
  return [e?.entity_id, e?.name, e?.original_name, st?.attributes?.friendly_name, haEntityDeviceClass(e)]
    .filter(Boolean).join(' ').toLowerCase();
}

// Detections and alarms from cameras and hubs. A device named "Front Gate" or
// "Garage Door Cam" gives its detection sensors names like "Front Gate Person
// detected", which the door words above would otherwise claim.
const HA_DETECTION_RE = /(^|[._\s-])(detect|detected|detection|alarm|cry|bark|barking|glass|break|dark|siren|horn|speaking|smoke|occupancy|presence|motion|person|animal|vehicle|package|doorbell|ring)([._\s-]|$)/;
const HA_DETECTED_RE = /(^|[._\s-])(detected|detection)([._\s-]|$)/;

function isHADoorEntity(e) {
  const eid = String(e?.entity_id || '').toLowerCase();
  const dc = haEntityDeviceClass(e);
  const text = haEntityText(e);
  if (!eid.startsWith('binary_sensor.')) return false;
  if (HA_DOOR_CLASSES.has(dc)) return true;
  if (dc) return false;   // HA says it is something else (motion, sound, smoke ...)
  return HA_DOOR_INCLUDE_RE.test(text) && !HA_DOOR_EXCLUDE_RE.test(text) && !HA_DETECTION_RE.test(text);
}

const HA_AREA_FILTERS = {
  sensors: e => {
    const eid = String(e?.entity_id || '').toLowerCase();
    const dc = haEntityDeviceClass(e);
    const text = haEntityText(e);
    return eid.startsWith('binary_sensor.')
      && !eid.startsWith('binary_sensor.overwatch_')
      && !isHADoorEntity(e)
      && (HA_ZONE_SENSOR_CLASSES.has(dc) || HA_OBJECT_DETECTION_RE.test(text) || HA_DETECTED_RE.test(text));
  },
  cameras: e => String(e?.entity_id || '').startsWith('camera.'),
  lights: e => String(e?.entity_id || '').startsWith('light.'),
  sirens: e => String(e?.entity_id || '').startsWith('siren.'),
  doors: e => isHADoorEntity(e),
};

function haAreaEntitiesByKind(areaId, kind) {
  const filter = HA_AREA_FILTERS[kind];
  if (!filter) return [];
  return haEntitiesForArea(areaId).filter(filter).map(e => e.entity_id).filter(Boolean).sort((a,b)=>a.localeCompare(b, undefined, { sensitivity:'base', numeric:true }));
}

async function syncHAAreaZoneEntitiesFromRegistry() {
  if (!_haRegistry.loaded) return { changed: 0, added: 0 };
  let changed = 0;
  let added = 0;
  for (const zone of zones) {
    if (!zone?.ha_area_id) continue;
    const excluded = new Set((zone.ha_excluded_entities || []).map(String));
    let zoneChanged = false;
    for (const kind of ['sensors', 'cameras', 'lights', 'sirens']) {
      const current = new Set((zone[kind] || []).map(String).filter(Boolean));
      const candidates = haAreaEntitiesByKind(zone.ha_area_id, kind).filter(entityId => !excluded.has(entityId));
      for (const entityId of candidates) {
        if (current.has(entityId)) continue;
        current.add(entityId);
        zoneChanged = true;
        added++;
      }
      zone[kind] = [...current].sort((a,b)=>a.localeCompare(b, undefined, { sensitivity:'base', numeric:true }));
    }
    if (zoneChanged) {
      changed++;
      await saveZone(zone);
    }
  }
  if (changed) logEvent('ok', `HA area sync added ${added} entities across ${changed} zone${changed === 1 ? '' : 's'}.`, 'ha');
  return { changed, added };
}
let haMsgId = 1;
let haPendingCmds = {};
let mapLocked = localStorage.getItem('ow_map_locked') === 'true'; // prevent pan/zoom when true

// Client IP — injected by server.js into the HTML as a meta tag
const CLIENT_IP = document.querySelector('meta[name="ow-client-ip"]')?.content || '';

// Allowed IPs (config/arm_allowed_ips.json). The server decides whether this
// device may arm and disarm (/ow/auth/status) and enforces it on every call;
// the list itself is only loaded for admins, to edit it in Settings.
let _armAllowedIps = [];
let _canArmServer = false;
let _authStatus = null;

async function loadArmAllowedIps() {
  try {
    const s = await fetch(apiPath('ow/auth/status') + '?v=' + Date.now(), { cache: 'no-store' });
    if (s.ok) { _authStatus = await s.json(); _canArmServer = !!_authStatus.can_arm; }
  } catch { _canArmServer = false; }
  if (_authStatus?.role !== 'admin') { _armAllowedIps = []; return; }
  try {
    const r = await fetch(apiPath('ow/arm-allowed-ips') + '?v=' + Date.now());
    if (r.ok) { const d = await r.json(); _armAllowedIps = d.ips || []; }
  } catch { _armAllowedIps = []; }
}

async function saveArmAllowedIps(ipsArray) {
  _armAllowedIps = ipsArray;
  await fetch(apiPath('ow/arm-allowed-ips'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ips: ipsArray })
  });
  await loadArmAllowedIps();   // re-read this device's permission from the server
}

// Returns true if this device is allowed to arm/disarm zones (decided by the server)
function canArmDisarm() {
  return _canArmServer;
}
let haReconnectTimer = null;
let haReconnectDelay = 1000;   // exponential backoff: 1s→2s→4s→8s→30s max
let haSubscribedEntities = new Set();
let haRealtimeSessionId = 0;
let haLastRealtimeEventAt = 0;
let haLastFullStateFetchAt = 0;

function resetHARealtimeState(reason = "") {
  haSubscribedEntities.clear();
  haPendingCmds = {};
  haStates = {};
  haStatesLoaded = false;
  haRealtimeSessionId++;
  haLastRealtimeEventAt = 0;
  haLastFullStateFetchAt = 0;
  if (reason) console.log(`[HA-Overwatch] Reset HA realtime state: ${reason}`);
}


/* ─── MODULE LOADER ───────────────────────────────────────── */
async function loadModule(targetId, file) {
  const target = document.getElementById(targetId);
  if (!target) return;

  const urls = [
    `modules/${file}?v=${Date.now()}`,
    `${file}?v=${Date.now()}`,
  ];

  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) continue;
      const text = await res.text();
      // Detect HA ingress session expiry — HA frontend HTML served instead of our module
      if (text.includes("home-assistant") || text.includes("<!DOCTYPE html>")) {
        console.error("[HA-Overwatch] Ingress session expired — reloading...");
        setTimeout(() => window.location.reload(), 1500);
        return;
      }
      target.innerHTML = text;
      return;
    } catch {
      // try next
    }
  }

  console.error(`[HA-Overwatch] Failed to load module: ${file} (tried /modules and root)`);
}
