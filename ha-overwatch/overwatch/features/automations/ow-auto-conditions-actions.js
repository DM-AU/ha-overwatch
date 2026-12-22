/* HA Overwatch: Automation Editor, part 4 of 6. Condition cards and action cards. */
(function () {
'use strict';
const AU = window.OW_AutoInternal || (window.OW_AutoInternal = {});

AU.conditionCard = conditionCard;
AU.actionCard = actionCard;

/* ════════════════════════════════════════════════════════════
 * CONDITION CARDS
 * ═══════════════════════════════════════════════════════════ */
function conditionCard(c) {
  let inner = '';
  if (c.type === 'time') {
    const useEntity = c.time_mode === 'entity';
    inner = `
      <div style="display:flex;gap:6px;margin-bottom:10px;">
        <button class="ow-time-mode-btn" data-time-mode="manual" data-cond-id="${AU.escH(c.id)}" style="${AU.timeModeBtn(!useEntity)}">⏰ Manual</button>
        <button class="ow-time-mode-btn" data-time-mode="entity" data-cond-id="${AU.escH(c.id)}" style="${AU.timeModeBtn(useEntity)}">📡 Time sensor</button>
      </div>
      ${!useEntity ? `
        <div style="display:flex;gap:12px;">
          <div style="flex:1;"><label style="${AU.labelStyle}">After</label><input id="cond-after-${c.id}" type="time" value="${AU.escH(c.after||'00:00')}" style="${AU.inputStyle}"/></div>
          <div style="flex:1;"><label style="${AU.labelStyle}">Before</label><input id="cond-before-${c.id}" type="time" value="${AU.escH(c.before||'23:59')}" style="${AU.inputStyle}"/></div>
        </div>` : `
        <label style="${AU.labelStyle}">Time sensor / input_datetime</label>
        ${AU.entityAutocomplete(`cond-time-entity-ac-${c.id}`,c.time_entity||'','sensor.* / input_datetime.* / schedule.*',null,['sensor','input_datetime','schedule'])}`}`;
  }
  if (c.type === 'entity') {
    inner = `
      <div style="margin-bottom:10px;"><label style="${AU.labelStyle}">Entity</label>${AU.entityAutocomplete(`cond-entity-ac-${c.id}`,c.entity_id||'','Search any entity…')}</div>
      <div><label style="${AU.labelStyle}">Must be in state</label><input id="cond-state-${c.id}" type="text" value="${AU.escH(c.state||'on')}" placeholder="on / off / home / …" style="${AU.inputStyle}"/></div>`;
  }
  if (c.type === 'person') {
    const persons = AU.entitiesByDomain('person');
    inner = `
      <div style="margin-bottom:10px;">
        <label style="${AU.labelStyle}">Person</label>
        ${persons.length
          ? AU.searchableCheckboxList(c.entity_ids||[], persons, `cond-person-${c.id}`)
          : AU.entityAutocomplete(`cond-person-ac-${c.id}`, c.entity_ids?.[0]||'', 'person.*', null, ['person'])}
      </div>
      <div>
        <label style="${AU.labelStyle}">Must be in state</label>
        <select id="cond-person-state-${c.id}" style="${AU.selectStyle}">
          <option value="home"     ${c.state==='home'    ?'selected':''}>Home</option>
          <option value="not_home" ${c.state==='not_home'?'selected':''}>Away (not home)</option>
        </select>
      </div>`;
  }
  if (c.type === 'device') {
    const trackers = AU.entitiesByDomain('device_tracker');
    inner = `
      <div style="margin-bottom:10px;">
        <label style="${AU.labelStyle}">Device Tracker</label>
        ${trackers.length
          ? AU.searchableCheckboxList(c.entity_ids||[], trackers, `cond-device-${c.id}`)
          : AU.entityAutocomplete(`cond-device-ac-${c.id}`, c.entity_ids?.[0]||'', 'device_tracker.*', null, ['device_tracker'])}
      </div>
      <div>
        <label style="${AU.labelStyle}">Must be in state</label>
        <select id="cond-device-state-${c.id}" style="${AU.selectStyle}">
          <option value="home"     ${c.state==='home'    ?'selected':''}>Home</option>
          <option value="not_home" ${c.state==='not_home'?'selected':''}>Away (not home)</option>
        </select>
      </div>`;
  }
  
  if (c.type === 'zone_arm') {
    inner = `<div style="margin-bottom:10px;"><label style="${AU.labelStyle}">Groups &amp; Zones</label>${AU.zoneGroupSelector(c, `cond-zg-${c.id}`)}</div><div><label style="${AU.labelStyle}">Must be</label><select id="cond-zonestate-${c.id}" style="${AU.selectStyle}"><option value="armed" ${c.state==='armed'?'selected':''}>Armed</option><option value="disarmed" ${c.state==='disarmed'?'selected':''}>Disarmed</option></select></div>`;
  }
  if (c.type === 'alarm') {
    const alarms = AU.alarmOptions();
    inner = `<div style="margin-bottom:10px;"><label style="${AU.labelStyle}">Alarms</label>${alarms.length ? AU.searchableCheckboxList(c.alarm_ids||[], alarms, `cond-alarm-${c.id}`) : '<div style="color:#a9adb2;font-size:var(--text-note);">No alarms configured.</div>'}</div><div><label style="${AU.labelStyle}">Must be</label>${AU.alarmStateSelect(`cond-alarm-state-${c.id}`, c.state, 'condition')}<div style="font-size:var(--text-note);color:#a9adb2;margin-top:4px;">With more than one alarm: all of them, except that one alarm is enough for Triggered and for a detection.</div></div>`;
  }
const labels = {time:'Time of Day', entity:'Entity State', person:'Person', device:'Device Tracker', zone_arm:'Zone Arm/Disarm', alarm:'Alarm'};
  return AU.stepCard(c.id, labels[c.type]||c.type, inner, 'cond');
}

/* ════════════════════════════════════════════════════════════
 * ACTION CARDS  (with move up/down)
 * ═══════════════════════════════════════════════════════════ */
function actionCard(a, idx, total) {
  let inner = '';
  const moveControls = `
    <div style="display:flex;gap:4px;margin-left:8px;">
      <button data-action-up="${AU.escH(a.id)}" ${idx===0?'disabled':''} title="Move up"
        style="background:none;border:1px solid rgba(255,255,255,0.1);border-radius:4px;color:${idx===0?'#333':'#666'};cursor:${idx===0?'default':'pointer'};font-size:var(--text-note);padding:1px 6px;line-height:1.4;">↑</button>
      <button data-action-down="${AU.escH(a.id)}" ${idx===total-1?'disabled':''} title="Move down"
        style="background:none;border:1px solid rgba(255,255,255,0.1);border-radius:4px;color:${idx===total-1?'#333':'#666'};cursor:${idx===total-1?'default':'pointer'};font-size:var(--text-note);padding:1px 6px;line-height:1.4;">↓</button>
    </div>`;

  if (a.type === 'siren') {
    const sirenTree = AU.sirensByGroupZone();
    const zoneSirenIds = new Set(AU.zones().flatMap(z=>z.sirens||[]));
    const extraSirens = AU.sirenEntities().filter(e=>!zoneSirenIds.has(e.entity_id));
    inner = `
      <div style="margin-bottom:10px;">
        <label style="${AU.labelStyle}">Sirens</label>
        ${sirenTree.length ? AU.deviceActionTree(sirenTree, a.entity_ids||[], `act-sirens-${a.id}`, a) : '<div style="color:#a9adb2;font-size:var(--text-note);margin-bottom:6px;">No sirens in zones.</div>'}
        ${extraSirens.length ? `<div style="margin-top:6px;"><label style="${AU.labelStyle}">Other sirens</label>${AU.searchableCheckboxList(a.entity_ids_extra||[],extraSirens,`act-sirens-extra-${a.id}`)}</div>` : ''}
      </div>
      <div><label style="${AU.labelStyle}">Action</label>
        <select id="act-siren-svc-${a.id}" style="${AU.selectStyle}">
          <option value="turn_on"  ${a.service==='turn_on' ?'selected':''}>Turn ON (activate)</option>
          <option value="turn_off" ${a.service==='turn_off'?'selected':''}>Turn OFF (silence)</option>
          <option value="toggle"   ${a.service==='toggle'  ?'selected':''}>Toggle</option>
        </select></div>`;
  }

  if (a.type === 'light') {
    const tree = AU.lightsByGroupZone();
    const otherLights = AU.entitiesByDomain('light').filter(e=>{
      const allZoneLightIds=new Set(AU.zones().flatMap(z=>z.lights||[]));
      return !allZoneLightIds.has(e.entity_id) && !AU.isEntityGhostedAnywhere(e.entity_id);
    });
    inner = `
      ${tree.length ? AU.deviceActionTree(tree, a.entity_ids_zone||[], `act-light-${a.id}`, a) : ''}
      ${otherLights.length ? '<div style="margin-bottom:10px;">' +
        '<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">' +
        '<button id="act-light-other-toggle-' + AU.escH(a.id) + '" style="background:none;border:1px solid rgba(255,255,255,0.1);border-radius:5px;color:#a9adb2;cursor:pointer;font-size:var(--text-note);padding:2px 8px;">▶ Other lights from HA (' + otherLights.length + ')</button>' +
        '</div>' +
        '<div id="act-light-other-wrap-' + AU.escH(a.id) + '" style="display:none;max-height:180px;overflow-y:auto;border-radius:8px;">' +
        AU.searchableCheckboxList([...new Set([...(a.entity_ids_other||[]), ...(a.entity_ids_zone||[]).filter(id=>otherLights.some(l=>l.entity_id===id))])], otherLights, 'act-light-other-' + a.id) +
        '</div></div>' : ''}
      ${!tree.length&&!otherLights.length?`<div style="color:#a9adb2;font-size:var(--text-note);margin-bottom:8px;">No lights found in zones.</div>`:''}
      <div><label style="${AU.labelStyle}">Action</label>
        <select id="act-light-svc-${a.id}" style="${AU.selectStyle}">
          <option value="turn_on"  ${a.service==='turn_on' ?'selected':''}>Turn ON</option>
          <option value="turn_off" ${a.service==='turn_off'?'selected':''}>Turn OFF</option>
          <option value="toggle"   ${a.service==='toggle'  ?'selected':''}>Toggle</option>
        </select></div>`;
  }

  if (a.type === 'camera') {
    const camTree = AU.camerasByGroupZone();
    const camServices = AU._haServices['camera']||[];
    // #7: Remove turn_on/turn_off — not real camera functions
    const baseServices = [
      {name:'snapshot', description:'Take a snapshot'},
      {name:'record',   description:'Start recording'},
    ];
    const baseNames = new Set(baseServices.map(s=>s.name));
    const mergedServices = [...baseServices, ...camServices.filter(s=>!baseNames.has(s.name)&&s.name!=='turn_on'&&s.name!=='turn_off')];
    inner = `
      <div style="margin-bottom:10px;">
        <label style="${AU.labelStyle}">Cameras</label>
        ${camTree.length ? AU.deviceActionTree(camTree, a.entity_ids||[], `act-cam-${a.id}`, a) : `<div style="color:#a9adb2;font-size:var(--text-note);margin-bottom:6px;">No cameras in zones — search HA:</div>${AU.entityAutocomplete(`act-cam-ac-${a.id}`,a.entity_ids?.[0]||'','camera.*',null,['camera'])}`}
      </div>
      <div style="margin-bottom:10px;"><label style="${AU.labelStyle}">Action</label>
        <select id="act-cam-svc-${a.id}" style="${AU.selectStyle}">
          ${mergedServices.map(s=>`<option value="${AU.escH(s.name)}" ${a.service===s.name?'selected':''}>${AU.escH(s.name)} — ${AU.escH(s.description)}</option>`).join('')}
        </select>
      </div>`;
  }

  if (a.type === 'notify') {
    inner = `
      <div style="margin-bottom:10px;"><label style="${AU.labelStyle}">Message</label>
        <textarea id="act-notify-msg-${a.id}" rows="3" style="${AU.inputStyle}resize:vertical;"
          placeholder="Alert message… ({{ trigger.to_state.name }} is the name of what started it)">${AU.escH(a.message||'')}</textarea>
        <div style="font-size:var(--text-note);color:#a9adb2;margin-top:3px;">💡 <code style="color:#a9adb2;">{{ trigger.to_state.name }}</code> · <code style="color:#a9adb2;">{{ states('x') }}</code> · <span id="act-notify-template-${a.id}" style="color:#0064d2;cursor:pointer;">📋 Presets ▾</span></div>
        <div id="act-notify-presets-${a.id}" style="display:none;margin-top:6px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:7px;padding:8px;"></div>
      </div>
      <div><label style="${AU.labelStyle}">Title (optional)</label><input id="act-notify-title-${a.id}" type="text" value="${AU.escH(a.title||'')}" placeholder="HA-Overwatch Alert" style="${AU.inputStyle}"/></div>
      <div style="margin-top:12px;"><label style="${AU.labelStyle}">Who to notify</label><div id="act-notify-options-${a.id}"></div></div>`;
  }

  if (a.type === 'arm') {
    // Build OW zone arm switches from zone/group hierarchy
    const armTree = AU.zoneGroupTree();
    // Also include master switch if it exists
    const masterSwitch = AU.allEntities().find(e=>e.entity_id==='switch.overwatch_master');

    function buildArmRows(tree) {
      let rows = '';
      if (masterSwitch) {
        const isSel = (a.entity_ids||[]).includes(masterSwitch.entity_id);
        rows += '<label style="display:flex;align-items:center;gap:8px;padding:5px 6px;cursor:pointer;border-radius:5px;background:rgba(255,255,255,0.04);margin-bottom:4px;">' +
          '<input type="checkbox" data-arm-cb value="' + AU.escH(masterSwitch.entity_id) + '" ' + (isSel?'checked':'') + ' style="accent-color:#0064d2;">' +
          '<span style="font-size:var(--text-small);font-weight:600;color:#ccc;">All Zones (master)</span>' +
          AU.stateBadge(false, masterSwitch.state==='on', 'normal', 'arm') + '</label>';
      }
      tree.forEach(node=>{
        if (node.type==='floor') {
          const fCollapsed = !!AU._collapsedSteps['armf-'+node.id];
          const allFloorEids = [
            ...(node.groups||[]).map(g=>'switch.overwatch_zone_group_'+(AU.nameSlug(g.name)||g.id)),
            ...(node.ungrouped||[]).map(z=>'switch.overwatch_zone_'+(AU.nameSlug(z.name)||z.id)),
          ];
          const fAllSel = allFloorEids.length && allFloorEids.every(e=>(a.entity_ids||[]).includes(e));
          rows += '<div>' +
            '<div style="display:flex;align-items:center;gap:5px;padding:4px 6px;background:rgba(255,255,255,0.03);border-radius:4px;margin-bottom:2px;">' +
            '<button data-armf-collapse="' + AU.escH(node.id) + '" style="background:none;border:none;color:#a9adb2;cursor:pointer;font-size:var(--text-note);padding:0 2px;">' + (fCollapsed?'▶':'▼') + '</button>' +
            '<label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;">' +
            '<input type="checkbox" data-armf-cb value="' + AU.escH(node.id) + '" ' + (fAllSel?'checked':'') + ' style="accent-color:#0064d2;flex-shrink:0;">' +
            '<span style="font-size:var(--text-note);font-weight:700;color:#aaa;">' + AU.escH(node.name) + '</span>' +
            '</label></div>';
          const armFlCh = (node.groups||[]).map(g=>buildGroupArmRow(g,12,node.id)).join('')+(node.ungrouped||[]).map(z=>buildZoneArmRow(z,12)).join('');
          rows += '<div data-ow-children="armf-' + AU.escH(node.id) + '"' + (fCollapsed?' style="display:none"':'') + '>' + armFlCh + '</div>';
          rows += '</div>';
        } else if (node.type==='group') {
          rows += buildGroupArmRow(node, 6, null);
        } else if (node.type==='ungrouped') {
          (node.ungrouped||node.zones||[]).forEach(z=>{ rows += buildZoneArmRow(z, 6); });
        }
      });
      return rows;
    }
    function buildGroupArmRow(g, indent, floorId) {
      indent = indent || 6;
      const slug = AU.nameSlug(g.name)||g.id;
      const geid = 'switch.overwatch_zone_group_' + slug;
      const isSel = (a.entity_ids||[]).includes(geid);
      const gKey = 'armg-'+g.id+(floorId?'-'+floorId:'');
      const armGroupKey = g.id+(floorId?'-'+floorId:'');
      const gC = AU._collapsedSteps[gKey] !== false; // collapsed by default
      const memberZones = (g.zones||[]);
      // Compute partial: some zones checked but not group switch itself
      const zoneEids = memberZones.map(z=>'switch.overwatch_zone_'+(AU.nameSlug(z.name)||z.id));
      const checkedZones = zoneEids.filter(e=>(a.entity_ids||[]).includes(e)).length;
      const zoneRows = memberZones.map(z=>buildZoneArmRow(z, indent, OW_GroupFloors.split(AU.home(), g.id).group)).join('');
      return '<div data-arm-group="'+AU.escH(armGroupKey)+'">' +
        '<div style="display:flex;align-items:center;gap:5px;padding:3px 6px;padding-left:'+indent+'px;">' +
        (memberZones.length ? '<button data-armg-collapse="'+AU.escH(gKey)+'" style="background:none;border:none;color:#a9adb2;cursor:pointer;font-size:var(--text-note);padding:0 2px;">'+(gC?'▶':'▼')+'</button>' : '<span style="width:14px;flex-shrink:0;"></span>') +
        '<label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;">' +
        '<input type="checkbox" data-arm-grp-cb="'+AU.escH(armGroupKey)+'" data-arm-grp-eid="'+AU.escH(geid)+'" '+( isSel?'checked':'')+' style="accent-color:#0064d2;flex-shrink:0;">' +
        '<span style="font-size:var(--text-small);font-weight:600;color:#ccc;">' + AU.escH(g.name) + '</span>' +
        AU.stateBadge(false, g.armed, 'normal', 'arm') +
        '</label></div>' +
        '<div data-ow-children="'+AU.escH(gKey)+'"' + (gC?' style="display:none"':'') + '>' + zoneRows + '</div>' +
        '</div>';
    }
    function buildZoneArmRow(z, groupIndent, groupId) {
      // indent: same as group, then add spacer for button + extra step
      const indent = groupIndent || 6;
      const slug = AU.nameSlug(z.name)||z.id;
      const eid = 'switch.overwatch_zone_' + slug;
      const parentGroup = AU.groups().find(gr => gr.id === groupId);
      const parentGroupEid = parentGroup ? 'switch.overwatch_zone_group_' + (AU.nameSlug(parentGroup.name)||parentGroup.id) : '';
      const isSel = (a.entity_ids||[]).includes(eid) || (!!parentGroupEid && (a.entity_ids||[]).includes(parentGroupEid));
      // padding-left = group indent + 14px (button) + 10px (step) = indent+24
      return '<div style="display:flex;align-items:center;padding:2px 6px;padding-left:'+(indent+14)+'px;">' +
        '<span style="width:14px;flex-shrink:0;"></span>' +
        '<label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;">' +
        '<input type="checkbox" data-arm-zone-cb="'+AU.escH(eid)+'" data-arm-group-id="'+AU.escH(groupId||'')+'" '+( isSel?'checked':'')+' style="accent-color:#0064d2;flex-shrink:0;">' +
        '<span style="font-size:var(--text-note);color:#bbb;">' + AU.escH(z.name||z.id) + '</span>' +
        AU.stateBadge(false, AU.zoneArmed(z), 'normal', 'arm') +
        '</label></div>';
    }

    const alarms = AU.alarmOptions();
    inner = `
      <div style="margin-bottom:10px;">
        <label style="${AU.labelStyle}">Alarms</label>
        ${alarms.length ? AU.searchableCheckboxList(a.alarm_ids||[], alarms, `act-arm-alarms-${a.id}`) : '<div style="color:#a9adb2;font-size:var(--text-note);">No alarms configured.</div>'}
        <div style="font-size:var(--text-note);color:#a9adb2;margin-top:4px;">Arming or disarming an alarm does the same to every zone in it.</div>
      </div>
      <div style="margin-bottom:10px;">
        <label style="${AU.labelStyle}">Zones and groups</label>
        <div id="act-arm-zones-${a.id}" style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:8px;">
          ${buildArmRows(armTree)||'<div style="color:#a9adb2;font-size:var(--text-note);">No OW zone switches found.</div>'}
        </div>
      </div>
      <div>
        <label style="${AU.labelStyle}">Action</label>
        <select id="act-arm-svc-${a.id}" style="${AU.selectStyle}">
          <option value="turn_on"  ${!['turn_off','toggle'].includes(a.service)?'selected':''}>Arm (turn on)</option>
          <option value="turn_off" ${a.service==='turn_off'?'selected':''}>Disarm (turn off)</option>
          <option value="toggle"   ${a.service==='toggle'  ?'selected':''}>Toggle</option>
        </select>
      </div>`;
  }

  if (a.type === 'camera_view') {
    const camViewAll = AU.allEntities().filter(e=>e.entity_id.startsWith('switch.overwatch_camera_')).sort((a,b)=>a.entity_id.localeCompare(b.entity_id));
    const findSw = (...ids) => camViewAll.find(e => ids.filter(Boolean).includes(e.entity_id));
    const objectSlug = o => AU.nameSlug(o?.name || '') || o?.id;
    const camSwitchId = camId => 'switch.overwatch_camera_' + String(camId || '').replace(/^camera\./,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');
    const camName = camId => AU.haStates()[camId]?.attributes?.friendly_name || camId.split('.').pop().replace(/_/g,' ');
    const zoneCamRows = z => (z.cameras || []).map(camId => {
      const sw = findSw(camSwitchId(camId));
      return sw ? { entity_id: sw.entity_id, name: camName(camId), source: camId, state: sw.state } : null;
    }).filter(Boolean);
    const floorList = AU.ow().floors || [];
    const firstFloorId = floorList[0]?.id;
    const belongsToFloor = (z, f) => z && (z.floor_id === f.id || (!z.floor_id && f.id === firstFloorId));
    const selected = a.entity_ids || [];
    const masterSw = findSw('switch.overwatch_camera_all');
    const floorRows = floorList.map(f => {
      const floorSw = findSw(`switch.overwatch_camera_floor_${f.id}`, `switch.overwatch_camera_floor_${objectSlug(f)}`);
      const groupRows = AU.groups().map(g => {
        const gZones = (g.zone_ids || []).map(id => AU.zones().find(z=>z.id===id)).filter(z => belongsToFloor(z, f));
        if (!gZones.length) return null;
        const gsw = findSw(`switch.overwatch_camera_group_${g.id}`, `switch.overwatch_camera_group_${objectSlug(g)}`);
        return { id:g.id, name:g.name || g.id, sw:gsw, zones:gZones.map(z => ({ id:z.id, name:z.name || z.id, sw:findSw(`switch.overwatch_camera_zone_${z.id}`, `switch.overwatch_camera_zone_${objectSlug(z)}`), cameras:zoneCamRows(z) })) };
      }).filter(Boolean);
      return { id:f.id, name:f.name || f.id, sw:floorSw, groups:groupRows };
    }).filter(f => f.groups.length);
    const renderCamCb = (entityId, checked, extraAttrs='') => `<input type="checkbox" data-camview-cb value="${AU.escH(entityId)}" ${extraAttrs} ${checked?'checked':''} style="accent-color:#0064d2;flex-shrink:0;">`;
    inner = `
      <div style="margin-bottom:10px;">
        <label style="${AU.labelStyle}">Camera views (HA-Overwatch switches)</label>
        <div id="act-camview-zones-${a.id}" style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:6px;">
          ${masterSw ? `<label style="display:flex;align-items:center;gap:8px;padding:4px 6px;cursor:pointer;border-radius:4px;background:rgba(255,255,255,0.04);margin-bottom:4px;">${renderCamCb(masterSw.entity_id, selected.includes(masterSw.entity_id), 'data-cv-master-cb')}<span style="font-size:var(--text-small);font-weight:600;color:#ccc;">All cameras (master)</span></label>` : ''}
          ${floorRows.map(fl=>{
            const fCollapsed=!!AU._collapsedSteps['cvf-'+fl.id];
            const fVal = fl.sw?.entity_id || '';
            const fChecked = fVal && selected.includes(fVal);
            const groupsHtml = fl.groups.map(g=>{
              const gC = AU._collapsedSteps['cvg-'+fl.id+'-'+g.id]!==false;
              const gVal = g.sw?.entity_id || '';
              const gChecked = fChecked || (gVal && selected.includes(gVal));
              const zonesHtml = g.zones.map(z=>{
                const zC = AU._collapsedSteps['cvz-'+z.id]!==false;
                const zVal = z.sw?.entity_id || '';
                const zChecked = gChecked || (zVal && selected.includes(zVal));
                const camsHtml = z.cameras.map(cam => `<div data-cv-camera-row style="display:flex;align-items:center;padding:2px 6px 2px 46px;"><span style="width:12px;flex-shrink:0;"></span><label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;min-width:0;">${renderCamCb(cam.entity_id, zChecked || selected.includes(cam.entity_id), 'data-cv-camera-cb')}<span style="font-size:var(--text-note);color:#bbb;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${AU.escH(cam.name)}</span>${AU.entityStateBadge(cam.entity_id, cam.state, 'small')}</label></div>`).join('');
                return `<div data-cv-zone="${AU.escH(z.id)}"><div style="display:flex;align-items:center;gap:5px;padding:2px 6px 2px 30px;">${z.cameras.length?`<button data-cvz-collapse="${AU.escH(z.id)}" style="background:none;border:none;color:#a9adb2;cursor:pointer;font-size:var(--text-note);padding:0 2px;">${zC?'▶':'▼'}</button>`:'<span style="width:12px;"></span>'}<label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;min-width:0;">${zVal?renderCamCb(zVal, zChecked, 'data-cv-zone-cb'):'<input type="checkbox" data-cv-zone-cb style="accent-color:#0064d2;flex-shrink:0;">'}<span style="font-size:var(--text-note);color:#bbb;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${AU.escH(z.name)}</span>${zVal?'<span style="font-size:var(--text-note);color:#a9adb2;">zone</span>':''}</label></div><div data-ow-children="cvz-${AU.escH(z.id)}"${zC?' style="display:none"':''}>${camsHtml}</div></div>`;
              }).join('');
              return `<div data-cv-group="${AU.escH(g.id)}"><div style="display:flex;align-items:center;gap:5px;padding:2px 6px 2px 14px;">${g.zones.length?`<button data-cvg-collapse="${AU.escH(fl.id+'-'+g.id)}" style="background:none;border:none;color:#a9adb2;cursor:pointer;font-size:var(--text-note);padding:0 2px;">${gC?'▶':'▼'}</button>`:'<span style="width:12px;"></span>'}<label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;min-width:0;">${gVal?renderCamCb(gVal, gChecked, 'data-cv-group-cb'):'<input type="checkbox" data-cv-group-cb style="accent-color:#0064d2;flex-shrink:0;">'}<span style="font-size:var(--text-note);font-weight:600;color:#ccc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${AU.escH(g.name)}</span>${gVal?'<span style="font-size:var(--text-note);color:#a9adb2;">group</span>':''}</label></div><div data-ow-children="cvg-${AU.escH(fl.id+'-'+g.id)}"${gC?' style="display:none"':''}>${zonesHtml}</div></div>`;
            }).join('');
            return `<div data-cv-floor="${AU.escH(fl.id)}"><div style="display:flex;align-items:center;gap:5px;padding:3px 6px;background:rgba(255,255,255,0.03);border-radius:4px;margin-bottom:2px;"><button data-cvf-collapse="${AU.escH(fl.id)}" style="background:none;border:none;color:#a9adb2;cursor:pointer;font-size:var(--text-note);padding:0 2px;">${fCollapsed?'▶':'▼'}</button><label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;min-width:0;">${fVal?renderCamCb(fVal, fChecked, 'data-cv-floor-cb'):'<input type="checkbox" data-cv-floor-cb style="accent-color:#0064d2;flex-shrink:0;">'}<span style="font-size:var(--text-note);font-weight:700;color:#aaa;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${AU.escH(fl.name)}</span>${fVal?'<span style="font-size:var(--text-note);color:#a9adb2;">floor</span>':''}</label></div><div data-ow-children="cvf-${AU.escH(fl.id)}"${fCollapsed?' style="display:none"':''}>${groupsHtml}</div></div>`;
          }).join('')}
          ${!floorRows.length && !masterSw ? '<div style="color:#a9adb2;font-size:var(--text-note);">No OW camera view switches found.</div>' : ''}
        </div>
      </div>
      <div><label style="${AU.labelStyle}">Action</label><select id="act-camview-svc-${a.id}" style="${AU.selectStyle}"><option value="turn_on"  ${a.service==='turn_on' ||!a.service?'selected':''}>Turn ON (show cameras)</option><option value="turn_off" ${a.service==='turn_off'?'selected':''}>Turn OFF (hide cameras)</option><option value="toggle"   ${a.service==='toggle'  ?'selected':''}>Toggle</option></select></div>`;
  }
  if (a.type === 'entity') {
    inner = `
      <div style="margin-bottom:10px;"><label style="${AU.labelStyle}">Entity</label>${AU.entityAutocomplete(`act-entity-ac-${a.id}`,a.entity_id||'','Search any entity…')}</div>
      <div><label style="${AU.labelStyle}">Service</label>
        <select id="act-entity-svc-${a.id}" style="${AU.selectStyle}">
          <option value="turn_on"  ${a.service==='turn_on' ?'selected':''}>turn_on</option>
          <option value="turn_off" ${a.service==='turn_off'?'selected':''}>turn_off</option>
          <option value="toggle"   ${a.service==='toggle'  ?'selected':''}>toggle</option>
        </select></div>`;
  }

  const labels={siren:'Siren',light:'Light',camera:'Camera',camera_view:'Camera View',notify:'Notify',arm:'Arm/Disarm',entity:'Other Entity'};
  AU.normaliseActionControls(a);
  inner = AU.actionLayoutHtml(a, labels[a.type]||a.type, inner);
  return AU.stepCard(a.id, labels[a.type]||a.type, inner, 'action', moveControls, AU.actionSummary(a));
}
})();
