/* HA Overwatch: Automation Editor, part 2 of 6. List view and editor view. */
(function () {
'use strict';
const AU = window.OW_AutoInternal || (window.OW_AutoInternal = {});

AU.renderList = renderList;
AU.renderEditor = renderEditor;
AU.wireEditorSteps = wireEditorSteps;

/* ════════════════════════════════════════════════════════════
 * LIST VIEW
 * ═══════════════════════════════════════════════════════════ */
function renderList() {
  if (!AU._panelEl) return;
  if (AU._tab === 'sets') { AU.renderSetList(); return; }
  // A to Z by name (#23), numbers in order ("Zone 2" before "Zone 10"), capitals ignored.
  const allAutos = AU._automations.map(a=>a.draft)
    .sort((x,y)=>String(x.name||'').localeCompare(String(y.name||''),undefined,{sensitivity:'base',numeric:true}));
  const filtered = AU._listSearch ? allAutos.filter(a=>a.name.toLowerCase().includes(AU._listSearch.toLowerCase())) : allAutos;

  // The search box stays the same element when the list is redrawn, at each letter and when a refresh ends:
  // a new one would lose the cursor and close a phone's keyboard. Only the parts around it are drawn again.
  let searchEl=AU._panelEl.querySelector('#owAutoListSearch');
  if (!searchEl) {
    AU._panelEl.innerHTML = `
    <div data-list-part="top" style="display:contents;"></div>
    <div style="padding:10px 20px 0;flex-shrink:0;">
      <div style="position:relative;">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" style="position:absolute;left:10px;top:50%;transform:translateY(-50%);opacity:0.4;"><circle cx="11" cy="11" r="7" stroke="white" stroke-width="2"/><path d="M16.5 16.5L21 21" stroke="white" stroke-width="2" stroke-linecap="round"/></svg>
        <input id="owAutoListSearch" type="text" value="${AU.escH(AU._listSearch)}" placeholder="Search automations…"
          style="width:100%;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.09);border-radius:8px;color:#fff;padding:7px 10px 7px 32px;font-size:var(--text-small);outline:none;box-sizing:border-box;"/>
      </div>
    </div>
    <div data-list-part="list" style="display:contents;"></div>`;
    searchEl=AU._panelEl.querySelector('#owAutoListSearch');
    searchEl.oninput=()=>{AU._listSearch=searchEl.value;renderList();};
    searchEl.onkeydown=e=>e.stopPropagation();
  }
  AU._panelEl.querySelector('[data-list-part="top"]').innerHTML = `
    <div style="display:flex;align-items:center;flex-wrap:wrap;gap:10px;justify-content:space-between;padding:16px 20px 14px;border-bottom:1px solid rgba(255,255,255,0.07);flex-shrink:0;">
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;min-width:0;">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" style="opacity:0.7;"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" stroke="white" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>
        <span style="font-size:var(--text-main);font-weight:600;">Automation Editor</span>
        <span style="font-size:var(--text-note);color:#a9adb2;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:2px 8px;">${allAutos.length} automation${allAutos.length!==1?'s':''}</span>
        <span style="font-size:var(--text-note);color:#ff9500;background:rgba(255,149,0,0.1);border:1px solid rgba(255,149,0,0.2);border-radius:6px;padding:2px 7px;">Admin only</span>
        ${AU._refreshing && AU._loadedOnce ? '<span id="owAutoRefreshing" style="font-size:var(--text-note);color:#8e8e93;">Refreshing from HA…</span>' : ''}
        ${!AU._refreshing && AU._loadFailed ? '<span style="font-size:var(--text-note);color:#ff9500;background:rgba(255,149,0,0.1);border:1px solid rgba(255,149,0,0.2);border-radius:6px;padding:2px 7px;" title="Showing the list from the last time it loaded">⚠ Could not refresh from HA</span>' : ''}
        ${AU._parseErrors.length ? `<span style="font-size:var(--text-note);color:#ff3b30;background:rgba(255,59,48,0.1);border:1px solid rgba(255,59,48,0.25);border-radius:6px;padding:2px 7px;">⚠ ${AU._parseErrors.length} parse error${AU._parseErrors.length>1?'s':''}</span>` : ''}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;">
        <button id="owAutoRefreshBtn" title="Import / reload all from HA" style="${AU.btnStyle('rgba(255,255,255,0.06)','rgba(255,255,255,0.04)',true)}">↻ Import</button>
        <button id="owAutoExportAllBtn" title="Export / re-save all HA-Overwatch automations to HA" ${AU._refreshing?'disabled':''} style="${AU.btnStyle('rgba(255,255,255,0.06)','rgba(255,255,255,0.04)',true)}">⇧ Export all</button>
        ${AU.openTemplates ? `<button id="owAutoTplBtn" title="Start from a template" style="${AU.btnStyle('rgba(255,255,255,0.06)','rgba(255,255,255,0.04)',true)}">✦ Templates</button>` : ''}
        <button id="owAutoNewBtn" style="${AU.btnStyle('#0064d2','rgba(0,100,210,0.18)')}">+ New</button>
        <button id="owAutoCloseBtn" style="${AU.btnStyle('rgba(255,255,255,0.08)','rgba(255,255,255,0.05)',true)}">✕ Close</button>
      </div>
    </div>
    ${AU.setTabsHtml()}
    ${!AU._listSearch && AU._loadedOnce && AU.suggestionsHtml ? AU.suggestionsHtml() : ''}`;
  AU._panelEl.querySelector('[data-list-part="list"]').innerHTML = `
    <div style="flex:1;overflow-y:auto;padding:12px 20px 20px;">
      ${!AU._listSearch && AU._loadedOnce && AU.otherProblems().length ? `<div style="margin-bottom:14px;"><div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;justify-content:space-between;"><b style="font-size:var(--text-small);">Problems in alarm responses</b><button id="owAutoClearOtherBtn" style="${AU.btnStyle('rgba(255,255,255,0.06)','rgba(255,255,255,0.04)',true)}padding:4px 9px;font-size:var(--text-note);">Clear</button></div>${AU.otherProblems().map(e=>AU.problemHtml(e,true)).join('')}</div>` : ''}
      ${filtered.length===0 ? (AU._refreshing && !AU._loadedOnce ? loadingState() : AU._listSearch?'<div style="color:#a9adb2;padding:20px;text-align:center;">No automations match.</div>':emptyState()) : filtered.map(a=>autoCard(a,AU._parseErrors.find(e=>e.id===a.id),AU.automationErrorsFor(a))).join('')}
    </div>`;

  AU.wireSetTabs();
  AU._panelEl.querySelector('#owAutoNewBtn').onclick=()=>{AU._pickSet=false;AU._editing='new';AU._draft=AU.newDraft();AU._collapsedSteps={};renderEditor();};
  AU._panelEl.querySelector('#owAutoCloseBtn').onclick=AU.close;
  const clearOther=AU._panelEl.querySelector('#owAutoClearOtherBtn'); if(clearOther) clearOther.onclick=async()=>{ clearOther.disabled=true; await AU.acknowledgeAutomationErrors({ids:AU.otherProblems().map(e=>e.id)}); renderList(); };
  const tplBtn=AU._panelEl.querySelector('#owAutoTplBtn'); if(tplBtn) tplBtn.onclick=()=>AU.openTemplates();
  AU.bindSuggestions?.(AU._panelEl);
  AU._panelEl.querySelector('#owAutoRefreshBtn').onclick=async()=>{
    const btn=AU._panelEl.querySelector('#owAutoRefreshBtn'); if(btn)btn.textContent='Importing…';
    await AU.loadFromHA(); await AU.loadHAEntities(); await AU.loadAutomationErrors(); renderList();
  };
  AU._panelEl.querySelector('#owAutoExportAllBtn').onclick=async()=>{
    const edited=AU._automations.filter(x=>x.draft._edited_in_ha).map(x=>x.draft.name), list=AU._automations.filter(x=>!x.draft._edited_in_ha);
    if(!confirm(`Export / re-save ${list.length} HA-Overwatch automation(s) back to Home Assistant?${edited.length?`\n\nLeft out, because Home Assistant has a different version: ${edited.join(', ')}. Open and save one to replace that version.`:''}`)) return;
    const btn=AU._panelEl.querySelector('#owAutoExportAllBtn');
    if(btn){btn.disabled=true;btn.textContent='Exporting…';}
    let ok=0, failed=[];
    for (const item of list) {
      const result = await AU.pushToHA(item.draft);
      if (result?.ok === false) failed.push(`${item.draft.name}: ${result.detail||'failed'}`);
      else ok++;
    }
    await AU.loadFromHA(); await AU.loadAutomationErrors(); renderList();
    if (failed.length) alert(`Export complete with errors.

Succeeded: ${ok}
Failed: ${failed.length}

${failed.slice(0,10).join('\n')}`);
  };

  filtered.forEach(a=>{
    AU._panelEl.querySelector(`[data-auto-edit="${a.id}"]`)?.addEventListener('click',()=>{
      AU._pickSet=false;AU._editing=a.id;AU._draft=JSON.parse(JSON.stringify(a));AU._collapsedSteps={};renderEditor();
    });
    // Copy (#22): opens the editor on a new automation with the same steps. Nothing is saved until Save.
    AU._panelEl.querySelector(`[data-auto-copy="${a.id}"]`)?.addEventListener('click',e=>{
      e.stopPropagation();
      AU._pickSet=false;AU._editing='new';AU._draft=copyDraft(a);AU._collapsedSteps={};renderEditor();
    });
    AU._panelEl.querySelector(`[data-auto-del="${a.id}"]`)?.addEventListener('click',async e=>{
      e.stopPropagation();
      if(!confirm(`Delete "${a.name}"?`))return;
      AU._automations=AU._automations.filter(x=>x.draft.id!==a.id);
      await AU.saveLocalIndex();await AU.deleteFromHA(a.id);renderList();
    });
    AU._panelEl.querySelector(`[data-auto-tog="${a.id}"]`)?.addEventListener('click',async e=>{
      e.stopPropagation();
      const btn = e.currentTarget;
      const next = !(a.enabled !== false);
      try {
        if (btn) { btn.disabled = true; btn.textContent = next ? 'ON…' : 'OFF…'; }
        await AU.setAutomationEnabled(a, next);
        await AU.loadFromHA();
        await AU.loadAutomationErrors();
        renderList();
      } catch(err) {
        alert(`Failed to ${next ? 'enable' : 'disable'} automation in HA:
${err.message}`);
        renderList();
      }
    });
  });
}

/* ── Two actions on one device (#24) ──
 * The devices an action works on: those picked by name, and the lights, sirens or cameras of the zones, groups and
 * floors it picks (the same scopes the server builds from). Alarms count as "alarm:<id>". */
function actionDevices(a) {
  const out = new Set();
  const add = id => { if (typeof id === 'string' && id) out.add(id); };
  if (['light', 'siren', 'camera'].includes(a.type)) AU.stepDevices(a).forEach(add);
  else if (a.type === 'arm') { AU.stepZones(a).forEach(z => add(`switch.overwatch_zone_${AU.nameSlug(z.name) || z.id}`)); AU.stepView(a).other.forEach(add); }
  else (a.entity_ids || []).forEach(add);
  [a.entity_ids_other, a.entity_ids_extra].forEach(l => (l || []).forEach(add));
  add(a.entity_id);
  (a.alarm_ids || []).forEach(id => add('alarm:' + id));
  return out;
}
const actionVerb = a => a.type === 'notify' ? 'notify' : String(a.service || 'turn_on').replace(/_/g, ' ');
function deviceLabel(id) {
  if (id.startsWith('alarm:')) { const al = (AU._alarms || []).find(x => x.id === id.slice(6)); return `alarm ${al?.name || id.slice(6)}`; }
  return AU.haStates()[id]?.attributes?.friendly_name || id;
}
// A warning above the actions when two of them work on the same device, or when another Overwatch automation
// does something else to it (one unlocks a door, the other locks it). Nothing is changed for the owner.
function actionOverlapHtml(draft) {
  const mine = new Map();   // device -> [action number and verb]
  const steps = a => a.type === 'set' ? AU.setSteps(a) : [a];
  (draft.actions || []).forEach((a, i) => steps(a).forEach(s => actionDevices(s).forEach(id => {
    if (!mine.has(id)) mine.set(id, []);
    if (!mine.get(id).some(u => u.n === i + 1 && u.verb === actionVerb(s))) mine.get(id).push({ n: i + 1, verb: actionVerb(s) });
  })));
  const lines = [];
  for (const [id, uses] of mine) {
    if (uses.length > 1) lines.push(`${AU.escH(deviceLabel(id))}: actions ${uses.map(u => `${u.n} (${AU.escH(u.verb)})`).join(' and ')}`);
  }
  for (const other of AU._automations.map(x => x.draft)) {
    if (!other || other.id === draft.id || other.enabled === false) continue;
    for (const a of (other.actions || []).flatMap(steps)) {
      for (const id of actionDevices(a)) {
        const here = mine.get(id);
        if (here && here.some(u => u.verb !== actionVerb(a))) lines.push(`${AU.escH(deviceLabel(id))}: ${AU.escH(other.name || 'another automation')} does "${AU.escH(actionVerb(a))}", this one does "${AU.escH(here.map(u => u.verb).join('", "'))}"`);
      }
    }
  }
  if (!lines.length) return '';
  const shown = [...new Set(lines)];
  return `<div style="margin-bottom:8px;padding:8px 10px;border-radius:8px;background:rgba(255,159,10,0.10);border:1px solid rgba(255,159,10,0.3);color:#ffcc80;font-size:var(--text-note);line-height:1.45;"><b>⚠ More than one action works on the same device.</b> Check that is what you want, for example that one action does not undo another.<br>${shown.slice(0, 8).join('<br>')}${shown.length > 8 ? `<br>and ${shown.length - 8} more` : ''}</div>`;
}

// A copy gets its own ids, so saving it makes a new automation and never touches the original.
function copyDraft(a) {
  const copy = JSON.parse(JSON.stringify(a));
  const freshId = () => AU.newDraft().id;
  copy.id = freshId();
  const taken = new Set(AU._automations.map(x => String(x.draft.name || '').toLowerCase()));
  let name = `${a.name || 'Automation'} (copy)`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${a.name || 'Automation'} (copy ${n})`;
  copy.name = name;
  for (const k of Object.keys(copy)) if (k.startsWith('_')) delete copy[k];
  for (const list of [copy.triggers, copy.conditions, copy.actions]) (list || []).forEach(s => { if (s && typeof s === 'object') s.id = freshId(); });
  return copy;
}

function autoCard(a, parseErr, runtimeErrors = []) {
  const enabled=a.enabled!==false, runtimeCount=runtimeErrors.length, latest=runtimeErrors[0], hasIssue=!!parseErr||runtimeCount>0;
  const parts=[a.triggers?.length&&`${a.triggers.length} trigger${a.triggers.length>1?'s':''}`,a.conditions?.length&&`${a.conditions.length} condition${a.conditions.length>1?'s':''}`,a.actions?.length&&`${a.actions.length} action${a.actions.length>1?'s':''}`].filter(Boolean);
  const sub=parseErr?`⚠ ${AU.escH(parseErr.warnings[0]||'Parse error')}`:runtimeCount?`⚠ ${AU.escH(latest.title)}${runtimeCount>1?`, and ${runtimeCount-1} more`:''} · ${AU.escH(AU.formatErrorTime(latest.last_at))}`:(parts.join(' · ')||'Empty');
  const edited=a._edited_in_ha?`<div data-auto-edited style="font-size:var(--text-note);color:#ffcc66;margin-top:2px;">Home Assistant has a different version: changed there, or saved by an older Overwatch. Zones and devices added later do not join it until you open and save it here.</div>`:'';
  return `<div data-auto-edit="${AU.escH(a.id)}" style="background:rgba(255,255,255,0.03);border:1px solid ${hasIssue?'rgba(255,149,0,0.35)':`rgba(255,255,255,${enabled?'0.08':'0.04'})`};border-radius:10px;padding:13px 15px;margin-bottom:7px;cursor:pointer;display:flex;align-items:center;gap:12px;opacity:${enabled?1:0.5};transition:background 0.12s;" onmouseenter="this.style.background='rgba(255,255,255,0.055)'" onmouseleave="this.style.background='rgba(255,255,255,0.03)'"><div style="width:30px;height:30px;border-radius:7px;flex-shrink:0;background:${hasIssue?'rgba(255,149,0,0.16)':enabled?'rgba(0,100,210,0.2)':'rgba(255,255,255,0.05)'};display:flex;align-items:center;justify-content:center;">${hasIssue?'<span style="font-size:var(--text-main);">⚠</span>':`<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" stroke="${enabled?'#4db8ff':'#555'}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`}</div><div style="flex:1;min-width:0;"><div style="font-weight:600;font-size:var(--text-small);overflow-wrap:anywhere;">${AU.escH(a.name||'Unnamed')}</div><div style="font-size:var(--text-note);color:${parseErr?'#ff6b6b':runtimeCount?'#ffcc66':'#555'};margin-top:2px;overflow-wrap:anywhere;">${sub}</div>${edited}</div><div style="display:flex;gap:5px;flex-shrink:0;"><button data-auto-tog="${AU.escH(a.id)}" title="${enabled?'Disable in HA':'Enable in HA'}" style="background:${enabled?'rgba(52,199,89,0.18)':'rgba(255,255,255,0.06)'};border:1px solid ${enabled?'rgba(52,199,89,0.45)':'rgba(255,255,255,0.12)'};color:${enabled?'#34c759':'#999'};border-radius:6px;padding:3px 9px;font-size:var(--text-note);font-weight:700;cursor:pointer;">${enabled?'ON':'OFF'}</button><button data-auto-copy="${AU.escH(a.id)}" title="Copy to a new automation" style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:#ddd;border-radius:6px;padding:3px 7px;font-size:var(--text-note);cursor:pointer;">⧉</button><button data-auto-del="${AU.escH(a.id)}" style="background:rgba(255,59,48,0.12);border:1px solid rgba(255,59,48,0.25);color:#ff453a;border-radius:6px;padding:3px 7px;font-size:var(--text-note);cursor:pointer;">🗑</button></div></div>`;
}

function loadingState() {
  return `<div id="owAutoLoading" style="text-align:center;padding:50px 20px;color:rgba(255,255,255,0.35);font-size:var(--text-small);">Loading automations from Home Assistant…</div>`;
}
function emptyState() {
  return `<div style="text-align:center;padding:50px 20px;"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" style="opacity:0.1;margin-bottom:12px;"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" stroke="white" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/></svg><div style="color:rgba(255,255,255,0.15);font-size:var(--text-main);margin-bottom:6px;">No HA-Overwatch automations found</div><div style="color:rgba(255,255,255,0.08);font-size:var(--text-small);">Automations created here will appear in HA with the "HA-Overwatch —" prefix.</div></div>`;
}

/* ════════════════════════════════════════════════════════════
 * EDITOR VIEW
 * ═══════════════════════════════════════════════════════════ */

function automationRecommendedMode(auto) {
  const hasSourceClears = (auto?.actions || []).some(a => String(a?.clear_mode || 'none') === 'source_clears');
  return hasSourceClears ? 'restart' : 'single';
}
function automationEffectiveMode(auto) {
  const mode = String(auto?.run_mode || 'auto');
  return mode === 'auto' ? automationRecommendedMode(auto) : mode;
}
function automationModeReason(auto) {
  const mode = String(auto?.run_mode || 'auto');
  if (mode !== 'auto') return `Manual override: ${mode}.`;
  return automationRecommendedMode(auto) === 'restart'
    ? 'One or more actions use “Turn OFF when source clears”, so new triggers reset the cooldown.'
    : 'No source-clear cooldown actions detected; single mode avoids duplicate runs.';
}
function automationTriggerEntityPreview(auto) {
  const ids = [];
  (auto?.triggers || []).forEach(t => {
    if (t.type === 'zone' || t.type === 'zone_arm') {
      AU.stepZones(t).forEach(z => {
        const slug = AU.nameSlug(z.name) || z.id;
        ids.push(t.type === 'zone_arm' ? `switch.overwatch_zone_${slug}` : `binary_sensor.overwatch_zone_${slug}_triggered`);
      });
      ids.push(...(t.device_ids || []));
    } else if (t.type === 'sensor' || t.type === 'door') {
      ids.push(...AU.stepDevices(t));
    } else if (t.type === 'alarm') {
      const panel = ['partial', 'arming', 'pending'].includes(t.event), onOff = ['enabled', 'disabled'].includes(t.event);
      const domain = panel ? 'alarm_control_panel' : onOff ? 'switch' : 'binary_sensor';
      const ends = panel || onOff ? [''] : ['triggered_armed', 'triggered_disarmed'].includes(t.event) ? [`_${t.event}`] : ['_triggered_armed', '_triggered_disarmed'];
      (t.alarm_ids || []).forEach(id => {
        const slug = AU.nameSlug(AU.alarmOptions().find(x => x.entity_id === id)?.name || id);
        ends.forEach(end => ids.push(`${domain}.overwatch_alarm_${slug}${end}`));
      });
    } else if (Array.isArray(t.entity_ids)) ids.push(...t.entity_ids);
    else if (t.entity_id) ids.push(t.entity_id);
  });
  return [...new Set(ids.filter(Boolean))];
}
function automationDiagnosticsHtml(auto) {
  const mode = automationEffectiveMode(auto);
  const triggerIds = automationTriggerEntityPreview(auto);
  const branches = (auto?.actions || []).map(a => AU.actionSummary(a));
  const warnings = [];
  if ((auto?.actions || []).some(a => String(a?.clear_mode || 'none') === 'source_clears')) warnings.push('Source-clear cooldowns use restart mode so new trigger events reset the timer. Source-clear templates still follow the current generator behaviour.');
  return `<div style="background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.07);border-radius:9px;padding:10px;margin-top:10px;">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;"><div style="font-size:var(--text-small);font-weight:700;color:#ddd;">Generated behaviour preview</div><span style="font-size:var(--text-note);color:${mode==='restart'?'#ff9500':'#777'};border:1px solid rgba(255,255,255,0.09);border-radius:10px;padding:2px 7px;">mode: ${AU.escH(mode)}</span></div>
    <div style="font-size:var(--text-note);color:#888;line-height:1.45;margin-bottom:8px;">${AU.escH(automationModeReason(auto))}</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
      <div><div style="${AU.labelStyle}">Trigger entities</div><div style="font-size:var(--text-note);color:#aaa;line-height:1.45;">${triggerIds.length ? triggerIds.map(AU.escH).join('<br>') : '<span style="color:#a9adb2;">None resolved yet</span>'}</div></div>
      <div><div style="${AU.labelStyle}">Action branches</div><div style="font-size:var(--text-note);color:#aaa;line-height:1.45;">${branches.length ? branches.map(AU.escH).join('<br>') : '<span style="color:#a9adb2;">No actions yet</span>'}</div></div>
    </div>${warnings.length ? `<div style="margin-top:8px;font-size:var(--text-note);color:#ffcc66;line-height:1.4;">${warnings.map(AU.escH).join('<br>')}</div>` : ''}</div>`;
}
function automationRunModeHtml(auto) {
  const selected = String(auto?.run_mode || 'auto');
  const effective = automationEffectiveMode(auto);
  return `<div style="background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.07);border-radius:9px;padding:10px;margin-top:10px;"><div style="display:grid;grid-template-columns:220px 1fr;gap:10px;align-items:end;"><div><label style="${AU.labelStyle}">Run mode</label><select id="owAutoRunMode" style="${AU.selectStyle}"><option value="auto" ${selected==='auto'?'selected':''}>Auto recommended</option><option value="single" ${selected==='single'?'selected':''}>Single</option><option value="restart" ${selected==='restart'?'selected':''}>Restart</option><option value="queued" ${selected==='queued'?'selected':''}>Queued</option><option value="parallel" ${selected==='parallel'?'selected':''}>Parallel</option></select></div><div style="font-size:var(--text-note);color:#999;line-height:1.4;padding-bottom:7px;">Effective mode: <b style="color:${effective==='restart'?'#ff9500':'#ccc'};">${AU.escH(effective)}</b> — ${AU.escH(automationModeReason(auto))}</div></div></div>`;
}


// How the last run went and what went wrong lately (D-077).
function automationProblemsHtml(auto) {
  const problems = AU.automationErrorsFor(auto), last = AU._lastRuns[auto.id];
  if (!AU._automations.some(a => a.draft.id === auto.id)) return '';
  const small = AU.btnStyle('rgba(255,255,255,0.06)','rgba(255,255,255,0.04)',true) + 'padding:4px 9px;font-size:var(--text-note);';
  return `<div id="owAutoProblems" style="background:rgba(255,255,255,0.025);border:1px solid ${problems.length ? 'rgba(255,149,0,0.35)' : 'rgba(255,255,255,0.07)'};border-radius:9px;padding:10px;margin-top:10px;">
    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
      <span style="font-size:var(--text-small);font-weight:800;margin-right:auto;color:${problems.length ? '#ffcc66' : '#ddd'};">${problems.length ? '⚠ What went wrong' : 'No problems in the last 7 days'}</span>
      ${problems.length ? `<button id="owAutoAckAllErrorsBtn" title="They come back if they happen again" style="${small}">Clear</button>` : ''}<button id="owAutoScanErrorsBtn" style="${small}">Check now</button>
    </div>
    <div style="font-size:var(--text-note);color:#a9adb2;line-height:1.45;margin-top:4px;overflow-wrap:anywhere;">${last ? `Last run ${AU.escH(AU.formatErrorTime(last.at))}: ${AU.escH(last.text)}` : 'No run seen yet.'}</div>
    ${problems.map(e => AU.problemHtml(e)).join('')}
  </div>`;
}
function automationDiagnosticsCardHtml(auto) {
  const collapsed = AU._collapsed.diagnostics !== false;
  const mode = automationEffectiveMode(auto);
  const triggerIds = automationTriggerEntityPreview(auto);
  const branches = (auto?.actions || []).map(a => AU.actionSummary(a));
  const warnings = [];
  if ((auto?.actions || []).some(a => String(a?.clear_mode || 'none') === 'source_clears')) warnings.push('Source-clear cooldowns use a paired Turn OFF automation, when the action domain supports a turn_off service.');
  (auto?.triggers || []).filter(t => t.type === 'zone' && AU.triggerFiltersChangedFromDefault(t)).forEach(t => warnings.push(`Zone event filters: ${AU.triggerFiltersSummary(t)}`));
  const summary = `mode: ${mode} · ${triggerIds.length} trigger ${triggerIds.length===1?'entity':'entities'} · ${branches.length} action ${branches.length===1?'branch':'branches'}`;
  return `<div style="background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.07);border-radius:9px;padding:10px;margin-top:10px;">
    <button id="owDiagToggle" style="width:100%;display:flex;flex-wrap:wrap;align-items:center;gap:8px;background:none;border:0;color:#ddd;cursor:pointer;padding:0;text-align:left;">
      <span style="font-size:var(--text-small);font-weight:800;">${collapsed?'▶':'▼'} Diagnostics</span>
      <span style="font-size:var(--text-note);color:#999;margin-left:auto;">${AU.escH(summary)}</span>
    </button>
    ${collapsed ? '' : `<div style="margin-top:10px;display:grid;grid-template-columns:minmax(0,1fr);gap:10px;">
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:10px;align-items:end;"><div><label style="${AU.labelStyle}">Run mode</label><select id="owAutoRunMode" style="${AU.selectStyle}"><option value="auto" ${String(auto?.run_mode||'auto')==='auto'?'selected':''}>Auto recommended</option><option value="single" ${auto?.run_mode==='single'?'selected':''}>Single</option><option value="restart" ${auto?.run_mode==='restart'?'selected':''}>Restart</option><option value="queued" ${auto?.run_mode==='queued'?'selected':''}>Queued</option><option value="parallel" ${auto?.run_mode==='parallel'?'selected':''}>Parallel</option></select></div><div style="font-size:var(--text-note);color:#999;line-height:1.4;padding-bottom:7px;">Effective mode: <b style="color:${mode==='restart'?'#ff9500':'#ccc'};">${AU.escH(mode)}</b> — ${AU.escH(automationModeReason(auto))}</div></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:10px;overflow-wrap:anywhere;"><div><div style="${AU.labelStyle}">Trigger entities</div><div style="font-size:var(--text-note);color:#aaa;line-height:1.45;">${triggerIds.length ? triggerIds.map(AU.escH).join('<br>') : '<span style="color:#a9adb2;">None resolved yet</span>'}</div></div><div><div style="${AU.labelStyle}">Action branches</div><div style="font-size:var(--text-note);color:#aaa;line-height:1.45;">${branches.length ? branches.map(AU.escH).join('<br>') : '<span style="color:#a9adb2;">No actions yet</span>'}</div></div></div>
      ${warnings.length ? `<div style="font-size:var(--text-note);color:#ffcc66;line-height:1.4;">${warnings.map(AU.escH).join('<br>')}</div>` : ''}
    </div>`}
  </div>`;
}
function renderEditor() {
  if (!AU._panelEl || !AU._draft) return;
  if (AU._setEdit) { AU.renderSetEditor(); return; }
  const isNew = AU._editing === 'new';
  if (!AU._draft.run_mode) AU._draft.run_mode = 'auto';
  (AU._draft.triggers || []).forEach(t => { if (t.type === 'zone') AU.ensureZoneTriggerFilters(t); });
  (AU._draft.actions || []).forEach(a => AU.ensureActionTriggerFilters(a));
  const col = AU._collapsed;

  AU._panelEl.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:14px 18px 12px;border-bottom:1px solid rgba(255,255,255,0.07);flex-shrink:0;">
      <div style="display:flex;align-items:center;gap:10px;">
        <span style="font-size:var(--text-main);font-weight:600;">${isNew?'New Automation':'Edit Automation'}</span>
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <button id="owAutoSaveBtn" style="${AU.btnStyle('#0064d2','rgba(0,100,210,0.18)')}">💾 Save &amp; Push to HA</button>
        <button id="owAutoBackBtn" style="${AU.btnStyle('rgba(255,255,255,0.06)','rgba(255,255,255,0.04)',true)}">← Back</button>
      </div>
    </div>
    <div id="owAutoScrollBody" style="flex:1;overflow-y:auto;padding:0 18px 40px;">
      <div style="padding:16px 0 12px;border-bottom:1px solid rgba(255,255,255,0.05);">
        <label style="${AU.labelStyle}">Automation Name</label>
        <input id="owAutoName" type="text" placeholder='e.g. "Alert on front door trigger"' value="${AU.escH(AU._draft.name)}"
          style="${AU.inputStyle}font-size:var(--text-small);padding:9px 12px;"/>
        <div style="font-size:var(--text-note);color:#a9adb2;margin-top:5px;">Saved as: <span style="color:#a9adb2;">HA-Overwatch — <span id="owAutoNamePreview">${AU.escH(AU._draft.name||'…')}</span></span></div>
        ${automationProblemsHtml(AU._draft)}
        ${automationDiagnosticsCardHtml(AU._draft)}
      </div>
      ${AU.editorSection('⚡','Triggers','When this happens…','triggers',col.triggers,
        AU._draft.triggers.map(t=>AU.triggerCard(t)).join('')||AU.emptyStepMsg('No triggers yet.'),
        `<button class="ow-add-btn" data-add-trigger="zone">+ Zone event</button>
         <button class="ow-add-btn" data-add-trigger="zone_arm">+ Zone on or off</button>
         <button class="ow-add-btn" data-add-trigger="sensor">+ Sensor</button>
         <button class="ow-add-btn" data-add-trigger="door">+ Door / Window</button>
         <button class="ow-add-btn" data-add-trigger="person">+ Person</button>
         <button class="ow-add-btn" data-add-trigger="device">+ Device tracker</button>
         <button class="ow-add-btn" data-add-trigger="entity">+ Any entity</button>
        <button class="ow-add-btn" data-add-trigger="alarm">+ Alarm</button>`
      )}
      ${AU.editorSection('🔀','Conditions','Only if true…','conditions',col.conditions,
        AU._draft.conditions.map(c=>AU.conditionCard(c)).join('')||AU.emptyStepMsg('No conditions — always runs.'),
        `<button class="ow-add-btn" data-add-cond="time">+ Time of day</button>
         <button class="ow-add-btn" data-add-cond="person">+ Person</button>
         <button class="ow-add-btn" data-add-cond="device">+ Device tracker</button>
         <button class="ow-add-btn" data-add-cond="entity">+ Entity state</button>
        <button class="ow-add-btn" data-add-cond="zone_arm">+ Zone on or off</button>
        <button class="ow-add-btn" data-add-cond="alarm">+ Alarm</button>`
      )}
      ${AU.editorSection('🎯','Actions','Then do this…','actions',col.actions,
        actionOverlapHtml(AU._draft)+(AU._draft.actions.map((a,i)=>AU.actionCard(a,i,AU._draft.actions.length)).join('')||AU.emptyStepMsg('No actions yet.'))+(AU._pickSet?AU.automationPicker():''),
        `<button class="ow-add-btn" data-set-open aria-expanded="${!!AU._pickSet}">+ Action set</button>
         <button class="ow-add-btn" data-add-action="siren">+ Siren</button>
         <button class="ow-add-btn" data-add-action="light">+ Light</button>
         <button class="ow-add-btn" data-add-action="camera">+ Camera</button>
         <button class="ow-add-btn" data-add-action="notify">+ Notify</button>
         <button class="ow-add-btn" data-add-action="arm">+ Alarm or zone</button>
         <button class="ow-add-btn" data-add-action="camera_view">+ Camera view</button>
         <button class="ow-add-btn" data-add-action="entity">+ Other entity</button>`
      )}
    </div>`;

  const nameEl=AU._panelEl.querySelector('#owAutoName');
  const previewEl=AU._panelEl.querySelector('#owAutoNamePreview');
  nameEl.oninput=()=>{AU._draft.name=nameEl.value;if(previewEl)previewEl.textContent=nameEl.value||'…';};
  const diagToggle=AU._panelEl.querySelector('#owDiagToggle');
  if (diagToggle) diagToggle.onclick=()=>{ AU._collapsed.diagnostics = !(AU._collapsed.diagnostics !== false); AU.renderEditorKeepScroll(); };
  const scanErrorsBtn=AU._panelEl.querySelector('#owAutoScanErrorsBtn');
  if (scanErrorsBtn) scanErrorsBtn.onclick=async()=>{ scanErrorsBtn.textContent='Checking…'; scanErrorsBtn.disabled=true; await AU.scanAutomationErrors(); AU.renderEditorKeepScroll(); };
  const ackAllBtn=AU._panelEl.querySelector('#owAutoAckAllErrorsBtn');
  if (ackAllBtn) ackAllBtn.onclick=async()=>{ ackAllBtn.textContent='Clearing…'; ackAllBtn.disabled=true; await AU.acknowledgeAutomationErrors({ow_id:AU._draft.id}); AU.renderEditorKeepScroll(); };
  const runModeEl=AU._panelEl.querySelector('#owAutoRunMode');
  if (runModeEl) runModeEl.onchange=()=>{ AU._draft.run_mode = runModeEl.value || 'auto'; AU.renderEditorKeepScroll(); };

  wireEditorSteps();
  AU.wireAutomationPicker();
  AU._panelEl.querySelector('#owAutoBackBtn').onclick=()=>{AU._editing=null;AU._draft=null;renderList();};
  AU._panelEl.querySelector('#owAutoSaveBtn').onclick=async()=>{
    if(!AU._draft.name.trim()){alert('Please enter an automation name.');return;}
    if(AU._draft._edited_in_ha&&!confirm('Home Assistant has a different version of this automation. If someone changed it in Home Assistant itself, saving here replaces those changes with what is shown in this editor. Save?'))return;
    const full={...AU._draft,name:AU._draft.name.trim()};delete full._edited_in_ha;
    const saveBtn=AU._panelEl.querySelector('#owAutoSaveBtn');
    if(saveBtn){saveBtn.textContent='Saving…';saveBtn.disabled=true;}
    const result=await AU.pushToHA(full);
    if(result.ok===false){
      if(saveBtn){saveBtn.textContent='💾 Save & Push to HA';saveBtn.disabled=false;}
      alert(`Push to HA failed:\n${result.detail||'Check server logs.'}`);
      return;
    }
    await AU.loadFromHA();
    AU._editing=null;AU._draft=null;renderList();
  };
}

// The sections and cards on the screen, of an automation or of an action set.
function wireEditorSteps() {
  AU._panelEl.querySelectorAll('[data-section-toggle]').forEach(btn=>{
    btn.onclick=()=>{AU._collapsed[btn.dataset.sectionToggle]=!AU._collapsed[btn.dataset.sectionToggle];AU.renderEditorKeepScroll();};
  });
  AU._panelEl.querySelectorAll('[data-step-collapse]').forEach(btn=>{
    btn.onclick=()=>{AU._collapsedSteps[btn.dataset.stepCollapse]=!AU._collapsedSteps[btn.dataset.stepCollapse];AU.renderEditorKeepScroll();};
  });

  AU._panelEl.querySelectorAll('[data-add-trigger]').forEach(b=>b.onclick=()=>AU.addTrigger(b.dataset.addTrigger));
  AU._panelEl.querySelectorAll('[data-add-cond]').forEach(b=>b.onclick=()=>AU.addCondition(b.dataset.addCond));
  AU._panelEl.querySelectorAll('[data-add-action]').forEach(b=>b.onclick=()=>AU.addAction(b.dataset.addAction));

  // Wire all searchable list filter inputs (data-scbl-filter) via delegation
  AU._panelEl.querySelectorAll('[data-scbl-filter]').forEach(inp=>{
    inp.oninput=()=>{
      const q = inp.value.toLowerCase().trim();
      const list = inp.closest('.ow-scbl');
      if (!list) return;
      if (!q) {
        // No filter — restore all items
        list.querySelectorAll('[data-scbl-item]').forEach(r=>r.style.display='');
        return;
      }
      // First pass: mark each item based on whether it or any descendant matches
      // Work bottom-up: sensor labels first, then zone/group/floor wrappers
      const allItems = [...list.querySelectorAll('[data-scbl-item]')];
      // Reset
      allItems.forEach(r=>r.style.display='none');
      // Show items whose own label matches
      allItems.forEach(r=>{
        if (r.dataset.scblLabel?.toLowerCase().includes(q)) {
          r.style.display='';
          // Show all ancestors
          let p = r.parentElement;
          while (p && p !== list) {
            if (p.dataset.scblItem !== undefined || p.hasAttribute('data-scbl-item')) p.style.display='';
            p = p.parentElement;
          }
        }
      });
      // Second pass: show floor/group/zone containers if any child is visible
      // (handles case where a sensor matches but its zone wrapper doesn't have matching label)
      list.querySelectorAll('[data-sg-floor],[data-sg-group],[data-sg-zone],[data-zg-floor],[data-zg-group],[data-zg-zone],[data-dl-floor],[data-dl-group],[data-dl-zone]').forEach(container=>{
        const hasVisible = [...container.querySelectorAll('[data-scbl-item]')].some(c=>c.style.display!=='none'&&c!==container);
        if (hasVisible) container.style.display='';
      });
    };
    inp.onkeydown=e=>e.stopPropagation();
  });
  AU._panelEl.querySelectorAll('[data-remove-trigger]').forEach(b=>b.onclick=()=>{AU._draft.triggers=AU._draft.triggers.filter(t=>t.id!==b.dataset.removeTrigger);AU.renderEditorKeepScroll();});
  AU._panelEl.querySelectorAll('[data-remove-cond]').forEach(b=>b.onclick=()=>{AU._draft.conditions=AU._draft.conditions.filter(c=>c.id!==b.dataset.removeCond);AU.renderEditorKeepScroll();});
  AU._panelEl.querySelectorAll('[data-remove-action]').forEach(b=>b.onclick=()=>{AU._draft.actions=AU._draft.actions.filter(a=>a.id!==b.dataset.removeAction);AU.renderEditorKeepScroll();});

  // Action move up/down
  AU._panelEl.querySelectorAll('[data-action-up]').forEach(b=>b.onclick=()=>{
    const idx=AU._draft.actions.findIndex(a=>a.id===b.dataset.actionUp);
    if(idx>0){[AU._draft.actions[idx-1],AU._draft.actions[idx]]=[AU._draft.actions[idx],AU._draft.actions[idx-1]];AU.renderEditorKeepScroll();}
  });
  AU._panelEl.querySelectorAll('[data-action-down]').forEach(b=>b.onclick=()=>{
    const idx=AU._draft.actions.findIndex(a=>a.id===b.dataset.actionDown);
    if(idx<AU._draft.actions.length-1){[AU._draft.actions[idx],AU._draft.actions[idx+1]]=[AU._draft.actions[idx+1],AU._draft.actions[idx]];AU.renderEditorKeepScroll();}
  });

  AU._draft.triggers.forEach(t=>AU.wireTriggerFields(t));
  AU._draft.conditions.forEach(c=>AU.wireConditionFields(c));
  AU._draft.actions.forEach(a=>AU.wireActionFields(a));
  AU._panelEl.querySelectorAll('[data-entity-autocomplete]').forEach(w=>AU.bindEntityAutocomplete(w));
}
})();
