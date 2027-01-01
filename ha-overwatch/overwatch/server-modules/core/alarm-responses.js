/* HA Overwatch server: managed alarm response automations, automation action controls.
 * Part of server.js, split out in Phase 2. Runs once, in order, when server.js loads.
 * Names shared with other parts are on S (see README.md in this folder). */
const http    = require("http");
const fs      = require("fs");
const path    = require("path");
const https   = require("https");
const { URL } = require("url");
const { isDeepStrictEqual } = require("util");
const S = require("./shared");
const groupFloors = require("../../features/pickers/ow-group-floors");
const { createHash } = require("crypto");
const { jsonFile } = require("./json-file");
const scopes = require("./automation-scopes");
const sets = require("./action-sets");
const { triggersAct } = require("./alarm-choices");

S._haApiRequest = _haApiRequest;
S._reloadHAAutomations = _reloadHAAutomations;
S.syncAlarmResponseAutomations = syncAlarmResponseAutomations;
S.buildAutomationActionBranch = buildAutomationActionBranch;
S.givesUpTurningOff = givesUpTurningOff;
S._automationRunMode = _automationRunMode;
S._automationTurnOffId = _automationTurnOffId;
S._isTurnOffAutomationConfig = _isTurnOffAutomationConfig;
S._alarmSwitchForAutomationId = _alarmSwitchForAutomationId;
S._alarmTriggeredForAutomationId = _alarmTriggeredForAutomationId;
S._autoAllFiltersEnabled = _autoAllFiltersEnabled;
S._autoNoFiltersEnabled = _autoNoFiltersEnabled;
S._filteredZoneSensorEntityIdsForTrigger = _filteredZoneSensorEntityIdsForTrigger;
S._alarmConditionTemplate = _alarmConditionTemplate;
S._alarmStateTrigger = _alarmStateTrigger;
S._automationActionCall = _automationActionCall;
S.haAutomationsById = haAutomationsById;
S.pushHAAutomation = _pushManagedAlarmAutomation;
S.deleteHAAutomation = _deleteManagedAlarmAutomation;
S.buildHAAutomationTurnOffSet = buildHAAutomationTurnOffSet;
S.renameAlarmsInAutomations = renameAlarmsInAutomations;
S.buildHAAutomationSet = buildHAAutomationSet;
S.alarmSirenList = alarmSirenList;
S.alarmActsPerZone = alarmActsPerZone;
S.alarmEndsPerZone = alarmEndsPerZone;
S.alarmSirenPlan = alarmSirenPlan;
S.responseActionCheck = responseActionCheck;
S.turnOffEntities = turnOffEntities;
S.turnOnEntities = turnOnEntities;
S.updateAlarmResponseAutomations = updateAlarmResponseAutomations;

/* ── Managed alarm response automations (0.05.22) ────────────── */
// shared: always, older alarms only. triggered_disarmed: the alarm is Disarmed and the zone on; zone_off: the zone is off (D-099).
const ALARM_RESPONSE_SCOPES = ["shared", "triggered_armed", "triggered_disarmed", "zone_off"];
// An action in `shared` with `scopes` runs in those situations (D-127); one without, from an older alarm, in all.
const SITUATIONS = ["triggered_armed", "triggered_disarmed", "zone_off"];
// Only in `shared`: something runs the alarm's actions while it is Armed, without triggering it (D-129).
const QUIET = "armed_not_triggered";
const _situations = (scope, action) => (scope !== "shared" ? [scope] : Array.isArray(action?.scopes) ? action.scopes : SITUATIONS);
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
  return { id:String(a.id || `resp_${Math.random().toString(36).slice(2,9)}`), type, enabled, entities, targets, title:String(a.title || ''), message:String(a.message || ''), auto_zones:!!a.auto_zones, only_detected:a.only_detected === true, ...(a.off_per_zone === true && { off_per_zone:true }), ...(type === "light" && _cleanList(a.zone_ids).length && { zone_ids:_cleanList(a.zone_ids) }), ...(type === "light" && _cleanList(a.skip_entities).length && { skip_entities:_cleanList(a.skip_entities) }), trigger_for:_duration(a.trigger_for || a.for_duration || "00:00:00"), clear_mode:String(a.clear_mode || "none"), clear_for:_duration(a.clear_for || "00:00:00"), condition_mode:String(a.condition_mode || "always"), time_after:String(a.time_after || "00:00"), time_before:String(a.time_before || "23:59"), condition_entity:String(a.condition_entity || ""), condition_state:a.condition_state === "off" ? "off" : "on", off_when_limit_ends:a.off_when_limit_ends === true, maintain_state:a.maintain_state === true, repeat_s:type === "siren" ? Math.min(Math.max(Math.round(Number(a.repeat_s)) || 0, 0), 3600) : 0, ...(Array.isArray(a.scopes) && { scopes:[...SITUATIONS, QUIET].filter(x => a.scopes.includes(x)) }) };
}
function _legacyResponseActions(raw) { const out = []; const add = (key, type) => { if (!raw?.[key]) return; const a = alarmResponseAction({ id:type, ...raw[key] }, type); if (a.enabled) out.push(a); }; add("notify", "notify"); add("sirens", "siren"); add("lights", "light"); add("scripts", "script"); add("automations", "automation"); return out; }
function alarmResponseSet(alarm, scope) { const responses = (alarm?.responses && typeof alarm.responses === "object") ? alarm.responses : {}; const raw = (responses[scope] && typeof responses[scope] === "object") ? responses[scope] : {}; const actions = Array.isArray(raw.actions) ? raw.actions.flatMap((a, i) => sets.isUse(a) ? _setResponseActions(a) : [alarmResponseAction({ id:`action${i}`, ...a }, a?.type || "light")]) : _legacyResponseActions(raw); if (scope !== "shared") actions.forEach(a => { delete a.scopes; }); return { actions: actions.filter(a => !a.scopes || a.scopes.length).flatMap(a => _perZone(alarm, a)) }; }

/* "Only the zone where something is detected" (D-130): one action for each zone, with `zones`, which starts and ends by what
 * happens there. A light that is in several zones gets one for those together. What was picked by hand stays one for the whole alarm. */
const ZONE_KEYS = { light:"lights", siren:"sirens" };
const _isPerZone = a => !!(ZONE_KEYS[a?.type] && a.auto_zones && a.only_detected === true);
// "Only for these zones" of a light action (D-133): it starts and ends by what happens in those.
const _onlyZones = a => a?.type === "light" && Array.isArray(a.zone_ids) && a.zone_ids.length > 0;
const _byZones = a => _isPerZone(a) || _onlyZones(a);
function alarmActsPerZone(alarm) { return Object.values(alarm?.responses || {}).some(r => (r?.actions || []).some(_byZones)); }
// Also while the alarm is triggered each zone's lights go off by themselves (D-132).
const _endsPerZone = a => a?.type === "light" && a.off_per_zone === true && _byZones(a);
function alarmEndsPerZone(alarm) { return Object.values(alarm?.responses || {}).some(r => (r?.actions || []).some(_endsPerZone)); }
function _perZone(alarm, a) {
  if (a.set_step || !_byZones(a)) return [a];
  const zonesOf = new Map(), groups = new Map(), only = _onlyZones(a) ? new Set(a.zone_ids) : null;
  const selected = S.alarmSelectedZones(alarm, S.loadZones(), S.loadGroups(), S.loadFloors()).filter(z => !only || only.has(z.id));
  // With none of its zones in the alarm any more it does nothing, rather than run for every zone.
  const these = only && { zones:selected.map(z => z.id).sort() };
  if (only && !selected.length) return [];
  if (!_isPerZone(a)) return [{ ...a, ...these, auto_zones:false, entities:[...new Set([...(a.auto_zones ? selected.flatMap(z => _usedZoneEntities(z, a)) : []), ...a.entities])] }];
  for (const zone of selected) {
    for (const id of _usedZoneEntities(zone, a)) if (!a.entities.includes(id)) zonesOf.set(id, [...new Set([...(zonesOf.get(id) || []), zone.id])]);
  }
  for (const [id, zones] of zonesOf) {
    const key = [...zones].sort().join("|");
    if (!groups.has(key)) groups.set(key, { zones:[...zones].sort(), entities:[] });
    groups.get(key).entities.push(id);
  }
  const own = [...groups].map(([key, g]) => ({ ...a, ...g, id:`${a.id}_${createHash("md5").update(key).digest("hex").slice(0, 8)}`, auto_zones:false }));
  return [...own, ...(a.entities.length ? [{ ...a, ...these, auto_zones:false }] : [])];
}

/* An action set in an alarm (D-082): one action for each step. Lights and sirens it turns on count as the alarm's own, so
 * disarming stops the sirens (D-050); the rest are "step" actions, made as in an automation. */
function _setResponseActions(use) {
  return sets.stepActions(use, S.loadActionSets()).map(step => {
    const own = ["light", "siren"].includes(step.type) && (step.service || "turn_on") === "turn_on";
    const a = alarmResponseAction({ ...step, entities:[], targets:[], title:"", message:"", type: own ? step.type : "step", scopes:use.scopes, maintain_state:false, repeat_s:0 });
    const undo = step.set_step.undo;
    return { ...a, enabled:true, step, set_step:step.set_step, clear_mode: undo ? step.set_step.over : "none", clear_for:step.set_step.wait };
  });
}
function _setStepHome() { return { zones:S.loadZones(), groups:S.loadGroups(), floors:S.loadFloors() }; }
function _setStepTargets(action) { return sets.entitiesOf(_automationActionCall(action.step, _setStepHome())).filter(id => !_serverEntityHidden(id)); }
function _setStepSequence(alarm, scope, action) {
  const seq = [];
  if (action.type !== "step") _pushDomainServiceActions(seq, _setStepTargets(action), action.type, "turn_on");
  else {
    const call = action.step.type === "notify" ? S.notifyAction(action.step) : _automationActionCall(action.step, _setStepHome());
    if (call) seq.push(call);
  }
  seq.forEach(_withContinueOnError);
  if (seq.length && action.set_step.undo) seq.push({ event:"ha_overwatch_action_started", event_data:{ ow_id:alarmResponseAutomationId(alarm, scope), action_id:action.id } });
  return seq;
}
// The automations that turn off what an alarm's sets turned on.
function buildAlarmSetTurnOffs(alarm, scope) {
  const actions = alarmResponseSet(alarm, scope).actions.filter(a => a.set_step?.undo);
  if (!actions.length) return [];
  const heldBy = sets.holders(S.loadActionSets(), _setStepHome());
  return actions.map(a => {
    const entities = _setStepTargets(a);
    if (!entities.length) return null;
    return sets.turnOffAutomation({
      ..._alarmTurnOffNames(alarm, scope, a), started:{ ow_id:alarmResponseAutomationId(alarm, scope), action_id:a.id }, step:a.set_step, entities, heldBy, staysOver:_waitUntilStaysClear, turnOff:ids => _setTurnOffCalls(a.type, ids, alarm),
      over:a.set_step.over === "when_alarm_disarmed" ? `is_state('${S.alarmSwitchEntityIds(alarm)[0]}', 'off')` : _scopeClear(alarm, scope, a),
    });
  }).filter(Boolean);
}
function _alarmTurnOffNames(alarm, scope, action) {
  const id = `${alarmResponseAutomationId(alarm, scope)}_turn_off_${action.id}`, alarmName = alarm?.name || alarm?.id || "Alarm";
  return {
    id, alias:`HA-Overwatch - Alarm - ${alarmName} - ${_scopeLabel(scope)} - Turn OFF - ${action.id}`,
    variables:{ ow_id:id, ow_name:`Alarm ${alarmName} ${scope} turn off`, ow_managed:true, ow_type:"alarm_response", ow_alarm_id:alarm?.id || null, ow_alarm_name:alarmName, ow_trigger_scope:scope, ow_cleanup:true },
  };
}
// A light with "Only run" is turned off by an automation that starts only when the light was turned on (D-083): by the end the
// condition may have changed either way, so it cannot tell whether the alarm did it.
// So does one for each zone that goes off on disarming: that must leave the lights of the other zones alone (D-130).
function _lightHasOwnTurnOff(a) { return a.type === "light" && !a.set_step && a.enabled && a.clear_mode !== "none" && (_responseActionConditions(a).length > 0 || a.maintain_state || (!!a.zones && a.clear_mode !== "when_alarm_clears")); }
function buildAlarmLightTurnOffs(alarm, scope) {
  const armSwitch = S.alarmSwitchEntityIds(alarm)[0];
  // "Disarmed" is something that happens after the light came on: a Disarmed alarm can turn lights on too. A detection that goes
  // on after disarming starts the alarm's actions again, which is no reason to forget that it was just disarmed.
  const wasArmed = `is_state('${armSwitch}', 'on') or (is_state('${armSwitch}', 'off') and (now() - states['${armSwitch}'].last_changed).total_seconds() < 10)`;
  const starts = cleared => ({
    when_alarm_clears: { over:cleared, first:[] },
    when_alarm_disarmed: { over:`is_state('${armSwitch}', 'off')`, first:[{ wait_template:`{{ ${wasArmed} }}` }] },
    when_alarm_clears_or_disarmed: { over:`(${cleared}) or (ow_armed and is_state('${armSwitch}', 'off'))`, first:[{ variables:{ ow_armed:`{{ ${wasArmed} }}` } }] },
  });
  return alarmResponseSet(alarm, scope).actions.filter(_lightHasOwnTurnOff).map(a => {
    const off = _cleanupSequenceForResponseAction(alarm, a), wait = _durationForHA(a.clear_for), start = starts(_scopeClear(alarm, scope, a));
    if (!off.length || !start[a.clear_mode]) return null;
    const { over, first } = start[a.clear_mode], entity_id = off.flatMap(c => c.target.entity_id);
    return _offWhenLimitEnds({
      ..._alarmTurnOffNames(alarm, scope, a), description:"Created by HA-Overwatch", mode:"restart",
      triggers:[_actionLifecycleEventTrigger({ id:alarmResponseAutomationId(alarm, scope) }, a)], conditions:[],
      actions: a.maintain_state ? [...first, _keepOnUntil(over, _responseActionTargets(alarm, a), wait), ...off.map(_withContinueOnError)] : [...first, { wait_template:`{{ ${over} }}` },
        ...(wait ? [{ wait_template:`{{ not (${over}) }}`, timeout:wait, continue_on_timeout:true }, _waitUntilStaysClear(over, { target:{ entity_id } }, wait)] : []),
        ...off.map(_withContinueOnError)],
    }, a, off);
  }).filter(Boolean);
}
/* "Keep forcing ON", as in the Automation Editor: a light that something else turns off is turned on again within 20 seconds, until
 * the alarm turns it off. Ends when it has been over for the whole wait; a detection meanwhile starts the wait again. */
function _keepOnUntil(over, ids, wait) {
  const every = _durationToSeconds(MAINTAIN_EVERY), waitS = _durationToSeconds(wait), parts = Math.ceil(waitS / every);
  const on = () => { const seq = []; _pushDomainServiceActions(seq, ids, "light", "turn_on"); return seq.map(_withContinueOnError); };
  return { repeat:{ sequence:[
    { repeat:{ while:[{ condition:"template", value_template:`{{ not (${over}) }}` }], sequence:[
      { wait_template:`{{ ${over} }}`, timeout:MAINTAIN_EVERY, continue_on_timeout:true },
      { if:[{ condition:"template", value_template:`{{ not (${over}) }}` }], then:on() },
    ] } },
    ...(parts ? [{ repeat:{ while:[{ condition:"template", value_template:`{{ repeat.index <= ${parts} and (${over}) }}` }], sequence:[
      { wait_template:`{{ not (${over}) }}`, timeout:{ seconds:Math.round(waitS / parts * 1000) / 1000 }, continue_on_timeout:true },
      ...(parts > 1 ? [{ if:[{ condition:"template", value_template:`{{ repeat.index < ${parts} and (${over}) }}` }], then:on() }] : []),
    ] } }] : []),
  ], until:[{ condition:"template", value_template:`{{ ${over} }}` }] } };
}
const MAINTAIN_EVERY = "00:00:20";
function _setTurnOffCalls(type, ids, alarm) {
  const seq = [];
  if (type === "siren") _pushSirenOffActions(seq, alarm || {}, ids);
  else _pushDomainServiceActions(seq, ids, "light", "turn_off");
  return seq;
}

function alarmResponseAutomationId(alarm, scope) {
  const slug = S.nameSlug(alarm?.name) || alarm?.id || "alarm";
  return `ow_alarm_${slug}_${scope}_response`;
}

function alarmTriggerBinaryEntity(alarm, scope) {
  const slug = S.nameSlug(alarm?.name) || alarm?.id || "alarm";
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


function _serverEntityHidden(entityId) { const id = String(entityId || ""); if (!id) return true; const st = S.serverHaStates[id]; if (st?.attributes?.hidden_by || st?.attributes?.disabled_by) return true; try { const reg = (S.haRegistry.entities || []).find(e => e.entity_id === id || e.id === id); if (reg?.hidden_by || reg?.disabled_by) return true; } catch {} return false; }
function _zoneResponseEntities(zone, key) { const hidden = new Set((zone?.ha_excluded_entities || zone?.hidden_entities || zone?.excluded_entities || []).map(String)); return _cleanList(zone?.[key] || []).filter(entityId => !hidden.has(String(entityId))).filter(entityId => !_serverEntityHidden(entityId)); }
// The lights or sirens of a zone that an action uses: without the ones it leaves out (D-133).
function _usedZoneEntities(zone, action) { return _zoneResponseEntities(zone, ZONE_KEYS[action.type]).filter(id => !action.skip_entities?.includes(id)); }
function resolveAlarmResponseEntities(alarm, responseKey, action) { const manual = _cleanList(action?.entities || []); if (!action?.auto_zones) return [...new Set(manual)].filter(entityId => !_serverEntityHidden(entityId)); const selectedZones = S.alarmSelectedZones(alarm, S.loadZones(), S.loadGroups(), S.loadFloors()); const fromZones = selectedZones.flatMap(zone => _zoneResponseEntities(zone, responseKey)).filter(id => !action.skip_entities?.includes(id)); return [...new Set([...fromZones, ...manual])].filter(entityId => !_serverEntityHidden(entityId)); }
function alarmCleanupAutomationId(alarm, scope) { const slug = S.nameSlug(alarm?.name) || alarm?.id || "alarm"; return `ow_alarm_${slug}_${scope}_cleanup_response`; }
/* What starts a list of actions: [{ entity, runs }]. Home Assistant has one sensor for every detection that does not count as
 * armed. Its triggered_zones say which list each zone runs, so with `runs` a template looks there. An alarm that was not saved
 * since 0.05.37.27 has one list for both, started by the sensor itself, as it always was.
 * What happens without triggering an Armed alarm turns on neither sensor, because automations of the owner may use them (D-129).
 * It is looked up at the one for Disarmed, so that the other one always means Triggered. An alarm that something triggers
 * without running its actions has those started by the rows too, not by being Triggered.
 * An action for certain zones (`zones`) always goes by their rows; for a Triggered alarm those are "triggered_zone" (D-130),
 * or with `off_per_zone` "triggered_now", which are there only while something is detected (D-132). */
function _scopeSources(alarm, scope, action) {
  const list = _alarmSources(alarm, scope, action), armed = alarmTriggerBinaryEntity(alarm, "triggered_armed");
  return !action?.zones ? list : list.map(src => ({ entity:src.entity, runs:src.entity === armed ? [action.type === "light" && action.off_per_zone ? "triggered_now" : "triggered_zone"] : src.runs ? [src.runs] : ["disarmed", "off"], zones:action.zones }));
}
function _alarmSources(alarm, scope, action) {
  const armed = { entity:alarmTriggerBinaryEntity(alarm, "triggered_armed"), ...(!triggersAct(alarm) && { runs:"triggered" }) }, disarmed = { entity:alarmTriggerBinaryEntity(alarm, "triggered_disarmed") };
  if (scope === "shared" && action?.scopes) {
    const either = action.scopes.includes("triggered_disarmed") && action.scopes.includes("zone_off");
    return [...(action.scopes.includes("triggered_armed") ? [armed] : []), ...(either ? [disarmed] : action.scopes.filter(x => x !== "triggered_armed" && x !== QUIET).flatMap(x => _alarmSources(alarm, x))), ...(action.scopes.includes(QUIET) ? [{ ...disarmed, runs:"armed" }] : [])];
  }
  if (scope === "shared") return [armed, disarmed];
  if (scope === "triggered_armed") return [armed];
  if (scope === "zone_off") return [{ ...disarmed, runs:"off" }];
  return [alarm?.responses?.zone_off ? { ...disarmed, runs:"disarmed" } : disarmed];
}
const _runsCount = ({ entity, runs, zones }) => `(state_attr('${entity}', 'triggered_zones') or []) | selectattr('runs', 'defined') | ${zones ? `selectattr('runs', 'in', ${JSON.stringify(runs)}) | selectattr('zone_raw_id', 'in', ${JSON.stringify(zones)})` : `selectattr('runs', 'eq', '${runs}')`} | list | count`;
// While the sensor is unavailable nothing is known, so nothing is over.
const _sourceClear = src => src.runs ? `(states('${src.entity}') in ['on', 'off'] and ${_runsCount(src)} == 0)` : `is_state('${src.entity}', 'off')`;
const _scopeClear = (alarm, scope, action) => _scopeSources(alarm, scope, action).map(_sourceClear).join(" and ");
function _sourceTrigger(src, starts, duration) {
  if (!src.runs) return _triggerWithFor(src.entity, starts ? { to:"on" } : { from:"on", to:"off" }, duration);
  const wait = _durationForHA(duration);
  return { trigger:"template", value_template:`{{ ${starts ? `${_runsCount(src)} > 0` : _sourceClear(src)} }}`, ...(wait && { for:wait }) };
}
const SCOPE_LABELS = { shared:"Triggered Armed & Disarmed", triggered_armed:"Triggered Armed", triggered_disarmed:"Triggered Disarmed", zone_off:"Zone Off" };
function _scopeLabel(scope) { return SCOPE_LABELS[scope]; }
function _responseActionConditions(action) { const mode = action.condition_mode || "always"; if (mode === "night") return [{ condition:"state", entity_id:"sun.sun", state:"below_horizon" }]; if (mode === "time") { const cond = { condition:"time" }; if (action.time_after) cond.after = action.time_after; if (action.time_before) cond.before = action.time_before; return [cond]; } if (mode === "entity" && action.condition_entity) return [{ condition:"state", entity_id: action.condition_entity, state: action.condition_state === "off" ? "off" : "on" }]; return []; }
function _responseActionTargets(alarm, action) { if (action.set_step) return action.type === "step" ? [] : _setStepTargets(action); if (action.type === "light") return resolveAlarmResponseEntities(alarm, "lights", action); if (action.type === "siren") return resolveAlarmResponseEntities(alarm, "sirens", action); if (action.type === "script") return _cleanList(action.entities); if (action.type === "automation") return _cleanList(action.entities); return _cleanList(action.entities); }
// What an action in several situations says depends on which one started it.
function _byStart(alarm, scope, action, armed, other) {
  const all = _situations(scope, action);
  if (!action.scopes || !all.includes("triggered_armed")) return other;
  return all.length === 1 ? armed : `{% if trigger.entity_id == '${alarmTriggerBinaryEntity(alarm, "triggered_armed")}' %}${armed}{% else %}${other}{% endif %}`;
}
const _otherWords = (scope, action) => { const all = _situations(scope, action); if (all.includes(QUIET)) return all.some(x => x !== QUIET && x !== "triggered_armed") ? "" : " while Armed, without triggering it"; return " " + (!all.includes("triggered_disarmed") ? "in a zone that is off" : action.scopes && all.includes("zone_off") ? "while Disarmed or in a zone that is off" : "while Disarmed"); };
function _serviceSequenceForResponseAction(alarm, scope, action) { if (action.set_step) return _setStepSequence(alarm, scope, action); const alarmName = alarm?.name || alarm?.id || "Alarm"; const seq = []; if (action.type === "notify") { const scopeWord = action.scopes ? _byStart(alarm, scope, action, "triggered_armed", _situations(scope, action).find(x => x !== "triggered_armed")) : scope; const targets = action.targets.length ? action.targets : ["notify.notify"]; targets.forEach(target => { const svc = String(target || "notify.notify").startsWith("notify.") ? String(target).slice("notify.".length) : String(target || "notify"); const title = (action.title || `HA-Overwatch - Alarm - ${alarmName}`).replace(/\{\{\s*alarm_name\s*\}\}/g, alarmName).replace(/\{\{\s*trigger_scope\s*\}\}/g, () => scopeWord); const message = (action.message || (scope === "triggered_armed" ? `Alarm ${alarmName} triggered.` : _byStart(alarm, scope, action, `Alarm ${alarmName} triggered.`, `Detection in ${alarmName}${_otherWords(scope, action)}.`))).replace(/\{\{\s*alarm_name\s*\}\}/g, alarmName).replace(/\{\{\s*trigger_scope\s*\}\}/g, () => scopeWord); seq.push({ action: `notify.${svc}`, data: { title, message } }); }); } else if (action.type === "light") _pushDomainServiceActions(seq, _responseActionTargets(alarm, action), "light", "turn_on"); else if (action.type === "siren") _pushDomainServiceActions(seq, _responseActionTargets(alarm, action), "siren", "turn_on"); else if (action.type === "script") _pushDomainServiceActions(seq, _responseActionTargets(alarm, action), "script", "turn_on"); else if (action.type === "automation") { const ids = _responseActionTargets(alarm, action); if (ids.length) seq.push({ action: "automation.trigger", target: { entity_id: _asTargetValue(ids) }, data: { skip_condition: true } }); } return seq; }
function _cleanupSequenceForResponseAction(alarm, action) { const seq = []; if (!action.clear_mode || action.clear_mode === "none") return seq; if (action.type === "light") _pushDomainServiceActions(seq, _responseActionTargets(alarm, action), "light", "turn_off"); if (action.type === "siren") _pushSirenOffActions(seq, alarm, _responseActionTargets(alarm, action)); return seq; }

/* ── Sirens and disarming (D-050, alarm-sirens.js) ── */
function _sirenActions(alarm, scope) { return alarmResponseSet(alarm, scope).actions.filter(a => a.enabled && a.type === "siren"); }
// Every siren an alarm can start, and how long after the alarm clears HA stops it (null: only a disarm does).
function alarmSirenList(alarm) {
  const sirens = new Map();
  for (const scope of ALARM_RESPONSE_SCOPES) {
    for (const action of _sirenActions(alarm, scope)) {
      const armed = _situations(scope, action).includes("triggered_armed");
      const clears = !(armed && action.repeat_s) && ["when_alarm_clears", "when_alarm_clears_or_disarmed"].includes(action.clear_mode);
      const clearMs = clears ? _durationToSeconds(action.clear_for) * 1000 : null;
      for (const id of _responseActionTargets(alarm, action)) {
        const old = sirens.get(id);
        sirens.set(id, {
          id,
          armed: armed || !!old?.armed,
          // Only sounds for these zones; null: for any.
          zones: action.zones && (!old || old.zones) ? [...new Set([...(old?.zones || []), ...action.zones])] : null,
          quiet: _situations(scope, action).includes(QUIET) || !!old?.quiet,
          clearMs: !old ? clearMs : old.clearMs === null || clearMs === null ? null : Math.max(old.clearMs, clearMs),
          // The shortest, when several actions sound it again.
          repeatMs: Math.min(old?.repeatMs || Infinity, armed && action.repeat_s ? action.repeat_s * 1000 : Infinity) || 0,
        });
      }
    }
  }
  return [...sirens.values()].map(s => ({ ...s, repeatMs: Number.isFinite(s.repeatMs) ? s.repeatMs : 0 }));
}
// Whether HA would run an action now, worked out from the conditions its automation gets, so both follow one rule:
// { runs: true | false | null (cannot tell), why: what stopped it }. `clock` is the time in HA's time zone, "HH:MM:SS".
function responseActionCheck(action, clock) {
  for (const c of _responseActionConditions(action)) {
    if (c.condition === "time") {
      const full = (t, other) => (t ? `${t}:00`.slice(0, 8) : other);
      const after = full(c.after, "00:00:00"), before = full(c.before, "24:00:00");
      if (!clock) return { runs: null, why: "" };
      const inside = after <= before ? clock >= after && clock < before : clock >= after || clock < before;
      if (!inside) return { runs: false, why: "outside the set hours" };
    } else if (c.condition === "state") {
      const st = S.serverHaStates[c.entity_id];
      if (!st) return { runs: null, why: "" };
      if (![].concat(c.state).includes(st.state)) return { runs: false, why: c.entity_id === "sun.sun" ? "it was not night" : `${st.attributes?.friendly_name || c.entity_id} was ${st.state}` };
    } else return { runs: null, why: "" };
  }
  return { runs: true, why: "" };
}
// What HA does with each siren when the alarm is triggered in these zones: [{ id, uses: [{ delayMs, runs, why }] }]
function alarmSirenPlan(alarm, clock, zoneIds) {
  const plan = new Map();
  for (const scope of ["shared", "triggered_armed"]) {
    for (const action of _sirenActions(alarm, scope).filter(a => _situations(scope, a).includes("triggered_armed") && (!a.zones || !zoneIds || a.zones.some(z => zoneIds.includes(z))))) {
      const use = { delayMs: _durationToSeconds(action.trigger_for) * 1000, ...responseActionCheck(action, clock) };
      for (const id of _responseActionTargets(alarm, action)) plan.set(id, [...(plan.get(id) || []), use]);
    }
  }
  return [...plan].map(([id, uses]) => ({ id, uses }));
}
// A detection that goes on after the alarm is disarmed counts as "while Disarmed" from then on. That must not start the
// siren that disarming has just stopped: only a new detection may.
function _sirenStartConditions(alarm, scope, action, triggerIds) {
  if (action.type !== "siren" || scope === "triggered_armed") return [];
  const armed = alarmTriggerBinaryEntity(alarm, "triggered_armed");
  // Another zone may detect something long after the sensor turned on: then its rows change, not its state.
  const when = action.zones ? "last_updated" : "last_changed";
  if (action.scopes?.includes(QUIET)) {
    // Disarming stops it here too when the alarm was not triggered, so what starts it while Disarmed also looks at the switch.
    const own = _scopeSources(alarm, scope, action).flatMap((src, i) => src.entity === armed || String(src.runs) === "armed" ? [triggerIds[i]] : []);
    if (own.length === triggerIds.length) return [];
    const sw = S.alarmSwitchEntityIds(alarm)[0], long = id => `(states['${id}'] is none or (trigger.to_state.${when} - states['${id}'].last_changed).total_seconds() | abs > 10)`;
    return [{ condition:"template", value_template:`{{ trigger.id in ${JSON.stringify(own)} or (${long(armed)}${sw ? ` and (is_state('${sw}', 'on') or ${long(sw)})` : ""}) }}` }];
  }
  return [{ condition:"template", value_template:`{{ trigger.entity_id == '${armed}' or states['${armed}'] is none or (trigger.to_state.${when} - states['${armed}'].last_changed).total_seconds() | abs > 10 }}` }];
}
// A siren that another alarm uses is left on while that alarm is still Triggered.
function _pushSirenOffActions(seq, alarm, ids) {
  // users: the conditions that say one does.
  const on = src => (src.runs ? { condition:"template", value_template:`{{ ${_runsCount(src)} > 0 }}` } : { condition:"state", entity_id:src.entity, state:"on" });
  const others = S.loadAlarms().filter(a => a.id !== alarm.id).flatMap(a => alarmSirenList(a).filter(s => ids.includes(s.id)).flatMap(s => [
    ...(s.armed ? [{ id:s.id, on:on(_scopeSources(a, "triggered_armed", s)[0]) }] : []),
    ...(s.quiet ? [{ id:s.id, on:on(_scopeSources(a, "shared", { scopes:[QUIET], zones:s.zones })[0]) }] : []),
  ]));
  const byUsers = new Map();
  for (const id of ids) {
    const users = others.filter(o => o.id === id).map(o => o.on);
    const key = JSON.stringify(users);
    if (!byUsers.has(key)) byUsers.set(key, { users, ids:[] });
    byUsers.get(key).ids.push(id);
  }
  for (const { users, ids:group } of byUsers.values()) {
    const off = [];
    _pushDomainServiceActions(off, group, "siren", "turn_off");
    if (users.length) seq.push({ if:[{ condition:"not", conditions:users }], then:off });
    else seq.push(...off);
  }
}
// One call for each, so one siren that fails does not leave the others on.
function turnOffEntities(ids) { _switchEach(ids, "off"); }
function turnOnEntities(ids) { _switchEach(ids, "on"); }
function _switchEach(ids, to) {
  for (const entity_id of ids) {
    _haApiRequest("POST", `/api/services/${entity_id.split(".")[0]}/turn_${to}`, { entity_id })
      .then(r => { if (r.status >= 300) throw new Error(`HTTP ${r.status}`); })
      .catch(e => { console.error(`[HA-Overwatch] Could not turn ${to} ${entity_id}: ${e.message}`); if (to === "off") S.noteProblem?.("siren", entity_id, { name: S.serverHaStates[entity_id]?.attributes?.friendly_name || entity_id, error: e.message }); });
  }
}

function _triggerWithFor(entity_id, fields = {}, duration = "00:00:00") { const t = { trigger: "state", entity_id, ...fields }; const f = _durationForHA(duration); if (f) t.for = f; return t; }
// A template also becomes true when the sensor is back after a restart of Home Assistant, which is not the end of a detection.
const CLEARED_FROM_KNOWN = { condition:"template", value_template:"{{ trigger.platform != 'template' or (trigger.from_state is not none and trigger.from_state.state in ['on', 'off']) }}" };
// An action in several situations is over when none of them goes on. Disarming ends it by itself.
// Several zones can start or end at the same moment, each with a run of its own.
const MANY = { mode:"parallel", max:100 };
const _allClear = (alarm, scope, a, disarmId) => ({ condition:"template", value_template:`{{ trigger.id == '${disarmId}' or (${_scopeClear(alarm, scope, a)}) }}` });
function buildAlarmCleanupAutomation(alarm, scope) { const candidates = (alarmResponseSet(alarm, scope).actions || []).filter(a => a.enabled && !a.set_step && !_lightHasOwnTurnOff(a) && a.clear_mode && a.clear_mode !== "none" && _cleanupSequenceForResponseAction(alarm, a).length); if (!candidates.length) return null; const alarmSwitch = S.alarmSwitchEntityIds(alarm)[0]; const triggers = [], choices = []; candidates.forEach((a, idx) => { const sources = _scopeSources(alarm, scope, a); const idBase = `cleanup_${a.id || idx}`; if (a.clear_mode === "when_alarm_clears" || a.clear_mode === "when_alarm_clears_or_disarmed") sources.forEach((src, entityIdx) => { if (entityIdx || !_repeats(scope, a)) triggers.push({ ..._sourceTrigger(src, false, a.clear_for), id: `${idBase}_clear_${entityIdx}` }); });   // a siren that sounds again until the alarm is disarmed does not end with the detection (D-128); the armed source comes first
    if ((a.clear_mode === "when_alarm_disarmed" || a.clear_mode === "when_alarm_clears_or_disarmed") && alarmSwitch && !a.zones) triggers.push({ ..._triggerWithFor(alarmSwitch, { to:"off" }, a.clear_for), id: `${idBase}_disarm` }); choices.push({ conditions: [{ condition:"trigger", id:[`${idBase}_clear_0`, `${idBase}_clear_1`, ...(sources.length > 2 ? [`${idBase}_clear_2`] : []), `${idBase}_disarm`] }, ...(sources.some(src => src.runs) ? [CLEARED_FROM_KNOWN] : []), ...(a.scopes && sources.length > 1 ? [_allClear(alarm, scope, a, `${idBase}_disarm`)] : [])], sequence:_cleanupSequenceForResponseAction(alarm, a) }); }); if (!triggers.length || !choices.length) return null; const autoId = alarmCleanupAutomationId(alarm, scope); const alarmName = alarm?.name || alarm?.id || "Alarm"; return { id:autoId, alias:`HA-Overwatch - Alarm - ${alarmName} - ${_scopeLabel(scope)} Response Cleanup`, description:"Managed by HA-Overwatch alarm response cleanup profile", variables:{ ow_id:autoId, ow_name:`Alarm ${alarmName} ${scope} response cleanup`, ow_managed:true, ow_type:"alarm_response", ow_alarm_id:alarm?.id || null, ow_alarm_name:alarmName, ow_trigger_scope:scope, ow_cleanup:true }, ...(candidates.some(a => a.zones) ? MANY : { mode:"restart" }), triggers, conditions:[], actions:[{ choose: choices }] }; }

// The add-on hears that the siren was started, and sounds it again (alarm-sirens.js): a loop in Home Assistant would end when that restarts.
const _repeats = (scope, a) => a.type === "siren" && a.repeat_s > 0 && !a.set_step && _situations(scope, a).includes("triggered_armed");
// Event data of an action that was started: tells the sirens of an alarm that they sound.
S.noteActionStarted = data => {
  const alarm = S.loadAlarms().find(a => ALARM_RESPONSE_SCOPES.some(scope => alarmResponseAutomationId(a, scope) === data.ow_id));
  if (!alarm) return;
  for (const scope of ALARM_RESPONSE_SCOPES) {
    if (alarmResponseAutomationId(alarm, scope) !== data.ow_id) continue;
    const action = alarmResponseSet(alarm, scope).actions.find(a => a.id === data.action_id);
    if (action && _repeats(scope, action)) S.alarmSirens.started(alarm.id, _responseActionTargets(alarm, action));
  }
};
function buildAlarmResponseActions(alarm, scope) { return (alarmResponseSet(alarm, scope).actions || []).filter(a => a.enabled).map(a => ({ action:a, sequence:_serviceSequenceForResponseAction(alarm, scope, a) })).filter(x => x.sequence.length).map(x => _lightHasOwnTurnOff(x.action) || _repeats(scope, x.action) ? { ...x, sequence:[...x.sequence.map(_withContinueOnError), _actionLifecycleEventAction({ id:alarmResponseAutomationId(alarm, scope) }, x.action)] } : x); }
function buildAlarmResponseAutomation(alarm, scope) { const autoId = alarmResponseAutomationId(alarm, scope); const alarmName = alarm?.name || alarm?.id || "Alarm"; const responseSteps = buildAlarmResponseActions(alarm, scope); if (!responseSteps.length) return null; const triggers = []; responseSteps.forEach((step, idx) => _scopeSources(alarm, scope, step.action).forEach((src, entityIdx) => triggers.push({ ..._sourceTrigger(src, true, step.action.trigger_for), id:`response_${step.action.id || idx}_${entityIdx}` }))); const choices = responseSteps.map((step, idx) => ({ conditions:[{ condition:"trigger", id:_scopeSources(alarm, scope, step.action).map((_, entityIdx) => `response_${step.action.id || idx}_${entityIdx}`) }, ..._responseActionConditions(step.action), ..._sirenStartConditions(alarm, scope, step.action, _scopeSources(alarm, scope, step.action).map((_, entityIdx) => `response_${step.action.id || idx}_${entityIdx}`))], sequence:step.sequence })); return { id:autoId, alias:`HA-Overwatch - Alarm - ${alarmName} - ${_scopeLabel(scope)} Response`, description:"Managed by HA-Overwatch alarm response profile", variables:{ ow_id:autoId, ow_name:`Alarm ${alarmName} ${scope} response`, ow_managed:true, ow_type:"alarm_response", ow_alarm_id:alarm?.id || null, ow_alarm_name:alarmName, ow_trigger_scope:scope }, ...(responseSteps.some(x => x.action.zones) ? MANY : { mode:"parallel" }), triggers, conditions:[], actions:[{ choose: choices }] }; }

function _getHARequestConfig() {
  const cfg = S.getHAConfig(S.loadConfig());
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
  return /^ow_alarm_.+_(?:shared|zone_off|triggered_(?:armed|disarmed))(?:_cleanup)?_response$/.test(String(id || ""));
}

function readAlarmResponseAutomationIdsFromDisk() {
  const ids = new Set();
  const candidates = [
    "/config/automations.yaml",
    path.join(S.DATA_DIR, "automations.yaml"),
    path.join(S.DATA_DIR, "config", "automations.yaml"),
  ];
  for (const file of candidates) {
    try {
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, "utf8");
      const re = /(?:^|\n)\s*(?:-\s*)?id:\s*["']?(ow_alarm_[A-Za-z0-9_]+_(?:shared|zone_off|triggered_(?:armed|disarmed))(?:_cleanup)?_response)["']?/g;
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

// The automations HA has now, by id, from its own file (cached, D-034). null when it cannot be read,
// such as outside add-on mode.
function haAutomationsById() {
  const dir = process.env.SUPERVISOR_TOKEN ? "/config" : (process.env.OW_HA_CONFIG_DIR || null);
  const found = dir ? S.automationsFileReader.read(dir) : null;
  return found ? new Map(found.automations.filter(a => a.id != null).map(a => [String(a.id), a])) : null;
}

// One sync at a time: two quick saves must not write over each other.
let _responseSync = Promise.resolve();
function syncAlarmResponseAutomations(alarms = S.loadAlarms(), options = {}) {
  const run = _responseSync.then(() => _syncAlarmResponseAutomations(alarms, options));
  _responseSync = run.catch(() => {});
  return run;
}

// Raise this when an update changes what is generated for alarms that exist already. It then updates them once, after
// starting, and only for alarms whose automation HA has: it adds or removes one only when its work moved to another (D-083).
const RESPONSE_VERSION = 3;
async function updateAlarmResponseAutomations() {
  const file = jsonFile("alarm_response_version.json");
  if (file.load()?.version === RESPONSE_VERSION || !S.haRegistry.entities?.length || !haAutomationsById()) return;
  const { pushed, errors } = await syncAlarmResponseAutomations(S.loadAlarms(), { existingOnly: true });
  if (errors.length) return;   // tried again after the next start
  file.save({ version: RESPONSE_VERSION });
  if (pushed.length) console.log(`[OW-AlarmResponse] Updated for this version: ${pushed.map(p => p.id).join(", ")}`);
}

// Every write makes HA re-read its whole automations file, so only differences are sent.
async function _syncAlarmResponseAutomations(alarms, { existingOnly = false } = {}) {
  const pushed = [];
  const deleted = [];
  const stale_deleted = [];
  const errors = [];
  const expectedIds = new Set();
  const current = haAutomationsById();

  async function apply(id, wanted, moved = false) {
    expectedIds.add(id);
    if (existingOnly && !(moved || (wanted && current?.has(id)))) return;
    try {
      if (wanted) {
        const same = current?.has(id) && isDeepStrictEqual(current.get(id), JSON.parse(JSON.stringify(wanted)));
        if (!same) pushed.push(await _pushManagedAlarmAutomation(wanted));
      } else if (!current || current.has(id)) {
        deleted.push(await _deleteManagedAlarmAutomation(id));
      }
    } catch (e) {
      console.warn(`[OW-AlarmResponse] ${id}: ${e.message}`);
      errors.push({ id, error: e.message });
    }
  }

  for (const alarm of (alarms || [])) {
    const before = errors.length;
    for (const scope of ALARM_RESPONSE_SCOPES) {
      const main = alarmResponseAutomationId(alarm, scope);
      // With a set missing from the file, what HA has stays as it is.
      if ((alarm.responses?.[scope]?.actions || []).some(a => sets.isLost(a, S.loadActionSets()))) {
        [...(current?.keys() || []), main, alarmCleanupAutomationId(alarm, scope)].filter(id => id === main || id.startsWith(`${main}_turn_off_`) || id === alarmCleanupAutomationId(alarm, scope)).forEach(id => expectedIds.add(id));
        continue;
      }
      await apply(main, buildAlarmResponseAutomation(alarm, scope));
      const lightOffs = buildAlarmLightTurnOffs(alarm, scope), moved = lightOffs.length > 0 && !!current?.has(main);
      for (const off of lightOffs) await apply(off.id, off, moved);
      await apply(alarmCleanupAutomationId(alarm, scope), buildAlarmCleanupAutomation(alarm, scope), moved && !!current.has(alarmCleanupAutomationId(alarm, scope)));
      for (const off of buildAlarmSetTurnOffs(alarm, scope)) await apply(off.id, off);
    }
    if (errors.length > before) S.noteProblem?.("actions", alarm.id, { name: alarm.name || alarm.id, error: errors.at(-1).error });
    else S.problemSolved?.("actions", alarm.id);
  }

  // Delete generated alarm response automations for alarms that no longer exist, or old IDs left behind after rename.
  if (!existingOnly) try {
    const existingGeneratedIds = current
      ? [...current].filter(([id, a]) => isManagedAlarmResponseAutomationId(id) || a.variables?.ow_type === "alarm_response").map(([id]) => id)
      : await listManagedAlarmResponseAutomationIds();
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

  if (pushed.length || deleted.length || stale_deleted.length) await _reloadHAAutomations();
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
  if (mode === 'entity' && a.condition_entity) return [{ condition:'state', entity_id:a.condition_entity, state:a.condition_state === 'off' ? 'off' : 'on' }];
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
    parts.push(scopes.isAway(entityId, activeState) ? scopes.hereExpr(entityId) : `not is_state('${_jinjaString(entityId)}', '${_jinjaString(activeState)}')`);
  });
  return parts.length ? parts.join(' and ') : "is_state(trigger.entity_id, 'off')";
}
function _sourceClearTemplate(sourceClearSources = []) {
  return `{{ ${_sourceClearExpr(sourceClearSources)} }}`;
}
function _clearExprForAction(a, sourceClearSources = []) {
  const conds = Array.isArray(a?.clear_conditions) && a.clear_conditions.length ? a.clear_conditions : ['source_clear'];
  const parts = [];
  if (conds.includes('source_clear')) parts.push(_sourceClearExpr(sourceClearSources));
  if (conds.includes('alarm_not_triggered')) parts.push("states.binary_sensor | selectattr('entity_id','match','binary_sensor\\.overwatch_alarm_.*triggered') | selectattr('state','eq','on') | list | count == 0");
  if (!parts.length) parts.push(_sourceClearExpr(sourceClearSources));
  const op = (a?.clear_match === 'any') ? ' or ' : ' and ';
  return parts.join(op);
}
function _withContinueOnError(actionObj) {
  if (actionObj && actionObj.action) actionObj.continue_on_error = true;
  return actionObj;
}
function _pushDynamicTurnOff(seq, a, actionObj, auto = null) {
  const clearMode = String(a?.clear_mode || 'none');
  const offAction = _turnOffActionFor(actionObj);
  if (!offAction || clearMode === 'none') return;
  const clearFor = _autoDuration(a?.clear_for) || '00:00:00';
  if (_actionNeedsLifecycleEvent(a, actionObj, auto)) return;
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
  if (a.set_step?.undo || _actionNeedsLifecycleEvent(a, actionObj, auto)) seq.push(_actionLifecycleEventAction(auto, a));
  _pushDynamicTurnOff(seq, a, actionObj, auto);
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
    groupFloors.zones({ zones: zoneList, groups: groupList, floors: floorList || [] }, gid).forEach(zid => addFromZone(zoneList.find(z => z.id === zid)));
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
  if (S.serverHaStates[id]) return true;
  try { return (S.haRegistry.entities || []).some(e => e?.entity_id === id || e?.id === id); } catch { return false; }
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
  const ids = [...new Set((entityIds || []).filter(Boolean).map(String))];
  if (!Object.keys(S.serverHaStates).length && !S.haRegistry.entities?.length) return ids;   // not read from Home Assistant yet
  return ids.filter(entityId => _serverEntityKnown(entityId) && !_serverEntityHidden(entityId));
}
function _sanitizeManagedAutomationDraft(auto, zoneList = [], groupList = []) {
  const clean = JSON.parse(JSON.stringify(auto || {}));
  if (!Object.keys(S.serverHaStates).length) return clean;   // Home Assistant's devices are not known yet: nothing can be called gone
  const floorList = S.loadFloors();
  (clean.triggers || []).forEach(t => {
    ['entity_ids','device_ids'].forEach(k => { if (Array.isArray(t[k])) t[k] = _pruneKnownVisibleEntityIds(t[k]); });
    if (t.entity_id && (!_serverEntityKnown(t.entity_id) || _serverEntityHidden(t.entity_id))) t.entity_id = '';
  });
  (clean.conditions || []).forEach(c => {
    if (Array.isArray(c.entity_ids)) c.entity_ids = _pruneKnownVisibleEntityIds(c.entity_ids);
    if (c.entity_id && (!_serverEntityKnown(c.entity_id) || _serverEntityHidden(c.entity_id))) c.entity_id = '';
  });
  (clean.actions || []).forEach(a => {
    ['entity_ids','entity_ids_other','entity_ids_extra','device_ids'].forEach(k => { if (Array.isArray(a[k])) a[k] = _pruneKnownVisibleEntityIds(a[k]); });
    if (Array.isArray(a.entity_ids_zone)) {
      const key = a.type === 'camera' || a.type === 'camera_view' ? 'cameras' : (a.type === 'siren' ? 'sirens' : 'lights');
      a.entity_ids_zone = _pruneZoneStoredEntityIds(a, key, zoneList, groupList, floorList);
    }
    if (a.entity_id && (!_serverEntityKnown(a.entity_id) || _serverEntityHidden(a.entity_id))) a.entity_id = '';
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
// A fixed time runs in its own automation too when a new detection restarts the main one: the restart would cancel it, and
// not start it again when "Only run" no longer holds.
function _delayNeedsOwnAutomation(a, auto) { return String(a?.clear_mode || 'none') === 'after_delay' && !!auto && (_automationRunMode(auto) === 'restart' || !!_limitEnd(a)); }
function _actionNeedsLifecycleEvent(a,actionObj,auto=null){const clearMode=String(a?.clear_mode||'none');return!!_turnOffActionFor(actionObj)&&(clearMode==='source_clears'||clearMode==='conditions'||_delayNeedsOwnAutomation(a,auto));}
function _actionTriggerFilters(a){return S.normaliseAlarmTriggerFilters(a?.trigger_filters||a?.filters||null);}
function _actionAllTriggerFiltersEnabled(a){const f=_actionTriggerFilters(a);return S.ALARM_TRIGGER_FILTER_KEYS.every(k=>f[k]===true);}
function _actionEnabledTriggerTypes(a){const f=_actionTriggerFilters(a);return new Set(S.ALARM_TRIGGER_FILTER_KEYS.filter(k=>f[k]));}
function _actionScopedSourceClearSources(a,sourceClearSources=[]){if(_actionAllTriggerFiltersEnabled(a))return sourceClearSources||[];const enabled=_actionEnabledTriggerTypes(a);if(!enabled.size)return[];return(sourceClearSources||[]).filter(src=>{const entityId=String(src?.entity_id||'');const type=S.classifyAlarmTriggerType(entityId,S.serverHaStates[entityId]);return type&&enabled.has(type);});}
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
    parts.push(scopes.isAway(entityId, activeState) ? scopes.awayExpr(entityId) : `is_state('${_jinjaString(entityId)}', '${_jinjaString(activeState)}')`);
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
function _sourceClearSourcesFromTriggers(triggers = []) { const out = [], seen = new Set(); (triggers || []).forEach(t => { const away = t && scopes.awayTriggerWho(t); if (away) t = { trigger:'state', entity_id:away, to:'not_home' }; const copies = t && scopes.copiesTriggerOf(t); if (copies) t = { trigger:'state', ...copies }; if (!t || (t.trigger || t.platform) !== 'state') return; const activeState = String(t.to || 'on'); _flattenEntityIds(t.entity_id).forEach(entityId => { const key = `${entityId}::${activeState}`; if (seen.has(key)) return; seen.add(key); out.push({ entity_id: entityId, active_state: activeState }); }); }); return out; }
function _canUseSimpleStateClearTrigger(sourceClearSources = []) { return sourceClearSources.length === 1 && String(sourceClearSources[0]?.active_state || 'on') === 'on'; }
function _clearTriggerIdForAction(a) { return `clear_${a?.id || 'action'}`; }
// Still triggered again after the source had cleared (D-081). A new detection normally starts the main automation, which
// starts this one over. It does not when "Only run" or a condition no longer holds, such as after sunset, so the wait goes on
// here until it has been clear for the whole time. Nothing is turned on again, and it stops once the devices are off, so one
// that something else turns on afterwards is left alone.
function _waitUntilStaysClear(clear, offAction, clearFor) {
  const ids = [].concat(offAction.target?.entity_id || []);
  const allOff = ids.map(id => `is_state('${_jinjaString(id)}', 'off')`).join(' and ') || 'false';
  return { repeat:{ while:[{ condition:'template', value_template:`{{ not (${clear}) }}` }], sequence:[
    { wait_template:`{{ (${clear}) or (${allOff}) }}` },
    { if:[{ condition:'template', value_template:`{{ ${allOff} }}` }], then:[{ stop:'Already off' }] },
    { wait_template:`{{ not (${clear}) }}`, timeout:clearFor, continue_on_timeout:true },
  ] } };
}
function _turnOffSequenceForAction(a, actionObj, sourceClearSources = []) {
  const offAction = _withContinueOnError(_turnOffActionFor(actionObj));
  const clearFor = _autoDuration(a?.clear_for);
  if (String(a?.clear_mode) === 'after_delay') return [...(clearFor ? [{ delay: clearFor }] : []), offAction];
  const clear = _clearExprForAction(a, sourceClearSources);
  const maintain = _maintainEnabledForAction(a) && _actionSupportsMaintain(actionObj);
  const sequence = [];
  if (maintain) { const activeMaintain = _activeMaintainRepeat(a, actionObj, sourceClearSources); if (activeMaintain) sequence.push(activeMaintain); }
  sequence.push({ wait_template: `{{ ${clear} }}`, continue_on_timeout: false });
  if (clearFor) {
    if (maintain) sequence.push(..._cooldownMaintainSequence(a, actionObj, sourceClearSources));
    else sequence.push({ wait_template: `{{ not (${clear}) }}`, timeout: clearFor, continue_on_timeout: true });
    sequence.push(_waitUntilStaysClear(clear, offAction, clearFor));
  }
  return [...sequence, offAction];
}
/* "Also turn off when Only run ends" (D-100). The end of the limit, as a trigger and as a condition, or null without the tick or
 * a limit. A sensor that is unavailable has not ended anything. */
function _limitEnd(a) {
  if (a?.off_when_limit_ends !== true || a.set_step) return null;
  const state = (entity_id, to) => ({ trigger:{ trigger:'state', entity_id, to }, condition:{ condition:'state', entity_id, state:to } });
  const mode = a.condition_mode;
  if (mode === 'night') return state('sun.sun', 'above_horizon');
  if (mode === 'entity' && a.condition_entity) return state(a.condition_entity, a.condition_state === 'off' ? 'on' : 'off');
  if (mode === 'time' && a.time_before) return { trigger:{ trigger:'time', at:a.time_before }, condition:{ condition:'not', conditions:_automationActionConditions(a) } };
  return null;
}
/* Adds that to the automation that turns an action off. It is running for as long as the action has the devices on, so the end
 * of the limit counts only then: a light the action never turned on is left alone. Its mode is "restart", so the end stops the
 * waiting and "Keep forcing ON" as well. The check comes first in every run, for a limit that ended during the start delay. */
function _offWhenLimitEnds(made, a, off) {
  const end = _limitEnd(a);
  if (!end) return made;
  return { ...made, triggers:[...made.triggers, { ...end.trigger, id:'limit_ended' }],
    conditions:[{ condition:'or', conditions:[{ condition:'not', conditions:[{ condition:'trigger', id:'limit_ended' }] },
      { condition:'and', conditions:[{ condition:'template', value_template:"{{ this.attributes.current | int(0) > 0 }}" }, end.condition] }] }],
    actions:[{ if:[end.condition], then:[...off.map(_withContinueOnError), { stop:'Only run ended' }] }, ...made.actions] };
}
// Made before D-081: it gave up when triggered at the moment the time was over, and the device stayed on.
function givesUpTurningOff(auto) {
  return auto?.variables?.ow_child_type === 'turn_off' && [].concat(auto.actions || []).at(-2)?.condition === 'template';
}
function _alarmByAutomationId(id) { const s = String(id || ''); return S.loadAlarms().find(a => String(a.id) === s || String(a.raw_id || '') === s || S.nameSlug(a.name) === s); }
function _alarmSwitchForAutomationId(id) { const a = _alarmByAutomationId(id); return a ? S.alarmSwitchEntityIds(a)[0] : `switch.overwatch_alarm_${S.nameSlug(id)}`; }
function _alarmTriggeredForAutomationId(id) { const a = _alarmByAutomationId(id); const slug = S.nameSlug(a?.name || id); return [`binary_sensor.overwatch_alarm_${slug}_triggered_armed`, `binary_sensor.overwatch_alarm_${slug}_triggered_disarmed`]; }
function _autoTriggerFilters(t) { return S.normaliseAlarmTriggerFilters(t?.trigger_filters || t?.filters || null); }
function _autoEnabledFilterTypes(t) { const f = _autoTriggerFilters(t); return S.ALARM_TRIGGER_FILTER_KEYS.filter(k => f[k]); }
function _autoAllFiltersEnabled(t) { return _autoEnabledFilterTypes(t).length === S.ALARM_TRIGGER_FILTER_KEYS.length; }
function _autoNoFiltersEnabled(t) { return _autoEnabledFilterTypes(t).length === 0; }
// With some types unticked, the sensors of the ticked zones that are of the other types: the zone's own, its doors' and any
// ticked one by one.
function _filteredZoneSensorEntityIdsForTrigger(t, zones, groups, floors) {
  const enabled = new Set(_autoEnabledFilterTypes(t));
  const wanted = (id, isDoor) => enabled.has(S.classifyAlarmTriggerType(id, S.serverHaStates[id]) || (isDoor ? "door" : ""));
  const ids = scopes.zonesOf(t, { zones, groups, floors }).flatMap(z => {
    const { trigger_ids, door_ids } = scopes.sourcesOf(z), own = new Set(z.sensors || []);
    return trigger_ids.filter(id => wanted(id, door_ids.includes(id) || !own.has(id)));
  });
  return [...new Set([...ids, ...(t.device_ids || []).filter(id => wanted(id))])].filter(id => !_serverEntityHidden(id));
}
function _alarmSlugForAutomationId(id) { return S.nameSlug(_alarmByAutomationId(id)?.name || id); }

/* ── Alarm states in the Automation Editor (D-051). "enabled", "disabled", "triggered" and "cleared" came first and still
 * generate exactly what they did; the ones below were added later. ── */
const NEW_ALARM_TRIGGERS = {
  partial:            { entity: s => `alarm_control_panel.overwatch_alarm_${s}`, to: "armed_custom_bypass", not_from: ["unavailable", "unknown", "pending", "triggered"] },
  arming:             { entity: s => `alarm_control_panel.overwatch_alarm_${s}`, to: "arming", not_from: ["unavailable", "unknown"] },
  pending:            { entity: s => `alarm_control_panel.overwatch_alarm_${s}`, to: "pending", not_from: ["unavailable", "unknown"] },
  triggered_armed:    { entity: s => `binary_sensor.overwatch_alarm_${s}_triggered_armed`, to: "on", from: "off" },
  triggered_disarmed: { entity: s => `binary_sensor.overwatch_alarm_${s}_triggered_disarmed`, to: "on", from: "off" },
};
function _alarmStateTrigger(alarmIds, event) {
  const def = NEW_ALARM_TRIGGERS[event];
  if (!def) return null;
  const { entity, ...states } = def;
  return { trigger: "state", entity_id: [...new Set((alarmIds || []).filter(Boolean).map(id => entity(_alarmSlugForAutomationId(id))))], ...states };
}
const _alarmIs = (slug, state) => `is_state('alarm_control_panel.overwatch_alarm_${slug}','${state}')`;
const _alarmPartial = (slug, value) => `is_state_attr('alarm_control_panel.overwatch_alarm_${slug}','partial',${value})`;
const NEW_ALARM_CONDITIONS = {
  armed_all:          s => `(is_state('switch.overwatch_alarm_${s}','on') and ${_alarmPartial(s, false)})`,
  partial:            s => `(is_state('switch.overwatch_alarm_${s}','on') and ${_alarmPartial(s, true)})`,
  arming:             s => _alarmIs(s, "arming"),
  pending:            s => _alarmIs(s, "pending"),
  triggered_armed:    s => `is_state('binary_sensor.overwatch_alarm_${s}_triggered_armed','on')`,
  triggered_disarmed: s => `is_state('binary_sensor.overwatch_alarm_${s}_triggered_disarmed','on')`,
};

const _targetFor = ids => ({ entity_id: ids.length === 1 ? ids[0] : ids });
// The one service call an action stands for, or null when it has nothing to work on. Notify is in automation-builder.js.
function _automationActionCall(a, home) {
  const { zones, groups, floors } = home;
  const scoped = key => [..._resolveAutomationScopedEntityIds(a, key, zones, groups, floors), ..._pruneZoneStoredEntityIds(a, key, zones, groups, floors), ...(a.device_ids || [])];
  const call = (action, list) => { const ids = [...new Set(list.filter(Boolean))]; return ids.length ? { action, target: _targetFor(ids) } : null; };
  if (a.type === 'siren') return call(`siren.${a.service || 'turn_on'}`, [...scoped('sirens'), ...(a.entity_ids || []), ...(a.entity_ids_extra || [])]);
  if (a.type === 'light') return call(`light.${a.service || 'turn_on'}`, [...scoped('lights'), ...(a.entity_ids_other || []), ...(a.entity_ids || [])]);
  if (a.type === 'camera') {
    const act = a.service ? call(`camera.${a.service}`, [...scoped('cameras'), ..._pruneKnownVisibleEntityIds(a.entity_ids)]) : null;
    if (act && a.service_data && Object.keys(a.service_data).length) act.data = a.service_data;
    return act;
  }
  // Camera views are switched with Overwatch's own switches, not the cameras themselves.
  if (a.type === 'camera_view') return call(`switch.${a.service || 'turn_on'}`, [...scoped('cameras'), ..._pruneKnownVisibleEntityIds(a.entity_ids)].map(_cameraToOverwatchSwitch));
  if (a.type === 'entity' && a.entity_id) return call(`${a.entity_id.split('.')[0]}.${a.service || 'turn_on'}`, [a.entity_id]);
  if (a.type === 'arm') {
    // The alarms chosen, then the floors, groups and zones.
    const alarms = (a.alarm_ids || []).filter(_alarmByAutomationId).map(_alarmSwitchForAutomationId);
    const service = ["turn_on", "turn_off", "toggle"].includes(a.service) ? a.service : a.service === "alarm_disarm" ? "turn_off" : "turn_on";
    return call(`switch.${service}`, [...alarms, ...(a.entity_ids || []), ...scopes.armSwitches(a, home)])
      || (a.entity_id ? call(`alarm_control_panel.${a.service || 'alarm_arm_away'}`, [a.entity_id]) : null);
  }
  return null;
}

// An alarm that was renamed has new entities in HA. Automations made in the Automation Editor that use it are generated
// again; the owner's own are not touched (only those with our draft stored under their own id are ours).
async function renameAlarmsInAutomations(before, after) {
  const slugs = new Map();
  for (const alarm of after) {
    const old = before.find(a => a.id === alarm.id);
    const from = S.nameSlug(old?.name), to = S.nameSlug(alarm.name);
    if (from && to && from !== to) slugs.set(from, { to, id: alarm.id });
  }
  if (!slugs.size) return [];
  const names = [...slugs.keys()].sort((a, b) => b.length - a.length).join("|");
  const entity = new RegExp(`\\b(switch|alarm_control_panel|binary_sensor)\\.overwatch_alarm_(${names})(?=_triggered_(?:armed|disarmed)\\b|\\b)`, "g");
  const ids = new Set([...slugs.values()].map(r => r.id));
  const usesAlarm = draft => ["triggers", "conditions", "actions"].some(k => (draft[k] || []).some(x => (x.alarm_ids || []).some(id => ids.has(id))));
  const updated = [], newNames = text => text.replace(entity, (_, domain, name) => `${domain}.overwatch_alarm_${slugs.get(name).to}`);
  require("./action-set-sync").rewriteSets(now => JSON.parse(newNames(JSON.stringify(now))));
  const known = S.loadActionSets(), changedSets = known.some(s => usesAlarm(s));
  if (changedSets) await syncAlarmResponseAutomations();
  for (const [id, auto] of haAutomationsById() || []) {
    const draft = auto.variables?.ow_draft;
    if (!draft || String(draft.id) !== id) continue;
    const text = JSON.stringify(draft);
    const renamed = JSON.parse(newNames(text));
    if (JSON.stringify(renamed) === text && !usesAlarm({ ...draft, actions: sets.expand(draft.actions, known) })) continue;
    try {
      // Not buildHAAutomationSet: it drops entities HA does not have, and HA adds the renamed ones only a little later.
      const { zones, groups, floors } = scopes.homeForAutomations(), main = S.buildHAAutomation(renamed, zones, groups, floors);
      for (const made of [main, ...buildHAAutomationTurnOffSet(renamed, zones, groups, main, floors)]) await _pushManagedAlarmAutomation(made);
      updated.push(id);
    } catch (e) { console.warn(`[OW-Auto] ${id} could not be updated for a renamed alarm: ${e.message}`); }
  }
  if (updated.length) {
    await _reloadHAAutomations();
    console.log(`[OW-Auto] Updated for a renamed alarm: ${updated.join(", ")}`);
  }
  return updated;
}

function _alarmConditionTemplate(alarmIds, state) { const ids = [...new Set((alarmIds || []).filter(Boolean))]; const trigIds = ids.flatMap(_alarmTriggeredForAutomationId); const switchIds = ids.map(_alarmSwitchForAutomationId); const j = v => String(v || '').replace(/'/g,"\\'"); if (state === 'enabled') return `{{ ${switchIds.map(e => `is_state('${j(e)}','on')`).join(' and ') || 'false'} }}`; if (state === 'disabled') return `{{ ${switchIds.map(e => `is_state('${j(e)}','off')`).join(' and ') || 'false'} }}`; if (NEW_ALARM_CONDITIONS[state]) return `{{ ${ids.map(id => NEW_ALARM_CONDITIONS[state](_alarmSlugForAutomationId(id))).join(state === 'triggered_disarmed' || state === 'triggered_armed' ? ' or ' : ' and ') || 'false'} }}`; if (state === 'triggered') return `{{ ${trigIds.map(e => `is_state('${j(e)}','on')`).join(' or ') || 'false'} }}`; return `{{ ${trigIds.map(e => `not is_state('${j(e)}','on')`).join(' and ') || 'false'} }}`; }
function _turnOffAutomationForAction(auto, action, actionObj, sourceClearSources, heldBy) {
  if (action.set_step) {
    const sources = _actionScopedSourceClearSources(action, sourceClearSources), entities = sets.entitiesOf(actionObj);
    const waits = action.set_step.over === 'source_clears';
    if (!action.set_step.undo || !entities.length || (waits && !sources.length)) return null;
    const id = _automationActionTurnOffId(auto, action), name = `${auto.name} - Turn OFF - ${action.id}`;
    return scopes.stamp(sets.turnOffAutomation({
      id, alias:`HA-Overwatch — ${name}`, variables:{ ow_id:id, ow_name:name, ow_draft:auto, ow_cleanup:true, ow_child_type:'turn_off', ow_parent_automation_id:auto.id, ow_action_id:action.id },
      started:_actionLifecycleEventData(auto, action), over:waits ? _sourceClearExpr(sources) : null, step:action.set_step, entities, heldBy, staysOver:_waitUntilStaysClear, turnOff:ids => _setTurnOffCalls(action.type, ids),
    }));
  }
  const scopedSources = _actionScopedSourceClearSources(action, sourceClearSources);
  if (!_actionNeedsLifecycleEvent(action, actionObj, auto)) return null;
  if (!scopedSources.length && action.clear_mode !== 'after_delay') return null;
  const id = _automationActionTurnOffId(auto, action);
  return scopes.stamp(_offWhenLimitEnds({ id, alias:`HA-Overwatch — ${auto.name} - Turn OFF - ${action.id}`, description:'Created by HA-Overwatch', variables:{ ow_id:id, ow_name:`${auto.name} - Turn OFF - ${action.id}`, ow_draft:auto, ow_cleanup:true, ow_child_type:'turn_off', ow_parent_automation_id:auto.id, ow_action_id:action.id }, mode:'restart', triggers:[_actionLifecycleEventTrigger(auto, action)], conditions:[], actions:_turnOffSequenceForAction(action, actionObj, scopedSources) }, action, [_turnOffActionFor(actionObj)]));
}
function buildHAAutomationTurnOffSet(auto, allZones, allGroups, main, allFloors = S.loadFloors()) {
  const sourceClearSources = _sourceClearSourcesFromTriggers(main.triggers || []);
  const home = { zones: allZones || [], groups: allGroups || [], floors: allFloors || [] };
  const heldBy = (auto.actions || []).some(sets.isUse) ? sets.holders(S.loadActionSets(), home) : null;
  return sets.expand(auto.actions, S.loadActionSets()).map(a => {
    const call = a.type === 'camera' || a.type === 'notify' ? null : _automationActionCall(a, home);
    return call && _turnOffAutomationForAction(auto, a, call, sourceClearSources, heldBy);
  }).filter(Boolean);
}

function buildHAAutomationSet(auto) {
  const { zones, groups, floors } = scopes.homeForAutomations();
  const cleanAuto = _sanitizeManagedAutomationDraft(auto, zones, groups);
  const main = S.buildHAAutomation(cleanAuto, zones, groups, floors);
  return [main, ...buildHAAutomationTurnOffSet(cleanAuto, zones, groups, main, floors)];
}
