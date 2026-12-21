/* HA Overwatch: camera wall, part 1 of 4. Constants, state, URL helpers, which cameras are active, mosaic layout.
 * Parts share state through window.OW_CamInternal (CW). See README.md in this folder. */
(function () {
'use strict';
const CW = window.OW_CamInternal || (window.OW_CamInternal = {});

CW.camUseServerState = camUseServerState;
CW.camIsEnabled = camIsEnabled;
CW.camSetEnabled = camSetEnabled;
CW.waitForOW = waitForOW;
CW.camSnapshotUrl = camSnapshotUrl;
CW.isIngressBrowser = isIngressBrowser;
CW.tileEntityFor = tileEntityFor;
CW.friendlyName = friendlyName;
CW.camIsHidden = camIsHidden;
CW.visibleZoneCameras = visibleZoneCameras;
CW.getActiveCameras = getActiveCameras;
CW.computeGrid = computeGrid;

/* ================================================================
 * HA-Overwatch — cameras.js
 * Camera wall dashboard logic.
 * Reads shared state from window.OW (exported by app.js).
 * ================================================================ */

/* ── Constants ───────────────────────────────────────────────── */
CW.CAM_STORAGE_PREFIX    = 'ow_cam_';
CW.CAM_TOGGLE_PREFIX     = 'ow_cam_toggle_';   // per camera toggle
CW.CAM_ZONE_PREFIX       = 'ow_cam_zone_';     // per zone toggle
CW.CAM_GLOBAL_KEY        = 'ow_cam_global';    // global all-cameras toggle
CW.CAM_MODE_KEY          = 'ow_cam_source';    // 'server' | 'device' (defaults to 'server')

// Is this browser using server state (HA entities) or per-device localStorage?
// Camera toggle source: 'server' = HA switch entities, 'device' = localStorage
// Name-based slug — must match server.js nameSlug() in /ow/zones
function nameSlug(name) {
  return (name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

function camUseServerState() {
  return localStorage.getItem(CW.CAM_MODE_KEY) !== 'device';
}

// Read camera toggle state from HA switch entities or localStorage
// For zone/group/global: DERIVED from children (any camera off = parent off)
// This means zone/group toggles REFLECT child state rather than having independent state.
function camIsEnabled(type, key) {
  if (!camUseServerState()) {
    // Device mode — use localStorage
    if (type === 'camera') return localStorage.getItem(CW.CAM_TOGGLE_PREFIX + key) !== 'false';
    if (type === 'zone')   return localStorage.getItem(CW.CAM_ZONE_PREFIX   + key) !== 'false';
    return localStorage.getItem(CW.CAM_GLOBAL_KEY) !== 'false';
  }

  // Server mode — cameras read from HA switch entity state
  const haStates = window.OW?.haStates || {};

  if (type === 'camera') {
    const safe = key.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_');
    const st   = haStates[`switch.overwatch_camera_${safe}`];
    return st ? st.state !== 'off' : true;
  }

  // Zone: ON only if ALL cameras in the zone are ON (any off = zone off)
  if (type === 'zone') {
    const zones = window.OW?.zones || [];
    const zone  = zones.find(z => z.id === key || nameSlug(z.name) === key);
    if (!zone) return true;
    const cameras = visibleZoneCameras(zone);
    if (!cameras.length) return true;
    return cameras.every(camId => camIsEnabled('camera', camId));
  }

  // Group: ON only if ALL cameras in ALL member zones are ON
  if (type === 'camera_group' || type === 'group') {
    const zones  = window.OW?.zones  || [];
    const groups = window.OW?.groups || [];
    const group  = groups.find(g => g.id === key || nameSlug(g.name) === key);
    if (!group) return true;
    const memberZones = (group.zone_ids || [])
      .map(zid => zones.find(z => z.id === zid))
      .filter(z => z && visibleZoneCameras(z).length > 0);
    if (!memberZones.length) return true;
    return memberZones.every(z => camIsEnabled('zone', z.id));
  }

  // Global: read directly from HA switch — it is an independent master override,
  // not derived from children. Turning any camera off should not turn off the master.
  const st = haStates['switch.overwatch_camera_all'];
  return st ? st.state !== 'off' : true;
}

// Set camera/zone toggle — calls HA switch service or writes localStorage
async function camSetEnabled(type, key, state) {
  if (!camUseServerState()) {
    if (type === 'camera') localStorage.setItem(CW.CAM_TOGGLE_PREFIX + key, state ? 'true' : 'false');
    else if (type === 'zone') localStorage.setItem(CW.CAM_ZONE_PREFIX + key, state ? 'true' : 'false');
    else localStorage.setItem(CW.CAM_GLOBAL_KEY, state ? 'true' : 'false');
    return;
  }
  // Server mode — call HA switch service via app.js sendHA (shared id counter, no collision)
  if (!window.OW) return;

  // Resolve name slugs from OW.zones/groups — entity IDs use zone.name not zone.id
  const owZones  = window.OW.zones  || [];
  const owGroups = window.OW.groups || [];
  function zoneNameSlug(zid) {
    const z = owZones.find(z => z.id === zid);
    return z ? nameSlug(z.name) : nameSlug(zid);
  }
  function groupNameSlug(gid) {
    const g = owGroups.find(g => g.id === gid);
    return g ? nameSlug(g.name) : nameSlug(gid);
  }

  const entityMap = {
    'all':          'switch.overwatch_camera_all',
    'camera_all':   'switch.overwatch_camera_all',
    'camera_group': `switch.overwatch_camera_group_${groupNameSlug(key)}`,
    'camera_zone':  `switch.overwatch_camera_zone_${zoneNameSlug(key)}`,
    'zone':         `switch.overwatch_camera_zone_${zoneNameSlug(key)}`,
    'camera':       `switch.overwatch_camera_${key.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_')}`,
  };
  const entityId = entityMap[type];
  if (entityId) {
    const IS_DIRECT = !!document.querySelector('meta[name="ow-direct"]');
    if (IS_DIRECT) {
      // Direct Mode: no WebSocket — call HA via backend REST proxy
      fetch('ow/call-service', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: 'switch', service: state ? 'turn_on' : 'turn_off', entity_id: entityId }),
      }).catch(e => console.warn('[OW] camSetEnabled REST failed:', e.message));
    } else if (window.OW?.sendHA) {
      // Ingress/addon mode: use WebSocket via shared sendHA (preserves haMsgId counter)
      window.OW.sendHA({
        type: 'call_service',
        domain: 'switch', service: state ? 'turn_on' : 'turn_off',
        service_data: { entity_id: entityId },
      });
    }
  }
}

/* ── Module state ────────────────────────────────────────────── */
CW.camMode        = 'snapshot';   // snapshot-grid-v1.2: snapshot only
CW.camPinned      = new Set();    // Set of pinned camera entity ids
CW.camToggled     = {};           // { entityId: bool } — false = user disabled
CW.camZoneToggled = {};           // { zoneId: bool } — false = zone disabled on cam page
CW.camCooldowns   = {};           // { entityId: { until: timestamp, zoneId } }
CW.camFailCount   = {};           // { entityId: consecutiveFailures }
CW.camHidden      = new Set();    // cameras hidden due to persistent failure
CW.camLastTrigger = {};           // { entityId: timestamp }
CW.camLowResMap   = {};           // { highResId: lowResId }
CW.camMaxVisible  = 0;
CW.camSnapshotTimer = null;
CW.camLiveRecycleTimer = null;
CW.camStatusOpen  = localStorage.getItem('cam_status_open') !== 'false'; // default open, persisted
CW.camModalOpen   = false;
CW.camModalEntityId = null;
CW.camModalMode   = 'live';       // 'live' (HLS via modules/ow-camera-live.js) or 'snapshot'
CW.camModalLive   = null;         // live player handle for the pop-up, or null
CW.camTileLive  = new Map();    // entityId -> { handle, playing } for grid tiles playing live video
CW.camTileLiveFailed = new Map(); // entityId -> time it fell back to snapshots; retried after CAM_TILE_LIVE_RETRY_MS
CW.CAM_TILE_LIVE_RETRY_MS = 120000;
CW.CAM_TILE_LIVE_STAGGER_MS = 1500;  // gap between starting each tile's stream
CW.camTileLiveTimer = null;
CW.camStatusBody  = null;

/* ── Wait for OW to be ready ────────────────────────────────── */
function waitForOW(cb, attempts = 0) {
  if (window.OW && window.OW.zones !== undefined) { cb(); return; }
  if (attempts > 50) { console.error('[CAM] window.OW never ready'); return; }
  setTimeout(() => waitForOW(cb, attempts + 1), 100);
}

/* ── Snapshot-grid-v1.2 URL helpers ─────────────────────────── */
function camSnapshotUrl(entityId) {
  const id = encodeURIComponent(entityId || 'camera');
  const cb = `?_=${Date.now()}`;
  if (window.OW?.apiPath) return window.OW.apiPath(`ow/snap-cache/${id}`) + cb;
  return `ow/snap-cache/${id}${cb}`;
}

function isIngressBrowser() {
  return window.location.pathname.includes('/api/hassio_ingress/');
}

// Compatibility only: live video is modules/ow-camera-live.js (see syncTileLive).

function camStreamUrl(entityId) {
  return camSnapshotUrl(entityId);
}

/* ── Tile entity resolution ──────────────────────────────────── */
function tileEntityFor(highResId) {
  // Per-client choice: ow_cam_always_high_res=true forces high-res on this browser only.
  // Otherwise this browser uses camLowResMap for low-res tile entities.
  if (localStorage.getItem('ow_cam_always_high_res') === 'true') return highResId;
  const resolved = CW.camLowResMap[highResId] || highResId;
  if (resolved !== highResId) console.log(`[CAM] Low-res: ${highResId} → ${resolved}`);
  return resolved;
}

function friendlyName(entityId) {
  const st = window.OW.haStates[entityId];
  return st?.attributes?.friendly_name || entityId.split('.').pop().replace(/_/g, ' ');
}

function camIsHidden(entityId) { return !!window.OW?.isEntityGhosted?.(entityId); }
function visibleZoneCameras(zone) { return (zone?.cameras || []).filter(id => !camIsHidden(id)); }

/* ── Compute active cameras ─────────────────────────────────── */
function zoneCameraTriggered(zone) {
  const OW = window.OW;
  if (!zone || !OW) return false;
  if (typeof OW.zoneActiveTriggerEntity === 'function') return !!OW.zoneActiveTriggerEntity(zone);
  return (zone.sensors || []).some(OW.isEntityTriggered);
}

function getActiveCameras() {
  const OW    = window.OW;
  const zones = OW.zones;
  const now   = Date.now();
  const cfg   = OW.uiConfig;

  CW.camMaxVisible = parseInt(cfg.cam_max_visible) || 0;
  // Do NOT reset camLowResMap or camPinned here — both are loaded once at init
  // and updated by their own handlers. Resetting from uiConfig overwrites saved values.

  const cooldownMs = (parseInt(localStorage.getItem("ow_cam_cooldown") || cfg.cam_cooldown) || 30) * 1000;
  const failHideMs = (parseInt(cfg.cam_fail_hide_seconds) || 5) * 1000;

  // Global toggle — server or device mode
  const globalOn = camIsEnabled('global', 'all');
  if (!globalOn) return [];

  // Floor filter — when enabled, only show cameras whose zones are on the active floor
  const camFloorOnly  = localStorage.getItem('ow_cam_floor_only') === 'true';
  const activeFloorId = OW.activeFloorId;
  const allFloors     = OW.floors || [];
  const isFirstFloor  = !activeFloorId || allFloors.length === 0 || allFloors[0]?.id === activeFloorId;

  const cameraSet = new Map();

  zones.forEach(zone => {
    // Floor filter — skip zones not on active floor
    if (camFloorOnly && allFloors.length > 1) {
      const zFloor = zone.floor_id;
      if (zFloor && zFloor !== activeFloorId) return;
      if (!zFloor && !isFirstFloor) return;
    }

    const zoneOn   = camIsEnabled('zone', zone.id);
    if (!zoneOn) return;

    // Setting: hide cameras from zones that are alarm-disarmed
    if (localStorage.getItem('ow_hide_disarmed_cams') === 'true') {
      const haStates = OW.haStates || {};
      const slug = zone.name ? zone.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') : '';
      const alarmSt = haStates[`switch.overwatch_zone_${slug}`];
      // If entity exists and is off → zone is alarm-disarmed → skip cameras
      if (alarmSt && alarmSt.state === 'off') return;
    }

    const triggered = zoneCameraTriggered(zone);
    const cameras   = visibleZoneCameras(zone);
    if (!cameras.length) return;

    cameras.forEach(entityId => {
      const camOn = camIsEnabled('camera', entityId);
      if (!camOn) return;
      if (CW.camHidden.has(entityId)) return;

      if (triggered) {
        const until = now + cooldownMs;
        CW.camCooldowns[entityId] = { until, zoneId: zone.id };
        CW.camLastTrigger[entityId] = now;
        cameraSet.set(entityId, { lastTrigger: now, fromZone: zone.id });
      } else if (CW.camCooldowns[entityId] && CW.camCooldowns[entityId].until > now) {
        const lt = CW.camLastTrigger[entityId] || 0;
        cameraSet.set(entityId, { lastTrigger: lt, fromZone: zone.id });
      }
    });
  });

  // Pinned cameras
  const hideDisarmedCams = localStorage.getItem('ow_hide_disarmed_cams') === 'true';
  CW.camPinned.forEach(entityId => {
    const camOn = camIsEnabled('camera', entityId);
    if (!camOn) return;
    if (camIsHidden(entityId)) return;
    if (CW.camHidden.has(entityId)) return;
    // If hide-disarmed-cams is on, skip pinned cameras from disarmed zones
    if (hideDisarmedCams) {
      const ownerZone = zones.find(z => (z.cameras || []).includes(entityId));
      if (ownerZone && !camIsEnabled('zone', ownerZone.id)) return;
    }
    if (!cameraSet.has(entityId)) {
      cameraSet.set(entityId, { lastTrigger: 0, fromZone: null, pinned: true });
    }
  });

  // Sort
  const sortOrder = cfg.cam_sort_order || 'recent_first';
  let list = [...cameraSet.entries()].map(([id, meta]) => ({ id, ...meta }));
  list.sort((a, b) => sortOrder === 'recent_first'
    ? b.lastTrigger - a.lastTrigger
    : a.lastTrigger - b.lastTrigger
  );

  // Apply max visible limit
  if (CW.camMaxVisible > 0) list = list.slice(0, CW.camMaxVisible);

  return list;
}

/* ── Mosaic layout ───────────────────────────────────────────── */
function computeGrid(n) {
  if (n <= 0) return { cols: 1, rows: 1 };
  if (n === 1) return { cols: 1, rows: 1 };
  if (n === 2) return { cols: 2, rows: 1 };
  if (n === 3) return { cols: 2, rows: 2 };
  if (n === 4) return { cols: 2, rows: 2 };
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  return { cols, rows };
}
})();
