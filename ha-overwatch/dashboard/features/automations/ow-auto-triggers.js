/* HA Overwatch: Automation Editor, part 3 of 6. Trigger cards and the zone and group selector. */
(function () {
'use strict';
const AU = window.OW_AutoInternal || (window.OW_AutoInternal = {});

AU.triggerCard = triggerCard;
AU.zoneGroupSelector = zoneGroupSelector;
AU.wireZoneGroupSelector = wireZoneGroupSelector;
AU.wireSensorHierarchicalSelector = wireSensorHierarchicalSelector;
AU.stateBadge = stateBadge;
AU.entityStateBadge = entityStateBadge;

/* ════════════════════════════════════════════════════════════
 * TRIGGER CARDS
 * ═══════════════════════════════════════════════════════════ */
function triggerCard(t) {
  let inner = '';
  const _fp = (t.for_duration||'').split(':');
  const _fH = _fp[0]||'', _fM = _fp[1]||'', _fS = _fp[2]||'';
  const forField = `
    <div style="margin-top:10px;">
      <label style="${AU.labelStyle}">For duration (optional — trigger only after held this long)</label>
      <div style="display:flex;align-items:center;gap:6px;">
        <div style="flex:1;">
          <input id="trig-for-h-${t.id}" type="number" min="0" max="23" value="${AU.escH(_fH)}"
            placeholder="0" style="${AU.inputStyle}text-align:center;" autocomplete="off"/>
          <div style="font-size:9px;color:#444;text-align:center;margin-top:2px;">Hours</div>
        </div>
        <span style="color:#555;font-size:18px;padding-bottom:14px;">:</span>
        <div style="flex:1;">
          <input id="trig-for-m-${t.id}" type="number" min="0" max="59" value="${AU.escH(_fM)}"
            placeholder="0" style="${AU.inputStyle}text-align:center;" autocomplete="off"/>
          <div style="font-size:9px;color:#444;text-align:center;margin-top:2px;">Minutes</div>
        </div>
        <span style="color:#555;font-size:18px;padding-bottom:14px;">:</span>
        <div style="flex:1;">
          <input id="trig-for-s-${t.id}" type="number" min="0" max="59" value="${AU.escH(_fS)}"
            placeholder="0" style="${AU.inputStyle}text-align:center;" autocomplete="off"/>
          <div style="font-size:9px;color:#444;text-align:center;margin-top:2px;">Seconds</div>
        </div>
      </div>
    </div>`;

  if (t.type === 'zone' || t.type === 'zone_arm') {
    const isArm = t.type === 'zone_arm';
    inner = `
      ${!isArm ? AU.triggerFiltersHtml(t) : ''}
      <div style="margin-bottom:10px;">
        <label style="${AU.labelStyle}">Groups &amp; Zones</label>
        ${zoneGroupSelector(t, `trig-zg-${t.id}`)}
      </div>
      <div>
        <label style="${AU.labelStyle}">${isArm?'State changes to':'Event'}</label>
        ${isArm ? `
          <select id="trig-armstate-${t.id}" style="${AU.selectStyle}">
            <option value="armed"    ${t.state==='armed'   ?'selected':''}>Armed</option>
            <option value="disarmed" ${t.state==='disarmed'?'selected':''}>Disarmed</option>
          </select>` : `
          <select id="trig-event-${t.id}" style="${AU.selectStyle}">
            <option value="triggered" ${t.event==='triggered'?'selected':''}>Sensor triggered (active)</option>
            <option value="cleared"   ${t.event==='cleared'  ?'selected':''}>Sensor cleared (inactive)</option>
          </select>`}
      </div>
      ${forField}`;
  }

  if (t.type === 'sensor' || t.type === 'door') {
    const isDoor = t.type === 'door';
    inner = `
      <div style="margin-bottom:10px;">
        <label style="${AU.labelStyle}">${isDoor ? 'Door / Window sensors from zones' : 'Sensors from zones'}</label>
        ${isDoor ? `<div style="font-size:11px;color:#555;margin-bottom:4px;">Shows only sensors configured in each zone's <strong style="color:#888;">Doors</strong> tab. Add window contact sensors there to include them here.</div>` : ''}
        ${sensorsHierarchicalSelector(
          t.entity_ids||[],
          isDoor ? `trig-door-${t.id}` : `trig-sensor-${t.id}`,
          isDoor ? AU.doorSensorsForZone : null
        )}
      </div>
      <div>
        <label style="${AU.labelStyle}">State</label>
        <select id="trig-${isDoor?'door':'sensor'}state-${t.id}" style="${AU.selectStyle}">
          <option value="on"  ${t.state==='on' ?'selected':''}>Triggered / Open / Active</option>
          <option value="off" ${t.state==='off'?'selected':''}>Clear / Closed / Inactive</option>
        </select>
      </div>
      ${forField}`;
  }

  if (t.type === 'person') {
    const persons = AU.entitiesByDomain('person');
    inner = `
      <div style="margin-bottom:10px;">
        <label style="${AU.labelStyle}">Person</label>
        ${persons.length ? AU.searchableCheckboxList(t.entity_ids||[],persons,`trig-person-${t.id}`) : AU.entityAutocomplete(`trig-person-ac-${t.id}`,t.entity_ids?.[0]||'','person.*',null,['person'])}
      </div>
      <div>
        <label style="${AU.labelStyle}">State</label>
        <select id="trig-personstate-${t.id}" style="${AU.selectStyle}">
          <option value="home"     ${t.state==='home'    ?'selected':''}>Home</option>
          <option value="not_home" ${t.state==='not_home'?'selected':''}>Away (not home)</option>
        </select>
      </div>
      ${forField}`;
  }

  if (t.type === 'device') {
    const trackers = AU.entitiesByDomain('device_tracker');
    inner = `
      <div style="margin-bottom:10px;">
        <label style="${AU.labelStyle}">Device Tracker</label>
        ${trackers.length ? AU.searchableCheckboxList(t.entity_ids||[],trackers,`trig-device-${t.id}`) : AU.entityAutocomplete(`trig-device-ac-${t.id}`,t.entity_ids?.[0]||'','device_tracker.*',null,['device_tracker'])}
      </div>
      <div>
        <label style="${AU.labelStyle}">State</label>
        <select id="trig-devicestate-${t.id}" style="${AU.selectStyle}">
          <option value="home"     ${t.state==='home'    ?'selected':''}>Home</option>
          <option value="not_home" ${t.state==='not_home'?'selected':''}>Away</option>
        </select>
      </div>
      ${forField}`;
  }

  if (t.type === 'alarm') {
    const alarms = AU.alarmOptions();
    inner = `<div style="margin-bottom:10px;"><label style="${AU.labelStyle}">Alarms</label>${alarms.length ? AU.searchableCheckboxList(t.alarm_ids||[], alarms, `trig-alarm-${t.id}`) : '<div style="color:#555;font-size:11px;">No alarms configured.</div>'}</div><div><label style="${AU.labelStyle}">Event</label><select id="trig-alarm-event-${t.id}" style="${AU.selectStyle}"><option value="enabled" ${t.event==='enabled'?'selected':''}>Enabled</option><option value="disabled" ${t.event==='disabled'?'selected':''}>Disabled</option><option value="triggered" ${t.event==='triggered'?'selected':''}>Triggered</option><option value="cleared" ${t.event==='cleared'?'selected':''}>Cleared</option></select></div>${forField}`;
  }

  if (t.type === 'entity') {
    inner = `
      <div style="margin-bottom:10px;">
        <label style="${AU.labelStyle}">Entity</label>
        ${AU.entityAutocomplete(`trig-entity-ac-${t.id}`,t.entity_id||'','Search any entity…')}
      </div>
      <div>
        <label style="${AU.labelStyle}">State becomes</label>
        <input id="trig-to-${t.id}" type="text" value="${AU.escH(t.to||'on')}" placeholder="on / off / home / triggered / …" style="${AU.inputStyle}"/>
      </div>
      ${forField}`;
  }

  const labels={zone:'Zone Event',zone_arm:'Zone Arm/Disarm',sensor:'Sensor',door:'Door / Window',person:'Person',device:'Device Tracker',entity:'Entity State',alarm:'Alarm'};
  return AU.stepCard(t.id, labels[t.type]||t.type, inner, 'trigger');
}

/* ── Zone/Group selector for zone event / zone_arm triggers ── */
function zoneGroupSelector(t, id) {
  const tree = AU.zoneGroupTree();
  const selZones = t.zone_ids||[];
  const selGroups = t.group_ids||[];
  const showSensors = (t.type === 'zone');
  const badgeContext = t.type === 'zone' ? 'event' : 'arm';

  function renderTree() {
    return tree.map(node => {
      if (node.type === 'ungrouped') {
        return node.zones.map(z => zoneRow(z, selZones, selGroups, null, showSensors, badgeContext)).join('');
      }
      if (node.type === 'floor') {
        const fCollapsed = !!AU._collapsedSteps['zf-' + node.id];
        const fTriggered = node.groups.some(g=>g.triggered) || node.ungrouped.some(z=>AU.zoneTriggered(z));
        const fArmed = node.groups.some(g=>g.armed) || node.ungrouped.some(z=>AU.zoneArmed(z));
        const children = '<div data-ow-children="zf-' + AU.escH(node.id) + '" style="padding-left:8px;' + (fCollapsed?'display:none;':'') + '">' +
          node.groups.map(g => zoneGroupBlock(g, selZones, selGroups, showSensors, badgeContext)).join('') +
          node.ungrouped.map(z => zoneRow(z, selZones, selGroups, null, showSensors, badgeContext)).join('') +
          '</div>';
        return '<div data-zg-floor="' + AU.escH(node.id) + '" data-scbl-item data-scbl-label="' + AU.escH(node.name) + '">' +
          '<div style="display:flex;align-items:center;padding:5px 6px;gap:5px;background:rgba(255,255,255,0.03);border-radius:5px;margin-bottom:2px;">' +
          '<button data-flo-collapse="' + AU.escH(node.id) + '" style="background:none;border:none;color:#666;cursor:pointer;font-size:10px;padding:0 2px;">' + (fCollapsed?'▶':'▼') + '</button>' +
          '<label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;">' +
          '<input type="checkbox" data-flo-cb="' + AU.escH(node.id) + '" ' + (node.groups.every(g=>g.zones.every(z=>selZones.includes(z.id)))&&node.ungrouped.every(z=>selZones.includes(z.id))?'checked':'') + ' style="accent-color:#0064d2;flex-shrink:0;">' +
          '<span style="font-size:11px;font-weight:700;color:#aaa;text-transform:uppercase;letter-spacing:0.06em;">' + AU.escH(node.name) + '</span>' +
          stateBadge(fTriggered, fArmed, 'normal', badgeContext) +
          '</label>' +
          '</div>' + children + '</div>';
      }
      return zoneGroupBlock(node, selZones, selGroups, showSensors, badgeContext);
    }).join('');
  }

  return '<div id="' + AU.escH(id) + '" class="ow-scbl" style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:8px;overflow:hidden;">' +
    '<div style="position:relative;border-bottom:1px solid rgba(255,255,255,0.06);">' +
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" style="position:absolute;left:9px;top:50%;transform:translateY(-50%);opacity:0.35;pointer-events:none;"><circle cx="11" cy="11" r="7" stroke="white" stroke-width="2.5"/><path d="M16 16L21 21" stroke="white" stroke-width="2.5" stroke-linecap="round"/></svg>' +
    '<input type="text" placeholder="Filter zones\u2026" autocomplete="off"' +
    ' style="width:100%;background:none;border:none;color:#ccc;padding:7px 10px 7px 28px;font-size:12px;outline:none;box-sizing:border-box;"' +
    ' data-scbl-filter="1"' +
    '/>' +
    '</div>' +
    '<div style="padding:4px;">' + renderTree() + '</div>' +
    '</div>';
}

function zoneGroupBlock(g, selZones, selGroups, showSensors, badgeContext) {
  const gId = AU.escH(g.id);
  // Collapsed by default unless something is selected inside
  const hasSelection = g.zones.some(z=>selZones.includes(z.id)) || selGroups.includes(g.id);
  const gCollapsed = !hasSelection && (AU._collapsedSteps['zg-' + g.id] !== false);
  const someSelected = hasSelection;
  const children = '<div data-ow-children="zg-' + gId + '" style="padding-left:16px;' + (gCollapsed?'display:none;':'') + '">' +
    g.zones.map(z => zoneRow(z, selZones, selGroups, g.id, showSensors, badgeContext)).join('') +
    '</div>';
  return '<div data-zg-group="' + gId + '" data-scbl-item data-scbl-label="' + AU.escH(g.name) + '">' +
    '<div style="display:flex;align-items:center;padding:4px 6px;gap:6px;">' +
    '<button data-grp-collapse="' + gId + '" style="background:none;border:none;color:#555;cursor:pointer;font-size:10px;padding:0 2px;flex-shrink:0;">' + (gCollapsed?'▶':'▼') + '</button>' +
    '<label style="display:flex;align-items:center;gap:7px;cursor:pointer;flex:1;">' +
    '<input type="checkbox" data-grp-cb="' + gId + '" ' + (someSelected?'checked':'') + ' style="accent-color:#0064d2;flex-shrink:0;">' +
    '<span style="font-size:12px;font-weight:600;color:#ccc;">' + AU.escH(g.name) + '</span>' +
    stateBadge(g.triggered, g.armed, 'normal', badgeContext) +
    '</label></div>' + children + '</div>';
}

function zoneRow(z, selZones, selGroups, groupId, showSensors, badgeContext='auto') {
  const zId = AU.escH(z.id);
  const sensors = showSensors ? AU.zoneTriggerSensorIds(z, true) : [];
  const hasSensors = showSensors && sensors.length > 0;
  const zSelected = selZones.includes(z.id);
  // Zones collapsed by default unless selected
  const zCollapsed = hasSensors && !zSelected && (AU._collapsedSteps['zzr-' + z.id] !== false);
  const state = stateBadge(AU.zoneTriggered(z), AU.zoneArmed(z), 'normal', badgeContext);
  const expandBtn = hasSensors
    ? '<button data-zone-sensor-collapse="' + zId + '" style="background:none;border:none;color:#444;cursor:pointer;font-size:9px;padding:0 2px;flex-shrink:0;">' + (zCollapsed?'▶':'▼') + '</button>'
    : '<span style="width:14px;flex-shrink:0;"></span>';
  const sensorRows = hasSensors ?
    '<div data-ow-children="zzr-' + zId + '" style="padding-left:20px;border-left:2px solid rgba(255,255,255,0.06);margin-left:6px;' + (zCollapsed?'display:none;':'') + '">' + sensors.map(eid => {
      const fn = (AU.haStates()[eid]?.attributes?.friendly_name) || eid.split('.').pop().replace(/_/g,' ');
      const st = AU.haStates()[eid]?.state;
      return '<label style="display:flex;align-items:center;gap:7px;padding:2px 4px;cursor:pointer;border-radius:4px;" onmouseenter="this.style.background=\'rgba(255,255,255,0.04)\'" onmouseleave="this.style.background=\'\'">' +
        '<input type="checkbox" data-sensor-cb value="' + AU.escH(eid) + '" data-zone-id="' + zId + '" ' + (zSelected ? 'checked' : '') + ' style="accent-color:#0064d2;flex-shrink:0;">' +
        '<span style="flex:1;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + AU.escH(fn) + '</span>' +
        (st !== undefined ? stateBadge(st==='on', null, 'small') : '') +
        '</label>';
    }).join('') + '</div>' : '';
  return '<div data-zg-zone="' + zId + '" data-scbl-item data-scbl-label="' + AU.escH(z.name||z.id) + '">' +
    '<div style="display:flex;align-items:center;padding:4px 6px;gap:6px;">' +
    expandBtn +
    '<label style="display:flex;align-items:center;gap:7px;cursor:pointer;flex:1;">' +
    '<input type="checkbox" data-zone-cb="' + zId + '" data-group-id="' + AU.escH(groupId||'') + '"' + (zSelected?' checked':'') + ' style="accent-color:#0064d2;flex-shrink:0;">' +
    '<span style="font-size:11px;color:#bbb;">' + AU.escH(z.name||z.id) + '</span>' +
    state + '</label></div>' + sensorRows + '</div>';
}


function wireZoneGroupSelector(t, id) {
  const el = AU._panelEl?.querySelector(`#${CSS.escape(id)}`);
  if (!el) return;

  el.querySelectorAll('[data-flo-collapse]').forEach(btn=>{
    btn.onclick=e=>{e.stopPropagation();e.preventDefault();const key='zf-'+btn.dataset.floCollapse;const ch=btn.parentElement?.nextElementSibling;const nowC=ch&&ch.style.display==='none';AU._collapsedSteps[key]=!nowC;if(ch)ch.style.display=nowC?'':'none';btn.textContent=nowC?'▼':'▶';};
  });
  el.querySelectorAll('[data-grp-collapse]').forEach(btn=>{
    btn.onclick=e=>{e.stopPropagation();e.preventDefault();const key='zg-'+btn.dataset.grpCollapse;const ch=btn.parentElement?.nextElementSibling;const nowC=ch&&ch.style.display==='none';AU._collapsedSteps[key]=!nowC;if(ch)ch.style.display=nowC?'':'none';btn.textContent=nowC?'▼':'▶';};
  });
  el.querySelectorAll('[data-zone-sensor-collapse]').forEach(btn=>{
    btn.onclick=e=>{e.stopPropagation();e.preventDefault();const key='zzr-'+btn.dataset.zoneSensorCollapse;const ch=btn.parentElement?.nextElementSibling;const nowC=ch&&ch.style.display==='none';AU._collapsedSteps[key]=!nowC;if(ch)ch.style.display=nowC?'':'none';btn.textContent=nowC?'▼':'▶';};
  });

  function allZoneCbsIn(c) { return [...c.querySelectorAll('[data-zone-cb]')]; }
  function collectSelections() {
    t.zone_ids  = [...el.querySelectorAll('[data-zone-cb]:checked')].map(cb=>cb.dataset.zoneCb);
    t.group_ids = [...el.querySelectorAll('[data-grp-cb]:checked')]
      .filter(cb=>!cb.indeterminate).map(cb=>cb.dataset.grpCb)
      .filter(gid=>{ const grp=AU.groups().find(g=>g.id===gid); return grp&&(grp.zone_ids||[]).every(zid=>t.zone_ids.includes(zid)); });
  }
  function updateParentsZG(zoneCb) {
    const grpDiv=zoneCb.closest('[data-zg-group]');
    if(grpDiv){const grpCb=grpDiv.querySelector('[data-grp-cb]');if(grpCb){const zc=allZoneCbsIn(grpDiv);const n=zc.filter(c=>c.checked).length;grpCb.indeterminate=n>0&&n<zc.length;if(!grpCb.indeterminate)grpCb.checked=(n===zc.length);}}
    const flDiv=zoneCb.closest('[data-zg-floor]');
    if(flDiv){const flCb=flDiv.querySelector('[data-flo-cb]');if(flCb){const zc=allZoneCbsIn(flDiv);const n=zc.filter(c=>c.checked).length;flCb.indeterminate=n>0&&n<zc.length;if(!flCb.indeterminate)flCb.checked=(n===zc.length);}}
  }
  el.querySelectorAll('[data-flo-cb]').forEach(flCb=>{
    flCb.onchange=()=>{
      const flDiv=flCb.closest('[data-zg-floor]');
      if(flDiv){allZoneCbsIn(flDiv).forEach(zc=>zc.checked=flCb.checked);flDiv.querySelectorAll('[data-grp-cb]').forEach(gc=>{gc.checked=flCb.checked;gc.indeterminate=false;});flDiv.querySelectorAll('[data-sensor-cb]').forEach(sc=>sc.checked=flCb.checked);}
      flCb.indeterminate=false;collectSelections();
    };
  });
  el.querySelectorAll('[data-grp-cb]').forEach(grpCb=>{
    grpCb.onchange=()=>{
      const grpDiv=grpCb.closest('[data-zg-group]');
      if(grpDiv){allZoneCbsIn(grpDiv).forEach(zc=>zc.checked=grpCb.checked);grpDiv.querySelectorAll('[data-sensor-cb]').forEach(sc=>sc.checked=grpCb.checked);}
      grpCb.indeterminate=false;
      const flDiv=grpCb.closest('[data-zg-floor]');
      if(flDiv){const flCb=flDiv.querySelector('[data-flo-cb]');if(flCb){const zc=allZoneCbsIn(flDiv);const n=zc.filter(c=>c.checked).length;flCb.indeterminate=n>0&&n<zc.length;if(!flCb.indeterminate)flCb.checked=(n===zc.length);}}
      collectSelections();
    };
  });
  el.querySelectorAll('[data-zone-cb]').forEach(zoneCb=>{
    zoneCb.onchange=()=>{
      el.querySelectorAll(`[data-sensor-cb][data-zone-id="${CSS.escape(zoneCb.dataset.zoneCb)}"]`).forEach(sc=>sc.checked=zoneCb.checked);
      updateParentsZG(zoneCb);collectSelections();
    };
  });
  el.querySelectorAll('[data-sensor-cb]').forEach(scb=>{
    scb.onchange=()=>{
      const zid=scb.dataset.zoneId;
      const zoneCb=el.querySelector(`[data-zone-cb="${CSS.escape(zid)}"]`);
      if(zoneCb){const s=[...el.querySelectorAll(`[data-sensor-cb][data-zone-id="${CSS.escape(zid)}"]`)];const n=s.filter(c=>c.checked).length;zoneCb.indeterminate=n>0&&n<s.length;if(!zoneCb.indeterminate)zoneCb.checked=n===s.length;updateParentsZG(zoneCb);}
      collectSelections();
    };
  });
  el.querySelectorAll('[data-zone-cb]:checked').forEach(zc=>updateParentsZG(zc));
}


function sensorsHierarchicalSelector(selectedIds, id, overrideSensorsFn) {
  const tree = AU.zoneGroupTree();
  // overrideSensorsFn: optional (zoneId) => [entityId, ...] — REPLACES z.sensors when set
  // Used by door trigger to show only door pin sensors for each zone

  function allSensorsIn(node) {
    function zoneSensors(z) {
      return (overrideSensorsFn ? overrideSensorsFn(z.id) : (z.sensors||[])).filter(eid => eid && !AU.isEntityGhostedInZone(z, eid) && !AU.isEntityGhostedAnywhere(eid));
    }
    if (node.sensors) return zoneSensors(node); // bare zone
    if (node.type === 'group' || node.zones) return (node.zones||[]).flatMap(z=>zoneSensors(z));
    return [
      ...(node.groups||[]).flatMap(g=>(g.zones||[]).flatMap(z=>zoneSensors(z))),
      ...(node.ungrouped||[]).flatMap(z=>zoneSensors(z))
    ];
  }
  function isFullS(node) { const a=allSensorsIn(node); return a.length>0 && a.every(e=>selectedIds.includes(e)); }
  // Returns true if this zone has any sensors (respects override)
  function zoneHasSensors(z) {
    return overrideSensorsFn ? overrideSensorsFn(z.id).length > 0 : (z.sensors||[]).length > 0;
  }

  function renderSensorZone(z, indent) {
    const zCollapsed = AU._collapsedSteps['sz-'+z.id] !== false;
    const sensors = overrideSensorsFn ? overrideSensorsFn(z.id) : (z.sensors||[]);
    if (!sensors.length) return '';
    const allSel = sensors.every(e=>selectedIds.includes(e));
    return '<div data-sg-zone="' + AU.escH(z.id) + '" data-scbl-item data-scbl-label="' + AU.escH(z.name||z.id) + '">' +
      '<div style="display:flex;align-items:center;padding:3px 6px;gap:5px;padding-left:' + indent + 'px;">' +
      '<button data-sz-collapse="' + AU.escH(z.id) + '" style="background:none;border:none;color:#444;cursor:pointer;font-size:9px;padding:0 2px;flex-shrink:0;">' + (zCollapsed?'▶':'▼') + '</button>' +
      '<label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;">' +
      '<input type="checkbox" data-sz-zone-cb="' + AU.escH(z.id) + '" ' + (allSel?'checked':'') + ' style="accent-color:#0064d2;flex-shrink:0;">' +
      '<span style="font-size:11px;font-weight:600;color:#bbb;">' + AU.escH(z.name||z.id) + '</span>' +
      stateBadge(AU.zoneTriggered(z), AU.zoneArmed(z)) + '</label></div>' +
      '<div data-ow-children="sz-' + AU.escH(z.id) + '" style="padding-left:' + (indent+28) + 'px;' + (zCollapsed?'display:none;':'') + '">' +
      sensors.map(eid => {
        const st = AU.haStates()[eid]?.state;
        const fn = AU.haStates()[eid]?.attributes?.friendly_name || eid.split('.').pop().replace(/_/g,' ');
        return '<label data-scbl-item data-scbl-label="' + AU.escH(fn+' '+eid) + '" style="display:flex;align-items:center;gap:7px;padding:3px 4px;cursor:pointer;border-radius:4px;">' +
          '<input type="checkbox" data-sensor-eid="' + AU.escH(eid) + '" ' + (selectedIds.includes(eid)?'checked':'') + ' style="accent-color:#0064d2;flex-shrink:0;">' +
          '<span style="flex:1;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + AU.escH(fn) + '</span>' +
          (st!==undefined ? stateBadge(st==='on',null,'small') : '') + '</label>';
      }).join('') +
      '</div></div>';
  }

  function renderSensorGroup(g, indent) {
    const gZones = g.zones.filter(z=>zoneHasSensors(z));
    if (!gZones.length) return '';
    const gCollapsed = AU._collapsedSteps['sg-'+g.id] !== false;
    const full = isFullS(g);
    return '<div data-sg-group="' + AU.escH(g.id) + '" data-scbl-item data-scbl-label="' + AU.escH(g.name) + '">' +
      '<div style="display:flex;align-items:center;padding:4px 6px;gap:5px;padding-left:' + indent + 'px;">' +
      '<button data-sg-collapse="' + AU.escH(g.id) + '" style="background:none;border:none;color:#555;cursor:pointer;font-size:10px;padding:0 2px;flex-shrink:0;">' + (gCollapsed?'▶':'▼') + '</button>' +
      '<label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;">' +
      '<input type="checkbox" data-sg-grp-cb="' + AU.escH(g.id) + '" ' + (full?'checked':'') + ' style="accent-color:#0064d2;flex-shrink:0;">' +
      '<span style="font-size:12px;font-weight:600;color:#ccc;">' + AU.escH(g.name) + '</span>' +
      stateBadge(g.triggered, g.armed) + '</label></div>' +
      '<div data-ow-children="sg-' + AU.escH(g.id) + '"' + (gCollapsed?' style="display:none"':'') + '>' +
      gZones.map(z=>renderSensorZone(z, indent+16)).join('') +
      '</div></div>';
  }

  const body = tree.map(node => {
    if (node.type === 'floor') {
      const fCollapsed = !!AU._collapsedSteps['sf-'+node.id];
      const flGrps = (node.groups||[]).filter(g=>g.zones.some(z=>zoneHasSensors(z)));
      const flUng  = (node.ungrouped||[]).filter(z=>zoneHasSensors(z));
      if (!flGrps.length && !flUng.length) return '';
      const full = isFullS(node);
      const childHtml = flGrps.map(g=>renderSensorGroup(g,16)).join('') + flUng.map(z=>renderSensorZone(z,16)).join('');
      return '<div data-sg-floor="' + AU.escH(node.id) + '" data-scbl-item data-scbl-label="' + AU.escH(node.name) + '">' +
        '<div style="display:flex;align-items:center;padding:5px 6px;gap:5px;background:rgba(255,255,255,0.03);border-radius:4px;margin-bottom:2px;">' +
        '<button data-sf-collapse="' + AU.escH(node.id) + '" style="background:none;border:none;color:#666;cursor:pointer;font-size:10px;padding:0 2px;flex-shrink:0;">' + (fCollapsed?'▶':'▼') + '</button>' +
        '<label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;">' +
        '<input type="checkbox" data-sf-cb="' + AU.escH(node.id) + '" ' + (full?'checked':'') + ' style="accent-color:#0064d2;flex-shrink:0;">' +
        '<span style="font-size:11px;font-weight:700;color:#aaa;text-transform:uppercase;letter-spacing:0.06em;">' + AU.escH(node.name) + '</span>' +
        '</label></div>' +
        '<div data-ow-children="sf-' + AU.escH(node.id) + '"' + (fCollapsed?' style="display:none"':'') + '>' + childHtml + '</div></div>';
    }
    if (node.type === 'group')     return renderSensorGroup(node, 16);
    if (node.type === 'ungrouped') return (node.zones||[]).filter(z=>zoneHasSensors(z)).map(z=>renderSensorZone(z,16)).join('');
    return '';
  }).join('');

  return `<div id="${AU.escH(id)}" class="ow-scbl" style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:8px;overflow:hidden;">
    <div style="position:relative;border-bottom:1px solid rgba(255,255,255,0.06);">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" style="position:absolute;left:9px;top:50%;transform:translateY(-50%);opacity:0.35;pointer-events:none;"><circle cx="11" cy="11" r="7" stroke="white" stroke-width="2.5"/><path d="M16 16L21 21" stroke="white" stroke-width="2.5" stroke-linecap="round"/></svg>
      <input type="text" placeholder="Filter sensors…" autocomplete="off"
        style="width:100%;background:none;border:none;color:#ccc;padding:7px 10px 7px 28px;font-size:12px;outline:none;box-sizing:border-box;"
        data-scbl-filter="1"/>
    </div>
    <div style="padding:4px;">${body||'<div style="color:#555;font-size:11px;padding:6px;">No sensors found in zones.</div>'}</div>
  </div>`;
}

function wireSensorHierarchicalSelector(id, fn) {
  const el = AU._panelEl?.querySelector(`#${CSS.escape(id)}`);
  if (!el) return;

  // ── Collapse buttons ──────────────────────────────────────
  [['[data-sf-collapse]','sf-'],['[data-sg-collapse]','sg-'],['[data-sz-collapse]','sz-']].forEach(([sel,pfx])=>{
    el.querySelectorAll(sel).forEach(btn=>{
      btn.onclick=e=>{
        e.stopPropagation();e.preventDefault();
        const rawId=btn.dataset.sfCollapse||btn.dataset.sgCollapse||btn.dataset.szCollapse;
        const key=pfx+rawId;
        const ch=btn.parentElement?.nextElementSibling;
        const nowC=ch&&ch.style.display==='none';
        AU._collapsedSteps[key]=!nowC;
        if(ch)ch.style.display=nowC?'':'none';
        btn.textContent=nowC?'▼':'▶';
      };
    });
  });

  // ── Helpers ───────────────────────────────────────────────
  function collect() { return [...el.querySelectorAll('input[data-sensor-eid]:checked')].map(c=>c.dataset.sensorEid); }

  function updateParentsS(startEl) {
    const zDiv  = startEl.closest('[data-sg-zone]');
    const gDiv  = startEl.closest('[data-sg-group]');
    const fDiv  = startEl.closest('[data-sg-floor]');
    [
      [zDiv,  '[data-sz-zone-cb]'],
      [gDiv,  '[data-sg-grp-cb]'],
      [fDiv,  '[data-sf-cb]'],
    ].forEach(([div, cbSel]) => {
      if (!div) return;
      const cb = div.querySelector(cbSel);
      if (!cb) return;
      const total = [...div.querySelectorAll('input[data-sensor-eid]')].length;
      const n     = [...div.querySelectorAll('input[data-sensor-eid]:checked')].length;
      cb.indeterminate = n > 0 && n < total;
      if (!cb.indeterminate) cb.checked = (n === total);
    });
  }

  // ── Floor ─────────────────────────────────────────────────
  el.querySelectorAll('[data-sf-cb]').forEach(flCb=>{
    flCb.onchange=()=>{
      const fDiv=flCb.closest('[data-sg-floor]');
      if(fDiv) {
        fDiv.querySelectorAll('input[data-sensor-eid]').forEach(c=>c.checked=flCb.checked);
        fDiv.querySelectorAll('[data-sg-grp-cb],[data-sz-zone-cb]').forEach(c=>{c.checked=flCb.checked;c.indeterminate=false;});
      }
      flCb.indeterminate=false;
      fn(collect());
    };
  });

  // ── Group ─────────────────────────────────────────────────
  el.querySelectorAll('[data-sg-grp-cb]').forEach(grpCb=>{
    grpCb.onchange=()=>{
      const gDiv=grpCb.closest('[data-sg-group]');
      if(gDiv) {
        gDiv.querySelectorAll('input[data-sensor-eid]').forEach(c=>c.checked=grpCb.checked);
        gDiv.querySelectorAll('[data-sz-zone-cb]').forEach(c=>{c.checked=grpCb.checked;c.indeterminate=false;});
      }
      grpCb.indeterminate=false;
      updateParentsS(grpCb);
      fn(collect());
    };
  });

  // ── Zone ──────────────────────────────────────────────────
  el.querySelectorAll('[data-sz-zone-cb]').forEach(zCb=>{
    zCb.onchange=()=>{
      const zDiv=zCb.closest('[data-sg-zone]');
      if(zDiv) zDiv.querySelectorAll('input[data-sensor-eid]').forEach(c=>c.checked=zCb.checked);
      zCb.indeterminate=false;
      updateParentsS(zCb);
      fn(collect());
    };
  });

  // ── Individual sensor ─────────────────────────────────────
  el.querySelectorAll('input[data-sensor-eid]').forEach(sCb=>{
    sCb.onchange=()=>{ updateParentsS(sCb); fn(collect()); };
  });

  // Initial indeterminate
  el.querySelectorAll('input[data-sensor-eid]:checked').forEach(c=>updateParentsS(c));
}


function stateBadge(triggered, armed, size='normal', context='auto') {
  const fs = size === 'small' ? '9' : '10';
  const badge = (label, bg, color) => `<span style="font-size:${fs}px;padding:1px 4px;border-radius:3px;background:${bg};color:${color};">${label}</span>`;
  if (context === 'event') return triggered ? badge('triggered','rgba(255,59,48,0.2)','#ff6b6b') : badge('clear','rgba(52,199,89,0.13)','#34c759');
  if (context === 'arm') return armed === true ? badge('armed','rgba(255,59,48,0.20)','#ff6b6b') : badge('disarmed','rgba(52,199,89,0.13)','#34c759');
  const parts=[];
  if (triggered) parts.push(badge('triggered','rgba(255,59,48,0.2)','#ff6b6b'));
  else if (armed===true) parts.push(badge('armed','rgba(255,59,48,0.20)','#ff6b6b'));
  else if (armed===false) parts.push(badge('disarmed','rgba(52,199,89,0.13)','#34c759'));
  return parts.join('');
}
function entityStateBadge(entityId, state, size='small') {
  if (state === undefined || state === null) state = AU.haStates()[entityId]?.state;
  if (state === undefined || state === null) return '';
  const domain = String(entityId || '').split('.')[0];
  const fs = size === 'small' ? '9' : '10';
  const badge = (label, bg, color) => `<span style="font-size:${fs}px;padding:1px 4px;border-radius:3px;background:${bg};color:${color};flex-shrink:0;">${label}</span>`;
  if (domain === 'person' || domain === 'device_tracker') return String(state) === 'home' ? badge('Home','rgba(52,199,89,0.13)','#34c759') : badge('Away','rgba(255,59,48,0.20)','#ff6b6b');
  if (['light','switch','siren','fan','media_player','input_boolean','binary_sensor'].includes(domain)) return String(state) === 'on' ? badge('ON','rgba(255,214,10,0.20)','#ffd60a') : badge('OFF','rgba(255,59,48,0.20)','#ff6b6b');
  return badge(String(state), 'rgba(255,255,255,0.05)', '#777');
}
})();
