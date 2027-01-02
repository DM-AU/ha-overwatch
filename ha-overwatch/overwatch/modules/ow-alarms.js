/* ================================================================
 * HA-Overwatch — ow-alarms.js
 * v0.05.34: hide inactive Turn OFF/Silence timer when automatic turn-off is disabled.
 *
 * Scope:
 * - Frontend-only.
 * - Adds display sorting by Name, Status, zones on, zones off.
 * - Retains effective alarm state preview and corrected security colours.
 * - Red = Armed, Amber = Partial, Green = Disarmed.
 * - Adds response profile configuration using Automation Editor-style grouped selectors.
 * - No trigger execution yet.
 * ================================================================ */
(function () {
  'use strict';

  let panel = null;
  let openState = false;
  let draft = null;
  let editingId = null;
  let refreshTimer = null;
  let alarms = [];
  let loadFailed = true;
  let stored = new Map();   // alarm id -> how Overwatch had it when last loaded, to see changes made on another dashboard
  let storedBefore;         // the same for the alarm being edited, when its editor opened
  let notifyTargets = ['notify.notify'];
  const expanded = { floors: new Set(), groups: new Set() };

  const SORT_KEY = 'ow_alarm_sort_v1';
  let sortMode = 'status';
  let sortReverse = false;

  try {
    const saved = JSON.parse(localStorage.getItem(SORT_KEY) || '{}');
    if (saved.mode) sortMode = saved.mode;
    if (typeof saved.reverse === 'boolean') sortReverse = saved.reverse;
  } catch {}

  const ow = () => window.OW || {};
  const apiPath = p => ow().apiPath ? ow().apiPath(p) : p;
  const zones = () => ow().zones || [];
  const groups = () => ow().groups || [];
  const floors = () => ow().floors || [];
  const haStates = () => ow().haStates || {};
  const isAdmin = () => !document.querySelector('meta[name="ow-direct"]');
  const esc = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const uid = () => 'alarm_' + Math.random().toString(36).slice(2, 9);
  const zoneSwitchId = z => `switch.overwatch_zone_${slug(z?.name) || z?.id}`;
  const alarmSwitchId = a => `switch.overwatch_alarm_${slug(a?.name) || a?.id}`;
  const canToggle = () => { try { return typeof window.canArmDisarm === 'function' ? window.canArmDisarm() : false; } catch { return false; } };

  function m(a) { a.members ||= {}; a.members.floor_ids ||= []; a.members.group_ids ||= []; a.members.zone_ids ||= []; return a.members; }
  const home = () => ({ zones: zones(), groups: groups(), floors: floors() });
  const allZoneIds = () => zones().map(z => z.id);


  const TRIGGER_FILTER_KEYS = ['person','animal','motion','door','window','vehicle','smoke','gas','sound'];
  const onByDefault = k => k !== 'sound';   // sounds trigger an alarm only when chosen (D-086)
  function defaultTriggerFilters() { const out = {}; TRIGGER_FILTER_KEYS.forEach(k => out[k] = onByDefault(k)); return out; }
  function normaliseTriggerFilters(filters) {
    const f = (filters && typeof filters === 'object') ? filters : {};
    const out = {};
    TRIGGER_FILTER_KEYS.forEach(k => {
      if (typeof f[k] === 'boolean') out[k] = f[k];
      else if (typeof f[k] === 'string') out[k] = (String(f[k]).toLowerCase() === 'true' || f[k] === '1' || String(f[k]).toLowerCase() === 'on');
      else out[k] = onByDefault(k);
    });
    return out;
  }
  function ensureTriggerFilters(a) { a.trigger_filters = normaliseTriggerFilters(a.trigger_filters || a.filters || null); return a.trigger_filters; }

const emptyResponseAction = () => ({ id:uid(), type:'light', enabled:false, entities:[], targets:[], auto_zones:false, trigger_for:'00:00:00', clear_mode:'none', clear_for:'00:00:00', condition_mode:'always', time_after:'00:00', time_before:'23:59', condition_entity:'', condition_state:'on', title:'', message:'' });
  const emptyResponseSet = () => ({ actions:[] });
  function defaultResponses() { return { shared: emptyResponseSet(), triggered_armed: emptyResponseSet(), triggered_disarmed: emptyResponseSet(), zone_off: emptyResponseSet() }; }
  function normaliseDuration(value, fallback = '00:00:00') {
    const s = String(value || '').trim();
    const m = s.match(/^(\d{1,2}):(\d{1,2}):(\d{1,2})$/);
    if (!m) return fallback;
    return [m[1], m[2], m[3]].map(v => String(Math.max(0, parseInt(v, 10) || 0)).padStart(2,'0')).join(':');
  }
  function durationWords(value, immediate = 'immediately') {
    const d = normaliseDuration(value || '00:00:00');
    const [h,m,s] = d.split(':').map(x => parseInt(x, 10) || 0);
    if (!h && !m && !s) return immediate;
    const parts = [];
    if (h) parts.push(`${h} hour${h === 1 ? '' : 's'}`);
    if (m) parts.push(`${m} minute${m === 1 ? '' : 's'}`);
    if (s) parts.push(`${s} second${s === 1 ? '' : 's'}`);
    return `after ${parts.join(' and ')}`;
  }
  function normaliseResponseAction(action, fallbackType = 'light') {
    const a = action && typeof action === 'object' ? action : {};
    const cleanList = value => (Array.isArray(value) ? value : [])
      .map(item => typeof item === 'string' ? item : (item?.entity_id || item?.id || item?.name || ''))
      .map(s => String(s || '').trim()).filter(s => s && s !== '[object Object]');
    const type = String(a.type || a.kind || fallbackType || 'light');
    return { ...(type === 'set' ? { set_id:String(a.set_id || ''), ...(a.own ? { own:a.own } : {}) } : {}), id:String(a.id || uid()), type, enabled:!!a.enabled, entities:cleanList(a.entities), targets:cleanList(a.targets), title:String(a.title || ''), message:String(a.message || ''), auto_zones:!!a.auto_zones, only_detected:!!a.auto_zones && a.only_detected === true, off_per_zone:type === 'light' && a.off_per_zone === true && ((!!a.auto_zones && a.only_detected === true) || cleanList(a.zone_ids).length > 0), zone_ids:type === 'light' ? cleanList(a.zone_ids) : [], skip_entities:type === 'light' ? cleanList(a.skip_entities) : [], trigger_for:normaliseDuration(a.trigger_for || a.for_duration || '00:00:00'), clear_mode:String(a.clear_mode || 'none'), clear_for:normaliseDuration(a.clear_for || '00:00:00'), condition_mode:String(a.condition_mode || 'always'), time_after:String(a.time_after || '00:00'), time_before:String(a.time_before || '23:59'), condition_entity:String(a.condition_entity || ''), condition_state:a.condition_state === 'off' ? 'off' : 'on', off_when_limit_ends:a.off_when_limit_ends === true, maintain_state:a.maintain_state === true, repeat_s:Math.max(0, Math.round(Number(a.repeat_s)) || 0), ...(Array.isArray(a.scopes) ? { scopes:a.scopes.filter(id => OW_AlarmActions.ALL.includes(id)) } : {}) };
  }
  function legacyResponseActions(s) {
    const out = [];
    const add = (key, type) => { if (!s?.[key]) return; const a = normaliseResponseAction(s[key], type); if (a.enabled || a.entities.length || a.targets.length || a.auto_zones || a.title || a.message || a.clear_mode !== 'none') out.push(a); };
    add('notify','notify'); add('sirens','siren'); add('lights','light'); add('scripts','script'); add('automations','automation');
    return out;
  }
  function normaliseResponseSet(set) { const s = set && typeof set === 'object' ? set : {}; const actions = Array.isArray(s.actions) ? s.actions.map(a => normaliseResponseAction(a, a?.type || 'light')) : legacyResponseActions(s); return { actions }; }
  function normaliseResponses(responses) { const r = responses && typeof responses === 'object' ? responses : {}; return { shared:normaliseResponseSet(r.shared || r.both || {}), triggered_armed:normaliseResponseSet(r.triggered_armed || r.armed || r.triggered || {}), triggered_disarmed:normaliseResponseSet(r.triggered_disarmed || r.disarmed || {}), zone_off:normaliseResponseSet(r.zone_off || forZoneOff(r)) }; }
  // Before 0.05.37.27 one list served both a Disarmed alarm and a zone that is off (D-099).
  function forZoneOff(r) { return { actions: normaliseResponseSet(r.triggered_disarmed || r.disarmed || {}).actions.map(a => ({ ...a, id: `${a.id}_off` })) }; }
  function ensureResponses(a) { a.responses = normaliseResponses(a.responses || defaultResponses()); return a.responses; }
  
function linesToArray(value) { return String(value || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean); }
  function arrayToLines(value) { return (Array.isArray(value) ? value : []).join('\n'); }
  function entityLabel(entityId) { const st = haStates()[entityId]; const friendly = st?.attributes?.friendly_name; return friendly ? `${entityId} — ${friendly}` : entityId; }
  function ghostHiddenEntityIds() {
    const out = new Set();
    try {
      zones().forEach(z => (z.ha_excluded_entities || z.hidden_entities || z.excluded_entities || []).forEach(e => out.add(String(e))));
    } catch {}
    try {
      const reg = ow().haRegistry || ow().registry || {};
      (reg.entities || []).forEach(e => {
        const id = e.entity_id || e.id;
        if (!id) return;
        if (e.hidden_by || e.disabled_by) out.add(String(id));
      });
    } catch {}
    return out;
  }
  function isGhostHiddenEntity(entityId) {
    const hidden = ghostHiddenEntityIds();
    if (hidden.has(entityId)) return true;
    const st = haStates()[entityId];
    return !!(st?.attributes?.hidden_by || st?.attributes?.disabled_by);
  }
  function haEntityOptions(domains = []) {
    const wanted = new Set(domains);
    return Object.keys(haStates())
      .filter(id => (!wanted.size || wanted.has(id.split('.')[0])) && !isGhostHiddenEntity(id))
      .sort((a,b)=>a.localeCompare(b,undefined,{sensitivity:'base',numeric:true}));
  }
  function datalistOptions(id, domains) { return `<datalist id="${esc(id)}">${haEntityOptions(domains).map(e => `<option value="${esc(e)}">${esc(entityLabel(e))}</option>`).join('')}</datalist>`; }
  function responseEntityListForZone(zone, key) {
    const localHidden = new Set((zone?.ha_excluded_entities || zone?.hidden_entities || zone?.excluded_entities || []).map(String));
    return (zone?.[key] || []).filter(Boolean).filter(entityId => !localHidden.has(String(entityId))).filter(entityId => !isGhostHiddenEntity(entityId));
  }
  function responseOtherEntities(key, domains, selected) {
    const used = new Set(zones().flatMap(z => responseEntityListForZone(z, key)));
    return withChosen(haEntityOptions(domains).filter(e => !used.has(e)), selected, used);
  }
  // Saving reads the tick boxes, so a chosen device needs one even while it is hidden or missing in Home Assistant.
  function withChosen(ids, selected, used = new Set()) {
    const listed = new Set(ids);
    return [...[...selected].filter(id => !listed.has(id) && !used.has(id)), ...ids];
  }

    function haSwitchOn(entityId) { const st = haStates()[entityId]; if (!st) return null; return String(st.state || '').toLowerCase() !== 'off'; }
  function alarmArmed(a) { const on = haSwitchOn(alarmSwitchId(a)); return on === null ? !!a.default_armed : on; }
  function zoneArmed(z) { const on = haSwitchOn(zoneSwitchId(z)); return on === null ? true : on; }

  function zonesForFloor(fid) { const first = floors()[0]?.id; return zones().filter(z => (z.floor_id || first) === fid); }
  function zonesForGroup(gid) { const g = groups().find(x => x.id === gid); if (!g) return []; return (g.zone_ids || []).map(id => zones().find(z => z.id === id)).filter(Boolean); }
  // A group on several floors is a row of its own on each (OW_GroupFloors).
  function groupRowsForFloor(fid) { const first = floors()[0]?.id; return groups().map(g => ({ g: { ...g, id: OW_GroupFloors.ref(home(), g.id, fid) }, zs: zonesForGroup(g.id).filter(z => (z.floor_id || first) === fid) })).filter(x => x.zs.length); }
  function ungroupedZonesForFloor(fid) { const grouped = new Set(groups().flatMap(g => g.zone_ids || [])); return zonesForFloor(fid).filter(z => !grouped.has(z.id)); }

  function ensureDefaults() {
    alarms.forEach(a => {
      delete a.builtin; delete a.locked;   // Home and Away could not be deleted before D-124
      a.id ||= uid();
      a.name ||= a.id;
      const mem = m(a);
      if ((a.role === 'home' || a.role === 'away') && !a.configured && !mem.floor_ids.length && !mem.group_ids.length && !mem.zone_ids.length) mem.zone_ids = allZoneIds();
      a.description = (a.description == null ? '' : String(a.description));
      ensureTriggerFilters(a);
      ensureResponses(a);
    });
  }

  async function loadAlarms() {
    try {
      const r = await fetch(apiPath('ow/alarms') + '?v=' + Date.now(), { cache:'no-store' });
      if (!r.ok) throw new Error(`Overwatch answered ${r.status}`);
      const data = await r.json();
      alarms = Array.isArray(data) ? data : (data.alarms || []);
      loadFailed = false;
    } catch { loadFailed = true; }
    ensureDefaults();
    stored = new Map(alarms.map(a => [a.id, JSON.stringify(a)]));   // filled in the same way each time, so only real changes differ
  }

  async function loadNotifyTargets() {
    const targets = new Set(['notify.notify']);
    try {
      const r = await fetch(apiPath('ow/ha-services?domain=notify') + '&v=' + Date.now(), { cache:'no-store' });
      if (r.ok) {
        const data = await r.json();
        const notifyDomain = Array.isArray(data) ? data.find(d => d.domain === 'notify') : null;
        Object.keys(notifyDomain?.services || {}).forEach(name => targets.add('notify.' + name));
      }
    } catch {}
    notifyTargets.forEach(t => targets.add(t));
    notifyTargets = [...targets].filter(Boolean).sort((a,b)=>a.localeCompare(b,undefined,{sensitivity:'base',numeric:true}));
  }


  // Saving sends the whole list, so it starts from the newest one: this page may have been open for hours, and another
  // dashboard may have changed other alarms since. A list that did not load must not replace the real one.
  async function canSave() {
    await loadAlarms();
    if (loadFailed) window.showToast?.('Could not save: Overwatch cannot be reached.', 'error');
    return !loadFailed;
  }

  async function saveAlarms() {
    ensureDefaults();
    const r = await fetch(apiPath('ow/alarms'), { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(alarms, null, 2) });
    if (!r.ok) throw new Error(`Overwatch answered ${r.status}`);
    const sync = (await r.json().catch(() => null))?.response_sync;
    if (sync && !sync.ok) window.showToast?.('Alarm saved, but Home Assistant did not accept some of its response actions. Save it again to retry.', 'error');
    if (typeof window.scheduleHAReload === 'function') window.scheduleHAReload(250);
    else fetch(apiPath('ow/reload'), { method:'POST' }).catch(() => {});
  }

  // The alarm being edited may have been changed or deleted on another dashboard since its editor opened.
  function mayReplace() {
    if (editingId === 'new' || stored.get(editingId) === storedBefore) return true;
    return confirm(stored.has(editingId)
      ? `${draft.name} was changed on another dashboard after you opened it. Replace those changes with yours?`
      : `${draft.name} was deleted on another dashboard after you opened it. Save it again?`);
  }

  function resolveAlarmZones(a) {
    const covered = OW_AlarmMembers.covered(m(a), home());
    return zones().filter(z => covered.has(z.id));
  }

  function getAlarmEffectiveState(a) {
    const selectedZones = resolveAlarmZones(a);
    const selectedZoneIds = selectedZones.map(z => z.id);
    const suppressedSet = new Set();
    const suppressions = [];

    if (!alarmArmed(a)) {
      return { state:'disarmed', selectedZoneIds, activeZoneIds:[], suppressedZoneIds:[], suppressions:[] };
    }

    selectedZones.forEach(z => {
      if (!zoneArmed(z)) {
        suppressedSet.add(z.id);
        suppressions.push({ zoneId:z.id, reason:'zone_disarmed', source:zoneSwitchId(z), label:z.name || z.id });
      }
    });

    const suppressedZoneIds = [...suppressedSet];
    return {
      state: suppressedZoneIds.length ? 'partial' : 'armed',
      selectedZoneIds,
      activeZoneIds: selectedZoneIds.filter(id => !suppressedSet.has(id)),
      suppressedZoneIds,
      suppressions,
    };
  }

  function statusRank(state) {
    if (state === 'disarmed') return 0;
    if (state === 'partial') return 1;
    if (state === 'armed') return 2;
    return -1;
  }

  function compareNumbers(a, b) { return a === b ? 0 : (a < b ? -1 : 1); }
  function compareNames(a, b) { return String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base', numeric: true }); }

  function sortAlarmsForDisplay(list) {
    const decorated = list.map((alarm, index) => ({ alarm, eff: getAlarmEffectiveState(alarm), index }));
    decorated.sort((a, b) => {
      let result = 0;
      if (sortMode === 'name') {
        result = compareNames(a.alarm.name, b.alarm.name);
      } else if (sortMode === 'active') {
        result = compareNumbers(a.eff.activeZoneIds.length, b.eff.activeZoneIds.length) ||
                 compareNumbers(a.eff.suppressedZoneIds.length, b.eff.suppressedZoneIds.length) ||
                 compareNumbers(a.eff.selectedZoneIds.length, b.eff.selectedZoneIds.length) ||
                 compareNames(a.alarm.name, b.alarm.name);
      } else if (sortMode === 'suppressed') {
        result = compareNumbers(a.eff.suppressedZoneIds.length, b.eff.suppressedZoneIds.length) ||
                 compareNumbers(a.eff.activeZoneIds.length, b.eff.activeZoneIds.length) ||
                 compareNumbers(a.eff.selectedZoneIds.length, b.eff.selectedZoneIds.length) ||
                 compareNames(a.alarm.name, b.alarm.name);
      } else {
        // Status order: Disarmed -> Partial -> Armed.
        // Within each status, larger alarms sort later by active, suppressed, then selected zones.
        result = compareNumbers(statusRank(a.eff.state), statusRank(b.eff.state)) ||
                 compareNumbers(a.eff.activeZoneIds.length, b.eff.activeZoneIds.length) ||
                 compareNumbers(a.eff.suppressedZoneIds.length, b.eff.suppressedZoneIds.length) ||
                 compareNumbers(a.eff.selectedZoneIds.length, b.eff.selectedZoneIds.length) ||
                 compareNames(a.alarm.name, b.alarm.name);
      }
      if (sortReverse) result = -result;
      return result || compareNumbers(a.index, b.index);
    });
    return decorated.map(x => x.alarm);
  }

  function persistSort() {
    try { localStorage.setItem(SORT_KEY, JSON.stringify({ mode: sortMode, reverse: sortReverse })); } catch {}
  }

  function injectStyles() {
    if (document.getElementById('ow-alarms-style')) return;
    const s = document.createElement('style');
    s.id = 'ow-alarms-style';
    s.textContent = `.owa-btn{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);color:#aaa;border-radius:8px;padding:7px 12px;cursor:pointer;font-size:var(--text-small);font-weight:600}.owa-btn.primary{background:#0064d2;color:#fff}.owa-btn:disabled{opacity:.35;cursor:default}.owa-card{display:flex;align-items:flex-start;gap:12px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.08);border-radius:10px;padding:12px;margin:0 0 8px;cursor:pointer}.owa-card:hover{background:rgba(255,255,255,.055)}.owa-input,.owa-select{box-sizing:border-box;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);border-radius:7px;color:#fff;padding:8px 10px;outline:none}.owa-input{width:100%}.owa-select{font-size:var(--text-small);padding:7px 9px}.owa-select option{background:#111;color:#eee}.owa-muted{font-size:var(--text-note);color:#a9adb2}.owa-tree{background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.08);border-radius:10px;padding:8px;max-height:44vh;overflow:auto}.owa-row{display:flex;align-items:center;gap:8px;padding:4px 4px}.owa-row span{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.owa-exp{width:22px;height:22px;border:0;background:transparent;color:#aaa;cursor:pointer}.owa-exp.leaf{visibility:hidden}.owa-pill{font-size:var(--text-note);font-weight:800;letter-spacing:.06em;border-radius:999px;padding:3px 8px;border:1px solid rgba(255,255,255,.12)}.owa-counts{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}.owa-count{font-size:var(--text-note);color:#d8d8d8;background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.075);border-radius:999px;padding:3px 7px}.owa-count.selected{background:rgba(0,122,255,.20);border-color:rgba(0,122,255,.42);color:#b9dcff}.owa-count.active{background:rgba(52,199,89,.20);border-color:rgba(52,199,89,.42);color:#c7f5d3}.owa-count.suppressed{background:rgba(255,149,0,.20);border-color:rgba(255,149,0,.46);color:#ffd49a}.owa-response-tree{background:rgba(255,255,255,.025);border-left:3px solid rgba(52,199,89,.85);border-radius:9px;padding:8px 10px;margin-top:8px}.owa-response-row{display:flex;align-items:center;gap:8px;padding:5px 0}.owa-response-row.depth1{padding-left:18px}.owa-response-row.depth2{padding-left:36px}.owa-response-row.depth3{padding-left:54px}.owa-response-row .tag{font-size:var(--text-note);border-radius:4px;padding:1px 4px;margin-left:4px;background:rgba(0,122,255,.25);color:#87c7ff}.owa-response-row .tag.triggered{background:rgba(255,59,48,.28);color:#ff9d9a}.owa-response-other{margin-top:8px}.owa-entity-list{display:flex;flex-wrap:wrap;gap:6px;margin-top:7px}.owa-entity-pill{display:inline-flex;align-items:center;gap:6px;max-width:100%;font-size:var(--text-note);color:#d6d6d6;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.11);border-radius:999px;padding:4px 8px}.owa-entity-pill button{border:0;background:transparent;color:#aaa;cursor:pointer;padding:0;font-size:var(--text-small)}.owa-warn{margin-top:10px;padding:9px 11px;background:rgba(255,59,48,.10);border:1px solid rgba(255,59,48,.22);border-radius:8px;color:#ff9d9a;font-size:var(--text-note)}.owa-warn b{color:#ff6b6b}
.owa-supp{margin-top:8px;padding:8px 10px;background:rgba(255,149,0,.07);border:1px solid rgba(255,149,0,.16);border-radius:8px;color:#c8a166;font-size:var(--text-note)}.owa-supp ul{margin:5px 0 0 16px;padding:0}.owa-supp li{margin:2px 0}.owa-section{background:rgba(255,255,255,.025);border:1px solid rgba(255,255,255,.07);border-radius:10px;padding:10px;margin-top:12px}.owa-sortbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.owa-sortlabel{font-size:var(--text-note);color:#a9adb2}`;
    s.textContent += `.owa-set-text{margin:6px 0 10px;padding:8px 10px;border-radius:8px;background:rgba(255,255,255,.04);color:#e2e4e6;font-size:var(--text-note);line-height:1.45}.owa-response-action-card.ow-set-card{background:#14202b;border-color:#2f7fc4}.owa-response-action-card{background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.08);border-left:3px solid #32d74b;border-radius:9px;padding:10px 12px;margin:8px 0}.owa-response-action-card.disabled{opacity:.55;border-left-color:#555}.owa-response-action-head{display:flex;align-items:center;gap:8px;margin-bottom:8px}.owa-response-action-head button:first-child{background:none;border:0;color:#32d74b;cursor:pointer;font-size:var(--text-note);font-weight:800;padding:0;text-align:left;flex:1}.owa-response-filter{width:100%;box-sizing:border-box;background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.08);border-radius:7px;color:#eee;padding:7px 9px;font-size:var(--text-small);outline:none;margin-bottom:8px}.owa-devtree{background:rgba(255,255,255,.025);border:1px solid rgba(255,255,255,.07);border-radius:8px;padding:7px;max-height:260px;overflow:auto}.owa-devrow{display:flex;align-items:center;gap:7px;padding:3px 4px;min-height:22px}.owa-devrow label{display:flex;align-items:center;gap:7px;min-width:0;flex:1;cursor:pointer}.owa-devrow span.name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.owa-devexp{width:18px;height:18px;border:0;background:transparent;color:#a9adb2;cursor:pointer;padding:0}.owa-devexp.leaf{visibility:hidden}.owa-other-box{margin-top:8px;border-top:1px solid rgba(255,255,255,.06);padding-top:8px}.owa-response-empty{color:#a9adb2;font-size:var(--text-note);padding:8px 2px}.owa-response-selected-count{font-size:var(--text-note);color:#a9adb2;margin-left:auto}.owa-eff-panel{margin-top:8px;padding:9px 11px;border-radius:8px;font-size:var(--text-note)}.owa-eff-panel.selected{background:rgba(0,122,255,.10);border:1px solid rgba(0,122,255,.24);color:#b9dcff}.owa-eff-panel.active{background:rgba(52,199,89,.10);border:1px solid rgba(52,199,89,.24);color:#c7f5d3}.owa-eff-panel.suppressed{background:rgba(255,149,0,.10);border:1px solid rgba(255,149,0,.24);color:#ffd49a}`;
document.head.appendChild(s);
  }

  function mount() {
    if (panel) return;
    panel = document.createElement('div');
    panel.id = 'owAlarmsPanel';
    panel.style.cssText = 'position:fixed;inset:0;z-index:9600;background:rgba(8,8,10,.98);color:#e0e0e0;font:var(--text-small) var(--font)"Segoe UI",sans-serif;display:flex;flex-direction:column;opacity:0;pointer-events:none;transition:opacity .18s ease;';
    document.body.appendChild(panel);
    // What the editor opens lies over it (styles/10-alarm-manager.css), so Settings that were open before go.
    document.getElementById('settingsPanel')?.classList.remove('open');
    document.body.classList.add('alarms-open');
    injectStyles();
  }

  function isSortControlActive() {
    const activeElement = document.activeElement;
    if (!activeElement || !panel || !panel.contains(activeElement)) return false;
    return !!activeElement.closest('#owaSortMode,#owaSortReverse,.owa-sortbar');
  }

  function startDynamicRefresh() {
    stopDynamicRefresh();
    refreshTimer = setInterval(() => {
      if (!openState || !panel || draft) return;
      if (isSortControlActive()) return;
      renderList(false);
    }, 1000);
  }
  function stopDynamicRefresh() { if (refreshTimer) clearInterval(refreshTimer); refreshTimer = null; }

  async function open() {
    if (!isAdmin()) return;
    mount();
    await Promise.all([loadAlarms(), loadNotifyTargets(), OW_ActionSets.load()]);
    openState = true;
    document.getElementById('alarmsBtn')?.classList.add('active');
    renderList(true);
    startDynamicRefresh();
    requestAnimationFrame(() => { panel.style.opacity = '1'; panel.style.pointerEvents = 'all'; });
  }

  function close() {
    openState = false;
    draft = null;
    editingId = null;
    stopDynamicRefresh();
    document.getElementById('alarmsBtn')?.classList.remove('active');
    if (panel) { panel.style.opacity = '0'; panel.style.pointerEvents = 'none'; setTimeout(() => { panel?.remove(); panel = null; document.body.classList.remove('alarms-open'); }, 180); }
  }

  function toggle() { openState ? close() : open(); }

  function sortLabel() {
    if (sortMode === 'name') return sortReverse ? 'Name Z-A' : 'Name A-Z';
    if (sortMode === 'active') return sortReverse ? 'Most zones on' : 'Fewest zones on';
    if (sortMode === 'suppressed') return sortReverse ? 'Most zones off' : 'Fewest zones off';
    return sortReverse ? 'Armed → Disarmed' : 'Disarmed → Armed';
  }

  function renderList(resetScroll) {
    const listNode = panel?.querySelector('[data-owa-list]');
    const scrollTop = !resetScroll && listNode ? listNode.scrollTop : 0;
    const displayAlarms = sortAlarmsForDisplay(alarms);

    panel.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding:16px 20px 14px;border-bottom:1px solid rgba(255,255,255,.07)">
        <div style="display:flex;align-items:center;gap:12px;min-width:0">
          <span style="font-weight:700;font-size:var(--text-main)">Alarm Manager</span>
          <span class="owa-muted">${alarms.length} alarms</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <div class="owa-sortbar">
            <span class="owa-sortlabel">Sort</span>
            <select id="owaSortMode" class="owa-select" title="Sort alarms">
              <option value="status" ${sortMode === 'status' ? 'selected' : ''}>Status</option>
              <option value="name" ${sortMode === 'name' ? 'selected' : ''}>Name</option>
              <option value="active" ${sortMode === 'active' ? 'selected' : ''}>Zones on</option>
              <option value="suppressed" ${sortMode === 'suppressed' ? 'selected' : ''}>Zones off</option>
            </select>
            <button id="owaSortReverse" class="owa-btn" title="Reverse sort order">${sortReverse ? '↓' : '↑'} ${esc(sortLabel())}</button>
          </div>
          <button id="owaNew" class="owa-btn primary">+ New</button>
          <button id="owaClose" class="owa-btn">Close</button>
        </div>
      </div>
      <div data-owa-list style="flex:1;overflow:auto;padding:14px 20px 20px">${displayAlarms.map(cardHtml).join('') || '<div class="owa-muted">No alarms. Press "+ New" to make one.</div>'}</div>`;

    panel.querySelector('#owaClose').onclick = close;
    panel.querySelector('#owaSortMode').onchange = e => { sortMode = e.target.value; persistSort(); renderList(true); };
    panel.querySelector('#owaSortReverse').onclick = () => { sortReverse = !sortReverse; persistSort(); renderList(false); };
    panel.querySelector('#owaNew').onclick = () => { editingId = 'new'; draft = { id:uid(), name:'', description:'', role:'custom', default_armed:false, configured:true, trigger_filters: defaultTriggerFilters(), members:{ floor_ids:[], group_ids:[], zone_ids:[] } }; startEditing(); };
    panel.querySelectorAll('[data-edit]').forEach(el => el.onclick = () => { const a = alarms.find(x => x.id === el.dataset.edit); if (!a) return; editingId = a.id; draft = JSON.parse(JSON.stringify(a)); startEditing(); });
    panel.querySelectorAll('.owa-card .zone-toggle-switch').forEach(el => { el.onclick = e => e.stopPropagation(); });
    panel.querySelectorAll('[data-toggle]').forEach(btn => btn.onchange = () => { const a = alarms.find(x => x.id === btn.dataset.toggle); if (!a || !canToggle()) return; const done = alarmArmed(a) ? disarmAlarm(a) : armAlarmChecked(a); done.then(() => setTimeout(() => renderList(false), 250)); });
    panel.querySelectorAll('[data-delete]').forEach(btn => btn.onclick = async e => { e.stopPropagation(); const a = alarms.find(x => x.id === btn.dataset.delete); if (!a) return; if (!confirm(`Delete ${a.name}?`) || !await canSave()) return; const before = alarms; btn.disabled = true; btn.textContent = '…'; alarms = alarms.filter(x => x.id !== a.id); try { await saveAlarms(); } catch (err) { alarms = before; window.showToast?.(`Could not delete the alarm: ${err.message}`, 'error'); } renderList(true); });
    const list = panel.querySelector('[data-owa-list]');
    if (list && !resetScroll) list.scrollTop = scrollTop;
  }

  const STATE_LOOK = { armed: ['Armed', '#ff6b61'], partial: ['Partial', '#ff9f0a'], disarmed: ['Disarmed', '#32d74b'] };
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  function cardHtml(a) {
    const eff = getAlarmEffectiveState(a);
    const [label, colour] = STATE_LOOK[eff.state];
    const total = eff.selectedZoneIds.length;
    const off = eff.suppressions.map(s => s.label);
    const detail = off.length
      ? `${plural(off.length, 'zone')} off: ${off.slice(0, 3).join(', ')}${off.length > 3 ? ` and ${off.length - 3} more` : ''}`
      : plural(total, 'zone');
    const id = esc(a.id), name = esc(a.name);
    return `<div class="owa-card" data-edit="${id}">
      <button type="button" class="owa-card-name"><b>${name}</b><span class="owa-muted">${esc(detail)}</span></button>
      <span class="ow-alarm-state" style="color:${colour}">${label}</span>
      <label class="zone-toggle-switch"><input type="checkbox" data-toggle="${id}" aria-label="Arm ${name}" ${alarmArmed(a) ? 'checked' : ''} ${canToggle() ? '' : 'disabled'}><span class="zone-toggle-track"></span></label>
      <button class="owa-btn" data-delete="${id}" aria-label="Delete ${name}">🗑</button>
    </div>`;
  }

  // An existing alarm starts with every section closed, so the summaries give the overview; a new one with what it needs first.
  let openSections = new Set();
  let editorTab = 'armed';   // the open tab of "Reacts to"
  let glanceKind = '';       // the kind of detection shown in "When this alarm is armed"
  let draftBefore = '';
  function startEditing() {
    pickSetFor = null;
    openSections = new Set(editingId === 'new' ? ['details', 'where', 'what'] : []);
    editorTab = 'armed';
    glanceKind = '';
    expanded.floors.clear();
    expanded.groups.clear();
    m(draft);
    draft.responses = OW_AlarmActions.join(ensureResponses(draft));   // one list while editing (D-127)
    ensureTriggerFilters(draft);
    draft.description ||= '';
    OW_AlarmReactEditor.prepare(draft);
    draftBefore = JSON.stringify(draft);
    storedBefore = stored.get(editingId);
    renderEditor();
  }

  const secondsText = s => OW_AlarmGlance.time(s);
  const lower = text => text.replace(/^./, c => c.toLowerCase());
  const editedActions = () => draft.responses.shared.actions;
  const zoneName = id => zones().find(z => z.id === id)?.name || 'a zone that is gone';
  const zoneNames = a => (a.zone_ids.length > 3 ? `${a.zone_ids.length} zones` : a.zone_ids.map(zoneName).join(', ').replace(/, ([^,]*)$/, ' and $1'));
  function actionName(a) {
    const one = a.entities.length === 1 && !a.auto_zones && (haStates()[a.entities[0]]?.attributes?.friendly_name || a.entities[0]);
    if (a.type === 'set') return OW_ActionSets.useName(a);
    if (a.type === 'notify') return `${plural(a.targets.length, 'person').replace('persons', 'people')} notified`;
    const word = { light: 'light', siren: 'siren', script: 'HA script', automation: 'HA automation' }[a.type] || 'action';
    return one || (a.auto_zones ? `${word}s of ${a.only_detected ? 'the zone with the detection' : OW_AlarmActions.isLimited(a) ? zoneNames(a) : 'all its zones'}${a.entities.length ? ` and ${a.entities.length} more` : ''}` : plural(a.entities.length, word));
  }
  const doingName = a => `${['script', 'automation'].includes(a.type) ? 'runs ' : ''}${actionName(a)}${{ light: ' on', siren: a.entities.length === 1 && !a.auto_zones ? ' sounds' : ' sound' }[a.type] || ''}`;
  function glanceHtml() {
    const g = OW_AlarmGlance.glance(draft, glanceKind, { nameOf: doingName, skips: instantIds().length > 0 });
    return `<b>When this alarm is armed</b>
      ${g.kinds.length > 1 ? `<div class="owa-glance-kinds" role="group" aria-label="Show for">${g.kinds.map(([id, name]) => `<button type="button" data-glance="${id}" aria-pressed="${id === g.kind}">${esc(name)}</button>`).join('')}</div>` : ''}
      ${g.steps.length ? `<ol>${g.steps.map(x => `<li${x.triggered ? ' class="triggered"' : ''}>${esc(x.text)}</li>`).join('')}</ol>` : ''}<p>${esc(g.total)}</p>`;
  }
  // What each section says about itself beside its title.
  const SECTION_SUMMARY = {
    zones() {
      const count = plural(resolveAlarmZones(draft).length, 'zone'), mem = m(draft);
      if (draft.role === 'away' || OW_AlarmMembers.isAll(mem)) return `Everywhere (${plural(zones().length, 'zone')})`;
      const named = (list, ids) => ids.map(id => list.find(x => x.id === id)?.name);
      const names = [...named(floors(), mem.floor_ids), ...mem.group_ids.map(id => OW_GroupFloors.name(home(), id)), ...named(zones(), mem.zone_ids)].filter(Boolean);
      return names.length ? `${count}: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}` : 'None chosen yet';
    },
    details: () => [draft.name.trim() || 'No name yet', draft.description].filter(Boolean).join(', '),
    where: () => SECTION_SUMMARY.zones(),
    what: () => `${OW_AlarmReactEditor.summary(draft)}. Must last: ${lower(OW_AlarmTimesEditor.summary(draft))}. Entry delay: ${draft.entry_delay_s ? secondsText(draft.entry_delay_s) : 'none'}`,
    filters: () => OW_AlarmReactEditor.summary(draft),
    lasts: () => `${OW_AlarmTimesEditor.summary(draft)}. Smoke and gas at once`,
    timing: () => `${draft.entry_delay_s ? `Entry ${secondsText(draft.entry_delay_s)}` : 'No entry delay'}. ${draft.triggered_for_s ? `Stays Triggered ${secondsText(draft.triggered_for_s)}` : 'Triggered until it clears'}`,
    detections: () => OW_AlarmReactEditor.reportsSummary(draft),
    alerts: () => `When triggered: ${lower(SECTION_SUMMARY.alert())}. After the triggered event: ${lower(SECTION_SUMMARY.report())}. Set to Report: ${lower(SECTION_SUMMARY.detections())}`,
    autoarm: () => `${draft.zones_arm === false ? '' : 'Arms when all its zones are on. '}By itself: ${lower(SECTION_SUMMARY.auto())}. When someone goes out: ${lower(SECTION_SUMMARY.pause())}. When someone is let in: ${lower(SECTION_SUMMARY.letin())}`,
    byhand: () => `${draft.leaving_delay_s ? `${secondsText(draft.leaving_delay_s)} to get out` : 'No time to get out'}. ${draft.ask_pin ? 'PIN to disarm' : 'No PIN'}. Disarming: ${lower(SECTION_SUMMARY.disarmzones())}. Disarm for: ${SECTION_SUMMARY.timer()}`,
    leaving: () => draft.leaving_delay_s ? secondsText(draft.leaving_delay_s) : 'None',
    auto: () => OW_AlarmAutoEditor.summary(draft),
    pause: () => OW_AlarmPauseEditor.summary(draft, haStates()),
    letin: () => OW_AlarmLetInEditor.summary(draft),
    report: () => OW_AlarmReportEditor.summary(draft),
    pin: () => draft.ask_pin ? 'Asked for when disarming on a dashboard' : 'Not asked for',
    timer: () => (draft.timer_steps?.length ? draft.timer_steps : [15, 30, 60]).map(n => `+${n}`).join(', ') + ' min',
    disarmzones() {
      const zonesAre = level => level === 'zones_on' ? 'stay on' : 'turn off';
      return draft.disarm_to === draft.timer_disarm ? `Zones ${zonesAre(draft.disarm_to)}` : `Zones ${zonesAre(draft.disarm_to)}. For a while: ${zonesAre(draft.timer_disarm)}`;
    },
    alert: () => OW_AlarmAlertEditor.summary(draft),
    actions() {
      const names = editedActions().map(a => `${actionName(a)}${a.scopes.length ? '' : ' (never runs)'}`);
      return names.length ? `${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}` : 'None';
    },
    arm: () => draft.zones_arm === false ? 'No' : 'Yes',
  };
  // The three situations of "Reacts to" (D-099).
  const TABS = [['armed', 'Armed, zone on'], ['disarmed', 'Disarmed, zone on'], ['off', 'Zone off']];
  const tabsHtml = () => `<div class="owa-tabs" role="tablist" aria-label="Situation">${TABS.map(([id, name]) =>
    `<button type="button" role="tab" data-owa-tab="${id}" aria-selected="${editorTab === id}">${name}</button>`).join('')}</div>`;
  function showTab(id) {
    editorTab = id;
    panel.querySelector('.owa-tabbed').dataset.tab = id;
    panel.querySelectorAll('[data-owa-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.owaTab === id));
    updateSummaries();
  }
  const wholeHomeHtml = () => `<div class="owa-whole">
      <span class="owa-muted">For the whole home, not only this alarm:</span>
      <button type="button" class="owa-btn" data-owa-whole="reports">Report settings</button>
      <button type="button" class="owa-btn" data-owa-whole="settings">People and PINs</button>
      <button type="button" class="owa-btn" data-owa-whole="history">How long reports are kept</button>
    </div>`;
  // Whether its zones stay on when the alarm is disarmed (D-114, D-131).
  const disarmChoiceHtml = (name, title, chosen) => `<div class="owa-field"><span>${title}</span>
            <label class="owa-row"><input type="radio" name="${name}" value="zones_off" ${chosen === 'zones_on' ? '' : 'checked'}><span>Disarm and turn its zones off</span></label>
            <label class="owa-row"><input type="radio" name="${name}" value="zones_on" ${chosen === 'zones_on' ? 'checked' : ''}><span>Disarm and leave its zones on</span></label></div>`;
  const sectionHtml = (id, title, body) => `
    <details class="owa-part" data-part="${id}" ${openSections.has(id) ? 'open' : ''}>
      <summary><span class="owa-part-name"><b>${title}</b><span data-part-summary="${id}"></span></span></summary>
      <div class="owa-part-body">${body}</div>
    </details>`;
  // The editor is a flow of seven sections (D-127). `always` stays in sight when the section is closed.
  const FLOW = ['details', 'where', 'what', 'actions', 'alerts', 'autoarm', 'byhand'];
  const stepHtml = (id, title, body, always = '') => `${id === FLOW[0] ? '' : '<div class="owa-flow-arrow" aria-hidden="true"></div>'}
    <section class="owa-flow"><details data-part="${id}" ${openSections.has(id) ? 'open' : ''}>
      <summary><i aria-hidden="true">${FLOW.indexOf(id) + 1}</i><span class="owa-part-name"><b role="heading" aria-level="2">${title}</b><span data-part-summary="${id}"></span></span></summary>
      <div class="owa-flow-body">${body}</div>
    </details>${always}</section>`;
  function updateSummaries() {
    panel?.querySelectorAll('[data-part-summary]').forEach(el => { el.textContent = SECTION_SUMMARY[el.dataset.partSummary](); });
    const glance = panel?.querySelector('#owaGlance'), html = glance && glanceHtml();
    if (glance && glance.dataset.html !== html) {
      const had = glance.contains(document.activeElement);
      glance.innerHTML = glance.dataset.html = html;
      if (had) glance.querySelector('[aria-pressed="true"]')?.focus();
    }
    const notes = panel?.querySelector('[data-action-notes]');
    if (notes) notes.innerHTML = actionNotes();
    const all = panel?.querySelector('#owaAll');
    if (all) all.textContent = FLOW.every(id => openSections.has(id)) ? 'Close all' : 'Open all';
  }
  function openOrCloseAll() {
    const open = !FLOW.every(id => openSections.has(id));
    FLOW.forEach(id => { open ? openSections.add(id) : openSections.delete(id); panel.querySelector(`[data-part="${id}"]`).open = open; });
    updateSummaries();
  }

  function leaveEditor() {
    readResponseDraft();
    if (JSON.stringify(draft) !== draftBefore && !confirm('Leave without saving your changes?')) return;
    draft = null;
    editingId = null;
    renderList(true);
    startDynamicRefresh();
  }

  // Entry delay, instant zones and how long the alarm stays Triggered (D-044). 0 means none. The leaving delay is for people only (D-045).
  function timingHtml() {
    const { line, html } = OW_Stepper;
    return `${line('Entry delay', 'Time to disarm. It starts once the detection has lasted long enough.', html({ label: 'Entry delay', value: draft.entry_delay_s || 0, max: 600, attrs: 'id="owaEntry"' }))}
      ${line('Stay Triggered', 'How long after the last detection. 0 is until everything is clear.', html({ label: 'Stay Triggered', value: (draft.triggered_for_s || 0) / 60, unit: 'minutes', max: 1440, step: 'any', attrs: 'id="owaHold"' }))}
      <details id="owaInstant" style="margin-top:8px"><summary class="owa-muted" style="cursor:pointer">Zones that skip the entry delay (<span id="owaInstantCount">${instantIds().length}</span>)</summary><div class="owa-tree" style="margin-top:6px"></div></details>`;
  }
  const leavingHtml = () => OW_Stepper.line('Leaving delay', 'Time to get out after someone arms it. Automations arm at once.', OW_Stepper.html({ label: 'Leaving delay', value: draft.leaving_delay_s || 0, max: 600, attrs: 'id="owaLeaving"' }));
  const instantIds = () => { const own = new Set(resolveAlarmZones(draft).map(z => z.id)); return (draft.instant_zone_ids || []).filter(id => own.has(id)); };
  function wireTiming() {
    const number = (id, key, scale, max) => { panel.querySelector(id).oninput = e => { draft[key] = Math.round(Math.min(Math.max(Number(e.target.value) || 0, 0), max) * scale); }; };
    number('#owaLeaving', 'leaving_delay_s', 1, 600);
    number('#owaEntry', 'entry_delay_s', 1, 600);
    number('#owaHold', 'triggered_for_s', 60, 1440);
    const box = panel.querySelector('#owaInstant');
    // Filled in on opening, so it follows the zones ticked below.
    box.ontoggle = () => {
      if (!box.open) return;
      const chosen = new Set(instantIds());
      const own = resolveAlarmZones(draft).sort((a, b) => compareNames(a.name, b.name));
      box.querySelector('.owa-tree').innerHTML = own.map(z => `<label class="owa-row"><input type="checkbox" value="${esc(z.id)}" ${chosen.has(z.id) ? 'checked' : ''}><span>${esc(z.name || z.id)}</span></label>`).join('') || '<div class="owa-muted">Choose the alarm\'s zones first.</div>';
    };
    box.onchange = () => {
      draft.instant_zone_ids = [...box.querySelectorAll('input:checked')].map(cb => cb.value);
      panel.querySelector('#owaInstantCount').textContent = draft.instant_zone_ids.length;
    };
  }

  function renderEditor() {
    stopDynamicRefresh();
    ensureResponses(draft);
    ensureTriggerFilters(draft);
    panel.innerHTML = `
      <div class="owa-editor-head">
        <b>${editingId === 'new' ? 'New alarm' : 'Edit alarm'}</b>
        <div><button id="owaAll" class="owa-btn">Open all</button><button id="owaSave" class="owa-btn primary">Save</button><button id="owaBack" class="owa-btn">Back</button></div>
      </div>
      <div id="owaEditorBody"><div class="owa-editor">
        ${stepHtml('details', 'Details', `<div class="owa-plain"><label class="owa-field"><span>Name</span><input id="owaName" class="owa-input" placeholder="Front Yard" value="${esc(draft.name)}"></label>
          <label class="owa-field"><span>Description</span><textarea id="owaDesc" class="owa-input" rows="2" placeholder="Optional">${esc(draft.description)}</textarea></label>
          <p class="owa-muted">In Home Assistant: <span id="owaEntity">${esc(alarmSwitchId(draft))}</span>. It follows the alarm's name.</p></div>`, '<div id="owaGlance"></div>')}
        ${stepHtml('where', 'Where', `<div class="owa-plain">${(draft.role === 'away'
          ? '<p class="owa-muted">This alarm always covers every zone, including zones added later.</p>'
          : '<p class="owa-muted">Tick a floor or group to include zones added to it later. Tick zones one by one to choose only those.</p><div id="owaTree" class="owa-tree"></div>')}</div>`)}
        ${stepHtml('what', 'What', `
        ${sectionHtml('filters', 'Reacts to', `<div class="owa-tabbed" data-tab="${editorTab}">${tabsHtml()}${OW_AlarmReactEditor.html()}</div>`)}
        ${sectionHtml('lasts', 'How long a detection must last', OW_AlarmTimesEditor.html(draft))}
        ${sectionHtml('timing', 'Delays', timingHtml())}`)}
        ${stepHtml('actions', 'Actions', `<div class="owa-plain">${responseProfileHtml()}</div>`)}
        ${stepHtml('alerts', 'Alerts', `
        ${sectionHtml('alert', 'When it is triggered', OW_AlarmAlertEditor.html())}
        ${sectionHtml('report', 'After the triggered event', OW_AlarmReportEditor.html(draft))}
        ${sectionHtml('detections', 'For what is set to Report', OW_AlarmReactEditor.reportsHtml())}`)}
        ${stepHtml('autoarm', 'Automatic arming', `
        ${sectionHtml('arm', 'Arm when all its zones are turned on', `<label class="owa-row"><input type="checkbox" id="owaZonesArm" ${draft.zones_arm === false ? '' : 'checked'}><span style="white-space:normal">Arm this alarm when all its zones are turned on</span></label>
          <p class="owa-muted">Untick it to have the zones on while the alarm is Disarmed. Then the alarm is Armed only when you or an automation arm it, not by turning on zones or arming another alarm.</p>`)}
        ${sectionHtml('auto', 'Arms and disarms by itself', OW_AlarmAutoEditor.html())}
        ${sectionHtml('pause', 'Disarm when someone goes out', OW_AlarmPauseEditor.html(draft, alarms))}
        ${sectionHtml('letin', 'Disarm when someone is let in', OW_AlarmLetInEditor.html(draft))}`)}
        ${stepHtml('byhand', 'Arming and disarming by hand', `
        ${sectionHtml('leaving', 'Time to get out', leavingHtml())}
        ${sectionHtml('pin', 'PIN to disarm', `<label class="owa-row"><input type="checkbox" id="owaAskPin" ${draft.ask_pin ? 'checked' : ''}><span>Ask for a PIN to disarm this alarm on a dashboard</span></label>
          <p class="owa-muted">Also for turning off its zones while the alarm is Armed, and for "Disarm for". Add people and their PINs in Settings, Alarm tab. Until someone has a PIN, none is asked for. Automations and Home Assistant never need one.</p>`)}
        ${sectionHtml('disarmzones', 'What disarming does to its zones', `${disarmChoiceHtml('owaDisarmTo', 'When you press Disarm', draft.disarm_to)}
          <p class="owa-muted">For the switch or Disarm button of this alarm on a dashboard, and Disarm on a phone alert. The buttons "Disarmed, zones on" and "Disarmed, zones off" always do what they say. Home Assistant's own alarm panel, and automations that disarm the alarm, turn its zones off.</p>
          ${disarmChoiceHtml('owaTimerDisarm', 'When it is disarmed for a while', draft.timer_disarm)}
          <p class="owa-muted">For the plus buttons under "Disarm for", here and on the Home Assistant card, a phone alert, "Disarm when someone goes out" and "Disarm when someone is let in". A Home Assistant card can have its own choice, which then counts for that card only. When the time is up the alarm arms again as it was.</p>
          <p class="owa-muted">With zones on, every zone of the alarm is on, also one that was off before.</p>`)}
        ${sectionHtml('timer', 'Plus buttons for "Disarm for"', `<label class="owa-field"><span>Minutes on the plus buttons, up to six</span><input id="owaTimerSteps" class="owa-input" inputmode="numeric" placeholder="15, 30, 60" value="${esc((draft.timer_steps || []).join(', '))}"></label>`)}`)}
        ${wholeHomeHtml()}
      </div></div>`;
    panel.querySelectorAll('[data-part]').forEach(el => { el.ontoggle = () => el.open ? openSections.add(el.dataset.part) : openSections.delete(el.dataset.part); });
    // Any change in a field, box or button can change a summary; the handlers below run first.
    const body = panel.querySelector('#owaEditorBody');
    ['input', 'change', 'click'].forEach(type => body.addEventListener(type, () => setTimeout(() => draft && updateSummaries())));
    OW_Stepper.wire(body);
    panel.querySelector('#owaGlance').onclick = e => { const kind = e.target.closest('[data-glance]')?.dataset.glance; if (kind) glanceKind = kind; };
    panel.querySelector('#owaAll').onclick = openOrCloseAll;
    updateSummaries();
    panel.querySelector('#owaBack').onclick = leaveEditor;
    panel.querySelectorAll('[data-owa-tab]').forEach(b => { b.onclick = () => showTab(b.dataset.owaTab); });
    panel.querySelector('.owa-tabs').onkeydown = e => {   // arrow keys move between the tabs, as in any tab list
      const i = TABS.findIndex(([id]) => id === editorTab), step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      showTab(TABS[(i + step + TABS.length) % TABS.length][0]);
      panel.querySelector(`[data-owa-tab="${editorTab}"]`).focus();
    };
    const whole = { reports: () => openReports(), settings: () => openSettings('alarm'), history: () => openHistory('', false, true) };
    panel.querySelectorAll('[data-owa-whole]').forEach(b => { b.onclick = () => whole[b.dataset.owaWhole](); });
    panel.querySelector('#owaName').oninput = e => { draft.name = e.target.value; panel.querySelector('#owaEntity').textContent = alarmSwitchId(draft); };
    panel.querySelector('#owaDesc').oninput = e => { draft.description = e.target.value; };
    // Amounts for the plus buttons on this alarm's timer; empty means 15, 30 and 60.
    panel.querySelector('#owaTimerSteps').oninput = e => { draft.timer_steps = (e.target.value.match(/\d+/g) || []).map(Number).filter(n => n > 0 && n <= 1440).slice(0, 6); };
    // How disarming leaves the zones (#222, D-131). Turning them off, as before, is the default and is not stored.
    [['owaDisarmTo', 'disarm_to'], ['owaTimerDisarm', 'timer_disarm']].forEach(([name, field]) => panel.querySelectorAll(`[name=${name}]`).forEach(r => { r.onchange = () => { if (r.value === 'zones_on') draft[field] = 'zones_on'; else delete draft[field]; }; }));
    panel.querySelector('#owaAskPin').onchange = e => { draft.ask_pin = e.target.checked; };
    panel.querySelector('#owaZonesArm').onchange = e => { draft.zones_arm = e.target.checked; };
    wireTiming();
    OW_AlarmTimesEditor.wire(panel.querySelector('[data-part=lasts]'), draft, () => resolveAlarmZones(draft).map(z => z.id));
    OW_AlarmAutoEditor.wire(panel.querySelector('[data-part=auto]'), draft, () => resolveAlarmZones(draft), haStates());
    OW_AlarmPauseEditor.wire(panel.querySelector('[data-part=pause]'), draft, haStates());
    OW_AlarmLetInEditor.wire(panel.querySelector('[data-part=letin]'), draft, () => draft && updateSummaries());
    OW_AlarmAlertEditor.wire(panel.querySelector('[data-part=alert]'), draft, () => resolveAlarmZones(draft).map(z => z.id));
    OW_AlarmReportEditor.wire(panel.querySelector('[data-part=report]'), draft);
    const tree = panel.querySelector('#owaTree');
    if (tree) renderTree(tree);
    wireResponseControls();
    wireSets();
    OW_AlarmReactEditor.wire(panel, draft, haStates(), () => resolveAlarmZones(draft).length);
    panel.querySelector('#owaSave').onclick = async e => {
      const btn = e.currentTarget;
      if (!(draft.name || '').trim()) { window.showToast?.('Give the alarm a name first.', 'error'); panel.querySelector('[data-part=details]').open = true; panel.querySelector('#owaName').focus(); return; }
      draft.configured = true;
      readResponseDraft();
      draft.description = String(draft.description || '').trim();
      ensureTriggerFilters(draft);
      if (draft.role === 'away') draft.members = { floor_ids:[], group_ids:[], zone_ids:['*'] };
      if (!await canSave() || !mayReplace()) return;
      const before = alarms, saved = { ...draft, responses:OW_AlarmActions.split(draft.responses) };
      alarms = !alarms.some(a => a.id === editingId) ? [...alarms, saved] : alarms.map(a => a.id === editingId ? saved : a);
      // Nothing may change under the save, and a second press must not add the alarm twice.
      panel.inert = true;
      btn.disabled = true;
      btn.textContent = 'Saving…';
      try {
        await saveAlarms();
      } catch (err) {
        alarms = before;
        btn.disabled = false;
        btn.textContent = 'Save';
        window.showToast?.(`Could not save the alarm: ${err.message}`, 'error');
        return;
      } finally {
        panel.inert = false;
      }
      window.showToast?.('Alarm saved ✓', 'ok');
      await loadAlarms();
      window.loadAlarmRows?.();
      draft = null;
      editingId = null;
      renderList(true);
      startDynamicRefresh();
    };
  }

  function responseActionMeta() {
    return {
      light:{ label:'Light', plural:'lights', deviceKey:'lights', kind:'tree', domains:['light','switch'], colour:'#32d74b', defaultClear:'none', verb:'Turn ON' },
      siren:{ label:'Siren', plural:'sirens', deviceKey:'sirens', kind:'tree', domains:['siren','switch'], colour:'#ff3b30', defaultClear:'when_alarm_clears_or_disarmed', verb:'Sound' },
      notify:{ label:'Notify', plural:'recipients', kind:'notify', domains:['notify'], colour:'#4db8ff', defaultClear:'none', verb:'Notify' },
      script:{ label:'HA Script', plural:'HA scripts', kind:'search', domains:['script'], colour:'#bf5af2', defaultClear:'none', verb:'Run' },
      automation:{ label:'HA Automation', plural:'HA automations', kind:'search', domains:['automation'], colour:'#ff9500', defaultClear:'none', verb:'Trigger' },
      set:{ label:'Action set', colour:'#6bb5ea', verb:'Start' },
    };
  }
  function responseOffVerb(type) { return type === 'siren' ? 'Silence' : 'Turn OFF'; }
  function responseActionById(scope, id) { return (ensureResponses(draft)[scope]?.actions || []).find(a => a.id === id); }
  // The toggle or sensor an action depends on; drawn only when that is chosen, because the list can be long.
  function mountConditionPicker(base) {
    const host = panel.querySelector(`[data-response-condition-entity="${CSS.escape(base)}"]`);
    if (panel.querySelector(`[data-response-condition-mode="${CSS.escape(base)}"]`)?.value !== 'entity' || !host || host.firstChild) return;
    OW_OnOffPicker.mount(host, { entity: host.dataset.entity, state: host.dataset.state, ids: haEntityOptions(OW_OnOffPicker.DOMAINS), states: haStates(), changed: () => { readResponseDraft(); updateResponseCardState(base); } });
  }
  function responseActionConfigured(a) { return !!(a.type === 'set' || a.enabled || a.auto_zones || (a.entities||[]).length || (a.targets||[]).length || a.title || a.message || (a.clear_mode && a.clear_mode !== 'none')); }
  function responseActionCountText(a) { const count = (a.entities||[]).length + (a.targets||[]).length + (a.auto_zones ? 1 : 0); return count ? `${count} configured` : 'not configured'; }
  // A siren's wait is only for the alarm clearing: disarming silences it at once.
  const overPhrase = a => OW_AlarmActions.over(a.scopes, OW_AlarmActions.where(a), OW_AlarmActions.endsAlone(a));
  const inArmed = a => a.scopes.includes('triggered_armed');
  const whileArmed = a => inArmed(a) || a.scopes.includes(OW_AlarmActions.QUIET);
  const soundsAgain = a => a.type === 'siren' && a.repeat_s > 0 && inArmed(a);
  function clearModePhrase(mode, a) { if (mode === 'when_alarm_clears' || (a.type === 'siren' && mode === 'when_alarm_clears_or_disarmed')) return overPhrase(a); if (mode === 'when_alarm_disarmed') return 'the alarm is disarmed'; if (mode === 'when_alarm_clears_or_disarmed') return `${overPhrase(a)}, or it is disarmed`; return 'the selected condition'; }
  function actionTargetPhrase(a) {
    if (a.type === 'notify') return `${(a.targets||[]).length || 'selected'} recipient${(a.targets||[]).length === 1 ? '' : 's'}`;
    return actionName(a);
  }
  // "Also turn off when Only run ends" (D-100): lights only, with both a limit and a way to turn off.
  const canEndWithLimit = a => a.type === 'light' && (a.condition_mode || 'always') !== 'always' && !!a.clear_mode && a.clear_mode !== 'none';
  const canMaintain = a => a.type === 'light' && !!a.clear_mode && a.clear_mode !== 'none';
  function responseActionSummary(a) {
    if (!a.scopes.length) return 'This action never runs, because no situation is ticked.';
    const meta = responseActionMeta()[a.type] || responseActionMeta().light;
    const run = durationWords(a.trigger_for || '00:00:00');
    const target = actionTargetPhrase(a);
    let sentence = a.type === 'set' ? `${OW_ActionSets.useText(a)}. Starts ${run} when ${OW_AlarmActions.when(a.scopes)}` : `${meta.verb} ${target} ${run} when ${OW_AlarmActions.when(a.scopes)}`;
    if (OW_AlarmActions.isLimited(a) && (OW_AlarmActions.isPerZone(a) || !a.auto_zones)) sentence += ` (only for ${zoneNames(a)})`;
    if (a.condition_mode === 'night') sentence += ', but only at night between sunset and sunrise';
    if (a.condition_mode === 'time') sentence += `, but only between ${a.time_after || '00:00'} and ${a.time_before || '23:59'}`;
    if (a.condition_mode === 'entity') sentence += `, ${a.condition_entity ? 'but ' : ''}${OW_OnOffPicker.text(haStates(), a.condition_entity, a.condition_state)}`;
    if (soundsAgain(a)) sentence += `. Once the alarm is triggered they sound again every ${secondsText(a.repeat_s)} until it is disarmed`;
    if ((a.type === 'light' || a.type === 'siren') && a.clear_mode && a.clear_mode !== 'none' && !(soundsAgain(a) && a.scopes.length === 1)) sentence += `${soundsAgain(a) ? `. Otherwise ${responseOffVerb(a.type)}` : ` and ${responseOffVerb(a.type)}`} ${waitWords(a) ? `${waitWords(a)} after` : 'as soon as'} ${clearModePhrase(a.clear_mode, a)}`;
    if (a.off_when_limit_ends && canEndWithLimit(a)) sentence += ', or at once when "Only run" ends';
    if (a.maintain_state && canMaintain(a)) sentence += '. Until then, if something else turns them off, they come back on within 20 seconds';
    if (a.type === 'siren') sentence += '. Disarming silences it at once';
    return sentence + '.';
  }
  function addResponseAction(scope, type) { readResponseDraft(); const r = ensureResponses(draft); const meta = responseActionMeta()[type]; r[scope].actions.push(normaliseResponseAction({ id:uid(), type, enabled:true, trigger_for:'00:00:00', clear_mode:meta?.defaultClear || 'none', clear_for:'00:00:00', condition_mode:'always', scopes:['triggered_armed'] }, type)); renderEditorPreserveScroll(); }
  function removeResponseAction(scope, id) { readResponseDraft(); const r = ensureResponses(draft); r[scope].actions = (r[scope].actions || []).filter(a => a.id !== id); renderEditorPreserveScroll(); }
  // An action set (D-082) used by this alarm: when it starts and when it is over. What it does is in the set.
  function setUseCardHtml(scope, action) {
    const base = `${scope}.${action.id}`, { colour } = responseActionMeta().set, collapsed = sessionStorage.getItem('owa_resp_step_' + action.id) === '1';
    const over = [['when_alarm_clears_or_disarmed', `${overPhrase(action).replace(/^./, c => c.toUpperCase())}, or it is disarmed`], ...(whileArmed(action) ? [['when_alarm_disarmed', 'Alarm is disarmed']] : []), ['none', 'Never: leave everything on']];
    return `<div class="owa-response-action-card ow-set-card" data-response-action-card="${base}"><div class="owa-response-action-head"><button data-response-step-collapse="${esc(action.id)}" style="color:${colour}">${collapsed ? '▶' : '▼'} Action set: ${esc(OW_ActionSets.useName(action))}</button>${OW_ActionSets.exists(action) ? `<button class="owa-btn" data-response-set-edit="${base}">${action.own ? 'Edit copy' : 'Edit set'}</button>` : ''}<button class="owa-btn" data-response-remove-action="${base}">Remove</button></div>
      <div class="owa-set-text" data-response-card-summary="${base}">${esc(responseActionSummary(action))}</div>${collapsed ? '' : `<div>${situationsHtml(scope, action)}${responseDelayHtml(scope, action)}${responsePreconditionHtml(scope, action)}
      <div style="display:${OW_ActionSets.undoes(action) ? '' : 'none'}"><label class="owa-muted">It is over when</label><select class="owa-select" data-response-clear-mode="${base}" style="width:100%;margin:5px 0 8px">${over.map(([value, text]) => `<option value="${value}" ${action.clear_mode === value ? 'selected' : ''}>${text}</option>`).join('')}</select></div>
      <div class="owa-muted">${esc(OW_ActionSets.useUndoText(action))}</div></div>`}</div>`;
  }
  let pickSetFor = null;   // the part whose list of action sets is open
  function setPickerHtml(scope, actions) {
    if (pickSetFor !== scope) return '';
    return OW_ActionSets.pickerHtml(actions.filter(a => a.type === 'set').map(a => a.set_id), actions.some(OW_AlarmSetSteps.canMove) && "Make a set from this alarm's own actions");
  }
  function wireSets() {
    const actions = scope => ensureResponses(draft)[scope].actions;
    const use = (set, start = {}) => normaliseResponseAction({ clear_mode:'when_alarm_clears_or_disarmed', scopes:['triggered_armed'], ...start, id:uid(), type:'set', set_id:set.id, enabled:true });
    const show = scope => { pickSetFor = scope; renderEditorPreserveScroll(); };
    panel.querySelectorAll('[data-response-set-open]').forEach(b => { b.onclick = () => { readResponseDraft(); show(pickSetFor === b.dataset.responseSetOpen ? null : b.dataset.responseSetOpen); }; });
    panel.querySelectorAll('[data-response-set-edit]').forEach(b => { b.onclick = () => { readResponseDraft(); const action = responseActionById(...b.dataset.responseSetEdit.split('.')); OW_ActionSets.editUse(action, renderEditorPreserveScroll); }; });
    if (!pickSetFor) return;
    const scope = pickSetFor;
    OW_ActionSets.wirePicker(panel, {
      close: () => { readResponseDraft(); show(null); },
      add: set => { readResponseDraft(); actions(scope).push(use(set)); show(null); },
      make: () => {
        readResponseDraft();
        const own = actions(scope).filter(OW_AlarmSetSteps.canMove);
        if (new Set(own.map(a => a.scopes.join())).size > 1) { alert('These actions are not all ticked for the same situations under "Runs when". A set runs as one, so make those the same first, or add the actions to a new set yourself.'); return; }
        const scopes = own[0].scopes, words = scopes.length === 1 ? scopes[0] : 'shared';
        // The alarm clearing and being disarmed both end a set; only "is disarmed" alone is something else.
        const start = OW_ActionSets.sharedStart(own.map(a => a.clear_mode === 'when_alarm_clears' ? { ...a, clear_mode:'when_alarm_clears_or_disarmed' } : a), ['when_alarm_clears_or_disarmed', ...(whileArmed(own[0]) ? ['when_alarm_disarmed'] : [])]);
        if (typeof start === 'string') { alert(start); return; }
        const ids = own.map(a => a.id);
        OW_ActionSets.openEditor({ id:OW_ActionSets.uid(), name:'', actions:OW_AlarmSetSteps.steps(draft, words, own, home(), OW_ActionSets.uid) }, set => {
          const list = actions(scope), at = list.findIndex(a => ids.includes(a.id));
          list.splice(at, 1, use(set, { ...start, scopes }));
          ensureResponses(draft)[scope].actions = list.filter(a => !ids.includes(a.id));
          show(null);
        });
      },
    });
  }
  function responseActionCardHtml(scope, action, index) { if (action.type === 'set') return setUseCardHtml(scope, action); const meta = responseActionMeta()[action.type] || responseActionMeta().light; const configured = responseActionConfigured(action); const collapsed = sessionStorage.getItem('owa_resp_step_' + action.id) === '1'; return `<div class="owa-response-action-card ${configured ? '' : 'disabled'}" data-response-action-card="${scope}.${action.id}" style="border-left-color:${meta.colour}"><div class="owa-response-action-head"><button data-response-step-collapse="${esc(action.id)}" style="color:${meta.colour}">${collapsed ? '▶' : '▼'} ${esc(meta.label)} #${index + 1}</button><span class="owa-response-selected-count" data-response-card-count="${scope}.${action.id}">${responseActionCountText(action)}</span><button class="owa-btn" data-response-remove-action="${scope}.${action.id}">Remove</button></div><div data-response-card-summary="${scope}.${action.id}" style="margin:${collapsed ? '6px 0 0' : '6px 0 10px'};padding:8px 10px;border-radius:8px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);color:#cfcfcf;font-size:var(--text-note);line-height:1.45">${esc(responseActionSummary(action))}</div>${collapsed ? '' : responseActionBodyHtml(scope, action, meta)}</div>`; }
  const durationStep = (base, key, label, value) => OW_Stepper.html({ label, value: OW_AlarmGlance.secondsOf(value), max: 359999, attrs: `data-response-duration="${base}.${key}"` });
  // The situations an action runs in (D-127).
  function situationsHtml(scope, action) {
    const base = `${scope}.${action.id}`;
    return `<fieldset class="owa-when"><legend>Runs when</legend><div>${OW_AlarmActions.SITUATIONS.map(([id, name]) => `<label><input type="checkbox" data-response-when="${base}" value="${id}" ${action.scopes.includes(id) ? 'checked' : ''}><span>${name}</span></label>`).join('')}</div>${action.scopes.length ? '' : '<p class="own-warn">Tick at least one, or this action never runs.</p>'}</fieldset>`;
  }
  function responseDelayHtml(scope, action) { return OW_Stepper.line('Start after', `Counted from when ${!inArmed(action) ? 'something is detected' : action.scopes.length > 1 ? 'the alarm is triggered or something is detected' : 'the alarm is triggered'}. Runs only if it is still going on then.`, durationStep(`${scope}.${action.id}`, 'trigger_for', 'Start after', action.trigger_for)); }
  function responseActionBodyHtml(scope, action, meta) { let html = situationsHtml(scope, action) + responseDelayHtml(scope, action) + responsePreconditionHtml(scope, action); if (meta.kind === 'tree') html += (action.type === 'light' ? onlyZonesHtml(scope, action) : '') + responseAutoZoneHtml(scope, action, meta) + responseTreeHtml(scope, action, meta.label, meta.deviceKey, meta.domains) + responseTurnOffHtml(scope, action, meta); else if (meta.kind === 'notify') html += notifyResponseHtml(scope, action); else html += searchResponseHtml(scope, action, meta.label, meta.verb, meta.domains); return html; }
  function responsePreconditionHtml(scope, action) { const base = `${scope}.${action.id}`; const mode = action.condition_mode || 'always'; return `<div class="owa-section" style="margin:0 0 8px;padding:8px"><label class="owa-muted">Only run</label><select class="owa-select" data-response-condition-mode="${base}" style="width:100%;margin:5px 0 8px"><option value="always" ${mode === 'always' ? 'selected' : ''}>Always</option><option value="night" ${mode === 'night' ? 'selected' : ''}>Night (sunset to sunrise)</option><option value="time" ${mode === 'time' ? 'selected' : ''}>During time range</option><option value="entity" ${mode === 'entity' ? 'selected' : ''}>When a toggle or sensor is on or off</option></select><div data-condition-panel="${base}.night" style="display:${mode === 'night' ? '' : 'none'}"><div class="owa-muted">Uses Home Assistant sun state. Runs when <code>sun.sun</code> is below the horizon.</div></div><div data-condition-panel="${base}.time" style="display:${mode === 'time' ? '' : 'none'}"><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div><label class="owa-muted">After</label><input class="owa-input" type="time" data-response-time-after="${base}" value="${esc(action.time_after || '00:00')}"></div><div><label class="owa-muted">Before</label><input class="owa-input" type="time" data-response-time-before="${base}" value="${esc(action.time_before || '23:59')}"></div></div></div><div data-condition-panel="${base}.entity" style="display:${mode === 'entity' ? '' : 'none'}"><div data-response-condition-entity="${base}" data-entity="${esc(action.condition_entity || '')}" data-state="${action.condition_state === 'off' ? 'off' : 'on'}"></div></div></div>`; }
  // Which zones' lights or sirens (D-130). `auto_zones` is every zone of the alarm, unless `only_detected`.
  function responseAutoZoneHtml(scope, action, meta) {
    const base = `${scope}.${action.id}`, many = esc(meta.plural), now = !action.auto_zones ? 'picked' : action.only_detected ? 'detected' : 'all';
    const help = {
      picked: `Turns on the ${many} you tick below.`,
      all: `Turns on the ${many} of ${OW_AlarmActions.isLimited(action) ? 'all the zones you chose, whichever of them' : 'every zone in the alarm, wherever'} the detection is${OW_AlarmActions.isLimited(action) ? ' in' : ''}, and the ones you tick below.`,
      detected: `Turns on the ${many} of the zone with the detection. More zones join as something is detected there. ${!inArmed(action) ? '' : `${action.type === 'light' ? '' : `Once the alarm is triggered, the zones that joined stay on until it is over${action.scopes.length > 1 ? '. Otherwise each zone ends by itself' : ''}. `}`}The ones you tick below turn on for any ${OW_AlarmActions.isLimited(action) ? 'of the zones you chose' : 'zone'}.`,
    }[now];
    const option = (value, text) => `<option value="${value}" ${now === value ? 'selected' : ''}>${text}</option>`;
    return `<div class="owa-section" style="margin:0 0 8px;padding:8px"><label><span class="owa-muted">Which ${many}</span><select class="owa-select" data-response-auto-zones="${base}" style="width:100%;margin:5px 0 8px">${option('picked', 'Only the ones I tick below')}${option('detected', 'Only the zone where something is detected')}${option('all', OW_AlarmActions.isLimited(action) ? 'All of the zones chosen above' : "All of the alarm's zones")}</select></label><div class="owa-muted">${help}</div>${action.type === 'light' && action.auto_zones ? skipLightsHtml(scope, action) : ''}</div>`;
  }
  /* "Only for these zones" and "Leave these lights out" of a light action (D-133). The lists are made when they are opened, so
   * they follow what is chosen under Where. */
  const openPicks = new Set();
  const pickHtml = (kind, scope, action, title, chosen, extra = '') => `<details class="owa-pick" data-response-pick="${kind}" data-base="${scope}.${action.id}" ${openPicks.has(`${kind}.${action.id}`) ? 'open' : ''}><summary><b>${title}</b><span>${esc(chosen)}</span></summary><div class="owa-when" data-response-pick-list></div>${extra}</details>`;
  function onlyZonesHtml(scope, action) {
    const own = new Set(resolveAlarmZones(draft).map(z => z.id)), none = action.zone_ids.length && !action.zone_ids.some(id => own.has(id));
    const taken = editedActions().filter(a => a !== action && a.id !== action.id && OW_AlarmActions.isLimited(a)).flatMap(a => a.zone_ids);
    return pickHtml('only', scope, action, 'Only for these zones', action.zone_ids.length ? zoneNames(action) : "All of the alarm's zones", `<p class="owa-muted">This action starts and ends by what is detected in the zones you tick. With none ticked it is for all of the alarm's zones. So you can give zones a time, lights or "Only run" of their own.</p>${taken.length ? `<button type="button" class="owa-btn" data-response-other-zones="${scope}.${action.id}">Tick the zones that no other light action is for</button>` : ''}`)
      + (none ? '<p class="own-warn">None of these zones is in the alarm, so this action never runs.</p>' : '');
  }
  function skipLightsHtml(scope, action) {
    const used = lightsOfZones(action).flatMap(x => x.ids), out = used.filter(id => action.skip_entities.includes(id));
    // A group turns on all of its lights, also one that is left out here.
    const groups = [...new Set(used)].filter(id => !out.includes(id) && [].concat(haStates()[id]?.attributes?.entity_id || []).some(x => out.includes(x)));
    return pickHtml('skip', scope, action, 'Leave these lights out', out.length ? out.map(shortName).join(', ') : 'None') + (groups.length ? `<p class="own-warn">${esc(groups.map(shortName).join(', '))} ${groups.length === 1 ? 'is a group' : 'are groups'} with a light that you leave out, and turn${groups.length === 1 ? 's' : ''} it on all the same. Leave the group out too.</p>` : '');
  }
  const shortName = id => haStates()[id]?.attributes?.friendly_name || id;
  const lightsOfZones = a => resolveAlarmZones(draft).filter(z => !a.zone_ids.length || a.zone_ids.includes(z.id)).map(z => ({ zone: z, ids: responseEntityListForZone(z, 'lights') })).filter(x => x.ids.length);
  function fillPick(box) {
    const list = box.querySelector('[data-response-pick-list]'), a = responseActionById(...box.dataset.base.split('.'));
    const tick = (id, name, on) => `<label><input type="checkbox" value="${esc(id)}" ${on ? 'checked' : ''}><span>${esc(name)}</span></label>`;
    if (box.dataset.responsePick === 'only') {
      const own = resolveAlarmZones(draft), ids = new Set(own.map(z => z.id));
      list.innerHTML = `<div>${[...own.map(z => tick(z.id, z.name || z.id, a.zone_ids.includes(z.id))), ...a.zone_ids.filter(id => !ids.has(id)).map(id => tick(id, `${zoneName(id)} (not in this alarm)`, true))].join('')}</div>`;
    } else list.innerHTML = lightsOfZones(a).map(x => `<p class="owa-muted">${esc(x.zone.name || x.zone.id)}</p><div>${x.ids.map(id => tick(id, shortName(id), a.skip_entities.includes(id))).join('')}</div>`).join('') || '<p class="owa-muted">There are no lights in these zones.</p>';
    list.dataset.filled = '1';
  }
  function readPicks(a, base) {
    const ticks = kind => { const list = panel.querySelector(`[data-response-pick="${kind}"][data-base="${CSS.escape(base)}"] [data-filled]`); return list && [...list.querySelectorAll('input')]; };
    const only = ticks('only'), skip = ticks('skip'), on = list => [...new Set(list.filter(x => x.checked).map(x => x.value))];
    if (only) a.zone_ids = on(only);
    // What is not listed now belongs to a zone that is not ticked now.
    if (skip) a.skip_entities = [...a.skip_entities.filter(id => !skip.some(x => x.value === id)), ...on(skip)];
  }
  function wirePicks() {
    const again = () => { readResponseDraft(); renderEditorPreserveScroll(); };
    panel.querySelectorAll('[data-response-pick]').forEach(box => {
      const kind = box.dataset.responsePick, key = `${kind}.${box.dataset.base.split('.')[1]}`;
      if (box.open) fillPick(box);
      box.ontoggle = () => { if (!box.open) { openPicks.delete(key); return; } openPicks.add(key); if (!box.querySelector('[data-filled]')) fillPick(box); };
      box.onchange = e => {
        // A light can be in two zones.
        box.querySelectorAll('input').forEach(x => { if (x.value === e.target.value) x.checked = e.target.checked; });
        again();
        panel.querySelector(`[data-response-pick="${kind}"][data-base="${CSS.escape(box.dataset.base)}"] input[value="${CSS.escape(e.target.value)}"]`)?.focus({ preventScroll: true });
      };
    });
    panel.querySelectorAll('[data-response-other-zones]').forEach(b => { b.onclick = () => {
      readResponseDraft();
      const a = responseActionById(...b.dataset.responseOtherZones.split('.')), taken = new Set(editedActions().filter(x => x !== a && OW_AlarmActions.isLimited(x)).flatMap(x => x.zone_ids));
      a.zone_ids = resolveAlarmZones(draft).map(z => z.id).filter(id => !taken.has(id));
      renderEditorPreserveScroll();
    }; });
  }
  // Says outright when they go off, for everything chosen (D-132).
  const waitWords = a => durationWords(a.clear_for, '').replace(/^after /, '');
  function offTextHtml(a) {
    const again = soundsAgain(a), lines = OW_AlarmActions.off({ ...a, clear_mode: a.clear_mode || responseActionMeta()[a.type].defaultClear || 'none', scopes: a.scopes.filter(id => !again || id !== 'triggered_armed') }, waitWords(a));
    return (again ? ['While the alarm is triggered: they sound again and again until it is disarmed.', ...lines] : lines).map(line => `<p>${esc(line)}</p>`).join('');
  }
  function responseTurnOffHtml(scope, action, meta) {
    const base = `${scope}.${action.id}`;
    const clear = action.clear_mode || meta.defaultClear || 'none';
    const off = responseOffVerb(action.type);
    const delayVisible = clear !== 'none';
    const siren = action.type === 'siren';
    const again = siren && inArmed(action) ? OW_Stepper.line('Sound again every', 'For sirens that stop by themselves. 0 sounds them once. Otherwise, once the alarm is triggered, they sound again and again until it is disarmed, also when nothing is detected any more.', OW_Stepper.html({ label: 'Sound again every', value: action.repeat_s || 0, attrs: `data-response-repeat="${base}"` })) : '';
    const option = (value, text) => `<option value="${value}" ${clear === value ? 'selected' : ''}>${text}</option>`;
    return `<div class="owa-section" style="margin:8px 0 0;padding:8px">${again}<div data-response-off-wrap="${base}" ${soundsAgain(action) && action.scopes.length === 1 ? 'hidden' : ''}><label class="owa-muted">${esc(off)}</label>${siren ? '<div class="owa-muted" style="margin-top:3px">Disarming the alarm always silences at once the sirens it started while it was Armed.</div>' : ''}<select class="owa-select" data-response-clear-mode="${base}" style="width:100%;margin:5px 0 8px">${option('none', siren ? 'Only when the alarm is disarmed' : `Do not ${esc(off.toLowerCase())} automatically`)}${option('when_alarm_clears', `When ${overPhrase(action)}`)}${siren && clear !== 'when_alarm_disarmed' ? '' : option('when_alarm_disarmed', 'When the alarm is disarmed')}${option('when_alarm_clears_or_disarmed', `When ${overPhrase(action)}, or it is disarmed`)}</select><div data-response-clear-delay="${base}" style="display:${delayVisible ? '' : 'none'}">${OW_Stepper.line(`${esc(off.replace('OFF', 'off'))} after`, '', durationStep(base, 'clear_for', `${off} after`, action.clear_for))}</div>${action.type === 'light' ? `<label data-response-alone-wrap="${base}" style="display:${OW_AlarmActions.canEndAlone(action) ? 'flex' : 'none'};align-items:flex-start;gap:8px;margin:10px 0"><input type="checkbox" data-response-off-per-zone="${base}" ${action.off_per_zone ? 'checked' : ''}> <span>${OW_AlarmActions.isPerZone(action) ? 'Each zone by itself, also' : 'Also'} while the alarm is triggered<br><span class="owa-muted">${OW_AlarmActions.isPerZone(action) ? "A zone's lights then go off when nothing is detected there any more." : 'The lights then go off when nothing is detected in these zones any more.'} Not ticked, they stay on until the alarm is no longer triggered.</span></span></label>` : ''}<div class="owa-off-when" data-response-off-text="${base}">${offTextHtml(action)}</div></div>${action.type === 'light' ? `<label data-response-maintain-wrap="${base}" style="display:${canMaintain(action) ? 'flex' : 'none'};align-items:flex-start;gap:8px;margin-top:10px"><input type="checkbox" data-response-maintain="${base}" ${action.maintain_state ? 'checked' : ''}> <span>Keep forcing ON until then<br><span class="owa-muted">If something else turns these lights off sooner, they come back on within 20 seconds.</span></span></label><label data-response-limit-wrap="${base}" style="display:${canEndWithLimit(action) ? 'flex' : 'none'};align-items:center;gap:8px;margin-top:8px"><input type="checkbox" data-response-limit-end="${base}" ${action.off_when_limit_ends ? 'checked' : ''}> <span>Also turn off when "Only run" ends, even if something is still detected</span></label>` : ''}</div>`;
  }
  function updateResponseClearDelay(base, mode) {
    if (!base) return;
    const delay = panel?.querySelector(`[data-response-clear-delay="${CSS.escape(base)}"]`);
    if (delay) delay.style.display = mode === 'none' ? 'none' : '';
  }

function isDevCollapsed(key) { try { return sessionStorage.getItem('owa_dev_' + key) === '1'; } catch { return false; } }
  function responseParentRow(nodeKey, base, label, ids, selected, pad) { const all = ids.length && ids.every(id => selected.has(id)); const some = ids.some(id => selected.has(id)); return `<div class="owa-devrow" data-response-filter-label="${esc(String(label).toLowerCase())}" style="padding-left:${pad}px"><button class="owa-devexp" data-dev-collapse="${esc(nodeKey)}">${isDevCollapsed(nodeKey) ? '▶' : '▼'}</button><label><input type="checkbox" data-response-parent="${base}" data-response-ids="${esc(ids.join('|'))}" ${all ? 'checked' : ''} data-mixed="${some && !all ? 'true' : 'false'}"><span class="name"><b>${esc(label)}</b></span></label></div>`; }
  function responseTreeHtml(scope, action, label, deviceKey, domains) { const selected = new Set(action.entities || []); const base = `${scope}.${action.id}`; let html = `<input class="owa-response-filter" data-response-filter="${base}" placeholder="Filter ${esc(label.toLowerCase())}…"><div class="owa-devtree" data-response-tree="${base}">`; let any = false; (floors().length ? floors() : [{ id:'floor_default', name:'Ground Floor' }]).forEach(f => { const fZones = zonesForFloor(f.id).filter(z => responseEntityListForZone(z, deviceKey).length); if (!fZones.length) return; any = true; const fKey = `${base}.floor.${f.id}`; html += responseParentRow(fKey, base, f.name || f.id, fZones.flatMap(z => responseEntityListForZone(z, deviceKey)), selected, 0); html += `<div data-dev-children="${esc(fKey)}" ${isDevCollapsed(fKey) ? 'style="display:none"' : ''}>`; groupRowsForFloor(f.id).forEach(({ g, zs }) => { const gZones = zs.filter(z => responseEntityListForZone(z, deviceKey).length); if (!gZones.length) return; const gKey = `${base}.group.${g.id}`; html += responseParentRow(gKey, base, g.name || g.id, gZones.flatMap(z => responseEntityListForZone(z, deviceKey)), selected, 16); html += `<div data-dev-children="${esc(gKey)}" ${isDevCollapsed(gKey) ? 'style="display:none"' : ''}>`; gZones.forEach(z => html += responseZoneDeviceRows(z, deviceKey, selected, 32, base)); html += `</div>`; }); ungroupedZonesForFloor(f.id).filter(z => responseEntityListForZone(z, deviceKey).length).forEach(z => html += responseZoneDeviceRows(z, deviceKey, selected, 16, base)); html += `</div>`; }); if (!any) html += `<div class="owa-response-empty">No ${esc(label.toLowerCase())} configured on zones.</div>`; html += `</div>`; const other = responseOtherEntities(deviceKey, domains, selected); html += `<details class="owa-other-box"><summary class="owa-btn">Other ${esc(label.toLowerCase())} from HA (${other.length})</summary><input class="owa-response-filter" data-response-filter-other="${base}" placeholder="Filter other ${esc(label.toLowerCase())}…"><div style="max-height:210px;overflow:auto">${other.map(eid => `<label class="owa-devrow" data-response-filter-label="${esc(entityLabel(eid).toLowerCase())}" style="padding-left:4px"><span class="owa-devexp leaf"></span><input type="checkbox" data-response-entity-check="${base}" value="${esc(eid)}" ${selected.has(eid) ? 'checked' : ''}><span class="name">${esc(entityLabel(eid))}</span></label>`).join('') || `<div class="owa-response-empty">No matching HA entities.</div>`}</div></details>`; return html; }
  function responseZoneDeviceRows(z, deviceKey, selected, pad, base) { const ids = responseEntityListForZone(z, deviceKey); const zKey = `${base}.zone.${z.id}`; let html = responseParentRow(zKey, base, z.name || z.id, ids, selected, pad); html += `<div data-dev-children="${esc(zKey)}" ${isDevCollapsed(zKey) ? 'style="display:none"' : ''}>`; ids.forEach(eid => html += `<label class="owa-devrow" data-response-filter-label="${esc((entityLabel(eid)+' '+(z.name||z.id)).toLowerCase())}" style="padding-left:${pad + 18}px"><span class="owa-devexp leaf"></span><input type="checkbox" data-response-entity-check="${base}" value="${esc(eid)}" ${selected.has(eid) ? 'checked' : ''}><span class="name">${esc(entityLabel(eid))}</span></label>`); return html + `</div>`; }
  function searchResponseHtml(scope, action, label, hint, domains) { const base = `${scope}.${action.id}`; const selected = new Set(action.entities || []); const entities = withChosen(haEntityOptions(domains), selected).map(eid => ({ entity_id:eid, label:entityLabel(eid) })); return `<div class="owa-muted" style="margin-bottom:7px">${esc(hint || '')}</div><input class="owa-response-filter" data-response-filter-other="${base}" placeholder="Filter ${esc(label.toLowerCase())}…"><div class="owa-devtree" data-response-selected="${base}" style="max-height:240px">${entities.map(e => `<label class="owa-devrow" data-response-filter-label="${esc(e.label.toLowerCase())}"><span class="owa-devexp leaf"></span><input type="checkbox" data-response-entity-check="${base}" value="${esc(e.entity_id)}" ${selected.has(e.entity_id) ? 'checked' : ''}><span class="name">${esc(e.label)}</span></label>`).join('') || `<div class="owa-response-empty">No ${esc(label.toLowerCase())} found.</div>`}</div>`; }
  function notifyResponseHtml(scope, action) { const base = `${scope}.${action.id}`; const targets = new Set(action.targets || []); return `<div class="owa-muted" style="margin-bottom:7px">Search/tick multiple notify recipients, or add manual targets one per line.</div><input class="owa-response-filter" data-response-filter-other="${base}" placeholder="Filter notify targets…"><div class="owa-devtree" style="max-height:180px">${notifyTargets.map(t => `<label class="owa-devrow" data-response-filter-label="${esc(t.toLowerCase())}"><span class="owa-devexp leaf"></span><input type="checkbox" data-response-notify-target="${base}" value="${esc(t)}" ${targets.has(t) ? 'checked' : ''}><span class="name">${esc(t)}</span></label>`).join('') || `<div class="owa-response-empty">No notify services found. Manual targets still work.</div>`}</div><label class="owa-muted">Title</label><input class="owa-input" data-response-field="${base}.title" value="${esc(action.title || '')}" placeholder="HA-Overwatch - Alarm - {{ alarm_name }}" style="margin:5px 0 8px"><label class="owa-muted">Message</label><textarea class="owa-input" data-response-field="${base}.message" rows="3" placeholder="Alarm {{ alarm_name }} triggered ({{ trigger_scope }})" style="resize:vertical;min-height:58px;margin:5px 0 8px">${esc(action.message || '')}</textarea><label class="owa-muted">Manual targets</label><textarea class="owa-input" data-response-list="${base}.targets" rows="3" placeholder="notify.mobile_app_phone" style="resize:vertical;min-height:58px;margin-top:5px">${esc(arrayToLines(action.targets))}</textarea><div class="owa-muted" style="margin-top:6px">Placeholders: {{ alarm_name }}, {{ trigger_scope }}</div>`; }
  // What the alarm does by itself. An action runs for a situation only for the kinds set to Actions there.
  const actingKinds = when => {
    const kinds = draft.detection_actions?.[when === 'triggered' ? 'armed' : when] || [];
    return when === 'triggered' ? kinds.filter(k => draft.trigger_filters[k]) : when === 'armed' ? kinds.filter(k => !draft.trigger_filters[k]) : kinds;
  };
  const NO_KIND = { triggered:'no kind of detection is set to Trigger with Actions', armed:'no kind of detection is set to Actions without Trigger' };
  const actionNotes = () => [['triggered_armed', 'triggered', 'Alarm triggered'], [OW_AlarmActions.QUIET, 'armed', 'Armed, not triggered'], ['triggered_disarmed', 'disarmed', 'Disarmed, zone on'], ['zone_off', 'off', 'Zone off']]
    .filter(([scope, when]) => editedActions().some(a => a.scopes.includes(scope)) && !actingKinds(when).length)
    .map(([, when, name]) => `<p class="owa-muted own-warn">Some actions are ticked for "${name}", but ${NO_KIND[when] || 'no kind of detection is set to Actions there'}, so they do not run then. Choose that under What, Reacts to.</p>`).join('');
  function responseProfileHtml() {
    const scope = 'shared', actions = editedActions();
    return `<p class="owa-muted">What Home Assistant does when something is detected. Tick for each action in which situations it runs. It runs for the kinds set to Actions under What, Reacts to. "Alarm triggered" is for those that also Trigger, and "Armed, not triggered" for those that do not, such as lights for an animal.</p><div data-action-notes>${actionNotes()}</div>
      <div data-response-scope="${scope}">${actions.map((a, i) => responseActionCardHtml(scope, a, i)).join('') || '<div class="owa-response-empty">No actions yet.</div>'}${setPickerHtml(scope, actions)}<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="owa-btn" data-response-set-open="${scope}" aria-expanded="${pickSetFor === scope}">+ Action set</button>${[['light', 'Light'], ['siren', 'Siren'], ['notify', 'Notify'], ['script', 'HA Script'], ['automation', 'HA Automation']].map(([type, name]) => `<button class="owa-btn" data-response-add="${scope}.${type}">+ ${name}</button>`).join('')}</div></div>`;
  }
  function renderEditorPreserveScroll() { const body = panel?.querySelector('#owaEditorBody'); const top = body ? body.scrollTop : 0; renderEditor(); requestAnimationFrame(() => { const next = panel?.querySelector('#owaEditorBody'); if (next) next.scrollTop = top; }); }
  // The choices of an action depend on its situations, so its card is drawn again.
  function wireSituations() {
    // What ends the action, and the words about it, go along with the zones it is for.
    panel.querySelectorAll('[data-response-auto-zones]').forEach(el => { el.onchange = () => {
      readResponseDraft(); renderEditorPreserveScroll();
      panel.querySelector(`[data-response-auto-zones="${CSS.escape(el.dataset.responseAutoZones)}"]`).focus({ preventScroll: true });
    }; });
    panel.querySelectorAll('[data-response-off-per-zone]').forEach(cb => { cb.onchange = () => {
      readResponseDraft(); renderEditorPreserveScroll();
      panel.querySelector(`[data-response-off-per-zone="${CSS.escape(cb.dataset.responseOffPerZone)}"]`).focus({ preventScroll: true });
    }; });
    panel.querySelectorAll('[data-response-when]').forEach(cb => { cb.onchange = () => {
      const { responseWhen: base } = cb.dataset, a = responseActionById(...base.split('.'));
      readResponseDraft();
      responseActionById(...base.split('.')).scopes = OW_AlarmActions.ALL.filter(id => (id === cb.value ? cb.checked : a.scopes.includes(id)));
      renderEditorPreserveScroll();
      panel.querySelector(`[data-response-when="${CSS.escape(base)}"][value="${cb.value}"]`).focus({ preventScroll: true });
    }; });
  }
  function wireResponseControls() { wireSituations(); wirePicks(); panel.querySelectorAll('[data-response-add]').forEach(btn => btn.onclick = () => { const [scope,type] = btn.dataset.responseAdd.split('.'); addResponseAction(scope,type); }); panel.querySelectorAll('[data-response-remove-action]').forEach(btn => btn.onclick = () => { const [scope,id] = btn.dataset.responseRemoveAction.split('.'); removeResponseAction(scope,id); }); panel.querySelectorAll('[data-response-step-collapse]').forEach(btn => btn.onclick = () => { const id = btn.dataset.responseStepCollapse; const collapsed = sessionStorage.getItem('owa_resp_step_' + id) === '1'; sessionStorage.setItem('owa_resp_step_' + id, collapsed ? '0' : '1'); readResponseDraft(); renderEditorPreserveScroll(); }); panel.querySelectorAll('[data-dev-collapse]').forEach(btn => btn.onclick = e => { e.preventDefault(); e.stopPropagation(); const key = btn.dataset.devCollapse; const child = panel.querySelector(`[data-dev-children="${CSS.escape(key)}"]`); const collapse = child && child.style.display !== 'none'; try { sessionStorage.setItem('owa_dev_' + key, collapse ? '1' : '0'); } catch {} if (child) child.style.display = collapse ? 'none' : ''; btn.textContent = collapse ? '▶' : '▼'; }); panel.querySelectorAll('[data-response-parent]').forEach(cb => { cb.indeterminate = cb.dataset.mixed === 'true'; cb.onchange = () => { const key = cb.dataset.responseParent; const ids = (cb.dataset.responseIds || '').split('|').filter(Boolean); ids.forEach(id => panel.querySelectorAll(`[data-response-entity-check="${CSS.escape(key)}"][value="${CSS.escape(id)}"]`).forEach(child => child.checked = cb.checked)); updateResponseParentStates(key); readResponseDraft(); updateResponseCardState(key); }; }); panel.querySelectorAll('[data-response-entity-check]').forEach(cb => cb.onchange = () => { updateResponseParentStates(cb.dataset.responseEntityCheck); readResponseDraft(); updateResponseCardState(cb.dataset.responseEntityCheck); }); panel.querySelectorAll('[data-response-notify-target]').forEach(cb => cb.onchange = () => { readResponseDraft(); updateResponseCardState(cb.dataset.responseNotifyTarget); }); panel.querySelectorAll('[data-response-condition-mode]').forEach(sel => mountConditionPicker(sel.dataset.responseConditionMode)); panel.querySelectorAll('[data-response-condition-mode]').forEach(sel => sel.onchange = () => { const base = sel.dataset.responseConditionMode; panel.querySelectorAll(`[data-condition-panel^="${CSS.escape(base)}."]`).forEach(p => p.style.display = 'none'); const target = panel.querySelector(`[data-condition-panel="${CSS.escape(base)}.${CSS.escape(sel.value)}"]`); if (target) target.style.display = ''; mountConditionPicker(base); readResponseDraft(); updateResponseCardState(base); }); panel.querySelectorAll('[data-response-list],[data-response-field],[data-response-clear-mode],[data-response-duration],[data-response-limit-end],[data-response-maintain],[data-response-repeat],[data-response-time-after],[data-response-time-before]').forEach(el => el.oninput = el.onchange = () => { readResponseDraft(); const key = el.dataset.responseList || el.dataset.responseField || el.dataset.responseAutoZones || el.dataset.responseClearMode || el.dataset.responseDuration || el.dataset.responseLimitEnd || el.dataset.responseMaintain || el.dataset.responseRepeat || el.dataset.responseTimeAfter || el.dataset.responseTimeBefore; updateResponseCardState(key?.split('.').slice(0,2).join('.')); if (el.dataset.responseClearMode) updateResponseClearDelay(el.dataset.responseClearMode, el.value || 'none'); }); panel.querySelectorAll('[data-response-filter],[data-response-filter-other]').forEach(inp => { inp.oninput = () => { const q = inp.value.toLowerCase().trim(); const root = inp.nextElementSibling || inp.parentElement; root.querySelectorAll('[data-response-filter-label]').forEach(row => row.style.display = !q || row.dataset.responseFilterLabel.includes(q) ? '' : 'none'); }; inp.onkeydown = e => e.stopPropagation(); }); }
  function updateResponseCardState(base) { if (!base) return; const [scope,id] = base.split('.'); const a = responseActionById(scope,id); const card = panel.querySelector(`[data-response-action-card="${CSS.escape(scope)}.${CSS.escape(id)}"]`); if (!a || !card) return; const limit = card.querySelector('[data-response-limit-wrap]'); if (limit) limit.style.display = canEndWithLimit(a) ? 'flex' : 'none'; const maintain = card.querySelector('[data-response-maintain-wrap]'); if (maintain) maintain.style.display = canMaintain(a) ? 'flex' : 'none'; const alone = card.querySelector('[data-response-alone-wrap]'); if (alone) alone.style.display = OW_AlarmActions.canEndAlone(a) ? 'flex' : 'none'; const offText = card.querySelector('[data-response-off-text]'); if (offText) offText.innerHTML = offTextHtml(a); const offWrap = card.querySelector('[data-response-off-wrap]'); if (offWrap) offWrap.hidden = soundsAgain(a) && a.scopes.length === 1; const configured = responseActionConfigured(a); card.classList.toggle('disabled', !configured); const count = card.querySelector(`[data-response-card-count="${CSS.escape(scope)}.${CSS.escape(id)}"]`); if (count) count.textContent = responseActionCountText(a); const summary = card.querySelector(`[data-response-card-summary="${CSS.escape(scope)}.${CSS.escape(id)}"]`); if (summary) summary.textContent = responseActionSummary(a); }
  function updateResponseParentStates(key) { if (!key) return; panel.querySelectorAll(`[data-response-parent="${CSS.escape(key)}"]`).forEach(parent => { const ids = (parent.dataset.responseIds || '').split('|').filter(Boolean); const checks = ids.flatMap(id => Array.from(panel.querySelectorAll(`[data-response-entity-check="${CSS.escape(key)}"][value="${CSS.escape(id)}"]`))); const total = checks.length; const checked = checks.filter(c => c.checked).length; parent.indeterminate = checked > 0 && checked < total; parent.checked = total > 0 && checked === total; }); }
  const durationOf = input => { const s = OW_Stepper.read(input); return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, '0')).join(':'); };
  function readResponseDraft() { const r = ensureResponses(draft); ['shared','triggered_armed','triggered_disarmed','zone_off'].forEach(scope => { r[scope].actions = (r[scope].actions || []).map(action => { const a = normaliseResponseAction(action, action.type); const base = `${scope}.${a.id}`; if (panel.querySelector(`[data-response-entity-check="${CSS.escape(base)}"]`)) a.entities = [...new Set(Array.from(panel.querySelectorAll(`[data-response-entity-check="${CSS.escape(base)}"]:checked`)).map(el => el.value).filter(Boolean))]; const notifyChecks = panel.querySelectorAll(`[data-response-notify-target="${CSS.escape(base)}"]:checked`); if (notifyChecks.length || panel.querySelector(`[data-response-notify-target="${CSS.escape(base)}"]`)) a.targets = [...new Set([...Array.from(notifyChecks).map(el => el.value), ...linesToArray(panel.querySelector(`[data-response-list="${CSS.escape(base)}.targets"]`)?.value || '')])]; const title = panel.querySelector(`[data-response-field="${CSS.escape(base)}.title"]`); if (title) a.title = String(title.value || ''); const msg = panel.querySelector(`[data-response-field="${CSS.escape(base)}.message"]`); if (msg) a.message = String(msg.value || ''); const auto = panel.querySelector(`[data-response-auto-zones="${CSS.escape(base)}"]`); if (auto) a.auto_zones = auto.value !== 'picked', a.only_detected = auto.value === 'detected'; const cm = panel.querySelector(`[data-response-clear-mode="${CSS.escape(base)}"]`); if (cm) a.clear_mode = String(cm.value || 'none'); const tf = panel.querySelector(`[data-response-duration="${CSS.escape(base)}.trigger_for"]`); if (tf) a.trigger_for = durationOf(tf); const cf = panel.querySelector(`[data-response-duration="${CSS.escape(base)}.clear_for"]`); if (cf) a.clear_for = durationOf(cf); readPicks(a, base); const oz = panel.querySelector(`[data-response-off-per-zone="${CSS.escape(base)}"]`); if (oz) a.off_per_zone = oz.checked; const mt = panel.querySelector(`[data-response-maintain="${CSS.escape(base)}"]`); if (mt) a.maintain_state = mt.checked; const ra = panel.querySelector(`[data-response-repeat="${CSS.escape(base)}"]`); if (ra) a.repeat_s = OW_Stepper.read(ra); const mode = panel.querySelector(`[data-response-condition-mode="${CSS.escape(base)}"]`); if (mode) a.condition_mode = String(mode.value || 'always'); const ta = panel.querySelector(`[data-response-time-after="${CSS.escape(base)}"]`); if (ta) a.time_after = String(ta.value || '00:00'); const tb = panel.querySelector(`[data-response-time-before="${CSS.escape(base)}"]`); if (tb) a.time_before = String(tb.value || '23:59'); const ce = panel.querySelector(`[data-response-condition-entity="${CSS.escape(base)}"]`); if (ce) { a.condition_entity = ce.dataset.entity; a.condition_state = ce.dataset.state; } const le = panel.querySelector(`[data-response-limit-end="${CSS.escape(base)}"]`); if (le) a.off_when_limit_ends = le.checked; a.enabled = responseActionConfigured(a); return a; }); }); draft.responses = normaliseResponses(r); }
  function renderTree(host) {
    const mem = m(draft), at = home();
    const grouped = new Set(groups().flatMap(g => g.zone_ids || []));
    const line = (type, id, label, pad, isExpanded) => row(type, id, label, OW_AlarmMembers.state(mem, at, type, id), pad, isExpanded);
    const zoneLine = pad => z => line('zone', z.id, z.name || z.id, pad);
    let html = line('all', '', 'Everywhere', 0);
    floors().forEach(f => {
      html += line('floor', f.id, f.name || f.id, 0, expanded.floors.has(f.id));
      if (!expanded.floors.has(f.id)) return;
      groupRowsForFloor(f.id).forEach(({ g, zs }) => {
        html += line('group', g.id, g.name || g.id, 22, expanded.groups.has(g.id));
        if (expanded.groups.has(g.id)) html += zs.map(zoneLine(44)).join('');
      });
      html += ungroupedZonesForFloor(f.id).map(zoneLine(22)).join('');
    });
    if (!floors().length) {
      groups().forEach(g => {
        html += line('group', g.id, g.name || g.id, 0, expanded.groups.has(g.id));
        if (expanded.groups.has(g.id)) html += zonesForGroup(g.id).map(zoneLine(22)).join('');
      });
      html += zones().filter(z => !grouped.has(z.id)).map(zoneLine(0)).join('');
    }
    host.innerHTML = zones().length ? html : '<div class="owa-muted">No zones configured.</div>';
    host.querySelectorAll('[data-expand]').forEach(btn => btn.onclick = e => { e.preventDefault(); e.stopPropagation(); const set = btn.dataset.type === 'floor' ? expanded.floors : expanded.groups; set.has(btn.dataset.id) ? set.delete(btn.dataset.id) : set.add(btn.dataset.id); renderTree(host); });
    host.querySelectorAll('input[data-type]').forEach(cb => {
      cb.indeterminate = cb.dataset.mixed === 'true';
      cb.onchange = () => { OW_AlarmMembers.set(mem, at, cb.dataset.type, cb.dataset.id, cb.checked); draft.configured = true; renderTree(host); };
    });
  }

  // isExpanded is undefined for a row with nothing under it.
  function row(type, id, label, state, pad, isExpanded) {
    const expander = isExpanded === undefined ? '<span class="owa-exp"></span>'
      : `<button type="button" class="owa-exp" data-expand data-type="${type}" data-id="${esc(id)}" aria-expanded="${isExpanded}" aria-label="Show what is in ${esc(label)}">${isExpanded ? '▾' : '▸'}</button>`;
    return `<label class="owa-row" style="padding-left:${pad}px">${expander}<input type="checkbox" data-type="${type}" data-id="${esc(id)}" data-mixed="${state === 'some'}" ${state === 'on' ? 'checked' : ''}><span>${esc(label)}</span></label>`;
  }

  window.OW_Alarms = { open, close, toggle, getAlarmEffectiveState };
})();
