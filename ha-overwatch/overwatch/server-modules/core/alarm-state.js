/* HA Overwatch server: alarm effective and triggered state, zone groups.
 * Part of server.js, split out in Phase 2. Runs once, in order, when server.js loads.
 * Names shared with other parts are on S (see README.md in this folder). */
const fs      = require("fs");
const path    = require("path");
const S = require("./shared");
const { alarmStateOf } = require("./alarm-rules");
const { createAlarmTriggers } = require("./alarm-triggers");
const { createAlarmArming } = require("./alarm-arming");
const { createSensorGroups } = require("./sensor-groups");
const { createAlarmSirens } = require("./alarm-sirens");
const { createDetectionTimes, cleanDetectionTime } = require("./alarm-lasting");
const { strings, triggersAct } = require("./alarm-choices");
const { jsonFile } = require("./json-file");
const { detectionKind } = require("./detection-kind");
require("./camera-merges");

S.buildAlarmEffectiveState = buildAlarmEffectiveState;
S.normaliseAlarmTriggerFilters = normaliseAlarmTriggerFilters;
S.classifyAlarmTriggerType = classifyAlarmTriggerType;
S.buildAlarmTriggeredState = buildAlarmTriggeredState;
S.recentAlarmTriggeredState = recentAlarmTriggeredState;
S.scheduleAlarmTriggerCheck = scheduleAlarmTriggerCheck;
S.noteAlarmCommand = noteAlarmCommand;
S.noteZoneFlip = noteZoneFlip;
S.noteClosedDoors = noteClosedDoors;
S.alarmArmCheck = alarmArmCheck;
S.withMembers = withMembers;
S.registryEntry = registryEntry;
S.isDetecting = isDetecting;
S.detectionChangedAt = id => S.cameraMerges.changedAt(id);
S.zoneDetections = zone => withMembers({ matches: zoneAlarmTriggerMatches(zone) }).matches;   // everything it detects now
S.loadGroups = loadGroups;
S.zoneSensorKinds = zone => (zone.sensors || []).map(id => [id, classifyAlarmTriggerType(id, S.serverHaStates[id])]).filter(([id, type]) => type && S.serverHaStates[id]);

function zoneIsArmed(zone) {
  return S.stateEntityOnAny(S.zoneSwitchEntityIds(zone), zone.enabled !== false);
}
function alarmIsOn(alarm) {
  return S.stateEntityOnAny(S.alarmSwitchEntityIds(alarm), alarm.default_armed === true);
}

// Armed (every zone armed), partial (on, some zones disarmed) or disarmed. See alarm-rules.js for
// how alarms and zones change each other (D-038).
function buildAlarmEffectiveState() {
  const zones = S.loadZones();
  const groups = loadGroups();
  const floors = S.loadFloors();

  return {
    alarms: S.loadAlarms().map(alarm => {
      const selectedZones = S.alarmSelectedZones(alarm, zones, groups, floors);
      const isOn = alarmIsOn(alarm);
      const disarmedZones = isOn ? selectedZones.filter(zone => !zoneIsArmed(zone)) : [];
      const activeCount = isOn ? selectedZones.length - disarmedZones.length : 0;
      return {
        id: S.nameSlug(alarm.name) || alarm.id,
        raw_id: alarm.id,
        name: alarm.name || alarm.id,
        role: alarm.role || null,
        builtin: !!alarm.builtin,
        timer: S.alarmTimers?.get(alarm.id) || null,
        arming_ends_at: isOn ? isoOrNull(alarmArming.endsAt(alarm.id)) : null,
        not_watched: isOn ? selectedZones.flatMap(zone => alarmArming.openIn(zone.id).map(id => ({ zone: zone.name || zone.id, name: entityName(id) }))) : [],
        state: alarmStateOf(isOn, selectedZones.length, activeCount),
        selected_zones: selectedZones.length,
        active_zones: activeCount,
        suppressed_zones: disarmedZones.length,
        zones: selectedZones.map(zone => ({ name: zone.name || zone.id, entity_id: S.zoneSwitchEntityIds(zone)[0], floor: (floors.find(f => f.id === zone.floor_id) || floors[0])?.name || "" })),
        suppression_reasons: disarmedZones.map(zone => ({
          zone_id: S.nameSlug(zone.name) || zone.id,
          zone_raw_id: zone.id,
          zone_name: zone.name || zone.id,
          reason: "zone_disarmed",
          source: S.zoneSwitchEntityIds(zone)[0],
        })),
      };
    }),
    // used: false while no alarm has automatic rules, so Guests changes nothing yet.
    guests: { ...(S.alarmAuto?.guests() || { on: false, until: null }), used: !!S.alarmAuto?.status().length },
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
// What sets an alarm off: the types above, and sounds only when chosen (D-086). Automations have no choice for sounds.
function alarmFilters(alarm) {
  const chosen = alarm.trigger_filters || alarm.filters || null;
  return { ...normaliseAlarmTriggerFilters(chosen), sound: chosen?.sound === true };
}

// Home Assistant's entity list by id, made again when the list is.
let _entries = { list: null, byId: new Map() };
function registryEntry(entityId) {
  const list = S.haRegistry?.entities;
  if (_entries.list !== list) _entries = { list, byId: new Map((list || []).map(e => [e.entity_id, e])) };
  return _entries.byId.get(entityId);
}
function classifyAlarmTriggerType(entityId, st) {
  return detectionKind(entityId, st, registryEntry(entityId), !!S.haRegistry?.loaded);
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
  return oncePerCamera(matches);
}

// A detection that several copies of one camera report is one, under the first copy's id (D-091).
function oncePerCamera(matches) {
  const found = new Map();
  for (const m of matches) {
    if (S.cameraMerges.quiet(m.entity_id)) continue;
    const id = S.cameraMerges.lead(m.entity_id), had = found.get(id);
    if (had && (Date.parse(had.last_changed) || 0) <= (Date.parse(m.last_changed) || 0)) continue;
    found.set(id, id === m.entity_id ? m : { ...m, entity_id: id, name: S.serverHaStates[id]?.attributes?.friendly_name || m.name });
  }
  return [...found.values()];
}
function withMembers(zone, unwatched) {
  const inside = sensorGroups.withMembers(zone, unwatched);
  return { ...inside, matches: oncePerCamera(inside.matches) };
}

// true or false, or null when it is not known. For a merged camera, whether any copy that counts detects it.
function isDetecting(id) {
  const st = S.serverHaStates[S.cameraMerges.speaker(id)];
  return !st || ["unavailable", "unknown"].includes(st.state) ? null : S.isTriggeredStateValue(st.state);
}

// Entry delays, triggered-for times and notices (alarm-triggers.js, D-044).
const alarmTriggers = createAlarmTriggers({
  ...jsonFile("alarm_triggers.json"),
  log: text => console.log(`[HA-Overwatch] ${text}`),
});
S.alarmTriggers = alarmTriggers;

// Leaving delays, and doors that were open when their zone was armed (alarm-arming.js, D-045).
const alarmArming = createAlarmArming({
  ...jsonFile("alarm_arming.json"),
  log: text => console.log(`[HA-Overwatch] ${text}`),
});

// Sirens to stop when a Triggered alarm is disarmed (alarm-sirens.js, D-050).
const alarmSirens = createAlarmSirens({
  ...jsonFile("alarm_sirens.json"),
  isOn: id => S.serverHaStates[id]?.state === "on",
  turnOff: ids => S.turnOffEntities(ids),
  turnOn: ids => S.turnOnEntities(ids),
  log: text => console.log(`[HA-Overwatch] ${text}`),
});

S.alarmSirens = alarmSirens;

// How long a detection must last before an alarm counts it (alarm-lasting.js, D-127).
const detectionTimes = createDetectionTimes({ tooShort: x => S.historyTooShort?.(x) });
let lasted = new Map();   // "alarm id|zone id" -> since(type), from the last check
// 0: the alarm counts it at once. A time in ms: it does since then. null: it has not lasted long enough.
S.detectionCounts = (alarmId, zoneId, type) => lasted.get(`${alarmId}|${zoneId}`)?.(type) ?? 0;

// Whether an alarm does anything with this kind in a zone that is like this now.
function usesKind(alarm, triggers, type, alarmOn, zoneIsOn) {
  const when = !zoneIsOn ? "off" : alarmOn ? "armed" : "disarmed";
  return (when === "armed" && triggers.has(type)) || strings(alarm.detection_reports?.[when]).includes(type) || strings(alarm.detection_actions?.[when]).includes(type);
}

// Told after every check what each alarm is doing: fn(rows, zoneOn). A row is { alarm, on: true | false | null (not
// reported), phase: null | "pending" | "triggered", since, ends_at, hits: armed zones detecting something now, zones: the
// zones that set it off, or are detecting something, others: its other zones detecting something, with disarmed: true
// when the zone's switch is off }. All three are [{ zone_raw_id, zone_name, matches }].
S.alarmWatchers = [];
function tellAlarmWatchers(rows, zoneOn) {
  for (const fn of S.alarmWatchers) {
    try { fn(rows, zoneOn); }
    catch (e) { console.error("[HA-Overwatch] Alarm watcher failed:", e); S.noteProblem?.("check", "alarms", { error: e.message }); }
  }
}

const isoOrNull = ms => (ms ? new Date(ms).toISOString() : null);
const entityName = id => S.serverHaStates[id]?.attributes?.friendly_name || id;

// A sensor group in a zone counts as the sensors in it that are on (sensor-groups.js).
const sensorGroups = createSensorGroups({ states: () => S.serverHaStates, isOn: state => S.isTriggeredStateValue(state), typeOf: classifyAlarmTriggerType });
S.movementSensorsIn = sensorGroups.movementIn;

// Open doors and windows only: someone moving in a zone while it is armed still sets it off.
function isOpenDoor(entityId) {
  const st = S.serverHaStates[entityId];
  if (!st || ["unavailable", "unknown"].includes(st.state)) return null;
  return S.isTriggeredStateValue(st.state) && ["door", "window"].includes(classifyAlarmTriggerType(entityId, st));
}

// Doors that were open when their zone was armed are watched from when they have stayed closed (D-152). ha-listener.js also calls
// it just before a door opens, so that opening it again counts.
function noteClosedDoors() {
  alarmArming.refresh(id => (isOpenDoor(id) === false && S.doorJustClosed?.(id) ? true : isOpenDoor(id)));
}

function noteAlarmCommand(alarmId, on, person) {
  const alarm = S.loadAlarms().find(a => a.id === alarmId);
  if (!alarm) return;
  const zones = S.alarmSelectedZones(alarm, S.loadZones(), loadGroups(), S.loadFloors());
  alarmArming.onCommand({
    id: alarmId, on, person,
    delayMs: seconds(alarm.leaving_delay_s, 600),
    zones: zones.map(z => ({ id: z.id, on: knownOn(S.zoneSwitchEntityIds(z)) })),
  });
  scheduleAlarmTriggerCheck();
}

function noteZoneFlip(switchId, on) {
  const zone = S.loadZones().find(z => S.zoneSwitchEntityIds(z).includes(switchId));
  if (zone) alarmArming.onZoneFlip(zone.id, on, on ? (zone.sensors || []).flatMap(sensorGroups.activeIn).filter(isOpenDoor) : []);
}

// What is not as expected in an alarm's zones: doors and windows that are open, and devices that are offline.
function alarmArmCheck(alarmId) {
  const alarm = S.loadAlarms().find(a => a.id === alarmId);
  if (!alarm) return null;
  const zones = S.loadZones(), groups = loadGroups();
  const hidden = new Set(zones.flatMap(z => (z.ha_excluded_entities || []).map(String)));
  const started = Object.keys(S.serverHaStates).length > 0;
  const once = zone => [...new Set((zone.sensors || []).filter(id => !hidden.has(id)).map(id => S.cameraMerges.speaker(id)))];
  return S.alarmSelectedZones(alarm, zones, groups, S.loadFloors()).flatMap(zone => once(zone).flatMap(id => {
    const offline = started && (!S.serverHaStates[id] || S.serverHaStates[id].state === "unavailable");
    const area = groups.find(g => (g.zone_ids || []).includes(zone.id))?.name || null;
    return (offline ? [id] : sensorGroups.activeIn(id).filter(isOpenDoor))
      .map(e => ({ entity_id: e, name: entityName(e), zone: zone.name || zone.id, area, problem: offline ? "offline" : "open" }));
  }));
}

// "on" and "off" only: null while HA is starting or has not reported the switch.
function knownOn(entityIds) {
  for (const id of entityIds) {
    const s = String(S.serverHaStates[id]?.state || "").toLowerCase();
    if (s === "on" || s === "off") return s === "on";
  }
  return null;
}

const seconds = (value, max) => Math.min(Math.max(Number(value) || 0, 0), max) * 1000;

// Each alarm is checked on its own (D-038). A detection counts as "armed" when the alarm and the zone are on. Otherwise it
// counts as "disarmed" when it is of a kind that runs the alarm's actions then; `runs` says which list: "disarmed" while the
// zone is on, "off" while it is not (D-099). A kind that runs actions while Armed without triggering the alarm gives a row with
// runs: "armed"; it makes neither of the alarm's sensors turn on. Where something triggers the alarm without running its actions,
// the rows of a Triggered alarm get runs: "triggered" once something until the alarm is over (D-129).
// An alarm with actions for only the zone that detects something also gets a row with runs: "triggered_zone" for each zone where
// something that runs actions was seen since it was triggered (D-130), and one whose lights go off per zone then a row with
// runs: "triggered_now" for each zone where something that runs actions is detected at this moment (D-132).
function buildAlarmTriggeredState() {
  const zones = S.loadZones();
  const groups = loadGroups();
  const floors = S.loadFloors();
  const alarms = S.loadAlarms();
  const zoneOn = id => {
    const zone = zones.find(z => z.id === id);
    return zone ? knownOn(S.zoneSwitchEntityIds(zone)) : false;
  };
  noteClosedDoors();
  alarmTriggers.keepOnly(new Set(alarms.map(a => a.id)));

  const watched = [];
  lasted = new Map();
  const result = {
    alarms: alarms.map(alarm => {
      const isOn = alarmIsOn(alarm);
      const filters = alarmFilters(alarm);
      const enabledTypes = new Set(Object.keys(filters).filter(k => filters[k]));
      const warn_no_filters = enabledTypes.size === 0;

      let triggered_armed = false;
      let triggered_disarmed = false;
      let triggered_zones = [];
      const acting = new Set(strings(alarm.detection_actions.armed)), alwaysActs = triggersAct(alarm);
      const quiet = [];   // zones with something that runs the actions for "Armed, not triggered"
      const actingZones = [];
      const seen = [];   // the zones that detect what triggers this alarm, armed or not

      const known = knownOn(S.alarmSwitchEntityIds(alarm)), waits = cleanDetectionTime(alarm).any;
      for (const zone of S.alarmSelectedZones(alarm, zones, groups, floors)) {
        const zoneIsOn = zoneIsArmed(zone), armed = isOn && zoneIsOn;
        let all = zoneAlarmTriggerMatches(zone), gone = [];
        if (waits) {
          // A group and the sensors in it can be of different kinds: the alarm goes by the group, reports by the sensors.
          const { since, keep } = detectionTimes.look(alarm, zone, [...all, ...withMembers({ matches: all }).matches], { known: known !== null, counts: type => usesKind(alarm, enabledTypes, type, isOn, zoneIsOn) });
          lasted.set(`${alarm.id}|${zone.id}`, since);
          all = all.filter(m => since(m.type) !== null);
          gone = [...new Map(keep.map(m => [m.entity_id, m])).values()];
        }
        let matches = all.filter(m => enabledTypes.has(m.type));
        const row = found => ({ zone_id: S.nameSlug(zone.name) || zone.id, zone_raw_id: zone.id, zone_name: zone.name || zone.id, armed, matches: found });
        if (!armed) {
          if (matches.length) seen.push(row(matches));
          const runs = zoneIsArmed(zone) ? "disarmed" : "off", acts = [...all, ...gone].filter(m => alarm.detection_actions[runs]?.includes(m.type));
          if (!acts.length) continue;
          triggered_zones.push({ ...row(acts), runs });
          triggered_disarmed = true;
          continue;
        }
        if (alarmArming.isLeaving(zone.id)) continue;
        const open = alarmArming.openIn(zone.id), counts = m => !sensorGroups.activeIn(m.entity_id).every(id => open.includes(id));
        const acted = [...new Map([...gone, ...all].map(m => [m.entity_id, m])).values()].filter(m => acting.has(m.type) && !enabledTypes.has(m.type) && counts(m));
        if (acted.length) quiet.push({ ...row(acted), armed: false, runs: "armed" });
        matches = matches.filter(counts);
        if (!matches.length) continue;
        if (matches.some(m => acting.has(m.type))) actingZones.push(zone.id);
        const hit = row(matches);
        triggered_zones.push(hit);
        seen.push(hit);
        triggered_armed = true;
      }

      // A zone whose switch HA has not reported counts as it always did: while something is detected.
      const inHits = triggered_zones.filter(z => z.armed && zoneOn(z.zone_raw_id) === true);
      const hits = inHits.map(z => withMembers(z, alarmArming.openIn(z.zone_raw_id)));
      const held = alarmTriggers.update({
        id: alarm.id,
        on: known,
        entryMs: seconds(alarm.entry_delay_s, 600),
        holdMs: seconds(alarm.triggered_for_s, 86400),
        instant: new Set(alarm.instant_zone_ids || []),
        waited: waits,
        acts: actingZones.length > 0,
        acting: actingZones,
        hits,
      }, zoneOn);
      watched.push({ alarm, on: known, phase: held?.state || null, since: held?.since || null, ends_at: held?.ends_at || null, acts: alwaysActs || !!held?.acts, acted: held?.acted || [], hits, zones: held?.zones || [], others: seen.filter(z => !inHits.includes(z)).map(z => ({ ...z, disarmed: zoneOn(z.zone_raw_id) === false })) });
      if (held) {
        const heldIds = new Set(held.zones.map(z => z.zone_raw_id));
        const others = triggered_zones.filter(z => !heldIds.has(z.zone_raw_id));
        triggered_armed = held.state === "triggered" || others.some(z => z.armed);
        triggered_zones = [...held.zones, ...others];
      }
      if (!alwaysActs && triggered_armed && (held?.state === "triggered" ? held.acts : actingZones.length)) triggered_zones = triggered_zones.map(z => (z.armed ? { ...z, runs: "triggered" } : z));
      const zoneRow = (id, runs) => { const name = zones.find(z => z.id === id)?.name || id; return { zone_id: S.nameSlug(name) || id, zone_raw_id: id, zone_name: name, armed: false, runs, matches: [] }; };
      if (triggered_armed && S.alarmActsPerZone?.(alarm)) {
        for (const id of new Set([...(held?.state === "triggered" ? held.acted : []), ...actingZones])) triggered_zones.push(zoneRow(id, "triggered_zone"));
      }
      if (triggered_armed && S.alarmEndsPerZone?.(alarm)) for (const id of actingZones) triggered_zones.push(zoneRow(id, "triggered_now"));
      triggered_zones.push(...quiet);
      const pending = held?.state === "pending" && !triggered_armed;

      const state = pending ? "pending" : triggered_armed ? "triggered_armed" : (triggered_disarmed ? "triggered_disarmed" : "clear");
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
        arming_ends_at: isOn ? isoOrNull(alarmArming.endsAt(alarm.id)) : null,
        pending_ends_at: pending ? new Date(held.ends_at).toISOString() : null,
        notice: alarmTriggers.notice(alarm.id),
      };
    }),
    generated_at: new Date().toISOString(),
  };
  S.onAlarmsTriggered?.(result.alarms);
  detectionTimes.sweep();
  _lastTriggered = { at: Date.now(), result };
  alarmSirens.update(alarms.map((alarm, i) => {
    const { triggered_armed, triggered_zones } = result.alarms[i];
    const triggered = triggered_armed && (triggersAct(alarm) || triggered_zones.some(z => z.runs === "triggered"));
    const quiet = triggered_zones.filter(z => z.runs === "armed");
    return {
      id: alarm.id,
      on: knownOn(S.alarmSwitchEntityIds(alarm)),
      triggered,
      quiet: quiet.length > 0,
      zones: [...new Set([...(triggered ? triggered_zones.filter(z => z.armed) : []), ...quiet].map(z => z.zone_raw_id))],
      get sirens() { return S.alarmSirenList(alarm); },   // looked up only for an alarm that went off
    };
  }), zoneOn);
  tellAlarmWatchers(watched, zoneOn);
  const deadlines = [alarmTriggers.nextDeadline(), alarmArming.nextDeadline(), detectionTimes.nextDeadline()].filter(Boolean);
  const deadline = deadlines.length ? Math.min(...deadlines) : null;
  clearTimeout(_deadlineTimer);
  if (deadline) _deadlineTimer = setTimeout(checkAlarmTriggers, deadline > Date.now() ? deadline - Date.now() + 20 : 2000);
  return result;
}

let _lastTriggered = null;
let _deadlineTimer = null;
let _checkTimer = null;

function checkAlarmTriggers() {
  try { buildAlarmTriggeredState(); }
  catch (e) { console.error("[HA-Overwatch] Alarm trigger check failed:", e.message); S.noteProblem?.("check", "alarms", { error: e.message }); }
}

// Every dashboard asks for this every few seconds, so an answer is shared for a moment.
function recentAlarmTriggeredState() {
  return _lastTriggered && Date.now() - _lastTriggered.at < 1000 ? _lastTriggered.result : buildAlarmTriggeredState();
}

// A zone's sensor changed: look now, so a detection shorter than HA's 5 s poll still counts. Several at once are one check.
function scheduleAlarmTriggerCheck() {
  if (_checkTimer) return;
  _checkTimer = setTimeout(() => { _checkTimer = null; checkAlarmTriggers(); }, 100);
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
