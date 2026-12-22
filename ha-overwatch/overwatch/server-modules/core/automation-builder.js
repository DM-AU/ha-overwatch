/* HA Overwatch server: HA automation config builder from Overwatch drafts.
 * Part of server.js, split out in Phase 2. Runs once, in order, when server.js loads.
 * Names shared with other parts are on S (see README.md in this folder). */
const S = require("./shared");
const groupFloors = require("../../features/pickers/ow-group-floors");
const { cleanOptions, phoneData } = require("./notify-message");

S.buildHAAutomation = buildHAAutomation;

/* A Notify action. Home Assistant sends the words itself, so they do not depend on the add-on; for phones it then asks
 * Overwatch, with an event, to add the picture and buttons under the same tag (D-053, notify-send.js).
 * An action made before D-053 has only a `target`, no `phone` settings, and sends the words. */
function notifyAction(a) {
  const words = { message: a.message || '', title: a.title || 'HA-Overwatch Alert' };
  const send = (target, data) => S.serverHaStates[target]
    ? { action:'notify.send_message', target:{ entity_id:target }, data:words }
    : { action:`notify.${target.replace(/^notify\./, '')}`, data: data ? { ...words, data } : words };
  if (!a.phone) return send(a.target || 'notify.notify');

  const options = cleanOptions(a.phone);
  if (!options.targets.length) return null;
  const isPhone = t => t.startsWith('notify.mobile_app_');
  const data = phoneData({ tag:'overwatch-{{ ow_at }}', critical:options.critical });
  const sends = options.targets.map(t => ({ ...send(t, isPhone(t) ? data : null), continue_on_error:true }));
  const sequence = [{ variables:{ ow_at:'{{ (as_timestamp(now()) * 1000) | int }}' } }, sends.length > 1 ? { parallel:sends } : sends[0]];
  if (options.targets.some(isPhone)) {
    sequence.push({ event:S.NOTIFY_REQUEST_EVENT, event_data:{ at:'{{ ow_at }}', title:words.title, message:words.message, options, camera:a.phone.camera || '', source:"{{ trigger.entity_id if trigger is defined and trigger.entity_id is defined else '' }}" } });
  }
  return { sequence };
}

/* ── Build HA automation config from OW draft ─────────────── */
function buildHAAutomation(auto, allZones, allGroups) {
  const zoneList  = allZones  || [];
  const groupList = allGroups || [];
  const floorList = S.loadFloors();

  function zoneById(id)  { return zoneList.find(z => z.id === id); }
  function zoneSlugById(id) {
    const z = zoneById(id);
    return z ? (S.nameSlug(z.name) || z.id) : S.nameSlug(id);
  }
  function groupSlugById(id) {
    const g = groupList.find(g => g.id === id);
    return g ? (S.nameSlug(g.name) || g.id) : S.nameSlug(id);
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
      if (!isArm && S._autoNoFiltersEnabled(t)) { triggers.push({ trigger:"template", value_template:"{{ false }}", id:`disabled_${t.id || uid_simple()}` }); continue; }
      const useAggregateZoneEntities = isArm || S._autoAllFiltersEnabled(t);
      if (useAggregateZoneEntities) {
        (t.floor_ids || []).forEach(fid => { if (isArm) entityIds.push(`switch.overwatch_zone_floor_${fid}`); else _zoneIdsForFloor(fid).forEach(zid => entityIds.push(`binary_sensor.overwatch_zone_${zoneSlugById(zid)}_triggered`)); });
        // A group's own switch and sensor cover all its floors; its part on one floor goes by its zones.
        const home = { zones: zoneList, groups: groupList, floors: floorList }, zoneIds = [...(t.zone_ids || [])];
        (t.group_ids || []).forEach(gid => { if (groupFloors.isPart(home, gid)) { zoneIds.push(...groupFloors.zones(home, gid)); return; } const slug = groupSlugById(gid); entityIds.push(isArm ? `switch.overwatch_zone_group_${slug}` : `binary_sensor.overwatch_zone_group_${slug}_triggered`); });
        zoneIds.forEach(zid => { const slug = zoneSlugById(zid); entityIds.push(isArm ? `switch.overwatch_zone_${slug}` : `binary_sensor.overwatch_zone_${slug}_triggered`); });
      } else entityIds = S._filteredZoneSensorEntityIdsForTrigger(t, zoneList, groupList, floorList);
      entityIds = _uniqList(entityIds);
      if (entityIds.length > 0) { _addSourceClearSources(entityIds, toState); const trig = { trigger:"state", entity_id:entityIds, to:toState }; if (forDur) trig.for = forDur; triggers.push(trig); }
      else { const fallback = isArm ? "switch.overwatch_zone_master" : "binary_sensor.overwatch_zone_master_triggered"; if (isArm || S._autoAllFiltersEnabled(t)) { _addSourceClearSources(fallback, toState); triggers.push({ trigger:"state", entity_id:[fallback], to:toState }); } else triggers.push({ trigger:"template", value_template:"{{ false }}", id:`no_matching_filtered_sources_${t.id || uid_simple()}` }); }

    } else if (t.type === 'alarm') {
      let entityIds = [];
      const event = String(t.event || 'triggered');
      const alarmIds = t.alarm_ids || [];
      const stateTrigger = S._alarmStateTrigger(alarmIds, event);
      if (stateTrigger) {
        if (stateTrigger.entity_id.length) triggers.push(forDur ? { ...stateTrigger, for: forDur } : stateTrigger);
        continue;
      }
      let toState = 'on';
      if (event === 'enabled' || event === 'disabled') {
        entityIds = alarmIds.map(S._alarmSwitchForAutomationId);
        toState = event === 'enabled' ? 'on' : 'off';
      } else {
        entityIds = alarmIds.flatMap(S._alarmTriggeredForAutomationId);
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
      S._automationZoneArmEntities(c, zoneList, groupList, floorList).forEach(entityId => conditions.push({ condition:'state', entity_id:entityId, state }));
    } else if (c.type === 'alarm') {
      conditions.push({ condition:'template', value_template:S._alarmConditionTemplate(c.alarm_ids || [], c.state || 'triggered') });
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
    actionBranches.push(S.buildAutomationActionBranch(a, actionObj, sourceClearSources, auto));
  }

  for (const a of (auto.actions || [])) {
    if (a.type === 'siren') {
      const ids = uniq([...S._resolveAutomationScopedEntityIds(a, 'sirens', zoneList, groupList, floorList), ...S._pruneZoneStoredEntityIds(a, 'sirens', zoneList, groupList, floorList), ...(a.entity_ids || []), ...(a.entity_ids_extra || [])]);
      if (ids.length) addActionBranch(a, { action:`siren.${a.service || 'turn_on'}`, target: targetFor(ids) });
    } else if (a.type === 'light') {
      const ids = uniq([...S._resolveAutomationScopedEntityIds(a, 'lights', zoneList, groupList, floorList), ...S._pruneZoneStoredEntityIds(a, 'lights', zoneList, groupList, floorList), ...(a.entity_ids_other || []), ...(a.entity_ids || [])]);
      if (ids.length) addActionBranch(a, { action:`light.${a.service || 'turn_on'}`, target: targetFor(ids) });
    } else if (a.type === 'notify') {
      const action = notifyAction(a);
      if (action) addActionBranch(a, action);
    } else if (a.type === 'arm') {
      const { action, ids } = S._armActionFor(a);
      if (ids.length) addActionBranch(a, { action, target: targetFor(ids) });
      else if (a.entity_id) addActionBranch(a, { action:`alarm_control_panel.${a.service || 'alarm_arm_away'}`, target:{ entity_id:a.entity_id } });
    } else if (a.type === 'camera') {
      const ids = uniq([...S._resolveAutomationScopedEntityIds(a, 'cameras', zoneList, groupList, floorList), ...S._pruneKnownVisibleEntityIds(a.entity_ids)]);
      if (ids.length && a.service) {
        const act = { action:`camera.${a.service}`, target: targetFor(ids) };
        if (a.service_data && Object.keys(a.service_data).length) act.data = a.service_data;
        addActionBranch(a, act);
      }
    } else if (a.type === 'camera_view') {
      const ids = uniq([...S._resolveAutomationScopedEntityIds(a, 'cameras', zoneList, groupList, floorList), ...S._pruneKnownVisibleEntityIds(a.entity_ids)]);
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
    mode:        S._automationRunMode(auto),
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
    return zoneList.find(z => (S.nameSlug(z.name)||z.id)===slug || z.id===slug);
  }
  function groupBySlug(slug) {
    return groupList.find(g => (S.nameSlug(g.name)||g.id)===slug || g.id===slug);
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

S.server.on("error", e => {
  if (e.code === "EADDRINUSE") {
    console.error(`[HA-Overwatch] Port ${S.PORT} already in use. Try: node server.js ${S.PORT + 1}`);
  } else {
    console.error("[HA-Overwatch] Server error:", e.message);
  }
  process.exit(1);
});
