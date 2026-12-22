/* HA Overwatch: Automation Editor, part 5 of 6. Floor, group, zone and device action tree, and field wiring. */
(function () {
'use strict';
const AU = window.OW_AutoInternal || (window.OW_AutoInternal = {});

AU.deviceActionTree = deviceActionTree;
AU.wireTriggerFields = wireTriggerFields;
AU.wireConditionFields = wireConditionFields;
AU.wireActionFields = wireActionFields;

/* ════════════════════════════════════════════════════════════
 * UNIFIED DEVICE ACTION TREE (lights / cameras)
 * Same floor→group→zone hierarchy as zone selector.
 * deviceKey: for wiring callbacks ('entity_ids_zone' or 'entity_ids')
 * ═══════════════════════════════════════════════════════════ */
/* ════════════════════════════════════════════════════════════
 * UNIFIED DEVICE ACTION TREE  — render + wire
 *
 * Consistent hierarchy: Floor > Group > Zone > Device
 * Consistent indentation: INDENT_BASE + depth * INDENT_STEP
 * Consistent cascade & indeterminate on all levels
 * One function pair used by Sirens, Lights, Cameras
 * ═══════════════════════════════════════════════════════════ */
AU.TREE_BASE  = 4;   // px left-padding for floor header
AU.TREE_STEP  = 16;  // px indent per depth level

function deviceActionTree(tree, selectedIds, baseId, scope = {}) {
  const selectedFloors = scope.floor_ids || [], selectedGroups = scope.group_ids || [], selectedZones = scope.zone_ids || [];
  function allDevIds(node){ if(node.devices)return node.devices.map(d=>d.entity_id); if(node.zones)return node.zones.flatMap(z=>(z.devices||[]).map(d=>d.entity_id)); return [...(node.groups||[]).flatMap(g=>(g.zones||[]).flatMap(z=>(z.devices||[]).map(d=>d.entity_id))), ...(node.ungrouped||[]).flatMap(z=>(z.devices||[]).map(d=>d.entity_id))]; }
  function nodeZoneIds(node){ if(node.devices)return [node.id].filter(Boolean); if(node.zones)return (node.zones||[]).map(z=>z.id); return [...(node.groups||[]).flatMap(g=>(g.zones||[]).map(z=>z.id)), ...(node.ungrouped||[]).map(z=>z.id)].filter(Boolean); }
  function nodeGroupIds(node){ if(node.groups)return (node.groups||[]).map(g=>g.id); return node.type==='group'?[node.id]:[]; }
  function isFull(node,type){ if(type==='floor'&&selectedFloors.includes(node.id))return true; if(type==='group'&&OW_GroupFloors.chosen(AU.home(),selectedGroups,node.id))return true; if(type==='zone'&&selectedZones.includes(node.id))return true; const ids=allDevIds(node); return ids.length>0&&ids.every(id=>selectedIds.includes(id)); }
  function isPartial(node,type){ if(isFull(node,type))return false; return allDevIds(node).some(id=>selectedIds.includes(id))||nodeZoneIds(node).some(id=>selectedZones.includes(id))||nodeGroupIds(node).some(id=>OW_GroupFloors.chosen(AU.home(),selectedGroups,id)); }
  function collapseBtn(key,dataAttr,collapsed,extraData){ return '<button '+dataAttr+'="'+key+'"'+(extraData||'')+' style="flex-shrink:0;background:none;border:none;color:#a9adb2;cursor:pointer;font-size:var(--text-note);padding:0 2px;line-height:1;">'+(collapsed?'▶':'▼')+'</button>'; }
  function renderDevice(d,depth){ const pad=AU.TREE_BASE+depth*AU.TREE_STEP,sel=selectedIds.includes(d.entity_id),badge=AU.entityStateBadge(d.entity_id,d.state,'small'); return '<div data-dl-device data-scbl-item data-scbl-label="'+AU.escH(d.name+' '+d.entity_id)+'" style="display:flex;align-items:center;gap:6px;padding:2px 6px;padding-left:'+pad+'px;"><span style="flex-shrink:0;width:14px;"></span><label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;min-width:0;"><input type="checkbox" data-dl-cb="'+AU.escH(d.entity_id)+'" data-base-id="'+AU.escH(baseId)+'" '+(sel?'checked':'')+' style="accent-color:#0064d2;flex-shrink:0;"><span style="font-size:var(--text-note);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:48%;">'+AU.escH(d.name)+'</span>'+badge+'</label></div>'; }
  function renderZone(zone,depth){ const pad=AU.TREE_BASE+depth*AU.TREE_STEP,key='dlz-'+zone.id+'-'+baseId,collapsed=AU._collapsedSteps[key]!==false,full=isFull(zone,'zone'),part=isPartial(zone,'zone'); const devHtml=(zone.devices||[]).map(d=>renderDevice(d,depth+1)).join(''); const empty=(!zone.devices||!zone.devices.length)?'<span style="font-size:var(--text-note);color:#a9adb2;margin-left:4px;">empty</span>':''; return '<div data-dl-zone="'+AU.escH(zone.id)+'" data-base-id="'+AU.escH(baseId)+'"><div style="display:flex;align-items:center;gap:5px;padding:2px 6px;padding-left:'+pad+'px;">'+(zone.devices?.length?collapseBtn(key,'data-dlz-collapse',collapsed,' data-base-id="'+AU.escH(baseId)+'"'):'<span style="flex-shrink:0;width:14px;"></span>')+'<label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;min-width:0;"><input type="checkbox" data-dlz-cb="'+AU.escH(zone.id)+'" data-base-id="'+AU.escH(baseId)+'" '+(full?'checked':'')+' data-partial="'+(part?'1':'0')+'" style="accent-color:#0064d2;flex-shrink:0;"><span style="font-size:var(--text-note);color:#bbb;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'+AU.escH(zone.name||zone.id)+'</span>'+empty+'</label></div><div data-ow-children="'+AU.escH(key)+'"'+(collapsed?' style="display:none"':'')+'>'+devHtml+'</div></div>'; }
  function renderGroup(g,depth){ const pad=AU.TREE_BASE+depth*AU.TREE_STEP,key='dlg-'+g.id+'-'+baseId,collapsed=AU._collapsedSteps[key]!==false,full=isFull(g,'group'),part=isPartial(g,'group'),zonesHtml=(g.zones||[]).map(z=>renderZone(z,depth+1)).join(''); return '<div data-dl-group="'+AU.escH(g.id)+'" data-base-id="'+AU.escH(baseId)+'"><div style="display:flex;align-items:center;gap:5px;padding:3px 6px;padding-left:'+pad+'px;">'+((g.zones?.length)?collapseBtn(key,'data-dlg-collapse',collapsed,' data-base-id="'+AU.escH(baseId)+'"'):'<span style="flex-shrink:0;width:14px;"></span>')+'<label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;min-width:0;"><input type="checkbox" data-dlg-cb="'+AU.escH(g.id)+'" data-base-id="'+AU.escH(baseId)+'" '+(full?'checked':'')+' data-partial="'+(part?'1':'0')+'" style="accent-color:#0064d2;flex-shrink:0;"><span style="font-size:var(--text-note);font-weight:600;color:#bbb;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'+AU.escH(g.name||g.id)+'</span></label></div><div data-ow-children="'+AU.escH(key)+'"'+(collapsed?' style="display:none"':'')+'>'+zonesHtml+'</div></div>'; }
  function renderFloor(f,depth){ const pad=AU.TREE_BASE+depth*AU.TREE_STEP,key='dlf-'+f.id+'-'+baseId,collapsed=!!AU._collapsedSteps[key],full=isFull(f,'floor'),part=isPartial(f,'floor'),html=(f.groups||[]).map(g=>renderGroup(g,depth+1)).join('')+(f.ungrouped||[]).map(z=>renderZone(z,depth+1)).join(''); return '<div data-dl-floor="'+AU.escH(f.id)+'" data-base-id="'+AU.escH(baseId)+'"><div style="display:flex;align-items:center;gap:5px;padding:3px 6px;padding-left:'+pad+'px;background:rgba(255,255,255,0.03);border-radius:4px;margin-bottom:2px;">'+collapseBtn(key,'data-dlf-collapse',collapsed,' data-base-id="'+AU.escH(baseId)+'"')+'<label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;min-width:0;"><input type="checkbox" data-dlf-cb="'+AU.escH(f.id)+'" data-base-id="'+AU.escH(baseId)+'" '+(full?'checked':'')+' data-partial="'+(part?'1':'0')+'" style="accent-color:#0064d2;flex-shrink:0;"><span style="font-size:var(--text-note);font-weight:700;color:#aaa;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'+AU.escH(f.name||f.id)+'</span></label></div><div data-ow-children="'+AU.escH(key)+'"'+(collapsed?' style="display:none"':'')+'>'+html+'</div></div>'; }
  function renderNode(node,depth){ if(node.type==='floor')return renderFloor(node,depth); if(node.type==='group')return renderGroup(node,depth); if(node.type==='ungrouped')return (node.zones||[]).map(z=>renderZone(z,depth)).join(''); return renderZone(node,depth); }
  return '<div class="ow-scbl" style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:8px;overflow:hidden;margin-bottom:8px;"><div style="padding:4px;">'+tree.map(n=>renderNode(n,0)).join('')+'</div></div>';
}
function wireDeviceActionTree(selectedIds,onUpdate,baseId){
  const el=AU._panelEl;if(!el)return;const rootSel='[data-base-id="'+CSS.escape(baseId)+'"]';const boxes=sel=>[...el.querySelectorAll(sel+rootSel)];
  const collectDeviceIds=()=>boxes('[data-dl-cb]').filter(c=>c.checked).map(c=>c.dataset.dlCb);const collectScopeIds=attr=>boxes('['+attr+']').filter(c=>c.checked).map(c=>c.getAttribute(attr));
  function recomputeBox(container, childSel, cbSel){const cb=container.querySelector(':scope > div '+cbSel+rootSel); if(!cb)return; const kids=[...container.querySelectorAll(childSel+rootSel)]; if(!kids.length){cb.indeterminate=false;return;} const checked=kids.filter(k=>k.checked).length, partial=kids.some(k=>k.indeterminate); cb.indeterminate=(checked>0&&checked<kids.length)||partial; if(checked===kids.length&&!partial)cb.checked=true; else if(checked===0&&!partial)cb.checked=false;}
  function updatePartialStates(){boxes('[data-dlz-cb], [data-dlg-cb], [data-dlf-cb]').forEach(cb=>{cb.indeterminate=cb.dataset.partial==='1'&&!cb.checked;}); [...el.querySelectorAll('[data-dl-zone]'+rootSel)].forEach(z=>recomputeBox(z,'[data-dl-cb]','[data-dlz-cb]')); [...el.querySelectorAll('[data-dl-group]'+rootSel)].forEach(g=>recomputeBox(g,'[data-dlz-cb], [data-dl-cb]','[data-dlg-cb]')); [...el.querySelectorAll('[data-dl-floor]'+rootSel)].forEach(f=>recomputeBox(f,'[data-dlg-cb], [data-dlz-cb], [data-dl-cb]','[data-dlf-cb]'));}
  function emit(){updatePartialStates();onUpdate(collectDeviceIds(),{floor_ids:collectScopeIds('data-dlf-cb'),group_ids:collectScopeIds('data-dlg-cb'),zone_ids:collectScopeIds('data-dlz-cb')});}
  function wireCollapse(selector,dataName,prefix){boxes(selector).forEach(btn=>{btn.onclick=e=>{e.stopPropagation();e.preventDefault();const key=prefix+btn.getAttribute(dataName)+'-'+baseId;const ch=btn.parentElement?.nextElementSibling;const isOpen=ch&&ch.style.display!=='none';AU._collapsedSteps[key]=isOpen;if(ch)ch.style.display=isOpen?'none':'';btn.textContent=isOpen?'▶':'▼';};});}
  function setDescendants(container,checked){container.querySelectorAll('[data-dl-cb]'+rootSel+', [data-dlz-cb]'+rootSel+', [data-dlg-cb]'+rootSel).forEach(c=>{c.checked=checked;c.indeterminate=false;c.dataset.partial='0';});}
  wireCollapse('[data-dlf-collapse]','data-dlf-collapse','dlf-');wireCollapse('[data-dlg-collapse]','data-dlg-collapse','dlg-');wireCollapse('[data-dlz-collapse]','data-dlz-collapse','dlz-');
  boxes('[data-dlf-cb]').forEach(cb=>cb.onchange=()=>{const box=cb.closest('[data-dl-floor]');if(box)setDescendants(box,cb.checked);emit();}); boxes('[data-dlg-cb]').forEach(cb=>cb.onchange=()=>{const box=cb.closest('[data-dl-group]');if(box)setDescendants(box,cb.checked);emit();}); boxes('[data-dlz-cb]').forEach(cb=>cb.onchange=()=>{const box=cb.closest('[data-dl-zone]');if(box)box.querySelectorAll('[data-dl-cb]'+rootSel).forEach(c=>c.checked=cb.checked);cb.indeterminate=false;cb.dataset.partial='0';emit();}); boxes('[data-dl-cb]').forEach(cb=>cb.onchange=emit); updatePartialStates();
}

/* ════════════════════════════════════════════════════════════
 * FIELD WIRING
 * ═══════════════════════════════════════════════════════════ */
function wireTriggerFields(t) {
  if (t.type==='zone'||t.type==='zone_arm') {
    AU.wireZoneGroupSelector(t, `trig-zg-${t.id}`);
    if (t.type==='zone') {
      AU.ensureZoneTriggerFilters(t);
      const filterBox = AU._panelEl?.querySelector(`#trig-filters-${CSS.escape(t.id)}`);
      if (filterBox) filterBox.querySelectorAll('[data-trigger-filter]').forEach(cb => cb.onchange = () => { AU.ensureZoneTriggerFilters(t)[cb.dataset.triggerFilter] = !!cb.checked; const warn = AU._panelEl?.querySelector(`[data-trigger-filter-warning="${CSS.escape(t.id)}"]`); const any = AU.TRIGGER_FILTER_KEYS.some(k => AU.ensureZoneTriggerFilters(t)[k]); if (warn) warn.style.display = any ? 'none' : ''; });
      AU.wireSelect(`trig-event-${t.id}`,v=>t.event=v);
    }
    else AU.wireSelect(`trig-armstate-${t.id}`,v=>t.state=v);
  }
  if (t.type==='sensor') { AU.wireSensorHierarchicalSelector(`trig-sensor-${t.id}`,ids=>t.entity_ids=ids); AU.wireSelect(`trig-sensorstate-${t.id}`,v=>t.state=v); }
  if (t.type==='door')   { AU.wireSensorHierarchicalSelector(`trig-door-${t.id}`,ids=>t.entity_ids=ids);   AU.wireSelect(`trig-doorstate-${t.id}`,v=>t.state=v); }
  if (t.type==='person') { AU.wireSelect(`trig-personstate-${t.id}`,v=>t.state=v); AU.wireSearchableCheckbox(`trig-person-${t.id}`,ids=>t.entity_ids=ids); AU.wireAutocomplete(`trig-person-ac-${t.id}`,v=>t.entity_ids=v?[v]:[]); }
  if (t.type==='device') { AU.wireSelect(`trig-devicestate-${t.id}`,v=>t.state=v); AU.wireSearchableCheckbox(`trig-device-${t.id}`,ids=>t.entity_ids=ids); AU.wireAutocomplete(`trig-device-ac-${t.id}`,v=>t.entity_ids=v?[v]:[]); }
  if (t.type==='entity') { AU.wireAutocomplete(`trig-entity-ac-${t.id}`,v=>t.entity_id=v); AU.wireInput(`trig-to-${t.id}`,v=>t.to=v); }
  if (t.type==='alarm') { AU.wireSearchableCheckbox(`trig-alarm-${t.id}`,ids=>t.alarm_ids=ids); AU.wireSelect(`trig-alarm-event-${t.id}`,v=>t.event=v); }
  // Wire HH:MM:SS inputs
  function updateForDuration() {
    const h=(AU._panelEl?.querySelector(`#trig-for-h-${t.id}`)?.value||'').padStart(2,'0');
    const m=(AU._panelEl?.querySelector(`#trig-for-m-${t.id}`)?.value||'').padStart(2,'0');
    const s=(AU._panelEl?.querySelector(`#trig-for-s-${t.id}`)?.value||'').padStart(2,'0');
    t.for_duration = (h==='00'&&m==='00'&&s==='00') ? null : `${h}:${m}:${s}`;
  }
  [`trig-for-h-${t.id}`,`trig-for-m-${t.id}`,`trig-for-s-${t.id}`].forEach(id=>{
    const el=AU._panelEl?.querySelector(`#${CSS.escape(id)}`);
    if(el)el.oninput=updateForDuration;
  });
}

function wireConditionFields(c) {
  if (c.type==='time') {
    AU._panelEl.querySelectorAll(`.ow-time-mode-btn[data-cond-id="${c.id}"]`).forEach(btn=>{btn.onclick=()=>{c.time_mode=btn.dataset.timeMode;AU.renderEditorKeepScroll();};});
    if (c.time_mode!=='entity') { AU.wireInput(`cond-after-${c.id}`,v=>c.after=v); AU.wireInput(`cond-before-${c.id}`,v=>c.before=v); }
    else AU.wireAutocomplete(`cond-time-entity-ac-${c.id}`,v=>c.time_entity=v);
  }
  if (c.type==='entity') { AU.wireAutocomplete(`cond-entity-ac-${c.id}`,v=>c.entity_id=v); AU.wireInput(`cond-state-${c.id}`,v=>c.state=v); }
  if (c.type==='person') {
    AU.wireSearchableCheckbox(`cond-person-${c.id}`,ids=>c.entity_ids=ids);
    AU.wireAutocomplete(`cond-person-ac-${c.id}`,v=>c.entity_ids=v?[v]:[]);
    AU.wireSelect(`cond-person-state-${c.id}`,v=>c.state=v);
  }
  if (c.type==='device') {
    AU.wireSearchableCheckbox(`cond-device-${c.id}`,ids=>c.entity_ids=ids);
    AU.wireAutocomplete(`cond-device-ac-${c.id}`,v=>c.entity_ids=v?[v]:[]);
    AU.wireSelect(`cond-device-state-${c.id}`,v=>c.state=v);
  }
  if (c.type==='zone_arm') { AU.wireZoneGroupSelector(c, `cond-zg-${c.id}`); AU.wireSelect(`cond-zonestate-${c.id}`,v=>c.state=v); }
  if (c.type==='alarm') { AU.wireSearchableCheckbox(`cond-alarm-${c.id}`,ids=>c.alarm_ids=ids); AU.wireSelect(`cond-alarm-state-${c.id}`,v=>c.state=v); }
}

function showSummary(a) {
  const el = AU._panelEl?.querySelector(`[data-step-summary="${CSS.escape(a.id)}"]`);
  if (el) el.textContent = AU.actionSummary(a);
}

// The toggle or sensor an action depends on; drawn only when that is chosen, because the list can be long.
function mountConditionPicker(a) {
  const host = AU._panelEl?.querySelector(`#act-cond-entity-pick-${a.id}`);
  if (!host || host.firstChild || a.condition_mode !== 'entity') return;
  OW_OnOffPicker.mount(host, {
    entity: a.condition_entity, state: a.condition_state, states: AU.haStates(),
    ids: AU.entitiesByDomain(...OW_OnOffPicker.DOMAINS).map(e => e.entity_id),
    changed: (entity, state) => { a.condition_entity = entity; a.condition_state = state; showSummary(a); },
  });
}

// Who to notify, camera and buttons (D-053). An older action keeps sending only its words until something here is changed.
function mountNotifyOptions(a) {
  const host = AU._panelEl?.querySelector(`#act-notify-options-${a.id}`);
  if (!host) return;
  const options = AU.notifyOptions(a);
  OW_NotifyOptions.mount(host, {
    options,
    cameras: AU.entitiesByDomain('camera').map(e => ({ id: e.entity_id, name: e.attributes?.friendly_name || e.name || e.entity_id })).sort((x, y) => x.name.localeCompare(y.name)),
    changed: () => {
      a.phone = options;
      a.target = options.targets[0] || '';
      showSummary(a);
    },
    test: () => ({ automation: a.title || AU._draft.name || 'Automation', zone_ids: (AU._draft.triggers || []).flatMap(t => t.zone_ids || []), camera: options.picture ? options.camera : '' }),
  });
}

function wireActionFields(a) {
  if (a.type==='siren') {
    wireDeviceActionTree(a.entity_ids||[], (ids,scope)=>{ a.entity_ids=ids; a.floor_ids=scope.floor_ids; a.group_ids=scope.group_ids; a.zone_ids=scope.zone_ids; }, `act-sirens-${a.id}`);
    AU.wireSearchableCheckbox(`act-sirens-extra-${a.id}`,ids=>a.entity_ids_extra=ids);
    AU.wireSelect(`act-siren-svc-${a.id}`,v=>a.service=v);
  }
  if (a.type==='light') {
    wireDeviceActionTree(a.entity_ids_zone||[], (ids,scope)=>{ a.entity_ids_zone=ids; a.floor_ids=scope.floor_ids; a.group_ids=scope.group_ids; a.zone_ids=scope.zone_ids; }, `act-light-${a.id}`);
    AU.wireSearchableCheckbox(`act-light-other-${a.id}`,ids=>a.entity_ids_other=ids);
    const otherToggle=AU._panelEl?.querySelector(`#act-light-other-toggle-${a.id}`);
    const otherWrap=AU._panelEl?.querySelector(`#act-light-other-wrap-${a.id}`);
    if(otherToggle&&otherWrap) otherToggle.onclick=()=>{
      const open=otherWrap.style.display==='none';
      otherWrap.style.display=open?'':'none';
      otherToggle.textContent=(open?'▼':'▶')+' Other lights from HA ('+otherToggle.textContent.replace(/^[▶▼]\s*/,'').replace(/\s*\(.*$/,'')+' ('+otherWrap.querySelectorAll('label').length+')';
    };
    AU.wireSelect(`act-light-svc-${a.id}`,v=>a.service=v);
  }
  if (a.type==='camera') {
    wireDeviceActionTree(a.entity_ids||[], (ids,scope)=>{ a.entity_ids=ids; a.floor_ids=scope.floor_ids; a.group_ids=scope.group_ids; a.zone_ids=scope.zone_ids; }, `act-cam-${a.id}`);
    AU.wireAutocomplete(`act-cam-ac-${a.id}`,v=>a.entity_ids=v?[v]:[]);
    AU.wireSelect(`act-cam-svc-${a.id}`,v=>a.service=v);
  }
  if (a.type==='notify') {
    mountNotifyOptions(a);
    const msg=AU._panelEl?.querySelector(`#act-notify-msg-${a.id}`);
    if(msg)msg.oninput=()=>{a.message=msg.value;};
    AU.wireInput(`act-notify-title-${a.id}`,v=>a.title=v);
    // Presets
    const pt=AU._panelEl?.querySelector(`#act-notify-template-${a.id}`);
    const pb=AU._panelEl?.querySelector(`#act-notify-presets-${a.id}`);
    if(pt&&pb){
      const presets=[
        {label:'Zone triggered',msg:"⚠️ Zone triggered: {{ trigger.to_state.name.split(': ') | last }}. Time: {{ now().strftime('%H:%M') }}."},
        {label:'Zone armed',    msg:"🔐 Zone armed at {{ now().strftime('%H:%M') }}."},
        {label:'Zone cleared',  msg:"✅ Zone cleared: {{ trigger.to_state.name.split(': ') | last }}."},
        {label:'Alarm triggered',msg:"🚨 ALARM! Zone: {{ trigger.to_state.name.split(': ') | last }} at {{ now().strftime('%H:%M:%S') }}."},
        {label:'Person home',   msg:"🏠 {{ trigger.to_state.name.split(': ') | last }} home at {{ now().strftime('%H:%M') }}."},
      ];
      pt.onclick=()=>{
        const open=pb.style.display==='none';pb.style.display=open?'block':'none';
        if(open&&!pb.innerHTML){pb.innerHTML=presets.map((p,i)=>`<button class="ow-preset-btn" data-pi="${i}" style="display:block;width:100%;text-align:left;background:none;border:none;border-bottom:1px solid rgba(255,255,255,0.05);color:#aaa;padding:6px 4px;cursor:pointer;font-size:var(--text-note);">${AU.escH(p.label)}</button>`).join('');
          pb.querySelectorAll('.ow-preset-btn').forEach(btn=>{btn.onmouseenter=()=>btn.style.color='#fff';btn.onmouseleave=()=>btn.style.color='#aaa';btn.onclick=()=>{const p=presets[parseInt(btn.dataset.pi)];if(msg){msg.value=p.msg;a.message=p.msg;}pb.style.display='none';};});}
      };
    }
  }
  if (a.type==='arm') {
    const showArmSummary=()=>{const el=AU._panelEl?.querySelector(`[data-step-summary="${CSS.escape(a.id)}"]`);if(el)el.textContent=AU.actionSummary(a);};
    AU.wireSearchableCheckbox(`act-arm-alarms-${a.id}`,ids=>{a.alarm_ids=ids;showArmSummary();});
    // Wire floor collapse
    AU._panelEl?.querySelectorAll('[data-armf-collapse]').forEach(btn=>{
      btn.onclick=e=>{e.stopPropagation();e.preventDefault();const key='armf-'+btn.dataset.armfCollapse;const ch=btn.parentElement?.nextElementSibling;const nowCollapsed=ch&&ch.style.display==='none';AU._collapsedSteps[key]=!nowCollapsed;if(ch)ch.style.display=nowCollapsed?'':'none';btn.textContent=nowCollapsed?'▼':'▶';};
    });
    // Wire group collapse
    AU._panelEl?.querySelectorAll('[data-armg-collapse]').forEach(btn=>{
      btn.onclick=e=>{e.stopPropagation();e.preventDefault();const key=btn.dataset.armgCollapse;const ch=btn.parentElement?.nextElementSibling;const nowCollapsed=ch&&ch.style.display==='none';AU._collapsedSteps[key]=!nowCollapsed;if(ch)ch.style.display=nowCollapsed?'':'none';btn.textContent=nowCollapsed?'▼':'▶';};
    });

    const armBox=AU._panelEl?.querySelector(`#act-arm-zones-${a.id}`);
    if(armBox) {
      function collectArmIds() {
        // Collect all checked boxes — both group switches and zone switches
        // A group's switch acts on all its floors, so it needs the group ticked on each of them; its zones are listed anyway.
        const groupBoxes=[...armBox.querySelectorAll('[data-arm-grp-cb]')];
        const grpIds=groupBoxes.map(c=>c.dataset.armGrpEid).filter(eid=>eid&&groupBoxes.every(c=>c.dataset.armGrpEid!==eid||c.checked));
        const zoneIds=[...armBox.querySelectorAll('[data-arm-zone-cb]:checked')].map(c=>c.dataset.armZoneCb).filter(Boolean);
        const masterIds=[...armBox.querySelectorAll('[data-arm-cb]:checked')].map(c=>c.value).filter(Boolean);
        return [...new Set([...grpIds,...zoneIds,...masterIds])];
      }
      function updateArmIndeterminate() {
        // Group level: check if some but not all zone checkboxes are checked
        armBox.querySelectorAll('[data-arm-group]').forEach(grpDiv=>{
          const gid=grpDiv.dataset.armGroup;
          const grpCb=grpDiv.querySelector(`[data-arm-grp-cb="${CSS.escape(gid)}"]`);
          if(!grpCb)return;
          const zoneCbs=[...grpDiv.querySelectorAll('[data-arm-zone-cb]')];
          if(!zoneCbs.length)return;
          const checked=zoneCbs.filter(c=>c.checked).length;
          grpCb.indeterminate = checked>0 && checked<zoneCbs.length;
          if(grpCb.indeterminate) grpCb.checked = false;
          else grpCb.checked = checked===zoneCbs.length;
        });
        // Floor level: check if some but not all group+zone checkboxes are checked
        armBox.querySelectorAll('[data-armf-cb]').forEach(flCb=>{
          const fid=flCb.value;
          const flDiv=armBox.querySelector(`[data-ow-children="${CSS.escape('armf-'+fid)}"]`);
          if(!flDiv)return;
          const allGrpCbs=[...flDiv.querySelectorAll('[data-arm-grp-cb]')];
          const allZoneCbs=[...flDiv.querySelectorAll('[data-arm-zone-cb]')];
          const allCbs=[...allGrpCbs,...allZoneCbs];
          if(!allCbs.length)return;
          const checkedCount=allCbs.filter(c=>c.checked).length;
          const hasIndeterminate=allGrpCbs.some(c=>c.indeterminate);
          flCb.indeterminate = hasIndeterminate || (checkedCount>0 && checkedCount<allCbs.length);
          if(!flCb.indeterminate) flCb.checked = checkedCount===allCbs.length;
        });
      }

      // Wire floor checkboxes — cascade to all groups and zones on floor
      armBox.querySelectorAll('[data-armf-cb]').forEach(flCb=>{
        flCb.onchange=()=>{
          const fid=flCb.value;
          const flDiv=armBox.querySelector(`[data-ow-children="${CSS.escape('armf-'+fid)}"]`);
          if(flDiv){
            flDiv.querySelectorAll('[data-arm-grp-cb]').forEach(cb=>cb.checked=flCb.checked);
            flDiv.querySelectorAll('[data-arm-zone-cb]').forEach(cb=>cb.checked=flCb.checked);
          }
          updateArmIndeterminate();
          a.entity_ids=collectArmIds(); showArmSummary();
        };
      });

      // Wire group checkboxes — cascade to zone rows inside that group
      armBox.querySelectorAll('[data-arm-grp-cb]').forEach(grpCb=>{
        grpCb.onchange=()=>{
          const gid=grpCb.dataset.armGrpCb;
          const grpDiv=armBox.querySelector(`[data-arm-group="${CSS.escape(gid)}"]`);
          if(grpDiv) grpDiv.querySelectorAll('[data-arm-zone-cb]').forEach(cb=>cb.checked=grpCb.checked);
          updateArmIndeterminate();
          a.entity_ids=collectArmIds(); showArmSummary();
        };
      });

      // Wire zone checkboxes — update parent group indeterminate state
      armBox.querySelectorAll('[data-arm-zone-cb]').forEach(zoneCb=>{
        zoneCb.onchange=()=>{
          updateArmIndeterminate();
          a.entity_ids=collectArmIds(); showArmSummary();
        };
      });

      // Master switch
      armBox.querySelectorAll('[data-arm-cb]').forEach(cb=>{
        cb.onchange=()=>{ updateArmIndeterminate(); a.entity_ids=collectArmIds(); showArmSummary(); };
      });

      // Set initial indeterminate state
      updateArmIndeterminate();
    }
    AU.wireSelect(`act-arm-svc-${a.id}`,v=>{a.service=v;showArmSummary();});
  }
  if (a.type==='camera_view') {
    AU._panelEl?.querySelectorAll('[data-cvf-collapse]').forEach(btn=>{btn.onclick=e=>{e.stopPropagation();e.preventDefault();const key='cvf-'+btn.dataset.cvfCollapse;const ch=btn.parentElement?.nextElementSibling;const open=ch&&ch.style.display!=='none';AU._collapsedSteps[key]=open;if(ch)ch.style.display=open?'none':'';btn.textContent=open?'▶':'▼';};});
    AU._panelEl?.querySelectorAll('[data-cvg-collapse]').forEach(btn=>{btn.onclick=e=>{e.stopPropagation();e.preventDefault();const key='cvg-'+btn.dataset.cvgCollapse;const ch=btn.parentElement?.nextElementSibling;const open=ch&&ch.style.display!=='none';AU._collapsedSteps[key]=open;if(ch)ch.style.display=open?'none':'';btn.textContent=open?'▶':'▼';};});
    AU._panelEl?.querySelectorAll('[data-cvz-collapse]').forEach(btn=>{btn.onclick=e=>{e.stopPropagation();e.preventDefault();const key='cvz-'+btn.dataset.cvzCollapse;const ch=btn.parentElement?.nextElementSibling;const open=ch&&ch.style.display!=='none';AU._collapsedSteps[key]=open;if(ch)ch.style.display=open?'none':'';btn.textContent=open?'▶':'▼';};});
    const camviewBox=AU._panelEl?.querySelector(`#act-camview-zones-${a.id}`);
    if(camviewBox) {
      // A group's switch acts on all its floors, so it needs the group ticked on each of them.
      const checkedIds=()=>{
        const groupBoxes=[...camviewBox.querySelectorAll('[data-cv-group-cb]')];
        const partly=new Set(groupBoxes.filter(c=>!c.checked).map(c=>c.value));
        return [...new Set([...camviewBox.querySelectorAll('[data-camview-cb]:checked')].map(c=>c.value).filter(id=>id&&!partly.has(id)))];
      };
      const childBoxes=el=>[...el.querySelectorAll('[data-camview-cb], [data-cv-floor-cb], [data-cv-group-cb], [data-cv-zone-cb]')].filter(c=>c!==el);
      function recompute(container, parentSelector) {
        const parent = container.querySelector(':scope > div '+parentSelector);
        if (!parent) return;
        const kids = [...container.querySelectorAll(':scope > [data-ow-children] [data-camview-cb]')].filter(c=>c.value);
        if (!kids.length) { parent.indeterminate=false; return; }
        const n = kids.filter(c=>c.checked).length;
        const partial = n>0 && n<kids.length;
        parent.indeterminate = partial || kids.some(c=>c.indeterminate);
        if (parent.indeterminate) parent.checked = false;
        else parent.checked = n===kids.length;
      }
      function updatePartial() {
        [...camviewBox.querySelectorAll('[data-cv-zone]')].forEach(z=>recompute(z,'[data-cv-zone-cb]'));
        [...camviewBox.querySelectorAll('[data-cv-group]')].forEach(g=>recompute(g,'[data-cv-group-cb]'));
        [...camviewBox.querySelectorAll('[data-cv-floor]')].forEach(f=>recompute(f,'[data-cv-floor-cb]'));
        const master = camviewBox.querySelector('[data-cv-master-cb]');
        if (master) {
          const all = [...camviewBox.querySelectorAll('[data-camview-cb]')].filter(c=>c!==master && c.value);
          const n = all.filter(c=>c.checked).length;
          master.indeterminate = n>0 && n<all.length;
          if (master.indeterminate) master.checked = false;
          else if (all.length) master.checked = n===all.length;
        }
      }
      function cascadeFrom(cb, selector) {
        const container = cb.closest(selector);
        if (!container) return;
        container.querySelectorAll('[data-camview-cb], [data-cv-floor-cb], [data-cv-group-cb], [data-cv-zone-cb]').forEach(c=>{ if(c!==cb){ c.checked=cb.checked; c.indeterminate=false; } });
      }
      camviewBox.querySelectorAll('[data-cv-master-cb]').forEach(cb=>cb.onchange=()=>{ camviewBox.querySelectorAll('[data-camview-cb], [data-cv-floor-cb], [data-cv-group-cb], [data-cv-zone-cb]').forEach(c=>{c.checked=cb.checked;c.indeterminate=false;}); updatePartial(); a.entity_ids=checkedIds(); });
      camviewBox.querySelectorAll('[data-cv-floor-cb]').forEach(cb=>cb.onchange=()=>{ cascadeFrom(cb,'[data-cv-floor]'); updatePartial(); a.entity_ids=checkedIds(); });
      camviewBox.querySelectorAll('[data-cv-group-cb]').forEach(cb=>cb.onchange=()=>{ cascadeFrom(cb,'[data-cv-group]'); updatePartial(); a.entity_ids=checkedIds(); });
      camviewBox.querySelectorAll('[data-cv-zone-cb]').forEach(cb=>cb.onchange=()=>{ cascadeFrom(cb,'[data-cv-zone]'); updatePartial(); a.entity_ids=checkedIds(); });
      camviewBox.querySelectorAll('[data-camview-cb]').forEach(cb=>{ if (!cb.onchange) cb.onchange=()=>{ updatePartial(); a.entity_ids=checkedIds(); }; });
      updatePartial();
    }
    AU.wireSelect(`act-camview-svc-${a.id}`,v=>a.service=v);
  }
  if (a.type==='entity') { AU.wireAutocomplete(`act-entity-ac-${a.id}`,v=>a.entity_id=v); AU.wireSelect(`act-entity-svc-${a.id}`,v=>a.service=v); }
  wireCommonActionFields(a);
}

function wireCommonActionFields(a) {
  AU.normaliseActionControls(a);
  const actionFilterBox = AU._panelEl?.querySelector(`#act-trig-filters-${CSS.escape(a.id)}`);
  if (actionFilterBox) actionFilterBox.querySelectorAll('[data-action-trigger-filter]').forEach(cb => cb.onchange = () => { AU.ensureActionTriggerFilters(a)[cb.dataset.actionTriggerFilter] = !!cb.checked; const warn = AU._panelEl?.querySelector(`[data-action-trigger-filter-warning="${CSS.escape(a.id)}"]`); const any = AU.TRIGGER_FILTER_KEYS.some(k => AU.ensureActionTriggerFilters(a)[k]); if (warn) warn.style.display = any ? 'none' : ''; });
  const maintainCb = AU._panelEl?.querySelector(`#act-maintain-state-${CSS.escape(a.id)}`);
  if (maintainCb) maintainCb.onchange = () => { a.maintain_state = !!maintainCb.checked; };

  AU.wireInput(`act-for-${a.id}`, v=>a.trigger_for=v || '00:00:00');
  AU.wireSelect(`act-cond-mode-${a.id}`, v=>{
    a.condition_mode=v || 'always';
    const tw=AU._panelEl?.querySelector(`#act-cond-time-${a.id}`);
    const ew=AU._panelEl?.querySelector(`#act-cond-entity-${a.id}`);
    if(tw) tw.style.display = a.condition_mode === 'time' ? 'grid' : 'none';
    if(ew) ew.style.display = a.condition_mode === 'entity' ? 'block' : 'none';
    mountConditionPicker(a);
    showSummary(a);
  });
  AU.wireInput(`act-time-after-${a.id}`, v=>a.time_after=v || '00:00');
  AU.wireInput(`act-time-before-${a.id}`, v=>a.time_before=v || '23:59');
  mountConditionPicker(a);
  AU.wireSelect(`act-clear-mode-${a.id}`, v=>{
    a.clear_mode=v || 'none';
    const wrap=AU._panelEl?.querySelector(`#act-clear-for-wrap-${a.id}`);
    const condWrap=AU._panelEl?.querySelector(`#act-clear-cond-wrap-${a.id}`);
    if(wrap) wrap.style.display = ['after_delay','source_clears','conditions'].includes(a.clear_mode) ? '' : 'none'; const mw=AU._panelEl?.querySelector(`#act-maintain-wrap-${a.id}`); if(mw) mw.style.display = ['after_delay','source_clears','conditions'].includes(a.clear_mode) ? 'flex' : 'none';
    if(condWrap) condWrap.style.display = a.clear_mode === 'conditions' ? 'block' : 'none';
  });
  AU.wireInput(`act-clear-for-${a.id}`, v=>a.clear_for=v || '00:00:00');
  AU.wireSelect(`act-clear-match-${a.id}`, v=>a.clear_match=v || 'all');
  AU._panelEl?.querySelectorAll(`#act-clear-cond-wrap-${a.id} input[data-clear-cond]`).forEach(cb=>{
    cb.onchange=()=>{
      a.clear_conditions=[...AU._panelEl.querySelectorAll(`#act-clear-cond-wrap-${a.id} input[data-clear-cond]:checked`)].map(x=>x.dataset.clearCond);
      if(!a.clear_conditions.length) a.clear_conditions=['source_clear'];
    };
  });
}
})();
