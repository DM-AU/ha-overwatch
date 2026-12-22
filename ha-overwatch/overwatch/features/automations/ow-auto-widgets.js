/* HA Overwatch: Automation Editor, part 6 of 6. Shared widgets, checkbox states, styles, search and start-up. Load last. */
(function () {
'use strict';
const AU = window.OW_AutoInternal || (window.OW_AutoInternal = {});

AU.searchableCheckboxList = searchableCheckboxList;
AU.wireSearchableCheckbox = wireSearchableCheckbox;
AU.entityAutocomplete = entityAutocomplete;
AU.bindEntityAutocomplete = bindEntityAutocomplete;
AU.wireAutocomplete = wireAutocomplete;
AU.wireSelect = wireSelect;
AU.wireInput = wireInput;
AU.stepCard = stepCard;
AU.editorSection = editorSection;
AU.emptyStepMsg = emptyStepMsg;
AU.timeModeBtn = timeModeBtn;
AU.btnStyle = btnStyle;
AU.updateIndeterminateStates = updateIndeterminateStates;

/* ════════════════════════════════════════════════════════════
 * SHARED WIDGETS
 * ═══════════════════════════════════════════════════════════ */
function searchableCheckboxList(selectedIds, entities, id, singleSelect=false) {
  if (!entities.length) return `<div style="color:#a9adb2;font-size:var(--text-note);">No entities found</div>`;
  // Sort: checked items first, then alphabetical. Hide ghosted entities unless already selected in this draft.
  const sel = selectedIds||[];
  const visibleEntities = [...entities].filter(e => !AU.isEntityGhostedAnywhere(e.entity_id) || sel.includes(e.entity_id));
  if (!visibleEntities.length) return `<div style="color:#a9adb2;font-size:var(--text-note);">No entities found</div>`;
  const sorted = visibleEntities.sort((a,b)=>{
    const aChk = sel.includes(a.entity_id)?0:1;
    const bChk = sel.includes(b.entity_id)?0:1;
    if (aChk!==bChk) return aChk-bChk;
    return (a.name||a.entity_id).localeCompare(b.name||b.entity_id);
  });
  return `<div id="${AU.escH(id)}" class="ow-scbl" style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:8px;overflow:hidden;">
    <div style="position:relative;border-bottom:1px solid rgba(255,255,255,0.06);">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" style="position:absolute;left:9px;top:50%;transform:translateY(-50%);opacity:0.35;pointer-events:none;"><circle cx="11" cy="11" r="7" stroke="white" stroke-width="2.5"/><path d="M16 16L21 21" stroke="white" stroke-width="2.5" stroke-linecap="round"/></svg>
      <input type="text" placeholder="Filter…" autocomplete="off"
        style="width:100%;background:none;border:none;color:#ccc;padding:7px 10px 7px 28px;font-size:var(--text-small);outline:none;box-sizing:border-box;"
        data-scbl-filter="1"/>
    </div>
    <div style="padding:4px;">
      ${sorted.map(e=>{
        const state=e.state??AU.haStates()[e.entity_id]?.state;
        const badge=state!==undefined?AU.entityStateBadge(e.entity_id,state,'small'):'';
        const isChecked = sel.includes(e.entity_id);
        return `<label data-scbl-item data-scbl-label="${AU.escH((e.name||e.entity_id)+' '+e.entity_id)}" style="display:flex;align-items:center;gap:8px;padding:5px 6px;cursor:pointer;border-radius:5px;${isChecked?'background:rgba(0,100,210,0.08);':''}" onmouseenter="this.style.background='rgba(255,255,255,0.04)'" onmouseleave="this.style.background='${isChecked?'rgba(0,100,210,0.08)':''}'">\n          <input type="${singleSelect?'radio':'checkbox'}" name="${singleSelect?AU.escH(id):''}" value="${AU.escH(e.entity_id)}" ${isChecked?'checked':''} style="accent-color:#0064d2;flex-shrink:0;">\n          <span style="flex:1;font-size:var(--text-small);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${AU.escH(e.name||e.entity_id.split('.').pop())}</span>\n          <span style="font-size:var(--text-note);color:#a9adb2;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${e.entity_id.includes('.') ? AU.escH(e.entity_id) : ''}</span>\n          ${badge}\n        </label>`;
      }).join('')}
    </div>
  </div>`;
}

function wireSearchableCheckbox(id, fn, singleSelect=false) {
  const el=AU._panelEl?.querySelector(`#${CSS.escape(id)}`);
  if(!el)return;
  const inputs=el.querySelectorAll('input[type=checkbox],input[type=radio]');
  inputs.forEach(cb=>cb.onchange=()=>fn([...inputs].filter(c=>c.checked).map(c=>c.value)));
}

function entityAutocomplete(id, value, placeholder, hint, filterDomains) {
  return `<div data-entity-autocomplete data-ac-id="${AU.escH(id)}" data-filter-domains="${AU.escH(filterDomains?filterDomains.join(','):'')}" style="position:relative;">
    <input id="${AU.escH(id)}" type="text" value="${AU.escH(value)}" placeholder="${AU.escH(placeholder)}" autocomplete="off" spellcheck="false" style="${AU.inputStyle}"/>
    <div id="${AU.escH(id)}-dd" style="display:none;position:absolute;top:calc(100% + 2px);left:0;right:0;z-index:10000;background:#141416;border:1px solid rgba(255,255,255,0.12);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,0.6);"></div>
    ${hint?`<div style="font-size:var(--text-note);color:#a9adb2;margin-top:3px;">${AU.escH(hint)}</div>`:''}
  </div>`;
}

function bindEntityAutocomplete(wrapEl) {
  const id=wrapEl.dataset.acId;
  const filterDomains=wrapEl.dataset.filterDomains?wrapEl.dataset.filterDomains.split(',').filter(Boolean):null;
  const input=wrapEl.querySelector(`#${CSS.escape(id)}`);
  const dd=wrapEl.querySelector(`#${CSS.escape(id)}-dd`);
  if(!input||!dd)return;
  const cb=wrapEl._acCallback;
  function hits(q) {
    let list=AU.allEntities();
    if(filterDomains?.length)list=list.filter(e=>filterDomains.includes(e.domain));
    if(!q)return list.slice(0,40);
    const lq=q.toLowerCase();
    return list.filter(e=>e.entity_id.toLowerCase().includes(lq)||(e.name||'').toLowerCase().includes(lq)).slice(0,60);
  }
  function renderDd(q) {
    const h=hits(q);
    if(!h.length){dd.style.display='none';return;}
    dd.innerHTML=h.map(e=>{
      const state=e.state??AU.haStates()[e.entity_id]?.state;
      const badge=state!==undefined?AU.stateBadge(state==='on',null,'small'):'';
      return `<div data-val="${AU.escH(e.entity_id)}" style="display:flex;align-items:center;gap:8px;padding:7px 10px;cursor:pointer;font-size:var(--text-small);border-bottom:1px solid rgba(255,255,255,0.04);" onmouseenter="this.style.background='rgba(255,255,255,0.07)'" onmouseleave="this.style.background=''">
        <span style="font-size:var(--text-note);color:#a9adb2;width:80px;flex-shrink:0;">${AU.escH(e.domain)}</span>
        <span style="flex:1;color:#ddd;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${AU.escH(e.name||e.entity_id.split('.').pop())}</span>
        <span style="font-size:var(--text-note);color:#a9adb2;max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${AU.escH(e.entity_id)}</span>
        ${badge}
      </div>`;
    }).join('');
    dd.querySelectorAll('[data-val]').forEach(row=>{row.onmousedown=ev=>{ev.preventDefault();input.value=row.dataset.val;dd.style.display='none';if(cb)cb(row.dataset.val);};});
    dd.style.display='block';
  }
  input.addEventListener('focus',()=>renderDd(input.value));
  input.addEventListener('input',()=>{renderDd(input.value);if(cb)cb(input.value.trim());});
  input.addEventListener('blur',()=>setTimeout(()=>dd.style.display='none',160));
  input.addEventListener('keydown',ev=>{
    if(dd.style.display==='none')return;
    const rows=[...dd.querySelectorAll('[data-val]')];const cur=dd.querySelector('[data-active]');const idx=cur?rows.indexOf(cur):-1;
    if(ev.key==='ArrowDown'){ev.preventDefault();rows.forEach(r=>r.removeAttribute('data-active'));const n=rows[Math.min(idx+1,rows.length-1)];if(n){n.dataset.active='1';n.style.background='rgba(255,255,255,0.07)';n.scrollIntoView({block:'nearest'});}}
    else if(ev.key==='ArrowUp'){ev.preventDefault();rows.forEach(r=>r.removeAttribute('data-active'));const p=rows[Math.max(idx-1,0)];if(p){p.dataset.active='1';p.style.background='rgba(255,255,255,0.07)';p.scrollIntoView({block:'nearest'});}}
    else if(ev.key==='Enter'&&cur){ev.preventDefault();input.value=cur.dataset.val;dd.style.display='none';if(cb)cb(input.value.trim());}
    else if(ev.key==='Escape')dd.style.display='none';
  });
}

function wireAutocomplete(id, fn) {
  const wrap=AU._panelEl?.querySelector(`[data-entity-autocomplete][data-ac-id="${CSS.escape(id)}"]`);
  if(wrap){wrap._acCallback=fn;bindEntityAutocomplete(wrap);}
}
function wireSelect(id,fn){const el=AU._panelEl?.querySelector(`#${CSS.escape(id)}`);if(el)el.onchange=()=>fn(el.value);}
function wireInput(id,fn){const el=AU._panelEl?.querySelector(`#${CSS.escape(id)}`);if(el)el.oninput=()=>fn(el.value);}

/* ── Step card ──────────────────────────────────────────────── */
function stepCard(stepId, label, inner, removeType, extraControls='', summary='') {
  const colors={trigger:'#0064d2',cond:'#9b59b6',action:'#27ae60'};
  const color=colors[removeType]||'#555';
  const ra={trigger:`data-remove-trigger="${AU.escH(stepId)}"`,cond:`data-remove-cond="${AU.escH(stepId)}"`,action:`data-remove-action="${AU.escH(stepId)}"`}[removeType]||'';
  const collapsed=!!AU._collapsedSteps[stepId];
  return `<div style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.07);border-left:3px solid ${color};border-radius:8px;padding:10px 12px;margin-bottom:7px;">
    <div style="display:flex;align-items:center;${collapsed?'':'margin-bottom:10px;'}">
      <button data-step-collapse="${AU.escH(stepId)}" style="background:none;border:none;color:${color};cursor:pointer;font-size:var(--text-note);font-weight:600;padding:0;text-align:left;flex:1;">${collapsed?'▶':'▼'} ${AU.escH(label)}</button>
      ${extraControls}
      <button ${ra} style="background:none;border:none;color:#3a3a3a;cursor:pointer;font-size:var(--text-main);padding:0 2px;line-height:1;margin-left:8px;" onmouseenter="this.style.color='#ff453a'" onmouseleave="this.style.color='#3a3a3a'">✕</button>
    </div>
    ${summary ? `<div data-step-summary="${AU.escH(stepId)}" style="font-size:var(--text-small);color:#cfcfcf;line-height:1.4;background:rgba(255,255,255,0.035);border:1px solid rgba(255,255,255,0.07);border-radius:7px;padding:8px 9px;${collapsed?'':'margin-bottom:10px;'}">${AU.escH(summary)}</div>` : ''}
    ${collapsed?'':`<div>${inner}</div>`}
  </div>`;
}

/* ── Section wrapper ─────────────────────────────────────────── */
function editorSection(icon,title,subtitle,key,collapsed,body,addBtns) {
  return `<div style="padding:16px 0 0;border-top:1px solid rgba(255,255,255,0.05);margin-top:14px;">
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:${collapsed?'0':'8px'};">
      <span style="font-size:var(--text-main);">${icon}</span>
      <span style="font-size:var(--text-small);font-weight:600;flex:1;">${title}</span>
      <button data-section-toggle="${key}" style="background:none;border:1px solid rgba(255,255,255,0.08);border-radius:5px;color:#a9adb2;cursor:pointer;font-size:var(--text-note);padding:2px 8px;">${collapsed?'▶ Expand':'▼ Collapse'}</button>
    </div>
    ${!collapsed?`<div style="font-size:var(--text-note);color:#a9adb2;margin-bottom:8px;">${subtitle}</div><div>${body}</div><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">${addBtns}</div>`:''}
  </div>`;
}

function emptyStepMsg(msg){return `<div style="color:#a9adb2;font-size:var(--text-small);padding:5px 0;">${msg}</div>`;}
function timeModeBtn(active){return `background:${active?'rgba(0,100,210,0.2)':'rgba(255,255,255,0.05)'};border:1px solid ${active?'rgba(0,100,210,0.5)':'rgba(255,255,255,0.1)'};color:${active?'#4db8ff':'#888'};border-radius:6px;padding:4px 11px;cursor:pointer;font-size:var(--text-note);font-weight:600;`;}

/* ── Styles ─────────────────────────────────────────────────── */
AU.labelStyle  = 'display:block;font-size:var(--text-note);color:#a9adb2;margin-bottom:4px;';
AU.selectStyle = `background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);border-radius:7px;color:#e0e0e0;padding:7px 10px;font-size:var(--text-small);width:100%;outline:none;`;
AU.inputStyle  = `width:100%;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);border-radius:7px;color:#fff;padding:7px 10px;font-size:var(--text-small);outline:none;box-sizing:border-box;`;
function btnStyle(bg,border,ghost=false){return `background:${bg};border:1px solid ${ghost?'rgba(255,255,255,0.1)':border};color:${ghost?'#aaa':'#fff'};border-radius:8px;padding:7px 14px;cursor:pointer;font-size:var(--text-small);font-weight:600;`;}

/* ════════════════════════════════════════════════════════════
 * INDETERMINATE (PARTIAL) CHECKBOX STATE
 * Called after render and after any checkbox change.
 * Walks up from individual checkboxes to set indeterminate on
 * parent group/zone/floor checkboxes when only some children checked.
 * ═══════════════════════════════════════════════════════════ */
function updateIndeterminateStates(root) {
  if (!root) return;

  // ── Zone group selector (zone event / zone arm triggers) ──
  root.querySelectorAll('[data-grp-cb]').forEach(grpCb => {
    const zoneCbs = [...(grpCb.closest('[data-zg-group]')?.querySelectorAll('[data-zone-cb]') || [])];
    if (!zoneCbs.length) return;
    const checkedCount = zoneCbs.filter(cb=>cb.checked).length;
    grpCb.indeterminate = checkedCount > 0 && checkedCount < zoneCbs.length;
    if (checkedCount === zoneCbs.length) grpCb.checked = true;
    if (checkedCount === 0) grpCb.checked = false;
  });

  // ── Device action tree: handled by wireDeviceActionTree.updateParents() ─

  // ── Sensor selector ────────────────────────────────────────
  root.querySelectorAll('[data-sz-zone-cb]').forEach(zCb => {
    const zid = zCb.dataset.szZoneCb;
    const z = AU.zones().find(z=>z.id===zid);
    if (!z) return;
    const sensInputs = [...root.querySelectorAll('input[value]')]
      .filter(cb=>(z.sensors||[]).includes(cb.value));
    if (!sensInputs.length) return;
    const n = sensInputs.filter(c=>c.checked).length;
    zCb.indeterminate = n > 0 && n < sensInputs.length;
    if (n === sensInputs.length) zCb.checked = true;
    if (n === 0) zCb.checked = false;
  });

  // ── Arm/disarm: handled inline in wireActionFields for 'arm' type ─
}

function injectStyles(){
  if(document.getElementById('ow-auto-styles'))return;
  const s=document.createElement('style');s.id='ow-auto-styles';
  s.textContent=`
    .ow-add-btn{background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);color:#aaa;border-radius:7px;padding:5px 12px;cursor:pointer;font-size:var(--text-small);transition:background 0.1s,color 0.1s;}
    .ow-add-btn:hover{background:rgba(255,255,255,0.1);color:#fff;}
    @keyframes ow-blink{0%,100%{opacity:1}50%{opacity:0.3}}
    input[type=checkbox]:indeterminate { accent-color: #ff9500; outline: none; }
  `;
  document.head.appendChild(s);
}

/* ── Search integration ─────────────────────────────────────── */
function searchAutomations(query){
  if(!query)return[];
  const q=query.toLowerCase();
  return AU._automations.map(a=>a.draft).filter(a=>a.name.toLowerCase().includes(q)).map(a=>({
    type:'automation',id:a.id,label:`⚡ ${a.name}`,
    sublabel:[a.triggers?.length&&`${a.triggers.length} trigger(s)`,a.actions?.length&&`${a.actions.length} action(s)`].filter(Boolean).join(' · '),
    action:()=>{if(!AU._open)AU.open();AU._editing=a.id;AU._draft=JSON.parse(JSON.stringify(a));AU.renderEditor();},
  }));
}

async function refreshEntityCache(force = false) {
  await AU.loadHAEntities(force);
  if (AU._open && AU._editing && AU._draft) AU.renderEditorKeepScroll();
}

/* ── Init ───────────────────────────────────────────────────── */
function init(){
  injectStyles();
  const reg=()=>{if(window.OW)window.OW.automationSearch=searchAutomations;else setTimeout(reg,500);};
  reg();
}

// Re-push all OW automations to HA — called when zone/group names change so entity IDs update
async function repushAll() {
  if (!AU._automations.length) return;
  logEvent?.('info', `Updating ${AU._automations.length} automation(s) after rename…`, 'system');
  for (const a of AU._automations) {
    try { await AU.pushToHA(a.draft); } catch(e) { console.warn('[OW-Auto] repush failed:', e); }
  }
}

window.OW_Automations={toggle: AU.toggle,open: AU.open,close: AU.close,searchAutomations,repushAll,refreshEntityCache};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);
else init();
})();
