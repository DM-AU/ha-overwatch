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

const http    = require("http");
const fs      = require("fs");
const path    = require("path");
const https   = require("https");
const net     = require("net");
const { URL } = require("url");
const { createHAConnection } = require("./server-modules/ha-connection");
const { createCameraStreams } = require("./server-modules/camera-stream");

const PORT     = parseInt(process.argv[2] || process.env.PORT || "8099", 10);
const APP_DIR  = __dirname;                          // static files (app.js, style.css, …)
const DATA_DIR = process.argv[3] || __dirname;       // persistent data (config, zones, img)
const SERVER_BUILD_ID = Date.now();                  // unique per server start — triggers client reload
let dataVersion = Date.now();                        // bumped on every data write — triggers client data refresh
function bumpDataVersion() { dataVersion = Date.now(); }

/* ─── ACCESS CONTROL (server-modules/auth.js) ─────────────────────── */
const { createAuth, ipAllowed } = require("./server-modules/auth");
const { createAutomationsFileReader } = require("./server-modules/ha-automations-file");
const IS_ADDON = !!process.env.SUPERVISOR_TOKEN;
const auth = createAuth({
  dataDir: DATA_DIR,
  isAddon: IS_ADDON,
  // Standalone (development) only: treat this machine as admin. Set
  // OW_LOOPBACK_ADMIN=0 to test pairing locally.
  loopbackAdmin: process.env.OW_LOOPBACK_ADMIN !== "0",
});

/* ─── MIME TYPES ──────────────────────────────────────────── */
const MIME = {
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
  const abs = path.resolve(DATA_DIR, rel);
  if (!abs.startsWith(path.resolve(DATA_DIR))) throw new Error("Path traversal denied");
  return abs;
}

/* ─── CONFIG ──────────────────────────────────────────────── */
function loadConfig() {
  try {
    const text = fs.readFileSync(path.join(DATA_DIR, "config", "ui.yaml"), "utf8");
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

/* ─── ZONES ───────────────────────────────────────────────── */
function loadZones() {
  try {
    const idxPath = path.join(DATA_DIR, "config", "zones", "index.json");
    const index   = JSON.parse(fs.readFileSync(idxPath, "utf8"));
    return index
      .filter(f => !f.startsWith("group_") && f.endsWith(".yaml"))
      .map(filename => {
        try {
          const text = fs.readFileSync(path.join(DATA_DIR, "config", "zones", filename), "utf8");
          return parseZoneYaml(text);
        } catch { return null; }
      }).filter(z => z && z.id && !z.id.startsWith("grp_"));
  } catch { return []; }
}

function parseZoneYaml(text) {
  const z = {
    enabled: true,
    sensors: [],
    cameras: [],
    lights: [],
    sirens: [],
    ha_excluded_entities: [],
  };

  // Zone files have existed across several dashboard versions. Accept both the
  // original scalar-list format and the object/inline-list forms produced by
  // newer or manually edited files. In particular, do not silently discard a
  // second sensor stored as "- entity_id: binary_sensor...".
  const sectionAliases = {
    sensors: "sensors",
    sensor_ids: "sensors",
    binary_sensors: "sensors",
    doors: "sensors",
    windows: "sensors",
    cameras: "cameras",
    camera_ids: "cameras",
    lights: "lights",
    light_ids: "lights",
    sirens: "sirens",
    siren_ids: "sirens",
    ha_excluded_entities: "ha_excluded_entities",
  };
  const listSections = new Set(Object.keys(sectionAliases));
  let section = "";

  function cleanScalar(value) {
    let v = String(value == null ? "" : value).trim();
    // Strip an unquoted YAML comment and surrounding quotes/comma.
    if (!/^['"]/.test(v)) v = v.replace(/\s+#.*$/, "").trim();
    v = v.replace(/,$/, "").trim();
    if ((v.startsWith('"') && v.endsWith('"')) ||
        (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    return v.trim();
  }

  function add(sectionName, value) {
    const target = sectionAliases[sectionName] || sectionName;
    if (!Array.isArray(z[target])) return;
    const entityId = cleanScalar(value);
    if (!entityId || !entityId.includes(".")) return;
    if (!z[target].includes(entityId)) z[target].push(entityId);
  }

  function addInlineList(sectionName, rawValue) {
    const raw = String(rawValue || "").trim();
    if (!raw.startsWith("[") || !raw.endsWith("]")) return false;
    const inner = raw.slice(1, -1);
    // Entity IDs cannot contain commas, so a small CSV-style split is safe here.
    inner.split(",").forEach(item => add(sectionName, item));
    return true;
  }

  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const header = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (header && listSections.has(header[1])) {
      section = header[1];
      if (header[2]) addInlineList(section, header[2]);
      continue;
    }
    if (line === "points:") { section = "points"; continue; }

    if (line.startsWith("- ") && section && section !== "points") {
      const item = line.slice(2).trim();
      // Support object list items used by some zone writers:
      //   - entity_id: binary_sensor.shed_door
      //   - id: binary_sensor.shed_door
      const objectItem = item.match(/^(?:entity_id|entity|id|value):\s*(.+)$/i);
      add(section, objectItem ? objectItem[1] : item);
      continue;
    }

    // Support an indented object property following a bare dash.
    if (section && section !== "points") {
      const objectProperty = line.match(/^(?:entity_id|entity|id|value):\s*(.+)$/i);
      if (objectProperty) {
        add(section, objectProperty[1]);
        continue;
      }
    }

    if (!header) continue;
    section = "";
    const key = header[1];
    const val = cleanScalar(header[2]);
    if      (key === "id")       z.id       = val;
    else if (key === "name")     z.name     = val;
    else if (key === "enabled")  z.enabled  = val.toLowerCase() !== "false";
    else if (key === "floor_id") z.floor_id = val;
  }

  const excluded = new Set((z.ha_excluded_entities || []).map(String));
  for (const key of ["sensors", "cameras", "lights", "sirens"]) {
    z[key] = [...new Set((z[key] || []).map(String))]
      .filter(entityId => entityId && !excluded.has(entityId));
  }
  return z;
}

/* ─── LIGHTS & SIRENS (MAP PINS) ──────────────────────────── */
// Stored as config/lights.json and config/sirens.json
// Each pin: { id, name, entity_id, floor_id, x, y, direction }
function pinsFile(type) {
  return path.join(DATA_DIR, "config", `${type}.json`);
}
function loadPins(type) {
  try { return JSON.parse(fs.readFileSync(pinsFile(type), "utf8")); }
  catch { return []; }
}
function savePin(type, pin) {
  const pins = loadPins(type);
  const idx  = pins.findIndex(p => p.id === pin.id);
  if (idx >= 0) pins[idx] = pin; else pins.push(pin);
  fs.mkdirSync(path.dirname(pinsFile(type)), { recursive: true });
  fs.writeFileSync(pinsFile(type), JSON.stringify(pins, null, 2), "utf8");
  bumpDataVersion();
}
function deletePin(type, id) {
  const pins = loadPins(type).filter(p => p.id !== id);
  fs.writeFileSync(pinsFile(type), JSON.stringify(pins, null, 2), "utf8");
  bumpDataVersion();
}


const FLOORS_FILE = () => path.join(DATA_DIR, "config", "floors.json");

function loadFloors() {
  try {
    return JSON.parse(fs.readFileSync(FLOORS_FILE(), "utf8"));
  } catch {
    // No floors file yet — return a single default floor using the existing floorplan
    const cfg = loadConfig();
    return [{ id: "floor_default", name: "Ground Floor", floorplan: cfg.floorplan || "img/floorplan.png" }];
  }
}

function saveFloors(floors) {
  fs.mkdirSync(path.dirname(FLOORS_FILE()), { recursive: true });
  fs.writeFileSync(FLOORS_FILE(), JSON.stringify(floors, null, 2), "utf8");
  bumpDataVersion();
}

// ── Alarms (config/alarms.json) ─────────────────────────────
const ALARMS_FILE = () => path.join(DATA_DIR, "config", "alarms.json");
function defaultAlarms() {
  return [
    { id: "away", name: "Away", role: "away", builtin: true, locked: true, default_armed: true,
      members: { floor_ids: ["*"], group_ids: ["*"], zone_ids: ["*"] } },
    { id: "home", name: "Home", role: "home", builtin: true, locked: false, default_armed: false,
      members: { floor_ids: [], group_ids: [], zone_ids: [] } },
  ];
}
function loadAlarms() {
  try {
    const txt = fs.readFileSync(ALARMS_FILE(), "utf8");
    const data = JSON.parse(txt);
    const alarms = Array.isArray(data) ? data : (data.alarms || []);
    return alarms.length ? alarms : defaultAlarms();
  } catch {
    return defaultAlarms();
  }
}
function saveAlarms(alarms) {
  const p = ALARMS_FILE();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(Array.isArray(alarms) ? alarms : [], null, 2), "utf8");
  bumpDataVersion();
}

// ── Ghost-safe triggered-state and alarm effective-state helpers ─────────
function isTriggeredStateValue(state) {
  return ["on", "open", "opening", "detected", "home", "triggered", "motion", "unlocked"].includes(String(state || "").toLowerCase());
}

// Door pins are stored separately in config/door_pins.json. The dashboard has
// always included linked door pins when drawing a zone, but /ow/triggered only
// evaluated zone.sensors. That split allowed the map to flash while the HA zone
// and group binary sensors remained off.
function doorPinLinkedZoneIds(pin) {
  const raw = pin?.linked_zone_ids ?? pin?.linked_zones ?? pin?.zone_ids ?? pin?.zones ?? pin?.zone_id ?? pin?.linked_zone_id ?? [];
  const values = Array.isArray(raw) ? raw : [raw];
  return [...new Set(values.map(v => {
    if (v && typeof v === "object") return v.id || v.zone_id || v.value || "";
    return v;
  }).map(v => String(v || "").trim()).filter(Boolean))];
}

function doorPinTriggerEntityIds(pin) {
  const out = [];
  const add = value => {
    const id = String(value || "").trim();
    if (id && !out.includes(id)) out.push(id);
  };
  // The sensor entity is always the position/contact source.
  add(pin?.sensor_entity || pin?.sensor_entity_id || pin?.entity_id);
  // Match the dashboard's optional "Count control entity as triggered" setting.
  if (pin?.count_control_entity_as_triggered === true ||
      pin?.control_counts_as_triggered === true ||
      pin?.count_control_as_triggered === true) {
    add(pin?.control_entity || pin?.control_entity_id);
  }
  return out;
}

function zoneTriggerSourceIds(zone, doorPins = loadPins("door_pins")) {
  const out = new Set((zone?.sensors || []).map(String).filter(Boolean));
  for (const pin of (Array.isArray(doorPins) ? doorPins : [])) {
    if (!doorPinLinkedZoneIds(pin).includes(String(zone?.id || ""))) continue;
    doorPinTriggerEntityIds(pin).forEach(entityId => out.add(entityId));
  }
  return [...out];
}

function buildTriggeredSnapshot() {
  const out = {};
  const doorPins = loadPins("door_pins");
  for (const zone of loadZones()) {
    const slug = nameSlug(zone.name) || zone.id;
    out[slug] = zoneTriggerSourceIds(zone, doorPins).some(entityId => {
      const st = serverHaStates[entityId];
      return st ? isTriggeredStateValue(st.state) : false;
    });
  }
  return out;
}

function buildTriggeredDetailSnapshot() {
  const out = {};
  const doorPins = loadPins("door_pins");
  for (const zone of loadZones()) {
    const slug = nameSlug(zone.name) || zone.id;
    const zoneSensorIds = new Set((zone.sensors || []).map(String));
    const linkedDoorIds = new Set();
    for (const pin of doorPins) {
      if (doorPinLinkedZoneIds(pin).includes(String(zone.id))) {
        doorPinTriggerEntityIds(pin).forEach(entityId => linkedDoorIds.add(entityId));
      }
    }
    const sensors = zoneTriggerSourceIds(zone, doorPins).map(entityId => {
      const st = serverHaStates[entityId];
      return {
        entity_id: entityId,
        source: linkedDoorIds.has(entityId) && !zoneSensorIds.has(entityId) ? "linked_door_pin" : "zone_sensor",
        state: st ? st.state : "unknown",
        triggered: st ? isTriggeredStateValue(st.state) : false,
        last_changed: st ? st.last_changed : null,
        last_updated: st ? st.last_updated : null,
      };
    });
    out[slug] = {
      zone_id: zone.id,
      zone_name: zone.name || zone.id,
      triggered: sensors.some(s => s.triggered),
      sensors,
    };
  }
  return out;
}

function stateEntityOnAny(entityIds, fallback = false) {
  for (const entityId of entityIds || []) {
    const st = serverHaStates[entityId];
    if (!st || st.state == null) continue;
    const s = String(st.state).toLowerCase();
    return !(s === "off" || s === "false" || s === "0" || s === "unavailable" || s === "unknown");
  }
  return !!fallback;
}

function canonicalIds(obj) {
  const slug = nameSlug(obj?.name) || obj?.id;
  return new Set([obj?.id, obj?.raw_id, slug].filter(Boolean).map(String));
}

function setHasAny(set, values) {
  for (const v of values || []) if (set.has(String(v))) return true;
  return false;
}

function alarmSwitchEntityIds(alarm) {
  // Frontend ow-alarms.js uses alarm name slug for the HA switch entity.
  // Prioritise that canonical entity first so stale raw-id entities cannot override it.
  const ids = [];
  const add = entityId => { if (entityId && !ids.includes(entityId)) ids.push(entityId); };
  const slug = nameSlug(alarm?.name) || alarm?.id;
  add(slug ? `switch.overwatch_alarm_${slug}` : null);
  add(alarm?.id ? `switch.overwatch_alarm_${alarm.id}` : null);
  add(alarm?.raw_id ? `switch.overwatch_alarm_${alarm.raw_id}` : null);
  return ids;
}

function zoneSwitchEntityIds(zone) {
  // Frontend app.js uses zone name slug for the HA switch entity.
  // Prioritise that canonical entity first so stale raw-id entities cannot mask manual disarm.
  const ids = [];
  const add = entityId => { if (entityId && !ids.includes(entityId)) ids.push(entityId); };
  const slug = nameSlug(zone?.name) || zone?.id;
  add(slug ? `switch.overwatch_zone_${slug}` : null);
  add(zone?.id ? `switch.overwatch_zone_${zone.id}` : null);
  add(zone?.raw_id ? `switch.overwatch_zone_${zone.raw_id}` : null);
  return ids;
}

function zonesForFloorId(zones, floors, floorId) {
  const isFirstFloor = floors.length === 0 || floors[0]?.id === floorId;
  return zones.filter(z => z.floor_id === floorId || (!z.floor_id && isFirstFloor));
}

function alarmSelectedZones(alarm, zones, groups, floors) {
  const members = alarm.members || {};
  const zoneIds = members.zone_ids || [];
  const groupIds = members.group_ids || [];
  const floorIds = members.floor_ids || [];
  const includeAllZones = zoneIds.includes("*") || groupIds.includes("*") || floorIds.includes("*");
  const selected = new Map();
  const addZone = zone => { if (zone && zone.id) selected.set(zone.id, zone); };

  if (includeAllZones) {
    zones.forEach(addZone);
    return [...selected.values()];
  }

  zones.forEach(zone => {
    if (setHasAny(canonicalIds(zone), zoneIds)) addZone(zone);
  });

  groups.forEach(group => {
    if (!setHasAny(canonicalIds(group), groupIds)) return;
    (group.zone_ids || []).forEach(zid => {
      const zone = zones.find(z => z.id === zid || canonicalIds(z).has(String(zid)));
      addZone(zone);
    });
  });

  floors.forEach(floor => {
    if (!setHasAny(canonicalIds(floor), floorIds)) return;
    zonesForFloorId(zones, floors, floor.id).forEach(addZone);
  });

  return [...selected.values()];
}

function buildAlarmEffectiveState() {
  const zones = loadZones();
  const groups = loadGroups();
  const floors = loadFloors();
  const alarms = loadAlarms();

  const selectedByAlarm = new Map();
  const armedByAlarm = new Map();

  alarms.forEach(alarm => {
    selectedByAlarm.set(alarm.id, alarmSelectedZones(alarm, zones, groups, floors));
    armedByAlarm.set(alarm.id, stateEntityOnAny(alarmSwitchEntityIds(alarm), alarm.default_armed === true));
  });

  return {
    alarms: alarms.map(alarm => {
      const selectedZones = selectedByAlarm.get(alarm.id) || [];
      const isArmed = armedByAlarm.get(alarm.id) === true;
      const suppressedZoneIds = new Set();
      const suppressionReasons = [];

      if (isArmed) {
        selectedZones.forEach(zone => {
          const zoneArmed = stateEntityOnAny(zoneSwitchEntityIds(zone), zone.enabled !== false);
          if (!zoneArmed) {
            suppressedZoneIds.add(zone.id);
            suppressionReasons.push({
              zone_id: nameSlug(zone.name) || zone.id,
              zone_raw_id: zone.id,
              zone_name: zone.name || zone.id,
              reason: "manual_zone_disarm",
              source: zoneSwitchEntityIds(zone)[0],
            });
          }
        });

        alarms.forEach(other => {
          if (other.id === alarm.id || armedByAlarm.get(other.id) === true) return;
          const otherSelectedIds = new Set((selectedByAlarm.get(other.id) || []).map(z => z.id));
          selectedZones.forEach(zone => {
            if (!otherSelectedIds.has(zone.id) || suppressedZoneIds.has(zone.id)) return;
            suppressedZoneIds.add(zone.id);
            suppressionReasons.push({
              zone_id: nameSlug(zone.name) || zone.id,
              zone_raw_id: zone.id,
              zone_name: zone.name || zone.id,
              reason: "overlap_disarmed_alarm",
              source_alarm: nameSlug(other.name) || other.id,
              source_alarm_raw_id: other.id,
              source_alarm_name: other.name || other.id,
            });
          });
        });
      }

      const selectedCount = selectedZones.length;
      const suppressedCount = isArmed ? suppressedZoneIds.size : 0;
      const activeCount = isArmed ? Math.max(0, selectedCount - suppressedCount) : 0;
      const state = !isArmed ? "disarmed" : (suppressedCount > 0 ? "armed_partial" : "armed_full");

      return {
        id: nameSlug(alarm.name) || alarm.id,
        raw_id: alarm.id,
        name: alarm.name || alarm.id,
        role: alarm.role || null,
        builtin: !!alarm.builtin,
        state,
        selected_zones: selectedCount,
        active_zones: activeCount,
        suppressed_zones: suppressedCount,
        suppression_reasons: suppressionReasons,
      };
    }),
    generated_at: new Date().toISOString(),
  };
}


// ── Alarm triggered-state evaluation (0.05.18) ─────────────────────────────
const ALARM_TRIGGER_FILTER_KEYS = ["person","animal","motion","door","window","vehicle","smoke","gas"];

function normaliseAlarmTriggerFilters(filters) {
  const f = (filters && typeof filters === "object") ? filters : {};
  const out = {};
  ALARM_TRIGGER_FILTER_KEYS.forEach(k => {
    const v = f[k];
    if (typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = ["true", "1", "on", "yes"].includes(v.toLowerCase());
    else out[k] = true;
  });
  return out;
}

function classifyAlarmTriggerType(entityId, st) {
  const id = String(entityId || "").toLowerCase();
  const friendly = String(st?.attributes?.friendly_name || "").toLowerCase();
  const dc = String(st?.attributes?.device_class || "").toLowerCase();
  const combined = `${id} ${friendly}`;
  const has = pattern => pattern.test(combined);
  if (id.startsWith("person.")) return "person";
  if (dc === "smoke" || has(/(^|[._\s-])smoke([._\s-]|$)/)) return "smoke";
  if (["gas", "carbon_monoxide", "co"].includes(dc) || has(/carbon[._\s-]*monoxide|(^|[._\s-])co([._\s-]|$)|(^|[._\s-])gas([._\s-]|$)/)) return "gas";
  if (has(/(^|[._\s-])(person|people|human|humans|face|faces)([._\s-]|$)/)) return "person";
  if (has(/(^|[._\s-])(animal|animals|pet|pets|dog|dogs|cat|cats|bird|birds)([._\s-]|$)/)) return "animal";
  if (has(/(^|[._\s-])(vehicle|vehicles|car|cars|truck|trucks|van|vans|ute|utes|bus|buses|motorbike|motorcycle|bike)([._\s-]|$)/)) return "vehicle";
  if (["door", "garage_door", "gate", "opening"].includes(dc) || has(/(^|[._\s-])(door|garage_door|garage door|gate|opening)([._\s-]|$)/)) return "door";
  if (dc === "window" || has(/(^|[._\s-])window([._\s-]|$)/)) return "window";
  if (["motion", "occupancy", "presence"].includes(dc) || has(/(^|[._\s-])(motion|occupancy|presence|any_presence|any presence)([._\s-]|$)/)) return "motion";
  return null;
}

function zoneAlarmTriggerMatches(zone, allowedTypes) {
  const matches = [];
  for (const entityId of (zone?.sensors || [])) {
    const st = serverHaStates[entityId];
    if (!st || !isTriggeredStateValue(st.state)) continue;
    const type = classifyAlarmTriggerType(entityId, st);
    if (!type) continue;
    if (allowedTypes && allowedTypes.size && !allowedTypes.has(type)) continue;
    matches.push({
      entity_id: entityId,
      type,
      state: st.state,
      name: st?.attributes?.friendly_name || null,
      last_changed: st?.last_changed || null,
      last_updated: st?.last_updated || null,
    });
  }
  return matches;
}

function buildAlarmTriggeredState() {
  const zones = loadZones();
  const groups = loadGroups();
  const floors = loadFloors();
  const alarms = loadAlarms();

  const selectedByAlarm = new Map();
  const armedByAlarm = new Map();

  alarms.forEach(alarm => {
    selectedByAlarm.set(alarm.id, alarmSelectedZones(alarm, zones, groups, floors));
    armedByAlarm.set(alarm.id, stateEntityOnAny(alarmSwitchEntityIds(alarm), alarm.default_armed === true));
  });

  const selectedIdsByAlarm = new Map();
  alarms.forEach(alarm => selectedIdsByAlarm.set(alarm.id, new Set((selectedByAlarm.get(alarm.id) || []).map(z => z.id))));

  return {
    alarms: alarms.map(alarm => {
      const selectedZones = selectedByAlarm.get(alarm.id) || [];
      const isArmed = armedByAlarm.get(alarm.id) === true;
      const filters = normaliseAlarmTriggerFilters(alarm.trigger_filters || alarm.filters || null);
      const enabledTypes = new Set(ALARM_TRIGGER_FILTER_KEYS.filter(k => filters[k]));
      const warn_no_filters = enabledTypes.size === 0;

      const suppressedZoneIds = new Set();
      if (isArmed) {
        selectedZones.forEach(zone => {
          const zoneArmed = stateEntityOnAny(zoneSwitchEntityIds(zone), zone.enabled !== false);
          if (!zoneArmed) suppressedZoneIds.add(zone.id);
        });
        alarms.forEach(other => {
          if (other.id === alarm.id || armedByAlarm.get(other.id) === true) return;
          const otherSelectedIds = selectedIdsByAlarm.get(other.id) || new Set();
          selectedZones.forEach(zone => { if (otherSelectedIds.has(zone.id)) suppressedZoneIds.add(zone.id); });
        });
      }

      const zonesToCheck = isArmed ? selectedZones.filter(z => !suppressedZoneIds.has(z.id)) : selectedZones;
      let triggered_armed = false;
      let triggered_disarmed = false;
      const triggered_zones = [];

      if (!warn_no_filters) {
        for (const zone of zonesToCheck) {
          const matches = zoneAlarmTriggerMatches(zone, enabledTypes);
          if (!matches.length) continue;
          triggered_zones.push({
            zone_id: nameSlug(zone.name) || zone.id,
            zone_raw_id: zone.id,
            zone_name: zone.name || zone.id,
            matches,
          });
          if (isArmed) triggered_armed = true;
          else triggered_disarmed = true;
        }
      }

      const state = triggered_armed ? "triggered_armed" : (triggered_disarmed ? "triggered_disarmed" : "clear");
      return {
        id: nameSlug(alarm.name) || alarm.id,
        raw_id: alarm.id,
        name: alarm.name || alarm.id,
        role: alarm.role || null,
        builtin: !!alarm.builtin,
        warn_no_filters,
        filters,
        triggered_armed,
        triggered_disarmed,
        state,
        triggered_zones,
      };
    }),
    generated_at: new Date().toISOString(),
  };
}


/* ─── GROUPS ──────────────────────────────────────────────── */
function loadGroups() {
  try {
    const idxPath = path.join(DATA_DIR, "config", "zones", "groups_index.json");
    const index   = JSON.parse(fs.readFileSync(idxPath, "utf8"));
    return index.map(filename => {
      try {
        const text = fs.readFileSync(path.join(DATA_DIR, "config", "zones", filename), "utf8");
        return parseGroupYaml(text);
      } catch { return null; }
    }).filter(g => g && g.id);
  } catch { return []; }
}

function parseGroupYaml(text) {
  const g = { zone_ids: [] };
  let section = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line === "zone_ids:") { section = "zone_ids"; continue; }
    if (line.startsWith("- ") && section === "zone_ids") {
      g.zone_ids.push(line.slice(2).trim()); continue;
    }
    section = null;
    if (!line.includes(":")) continue;
    const colonIdx = line.indexOf(":");
    const key = line.slice(0, colonIdx).trim();
    const val = line.slice(colonIdx + 1).trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
    if      (key === "id")      g.id       = val;
    else if (key === "name")    g.name     = val;
    else if (key === "enabled") g.enabled  = val !== "false";
    else if (key === "colorHex") g.colorHex = val;
  }
  return g;
}

// Update the enabled: field in a zone's YAML file so the dashboard sees the change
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
const haRegistry = { floors: [], areas: [], devices: [], entities: [], loaded: false, refreshing: false, refresh_id: 0, revision: 0, requested_at: null, completed_at: null };
const haRegistryCallbacks = {}; // msgId -> { kind, refreshId } for registry list requests
let haRegistryPending = null;   // { floors, areas, devices, entities } being collected for the current refresh_id
let haMsgId = 1; // module-scoped so IDs are unique across restarts
let haListenerSend = null; // set by startHAListener once connected — used to trigger re-fetches
let haListenerConnected = false;
let haListenerLastMessageAt = 0;
let haListenerLastEventAt = 0;
let haListenerLastFullStateAt = 0;
let haListenerReconnectCount = 0;
let haListenerEventCount = 0;

// One-off request/response commands over the server's HA WebSocket (e.g.
// camera/stream). msgId -> { resolve, reject, timer }. Rejected on disconnect,
// because HA never answers a request sent on a previous socket.
const haWsPending = new Map();
function haWsRequest(payload, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    if (!haListenerSend) { const e = new Error("HA WebSocket not connected"); e.code = "ha_not_connected"; reject(e); return; }
    const id = haListenerSend(payload);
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
const HA_REGISTRY_EVENTS = ["floor_registry_updated", "area_registry_updated", "device_registry_updated", "entity_registry_updated"];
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
  const cb = haRegistryCallbacks[msg.id];
  if (!cb) return false;
  delete haRegistryCallbacks[msg.id];
  if (cb.refreshId !== haRegistry.refresh_id || !haRegistryPending) return true; // superseded refresh
  haRegistryPending[cb.kind] = Array.isArray(msg.result) ? msg.result : [];
  const p = haRegistryPending;
  if (p.floors && p.areas && p.devices && p.entities) {
    haRegistry.floors = p.floors; haRegistry.areas = p.areas;
    haRegistry.devices = p.devices; haRegistry.entities = p.entities;
    haRegistryPending = null;
    haRegistry.loaded = true;
    haRegistry.refreshing = false;
    haRegistry.revision = (haRegistry.revision || 0) + 1;
    haRegistry.completed_at = new Date().toISOString();
    console.log(`[HA-Overwatch] Registry loaded (rev ${haRegistry.revision}): ${haRegistry.floors.length} floors, ${haRegistry.areas.length} areas, ${haRegistry.devices.length} devices, ${haRegistry.entities.length} entities`);
  }
  return true;
}

// Trigger a fresh fetch of all registry data from HA.
// The previous lists stay served until the new ones are complete.
function refetchHARegistry() {
  if (!haListenerSend) return false;
  haRegistry.refreshing = true;
  haRegistry.refresh_id = (haRegistry.refresh_id || 0) + 1;
  haRegistry.requested_at = new Date().toISOString();
  haRegistry.completed_at = null;
  haRegistryPending = { floors: null, areas: null, devices: null, entities: null };
  const refreshId = haRegistry.refresh_id;

  const requestRegistry = (kind, type) => {
    const msgId = haListenerSend({ type });
    if (msgId == null) return false;
    haRegistryCallbacks[msgId] = { kind, refreshId };
    return true;
  };

  const ok = [
    requestRegistry('floors',   'config/floor_registry/list'),
    requestRegistry('areas',    'config/area_registry/list'),
    requestRegistry('devices',  'config/device_registry/list'),
    requestRegistry('entities', 'config/entity_registry/list'),
  ].every(Boolean);

  if (!ok) {
    haRegistry.refreshing = false;
    haRegistryPending = null;
  }
  return ok;
}

function waitForHARegistryRefresh(refreshId, timeoutMs = 5000) {
  const started = Date.now();
  return new Promise(resolve => {
    const tick = () => {
      const done = haRegistry.loaded && !haRegistry.refreshing && haRegistry.refresh_id >= refreshId;
      if (done) return resolve(true);
      if (Date.now() - started >= timeoutMs) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
}

// Full HA entity state cache — written by startHAListener, read by /ow/states endpoint
// Keyed by entity_id, value is the full HA state object {entity_id, state, attributes, ...}
const serverHaStates = {};

// Direct-mode wall tablets depend entirely on /ow/states. If the HA websocket
// listener silently stalls during a Home Assistant reboot, the cache may still
// be non-empty but stale. These helpers let /ow/states self-heal by doing a
// throttled REST refresh from HA Core instead of serving old cache forever.
const HA_STATES_REST_REFRESH_MIN_MS = Math.max(500, parseInt(process.env.OW_STATES_REST_REFRESH_MIN_MS || "1500", 10));
const HA_STATES_STALE_MS = Math.max(2000, parseInt(process.env.OW_STATES_STALE_MS || "10000", 10));
let haStatesRestRefreshInFlight = null;
let haStatesLastRestRefreshAt = 0;
let haStatesLastRestRefreshError = "";

function replaceServerHaStatesFromArray(states, source = "unknown") {
  if (!Array.isArray(states)) return 0;
  Object.keys(serverHaStates).forEach(k => delete serverHaStates[k]);
  states.forEach(st => { if (st && st.entity_id) serverHaStates[st.entity_id] = st; });
  haListenerLastFullStateAt = Date.now();
  haStatesLastRestRefreshError = "";
  console.log(`[HA-Overwatch] State cache rebuilt from ${source}: ${Object.keys(serverHaStates).length} entities`);
  return Object.keys(serverHaStates).length;
}

function latestHAStateActivityAt() {
  return Math.max(haListenerLastEventAt || 0, haListenerLastFullStateAt || 0, haStatesLastRestRefreshAt || 0);
}

function serverHaStatesNeedRefresh(force = false) {
  if (force) return true;
  if (Object.keys(serverHaStates).length === 0) return true;
  const last = latestHAStateActivityAt();
  if (!last) return true;
  return Date.now() - last > HA_STATES_STALE_MS;
}

function refreshServerHaStatesFromSupervisor(reason = "manual", opts = {}) {
  if (!process.env.SUPERVISOR_TOKEN) return Promise.resolve(false);
  const force = opts.force === true;
  const now = Date.now();
  if (!force && !serverHaStatesNeedRefresh(false)) return Promise.resolve(true);
  if (!force && now - haStatesLastRestRefreshAt < HA_STATES_REST_REFRESH_MIN_MS && Object.keys(serverHaStates).length > 0) {
    return Promise.resolve(true);
  }
  if (haStatesRestRefreshInFlight) return haStatesRestRefreshInFlight;

  haStatesRestRefreshInFlight = new Promise(resolve => {
    let settled = false;
    const finish = ok => {
      if (settled) return;
      settled = true;
      haStatesRestRefreshInFlight = null;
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
        haStatesLastRestRefreshAt = Date.now();
        if ((haRes.statusCode || 0) < 200 || (haRes.statusCode || 0) >= 300) {
          haStatesLastRestRefreshError = `HA REST states returned ${haRes.statusCode || 0}`;
          console.warn(`[HA-Overwatch] /ow/states REST refresh failed (${reason}): ${haStatesLastRestRefreshError}`);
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
          haStatesLastRestRefreshError = "HA REST states response was not an array";
        } catch (e) {
          haStatesLastRestRefreshError = e.message || String(e);
        }
        console.warn(`[HA-Overwatch] /ow/states REST refresh failed (${reason}): ${haStatesLastRestRefreshError}`);
        finish(false);
      });
    });
    haReq.setTimeout(5000, () => haReq.destroy(new Error("HA REST states timeout")));
    haReq.on("error", e => {
      haStatesLastRestRefreshAt = Date.now();
      haStatesLastRestRefreshError = e.message || String(e);
      console.warn(`[HA-Overwatch] /ow/states REST refresh error (${reason}): ${haStatesLastRestRefreshError}`);
      finish(false);
    });
    haReq.end();
  });
  return haStatesRestRefreshInFlight;
}

/* ── Camera snapshot cache ───────────────────────────────────────
 * Shared across all browser clients — 5 browsers requesting the same
 * camera snapshot within the TTL window get one upstream HA request.
 * ────────────────────────────────────────────────────────────── */
const SNAPSHOT_CACHE_TTL_MS   = Math.max(1000, parseInt(process.env.OW_SNAPSHOT_CACHE_TTL_MS || "2000", 10));   // per-camera upstream min interval
const SNAPSHOT_STALE_TTL_MS   = 45000;  // v1.3: longer stale fallback for slow 180 cameras
const CAMERA_429_BACKOFF_MS   = 8000;   // v1.3: short 429 backoff; stale served during backoff
const CAMERA_ERROR_BACKOFF_MS = 3000;   // v1.3: transient error backoff

const cameraSnapshotCache   = new Map(); // entityId → { buf, contentType, fetchedAt }
const cameraSnapshotInflight = new Map(); // entityId → Promise<void>
const cameraBackoff         = new Map(); // entityId → { until, reason, lastStatus }

const SNAPSHOT_MAX_BYTES = 12 * 1024 * 1024; // v1.3: Reolink 180 snapshots can be >5MB
const SNAPSHOT_GLOBAL_CONCURRENCY = Math.max(1, parseInt(process.env.OW_SNAPSHOT_CONCURRENCY || "6", 10));
let snapshotActiveFetches = 0;
const snapshotQueue = [];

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
      snapshotActiveFetches++;
      Promise.resolve().then(fn).then(resolve, reject).finally(() => {
        snapshotActiveFetches--;
        const next = snapshotQueue.shift();
        if (next) next();
      });
    };
    if (snapshotActiveFetches < SNAPSHOT_GLOBAL_CONCURRENCY) run();
    else snapshotQueue.push(run);
  });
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
  const cameraStates = Object.values(serverHaStates || {}).filter(st => st && isCameraEntityId(st.entity_id));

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

function fetchSnapshotFromHA(entity) {
  const resolvedCamera = resolveCameraEntityIdFromSnapshotKey(entity);
  if (!resolvedCamera) return Promise.reject(new Error(`invalid camera entity: ${entity}`));
  entity = resolvedCamera.entityId;
  const cfg = getHAConfig(loadConfig());
  if (!cfg.ha_url || !cfg.ha_token) return Promise.reject(new Error("HA not configured"));
  const userCfg = loadConfig();
  const userToken = userCfg.ha_token || "";
  const proxyHaUrl = (userToken ? userCfg.ha_url : cfg.ha_url || "").replace(/\/$/, "");
  const authToken = userToken || cfg.ha_token;
  let parsed;
  try { parsed = new URL(proxyHaUrl); } catch { return Promise.reject(new Error("Invalid HA URL")); }
  const isHttps = parsed.protocol === "https:";
  const lib = isHttps ? https : http;
  const endpoint = `/api/camera_proxy/${encodeURIComponent(entity)}`;
  return scheduleSnapshotJob(() => new Promise((resolve, reject) => {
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
        if (total > SNAPSHOT_MAX_BYTES) { haReq.destroy(new Error("snapshot too large")); return; }
        chunks.push(c);
      });
      haRes.on("end", () => {
        if (status === 429) { const e = new Error("snapshot 429"); e.statusCode = 429; reject(e); return; }
        if (status < 200 || status >= 300) { const e = new Error(`snapshot upstream ${status}`); e.statusCode = status; reject(e); return; }
        const buf = Buffer.concat(chunks);
        if (!buf.length) { reject(new Error("empty snapshot")); return; }
        resolve({ buf, contentType: haRes.headers["content-type"] || "image/jpeg", fetchedAt: Date.now() });
      });
    });
    haReq.setTimeout(6000, () => haReq.destroy(new Error("snapshot timeout")));
    haReq.on("error", reject);
    haReq.end();
  }));
}

function refreshSnapshotSingleFlight(entity) {
  if (cameraSnapshotInflight.has(entity)) return cameraSnapshotInflight.get(entity);
  const p = fetchSnapshotFromHA(entity)
    .then(entry => { cameraSnapshotCache.set(entity, entry); cameraBackoff.delete(entity); return entry; })
    .catch(e => {
      const status = e.statusCode || 0;
      const backoffMs = status === 429 ? CAMERA_429_BACKOFF_MS : CAMERA_ERROR_BACKOFF_MS;
      cameraBackoff.set(entity, { until: Date.now() + backoffMs, reason: e.message, lastStatus: status });
      throw e;
    })
    .finally(() => cameraSnapshotInflight.delete(entity));
  cameraSnapshotInflight.set(entity, p);
  return p;
}


// Live camera video (HLS through HA's stream integration). Uses the same HA
// address and token as the snapshot fetch above.
const cameraStreams = createCameraStreams({
  haWsRequest: (payload, timeoutMs) => haWsRequest(payload, timeoutMs),
  haHttpConfig: () => {
    const userCfg = loadConfig();
    const cfg = getHAConfig(userCfg);
    const userToken = userCfg.ha_token || "";
    return { url: (userToken ? userCfg.ha_url : cfg.ha_url) || "", token: userToken || cfg.ha_token || "" };
  },
  isCameraEntity: isCameraEntityId,
});

// Declared at module scope so /ow/triggered works before startHAListener connects
const globalTriggeredZones = {};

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
const automationsFileReader = createAutomationsFileReader({ parseBlocks: parseAutomationsYaml });



/* ─── AUTOMATION TRACE / ERROR MONITOR ────────────────────── */
const AUTOMATION_ERROR_LOG_REL = path.join("config", "automation_errors.json");
const AUTOMATION_TRACE_SCAN_REL = path.join("config", "automation_trace_scan.json");
const AUTOMATION_TRACE_SCAN_INTERVAL_MS = Math.max(60000, parseInt(process.env.OW_TRACE_SCAN_INTERVAL_MS || "300000", 10));
const AUTOMATION_ERROR_MAX_ENTRIES = Math.max(100, parseInt(process.env.OW_AUTOMATION_ERROR_MAX_ENTRIES || "500", 10));
let automationTraceScanTimer = null;
function _readJsonFile(filePath, fallback) { try { return JSON.parse(fs.readFileSync(filePath, "utf8")); } catch { return fallback; } }
function _writeJsonFile(filePath, data) { fs.mkdirSync(path.dirname(filePath), { recursive: true }); fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8"); }
function automationErrorLogPath() { return safeDataPath(AUTOMATION_ERROR_LOG_REL); }
function automationTraceScanStatePath() { return safeDataPath(AUTOMATION_TRACE_SCAN_REL); }
function loadAutomationErrors() { const data = _readJsonFile(automationErrorLogPath(), []); const now = new Date().toISOString(); let changed = false; const entries = (Array.isArray(data) ? data : []).map(e => { const out = { ...e }; if (!out.seen_at) { out.seen_at = out.time || out.timestamp || out.created_at || now; changed = true; } if (out.acknowledged !== true) out.acknowledged = false; return out; }); if (changed) { try { saveAutomationErrors(entries); } catch {} } return entries; }
function saveAutomationErrors(entries) { _writeJsonFile(automationErrorLogPath(), (entries || []).sort((a,b)=>String(b.time || '').localeCompare(String(a.time || ''))).slice(0, AUTOMATION_ERROR_MAX_ENTRIES)); }
function loadAutomationTraceScanState() { const data = _readJsonFile(automationTraceScanStatePath(), { seen: [] }); if (!Array.isArray(data.seen)) data.seen = []; return data; }
function saveAutomationTraceScanState(state) { state.seen = [...new Set(state.seen || [])].slice(-2000); state.last_scan = new Date().toISOString(); _writeJsonFile(automationTraceScanStatePath(), state); }
function automationTraceCandidatePaths() {
  return [...new Set([
    process.env.OW_HA_TRACE_FILE,
    path.join(DATA_DIR, ".storage", "trace.saved_traces"),
    path.join(DATA_DIR, "..", ".storage", "trace.saved_traces"),
    path.join(DATA_DIR, "..", "..", ".storage", "trace.saved_traces"),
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
  if (additions.length) bumpDataVersion();
  return { ok: true, traceFile, scanned, added: additions.length };
}
function startAutomationTraceMonitor() {
  if (automationTraceScanTimer) clearInterval(automationTraceScanTimer);
  setTimeout(() => { try { console.log("[HA-Overwatch] automation trace scan", collectAutomationTraceErrors()); } catch (e) { console.warn(`[HA-Overwatch] automation trace scan failed: ${e.message}`); } }, 15000);
  automationTraceScanTimer = setInterval(() => { try { collectAutomationTraceErrors(); } catch (e) { console.warn(`[HA-Overwatch] automation trace scan failed: ${e.message}`); } }, AUTOMATION_TRACE_SCAN_INTERVAL_MS);
}

async function _getAutomationConfigs() {
  const r = await _haApiRequest('GET', '/api/config/automation/config', null);
  if (r.status < 200 || r.status >= 300) return [];
  try { const p = JSON.parse(r.body || '[]'); return Array.isArray(p) ? p : (Array.isArray(p?.automations) ? p.automations : []); } catch { return []; }
}
function _isOwlifecycleChildFor(parentId, cfg) {
  const id = String(cfg?.id || '');
  const vars = cfg?.variables || {};
  return id === _automationTurnOffId(parentId) || id.startsWith(`${parentId}_turn_off_`) || (vars.ow_parent_automation_id === parentId && (vars.ow_child_type === 'turn_off' || vars.ow_cleanup === true));
}
async function _pushAutomationConfigById(id, cfg) { return _haApiRequest('POST', `/api/config/automation/config/${encodeURIComponent(String(id))}`, cfg); }
async function _deleteAutomationConfigById(id) { return _haApiRequest('DELETE', `/api/config/automation/config/${encodeURIComponent(String(id))}`, null); }
async function _findManagedAutomationDraft(owId) {
  const parentId = String(owId || '');
  const configs = await _getAutomationConfigs();
  const parent = configs.find(c => String(c?.id || '') === parentId || c?.variables?.ow_id === parentId);
  if (parent?.variables?.ow_draft) return JSON.parse(JSON.stringify(parent.variables.ow_draft));
  return null;
}
async function _automationEntityIdsForConfigIds(configIds) {
  const ids = new Set((configIds || []).map(String).filter(Boolean));
  const out = new Set();
  try {
    const r = await _haApiRequest('GET', '/api/states', null);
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
  const haAutos = buildHAAutomationSet(draft, loadZones(), loadGroups());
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
  await _reloadHAAutomations();
  const entityIds = await _automationEntityIdsForConfigIds([...generatedIds]);
  let serviceResult = null;
  if (entityIds.length) {
    serviceResult = await _haApiRequest('POST', `/api/services/automation/${draft.enabled ? 'turn_on' : 'turn_off'}`, draft.enabled ? { entity_id:entityIds } : { entity_id:entityIds, stop_actions:false });
  }
  return { ok:true, enabled:draft.enabled, ids:[...generatedIds], entity_ids:entityIds, pushed, deleted, service_status:serviceResult?.status || null, service_detail:serviceResult?.body || null };
}

/* ─── ACCESS POLICY ───────────────────────────────────────── */
// Which roles may call which /ow/* routes. Roles come from server-modules/auth.js.
const PUBLIC_API      = new Set(["/ow/health", "/ow/auth/status", "/ow/auth/pair"]);
const INTEGRATION_GET = new Set(["/ow/health", "/ow/zones", "/ow/triggered", "/ow/alarms/effective", "/ow/alarms/triggered"]);
const PANEL_POST      = new Set(["/ow/call-service", "/ow/save-zone", "/ow/auth/unpair"]);
const ADMIN_ONLY_GET  = new Set(["/ow/arm-allowed-ips", "/ow/auth/devices", "/ow/ha-automations", "/ow/ha-services", "/ow/automations", "/ow/automation-errors/status"]);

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
    const d = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "config", "arm_allowed_ips.json"), "utf8"));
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
  for (const p of loadPins("door_pins")) if (typeof p?.control_entity === "string") ids.add(p.control_entity);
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
  const stored = loadConfig();
  return String(newText).split("\n").map(line => {
    const m = line.match(/^(\s*)([A-Za-z0-9_]+)(\s*:\s*)(.*)$/);
    if (!m || !SECRET_UI_KEYS.includes(m[2])) return line;
    const val = m[4].replace(/\s+#.*$/, "").trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
    if ((val === "" || val === SECRET_PLACEHOLDER) && stored[m[2]]) return `${m[1]}${m[2]}${m[3]}"${stored[m[2]]}"`;
    if (val === SECRET_PLACEHOLDER) return `${m[1]}${m[2]}${m[3]}""`;
    return line;
  }).join("\n");
}

/* ─── ROUTES (server-modules/routes/) ─────────────────────── */
// Each route module gets the helpers and state it uses through one context object,
// built on the first request, when every declaration in this file has run.
// Names this file reassigns are exposed as getters and setters.
const ROUTE_MODULES = ["auth", "system", "zones-pins", "alarms", "pins-floorplan", "states-services", "automations", "floors", "zones-cameras"]
  .map(name => require("./server-modules/routes/" + name));
let routeModulesReady = false;
function routeModules() {
  if (!routeModulesReady) {
    const ctx = {
      APP_DIR,
      DATA_DIR,
      HA_STATES_REST_REFRESH_MIN_MS,
      HA_STATES_STALE_MS,
      IS_ADDON,
      PORT,
      SERVER_BUILD_ID,
      SNAPSHOT_CACHE_TTL_MS,
      SNAPSHOT_GLOBAL_CONCURRENCY,
      SNAPSHOT_MAX_BYTES,
      SNAPSHOT_STALE_TTL_MS,
      URL,
      _automationTurnOffId,
      _haApiRequest,
      _isTurnOffAutomationConfig,
      auth,
      automationTraceCandidatePaths,
      automationsFileReader,
      buildAlarmEffectiveState,
      buildAlarmTriggeredState,
      buildHAAutomationSet,
      buildTriggeredDetailSnapshot,
      buildTriggeredSnapshot,
      bumpDataVersion,
      cameraBackoff,
      cameraSnapshotCache,
      cameraSnapshotInflight,
      cameraStreams,
      canArm,
      checkPanelServiceCall,
      collectAutomationTraceErrors,
      deletePin,
      err,
      findAutomationTraceFile,
      fs,
      getHAConfig,
      haRegistry,
      http,
      https,
      json,
      latestHAStateActivityAt,
      loadAlarms,
      loadAutomationErrors,
      loadAutomationTraceScanState,
      loadConfig,
      loadFloors,
      loadGroups,
      loadPins,
      loadZones,
      mergeUiYamlSecrets,
      path,
      readBody,
      redactUiYaml,
      refetchHARegistry,
      refreshServerHaStatesFromSupervisor,
      refreshSnapshotSingleFlight,
      resolveCameraEntityIdFromSnapshotKey,
      safeDataPath,
      saveAlarms,
      saveAutomationErrors,
      saveFloors,
      savePin,
      sendSnapshotBuffer,
      sendSnapshotPlaceholder,
      serverHaStates,
      serverHaStatesNeedRefresh,
      setManagedAutomationEnabled,
      snapshotCorsHeaders,
      snapshotQueue,
      syncAlarmResponseAutomations,
      waitForHARegistryRefresh,
      get dataVersion() { return dataVersion; }, set dataVersion(v) { dataVersion = v; },
      get haListenerConnected() { return haListenerConnected; }, set haListenerConnected(v) { haListenerConnected = v; },
      get haListenerLastEventAt() { return haListenerLastEventAt; }, set haListenerLastEventAt(v) { haListenerLastEventAt = v; },
      get haListenerLastFullStateAt() { return haListenerLastFullStateAt; }, set haListenerLastFullStateAt(v) { haListenerLastFullStateAt = v; },
      get haListenerLastMessageAt() { return haListenerLastMessageAt; }, set haListenerLastMessageAt(v) { haListenerLastMessageAt = v; },
      get haListenerReconnectCount() { return haListenerReconnectCount; }, set haListenerReconnectCount(v) { haListenerReconnectCount = v; },
      get haStatesLastRestRefreshAt() { return haStatesLastRestRefreshAt; }, set haStatesLastRestRefreshAt(v) { haStatesLastRestRefreshAt = v; },
      get haStatesLastRestRefreshError() { return haStatesLastRestRefreshError; }, set haStatesLastRestRefreshError(v) { haStatesLastRestRefreshError = v; },
      get haStatesRestRefreshInFlight() { return haStatesRestRefreshInFlight; }, set haStatesRestRefreshInFlight(v) { haStatesRestRefreshInFlight = v; },
      get snapshotActiveFetches() { return snapshotActiveFetches; }, set snapshotActiveFetches(v) { snapshotActiveFetches = v; },
    };
    ROUTE_MODULES.forEach(m => m.init(ctx));
    routeModulesReady = true;
  }
  return ROUTE_MODULES;
}

/* ─── REQUEST HANDLER ─────────────────────────────────────── */
const server = http.createServer(async (req, res) => {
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
    const url = new URL(req.url, `http://localhost:${PORT}`);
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
  const who = auth.identify(req);
  if (pathname.startsWith("/ow/") && !apiAllowed(who, req.method, pathname)) {
    if (who.role === "none") err(res, "This device is not paired with Overwatch", 401);
    else err(res, "Not allowed for this device", 403);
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
    const html = fs.readFileSync(path.join(APP_DIR, "pair.html"), "utf8")
      .replace("<head>", `<head>\n    <meta name="ow-client-ip" content="${escapeAttr(who.ip)}" />`);
    res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
    res.end(html);
    return;
  }
  if (who.role === "none" && reqPath.startsWith("/img/")) { err(res, "This device is not paired with Overwatch", 401); return; }

  // Resolve file path — try DATA_DIR first for data paths, then APP_DIR
  let filePath;
  const isDataPath = reqPath.startsWith("/img/");

  if (isDataPath) {
    const dataCandidate = path.join(DATA_DIR, reqPath);
    if (!dataCandidate.startsWith(path.resolve(DATA_DIR))) { err(res, "Forbidden", 403); return; }
    // Try DATA_DIR first, fall back to APP_DIR (e.g. placeholder floorplan)
    filePath = fs.existsSync(dataCandidate) ? dataCandidate : path.join(APP_DIR, reqPath);
  } else {
    filePath = path.join(APP_DIR, reqPath);
    if (!filePath.startsWith(path.resolve(APP_DIR))) { err(res, "Forbidden", 403); return; }
  }

  try {
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) filePath = path.join(filePath, "index.html");

    const ext  = path.extname(filePath).toLowerCase();
    const mime = MIME[ext] || "application/octet-stream";

    // For HTML pages: inject <base> tag for ingress routing, or a data attribute for direct access
    if (ext === ".html") {
      let html = fs.readFileSync(filePath, "utf8");
      // Ingress path header is only trusted from the ingress proxy itself.
      const ingressPath = who.via === "ingress" ? String(req.headers["x-ingress-path"] || "") : "";
      const clientIp = escapeAttr(who.ip);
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

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[HA-Overwatch] Server running at http://0.0.0.0:${PORT}`);
  console.log(`[HA-Overwatch] App directory:  ${APP_DIR}`);
  console.log(`[HA-Overwatch] Data directory: ${DATA_DIR}`);
  writeCustomComponent();
  setTimeout(startHAListener, 3000);
  startAutomationTraceMonitor();
});

/* ─── CUSTOM COMPONENT WRITER ──────────────────────────────── */
// The ha_overwatch integration lives as real files in ha-overwatch/integration/
// (copied to /opt/ha-overwatch/integration in the image, outside the served app
// folder). On start they are copied into HA's custom_components, with the
// integration key filled into const.py.
const INTEGRATION_DIR = process.env.OW_INTEGRATION_DIR || path.join(__dirname, "..", "integration", "ha_overwatch");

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
        fs.writeFileSync(dest, content.toString("utf8").replace("__OW_INTEGRATION_KEY__", auth.integrationKey()), "utf8");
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


/* ─── SERVER-SIDE HA STATE LISTENER ────────────────────────── */
// Keeps a persistent server-to-HA WebSocket connection through the Supervisor
// (supervisor token, so no login warnings in HA). Feeds the /ow/states cache,
// zone triggered state and the server-side switch cascade.

function startHAListener() {
  if (!process.env.SUPERVISOR_TOKEN) return;

  // Connection handling (login, heartbeat, reconnect with backoff) lives in
  // server-modules/ha-connection.js. This function only reacts to messages.
  const haConn = createHAConnection({
    url:   process.env.OW_HA_WS_URL || "ws://supervisor/core/api/websocket", // override only for local testing
    token: process.env.SUPERVISOR_TOKEN,
    nextId: () => haMsgId++,
    onReady: send => {
      haListenerSend = send; // expose for registry refresh endpoint
      haListenerConnected = true;
      haListenerReconnectCount++;
      haListenerLastMessageAt = Date.now();
      onHAReady(send);
    },
    onMessage: msg => {
      haListenerLastMessageAt = Date.now();
      handleMsg(msg);
    },
    onDisconnect: reason => {
      haListenerConnected = false;
      haListenerSend = null;
      rejectAllHaWsRequests(`HA connection lost (${reason})`);
      console.warn(`[HA-Overwatch] HA listener disconnected (${reason}); reconnecting`);
    },
  });

  const triggeredZones = {};  // "zone.id::sensor_id" -> bool, "zone.id" -> bool
  let   cachedZones    = [];  // refreshed every 60s and on auth_ok
  let   sensorToZones  = {};  // entityId -> [zone, ...] for fast lookup
  let   zoneCacheTimer = null; // tracked so we don't stack intervals on reconnect

  function refreshZoneCache() {
    cachedZones   = loadZones();
    sensorToZones = {};
    cachedZones.forEach(zone => {
      (zone.sensors || []).forEach(sid => {
        if (!sensorToZones[sid]) sensorToZones[sid] = [];
        sensorToZones[sid].push(zone);
      });
    });
    const sensorCount = Object.keys(sensorToZones).length;
    console.log(`[HA-Overwatch] Zone cache: ${cachedZones.length} zones, ${sensorCount} unique sensors tracked`);
  }

  // Runs after every successful login, including reconnects: HA forgets
  // subscriptions when the socket drops, so subscribe and refetch everything.
  function onHAReady(send) {
    Object.keys(serverHaStates).forEach(k => delete serverHaStates[k]);
    cameraBackoff.clear();
    refreshZoneCache();
    if (zoneCacheTimer) clearInterval(zoneCacheTimer);
    zoneCacheTimer = setInterval(refreshZoneCache, 60000); // keep cache fresh
    send({ type: "subscribe_events", event_type: "state_changed" });
    // Registry change events: new/changed floors, areas, devices and entities are picked up
    // without restarting the add-on (issue #8).
    HA_REGISTRY_EVENTS.forEach(event_type => send({ type: "subscribe_events", event_type }));
    // Requests sent on a previous socket will never be answered.
    Object.keys(haRegistryCallbacks).forEach(k => delete haRegistryCallbacks[k]);
    // Fetch all current entity states into cache for /ow/states endpoint
    send({ type: "get_states" });
    // Fetch HA registries through the same forced-refresh path used by the Sync button.
    refetchHARegistry();
  }

  function handleMsg(msg) {
    if (msg.type === "result" && settleHaWsRequest(msg)) return;
    // Populate serverHaStates from get_states response
    // Also handle registry responses
    if (msg.type === "result" && Array.isArray(msg.result)) {
      if (handleHARegistryResult(msg)) return;
      replaceServerHaStatesFromArray(msg.result, "websocket get_states");
      // Seed triggered zone state from current HA states — catches sensors already on at startup
      // Without this, zones stay un-triggered until the next state_changed event
      let seeded = 0;
      Object.values(serverHaStates).forEach(st => {
        if (st.entity_id && st.state) {
          if (sensorToZones[st.entity_id]) {
            onStateChanged(st.entity_id, st.state);
            seeded++;
          }
        }
      });
      if (seeded > 0) console.log(`[HA-Overwatch] Seeded triggered state for ${seeded} zone sensors`);
      return;
    }
    if (msg.type === "event" && HA_REGISTRY_EVENTS.includes(msg.event?.event_type)) {
      scheduleHARegistryRefresh(msg.event.event_type);
      return;
    }
    if (msg.type === "event" && msg.event?.event_type === "state_changed") {
      haListenerLastEventAt = Date.now();
      const { entity_id, new_state, old_state } = msg.event.data || {};
      if (!entity_id || !new_state) return;
      // Keep full state cache up to date
      serverHaStates[entity_id] = new_state;
      const inZone = !!sensorToZones[entity_id]?.length;
      if (inZone) {
        console.log(`[HA-Overwatch] state_changed: ${entity_id} → ${new_state.state} (zone sensor)`);
      }
      onStateChanged(entity_id, new_state.state || "");
      // Cascade switch state changes server-side so /ow/states stays consistent
      // without relying on any browser being connected
      cascadeSwitchState(entity_id, new_state.state || "", old_state ? old_state.state : null);
    }

    // Log a heartbeat every 50 events so we can confirm events are flowing
    if (msg.type === "event") {
      haListenerEventCount = (haListenerEventCount || 0) + 1;
      if (haListenerEventCount === 1) {
        console.log(`[HA-Overwatch] HA listener: first state_changed event received`);
      }
      if (haListenerEventCount % 50 === 0) {
        console.log(`[HA-Overwatch] HA listener: ${haListenerEventCount} events received`);
      }
    }
  }

  // Call a HA switch service via supervisor REST API (fire-and-forget)
  function callHASwitch(entityId, on) {
    if (!process.env.SUPERVISOR_TOKEN) return;
    // Update local cache immediately so next /ow/states poll reflects it
    // Create a stub if entity not yet in cache (e.g. newly created floor entity)
    serverHaStates[entityId] = {
      ...(serverHaStates[entityId] || { entity_id: entityId, attributes: {} }),
      state: on ? 'on' : 'off',
    };
    const body = JSON.stringify({ entity_id: entityId });
    const req = http.request({
      hostname: 'supervisor', port: 80,
      path: `/core/api/services/switch/${on ? 'turn_on' : 'turn_off'}`,
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.SUPERVISOR_TOKEN}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    }, res => res.resume());
    req.on('error', e => console.error(`[HA-Overwatch] callHASwitch error (${entityId}):`, e.message));
    req.write(body);
    req.end();
  }

  // Cascade switch state changes server-side — mirrors what app.js does in the browser
  // This ensures /ow/states is always consistent regardless of any browser being open
  function cascadeSwitchState(entityId, state, oldState) {
    // Only process overwatch switch entities — skip sensors, cameras, etc.
    if (!entityId.startsWith('switch.overwatch_')) return;
    // Cascade only a real flip between on and off. When HA restarts, its
    // switches pass through unavailable/unknown and come back restored; that
    // is not a user action and must not reset every zone and camera (#7).
    if (!isSwitchFlip(oldState, state)) return;
    const on = (state || '').toLowerCase() === 'on';

    // Zone master → all groups + zones
    if (entityId === 'switch.overwatch_zone_master') {
      console.log(`[HA-Overwatch] Cascade: zone master → ${on ? 'on' : 'off'}`);
      const allZones  = loadZones();
      const allGroups = loadGroups();
      allGroups.forEach(g => callHASwitch(`switch.overwatch_zone_group_${nameSlug(g.name) || g.id}`, on));
      allZones.forEach(z  => callHASwitch(`switch.overwatch_zone_${nameSlug(z.name) || z.id}`, on));
      return;
    }

    // Zone group → member zones
    if (entityId.startsWith('switch.overwatch_zone_group_')) {
      const slug = entityId.replace('switch.overwatch_zone_group_', '');
      const allGroups = loadGroups();
      const allZones  = loadZones();
      const group = allGroups.find(g => (nameSlug(g.name) || g.id) === slug);
      if (group) {
        console.log(`[HA-Overwatch] Cascade: zone group ${slug} → ${on ? 'on' : 'off'}`);
        (group.zone_ids || []).forEach(zid => {
          const z = allZones.find(z => z.id === zid);
          if (z) callHASwitch(`switch.overwatch_zone_${nameSlug(z.name) || z.id}`, on);
        });
      }
      return;
    }

    // Camera all → all camera zones + cameras
    if (entityId === 'switch.overwatch_camera_all') {
      console.log(`[HA-Overwatch] Cascade: camera all → ${on ? 'on' : 'off'}`);
      const allZones = loadZones();
      allZones.forEach(z => {
        if ((z.cameras || []).length > 0) {
          callHASwitch(`switch.overwatch_camera_zone_${nameSlug(z.name) || z.id}`, on);
          (z.cameras || []).forEach(camId => {
            const safe = camId.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_');
            callHASwitch(`switch.overwatch_camera_${safe}`, on);
          });
        }
      });
      return;
    }

    // Camera group → member camera zones + cameras
    if (entityId.startsWith('switch.overwatch_camera_group_')) {
      const slug = entityId.replace('switch.overwatch_camera_group_', '');
      const allGroups = loadGroups();
      const allZones  = loadZones();
      const group = allGroups.find(g => (nameSlug(g.name) || g.id) === slug);
      if (group) {
        console.log(`[HA-Overwatch] Cascade: camera group ${slug} → ${on ? 'on' : 'off'}`);
        (group.zone_ids || []).forEach(zid => {
          const z = allZones.find(z => z.id === zid);
          if (z && (z.cameras || []).length > 0) {
            callHASwitch(`switch.overwatch_camera_zone_${nameSlug(z.name) || z.id}`, on);
            (z.cameras || []).forEach(camId => {
              const safe = camId.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_');
              callHASwitch(`switch.overwatch_camera_${safe}`, on);
            });
          }
        });
      }
      return;
    }

    // Camera zone → member cameras
    if (entityId.startsWith('switch.overwatch_camera_zone_')) {
      const slug = entityId.replace('switch.overwatch_camera_zone_', '');
      const allZones = loadZones();
      const zone = allZones.find(z => (nameSlug(z.name) || z.id) === slug);
      if (zone && (zone.cameras || []).length > 0) {
        console.log(`[HA-Overwatch] Cascade: camera zone ${slug} → ${on ? 'on' : 'off'}`);
        (zone.cameras || []).forEach(camId => {
          const safe = camId.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_');
          callHASwitch(`switch.overwatch_camera_${safe}`, on);
        });
      }
      return;
    }

    // Zone floor → all zones on that floor
    if (entityId.startsWith('switch.overwatch_zone_floor_')) {
      const fid = entityId.replace('switch.overwatch_zone_floor_', '');
      const allZones  = loadZones();
      const allFloors = loadFloors();
      const isFirstFloor = allFloors.length === 0 || allFloors[0].id === fid;
      // Zones with no floor_id belong to the first floor
      const floorZones = allZones.filter(z => z.floor_id === fid || (!z.floor_id && isFirstFloor));
      console.log(`[HA-Overwatch] Zone floor cascade: fid=${fid}, allZones=${allZones.length}, matched=${floorZones.length}`);
      floorZones.forEach(z => callHASwitch(`switch.overwatch_zone_${nameSlug(z.name) || z.id}`, on));
      return;
    }

    // Camera floor → all camera zones + cameras on that floor
    if (entityId.startsWith('switch.overwatch_camera_floor_')) {
      const fid = entityId.replace('switch.overwatch_camera_floor_', '');
      const allZones  = loadZones();
      const allFloors = loadFloors();
      const isFirstFloor = allFloors.length === 0 || allFloors[0].id === fid;
      // Zones with no floor_id belong to the first floor
      const floorZones = allZones.filter(z =>
        (z.floor_id === fid || (!z.floor_id && isFirstFloor)) && (z.cameras || []).length > 0);
      console.log(`[HA-Overwatch] Camera floor cascade: fid=${fid}, allZones=${allZones.length}, matched=${floorZones.length}`);
      floorZones.forEach(z => {
        callHASwitch(`switch.overwatch_camera_zone_${nameSlug(z.name) || z.id}`, on);
        (z.cameras || []).forEach(camId => {
          const safe = camId.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_');
          callHASwitch(`switch.overwatch_camera_${safe}`, on);
        });
      });
      return;
    }
  }

  function onStateChanged(entityId, state) {
    const zones = sensorToZones[entityId];
    if (!zones || !zones.length) return; // not a tracked sensor — fast exit

    console.log(`[HA-Overwatch] Sensor state: ${entityId} → ${state} (affects ${zones.length} zone(s))`);
    const triggered = ["on","open","detected","home","triggered","motion"]
      .includes((state || "").toLowerCase());

    zones.forEach(zone => {
      const wasTriggered = !!triggeredZones[zone.id];
      triggeredZones[`${zone.id}::${entityId}`] = triggered;
      const zoneNowTriggered = (zone.sensors || []).some(sid =>
        triggeredZones[`${zone.id}::${sid}`] === true);
      if (zoneNowTriggered !== wasTriggered) {
        triggeredZones[zone.id] = zoneNowTriggered;
        // Update global state so /ow/triggered endpoint reflects current state
        const slug = nameSlug(zone.name) || zone.id;
        globalTriggeredZones[slug] = zoneNowTriggered;
        pushBinarySensor(zone, zoneNowTriggered);
      }
    });
  }

  function pushBinarySensor(zone, isTriggered) {
    // Disabled in 0.05.06-server-hotfix1: generated binary_sensor entities poll /ow/triggered.
    // Direct /api/states pushes can leave stale triggered states after entity exclusions/reloads.
    return;
    if (!process.env.SUPERVISOR_TOKEN) return;
    const slug     = nameSlug(zone.name) || zone.id;
    const entityId = `binary_sensor.overwatch_zone_${slug}_triggered`;
    const name     = `Zone Triggered: ${zone.name || zone.id}`;
    console.log(`[HA-Overwatch] Binary sensor push: ${entityId} → ${isTriggered ? "on" : "off"}`);
    const body = JSON.stringify({
      state: isTriggered ? "on" : "off",
      attributes: { friendly_name: name, device_class: "motion" },
    });
    const req = http.request({
      hostname: "supervisor",
      port:     80,
      path:     `/core/api/states/${entityId}`,
      method:   "POST",
      headers:  {
        "Authorization":  `Bearer ${process.env.SUPERVISOR_TOKEN}`,
        "Content-Type":   "application/json",
        "Content-Length": Buffer.byteLength(body),
      },
    }, res => {
      console.log(`[HA-Overwatch] Binary sensor push response: ${res.statusCode} for ${entityId}`);
      res.resume();
    });
    req.on("error", e => console.error(`[HA-Overwatch] Binary sensor push error: ${e.message}`));
    req.write(body);
    req.end();
  }

  haConn.start();
}

// WebSocket proxy — only active in add-on mode (SUPERVISOR_TOKEN present).
// Uses the ha_token stored in ui.yaml (entered once by user in Settings).
// This is the only reliable way to authenticate with HA Core WebSocket from an add-on.
server.on("upgrade", (req, socket, head) => {
  const supervisorToken = process.env.SUPERVISOR_TOKEN;
  if (!supervisorToken) { socket.destroy(); return; }
  // Full HA API access: only for admins who came through HA ingress.
  if (auth.identify(req).role !== "admin") {
    console.warn("[HA-Overwatch] WS proxy refused: not an ingress (admin) connection");
    try { socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); } catch {}
    socket.destroy();
    return;
  }

  const url = req.url || "";
  if (!url.includes("websocket")) { socket.destroy(); return; }

  console.log("[HA-Overwatch] WebSocket → proxying to HA");

  // Cache browser WS key before async operations
  socket._cachedKey = req.headers["sec-websocket-key"] || "";

  // Load ha_token from ui.yaml — the user enters this once in Settings
  const cfg      = loadConfig();
  const haToken  = cfg.ha_token || "";

  if (!haToken) {
    console.log("[HA-Overwatch] WS proxy: no ha_token in ui.yaml — browser must connect directly");
    // Don't proxy — let browser handle it (will fail without token, shows message to user)
    socket.destroy();
    return;
  }

  openWSProxy(socket, haToken);
});

function openWSProxy(socket, haToken) {
  const crypto     = require("crypto");
  const browserKey = socket._cachedKey || "";

  // Complete the browser WebSocket handshake
  const acceptKey = crypto.createHash("sha1")
    .update(browserKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
    .digest("base64");

  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
    "Upgrade: websocket\r\n" +
    "Connection: Upgrade\r\n" +
    `Sec-WebSocket-Accept: ${acceptKey}\r\n` +
    "\r\n"
  );

  // Connect via supervisor API — avoids external auth/login warning events
  const supervisorTok = process.env.SUPERVISOR_TOKEN || "";
  const haReq = http.request({
    hostname: "supervisor",
    port:     80,
    path:     "/core/api/websocket",
    headers: {
      "Host":                  "supervisor",
      "Upgrade":               "websocket",
      "Connection":            "Upgrade",
      "Sec-WebSocket-Key":     crypto.randomBytes(16).toString("base64"),
      "Sec-WebSocket-Version": "13",
      "Authorization":         `Bearer ${supervisorTok}`,
    },
  });

  haReq.on("upgrade", (haRes, haSocket, haHead) => {
    console.log("[HA-Overwatch] WS proxy: HA upgrade successful");

    let authState = "waiting_for_ha"; // waiting_for_ha → forwarded_to_browser → done
    let haBuf     = haHead.length > 0 ? Buffer.from(haHead) : Buffer.alloc(0);
    let broBuf    = Buffer.alloc(0); // browser data buffer during auth

    // HA → Browser
    function processHAData(chunk) {
      if (authState === "done") { try { socket.write(chunk); } catch {} return; }
      haBuf = Buffer.concat([haBuf, chunk]);
      const payload = extractWsPayload(haBuf);
      if (payload === null) return;

      try {
        const msg = JSON.parse(payload);
        console.log("[HA-Overwatch] WS proxy HA msg:", msg.type);

        if (authState === "waiting_for_ha" && msg.type === "auth_required") {
          // Self-auth using SUPERVISOR_TOKEN — don't involve browser
          const tok = process.env.SUPERVISOR_TOKEN || haToken;
          sendWsFrame(haSocket, JSON.stringify({ type: "auth", access_token: tok }));
          haBuf = Buffer.alloc(0);
          authState = "forwarded_to_browser";
          return;
        }

        if (msg.type === "auth_ok" || msg.type === "auth_invalid") {
          console.log("[HA-Overwatch] WS proxy: auth result from HA:", msg.type);
          try { socket.write(haBuf); } catch {}
          haBuf = Buffer.alloc(0);
          authState = "done";
          // Flush any buffered browser data
          if (broBuf.length > 0) { try { haSocket.write(broBuf); } catch {} broBuf = Buffer.alloc(0); }
          return;
        }
      } catch {}

      try { socket.write(haBuf); } catch {}
      haBuf = Buffer.alloc(0);
      authState = "done";
    }

    // Browser → HA: intercept auth message and replace token
    function processBrowserData(chunk) {
      // Always inspect browser data for auth messages first — even after authState=done.
      // The browser sends its auth token AFTER receiving auth_ok (because it processed
      // auth_required → sends auth token). By then authState is already "done" and without
      // this guard the browser's auth message gets forwarded to HA, which closes the
      // connection with code 1000 since it already authenticated successfully.
      const parsed = tryParseWsFrame(chunk);
      if (parsed !== null) {
        try {
          const msg = JSON.parse(parsed);
          if (msg.type === "auth") {
            // Silently discard — proxy already authenticated via SUPERVISOR_TOKEN.
            // Never forward browser auth messages to HA regardless of authState.
            if (authState !== "done") broBuf = Buffer.alloc(0);
            console.log("[HA-Overwatch] WS proxy: suppressed browser auth message (authState=" + authState + ")");
            return;
          }
        } catch {}
      }

      if (authState === "done") { try { haSocket.write(chunk); } catch {} return; }

      // Buffer browser data during auth exchange
      broBuf = Buffer.concat([broBuf, chunk]);
      const payload = extractWsPayload(broBuf);
      if (payload === null) return;

      try {
        const msg = JSON.parse(payload);
        if (msg.type === "auth") {
          // Discard — already authed with SUPERVISOR_TOKEN when HA sent auth_required
          console.log("[HA-Overwatch] WS proxy: discarding browser auth (already authed via supervisor)");
          broBuf = Buffer.alloc(0);
          return;
        }
      } catch {}

      // Not an auth message — forward as-is
      try { haSocket.write(broBuf); } catch {}
      broBuf = Buffer.alloc(0);
    }

    if (haBuf.length > 0) processHAData(Buffer.alloc(0));
    haSocket.on("data",  processHAData);
    haSocket.on("end",   () => { try { socket.end();     } catch {} });
    haSocket.on("error", e  => { console.error("[HA-Overwatch] WS HA error:", e.message); socket.destroy(); });

    socket.on("data",  processBrowserData);
    socket.on("end",   () => { try { haSocket.end();    } catch {} });
    socket.on("error", () => { haSocket.destroy(); });
  });

  haReq.on("error", e => {
    console.error("[HA-Overwatch] WS proxy request error:", e.message);
    socket.destroy();
  });
  haReq.end();
}

// Extract payload string from a WebSocket frame (text frames only, unmasked)
// Try to parse the FIRST WebSocket text frame from buf (handles masked browser frames).
// Returns the payload string if a complete frame is found, null otherwise.
// Unlike extractWsPayload, this handles masked frames from the browser side.
function tryParseWsFrame(buf) {
  if (buf.length < 2) return null;
  const opcode = buf[0] & 0x0f;
  if (opcode !== 1) return null; // only text frames
  const masked = (buf[1] & 0x80) !== 0;
  let len = buf[1] & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2); offset = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    const hi = buf.readUInt32BE(2); const lo = buf.readUInt32BE(6);
    if (hi > 0) return null;
    len = lo; offset = 10;
  }
  if (masked) offset += 4;
  if (buf.length < offset + len) return null;
  const payload = Buffer.from(buf.slice(offset, offset + len));
  if (masked) {
    const mask = buf.slice(offset - 4, offset);
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
  }
  return payload.toString("utf8");
}

function extractWsPayload(buf) {
  if (buf.length < 2) return null;
  const firstByte  = buf[0];
  const secondByte = buf[1];
  const opcode     = firstByte & 0x0f;
  if (opcode !== 1) return null; // only handle text frames
  const masked = (secondByte & 0x80) !== 0;
  let len    = secondByte & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    // 8-byte extended length — used for large frames like get_states response
    if (buf.length < 10) return null;
    const hi = buf.readUInt32BE(2);
    const lo = buf.readUInt32BE(6);
    if (hi > 0) return null; // >4GB, not realistic
    len = lo;
    offset = 10;
  }
  if (masked) offset += 4;
  if (buf.length < offset + len) return null;
  const payload = Buffer.from(buf.slice(offset, offset + len));
  if (masked) {
    const mask = buf.slice(offset - 4, offset);
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
  }
  return payload.toString("utf8");
}

// Write an unmasked WebSocket text frame to a socket
function sendWsFrame(sock, text) {
  const payload = Buffer.from(text, "utf8");
  const len     = payload.length;
  let   header;
  if      (len < 126)   header = Buffer.from([0x81, len]);
  else if (len < 65536) header = Buffer.from([0x81, 126, (len >> 8) & 0xff, len & 0xff]);
  else return;
  try { sock.write(Buffer.concat([header, payload])); } catch {}
}



/* ── Managed alarm response automations (0.05.22) ────────────── */
const ALARM_RESPONSE_SCOPES = ["shared", "triggered_armed", "triggered_disarmed"];
const ALARM_RESPONSE_ACTION_KEYS = ["notify", "lights", "scripts", "automations", "sirens"];

function _cleanList(value) {
  return (Array.isArray(value) ? value : [])
    .map(v => typeof v === "string" ? v : (v?.entity_id || v?.id || v?.name || ""))
    .map(v => String(v || "").trim())
    .filter(Boolean);
}

function _duration(value, fallback = "00:00:00") {
  const s = String(value || "").trim();
  const m = s.match(/^(\d{1,2}):(\d{1,2}):(\d{1,2})$/);
  if (!m) return fallback;
  return [m[1], m[2], m[3]].map(v => String(Math.max(0, parseInt(v, 10) || 0)).padStart(2, "0")).join(":");
}
function _durationForHA(value) { const d = _duration(value); return d === "00:00:00" ? null : d; }
function alarmResponseAction(action, fallbackType = "light") {
  const a = (action && typeof action === "object") ? action : {};
  const entities = _cleanList(a.entities);
  const targets  = _cleanList(a.targets);
  const type = String(a.type || a.kind || fallbackType || "light");
  const enabled = !!a.enabled || !!a.auto_zones || entities.length > 0 || targets.length > 0 || !!a.title || !!a.message || (a.clear_mode && a.clear_mode !== "none");
  return { id:String(a.id || `resp_${Math.random().toString(36).slice(2,9)}`), type, enabled, entities, targets, title:String(a.title || ''), message:String(a.message || ''), auto_zones:!!a.auto_zones, trigger_for:_duration(a.trigger_for || a.for_duration || "00:00:00"), clear_mode:String(a.clear_mode || "none"), clear_for:_duration(a.clear_for || "00:00:00"), condition_mode:String(a.condition_mode || "always"), time_after:String(a.time_after || "00:00"), time_before:String(a.time_before || "23:59"), condition_entity:String(a.condition_entity || "") };
}
function _legacyResponseActions(raw) { const out = []; const add = (key, type) => { if (!raw?.[key]) return; const a = alarmResponseAction(raw[key], type); if (a.enabled) out.push(a); }; add("notify", "notify"); add("sirens", "siren"); add("lights", "light"); add("scripts", "script"); add("automations", "automation"); return out; }
function alarmResponseSet(alarm, scope) { const responses = (alarm?.responses && typeof alarm.responses === "object") ? alarm.responses : {}; const raw = (responses[scope] && typeof responses[scope] === "object") ? responses[scope] : {}; const actions = Array.isArray(raw.actions) ? raw.actions.map(a => alarmResponseAction(a, a?.type || "light")) : _legacyResponseActions(raw); return { actions }; }

function alarmResponseAutomationId(alarm, scope) {
  const slug = nameSlug(alarm?.name) || alarm?.id || "alarm";
  return `ow_alarm_${slug}_${scope}_response`;
}

function alarmTriggerBinaryEntity(alarm, scope) {
  const slug = nameSlug(alarm?.name) || alarm?.id || "alarm";
  return `binary_sensor.overwatch_alarm_${slug}_${scope}`;
}

function _asTargetValue(ids) {
  const list = _cleanList(ids);
  return list.length === 1 ? list[0] : list;
}

function _pushDomainServiceActions(actions, entityIds, fallbackDomain, service = "turn_on") {
  const byDomain = new Map();
  _cleanList(entityIds).forEach(entityId => {
    const domain = entityId.includes(".") ? entityId.split(".")[0] : fallbackDomain;
    if (!byDomain.has(domain)) byDomain.set(domain, []);
    byDomain.get(domain).push(entityId);
  });
  for (const [domain, ids] of byDomain.entries()) {
    if (!ids.length) continue;
    actions.push({ action: `${domain}.${service}`, target: { entity_id: _asTargetValue(ids) } });
  }
}

function _cameraToOverwatchSwitch(entityId) {
  const id = String(entityId || "").trim();
  if (!id) return "";
  if (id.startsWith("switch.overwatch_camera_")) return id;
  if (!id.startsWith("camera.")) return id;
  const bare = id.slice("camera.".length).replace(/[.-]/g, "_");
  return `switch.overwatch_camera_${bare}`;
}


function _serverEntityHidden(entityId) { const id = String(entityId || ""); if (!id) return true; const st = serverHaStates[id]; if (st?.attributes?.hidden_by || st?.attributes?.disabled_by) return true; try { const reg = (haRegistry.entities || []).find(e => e.entity_id === id || e.id === id); if (reg?.hidden_by || reg?.disabled_by) return true; } catch {} return false; }
function _zoneResponseEntities(zone, key) { const hidden = new Set((zone?.ha_excluded_entities || zone?.hidden_entities || zone?.excluded_entities || []).map(String)); return _cleanList(zone?.[key] || []).filter(entityId => !hidden.has(String(entityId))).filter(entityId => !_serverEntityHidden(entityId)); }
function resolveAlarmResponseEntities(alarm, responseKey, action) { const manual = _cleanList(action?.entities || []); if (!action?.auto_zones) return [...new Set(manual)].filter(entityId => !_serverEntityHidden(entityId)); const selectedZones = alarmSelectedZones(alarm, loadZones(), loadGroups(), loadFloors()); const fromZones = selectedZones.flatMap(zone => _zoneResponseEntities(zone, responseKey)); return [...new Set([...fromZones, ...manual])].filter(entityId => !_serverEntityHidden(entityId)); }
function alarmCleanupAutomationId(alarm, scope) { const slug = nameSlug(alarm?.name) || alarm?.id || "alarm"; return `ow_alarm_${slug}_${scope}_cleanup_response`; }
function _scopeTriggerEntities(alarm, scope) { if (scope === "shared") return [alarmTriggerBinaryEntity(alarm, "triggered_armed"), alarmTriggerBinaryEntity(alarm, "triggered_disarmed")]; return [alarmTriggerBinaryEntity(alarm, scope)]; }
function _scopeLabel(scope) { if (scope === "shared") return "Triggered Armed & Disarmed"; return scope === "triggered_armed" ? "Triggered Armed" : "Triggered Disarmed"; }
function _responseActionConditions(action) { const mode = action.condition_mode || "always"; if (mode === "night") return [{ condition:"state", entity_id:"sun.sun", state:"below_horizon" }]; if (mode === "time") { const cond = { condition:"time" }; if (action.time_after) cond.after = action.time_after; if (action.time_before) cond.before = action.time_before; return [cond]; } if (mode === "entity" && action.condition_entity) return [{ condition:"state", entity_id: action.condition_entity, state:"on" }]; return []; }
function _responseActionTargets(alarm, action) { if (action.type === "light") return resolveAlarmResponseEntities(alarm, "lights", action); if (action.type === "siren") return resolveAlarmResponseEntities(alarm, "sirens", action); if (action.type === "script") return _cleanList(action.entities); if (action.type === "automation") return _cleanList(action.entities); return _cleanList(action.entities); }
function _serviceSequenceForResponseAction(alarm, scope, action) { const alarmName = alarm?.name || alarm?.id || "Alarm"; const seq = []; if (action.type === "notify") { const targets = action.targets.length ? action.targets : ["notify.notify"]; targets.forEach(target => { const svc = String(target || "notify.notify").startsWith("notify.") ? String(target).slice("notify.".length) : String(target || "notify"); const title = (action.title || `HA-Overwatch - Alarm - ${alarmName}`).replace(/\{\{\s*alarm_name\s*\}\}/g, alarmName).replace(/\{\{\s*trigger_scope\s*\}\}/g, scope); const message = (action.message || (scope === "triggered_armed" ? `Alarm ${alarmName} triggered while armed.` : `Alarm ${alarmName} triggered while disarmed.`)).replace(/\{\{\s*alarm_name\s*\}\}/g, alarmName).replace(/\{\{\s*trigger_scope\s*\}\}/g, scope); seq.push({ action: `notify.${svc}`, data: { title, message } }); }); } else if (action.type === "light") _pushDomainServiceActions(seq, _responseActionTargets(alarm, action), "light", "turn_on"); else if (action.type === "siren") _pushDomainServiceActions(seq, _responseActionTargets(alarm, action), "siren", "turn_on"); else if (action.type === "script") _pushDomainServiceActions(seq, _responseActionTargets(alarm, action), "script", "turn_on"); else if (action.type === "automation") { const ids = _responseActionTargets(alarm, action); if (ids.length) seq.push({ action: "automation.trigger", target: { entity_id: _asTargetValue(ids) }, data: { skip_condition: true } }); } return seq; }
function _cleanupSequenceForResponseAction(alarm, action) { const seq = []; if (!action.clear_mode || action.clear_mode === "none") return seq; if (action.type === "light") _pushDomainServiceActions(seq, _responseActionTargets(alarm, action), "light", "turn_off"); if (action.type === "siren") _pushDomainServiceActions(seq, _responseActionTargets(alarm, action), "siren", "turn_off"); return seq; }
function _triggerWithFor(entity_id, fields = {}, duration = "00:00:00") { const t = { trigger: "state", entity_id, ...fields }; const f = _durationForHA(duration); if (f) t.for = f; return t; }
function buildAlarmCleanupAutomation(alarm, scope) { const candidates = (alarmResponseSet(alarm, scope).actions || []).filter(a => a.enabled && a.clear_mode && a.clear_mode !== "none" && _cleanupSequenceForResponseAction(alarm, a).length); if (!candidates.length) return null; const alarmSwitch = alarmSwitchEntityIds(alarm)[0]; const triggerEntities = _scopeTriggerEntities(alarm, scope); const triggers = [], choices = []; candidates.forEach((a, idx) => { const idBase = `cleanup_${a.id || idx}`; if (a.clear_mode === "when_alarm_clears" || a.clear_mode === "when_alarm_clears_or_disarmed") triggerEntities.forEach((entityId, entityIdx) => triggers.push({ ..._triggerWithFor(entityId, { from:"on", to:"off" }, a.clear_for), id: `${idBase}_clear_${entityIdx}` })); if ((a.clear_mode === "when_alarm_disarmed" || a.clear_mode === "when_alarm_clears_or_disarmed") && alarmSwitch) triggers.push({ ..._triggerWithFor(alarmSwitch, { to:"off" }, a.clear_for), id: `${idBase}_disarm` }); choices.push({ conditions: [{ condition:"trigger", id:[`${idBase}_clear_0`, `${idBase}_clear_1`, `${idBase}_disarm`] }, ..._responseActionConditions(a)], sequence:_cleanupSequenceForResponseAction(alarm, a) }); }); if (!triggers.length || !choices.length) return null; const autoId = alarmCleanupAutomationId(alarm, scope); const alarmName = alarm?.name || alarm?.id || "Alarm"; return { id:autoId, alias:`HA-Overwatch - Alarm - ${alarmName} - ${_scopeLabel(scope)} Response Cleanup`, description:"Managed by HA-Overwatch alarm response cleanup profile", variables:{ ow_id:autoId, ow_name:`Alarm ${alarmName} ${scope} response cleanup`, ow_managed:true, ow_type:"alarm_response", ow_alarm_id:alarm?.id || null, ow_alarm_name:alarmName, ow_trigger_scope:scope, ow_cleanup:true }, mode:"restart", triggers, conditions:[], actions:[{ choose: choices }] }; }

function buildAlarmResponseActions(alarm, scope) { return (alarmResponseSet(alarm, scope).actions || []).filter(a => a.enabled).map(a => ({ action:a, sequence:_serviceSequenceForResponseAction(alarm, scope, a) })).filter(x => x.sequence.length); }
function buildAlarmResponseAutomation(alarm, scope) { const autoId = alarmResponseAutomationId(alarm, scope); const alarmName = alarm?.name || alarm?.id || "Alarm"; const triggerEntities = _scopeTriggerEntities(alarm, scope); const responseSteps = buildAlarmResponseActions(alarm, scope); if (!responseSteps.length) return null; const triggers = []; responseSteps.forEach((step, idx) => triggerEntities.forEach((entityId, entityIdx) => triggers.push({ ..._triggerWithFor(entityId, { to:"on" }, step.action.trigger_for), id:`response_${step.action.id || idx}_${entityIdx}` }))); const choices = responseSteps.map((step, idx) => ({ conditions:[{ condition:"trigger", id:triggerEntities.map((_, entityIdx) => `response_${step.action.id || idx}_${entityIdx}`) }, ..._responseActionConditions(step.action)], sequence:step.sequence })); return { id:autoId, alias:`HA-Overwatch - Alarm - ${alarmName} - ${_scopeLabel(scope)} Response`, description:"Managed by HA-Overwatch alarm response profile", variables:{ ow_id:autoId, ow_name:`Alarm ${alarmName} ${scope} response`, ow_managed:true, ow_type:"alarm_response", ow_alarm_id:alarm?.id || null, ow_alarm_name:alarmName, ow_trigger_scope:scope }, mode:"parallel", triggers, conditions:[], actions:[{ choose: choices }] }; }

function _getHARequestConfig() {
  const cfg = getHAConfig(loadConfig());
  if (!cfg.ha_url && !process.env.SUPERVISOR_TOKEN) throw new Error("HA not configured");
  if (process.env.SUPERVISOR_TOKEN) {
    return { lib: http, hostname: "supervisor", port: 80, basePath: "/core", token: process.env.SUPERVISOR_TOKEN };
  }
  const u = new URL(cfg.ha_url.replace(/\/$/, ""));
  return { lib: u.protocol === "https:" ? https : http, hostname: u.hostname, port: parseInt(u.port) || (u.protocol === "https:" ? 443 : 80), basePath: "", token: cfg.ha_token };
}

function _haApiRequest(method, apiPath, payload = null) {
  const { lib, hostname, port, basePath, token } = _getHARequestConfig();
  const body = payload == null ? "" : JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    const req = lib.request({
      hostname,
      port,
      method,
      path: `${basePath}${apiPath}`,
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
      },
    }, res => {
      let data = "";
      res.on("data", c => data += c);
      res.on("end", () => resolve({ status: res.statusCode || 0, body: data }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function _reloadHAAutomations() {
  try { await _haApiRequest("POST", "/api/services/automation/reload", null); }
  catch (e) { console.warn("[OW-AlarmResponse] automation.reload failed:", e.message); }
}

async function _pushManagedAlarmAutomation(haAuto) {
  const res = await _haApiRequest("POST", `/api/config/automation/config/${haAuto.id}`, haAuto);
  if (res.status < 200 || res.status >= 300) throw new Error(`HA rejected ${haAuto.id}: ${res.status} ${res.body}`);
  return { id: haAuto.id, status: res.status };
}

async function _deleteManagedAlarmAutomation(id) {
  const res = await _haApiRequest("DELETE", `/api/config/automation/config/${id}`, null);
  // 404 and HA's 400 "Resource not found" are acceptable for stale/non-existing generated automations.
  if (res.status === 404 || (res.status === 400 && /Resource not found/i.test(String(res.body || "")))) {
    return { id, status: res.status, missing: true };
  }
  if (res.status < 200 || res.status >= 300) throw new Error(`HA delete rejected ${id}: ${res.status} ${res.body}`);
  return { id, status: res.status };
}


function isManagedAlarmResponseAutomationId(id) {
  return /^ow_alarm_.+_(?:shared|triggered_(?:armed|disarmed))(?:_cleanup)?_response$/.test(String(id || ""));
}

function readAlarmResponseAutomationIdsFromDisk() {
  const ids = new Set();
  const candidates = [
    "/config/automations.yaml",
    path.join(DATA_DIR, "automations.yaml"),
    path.join(DATA_DIR, "config", "automations.yaml"),
  ];
  for (const file of candidates) {
    try {
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, "utf8");
      const re = /(?:^|\n)\s*(?:-\s*)?id:\s*["']?(ow_alarm_[A-Za-z0-9_]+_(?:shared|triggered_(?:armed|disarmed))(?:_cleanup)?_response)["']?/g;
      let m;
      while ((m = re.exec(text))) ids.add(m[1]);
    } catch (e) {
      console.warn(`[OW-AlarmResponse] failed scanning ${file}: ${e.message}`);
    }
  }
  return [...ids];
}

async function listManagedAlarmResponseAutomationIds() {
  const ids = new Set();

  // Preferred: HA automation config API. It returns parsed automation configs including id/variables.
  try {
    const res = await _haApiRequest("GET", "/api/config/automation/config", null);
    if (res.status >= 200 && res.status < 300 && res.body) {
      const parsed = JSON.parse(res.body);
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.automations) ? parsed.automations : []);
      for (const auto of list) {
        const id = String(auto?.id || "");
        const vars = auto?.variables || {};
        if (isManagedAlarmResponseAutomationId(id) || vars.ow_type === "alarm_response") {
          if (id) ids.add(id);
        }
      }
    }
  } catch (e) {
    console.warn(`[OW-AlarmResponse] HA automation list scan failed: ${e.message}`);
  }

  // Fallback/backup: direct disk scan in add-on mode.
  readAlarmResponseAutomationIdsFromDisk().forEach(id => ids.add(id));
  return [...ids];
}

async function syncAlarmResponseAutomations(alarms = loadAlarms()) {
  const pushed = [];
  const deleted = [];
  const stale_deleted = [];
  const errors = [];
  const expectedIds = new Set();

  for (const alarm of (alarms || [])) {
    for (const scope of ALARM_RESPONSE_SCOPES) {
      const autoId = alarmResponseAutomationId(alarm, scope);
      const cleanupId = alarmCleanupAutomationId(alarm, scope);
      expectedIds.add(autoId);
      expectedIds.add(cleanupId);
      const haAuto = buildAlarmResponseAutomation(alarm, scope);
      const cleanupAuto = buildAlarmCleanupAutomation(alarm, scope);
      try {
        if (haAuto) pushed.push(await _pushManagedAlarmAutomation(haAuto));
        else deleted.push(await _deleteManagedAlarmAutomation(autoId));
      } catch (e) {
        console.warn(`[OW-AlarmResponse] ${autoId}: ${e.message}`);
        errors.push({ id: autoId, error: e.message });
      }
      try {
        if (cleanupAuto) pushed.push(await _pushManagedAlarmAutomation(cleanupAuto));
        else deleted.push(await _deleteManagedAlarmAutomation(cleanupId));
      } catch (e) {
        console.warn(`[OW-AlarmResponse] ${cleanupId}: ${e.message}`);
        errors.push({ id: cleanupId, error: e.message });
      }
    }
  }

  // Delete generated alarm response automations for alarms that no longer exist, or old IDs left behind after rename.
  try {
    const existingGeneratedIds = await listManagedAlarmResponseAutomationIds();
    for (const id of existingGeneratedIds) {
      if (expectedIds.has(id)) continue;
      try {
        stale_deleted.push(await _deleteManagedAlarmAutomation(id));
      } catch (e) {
        console.warn(`[OW-AlarmResponse] stale ${id}: ${e.message}`);
        errors.push({ id, error: e.message });
      }
    }
  } catch (e) {
    console.warn(`[OW-AlarmResponse] stale automation cleanup failed: ${e.message}`);
    errors.push({ id: "stale_alarm_response_cleanup", error: e.message });
  }

  await _reloadHAAutomations();
  return { ok: errors.length === 0, pushed, deleted, stale_deleted, errors };
}

/* ── Automation action controls ───────────────────────────── */
function _autoDuration(value) {
  const s = String(value || '').trim();
  const m = s.match(/^(\d{1,2}):(\d{1,2}):(\d{1,2})$/);
  if (!m) return null;
  const out = [m[1], m[2], m[3]].map(v => String(Math.max(0, parseInt(v,10)||0)).padStart(2,'0')).join(':');
  return out === '00:00:00' ? null : out;
}
function _automationActionConditions(a) {
  const mode = String(a?.condition_mode || 'always');
  if (mode === 'night') return [{ condition:'state', entity_id:'sun.sun', state:'below_horizon' }];
  if (mode === 'time') {
    const c = { condition:'time' };
    if (a.time_after) c.after = a.time_after;
    if (a.time_before) c.before = a.time_before;
    return [c];
  }
  if (mode === 'entity' && a.condition_entity) return [{ condition:'state', entity_id:a.condition_entity, state:'on' }];
  return [];
}
function _turnOffActionFor(actionObj) {
  const action = String(actionObj?.action || actionObj?.service || '');
  const dot = action.indexOf('.');
  if (dot < 0) return null;
  const domain = action.slice(0, dot);
  if (!['light','siren','switch'].includes(domain)) return null;
  return { action: `${domain}.turn_off`, target: actionObj.target || {} };
}
function _jinjaString(value) {
  return String(value || '').replace(/'/g, "\\'");
}
function _sourceClearExpr(sourceClearSources = []) {
  const seen = new Set();
  const parts = [];
  (sourceClearSources || []).forEach(src => {
    const entityId = String(src?.entity_id || '').trim();
    const activeState = String(src?.active_state || 'on').trim();
    if (!entityId) return;
    const key = `${entityId}::${activeState}`;
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(`not is_state('${_jinjaString(entityId)}', '${_jinjaString(activeState)}')`);
  });
  return parts.length ? parts.join(' and ') : "is_state(trigger.entity_id, 'off')";
}
function _sourceClearTemplate(sourceClearSources = []) {
  return `{{ ${_sourceClearExpr(sourceClearSources)} }}`;
}
function _clearTemplateForAction(a, sourceClearSources = []) {
  const conds = Array.isArray(a?.clear_conditions) && a.clear_conditions.length ? a.clear_conditions : ['source_clear'];
  const parts = [];
  if (conds.includes('source_clear')) parts.push(_sourceClearExpr(sourceClearSources));
  if (conds.includes('alarm_not_triggered')) parts.push("states.binary_sensor | selectattr('entity_id','match','binary_sensor\\.overwatch_alarm_.*triggered') | selectattr('state','eq','on') | list | count == 0");
  if (!parts.length) parts.push(_sourceClearExpr(sourceClearSources));
  const op = (a?.clear_match === 'any') ? ' or ' : ' and ';
  return `{{ ${parts.join(op)} }}`;
}
function _withContinueOnError(actionObj) {
  if (actionObj && actionObj.action) actionObj.continue_on_error = true;
  return actionObj;
}
function _pushDynamicTurnOff(seq, a, actionObj, sourceClearSources = []) {
  const clearMode = String(a?.clear_mode || 'none');
  const offAction = _turnOffActionFor(actionObj);
  if (!offAction || clearMode === 'none') return;
  const clearFor = _autoDuration(a?.clear_for) || '00:00:00';
  if (clearMode === 'source_clears' || clearMode === 'conditions') return;
  if (clearMode === 'after_delay') {
    if (clearFor !== '00:00:00') seq.push({ delay: clearFor });
    seq.push(_withContinueOnError(offAction));
  }
}
function buildAutomationActionBranch(a, actionObj, sourceClearSources = [], auto = null) {
  const seq = [];
  const startDelay = _autoDuration(a?.trigger_for);
  if (startDelay) seq.push({ delay: startDelay });
  seq.push(_withContinueOnError(actionObj));
  if (_actionNeedsLifecycleEvent(a, actionObj)) seq.push(_actionLifecycleEventAction(auto, a));
  _pushDynamicTurnOff(seq, a, actionObj, sourceClearSources);
  const triggerFilterCondition = _actionTriggerFilterCondition(a, sourceClearSources);
  const conditions = [...(triggerFilterCondition ? [triggerFilterCondition] : []), ..._automationActionConditions(a)];
  if (conditions.length) return { choose: [{ conditions, sequence: seq }] };
  return { sequence: seq };
}
function pushAutomationAction(actions, a, actionObj, sourceClearSources = []) {
  actions.push(buildAutomationActionBranch(a, actionObj, sourceClearSources, null));
}

function _resolveAutomationScopedEntityIds(a, key, zoneList, groupList, floorList) {
  const out = new Set();
  const hiddenForZone = zone => new Set((zone?.ha_excluded_entities || zone?.hidden_entities || zone?.excluded_entities || []).map(String));
  const addFromZone = zone => {
    if (!zone) return;
    const hidden = hiddenForZone(zone);
    (zone[key] || []).forEach(entityId => {
      if (entityId && !hidden.has(String(entityId)) && !_serverEntityHidden(entityId)) out.add(entityId);
    });
  };
  (a?.zone_ids || []).forEach(zid => addFromZone(zoneList.find(z => z.id === zid)));
  (a?.group_ids || []).forEach(gid => {
    const g = groupList.find(g => g.id === gid);
    (g?.zone_ids || []).forEach(zid => addFromZone(zoneList.find(z => z.id === zid)));
  });
  const selectedFloors = new Set(a?.floor_ids || []);
  if (selectedFloors.size) {
    (floorList || []).forEach((f, idx) => {
      if (!selectedFloors.has(f.id)) return;
      const isFirst = idx === 0;
      zoneList.filter(z => z.floor_id === f.id || (!z.floor_id && isFirst)).forEach(addFromZone);
    });
  }
  return [...out];
}


function _serverEntityKnown(entityId) {
  const id = String(entityId || '').trim();
  if (!id) return false;
  if (serverHaStates[id]) return true;
  try { return (haRegistry.entities || []).some(e => e?.entity_id === id || e?.id === id); } catch { return false; }
}
function _automationHasScopeSelection(a) { return !!((a?.zone_ids || []).length || (a?.group_ids || []).length || (a?.floor_ids || []).length); }
function _pruneZoneStoredEntityIds(a, key, zoneList, groupList, floorList) {
  const stored = [...new Set([...(a?.entity_ids_zone || [])].filter(Boolean))];
  if (!stored.length) return [];
  const currentScoped = new Set(_resolveAutomationScopedEntityIds(a, key, zoneList, groupList, floorList));
  if (_automationHasScopeSelection(a)) return stored.filter(entityId => currentScoped.has(entityId));
  return stored.filter(entityId => _serverEntityKnown(entityId) && !_serverEntityHidden(entityId));
}

function _pruneKnownVisibleEntityIds(entityIds) {
  return [...new Set((entityIds || []).filter(Boolean).map(String))].filter(entityId => _serverEntityKnown(entityId) && !_serverEntityHidden(entityId));
}
function _sanitizeManagedAutomationDraft(auto, zoneList = [], groupList = []) {
  const clean = JSON.parse(JSON.stringify(auto || {}));
  const floorList = loadFloors();
  (clean.triggers || []).forEach(t => {
    if (Array.isArray(t.entity_ids)) t.entity_ids = _pruneKnownVisibleEntityIds(t.entity_ids);
    if (t.entity_id && (!_serverEntityKnown(t.entity_id) || _serverEntityHidden(t.entity_id))) t.entity_id = '';
  });
  (clean.conditions || []).forEach(c => {
    if (Array.isArray(c.entity_ids)) c.entity_ids = _pruneKnownVisibleEntityIds(c.entity_ids);
    if (c.entity_id && (!_serverEntityKnown(c.entity_id) || _serverEntityHidden(c.entity_id))) c.entity_id = '';
  });
  (clean.actions || []).forEach(a => {
    ['entity_ids','entity_ids_other','entity_ids_extra'].forEach(k => { if (Array.isArray(a[k])) a[k] = _pruneKnownVisibleEntityIds(a[k]); });
    if (Array.isArray(a.entity_ids_zone)) {
      const key = a.type === 'camera' || a.type === 'camera_view' ? 'cameras' : (a.type === 'siren' ? 'sirens' : 'lights');
      a.entity_ids_zone = _pruneZoneStoredEntityIds(a, key, zoneList, groupList, floorList);
    }
    if (a.entity_id && (!_serverEntityKnown(a.entity_id) || _serverEntityHidden(a.entity_id))) a.entity_id = '';
    if (a.target && (!_serverEntityKnown(a.target) || _serverEntityHidden(a.target))) a.target = '';
    if (!a.maintain_interval) a.maintain_interval = '00:00:20';
  });
  return clean;
}
function _durationToSeconds(value, fallback = 0) {
  const s = String(value || '').trim();
  const m = s.match(/^(\d{1,2}):(\d{1,2}):(\d{1,2})$/);
  if (!m) return fallback;
  return (parseInt(m[1],10)||0)*3600 + (parseInt(m[2],10)||0)*60 + (parseInt(m[3],10)||0);
}
function _secondsToDuration(total) {
  total = Math.max(0, parseInt(total,10)||0);
  const h = Math.floor(total/3600), m = Math.floor((total%3600)/60), s = total%60;
  return [h,m,s].map(v => String(v).padStart(2,'0')).join(':');
}
function _maintainInterval(a) {
  const sec = Math.max(10, _durationToSeconds(a?.maintain_interval || '00:00:20', 20));
  return _secondsToDuration(sec);
}
function _maintainEnabledForAction(a){const clearMode=String(a?.clear_mode||'none');return(a?.maintain_state!==false)&&((a?.maintain_state===true)||(a?.maintain_state===undefined&&clearMode==='source_clears'));}
function _actionLifecycleEventData(auto,a){return{ow_id:String(auto?.id||''),action_id:String(a?.id||'')};}
function _actionLifecycleEventTrigger(auto,a){return{trigger:'event',event_type:'ha_overwatch_action_started',event_data:_actionLifecycleEventData(auto,a),id:`action_started_${a?.id||'action'}`};}
function _actionLifecycleEventAction(auto,a){return{event:'ha_overwatch_action_started',event_data:{..._actionLifecycleEventData(auto,a),ow_name:String(auto?.name||''),action_type:String(a?.type||''),clear_mode:String(a?.clear_mode||'none')}};}
function _actionNeedsLifecycleEvent(a,actionObj){const clearMode=String(a?.clear_mode||'none');return!!_turnOffActionFor(actionObj)&&(clearMode==='source_clears'||clearMode==='conditions');}
function _actionTriggerFilters(a){return normaliseAlarmTriggerFilters(a?.trigger_filters||a?.filters||null);}
function _actionAllTriggerFiltersEnabled(a){const f=_actionTriggerFilters(a);return ALARM_TRIGGER_FILTER_KEYS.every(k=>f[k]===true);}
function _actionEnabledTriggerTypes(a){const f=_actionTriggerFilters(a);return new Set(ALARM_TRIGGER_FILTER_KEYS.filter(k=>f[k]));}
function _actionScopedSourceClearSources(a,sourceClearSources=[]){if(_actionAllTriggerFiltersEnabled(a))return sourceClearSources||[];const enabled=_actionEnabledTriggerTypes(a);if(!enabled.size)return[];return(sourceClearSources||[]).filter(src=>{const entityId=String(src?.entity_id||'');const type=classifyAlarmTriggerType(entityId,serverHaStates[entityId]);return type&&enabled.has(type);});}
function _actionTriggerFilterCondition(a,sourceClearSources=[]){if(_actionAllTriggerFiltersEnabled(a))return null;const scoped=_actionScopedSourceClearSources(a,sourceClearSources).map(src=>src.entity_id).filter(Boolean);if(!scoped.length)return{condition:'template',value_template:'{{ false }}'};const quoted=scoped.map(e=>`'${_jinjaString(e)}'`).join(', ');return{condition:'template',value_template:`{{ trigger.entity_id in [${quoted}] }}`};}
function _actionSupportsMaintain(actionObj) {
  const action = String(actionObj?.action || actionObj?.service || '');
  const [domain, service] = action.split('.');
  return ['light','switch','siren'].includes(domain) && ['turn_on','toggle'].includes(service || 'turn_on');
}
function _sourceActiveExpr(sourceClearSources = []) {
  const seen = new Set();
  const parts = [];
  (sourceClearSources || []).forEach(src => {
    const entityId = String(src?.entity_id || '').trim();
    const activeState = String(src?.active_state || 'on').trim();
    if (!entityId) return;
    const key = `${entityId}::${activeState}`;
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(`is_state('${_jinjaString(entityId)}', '${_jinjaString(activeState)}')`);
  });
  return parts.length ? parts.join(' or ') : "is_state(trigger.entity_id, 'on')";
}
function _sourceActiveTemplate(sourceClearSources = []) { return `{{ ${_sourceActiveExpr(sourceClearSources)} }}`; }
function _maintainReassertAction(a, actionObj) {
  if (!_maintainEnabledForAction(a) || !_actionSupportsMaintain(actionObj)) return null;
  return _withContinueOnError(JSON.parse(JSON.stringify(actionObj)));
}
function _activeMaintainRepeat(a, actionObj, sourceClearSources = []) {
  const reassert = _maintainReassertAction(a, actionObj);
  if (!reassert || !sourceClearSources.length) return null;
  return { repeat:{ while:[{ condition:'template', value_template:_sourceActiveTemplate(sourceClearSources) }], sequence:[ { delay:_maintainInterval(a) }, { condition:'template', value_template:_sourceActiveTemplate(sourceClearSources) }, reassert ] } };
}
function _cooldownMaintainSequence(a, actionObj, sourceClearSources = []) {
  const reassert = _maintainReassertAction(a, actionObj);
  if (!reassert) return [];
  const clearForSec = _durationToSeconds(a?.clear_for || '00:00:00', 0);
  const intervalSec = Math.max(10, _durationToSeconds(a?.maintain_interval || '00:00:20', 20));
  if (clearForSec <= 0) return [];
  const count = Math.max(1, Math.ceil(clearForSec / intervalSec));
  return [{ repeat:{ count, sequence:[ { condition:'template', value_template:_sourceClearTemplate(sourceClearSources) }, reassert, { delay:_secondsToDuration(Math.min(intervalSec, clearForSec)) } ] } }];
}
function _automationRunMode(auto) {
  const requested = String(auto?.run_mode || 'auto');
  if (['single','restart','queued','parallel'].includes(requested)) return requested;
  return (auto?.actions || []).some(a => String(a?.clear_mode || 'none') === 'source_clears') ? 'restart' : 'single';
}

function _automationTurnOffId(autoOrId) { const id = typeof autoOrId === 'string' ? autoOrId : String(autoOrId?.id || ''); return id ? `${id}_turn_off` : ''; }
function _automationActionTurnOffId(autoOrId, actionOrId) { const autoId = typeof autoOrId === 'string' ? autoOrId : String(autoOrId?.id || ''); const actionId = typeof actionOrId === 'string' ? actionOrId : String(actionOrId?.id || ''); return autoId && actionId ? `${autoId}_turn_off_${actionId}` : ''; }
function _isTurnOffAutomationConfig(a) { const id = String(a?.id || a?.variables?.ow_id || ''); return id.endsWith('_turn_off') || a?.variables?.ow_cleanup === true || a?.variables?.ow_child_type === 'turn_off'; }
function _flattenEntityIds(value) { if (!value) return []; return [...new Set((Array.isArray(value) ? value : [value]).filter(Boolean).map(String))]; }
function _durationObject(value) { const s = _autoDuration(value) || '00:00:00'; const [hours, minutes, seconds] = s.split(':').map(v => Math.max(0, parseInt(v, 10) || 0)); return { hours, minutes, seconds }; }
function _sourceClearSourcesFromTriggers(triggers = []) { const out = [], seen = new Set(); (triggers || []).forEach(t => { if (!t || (t.trigger || t.platform) !== 'state') return; const activeState = String(t.to || 'on'); _flattenEntityIds(t.entity_id).forEach(entityId => { const key = `${entityId}::${activeState}`; if (seen.has(key)) return; seen.add(key); out.push({ entity_id: entityId, active_state: activeState }); }); }); return out; }
function _canUseSimpleStateClearTrigger(sourceClearSources = []) { return sourceClearSources.length === 1 && String(sourceClearSources[0]?.active_state || 'on') === 'on'; }
function _clearTriggerIdForAction(a) { return `clear_${a?.id || 'action'}`; }
function _offTriggerForAction(a, sourceClearSources = [], auto = null) {
  const clearMode = String(a?.clear_mode || 'none');
  if (clearMode !== 'source_clears' && clearMode !== 'conditions') return null;
  return _actionLifecycleEventTrigger(auto, a);
}
function _turnOffChooseBranchForAction(a, actionObj, sourceClearSources = []) {
  const clearMode = String(a?.clear_mode || 'none');
  if (clearMode !== 'source_clears' && clearMode !== 'conditions') return null;
  const offAction = _turnOffActionFor(actionObj);
  if (!offAction) return null;
  const triggerId = `action_started_${a?.id || 'action'}`;
  const sequence = [];
  if (_maintainEnabledForAction(a) && _actionSupportsMaintain(actionObj)) { const activeMaintain = _activeMaintainRepeat(a, actionObj, sourceClearSources); if (activeMaintain) sequence.push(activeMaintain); }
  sequence.push({ wait_template: _clearTemplateForAction(a, sourceClearSources), continue_on_timeout: false });
  if (_maintainEnabledForAction(a) && _actionSupportsMaintain(actionObj)) sequence.push(..._cooldownMaintainSequence(a, actionObj, sourceClearSources));
  else { const clearFor = _autoDuration(a?.clear_for); if (clearFor) sequence.push({ delay: clearFor }); }
  sequence.push({ condition:'template', value_template:_clearTemplateForAction(a, sourceClearSources) });
  sequence.push(_withContinueOnError(offAction));
  return { branch:{ conditions:[{ condition:'trigger', id:triggerId }], sequence } };
}
function _alarmByAutomationId(id) { const s = String(id || ''); return loadAlarms().find(a => String(a.id) === s || String(a.raw_id || '') === s || nameSlug(a.name) === s); }
function _alarmSwitchForAutomationId(id) { const a = _alarmByAutomationId(id); return a ? alarmSwitchEntityIds(a)[0] : `switch.overwatch_alarm_${nameSlug(id)}`; }
function _alarmTriggeredForAutomationId(id) { const a = _alarmByAutomationId(id); const slug = nameSlug(a?.name || id); return [`binary_sensor.overwatch_alarm_${slug}_triggered_armed`, `binary_sensor.overwatch_alarm_${slug}_triggered_disarmed`]; }
function _autoTriggerFilters(t) { return normaliseAlarmTriggerFilters(t?.trigger_filters || t?.filters || null); }
function _autoEnabledFilterTypes(t) { const f = _autoTriggerFilters(t); return ALARM_TRIGGER_FILTER_KEYS.filter(k => f[k]); }
function _autoAllFiltersEnabled(t) { return _autoEnabledFilterTypes(t).length === ALARM_TRIGGER_FILTER_KEYS.length; }
function _autoNoFiltersEnabled(t) { return _autoEnabledFilterTypes(t).length === 0; }
function _zoneIdsForAutoTriggerScope(t, zoneList, groupList, floorList) { const out = new Set(); const add = zid => { if (zid) out.add(String(zid)); }; const zoneIdsForFloor = fid => { const isFirst = floorList.length === 0 || floorList[0]?.id === fid; return zoneList.filter(z => z.floor_id === fid || (!z.floor_id && isFirst)).map(z => z.id); }; (t.floor_ids || []).forEach(fid => zoneIdsForFloor(fid).forEach(add)); (t.group_ids || []).forEach(gid => { const g = groupList.find(x => x.id === gid); (g?.zone_ids || []).forEach(add); }); (t.zone_ids || []).forEach(add); return [...out]; }
function _filteredZoneSensorEntityIdsForTrigger(t, zoneList, groupList, floorList) { const enabled = new Set(_autoEnabledFilterTypes(t)); if (!enabled.size) return []; const out = new Set(); _zoneIdsForAutoTriggerScope(t, zoneList, groupList, floorList).forEach(zid => { const z = zoneList.find(x => x.id === zid); (z?.sensors || []).forEach(entityId => { if (!entityId || _serverEntityHidden(entityId)) return; const st = serverHaStates[entityId]; const type = classifyAlarmTriggerType(entityId, st); if (type && enabled.has(type)) out.add(entityId); }); }); return [...out]; }
function _automationZoneArmEntities(c, zoneList, groupList, floorList) { const ids = []; const zoneById = id => zoneList.find(z => z.id === id); const zoneSlugByIdLocal = id => { const z = zoneById(id); return z ? (nameSlug(z.name) || z.id) : nameSlug(id); }; const groupSlugByIdLocal = id => { const g = groupList.find(g => g.id === id); return g ? (nameSlug(g.name) || g.id) : nameSlug(id); }; (c.floor_ids || []).forEach(fid => ids.push(`switch.overwatch_zone_floor_${fid}`)); (c.group_ids || []).forEach(gid => ids.push(`switch.overwatch_zone_group_${groupSlugByIdLocal(gid)}`)); (c.zone_ids || []).forEach(zid => ids.push(`switch.overwatch_zone_${zoneSlugByIdLocal(zid)}`)); return [...new Set(ids.filter(Boolean))]; }
function _alarmConditionTemplate(alarmIds, state) { const ids = [...new Set((alarmIds || []).filter(Boolean))]; const trigIds = ids.flatMap(_alarmTriggeredForAutomationId); const switchIds = ids.map(_alarmSwitchForAutomationId); const j = v => String(v || '').replace(/'/g,"\\'"); if (state === 'enabled') return `{{ ${switchIds.map(e => `is_state('${j(e)}','on')`).join(' and ') || 'false'} }}`; if (state === 'disabled') return `{{ ${switchIds.map(e => `is_state('${j(e)}','off')`).join(' and ') || 'false'} }}`; if (state === 'triggered') return `{{ ${trigIds.map(e => `is_state('${j(e)}','on')`).join(' or ') || 'false'} }}`; return `{{ ${trigIds.map(e => `not is_state('${j(e)}','on')`).join(' and ') || 'false'} }}`; }
function _turnOffAutomationForAction(auto, action, actionObj, sourceClearSources) {
  const scopedSources = _actionScopedSourceClearSources(action, sourceClearSources);
  const trig = _offTriggerForAction(action, scopedSources, auto);
  const branchWrap = _turnOffChooseBranchForAction(action, actionObj, scopedSources);
  if (!trig || !branchWrap || !scopedSources.length) return null;
  const id = _automationActionTurnOffId(auto, action);
  return { id, alias:`HA-Overwatch — ${auto.name} - Turn OFF - ${action.id}`, description:'Created by HA-Overwatch', variables:{ ow_id:id, ow_name:`${auto.name} - Turn OFF - ${action.id}`, ow_draft:auto, ow_cleanup:true, ow_child_type:'turn_off', ow_parent_automation_id:auto.id, ow_action_id:action.id }, mode:'restart', triggers:[trig], conditions:[], actions:branchWrap.branch.sequence };
}
function buildHAAutomationTurnOffSet(auto, allZones, allGroups, mainAutomation = null) {
  const main = mainAutomation || buildHAAutomation(auto, allZones, allGroups);
  const sourceClearSources = _sourceClearSourcesFromTriggers(main.triggers || main.trigger || []);
  if (!sourceClearSources.length) return [];
  const zoneList = allZones || [], groupList = allGroups || [], floorList = loadFloors();
  const uniq = ids => [...new Set((ids || []).filter(Boolean))];
  const targetFor = ids => ({ entity_id: uniq(ids) });
  const out = [];
  function addTurnOff(a, actionObj) { const child = _turnOffAutomationForAction(auto, a, actionObj, sourceClearSources); if (child) out.push(child); }
  for (const a of (auto.actions || [])) {
    if (a.type === 'siren') { const ids = uniq([..._resolveAutomationScopedEntityIds(a,'sirens',zoneList,groupList,floorList), ..._pruneZoneStoredEntityIds(a,'sirens',zoneList,groupList,floorList), ...(a.entity_ids||[]), ...(a.entity_ids_extra||[])]); if (ids.length) addTurnOff(a,{action:`siren.${a.service||'turn_on'}`,target:targetFor(ids)}); }
    else if (a.type === 'light') { const ids = uniq([..._resolveAutomationScopedEntityIds(a,'lights',zoneList,groupList,floorList), ..._pruneZoneStoredEntityIds(a,'lights',zoneList,groupList,floorList), ...(a.entity_ids_other||[]), ...(a.entity_ids||[])]); if (ids.length) addTurnOff(a,{action:`light.${a.service||'turn_on'}`,target:targetFor(ids)}); }
    else if (a.type === 'camera_view') { const ids = uniq([..._resolveAutomationScopedEntityIds(a,'cameras',zoneList,groupList,floorList), ..._pruneZoneStoredEntityIds(a,'cameras',zoneList,groupList,floorList), ..._pruneKnownVisibleEntityIds(a.entity_ids)]); if (ids.length) addTurnOff(a,{action:`switch.${a.service||'turn_on'}`,target:targetFor(ids)}); }
    else if (a.type === 'entity' && a.entity_id) { const domain = a.entity_id.split('.')[0]; addTurnOff(a,{action:`${domain}.${a.service||'turn_on'}`,target:{entity_id:[a.entity_id]}}); }
    else if (a.type === 'arm') { const ids = uniq(a.entity_ids||[]); if (ids.length) addTurnOff(a,{action:`switch.${a.service||'turn_on'}`,target:targetFor(ids)}); }
  }
  return out;
}
function buildHAAutomationTurnOff(auto, allZones, allGroups, mainAutomation = null) { return buildHAAutomationTurnOffSet(auto, allZones, allGroups, mainAutomation)[0] || null; }

function buildHAAutomationSet(auto, allZones, allGroups) { const cleanAuto = _sanitizeManagedAutomationDraft(auto, allZones || [], allGroups || []); const main = buildHAAutomation(cleanAuto, allZones, allGroups); return [main, ...buildHAAutomationTurnOffSet(cleanAuto, allZones, allGroups, main)]; }

/* ── Build HA automation config from OW draft ─────────────── */
function buildHAAutomation(auto, allZones, allGroups) {
  const zoneList  = allZones  || [];
  const groupList = allGroups || [];
  const floorList = loadFloors();

  function zoneById(id)  { return zoneList.find(z => z.id === id); }
  function zoneSlugById(id) {
    const z = zoneById(id);
    return z ? (nameSlug(z.name) || z.id) : nameSlug(id);
  }
  function groupSlugById(id) {
    const g = groupList.find(g => g.id === id);
    return g ? (nameSlug(g.name) || g.id) : nameSlug(id);
  }

  const triggers   = [];
  const conditions = [];
  const actions    = [];
  const sourceClearSources = [];
  function _uniqList(ids) { return [...new Set((ids || []).filter(Boolean))]; }
  function _addSourceClearSources(entityIds, activeState) {
    _uniqList(Array.isArray(entityIds) ? entityIds : [entityIds]).forEach(entityId => {
      sourceClearSources.push({ entity_id: entityId, active_state: activeState || 'on' });
    });
  }
  function _zoneIdsForFloor(fid) {
    const isFirstFloor = floorList.length === 0 || floorList[0]?.id === fid;
    return zoneList.filter(z => z.floor_id === fid || (!z.floor_id && isFirstFloor)).map(z => z.id);
  }

  // OW metadata stored in 'variables' — a valid HA field, not shown in UI, survives round-trips
  const owMeta = { ow_id: auto.id, ow_name: auto.name, ow_draft: auto };

  for (const t of (auto.triggers || [])) {
    const forDur = t.for_duration || null;

    if (t.type === 'zone' || t.type === 'zone_arm') {
      const isArm   = t.type === 'zone_arm';
      const toState = isArm ? (t.state === 'armed' ? 'on' : 'off') : (t.event === 'triggered' ? 'on' : 'off');
      let entityIds = [];
      if (!isArm && _autoNoFiltersEnabled(t)) { triggers.push({ trigger:"template", value_template:"{{ false }}", id:`disabled_${t.id || uid_simple()}` }); continue; }
      const useAggregateZoneEntities = isArm || _autoAllFiltersEnabled(t);
      if (useAggregateZoneEntities) {
        (t.floor_ids || []).forEach(fid => { if (isArm) entityIds.push(`switch.overwatch_zone_floor_${fid}`); else _zoneIdsForFloor(fid).forEach(zid => entityIds.push(`binary_sensor.overwatch_zone_${zoneSlugById(zid)}_triggered`)); });
        (t.group_ids || []).forEach(gid => { const slug = groupSlugById(gid); entityIds.push(isArm ? `switch.overwatch_zone_group_${slug}` : `binary_sensor.overwatch_zone_group_${slug}_triggered`); });
        (t.zone_ids || []).forEach(zid => { const slug = zoneSlugById(zid); entityIds.push(isArm ? `switch.overwatch_zone_${slug}` : `binary_sensor.overwatch_zone_${slug}_triggered`); });
      } else entityIds = _filteredZoneSensorEntityIdsForTrigger(t, zoneList, groupList, floorList);
      entityIds = _uniqList(entityIds);
      if (entityIds.length > 0) { _addSourceClearSources(entityIds, toState); const trig = { trigger:"state", entity_id:entityIds, to:toState }; if (forDur) trig.for = forDur; triggers.push(trig); }
      else { const fallback = isArm ? "switch.overwatch_zone_master" : "binary_sensor.overwatch_zone_master_triggered"; if (isArm || _autoAllFiltersEnabled(t)) { _addSourceClearSources(fallback, toState); triggers.push({ trigger:"state", entity_id:[fallback], to:toState }); } else triggers.push({ trigger:"template", value_template:"{{ false }}", id:`no_matching_filtered_sources_${t.id || uid_simple()}` }); }

    } else if (t.type === 'alarm') {
      let entityIds = [];
      const event = String(t.event || 'triggered');
      const alarmIds = t.alarm_ids || [];
      let toState = 'on';
      if (event === 'enabled' || event === 'disabled') {
        entityIds = alarmIds.map(_alarmSwitchForAutomationId);
        toState = event === 'enabled' ? 'on' : 'off';
      } else {
        entityIds = alarmIds.flatMap(_alarmTriggeredForAutomationId);
        toState = event === 'triggered' ? 'on' : 'off';
      }
      entityIds = _uniqList(entityIds);
      if (entityIds.length) {
        const trig = { trigger:"state", entity_id:entityIds, to:toState };
        if (forDur) trig.for = forDur;
        triggers.push(trig);
      }
    } else if (t.type === 'person' || t.type === 'device') {
      if ((t.entity_ids||[]).length) {
        const entityIds = _uniqList(t.entity_ids);
        const toState = t.state || 'home';
        _addSourceClearSources(entityIds, toState);
        const trig = { trigger:"state", entity_id:entityIds, to:toState };
        if (forDur) trig.for = forDur;
        triggers.push(trig);
      }
    } else if (t.type === 'entity') {
      if (t.entity_id) {
        const toState = t.to || 'on';
        _addSourceClearSources(t.entity_id, toState);
        const trig = { trigger:"state", entity_id:[t.entity_id], to:toState };
        if (forDur) trig.for = forDur;
        triggers.push(trig);
      }
    } else if (t.type === 'door' || t.type === 'window' || t.type === 'sensor') {
      if ((t.entity_ids||[]).length) {
        const entityIds = _uniqList(t.entity_ids);
        const toState = t.state || 'on';
        _addSourceClearSources(entityIds, toState);
        const trig = { trigger:"state", entity_id:entityIds, to:toState };
        if (forDur) trig.for = forDur;
        triggers.push(trig);
      }
    }
  }

  
  for (const c of (auto.conditions || [])) {
    if (c.type === 'time') {
      if (c.time_mode === 'entity' && c.time_entity) {
        conditions.push({ condition:"template", value_template:`{{ now().strftime('%H:%M') == states('${c.time_entity}')[:5] }}` });
      } else {
        const cond = { condition:"time" };
        if (c.after)  cond.after  = c.after;
        if (c.before) cond.before = c.before;
        conditions.push(cond);
      }
    } else if (c.type === 'zone_arm') {
      const state = c.state === 'disarmed' ? 'off' : 'on';
      _automationZoneArmEntities(c, zoneList, groupList, floorList).forEach(entityId => conditions.push({ condition:'state', entity_id:entityId, state }));
    } else if (c.type === 'alarm') {
      conditions.push({ condition:'template', value_template:_alarmConditionTemplate(c.alarm_ids || [], c.state || 'triggered') });
    } else if (c.type === 'entity' && c.entity_id) {
      const stateCond = { condition:"state", entity_id:c.entity_id, state:c.state||'on' };
      if (String(c.operator || c.match || 'is') === 'is_not') conditions.push({ condition:'not', conditions:[stateCond] });
      else conditions.push(stateCond);
    } else if (c.type === 'person' && (c.entity_ids||[]).length) {
      c.entity_ids.forEach(eid => {
        conditions.push({ condition:"state", entity_id:eid, state:c.state||'home' });
      });
    } else if (c.type === 'device' && (c.entity_ids||[]).length) {
      c.entity_ids.forEach(eid => {
        conditions.push({ condition:"state", entity_id:eid, state:c.state||'home' });
      });
    }
  }

  const actionBranches = [];
  function uniq(ids) { return [...new Set((ids || []).filter(Boolean))]; }
  function targetFor(ids) {
    const u = uniq(ids);
    return { entity_id: u.length === 1 ? u[0] : u };
  }
  function addActionBranch(a, actionObj) {
    actionBranches.push(buildAutomationActionBranch(a, actionObj, sourceClearSources, auto));
  }

  for (const a of (auto.actions || [])) {
    if (a.type === 'siren') {
      const ids = uniq([..._resolveAutomationScopedEntityIds(a, 'sirens', zoneList, groupList, floorList), ..._pruneZoneStoredEntityIds(a, 'sirens', zoneList, groupList, floorList), ...(a.entity_ids || []), ...(a.entity_ids_extra || [])]);
      if (ids.length) addActionBranch(a, { action:`siren.${a.service || 'turn_on'}`, target: targetFor(ids) });
    } else if (a.type === 'light') {
      const ids = uniq([..._resolveAutomationScopedEntityIds(a, 'lights', zoneList, groupList, floorList), ..._pruneZoneStoredEntityIds(a, 'lights', zoneList, groupList, floorList), ...(a.entity_ids_other || []), ...(a.entity_ids || [])]);
      if (ids.length) addActionBranch(a, { action:`light.${a.service || 'turn_on'}`, target: targetFor(ids) });
    } else if (a.type === 'notify') {
      const target = a.target || 'notify.notify';
      const svc = target.startsWith('notify.') ? target.slice(7) : target;
      addActionBranch(a, { action:`notify.${svc}`, data:{ message:a.message || '', title:a.title || 'HA-Overwatch Alert' } });
    } else if (a.type === 'arm') {
      const ids = uniq(a.entity_ids || []);
      if (ids.length) addActionBranch(a, { action:`switch.${a.service || 'turn_on'}`, target: targetFor(ids) });
      else if (a.entity_id) addActionBranch(a, { action:`alarm_control_panel.${a.service || 'alarm_arm_away'}`, target:{ entity_id:a.entity_id } });
    } else if (a.type === 'camera') {
      const ids = uniq([..._resolveAutomationScopedEntityIds(a, 'cameras', zoneList, groupList, floorList), ..._pruneKnownVisibleEntityIds(a.entity_ids)]);
      if (ids.length && a.service) {
        const act = { action:`camera.${a.service}`, target: targetFor(ids) };
        if (a.service_data && Object.keys(a.service_data).length) act.data = a.service_data;
        addActionBranch(a, act);
      }
    } else if (a.type === 'camera_view') {
      const ids = uniq([..._resolveAutomationScopedEntityIds(a, 'cameras', zoneList, groupList, floorList), ..._pruneKnownVisibleEntityIds(a.entity_ids)]);
      if (ids.length) addActionBranch(a, { action:`switch.${a.service || 'turn_on'}`, target: targetFor(ids) });
    } else if (a.type === 'entity') {
      if (a.entity_id) {
        const domain = a.entity_id.split('.')[0];
        addActionBranch(a, { action:`${domain}.${a.service || 'turn_on'}`, target:{ entity_id:a.entity_id } });
      }
    }
  }

  if (actionBranches.length === 1) actions.push(actionBranches[0]);
  else if (actionBranches.length > 1) actions.push({ parallel: actionBranches });

  return {
    id:          auto.id,
    alias:       `HA-Overwatch — ${auto.name}`,
    description: 'Created by HA-Overwatch',
    variables:   owMeta,
    // Source-clears actions need restart mode so new trigger events reset the clear/cooldown timer.
    // Keep all other automations as single to preserve existing behaviour.
    mode:        _automationRunMode(auto),
    triggers:    triggers,
    conditions:  conditions,
    actions:     actions,
  };
}

function parseHAAutomation(ha, allZones, allGroups) {
  const warnings  = [];
  if (ha?.variables?.ow_draft && typeof ha.variables.ow_draft === "object") {
    const restored = JSON.parse(JSON.stringify(ha.variables.ow_draft));
    restored._ha_parse_warnings = [];
    return { draft: restored, warnings: [] };
  }
  const zoneList  = allZones  || [];
  const groupList = allGroups || [];

  let owId=null, owName=null;
  // Try variables first (new format), fall back to description JSON (old format)
  try {
    if (ha.variables?.ow_id) { owId=ha.variables.ow_id; owName=ha.variables.ow_name||null; }
    else { const m=JSON.parse(ha.description||"{}"); owId=m.ow_id||null; owName=m.ow_name||null; }
  } catch {}

  const alias = ha.alias||"";
  const displayName = owName || alias.replace(/^HA-Overwatch\s*[-–—]?\s*/i,"").trim();

  const draft = {
    id:       owId || uid_simple(),
    name:     displayName,
    enabled:  ha.state !== "off",
    triggers: [], conditions: [], actions: [],
    _ha_parse_warnings: [],
  };

  function zoneBySlug(slug) {
    return zoneList.find(z => (nameSlug(z.name)||z.id)===slug || z.id===slug);
  }
  function groupBySlug(slug) {
    return groupList.find(g => (nameSlug(g.name)||g.id)===slug || g.id===slug);
  }

  const rawTriggers = ha.triggers || ha.trigger || [];
  for (const t of (Array.isArray(rawTriggers)?rawTriggers:[rawTriggers])) {
    const trigPlatform = t.platform || t.trigger || ""; // HA 2024.x uses "trigger" key, older uses "platform"
    if (!t || trigPlatform !== "state") { if (t) warnings.push(`Unsupported trigger: ${trigPlatform||JSON.stringify(t)}`); continue; }
    const ids = Array.isArray(t.entity_id)?t.entity_id:(t.entity_id?[t.entity_id]:[]);
    const forDur = t.for||null;

    const zoneTriggIds = ids.filter(id=>/^binary_sensor\.overwatch_zone_(?!group).+_triggered$/.test(id));
    const groupTriggIds = ids.filter(id=>/^binary_sensor\.overwatch_zone_group_.+_triggered$/.test(id));
    const zoneArmIds   = ids.filter(id=>/^switch\.overwatch_zone_(?!group)[^_]/.test(id));
    const groupArmIds  = ids.filter(id=>/^switch\.overwatch_zone_group_/.test(id));
    const nonOW        = ids.filter(id=>!id.includes('overwatch_zone'));

    if (zoneTriggIds.length||groupTriggIds.length) {
      const zIds = zoneTriggIds.map(id=>{const sl=id.replace(/^binary_sensor\.overwatch_zone_/,"").replace(/_triggered$/,"");return (zoneBySlug(sl)||{}).id||null;}).filter(Boolean);
      const gIds = groupTriggIds.map(id=>{const sl=id.replace(/^binary_sensor\.overwatch_zone_group_/,"").replace(/_triggered$/,"");return (groupBySlug(sl)||{}).id||null;}).filter(Boolean);
      draft.triggers.push({ id:uid_simple(), type:'zone', zone_ids:zIds, group_ids:gIds, event:t.to==='off'?'cleared':'triggered', for_duration:forDur });
    } else if (zoneArmIds.length||groupArmIds.length) {
      const zIds = zoneArmIds.map(id=>{const sl=id.replace(/^switch\.overwatch_zone_/,"");return (zoneBySlug(sl)||{}).id||null;}).filter(Boolean);
      const gIds = groupArmIds.map(id=>{const sl=id.replace(/^switch\.overwatch_zone_group_/,"");return (groupBySlug(sl)||{}).id||null;}).filter(Boolean);
      draft.triggers.push({ id:uid_simple(), type:'zone_arm', zone_ids:zIds, group_ids:gIds, state:t.to==='off'?'disarmed':'armed', for_duration:forDur });
    } else if (nonOW.length) {
      const domain = nonOW[0].split('.')[0];
      if (domain==='person') draft.triggers.push({ id:uid_simple(), type:'person', entity_ids:nonOW, state:t.to||'home', for_duration:forDur });
      else if (domain==='device_tracker') draft.triggers.push({ id:uid_simple(), type:'device', entity_ids:nonOW, state:t.to||'home', for_duration:forDur });
      else { draft.triggers.push({ id:uid_simple(), type:'entity', entity_id:nonOW[0], to:t.to||'on', for_duration:forDur }); if(nonOW.length>1) warnings.push(`Multi-entity trigger partially imported`); }
    }
  }

  const rawConds = ha.conditions||ha.condition||[];
  for (const c of (Array.isArray(rawConds)?rawConds:[rawConds])) {
    if (!c) continue;
    if (c.condition==='time') draft.conditions.push({ id:uid_simple(), type:'time', time_mode:'manual', after:c.after||'00:00', before:c.before||'23:59' });
    else if (c.condition==='state') draft.conditions.push({ id:uid_simple(), type:'entity', entity_id:c.entity_id||'', state:c.state||'on' });
    else if (c.condition==='template') { const m=(c.value_template||'').match(/states\('([^']+)'\)/); if(m) draft.conditions.push({id:uid_simple(),type:'time',time_mode:'entity',time_entity:m[1]}); else warnings.push(`Unsupported template condition`); }
    else warnings.push(`Unsupported condition: ${c.condition}`);
  }

  const rawActions = ha.actions||ha.action||[];
  for (const a of (Array.isArray(rawActions)?rawActions:[rawActions])) {
    if (!a) continue;
    const actionKey = a.action||a.service||'';
    const dotIdx = actionKey.indexOf('.');
    const domain = dotIdx>=0?actionKey.slice(0,dotIdx):'';
    const svc    = dotIdx>=0?actionKey.slice(dotIdx+1):'';
    const tids   = a.target?.entity_id ? (Array.isArray(a.target.entity_id)?a.target.entity_id:[a.target.entity_id]) : [];

    if (domain==='siren') draft.actions.push({ id:uid_simple(), type:'siren', entity_ids:tids, service:svc });
    else if (domain==='light') draft.actions.push({ id:uid_simple(), type:'light', entity_ids_zone:tids, entity_ids_other:[], entity_ids:[], service:svc });
    else if (domain==='notify') draft.actions.push({ id:uid_simple(), type:'notify', target:`notify.${svc}`, message:a.data?.message||'', title:a.data?.title||'' });
    else if (domain==='alarm_control_panel') draft.actions.push({ id:uid_simple(), type:'arm', service:svc, entity_id:tids[0]||'' });
    else if (domain==='camera') draft.actions.push({ id:uid_simple(), type:'camera', service:svc, entity_ids:tids, service_data:a.data||{} });
    else draft.actions.push({ id:uid_simple(), type:'entity', entity_id:tids[0]||'', service:actionKey });
  }

  draft._ha_parse_warnings = warnings;
  return { draft, warnings };
}

function uid_simple() { return 'auto_' + Math.random().toString(36).slice(2,9); }

function nameSlug(s) {
  return (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

server.on("error", e => {
  if (e.code === "EADDRINUSE") {
    console.error(`[HA-Overwatch] Port ${PORT} already in use. Try: node server.js ${PORT + 1}`);
  } else {
    console.error("[HA-Overwatch] Server error:", e.message);
  }
  process.exit(1);
});