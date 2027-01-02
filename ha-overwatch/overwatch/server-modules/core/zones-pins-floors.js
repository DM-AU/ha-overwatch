/* HA Overwatch server: zones, map pins, floors and alarm storage, door pin links, triggered-zone snapshots.
 * Part of server.js, split out in Phase 2. Runs once, in order, when server.js loads.
 * Names shared with other parts are on S (see README.md in this folder). */
const fs      = require("fs");
const path    = require("path");
const S = require("./shared");
const { owStatusWords } = require("../../core/ow-device-status");
const groupFloors = require("../../features/pickers/ow-group-floors");
const { KINDS, triggers, withChoices } = require("./alarm-choices");
require("./camera-merges");

S.loadZones = loadZones;
S.loadPins = loadPins;
S.savePin = savePin;
S.deletePin = deletePin;
S.ghostedEntityIds = ghostedEntityIds;
S.zoneTriggerSourceIds = zoneTriggerSourceIds;
S.doorPinLinkedZoneIds = doorPinLinkedZoneIds;
S.doorPinLinkedZoneIds = doorPinLinkedZoneIds;
S.loadFloors = loadFloors;
S.saveFloors = saveFloors;
S.loadAlarms = loadAlarms;
S.saveAlarms = saveAlarms;
S.withoutRevived = withoutRevived;
S.withNewerChoices = withNewerChoices;
S.isTriggeredStateValue = isTriggeredStateValue;
S.buildTriggeredSnapshot = buildTriggeredSnapshot;
S.allZoneTriggerSourceIds = allZoneTriggerSourceIds;
S.buildTriggeredDetailSnapshot = buildTriggeredDetailSnapshot;
S.stateEntityOnAny = stateEntityOnAny;
S.alarmSwitchEntityIds = alarmSwitchEntityIds;
S.zoneSwitchEntityIds = zoneSwitchEntityIds;
S.alarmSelectedZones = alarmSelectedZones;

/* ─── ZONES ───────────────────────────────────────────────── */
function loadZones() {
  try {
    const idxPath = path.join(S.DATA_DIR, "config", "zones", "index.json");
    const index   = JSON.parse(fs.readFileSync(idxPath, "utf8"));
    return index
      .filter(f => !f.startsWith("group_") && f.endsWith(".yaml"))
      .map(filename => {
        try {
          const text = fs.readFileSync(path.join(S.DATA_DIR, "config", "zones", filename), "utf8");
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

    if (section === "points") {
      const point = line.match(/^-\s*\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]/);
      if (point) { (z.points ||= []).push({ x: Number(point[1]), y: Number(point[2]) }); continue; }
    }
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
    else if (key === "hidden")   z.hidden   = val.toLowerCase() === "true";
    else if (key === "enabled")  z.enabled  = val.toLowerCase() !== "false";
    else if (key === "outside")  z.outside  = val.toLowerCase() === "true";
    else if (key === "floor_id") z.floor_id = val;
    else if (key === "ha_area_id") z.ha_area_id = val;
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
  return path.join(S.DATA_DIR, "config", `${type}.json`);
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
  S.bumpDataVersion();
}
function deletePin(type, id) {
  const pins = loadPins(type).filter(p => p.id !== id);
  fs.writeFileSync(pinsFile(type), JSON.stringify(pins, null, 2), "utf8");
  S.bumpDataVersion();
}


const FLOORS_FILE = () => path.join(S.DATA_DIR, "config", "floors.json");

function loadFloors() {
  try {
    return JSON.parse(fs.readFileSync(FLOORS_FILE(), "utf8"));
  } catch {
    // No floors file yet — return a single default floor using the existing floorplan
    const cfg = S.loadConfig();
    return [{ id: "floor_default", name: "Ground Floor", floorplan: cfg.floorplan || "img/floorplan.png" }];
  }
}

function saveFloors(floors) {
  fs.mkdirSync(path.dirname(FLOORS_FILE()), { recursive: true });
  fs.writeFileSync(FLOORS_FILE(), JSON.stringify(floors, null, 2), "utf8");
  S.bumpDataVersion();
}

// ── Alarms (config/alarms.json) ─────────────────────────────
const ALARMS_FILE = () => path.join(S.DATA_DIR, "config", "alarms.json");
// What a new home starts with. They are ordinary alarms: once the list is saved it is used as it is, also an empty one (D-124).
function defaultAlarms() {
  return [
    { id: "away", name: "Away", role: "away", default_armed: true,
      members: { floor_ids: ["*"], group_ids: ["*"], zone_ids: ["*"] } },
    { id: "home", name: "Home", role: "home", default_armed: false,
      members: { floor_ids: [], group_ids: [], zone_ids: [] } },
  ];
}
let _lastAlarms = [], _alarmsUnreadable = false;
function loadAlarms() {
  try {
    const txt = fs.readFileSync(ALARMS_FILE(), "utf8");
    const data = JSON.parse(txt);
    const alarms = Array.isArray(data) ? data : data.alarms;
    if (!Array.isArray(alarms)) throw new Error("no list of alarms in it");
    _alarmsUnreadable = false;
    _lastAlarms = alarms.map(withChoices);
    return _lastAlarms.slice();
  } catch (e) {
    if (e.code === "ENOENT") return defaultAlarms().map(withChoices);
    if (!_alarmsUnreadable) console.error(`[HA-Overwatch] alarms.json cannot be read: ${e.message}`);
    _alarmsUnreadable = true;
    return _lastAlarms.slice();   // never the alarms of a new home: a deleted one would be back
  }
}
// A page opened before D-124 adds Home and Away to what it saves, marked builtin. Kept only where they still exist.
function withoutRevived(alarms, before) {
  return alarms.filter(a => !(a?.builtin && ["away", "home"].includes(a.id) && !before.some(b => b.id === a.id)));
}
// A page that was opened before 0.8.0 leaves out what it does not know of an action, in every alarm it saves: take that from before.
function withNewerChoices(alarms, before) {
  const actionsOf = a => Object.values(a?.responses || {}).flatMap(r => r?.actions || []);
  for (const a of alarms) {
    const old = before.find(b => b.id === a?.id);
    // Before 0.10.15 a page did not know the zones chosen as a whole for doors and movement (D-142).
    for (const part of ["pause", "auto"]) for (const k of ["doors_in", "motion_in"]) if (a?.[part] && !(k in a[part]) && old?.[part]?.[k]) a[part][k] = old[part][k];
    if (a && !("let_in" in a) && old?.let_in) a.let_in = old.let_in;   // the same for who is let in, before 0.10.16 (D-145)
    // Before 0.10.19 a page did not know how it arms again, nor that either reason can be unticked and kept (D-149).
    if (a && !("rearm" in a) && old?.rearm) a.rearm = old.rearm;
    if (a?.let_in && !("off" in a.let_in) && old?.let_in?.off) a.let_in.off = true;
    const had = new Map(actionsOf(old).map(x => [x.id, x]));
    // What runs actions while Armed (D-129): as it was, and what that page newly set to Trigger runs them, as it did there.
    if (old && a.detection_actions && !Array.isArray(a.detection_actions.armed)) {
      a.detection_actions.armed = KINDS.filter(k => old.detection_actions?.armed?.includes(k) || (triggers(a, k) && !triggers(old, k)));
    }
    for (const x of actionsOf(a)) {
      // Before 0.10.0 a page did not know "only the zone where something is detected" (D-130).
      if (x?.auto_zones && !("only_detected" in x) && had.get(x.id)?.only_detected) x.only_detected = true;
      // Before 0.10.3 it did not know that each zone's lights can go off by themselves (D-132).
      if (x && !("off_per_zone" in x) && had.get(x.id)?.off_per_zone) x.off_per_zone = true;
      // Nor, before 0.10.5, that it can be for some zones only and leave lights out (D-133).
      for (const k of ["zone_ids", "skip_entities"]) if (x && !(k in x) && had.get(x.id)?.[k]) x[k] = had.get(x.id)[k];
      if (!x || "repeat_s" in x || !had.has(x.id)) continue;
      for (const k of ["scopes", "maintain_state", "repeat_s"]) if (had.get(x.id)[k] !== undefined) x[k] = had.get(x.id)[k];
    }
  }
  return alarms;
}
function saveAlarms(alarms) {
  const p = ALARMS_FILE();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(Array.isArray(alarms) ? alarms : [], null, 2), "utf8");
  S.bumpDataVersion();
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

// Entities ghosted in any zone ("keep visible but ignore"). The dashboard ignores them for
// triggering everywhere (isEntityGhosted), so the server's triggered state does too (issue #66).
function ghostedEntityIds(zones) {
  const out = new Set();
  for (const z of zones || []) for (const e of z.ha_excluded_entities || []) out.add(String(e));
  return out;
}

// What lights a zone: its sensors, except those about the device itself (D-089), and its doors.
function zoneTriggerSourceIds(zone, doorPins = loadPins("door_pins"), ghosted = null) {
  const out = new Set((zone?.sensors || []).map(String).filter(id => id && !owStatusWords(S.serverHaStates?.[id])));
  for (const pin of (Array.isArray(doorPins) ? doorPins : [])) {
    if (!doorPinLinkedZoneIds(pin).includes(String(zone?.id || ""))) continue;
    doorPinTriggerEntityIds(pin).forEach(entityId => out.add(entityId));
  }
  return [...out].filter(id => !ghosted || !ghosted.has(id));
}

function allZoneTriggerSourceIds() {
  const doorPins = loadPins("door_pins");
  const zones = loadZones();
  const ghosted = ghostedEntityIds(zones);
  return new Set(zones.flatMap(zone => zoneTriggerSourceIds(zone, doorPins, ghosted)));
}

function buildTriggeredSnapshot() {
  const out = {};
  const doorPins = loadPins("door_pins");
  const zones = loadZones();
  const ghosted = ghostedEntityIds(zones);
  for (const zone of zones) {
    const slug = S.nameSlug(zone.name) || zone.id;
    out[slug] = zoneTriggerSourceIds(zone, doorPins, ghosted).some(entityId => {
      const st = S.serverHaStates[entityId];
      return st ? isTriggeredStateValue(st.state) && !S.cameraMerges.quiet(entityId) : false;
    });
  }
  return out;
}

function buildTriggeredDetailSnapshot() {
  const out = {};
  const doorPins = loadPins("door_pins");
  const zones = loadZones();
  const ghosted = ghostedEntityIds(zones);
  for (const zone of zones) {
    const slug = S.nameSlug(zone.name) || zone.id;
    const zoneSensorIds = new Set((zone.sensors || []).map(String));
    const linkedDoorIds = new Set();
    for (const pin of doorPins) {
      if (doorPinLinkedZoneIds(pin).includes(String(zone.id))) {
        doorPinTriggerEntityIds(pin).forEach(entityId => linkedDoorIds.add(entityId));
      }
    }
    const sensors = zoneTriggerSourceIds(zone, doorPins, ghosted).map(entityId => {
      const st = S.serverHaStates[entityId];
      return {
        entity_id: entityId,
        source: linkedDoorIds.has(entityId) && !zoneSensorIds.has(entityId) ? "linked_door_pin" : "zone_sensor",
        state: st ? st.state : "unknown",
        triggered: st ? isTriggeredStateValue(st.state) && !S.cameraMerges.quiet(entityId) : false,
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
    const st = S.serverHaStates[entityId];
    if (!st || st.state == null) continue;
    const s = String(st.state).toLowerCase();
    return !(s === "off" || s === "false" || s === "0" || s === "unavailable" || s === "unknown");
  }
  return !!fallback;
}

function canonicalIds(obj) {
  const slug = S.nameSlug(obj?.name) || obj?.id;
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
  const slug = S.nameSlug(alarm?.name) || alarm?.id;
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
  const slug = S.nameSlug(zone?.name) || zone?.id;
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

  const home = { zones, groups, floors };
  groupIds.filter(id => groupFloors.isPart(home, id)).flatMap(id => groupFloors.zones(home, id)).forEach(id => addZone(zones.find(z => z.id === id)));

  floors.forEach(floor => {
    if (!setHasAny(canonicalIds(floor), floorIds)) return;
    zonesForFloorId(zones, floors, floor.id).forEach(addZone);
  });

  return [...selected.values()];
}
