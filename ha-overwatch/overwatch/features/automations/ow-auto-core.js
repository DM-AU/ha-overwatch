/* HA Overwatch: Automation Editor, part 1 of 6. State, helpers, HA discovery, storage and HA sync, drafts, panel open and close.
 * Parts share state through window.OW_AutoInternal (AU). See README.md in this folder. */
(function () {
'use strict';
const AU = window.OW_AutoInternal || (window.OW_AutoInternal = {});

AU.ow = ow;
AU.zones = zones;
AU.groups = groups;
AU.haStates = haStates;
AU.escH = escH;
AU.nameSlug = nameSlug;
AU.ensureZoneTriggerFilters = ensureZoneTriggerFilters;
AU.triggerFiltersChangedFromDefault = triggerFiltersChangedFromDefault;
AU.triggerFiltersSummary = triggerFiltersSummary;
AU.triggerFiltersHtml = triggerFiltersHtml;
AU.ensureActionTriggerFilters = ensureActionTriggerFilters;
AU.alarmOptions = alarmOptions;
AU.alarmStateSelect = alarmStateSelect;
AU.automationErrorsFor = automationErrorsFor;
AU.formatErrorTime = formatErrorTime;
AU.problemHtml = problemHtml;
AU.otherProblems = otherProblems;
AU.acknowledgeAutomationErrors = acknowledgeAutomationErrors;
AU.setAutomationEnabled = setAutomationEnabled;
AU.zoneTriggered = zoneTriggered;
AU.zoneArmed = zoneArmed;
AU.loadAutomationErrors = loadAutomationErrors;
AU.scanAutomationErrors = scanAutomationErrors;
AU.doorSensorsForZone = doorSensorsForZone;
AU.loadHAEntities = loadHAEntities;
AU.entitiesByDomain = entitiesByDomain;
AU.allEntities = allEntities;
AU.zoneTriggerSensorIds = zoneTriggerSensorIds;
AU.isEntityGhostedInZone = isEntityGhostedInZone;
AU.isEntityGhostedAnywhere = isEntityGhostedAnywhere;
AU.lightsByGroupZone = lightsByGroupZone;
AU.camerasByGroupZone = camerasByGroupZone;
AU.sirensByGroupZone = sirensByGroupZone;
AU.sirenEntities = sirenEntities;
AU.zoneGroupTree = zoneGroupTree;
AU.home = home;
AU.loadFromHA = loadFromHA;
AU.saveLocalIndex = saveLocalIndex;
AU.pushToHA = pushToHA;
AU.deleteFromHA = deleteFromHA;
AU.newDraft = newDraft;
AU.addTrigger = addTrigger;
AU.addCondition = addCondition;
AU.normaliseActionControls = normaliseActionControls;
AU.actionSummary = actionSummary;
AU.armSummary = armSummary;
AU.conditionCanTurnOffAction = conditionCanTurnOffAction;
AU.canEndWithLimit = a => canEndWithLimit(a);
AU.actionCommonControlsHtml = actionCommonControlsHtml;
AU.loadDoorPins = loadDoorPins;
AU.loadAutomationAlarms = loadAutomationAlarms;
AU.loadHAServices = loadHAServices;
AU.notifyOptions = notifyOptions;
AU.actionLayoutHtml = actionLayoutHtml;
AU.addAction = addAction;
AU.renderEditorKeepScroll = renderEditorKeepScroll;
AU.toggle = toggle;
AU.open = open;
AU.close = close;


/* ── State ─────────────────────────────────────────────────── */
AU._panelEl        = null;
AU._open           = false;
AU._automations    = [];        // [{draft, warnings, ha_id}]
AU._doorPins       = [];        // [{id, zone_id, sensor_entity, name, ...}]
AU._alarms         = [];        // HA-O alarm profiles for alarm triggers/conditions
AU._automationErrors = [];      // what went wrong, from /ow/automation-errors (D-077)
AU._lastRuns = {};              // automation id -> { at, outcome, text } of its last run
AU._editing        = null;      // automation id or 'new'
AU._draft          = null;
AU._haEntities     = [];
AU._haServices     = {};        // domain -> [{name, description}]
AU._listSearch     = '';
AU._collapsed      = { diagnostics:true, triggers:false, conditions:false, actions:false };
AU._collapsedSteps = {};
AU._parseErrors    = [];        // list of {id, name, warnings} for sidebar badge
AU._loadedOnce     = false;     // the list has loaded from HA at least once this page load
AU._refreshing     = false;     // a refresh from HA is running behind the open panel
AU._loadFailed     = false;     // the last refresh could not reach HA (old list kept)

/* ── Admin guard ───────────────────────────────────────────── */
function isAdmin() { return !document.querySelector('meta[name="ow-direct"]'); }

/* ── Helpers ───────────────────────────────────────────────── */
function ow()        { return window.OW || {}; }
function zones()     { return ow().zones   || []; }
function groups()    { return ow().groups  || []; }
function haStates()  { return ow().haStates || {}; }
function apiPath(p)  { return ow().apiPath ? ow().apiPath(p) : p; }
function escH(s)     { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function uid()       { return 'auto_' + Math.random().toString(36).slice(2,9); }
function nameSlug(s) { return (s||'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,''); }

AU.TRIGGER_FILTER_KEYS = ['person','animal','motion','door','window','vehicle','smoke','gas'];
AU.TRIGGER_FILTER_LABELS = { person:'Person', animal:'Animal', motion:'Motion', door:'Door', window:'Window', vehicle:'Vehicle', smoke:'Smoke', gas:'Gas / CO' };
function defaultTriggerFilters() { const out = {}; AU.TRIGGER_FILTER_KEYS.forEach(k => out[k] = true); return out; }
function normaliseTriggerFilters(filters) { const f = (filters && typeof filters === 'object') ? filters : {}; const out = {}; AU.TRIGGER_FILTER_KEYS.forEach(k => { if (typeof f[k] === 'boolean') out[k] = f[k]; else if (typeof f[k] === 'string') out[k] = ['true','1','on','yes'].includes(String(f[k]).toLowerCase()); else out[k] = true; }); return out; }
function ensureZoneTriggerFilters(t) { if (!t || t.type !== 'zone') return null; t.trigger_filters = normaliseTriggerFilters(t.trigger_filters || t.filters || null); return t.trigger_filters; }
function triggerFiltersChangedFromDefault(t) { const f = ensureZoneTriggerFilters(t); return !!f && AU.TRIGGER_FILTER_KEYS.some(k => f[k] !== true); }
function triggerFiltersSummary(t) { const f = ensureZoneTriggerFilters(t); if (!f) return ''; const enabled = AU.TRIGGER_FILTER_KEYS.filter(k => f[k]); if (!enabled.length) return 'No kinds of detection ticked, so this never starts.'; if (enabled.length === AU.TRIGGER_FILTER_KEYS.length) return 'Any kind of detection'; return enabled.map(k => AU.TRIGGER_FILTER_LABELS[k] || k).join(', '); }
function triggerFiltersHtml(t) { const f = ensureZoneTriggerFilters(t); const any = AU.TRIGGER_FILTER_KEYS.some(k => f[k]); return `<div style="margin-bottom:10px;"><label style="${AU.labelStyle}">Kinds of detection</label><div style="font-size:var(--text-note);color:#a9adb2;margin-bottom:6px;">Starts only for the kinds ticked here.</div><div id="trig-filters-${escH(t.id)}" style="display:flex;flex-wrap:wrap;gap:10px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.07);border-radius:8px;padding:8px 10px;">${AU.TRIGGER_FILTER_KEYS.map(k => `<label style="display:flex;align-items:center;gap:6px;font-size:var(--text-small);color:#ddd;"><input type="checkbox" data-trigger-filter="${escH(k)}" ${f[k] ? 'checked' : ''} style="accent-color:#0a84ff;">${escH(AU.TRIGGER_FILTER_LABELS[k] || k)}</label>`).join('')}</div><div data-trigger-filter-warning="${escH(t.id)}" style="display:${any ? 'none' : ''};margin-top:7px;padding:7px 9px;border-radius:7px;background:rgba(255,59,48,0.10);border:1px solid rgba(255,59,48,0.22);color:#ff9d9a;font-size:var(--text-note);">⚠ None is ticked, so this never starts. Tick at least one.</div></div>`; }

function ensureActionTriggerFilters(a) { if (!a || typeof a !== 'object') return null; a.trigger_filters = normaliseTriggerFilters(a.trigger_filters || a.filters || null); return a.trigger_filters; }
function actionTriggerFiltersHtml(a) { const f = ensureActionTriggerFilters(a); const any = AU.TRIGGER_FILTER_KEYS.some(k => f[k]); return `<div style="margin-top:8px;margin-bottom:8px;border-top:1px solid rgba(255,255,255,0.06);padding-top:8px;"><label style="${AU.labelStyle}">Only for these kinds of detection</label><div style="font-size:var(--text-note);color:#a9adb2;margin-bottom:6px;">This action only runs when what started the automation is one of the kinds ticked here.</div><div id="act-trig-filters-${escH(a.id)}" style="display:flex;flex-wrap:wrap;gap:10px;background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.07);border-radius:8px;padding:8px 10px;">${AU.TRIGGER_FILTER_KEYS.map(k => `<label style="display:flex;align-items:center;gap:6px;font-size:var(--text-small);color:#ddd;"><input type="checkbox" data-action-trigger-filter="${escH(k)}" ${f[k] ? 'checked' : ''} style="accent-color:#0a84ff;">${escH(AU.TRIGGER_FILTER_LABELS[k] || k)}</label>`).join('')}</div><div data-action-trigger-filter-warning="${escH(a.id)}" style="display:${any ? 'none' : ''};margin-top:7px;padding:7px 9px;border-radius:7px;background:rgba(255,59,48,0.10);border:1px solid rgba(255,59,48,0.22);color:#ff9d9a;font-size:var(--text-note);">⚠ None is ticked, so this action never runs.</div></div>`; }
function alarmSlug(a) { return nameSlug(a?.name || a?.id || 'alarm'); }
function alarmOptions() { return (AU._alarms || []).map(a => ({ entity_id:a.id, name:a.name || a.id })).sort((a,b)=>(a.name||a.entity_id).localeCompare(b.name||b.entity_id,undefined,{sensitivity:'base',numeric:true})); }
function conditionCanTurnOffAction(a) { if (!a) return false; if (['light','siren','camera_view'].includes(a.type)) return true; if (a.type === 'entity') { const domain = String(a.entity_id || '').split('.')[0]; return ['light','siren','switch'].includes(domain); } return false; }
function automationErrorsFor(auto) { const id = String(auto?.id || ''); return AU._automationErrors.filter(e => e.ow_id === id); }
// Problems of alarm responses, which this editor does not list.
function otherProblems() { const ids = new Set(AU._automations.map(a => String(a.draft.id))); return AU._automationErrors.filter(e => !ids.has(e.ow_id)); }
// "today 1:18 am", "yesterday 11:02 pm", "12 Dec 6:30 am"
function formatErrorTime(value) {
  const d = new Date(value);
  if (!value || Number.isNaN(d.getTime())) return 'at an unknown time';
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(new Date()) - day(d)) / 86400000);
  const date = ago === 0 ? 'today' : ago === 1 ? 'yesterday' : d.toLocaleDateString(undefined, { day:'numeric', month:'short' });
  return `${date} ${d.toLocaleTimeString(undefined, { hour:'numeric', minute:'2-digit' })}`;
}
// One problem in plain English: what failed, why, what to do, how often.
function problemHtml(e, withName) {
  const line = (label, text) => `<div style="margin-top:4px;"><b>${label}</b> ${escH(text)}</div>`;
  const times = e.count > 1 ? `Happened ${e.count} times since ${formatErrorTime(e.first_at)}. Last: ${formatErrorTime(e.last_at)}.` : `Happened once, ${formatErrorTime(e.last_at)}.`;
  return `<div data-problem style="border:1px solid rgba(255,149,0,0.25);background:rgba(255,149,0,0.08);border-radius:8px;padding:9px 11px;margin-top:8px;color:#ffd49a;font-size:var(--text-note);line-height:1.45;overflow-wrap:anywhere;">
    ${withName ? `<div style="color:#cc9b5c;">${escH(e.name)}</div>` : ''}
    <div style="font-size:var(--text-small);font-weight:700;color:#ffcc66;">${escH(e.title)}</div>
    ${line('Why:', e.why)}${line('What to do:', e.fix)}
    ${e.note ? `<div style="margin-top:4px;">${escH(e.note)}</div>` : ''}
    <div style="margin-top:4px;color:#cc9b5c;">${escH(times)}${e.worked_since ? ' It has worked since.' : ''}${e.carried_on ? ' The other steps still ran.' : ''}</div>
    ${e.often ? `<div style="margin-top:4px;color:#cc9b5c;">Times each one failed: ${escH(e.often)}</div>` : ''}
    <details style="margin-top:6px;color:#a9adb2;"><summary style="cursor:pointer;">Technical details</summary><div style="white-space:pre-wrap;margin-top:4px;">${escH(e.detail)}</div></details>
  </div>`;
}
async function acknowledgeAutomationErrors(payload) { try { await fetch(apiPath('ow/automation-errors/ack'), { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload || {}) }); } catch(e) { console.warn('[OW-Auto] clear automation problems:', e); } await loadAutomationErrors(); }
async function setAutomationEnabled(auto, enabled) { const r = await fetch(apiPath('ow/set-automation-enabled'), { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ ow_id:auto.id, ow_name:auto.name, enabled }) }); const data = await r.json().catch(()=>({ok:false, detail:'Invalid response'})); if (!r.ok || data.ok === false) throw new Error(data.detail || data.reason || 'Failed to update HA automation state'); auto.enabled = enabled; return data; }

/* ── Zone / Group status from haStates ─────────────────────── */
function zoneTriggered(zone) {
  const slug = nameSlug(zone.name) || zone.id;
  const st = haStates()[`binary_sensor.overwatch_zone_${slug}_triggered`];
  if (st) return st.state === 'on';
  // Fallback: check sensors directly
  return (zone.sensors||[]).some(id => haStates()[id]?.state === 'on' && !owStatusWords(haStates()[id]));
}
function zoneArmed(zone) {
  const slug = nameSlug(zone.name) || zone.id;
  const st = haStates()[`switch.overwatch_zone_${slug}`];
  return st ? st.state === 'on' : true; // default armed if unknown
}
function groupTriggered(group) {
  return (group.zone_ids||[]).some(id => {
    const z = zones().find(z=>z.id===id);
    return z && zoneTriggered(z);
  });
}
function groupArmed(group) {
  return (group.zone_ids||[]).some(id => {
    const z = zones().find(z=>z.id===id);
    return z && zoneArmed(z);
  });
}

/* ── HA Entity / Service Discovery ─────────────────────────── */

async function loadAutomationErrors() {
  try {
    const r = await fetch(apiPath('ow/automation-errors') + '?v=' + Date.now(), { cache:'no-store' });
    const data = r.ok ? await r.json() : {};
    AU._automationErrors = Array.isArray(data.entries) ? data.entries : [];
    AU._lastRuns = data.last_runs || {};
  } catch { AU._automationErrors = []; AU._lastRuns = {}; }
  updateSidebarBadge();
}
async function scanAutomationErrors() {
  try {
    const r = await fetch(apiPath('ow/automation-errors/scan'), { method:'POST' });
    if (!r.ok) throw new Error((await r.json().catch(()=>({}))).error || `HTTP ${r.status}`);
  } catch(e) { alert(`Could not check with Home Assistant just now:\n${e.message}`); }
  await loadAutomationErrors();
}
// Alarm states for a trigger and for a condition (alarm-responses.js on the server turns them into HA entities).
const ALARM_STATES = [
  ['enabled',            'Armed or Partial'],
  ['armed_all',          'Armed, every zone', 'condition'],
  ['partial',            'Partial, some zones off'],
  ['disabled',           'Disarmed'],
  ['arming',             'Arming (leaving delay)'],
  ['pending',            'Pending (entry delay)'],
  ['triggered_armed',    'Triggered'],
  ['triggered_disarmed', 'Detection while Disarmed, or in a zone that is off'],
  ['triggered',          'Any detection, whether triggered or not'],
  ['cleared',            'Clear (nothing detected)'],
];
function alarmStateSelect(id, value, kind) {
  return `<select id="${id}" style="${AU.selectStyle}">${ALARM_STATES.filter(s => !s[2] || s[2] === kind).map(([v, label]) => `<option value="${v}" ${v === value ? 'selected' : ''}>${label}</option>`).join('')}</select>`;
}
async function loadAutomationAlarms() {
  try {
    const r = await fetch(apiPath('ow/alarms') + '?v=' + Date.now(), { cache:'no-store' });
    const data = r.ok ? await r.json() : [];
    AU._alarms = Array.isArray(data) ? data : (data.alarms || []);
  } catch { AU._alarms = []; }
}
async function loadDoorPins() {
  try {
    const r = await fetch(apiPath('ow/door-pins') + '?v=' + Date.now());
    if (r.ok) AU._doorPins = await r.json();
  } catch { AU._doorPins = []; }
}

// Get door sensor entity IDs for a zone (from doorPins)
function doorSensorsForZone(zoneId) {
  const ids = AU._doorPins
    .filter(p => (p.zone_id === zoneId || (Array.isArray(p.zone_ids) && p.zone_ids.includes(zoneId)) || (typeof window.doorPinZoneIds === 'function' && window.doorPinZoneIds(p).includes(zoneId))) && p.sensor_entity)
    .map(p => p.sensor_entity)
    .filter(eid => eid && !isEntityGhostedAnywhere(eid));
  return [...new Set(ids)];
}

async function loadHAEntities(force = false) {
  try {
    const states = haStates();
    if (!force && Object.keys(states).length > 0) {
      AU._haEntities = Object.entries(states).map(([id,s])=>({
        entity_id:id, domain:id.split('.')[0], state:s.state,
        name: s.attributes?.friendly_name || id.split('.').pop().replace(/_/g,' '),
      })).sort((a,b)=>a.entity_id.localeCompare(b.entity_id));
      return;
    }
    const r = await fetch(apiPath('ow/states')+'?v='+Date.now(), { cache:'no-store' });
    if (r.ok) {
      const data = await r.json();
      if (window.OW && window.OW.haStates && data && typeof data === 'object') {
        Object.values(data).forEach(st => { if (st?.entity_id) window.OW.haStates[st.entity_id] = st; });
      }
      AU._haEntities = Object.entries(data || {}).map(([id,s])=>({
        entity_id:id, domain:id.split('.')[0], state:s.state,
        name: s.attributes?.friendly_name||id.split('.').pop().replace(/_/g,' '),
      })).sort((a,b)=>a.entity_id.localeCompare(b.entity_id));
    }
  } catch(e) { console.warn('[OW-Auto] loadHAEntities:',e); }
}

async function loadHAServices(domain) {
  if (AU._haServices[domain]) return AU._haServices[domain];
  try {
    const r = await fetch(apiPath(`ow/ha-services?domain=${domain}`)+'&v='+Date.now());
    if (r.ok) {
      const data = await r.json();
      const domainData = Array.isArray(data) ? data.find(d=>d.domain===domain) : null;
      AU._haServices[domain] = domainData ? Object.entries(domainData.services||{}).map(([name,def])=>({
        name, description: def.description||name,
      })) : [];
    }
  } catch { AU._haServices[domain] = []; }
  return AU._haServices[domain]||[];
}

function rawEntities() {
  return AU._haEntities.length ? AU._haEntities
    : Object.entries(haStates()).map(([id,s])=>({entity_id:id,domain:id.split('.')[0],state:s.state,name:s.attributes?.friendly_name||id.split('.').pop().replace(/_/g,' ')}));
}
function isAutomationEntityVisible(entityId) {
  if (!entityId || entityId.startsWith('camera.overwatch_alert_')) return false;   // only for phone alerts (D-064)
  if (isEntityGhostedAnywhere(entityId)) return false;
  const st = haStates()[entityId];
  if (st?.attributes?.hidden_by || st?.attributes?.disabled_by) return false;
  return true;
}
function entitiesByDomain(...domains) {
  return rawEntities().filter(e=>domains.includes(e.domain)).filter(e=>isAutomationEntityVisible(e.entity_id));
}
function allEntities() {
  return rawEntities().filter(e=>isAutomationEntityVisible(e.entity_id));
}

/* ── Zone/Group device helpers ─────────────────────────────── */
function zoneTriggerSensorIds(zone, includeDoors = true) {
  const ids = [...(zone?.sensors || [])];
  if (includeDoors && zone?.id) ids.push(...doorSensorsForZone(zone.id));
  return [...new Set(ids)].filter(eid => eid && !isEntityGhostedInZone(zone, eid) && !isEntityGhostedAnywhere(eid));
}
function sensorsByType(type) {
  // type: null=all, 'motion', 'door', 'window', 'smoke', 'co', etc.
  const result = [];
  groups().forEach(g => {
    const gZones = (g.zone_ids||[]).map(id=>zones().find(z=>z.id===id)).filter(Boolean);
    gZones.forEach(z => {
      (z.sensors||[]).forEach(eid => {
        if (!type || eid.toLowerCase().includes(type) || (haStates()[eid]?.attributes?.friendly_name||'').toLowerCase().includes(type)) {
          result.push({ entity_id:eid, name:haStates()[eid]?.attributes?.friendly_name||eid.split('.').pop().replace(/_/g,' '), state:haStates()[eid]?.state, zone:z, group:g });
        }
      });
    });
  });
  // Also ungrouped zones
  const groupedZoneIds = new Set(groups().flatMap(g=>g.zone_ids||[]));
  zones().filter(z=>!groupedZoneIds.has(z.id)).forEach(z => {
    (z.sensors||[]).forEach(eid => {
      if (!type || eid.toLowerCase().includes(type) || (haStates()[eid]?.attributes?.friendly_name||'').toLowerCase().includes(type)) {
        result.push({ entity_id:eid, name:haStates()[eid]?.attributes?.friendly_name||eid.split('.').pop().replace(/_/g,' '), state:haStates()[eid]?.state, zone:z, group:null });
      }
    });
  });
  return result;
}

// Build a device tree (lights/cameras) from zoneGroupTree, filtering to zones that have the device type
function isEntityGhostedInZone(zone, entityId) {
  return !!(zone && entityId && (zone.ha_excluded_entities || []).includes(entityId));
}
function isEntityGhostedAnywhere(entityId) {
  return zones().some(z => isEntityGhostedInZone(z, entityId));
}
function zoneDeviceIds(zone, deviceKey) {
  return (zone?.[deviceKey] || []).filter(eid => !isEntityGhostedInZone(zone, eid));
}
function deviceEntry(entityId) {
  return {
    entity_id: entityId,
    name: haStates()[entityId]?.attributes?.friendly_name || entityId.split('.').pop().replace(/_/g, ' '),
    state: haStates()[entityId]?.state,
  };
}
function deviceTreeFromZones(deviceKey) {
  const tree = zoneGroupTree();
  const result = [];
  tree.forEach(node => {
    if (node.type === 'floor') {
      const floorGroups = (node.groups || []).map(g => {
        const gZones = g.zones.filter(z => zoneDeviceIds(z, deviceKey).length > 0).map(z => ({ ...z, devices: zoneDeviceIds(z, deviceKey).map(deviceEntry) }));
        return gZones.length ? { ...g, zones:gZones } : null;
      }).filter(Boolean);
      const floorUngrouped = (node.ungrouped || []).filter(z => zoneDeviceIds(z, deviceKey).length > 0).map(z => ({ ...z, devices: zoneDeviceIds(z, deviceKey).map(deviceEntry) }));
      if (floorGroups.length || floorUngrouped.length) result.push({ type:'floor', id:node.id, name:node.name, groups:floorGroups, ungrouped:floorUngrouped, triggered:node.triggered, armed:node.armed });
    } else if (node.type === 'group') {
      const gZones = node.zones.filter(z => zoneDeviceIds(z, deviceKey).length > 0).map(z => ({ ...z, devices: zoneDeviceIds(z, deviceKey).map(deviceEntry) }));
      if (gZones.length) result.push({ type:'group', ...node, zones:gZones });
    } else if (node.type === 'ungrouped') {
      (node.zones || []).filter(z => zoneDeviceIds(z, deviceKey).length > 0).forEach(z => result.push({ type:'zone', ...z, devices: zoneDeviceIds(z, deviceKey).map(deviceEntry) }));
    }
  });
  return result;
}

function lightsByGroupZone()   { return deviceTreeFromZones('lights'); }
function camerasByGroupZone()  { return deviceTreeFromZones('cameras'); }
function sirensByGroupZone()   { return deviceTreeFromZones('sirens'); }



function sirenEntities() {
  const s = new Set();
  zones().forEach(z=>zoneDeviceIds(z, 'sirens').forEach(e=>s.add(e)));
  (ow().sirens||[]).forEach(p=>{if(p.entity_id)s.add(p.entity_id);});
  entitiesByDomain('siren').filter(e=>!isEntityGhostedAnywhere(e.entity_id)).forEach(e=>s.add(e.entity_id));
  // Filter: only entities with 'siren' in entity_id or friendly_name
  return [...s].filter(id=>{
    const fn=(haStates()[id]?.attributes?.friendly_name||'').toLowerCase();
    return id.toLowerCase().includes('siren')||fn.includes('siren');
  }).map(id=>({ entity_id:id, name:haStates()[id]?.attributes?.friendly_name||id.split('.').pop().replace(/_/g,' '), state:haStates()[id]?.state }));
}

/* ── Zone/Group hierarchical selector for triggers ─────────── */
// Returns zone/group tree for zone event / zone arm triggers
// A group on several floors is under each of them, as a row of its own (OW_GroupFloors).
function home() { return { zones: zones(), groups: groups(), floors: ow().floors || [] }; }
function zoneGroupTree() {
  const floorList = ow().floors || [];
  const result = [];
  const gpzids = new Set(groups().flatMap(g=>g.zone_ids||[]));

  if (floorList.length > 0) {
    const firstFloorId = floorList[0].id;

    floorList.forEach(floor => {
      const isFirst = floor.id === firstFloorId;
      // A zone belongs to this floor if: floor_id matches, OR (zone has no floor_id AND this is the first floor)
      const belongsToFloor = z => z.floor_id === floor.id || (!z.floor_id && isFirst);

      // Groups with at least one zone on this floor
      const floorGroups = groups().map(g => {
        const gZones = (g.zone_ids||[]).map(id=>zones().find(z=>z.id===id)).filter(z=>z && belongsToFloor(z));
        if (!gZones.length) return null;
        const part = {...g, zone_ids:gZones.map(z=>z.id)};
        return {type:'group',id:OW_GroupFloors.ref(home(), g.id, floor.id),name:g.name||g.id,armed:groupArmed(part),triggered:groupTriggered(part),zones:gZones};
      }).filter(Boolean);

      // Ungrouped zones on this floor
      const floorUngrouped = zones().filter(z=>!gpzids.has(z.id) && belongsToFloor(z));

      if (floorGroups.length || floorUngrouped.length) {
        result.push({type:'floor',id:floor.id,name:floor.name||floor.id,groups:floorGroups,ungrouped:floorUngrouped});
      }
    });
  } else {
    // No floors configured — flat: groups then ungrouped zones
    groups().forEach(g=>{
      const gZones=(g.zone_ids||[]).map(id=>zones().find(z=>z.id===id)).filter(Boolean);
      if(gZones.length) result.push({type:'group',id:g.id,name:g.name||g.id,armed:groupArmed(g),triggered:groupTriggered(g),zones:gZones});
    });
    const ungrouped=zones().filter(z=>!gpzids.has(z.id));
    if(ungrouped.length) result.push({type:'ungrouped',zones:ungrouped});
  }
  return result;
}


/* ── Storage / HA sync ─────────────────────────────────────── */
// keepOnError: keep the list already on screen if HA cannot be reached, and
// say so, rather than showing an empty editor.
async function loadFromHA({ keepOnError = false } = {}) {
  AU._loadFailed = false;
  try {
    const r = await fetch(apiPath('ow/ha-automations')+'?v='+Date.now());
    if (!r.ok) { AU._loadFailed = true; if (!keepOnError) AU._automations=[]; return; }
    const haList = await r.json();
    AU._parseErrors = [];
    AU._automations = haList.map(ha => {
      const { draft, warnings } = parseHAAutomation(ha);
      if (warnings.length) {
        AU._parseErrors.push({ id:draft.id, name:draft.name, warnings });
        ow().logEvent?.('warn', `[AutoEditor] "${draft.name}" has parse warnings: ${warnings.join('; ')}`, 'automation');
      }
      draft._edited_in_ha = !!ha.ow_edited;
      return { draft, warnings, ha_id: ha.id };
    });
    // Update sidebar badge
    updateSidebarBadge();
    // Also sync local index
    saveLocalIndex();
  } catch(e) { console.warn('[OW-Auto] loadFromHA:',e); AU._loadFailed = true; if (!keepOnError) AU._automations=[]; }
}

async function saveLocalIndex() {
  // local automations.json just stores id+name index for search integration
  try {
    await fetch(apiPath('ow/automations'),{ method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(AU._automations.map(a=>({id:a.draft.id,name:a.draft.name}))) });
  } catch {}
}

async function pushToHA(draft) {
  try {
    const r = await fetch(apiPath('ow/push-automation'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(draft)});
    const d = await r.json().catch(()=>({}));
    if (d.ok===false) { console.warn('[OW-Auto] HA push failed:',d); return {ok:false,detail:d.detail||'HA rejected automation.'}; }
    return {ok:true};
  } catch(e) { return {ok:false,detail:e.message}; }
}

async function deleteFromHA(autoId) {
  try { await fetch(apiPath('ow/delete-automation'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:autoId})}); }
  catch(e) { console.warn('[OW-Auto] delete:',e); }
}

// Parse HA automation back to OW draft (client-side mirror of server's parseHAAutomation)
function parseHAAutomation(ha) {
  const warnings = [];
  if (ha?.variables?.ow_draft && typeof ha.variables.ow_draft === 'object') {
    const restored = JSON.parse(JSON.stringify(ha.variables.ow_draft));
    (restored.triggers || []).forEach(t => { if (t.type === 'zone') ensureZoneTriggerFilters(t); });
    (restored.actions || []).forEach(a => ensureActionTriggerFilters(a));
    restored._ha_parse_warnings = [];
    // On or off is the automation's live state in HA (#23): the copy stored with the draft is
    // only what it was when last saved, and goes stale when it is switched in HA itself.
    if (ha.state === 'on' || ha.state === 'off') restored.enabled = ha.state === 'on';
    return { draft: restored, warnings: [] };
  }

  let owId=null, owName=null;
  try {
    if (ha.variables?.ow_id) { owId=ha.variables.ow_id; owName=ha.variables.ow_name||null; }
    else { const m=JSON.parse(ha.description||"{}"); owId=m.ow_id||null; owName=m.ow_name||null; }
  } catch {}
  const alias=ha.alias||"";
  const displayName=owName||alias.replace(/^HA-Overwatch\s*[-–—]?\s*/i,"").trim();
  const draft = { id:owId||uid(), name:displayName, enabled:ha.state!=="off", triggers:[], conditions:[], actions:[], _ha_parse_warnings:[] };

  function zoneBySlug(slug) { return zones().find(z=>(nameSlug(z.name)||z.id)===slug||z.id===slug); }
  function groupBySlug(slug) { return groups().find(g=>(nameSlug(g.name)||g.id)===slug||g.id===slug); }

  const rawTriggers=ha.triggers||ha.trigger||[];
  for (const t of (Array.isArray(rawTriggers)?rawTriggers:rawTriggers?[rawTriggers]:[])) {
    const trigPlatform = t.platform || t.trigger || ''; // HA 2024.x uses 'trigger', older uses 'platform'
    if (!t||trigPlatform!=='state') { if(t) warnings.push(`Unsupported trigger: ${trigPlatform||'unknown'}`); continue; }
    const ids=Array.isArray(t.entity_id)?t.entity_id:(t.entity_id?[t.entity_id]:[]);
    const forDur=t.for||null;
    const zoneTriggIds=ids.filter(id=>/^binary_sensor\.overwatch_zone_(?!group).+_triggered$/.test(id));
    const groupTriggIds=ids.filter(id=>/^binary_sensor\.overwatch_zone_group_.+_triggered$/.test(id));
    const zoneArmIds=ids.filter(id=>/^switch\.overwatch_zone_(?!group)[^_]/.test(id));
    const groupArmIds=ids.filter(id=>/^switch\.overwatch_zone_group_/.test(id));
    const nonOW=ids.filter(id=>!id.includes('overwatch_zone'));

    if (zoneTriggIds.length||groupTriggIds.length) {
      const zIds=zoneTriggIds.map(id=>{const sl=id.replace(/^binary_sensor\.overwatch_zone_/,"").replace(/_triggered$/,"");return (zoneBySlug(sl)||{}).id||null;}).filter(Boolean);
      const gIds=groupTriggIds.map(id=>{const sl=id.replace(/^binary_sensor\.overwatch_zone_group_/,"").replace(/_triggered$/,"");return (groupBySlug(sl)||{}).id||null;}).filter(Boolean);
      draft.triggers.push({id:uid(),type:'zone',zone_ids:zIds,group_ids:gIds,event:t.to==='off'?'cleared':'triggered',for_duration:forDur});
    } else if (zoneArmIds.length||groupArmIds.length) {
      const zIds=zoneArmIds.map(id=>{const sl=id.replace(/^switch\.overwatch_zone_/,"");return (zoneBySlug(sl)||{}).id||null;}).filter(Boolean);
      const gIds=groupArmIds.map(id=>{const sl=id.replace(/^switch\.overwatch_zone_group_/,"");return (groupBySlug(sl)||{}).id||null;}).filter(Boolean);
      draft.triggers.push({id:uid(),type:'zone_arm',zone_ids:zIds,group_ids:gIds,state:t.to==='off'?'disarmed':'armed',for_duration:forDur});
    } else if (nonOW.length) {
      const domain=nonOW[0].split('.')[0];
      if (domain==='person') draft.triggers.push({id:uid(),type:'person',entity_ids:nonOW,state:t.to||'home',for_duration:forDur});
      else if (domain==='device_tracker') draft.triggers.push({id:uid(),type:'device',entity_ids:nonOW,state:t.to||'home',for_duration:forDur});
      else { draft.triggers.push({id:uid(),type:'entity',entity_id:nonOW[0],to:t.to||'on',for_duration:forDur}); if(nonOW.length>1) warnings.push('Multi-entity trigger partially imported'); }
    }
  }

  const rawConds=ha.conditions||ha.condition||[];
  for (const c of (Array.isArray(rawConds)?rawConds:rawConds?[rawConds]:[])) {
    if (!c) continue;
    if (c.condition==='time') draft.conditions.push({id:uid(),type:'time',time_mode:'manual',after:c.after||'00:00',before:c.before||'23:59'});
    else if (c.condition==='state') {
      const eid = c.entity_id||'';
      const domain = eid.split('.')[0];
      if (domain==='person') {
        draft.conditions.push({id:uid(),type:'person',entity_ids:eid?[eid]:[],state:c.state||'home'});
      } else if (domain==='device_tracker') {
        draft.conditions.push({id:uid(),type:'device',entity_ids:eid?[eid]:[],state:c.state||'home'});
      } else {
        draft.conditions.push({id:uid(),type:'entity',entity_id:eid,state:c.state||'on'});
      }
    }
    else if (c.condition==='template') { const m=(c.value_template||'').match(/states\('([^']+)'\)/); if(m) draft.conditions.push({id:uid(),type:'time',time_mode:'entity',time_entity:m[1]}); else warnings.push('Unsupported template condition'); }
    else warnings.push(`Unsupported condition: ${c.condition}`);
  }

  const rawActions=ha.actions||ha.action||[];
  for (const a of (Array.isArray(rawActions)?rawActions:rawActions?[rawActions]:[])) {
    if (!a) continue;
    // Detect unsupported action structures FIRST before trying to parse
    if (a.choose !== undefined) { warnings.push('Unsupported action: choose block — edit in HA directly'); continue; }
    if (a.repeat !== undefined) { warnings.push('Unsupported action: repeat block — edit in HA directly'); continue; }
    if (a.parallel !== undefined) { warnings.push('Unsupported action: parallel block — edit in HA directly'); continue; }
    if (a.sequence !== undefined) { warnings.push('Unsupported action: sequence block — edit in HA directly'); continue; }
    if (a.if !== undefined) { warnings.push('Unsupported action: if block — edit in HA directly'); continue; }
    if (a.delay !== undefined) { warnings.push('Unsupported action: delay — edit in HA directly'); continue; }
    const actionKey=a.action||a.service||'';
    if (!actionKey) { warnings.push(`Unsupported action structure: ${JSON.stringify(a).slice(0,60)}`); continue; }
    const di=actionKey.indexOf('.');
    const domain=di>=0?actionKey.slice(0,di):'';
    const svc=di>=0?actionKey.slice(di+1):'';
    const tids=a.target?.entity_id?(Array.isArray(a.target.entity_id)?a.target.entity_id:[a.target.entity_id]):[];
    if (domain==='siren') draft.actions.push({id:uid(),type:'siren',entity_ids:tids,service:svc});
    else if (domain==='light') draft.actions.push({id:uid(),type:'light',entity_ids_zone:tids,entity_ids_other:[],entity_ids:[],service:svc});
    else if (domain==='notify') draft.actions.push({id:uid(),type:'notify',target:`notify.${svc}`,message:a.data?.message||'',title:a.data?.title||''});
    else if (domain==='alarm_control_panel') draft.actions.push({id:uid(),type:'arm',service:svc,entity_ids:[],entity_id:tids[0]||''});
    else if (domain==='switch' && tids.some(id=>id.includes('overwatch_zone'))) {
      // OW arm/disarm switch action
      draft.actions.push({id:uid(),type:'arm',service:svc,entity_ids:tids,entity_id:''});
    }
    else if (domain==='camera') draft.actions.push({id:uid(),type:'camera',service:svc,entity_ids:tids,service_data:a.data||{}});
    else if (domain==='switch' && tids.some(id=>id.includes('overwatch_camera'))) {
      draft.actions.push({id:uid(),type:'camera_view',entity_ids:tids,service:svc});
    }
    else draft.actions.push({id:uid(),type:'entity',entity_id:tids[0]||'',service:actionKey});
  }

  draft._ha_parse_warnings=warnings;
  return {draft, warnings};
}

function updateSidebarBadge() {
  const btn = document.getElementById('automationsBtn');
  if (!btn) return;
  const existing = btn.querySelector('.ow-auto-error-dot');
  if ((AU._parseErrors.length + (AU._automationErrors||[]).length) > 0) {
    if (!existing) {
      const dot = document.createElement('span');
      dot.className = 'ow-auto-error-dot';
      dot.style.cssText = 'position:absolute;top:4px;right:4px;width:8px;height:8px;border-radius:50%;background:#ff3b30;animation:ow-blink 1s ease-in-out infinite;';
      btn.style.position = 'relative';
      btn.appendChild(dot);
    }
  } else if (existing) {
    existing.remove();
  }
}

/* ── Draft helpers ─────────────────────────────────────────── */
function newDraft() { return {id:uid(),name:'',enabled:true,triggers:[],conditions:[],actions:[]}; }

function addTrigger(type) {
  const defaults = {
    zone:     {floor_ids:[],group_ids:[],zone_ids:[],device_ids:[],event:'triggered',for_duration:null,trigger_filters:defaultTriggerFilters()},
    zone_arm: {floor_ids:[],group_ids:[],zone_ids:[],state:'armed',for_duration:null},
    person:   {entity_ids:[],state:'home',for_duration:null},
    device:   {entity_ids:[],state:'home',for_duration:null},
    sensor:   {floor_ids:[],group_ids:[],zone_ids:[],device_ids:[],state:'on',for_duration:null},
    door:     {floor_ids:[],group_ids:[],zone_ids:[],device_ids:[],state:'on',for_duration:null},
    entity:   {entity_id:'',to:'on',for_duration:null},
    alarm:    {alarm_ids:[],event:'triggered_armed',for_duration:null},
  };
  AU._draft.triggers.push({id:uid(),type,...(defaults[type]||{for_duration:null})});
  renderEditorKeepScroll();
}
function addCondition(type) {
  const defaults = {
    time:   {time_mode:'manual',after:'00:00',before:'23:59',time_entity:''},
    entity: {entity_id:'',state:'on'},
    zone_arm: {floor_ids:[],group_ids:[],zone_ids:[],state:'armed'},
    alarm: {alarm_ids:[],state:'enabled'},
    person: {entity_ids:[],state:'home'},
    device: {entity_ids:[],state:'home'},
  };
  AU._draft.conditions.push({id:uid(),type,...(defaults[type]||{})});
  renderEditorKeepScroll();
}
function normaliseActionControls(a) {
  if (!a || typeof a !== 'object') return a;
  if (!a.trigger_for) a.trigger_for = '00:00:00';
  if (!a.condition_mode) a.condition_mode = 'always';
  if (!a.time_after) a.time_after = '00:00';
  if (!a.time_before) a.time_before = '23:59';
  if (!a.condition_entity) a.condition_entity = '';
  if (!a.clear_mode) a.clear_mode = 'none';
  if (!a.clear_for) a.clear_for = '00:00:00';
  if (!a.clear_match) a.clear_match = 'all';
  if (!Array.isArray(a.clear_conditions)) a.clear_conditions = ['source_clear'];
  if (!Array.isArray(a.floor_ids)) a.floor_ids = [];
  if (!Array.isArray(a.group_ids)) a.group_ids = [];
  if (!Array.isArray(a.zone_ids)) a.zone_ids = [];
  if (!a.trigger_filters) a.trigger_filters = defaultTriggerFilters();
  else a.trigger_filters = normaliseTriggerFilters(a.trigger_filters);
  delete a.maintain_on;
  if (!a.maintain_interval) a.maintain_interval = '00:00:20';
  if (typeof a.maintain_state !== 'boolean') a.maintain_state = true;
  a.off_when_limit_ends = a.off_when_limit_ends === true;
  return a;
}
function actionEntityCount(a) {
  const ids = new Set();
  if (['light','siren','camera'].includes(a.type)) AU.stepDevices(a).forEach(id=>ids.add(id));
  else (a.entity_ids||[]).forEach(id=>ids.add(id));
  ['entity_ids_other','entity_ids_extra'].forEach(k => (a[k]||[]).forEach(id=>ids.add(id)));
  if (a.entity_id) ids.add(a.entity_id);
  if (a.target) ids.add(a.target);
  return ids.size;
}
function actionConditionText(a) {
  const mode = a.condition_mode || 'always';
  if (mode === 'night') return 'only at night';
  if (mode === 'time') return `only between ${a.time_after || '00:00'} and ${a.time_before || '23:59'}`;
  if (mode === 'entity') return OW_OnOffPicker.text(haStates(), a.condition_entity, a.condition_state);
  return 'always';
}
// "Also turn off when Only run ends" (D-100) needs both a limit and a way to turn off.
const canEndWithLimit = a => (a.condition_mode || 'always') !== 'always' && ['after_delay','source_clears','conditions'].includes(a.clear_mode);
function actionTurnOffText(a) {
  if (!conditionCanTurnOffAction(a)) return '';
  const text = turnOffModeText(a);
  return a.off_when_limit_ends && canEndWithLimit(a) ? `${text}, or at once when "Only run" ends` : text;
}
function turnOffModeText(a) {
  const mode = a.clear_mode || 'none', off = a.type === 'siren' ? 'Silence' : 'Turn OFF';
  if (mode === 'after_delay') return `${off} after ${a.clear_for || '00:00:00'}`;
  if (mode === 'source_clears') return `${off} when source clears for ${a.clear_for || '00:00:00'}`;
  if (mode === 'conditions') return `${off} when selected conditions are met for ${a.clear_for || '00:00:00'}`;
  return 'Do not turn off automatically';
}
// "Arm 1 alarm and turn on 3 zones"
function armSummary(a) {
  const alarms = (a.alarm_ids || []).length, all = AU.stepView(a).other.includes('switch.overwatch_zone_master'), zones = AU.stepZones(a).length;
  const [arm, turn] = a.service === 'turn_off' || a.service === 'alarm_disarm' ? ['disarm', 'turn off'] : a.service === 'toggle' ? ['toggle', 'toggle'] : ['arm', 'turn on'];
  const what = [alarms && `${arm} ${alarms} alarm${alarms === 1 ? '' : 's'}`, all ? `${turn} all zones` : zones && `${turn} ${zones} zone${zones === 1 ? '' : 's'}`].filter(Boolean).join(' and ') || (a.entity_id ? `${arm} alarm` : `${arm} nothing yet`);
  return what.charAt(0).toUpperCase() + what.slice(1);
}
// A Notify action's settings (D-053). One made before that has only a target, and sends the words.
function notifyOptions(a) { return a.phone || { targets: a.target ? [a.target] : [], critical: false, picture: false, buttons: [], minutes: 30 }; }
function actionSummary(a) {
  if (AU._setEdit) return AU.stepSummary(a);
  const label = {siren:'selected sirens', light:'selected lights', camera:'selected cameras', camera_view:'selected camera views', arm:'selected alarms and zones', entity:'selected entity'}[a.type] || 'selected entities';
  const verb = a.type === 'siren' ? ({ turn_off: 'Silence', toggle: 'Toggle' }[a.service] || 'Sound') : a.service === 'turn_off' ? 'Turn OFF' : a.service === 'toggle' ? 'Toggle' : 'Turn ON';
  const count = actionEntityCount(a);
  const delay = (a.trigger_for && a.trigger_for !== '00:00:00') ? ` after ${a.trigger_for}` : ' immediately';
  const condition = actionConditionText(a);
  const off = actionTurnOffText(a);
  if (a.type === 'set') return `${AU.setUseText(a)}. Starts${delay}, ${condition}.`;
  const does = a.type === 'arm' ? armSummary(a) : a.type === 'notify' ? `Notify ${OW_NotifyOptions.summary(notifyOptions(a)) || 'nobody yet'}` : `${verb} ${count ? count + ' ' : ''}${label}`;
  return `${does}${delay}, ${condition}${off ? ', and ' + off : ''}.`;
}
function actionCommonControlsHtml(a) {
  normaliseActionControls(a);
  return `<div style="background:rgba(255,255,255,0.035);border:1px solid rgba(255,255,255,0.08);border-radius:9px;padding:9px;margin-bottom:10px;">
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
      <div><label style="${AU.labelStyle}">${a.type === 'set' || a.type === 'arm' || a.type === 'notify' ? 'Start' : a.type === 'siren' ? 'Sound' : 'Turn ON'} after the automation has been triggered for</label><input id="act-for-${a.id}" type="text" value="${escH(a.trigger_for || '00:00:00')}" placeholder="HH:MM:SS" pattern="\\d{2}:\\d{2}:\\d{2}" style="${AU.inputStyle}"/></div>
      <div><label style="${AU.labelStyle}">Only run</label><select id="act-cond-mode-${a.id}" style="${AU.selectStyle}">
        <option value="always" ${a.condition_mode==='always'?'selected':''}>Always</option>
        <option value="night" ${a.condition_mode==='night'?'selected':''}>Night (sunset to sunrise)</option>
        <option value="time" ${a.condition_mode==='time'?'selected':''}>During time range</option>
        <option value="entity" ${a.condition_mode==='entity'?'selected':''}>When a toggle or sensor is on or off</option>
      </select></div>
    </div>
    <div id="act-cond-time-${a.id}" style="display:${a.condition_mode==='time'?'grid':'none'};grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
      <div><label style="${AU.labelStyle}">After</label><input id="act-time-after-${a.id}" type="time" value="${escH(a.time_after || '00:00')}" style="${AU.inputStyle}"/></div>
      <div><label style="${AU.labelStyle}">Before</label><input id="act-time-before-${a.id}" type="time" value="${escH(a.time_before || '23:59')}" style="${AU.inputStyle}"/></div>
    </div>
    <div id="act-cond-entity-${a.id}" style="display:${a.condition_mode==='entity'?'block':'none'};margin-bottom:8px;">
      <div id="act-cond-entity-pick-${a.id}"></div>
    </div>
    ${actionTriggerFiltersHtml(a)}
  </div>`;
}
function actionTurnOffControlsHtml(a) {
  normaliseActionControls(a);
  const canTurnOff = conditionCanTurnOffAction(a);
  if (!canTurnOff) return '';
  const clear = a.clear_mode || 'none';
  const clearTimed = ['after_delay','source_clears','conditions'].includes(clear);
  return `<div style="background:rgba(255,255,255,0.035);border:1px solid rgba(255,255,255,0.08);border-radius:9px;padding:9px;margin-top:10px;">
    <div style="display:grid;grid-template-columns:1fr 160px;gap:8px;">
      <div><label style="${AU.labelStyle}">${a.type === 'siren' ? 'Silence' : 'Turn OFF'}</label><select id="act-clear-mode-${a.id}" style="${AU.selectStyle}"><option value="none" ${clear==='none'?'selected':''}>Never</option><option value="after_delay" ${clear==='after_delay'?'selected':''}>After fixed time</option><option value="source_clears" ${clear==='source_clears'?'selected':''}>When source clears</option><option value="conditions" ${clear==='conditions'?'selected':''}>When selected conditions are met</option></select></div>
      <div id="act-clear-for-wrap-${a.id}" style="display:${clearTimed?'':'none'}"><label style="${AU.labelStyle}">For</label><input id="act-clear-for-${a.id}" type="text" value="${escH(a.clear_for || '00:00:00')}" placeholder="HH:MM:SS" pattern="\\d{2}:\\d{2}:\\d{2}" style="${AU.inputStyle}"/></div>
    </div>
    <label id="act-maintain-wrap-${a.id}" style="display:${clearTimed?'flex':'none'};gap:6px;align-items:center;font-size:var(--text-note);color:#bbb;margin:8px 0 0;"><input id="act-maintain-state-${a.id}" type="checkbox" ${a.maintain_state!==false?'checked':''} style="accent-color:#0a84ff;"> Keep forcing ON during active/cooldown lifecycle</label>
    <label id="act-limit-end-wrap-${a.id}" style="display:${canEndWithLimit(a)?'flex':'none'};gap:6px;align-items:center;font-size:var(--text-note);color:#bbb;margin:8px 0 0;"><input id="act-limit-end-${a.id}" type="checkbox" ${a.off_when_limit_ends?'checked':''} style="accent-color:#0a84ff;"> Also turn off when "Only run" ends, even if something is still detected</label>
    <div id="act-clear-cond-wrap-${a.id}" style="display:${clear==='conditions'?'block':'none'};margin-top:8px;border:1px solid rgba(255,255,255,0.07);border-radius:8px;padding:8px;background:rgba(255,255,255,0.025);"><label style="${AU.labelStyle}">Conditions</label><select id="act-clear-match-${a.id}" style="${AU.selectStyle};margin-bottom:6px;"><option value="all" ${a.clear_match!=='any'?'selected':''}>ALL selected conditions</option><option value="any" ${a.clear_match==='any'?'selected':''}>ANY selected condition</option></select><label style="display:flex;gap:6px;align-items:center;font-size:var(--text-note);color:#bbb;margin:4px 0;"><input type="checkbox" data-clear-cond="source_clear" ${((a.clear_conditions||['source_clear']).includes('source_clear'))?'checked':''}> Source/trigger entity is OFF/clear</label><label style="display:flex;gap:6px;align-items:center;font-size:var(--text-note);color:#bbb;margin:4px 0;"><input type="checkbox" data-clear-cond="alarm_not_triggered" ${((a.clear_conditions||[]).includes('alarm_not_triggered'))?'checked':''}> Alarm triggered sensors are OFF</label></div>
  </div>`;
}

function actionLayoutHtml(a, label, inner) {
  if (AU._setEdit) return `<div data-set-step>${inner}${AU.stepUndoHtml(a)}</div>`;   // a step of an action set has no start or end of its own
  return `${actionCommonControlsHtml(a)}<div style="background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.06);border-radius:9px;padding:9px;">${inner}</div>${actionTurnOffControlsHtml(a)}`;
}

function addAction(type) {
  const defaults = {
    siren:  {entity_ids:[],floor_ids:[],group_ids:[],zone_ids:[],service:'turn_on'},
    light:  {entity_ids:[],entity_ids_zone:[],entity_ids_other:[],floor_ids:[],group_ids:[],zone_ids:[],service:'turn_on'},
    notify: {target:'',message:'HA-Overwatch: Something was detected.',title:'',phone:{...OW_NotifyOptions.defaults(),buttons:['disarm_zone']}},
    arm:    {alarm_ids:[],entity_ids:[],service:'turn_on',entity_id:''},
    camera: {entity_ids:[],floor_ids:[],group_ids:[],zone_ids:[],service:'snapshot',service_data:{}},
    camera_view: {entity_ids:[],floor_ids:[],group_ids:[],zone_ids:[],service:'turn_on'},
    entity: {entity_id:'',service:'turn_on'},
    script: {type:'entity',picker:'script',entity_id:'',service:'turn_on'},   // only in an action set
  };
  AU._draft.actions.push(normaliseActionControls({id:uid(),type,...(defaults[type]||{})}));
  renderEditorKeepScroll();
}

/* ── Scroll-preserving re-render ───────────────────────────── */
function renderEditorKeepScroll() {
  const scrollEl = AU._panelEl?.querySelector('#owAutoScrollBody');
  const scrollTop = scrollEl ? scrollEl.scrollTop : 0;
  AU.renderEditor();
  requestAnimationFrame(() => {
    const el = AU._panelEl?.querySelector('#owAutoScrollBody');
    if (el) el.scrollTop = scrollTop;
  });
}

/* ── Panel mount ────────────────────────────────────────────── */
function mountPanel() {
  if (AU._panelEl) return;
  AU._panelEl = document.createElement('div');
  AU._panelEl.id = 'owAutoPanel';
  AU._panelEl.style.cssText = 'position:fixed;inset:0;z-index:9500;background:rgba(8,8,10,0.98);display:flex;flex-direction:column;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",sans-serif;font-size:var(--text-small);color:#e0e0e0;overflow:hidden;opacity:0;transition:opacity 0.18s ease;pointer-events:none;';
  document.body.appendChild(AU._panelEl);
}
function unmountPanel() { if(AU._panelEl){AU._panelEl.remove();AU._panelEl=null;} }

/* ── Toggle / Open / Close ─────────────────────────────────── */
async function toggle() { if(AU._open){close();return;} await open(); }
async function open() {
  if (!isAdmin()) return;
  AU._open=true; mountPanel();
  document.getElementById('automationsBtn')?.classList.add('active');
  // Show the panel at once: the list from the last open (or a loading note
  // the first time), then refresh from HA, the source of truth, behind it.
  const firstLoad = !AU._loadedOnce;
  AU._refreshing = true;
  AU.renderList();
  requestAnimationFrame(()=>{ if(!AU._panelEl) return; AU._panelEl.style.opacity='1';AU._panelEl.style.pointerEvents='all';});
  // Entities come from the dashboard's live state, so this is instant; the
  // editor's pickers need them before anything is opened.
  await loadHAEntities();
  await refreshInBackground(firstLoad);
}
async function refreshInBackground(firstLoad) {
  const run = AU._refreshRun = (AU._refreshRun || 0) + 1;
  await Promise.all([loadFromHA({ keepOnError: !firstLoad }), loadDoorPins(), loadAutomationAlarms(), loadAutomationErrors(), AU.loadSets()]);
  loadHAServices('camera');
  if (run !== AU._refreshRun) return;     // a newer open() took over
  AU._refreshing = false; AU._loadedOnce = true;
  // Redraw the list only while it is on screen, so an editor the user has
  // already opened is never thrown away.
  if (AU._open && !AU._editing && AU._panelEl) {
    const search = AU._panelEl.querySelector('#owAutoListSearch');
    const hadFocus = search && document.activeElement === search;
    const caret = hadFocus ? search.selectionStart : null;
    AU.renderList();
    if (hadFocus) { const s = AU._panelEl.querySelector('#owAutoListSearch'); if (s) { s.focus(); try { s.setSelectionRange(caret, caret); } catch {} } }
  }
}
function close() {
  AU._open=false;AU._editing=null;AU._draft=null;
  document.getElementById('automationsBtn')?.classList.remove('active');
  if(AU._panelEl){AU._panelEl.style.opacity='0';AU._panelEl.style.pointerEvents='none';setTimeout(()=>unmountPanel(),200);}
}
})();
