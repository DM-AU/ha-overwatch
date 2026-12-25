/* HA Overwatch: camera wall, part 1 of 4. Constants, state, URL helpers, which cameras are active, mosaic layout.
 * Parts share state through window.OW_CamInternal (CW). See README.md in this folder. */
(function () {
'use strict';
const CW = window.OW_CamInternal || (window.OW_CamInternal = {});

CW.camUseServerState = camUseServerState;
CW.camIsEnabled = camIsEnabled;
CW.camSetEnabled = camSetEnabled;
CW.camSwitchedOn = camSwitchedOn;
CW.waitForOW = waitForOW;
CW.camSnapshotUrl = camSnapshotUrl;
CW.isIngressBrowser = isIngressBrowser;
CW.tileEntityFor = tileEntityFor;
CW.streamEntityFor = streamEntityFor;
CW.viewOf = viewOf;
CW.friendlyName = friendlyName;
CW.cleanCameraName = cleanCameraName;
CW.camQuality = camQuality;
CW.oneChannelPerCamera = oneChannelPerCamera;
CW.channelsByCamera = channelsByCamera;
CW.camIsHidden = camIsHidden;
CW.visibleZoneCameras = visibleZoneCameras;
CW.getActiveCameras = getActiveCameras;
CW.computeGrid = computeGrid;
CW.computeFitLayout = computeFitLayout;
CW.camAspect = camAspect;
CW.noteCamAspect = noteCamAspect;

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

// A camera's own switch decides (D-042). The all, group and zone switches are commands to their cameras;
// only a pinned camera in no zone, which they do not reach, also follows the "all cameras" switch.
function camSwitchedOn(entityId) {
  if (!camIsEnabled('camera', entityId)) return false;
  return (window.OW?.zones || []).some(z => (z.cameras || []).includes(entityId)) || camIsEnabled('global', 'all');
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
CW.camModalOpen   = false;
CW.camModalEntityId = null;
CW.camModalMode   = 'live';       // 'live' (HLS via modules/ow-camera-live.js) or 'snapshot'
CW.camModalLive   = null;         // live player handle for the pop-up, or null
CW.camTileLive  = new Map();    // entityId -> { handle, playing } for grid tiles playing live video
CW.camTileLiveFailed = new Map(); // entityId -> time it fell back to snapshots; retried after CAM_TILE_LIVE_RETRY_MS
CW.CAM_TILE_LIVE_RETRY_MS = 120000;
CW.CAM_TILE_LIVE_STAGGER_MS = 1500;  // gap between starting each tile's stream
CW.camTileLiveTimer = null;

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
function tileEntityFor(id) { return streamEntityFor(lowOrHighFor(id)); }

/* A camera merged from several integrations (D-091): its other copy takes over while the chosen one is offline or has no live video.
 * viewOf: the camera that is shown for it, when somebody pinned another copy. */
function streamEntityFor(id) { return window.OW?.cameraMerges?.live(id) || id; }
function viewOf(id) { return window.OW?.cameraMerges?.ofCamera(id)?.view.camera || id; }

function lowOrHighFor(highResId) {
  // Per-client choice: ow_cam_always_high_res=true forces high-res on this browser only.
  // Otherwise this browser uses camLowResMap for low-res tile entities.
  if (localStorage.getItem('ow_cam_always_high_res') === 'true') return highResId;
  const low = CW.camLowResMap[highResId];
  if (!low) return highResId;
  // A mapped low-res camera that Home Assistant does not have (for example a
  // disabled "low resolution channel" entity) or reports unavailable would
  // only show an error: use the main camera instead.
  const states = window.OW?.haStates || {};
  // (Only judged once the main camera's state is known, i.e. states have loaded.)
  if (states[highResId] && (!states[low] || states[low].state === 'unavailable')) return highResId;
  return low;
}

/* A camera's display name without the stream suffix many integrations add
 * ("Front Entry High resolution channel" -> "Front Entry"), so a tile showing
 * the low-res stream is not labelled "High resolution". */
const CAM_STREAM_SUFFIX = /[\s_\-–(]*\b(high|medium|low|main|sub)[\s_-]*(res(olution)?|quality|stream)?[\s_-]*(channel|stream)?\)?\s*$/i;
function cleanCameraName(name) {
  const cleaned = String(name || '').replace(CAM_STREAM_SUFFIX, '').trim();
  return cleaned || String(name || '');
}
function friendlyName(entityId) {
  const merged = window.OW.cameraMerges?.nameOf(entityId);
  if (merged) return merged;
  const st = window.OW.haStates[entityId];
  return cleanCameraName(st?.attributes?.friendly_name || entityId.split('.').pop().replace(/_/g, ' '));
}

const rawCameraName = id => window.OW?.haStates?.[id]?.attributes?.friendly_name || id.split('.').pop().replace(/_/g, ' ');

// Which channel of its camera an entity is, by its name: 'high', 'medium', 'low', 'main', 'sub' or '' (not said).
function cameraChannel(entityId) {
  return (rawCameraName(entityId).match(CAM_STREAM_SUFFIX)?.[1] || '').toLowerCase();
}

// 'SD' for a camera's low-res version (chosen in the Zone Editor, or named so), else 'HD'.
function camQuality(entityId) {
  const chosen = Object.entries(CW.camLowResMap).some(([main, low]) => low === entityId && main !== entityId);
  return chosen || ['low', 'sub', 'medium'].includes(cameraChannel(entityId)) ? 'SD' : 'HD';
}

/* Home Assistant can have one camera entity for each channel of a camera. channelsByCamera(ids) returns
 * a list for each camera with its channels among the ids, the one to show first: the best that is
 * available. Channels belong together when one is the other's low-res version, or when they have the
 * same name apart from the channel. When in doubt they stay apart: a camera listed twice is better
 * than one that is missing. This runs on every camera update, so names are worked out once per id. */
const CHANNEL_RANK = { high: 0, main: 1, '': 1, medium: 2, sub: 3, low: 3 };
let camDeviceIds = new Map(), camDeviceSource = null;   // camera -> device id, redone when the registry is read again
function cameraDeviceId(id) {
  const entities = typeof _haRegistry === 'undefined' ? null : _haRegistry.entities;
  if (entities !== camDeviceSource) {
    camDeviceSource = entities;
    camDeviceIds = new Map((entities || []).filter(e => e.entity_id.startsWith('camera.')).map(e => [e.entity_id, e.device_id]));
  }
  return camDeviceIds.get(id);
}
function sameCamera(a, b) {
  if (a.lowRes === b.id || b.lowRes === a.id) return true;
  if (a.device && b.device && a.device !== b.device) return false;
  if (a.name !== b.name || a.channel === b.channel) return false;
  // "Gate Main" and "Gate" can be two cameras: without the device, only a name that says "channel" or the like will do.
  return (!!a.device && a.device === b.device) || (a.clear && b.clear);
}
function channelsByCamera(ids) {
  const cameras = [];
  for (const id of new Set(ids)) {
    const channel = cameraChannel(id), state = window.OW.haStates[id]?.state;
    const cam = {
      id, channel, name: friendlyName(id).toLowerCase(), device: cameraDeviceId(id), lowRes: CW.camLowResMap[id],
      clear: !channel || /(res|resolution|quality|stream|channel)\)?\s*$/i.test(rawCameraName(id)),
      rank: (state && state !== 'unavailable' ? 0 : 10) + (camQuality(id) === 'SD' ? 5 : 0) + CHANNEL_RANK[channel],
    };
    const camera = cameras.find(c => c.some(other => sameCamera(cam, other)));
    if (camera) camera.push(cam); else cameras.push([cam]);
  }
  return cameras.map(c => c.sort((a, b) => a.rank - b.rank).map(cam => cam.id));
}
function oneChannelPerCamera(ids) { return channelsByCamera(ids).map(c => c[0]); }

// The grid shows a camera once, whichever of its channels triggered. Channels that somebody pinned all stay.
function oneTilePerCamera(cameraSet) {
  const shown = new Map();
  channelsByCamera([...cameraSet.keys()]).forEach(channels => {
    const pinned = channels.filter(id => cameraSet.get(id).pinned);
    const seen = channels.map(id => cameraSet.get(id));
    const cause = seen.find(m => m.triggered) || seen.find(m => m.fromZone);
    (pinned.length ? pinned : channels.slice(0, 1)).forEach(id => {
      const meta = cameraSet.get(id);
      shown.set(id, cause && !meta.triggered ? { ...cause, ...(meta.pinned && { pinned: true }) } : meta);
    });
  });
  return shown;
}

function camIsHidden(entityId) { return !!window.OW?.isEntityGhosted?.(entityId); }
function visibleZoneCameras(zone) { return (zone?.cameras || []).filter(id => !camIsHidden(id)); }

// A camera turned off in one zone only (#20): that zone does not show it, its other zones still
// do. Kept with the zone (`cameras_off`), so every dashboard agrees. The camera's own switch
// still turns it off everywhere (D-042).
function camZoneOff(zone, camId) { return !!zone && (zone.cameras_off || []).includes(camId); }
CW.camZoneOff = camZoneOff;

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

  // Floor filter — when enabled, only show cameras whose zones are on the active floor
  const camFloorOnly  = localStorage.getItem('ow_cam_floor_only') === 'true';
  const activeFloorId = OW.activeFloorId;
  const allFloors     = OW.floors || [];
  const isFirstFloor  = !activeFloorId || allFloors.length === 0 || allFloors[0]?.id === activeFloorId;

  const cameraSet = new Map();
  CW.camPinned.forEach(id => { if (viewOf(id) !== id) { CW.camPinned.delete(id); CW.camPinned.add(viewOf(id)); } });

  zones.forEach(zone => {
    // Floor filter — skip zones not on active floor
    if (camFloorOnly && allFloors.length > 1) {
      const zFloor = zone.floor_id;
      if (zFloor && zFloor !== activeFloorId) return;
      if (!zFloor && !isFirstFloor) return;
    }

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
      if (!camSwitchedOn(entityId)) return;
      if (CW.camHidden.has(entityId)) return;
      if (camZoneOff(zone, entityId)) return;

      if (triggered) {
        // Detection time is when this showing of the camera began (#109): a zone that stays
        // triggered, or triggers again within the cooldown, keeps its place in the order.
        const cd = CW.camCooldowns[entityId];
        if (!(cd && cd.until > now && CW.camLastTrigger[entityId])) CW.camLastTrigger[entityId] = now;
        CW.camCooldowns[entityId] = { until: now + cooldownMs, zoneId: zone.id };
        const prev = cameraSet.get(entityId);
        if (!prev || !prev.triggered) cameraSet.set(entityId, { lastTrigger: CW.camLastTrigger[entityId], fromZone: zone.id, triggered: true });
      } else if (!cameraSet.has(entityId) && CW.camCooldowns[entityId] && CW.camCooldowns[entityId].until > now) {
        const lt = CW.camLastTrigger[entityId] || 0;
        cameraSet.set(entityId, { lastTrigger: lt, fromZone: CW.camCooldowns[entityId].zoneId || zone.id });
      }
    });
  });

  // Pinned cameras (a pinned camera that is also triggered keeps its detection time)
  CW.camPinned.forEach(entityId => {
    if (!camSwitchedOn(entityId)) return;
    if (camIsHidden(entityId)) return;
    if (CW.camHidden.has(entityId)) return;
    const prev = cameraSet.get(entityId);
    cameraSet.set(entityId, prev ? { ...prev, pinned: true } : { lastTrigger: 0, fromZone: null, pinned: true });
  });

  // Sort (#109, D-052): pinned first, then by this device's Camera order setting.
  let list = [...oneTilePerCamera(cameraSet).entries()].map(([id, meta]) => ({ id, ...meta }));
  list = orderCameras(list, {
    mode: camOrderMode(), zones, groups: OW.groups || [], floors: allFloors, pinned: [...CW.camPinned],
  });

  // Apply max visible limit
  if (CW.camMaxVisible > 0) list = list.slice(0, CW.camMaxVisible);

  return list;
}

/* ── Camera order (#109, D-052) ─────────────────────────────────
 * Pinned cameras come first, then the rest; each part is ordered by the mode:
 *  - earliest_first: by detection time, earliest first (default)
 *  - recent_first:   by detection time, latest first (the old order)
 *  - zone_detection: grouped by floor, then zone group, then zone; floors and groups
 *                    that detected first go first, and inside a group zones and
 *                    cameras follow their grid order numbers
 *  - zone_preference: grouped the same way, but the numbers (and the floor list
 *                    order) decide everywhere; detection time only breaks ties
 * Grid order numbers live with the zone data, so they are the same on every dashboard:
 * a zone's `grid_order` and `camera_order` (per camera in that zone), a group's
 * `grid_order`, and the floors' order in the floor list. Lower is further left.
 * Numbers may repeat and have no limit; a missing number sorts after every number.
 * Ties fall to the next rule, then to detection time, then name, so the order is
 * stable. A camera in several zones always belongs to one of them, whichever
 * zone triggers it: the zone giving it the lowest Order number, else the first
 * zone in the zone list that has it. Cameras that triggered at
 * the same moment (a zone's cameras do) always line up by their numbers. */
const CAM_ORDER_MODES = ['earliest_first', 'recent_first', 'zone_detection', 'zone_preference'];
function camOrderMode() {
  const own = localStorage.getItem('ow_cam_order');
  if (CAM_ORDER_MODES.includes(own)) return own;
  // ui.yaml's cam_sort_order had no setting before and "recent_first" was only the old default
  // written back on save, so it does not count; the default is now earliest first.
  const m = window.OW?.uiConfig?.cam_sort_order;
  return CAM_ORDER_MODES.includes(m) && m !== 'recent_first' ? m : 'earliest_first';
}

function _camNum(v) {
  if (v === '' || v == null) return Infinity;
  const n = Number(v);
  return Number.isFinite(n) ? n : Infinity;
}

function orderCameras(list, { mode = 'earliest_first', zones = [], groups = [], floors = [], pinned = [] } = {}) {
  const floorIdx = new Map(floors.map((f, i) => [f.id, i]));
  const groupOfZone = new Map();
  groups.forEach(g => (g.zone_ids || []).forEach(zid => { if (!groupOfZone.has(zid)) groupOfZone.set(zid, g); }));
  const name = x => String(x?.name || x?.id || '').toLowerCase();

  const info = list.map(cam => {
    // A camera's home zone is fixed by the zone data, never by which zone triggered it, so a
    // camera in several zones keeps one place while zones start and clear around it.
    const homes = zones.filter(z => (z.cameras || []).includes(cam.id));
    let zone = homes[0] || null, camPref = Infinity;
    homes.forEach(z => { const n = _camNum(z.camera_order?.[cam.id]); if (n < camPref) { camPref = n; zone = z; } });
    const group = zone ? groupOfZone.get(zone.id) || null : null;
    return {
      cam, t: cam.lastTrigger > 0 ? cam.lastTrigger : Infinity,
      floorKey: zone ? (zone.floor_id || floors[0]?.id || '') : '~',
      floorPref: zone ? (floorIdx.has(zone.floor_id) ? floorIdx.get(zone.floor_id) : 0) : Infinity,
      groupKey: group ? 'g:' + group.id : zone ? 'z:' + zone.id : '~',
      groupPref: group ? _camNum(group.grid_order) : _camNum(zone?.grid_order),
      groupName: group ? name(group) : name(zone),
      zoneKey: zone ? zone.id : '~', zonePref: _camNum(zone?.grid_order), zoneName: name(zone),
      camPref, camName: String(cam.id),
    };
  });

  // Earliest detection of each floor, group and zone, within the pinned and unpinned parts.
  const first = new Map();
  const note = (k, t) => { if (!(first.get(k) <= t)) first.set(k, t); };
  info.forEach(i => {
    const p = i.cam.pinned ? 'p|' : 'u|';
    note(p + 'f' + i.floorKey, i.t); note(p + 'g' + i.groupKey, i.t); note(p + 'z' + i.zoneKey, i.t);
  });
  const ft = (i, lvl, key) => first.get((i.cam.pinned ? 'p|' : 'u|') + lvl + key);

  const cmpNum = (a, b) => (a === b ? 0 : a < b ? -1 : 1);
  const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const pinIdx = id => { const k = pinned.indexOf(id); return k < 0 ? Infinity : k; };
  const tail = (a, b) => cmpNum(a.zonePref, b.zonePref) || cmpNum(ft(a, 'z', a.zoneKey), ft(b, 'z', b.zoneKey))
    || cmpStr(a.zoneName, b.zoneName) || cmpStr(a.zoneKey, b.zoneKey)
    || cmpNum(a.camPref, b.camPref) || cmpNum(a.t, b.t) || cmpStr(a.camName, b.camName);

  const byMode = {
    earliest_first: (a, b) => cmpNum(a.t, b.t) || tail(a, b),
    recent_first: (a, b) => cmpNum(b.t === Infinity ? -1 : b.t, a.t === Infinity ? -1 : a.t) || tail(a, b),
    zone_detection: (a, b) =>
      cmpNum(ft(a, 'f', a.floorKey), ft(b, 'f', b.floorKey)) || cmpNum(a.floorPref, b.floorPref) || cmpStr(a.floorKey, b.floorKey)
      || cmpNum(ft(a, 'g', a.groupKey), ft(b, 'g', b.groupKey)) || cmpNum(a.groupPref, b.groupPref)
      || cmpStr(a.groupName, b.groupName) || cmpStr(a.groupKey, b.groupKey) || tail(a, b),
    zone_preference: (a, b) =>
      cmpNum(a.floorPref, b.floorPref) || cmpNum(ft(a, 'f', a.floorKey), ft(b, 'f', b.floorKey)) || cmpStr(a.floorKey, b.floorKey)
      || cmpNum(a.groupPref, b.groupPref) || cmpNum(ft(a, 'g', a.groupKey), ft(b, 'g', b.groupKey))
      || cmpStr(a.groupName, b.groupName) || cmpStr(a.groupKey, b.groupKey) || tail(a, b),
  };
  const cmp = byMode[mode] || byMode.earliest_first;
  const zoneMode = mode === 'zone_detection' || mode === 'zone_preference';
  info.sort((a, b) => {
    if (!!a.cam.pinned !== !!b.cam.pinned) return a.cam.pinned ? -1 : 1;
    // Pinned cameras keep the order they were pinned in, unless cameras are arranged by zone.
    if (a.cam.pinned && !zoneMode) return cmpNum(pinIdx(a.cam.id), pinIdx(b.cam.id));
    return cmp(a, b);
  });
  return info.map(i => i.cam);
}
CW.orderCameras = orderCameras;
CW.camOrderMode = camOrderMode;
CW.CAM_ORDER_MODES = CAM_ORDER_MODES;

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

/* ── Fit-to-shape layout (#53) ─────────────────────────────────
 * Each camera keeps its own shape: tiles sit in rows, every tile in a row
 * has the same height and a width that follows its aspect ratio, so a
 * portrait camera takes a narrow tile and a 180-degree camera a wide one.
 * Cameras keep their order. Every way of breaking the list into rows is
 * tried (a greedy split above 14 cameras) and the one with the largest
 * product of tile areas wins: that rewards using the screen but keeps tiles
 * fairly even, so one camera does not grow huge while the rest shrink. Shapes are learned from loaded snapshots and video and
 * kept per device in localStorage, so the layout is right from the start
 * next time. */
const CAM_ASPECT_KEY = 'ow_cam_aspects';
const CAM_DEFAULT_ASPECT = 16 / 9;
let camAspects = null;

function camAspect(entityId) {
  if (!camAspects) {
    try { camAspects = JSON.parse(localStorage.getItem(CAM_ASPECT_KEY) || '{}') || {}; } catch (e) { camAspects = {}; }
  }
  const a = Number(camAspects[entityId]);
  return a > 0 ? a : CAM_DEFAULT_ASPECT;
}

/* Records a camera's shape from a loaded image or video. Returns true when it
 * changed enough (over 3%) that the grid should be laid out again. */
function noteCamAspect(entityId, w, h) {
  if (!entityId || !(w > 16) || !(h > 16)) return false;
  const a = w / h;
  if (a < 0.2 || a > 8) return false;
  const old = camAspect(entityId);
  if (Math.abs(a - old) / old < 0.03 && entityId in camAspects) return false;
  camAspects[entityId] = Math.round(a * 1000) / 1000;
  try { localStorage.setItem(CAM_ASPECT_KEY, JSON.stringify(camAspects)); } catch (e) { /* storage full: keep in memory */ }
  return Math.abs(a - old) / old >= 0.03;
}

/* aspects: width/height per camera in display order; W, H: the space; gap: px.
 * Returns [{ x, y, w, h }] in the same order. */
function computeFitLayout(aspects, W, H, gap) {
  const n = aspects.length;
  if (!n || W <= 0 || H <= 0) return [];
  const score = (rows) => {
    // rows: array of [start, end) index pairs
    let sumH = 0, area = 0;  // area: sum of log(tile area), constant terms dropped
    const hs = rows.map(([a, b]) => {
      let S = 0; for (let i = a; i < b; i++) S += aspects[i];
      const h = (W - gap * (b - a - 1)) / S;
      sumH += h;
      return { h, S };
    });
    const avail = H - gap * (rows.length - 1);
    if (avail <= 0) return { area: -Infinity };
    const s = Math.min(1, avail / sumH);
    rows.forEach(([a, b], i) => { area += 2 * (b - a) * Math.log(hs[i].h * s); });
    return { area, s, hs };
  };
  const rowsFromMask = (mask) => {
    const rows = []; let start = 0;
    for (let i = 1; i < n; i++) if (mask & (1 << (i - 1))) { rows.push([start, i]); start = i; }
    rows.push([start, n]);
    return rows;
  };
  const candidates = [];
  if (n <= 14) {
    for (let mask = 0; mask < (1 << (n - 1)); mask++) candidates.push(rowsFromMask(mask));
  } else {
    const total = aspects.reduce((t, a) => t + a, 0);
    for (let k = 1; k <= n; k++) {
      const rows = []; let start = 0, acc = 0;
      for (let i = 0; i < n; i++) {
        acc += aspects[i];
        const left = n - i - 1, rowsLeft = k - rows.length - 1;
        if (rowsLeft > 0 && left >= rowsLeft && (acc >= total * (rows.length + 1) / k)) { rows.push([start, i + 1]); start = i + 1; }
      }
      rows.push([start, n]);
      candidates.push(rows);
    }
  }
  let best = null, bestRows = null;
  candidates.forEach(rows => {
    const r = score(rows);
    if (r.area > -Infinity && (!best || r.area > best.area + 1e-6)) { best = r; bestRows = rows; }
  });
  if (!best) return aspects.map(() => ({ x: 0, y: 0, w: W, h: H / n }));
  const out = new Array(n);
  const totalH = best.hs.reduce((t, r) => t + r.h * best.s, 0) + gap * (bestRows.length - 1);
  let y = Math.max(0, (H - totalH) / 2);
  bestRows.forEach(([a, b], ri) => {
    const h = best.hs[ri].h * best.s;
    const rowW = h * best.hs[ri].S + gap * (b - a - 1);
    let x = Math.max(0, (W - rowW) / 2);
    for (let i = a; i < b; i++) {
      const w = h * aspects[i];
      out[i] = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
      x += w + gap;
    }
    y += h + gap;
  });
  return out;
}
})();
