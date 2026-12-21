/* HA Overwatch server: alarm effective and triggered state, zone groups.
 * Part of server.js, split out in Phase 2. Runs once, in order, when server.js loads.
 * Names shared with other parts are on S (see README.md in this folder). */
const fs      = require("fs");
const path    = require("path");
const S = require("./shared");

S.buildAlarmEffectiveState = buildAlarmEffectiveState;
S.normaliseAlarmTriggerFilters = normaliseAlarmTriggerFilters;
S.classifyAlarmTriggerType = classifyAlarmTriggerType;
S.buildAlarmTriggeredState = buildAlarmTriggeredState;
S.loadGroups = loadGroups;

function buildAlarmEffectiveState() {
  const zones = S.loadZones();
  const groups = loadGroups();
  const floors = S.loadFloors();
  const alarms = S.loadAlarms();

  const selectedByAlarm = new Map();
  const armedByAlarm = new Map();

  alarms.forEach(alarm => {
    selectedByAlarm.set(alarm.id, S.alarmSelectedZones(alarm, zones, groups, floors));
    armedByAlarm.set(alarm.id, S.stateEntityOnAny(S.alarmSwitchEntityIds(alarm), alarm.default_armed === true));
  });

  return {
    alarms: alarms.map(alarm => {
      const selectedZones = selectedByAlarm.get(alarm.id) || [];
      const isArmed = armedByAlarm.get(alarm.id) === true;
      const suppressedZoneIds = new Set();
      const suppressionReasons = [];

      if (isArmed) {
        selectedZones.forEach(zone => {
          const zoneArmed = S.stateEntityOnAny(S.zoneSwitchEntityIds(zone), zone.enabled !== false);
          if (!zoneArmed) {
            suppressedZoneIds.add(zone.id);
            suppressionReasons.push({
              zone_id: S.nameSlug(zone.name) || zone.id,
              zone_raw_id: zone.id,
              zone_name: zone.name || zone.id,
              reason: "manual_zone_disarm",
              source: S.zoneSwitchEntityIds(zone)[0],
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
              zone_id: S.nameSlug(zone.name) || zone.id,
              zone_raw_id: zone.id,
              zone_name: zone.name || zone.id,
              reason: "overlap_disarmed_alarm",
              source_alarm: S.nameSlug(other.name) || other.id,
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
        id: S.nameSlug(alarm.name) || alarm.id,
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
S.ALARM_TRIGGER_FILTER_KEYS = ["person","animal","motion","door","window","vehicle","smoke","gas"];

function normaliseAlarmTriggerFilters(filters) {
  const f = (filters && typeof filters === "object") ? filters : {};
  const out = {};
  S.ALARM_TRIGGER_FILTER_KEYS.forEach(k => {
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
    const st = S.serverHaStates[entityId];
    if (!st || !S.isTriggeredStateValue(st.state)) continue;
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
  const zones = S.loadZones();
  const groups = loadGroups();
  const floors = S.loadFloors();
  const alarms = S.loadAlarms();

  const selectedByAlarm = new Map();
  const armedByAlarm = new Map();

  alarms.forEach(alarm => {
    selectedByAlarm.set(alarm.id, S.alarmSelectedZones(alarm, zones, groups, floors));
    armedByAlarm.set(alarm.id, S.stateEntityOnAny(S.alarmSwitchEntityIds(alarm), alarm.default_armed === true));
  });

  const selectedIdsByAlarm = new Map();
  alarms.forEach(alarm => selectedIdsByAlarm.set(alarm.id, new Set((selectedByAlarm.get(alarm.id) || []).map(z => z.id))));

  return {
    alarms: alarms.map(alarm => {
      const selectedZones = selectedByAlarm.get(alarm.id) || [];
      const isArmed = armedByAlarm.get(alarm.id) === true;
      const filters = normaliseAlarmTriggerFilters(alarm.trigger_filters || alarm.filters || null);
      const enabledTypes = new Set(S.ALARM_TRIGGER_FILTER_KEYS.filter(k => filters[k]));
      const warn_no_filters = enabledTypes.size === 0;

      const suppressedZoneIds = new Set();
      if (isArmed) {
        selectedZones.forEach(zone => {
          const zoneArmed = S.stateEntityOnAny(S.zoneSwitchEntityIds(zone), zone.enabled !== false);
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
            zone_id: S.nameSlug(zone.name) || zone.id,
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
        id: S.nameSlug(alarm.name) || alarm.id,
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
    const idxPath = path.join(S.DATA_DIR, "config", "zones", "groups_index.json");
    const index   = JSON.parse(fs.readFileSync(idxPath, "utf8"));
    return index.map(filename => {
      try {
        const text = fs.readFileSync(path.join(S.DATA_DIR, "config", "zones", filename), "utf8");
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
