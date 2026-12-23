/* HA Overwatch: Automation Editor, templates (#21). Plain-language starting points that make normal automations.
 * "When a zone is triggered (by these types, while Armed or Disarmed), turn on that zone's lights / sound its sirens,
 * then turn them off again a while after it clears", or send a notification. Lights and sirens make one automation
 * per zone, which the owner can then open and change like any other; a notification opens in the editor unsaved so
 * the owner picks who gets it. Existing automations are never changed. Part of the editor's shared state (AU). */
(function () {
'use strict';
const AU = window.OW_AutoInternal || (window.OW_AutoInternal = {});

const KINDS = {
  lights:  { label: 'Turn on the zone\u2019s lights', key: 'lights', type: 'light', name: z => `Lights on: ${z}` },
  sirens:  { label: 'Sound the zone\u2019s sirens',   key: 'sirens', type: 'siren', name: z => `Sirens: ${z}` },
  notify:  { label: 'Send a notification',            key: null,     type: 'notify', name: () => 'Zone triggered: notify' },
};

function freshState() {
  const filters = {};
  AU.TRIGGER_FILTER_KEYS.forEach(k => { filters[k] = true; });
  return { kind: 'lights', excluded: new Set(), filters, when: 'armed', night: false, offMinutes: 5 };
}

const pad = n => String(n).padStart(2, '0');
const hms = minutes => { const m = Math.max(0, Math.round(minutes)); return `${pad(Math.floor(m / 60))}:${pad(m % 60)}:00`; };
const zonesSorted = () => AU.zones().filter(z => !z.hidden).slice().sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id), undefined, { sensitivity: 'base', numeric: true }));

// The zones this template would act on, and those it skips because they have no lights or sirens.
function plan(st) {
  const kind = KINDS[st.kind];
  const chosen = zonesSorted().filter(z => !st.excluded.has(z.id));
  if (!kind.key) return { make: chosen.length ? [chosen] : [], skipped: [] };
  const taken = new Set(AU._automations.map(x => String(x.draft.name || '').toLowerCase()));
  const make = [], skipped = [];
  for (const z of chosen) {
    if (!(z[kind.key] || []).length) skipped.push(`${z.name || z.id} (no ${kind.key})`);
    else if (taken.has(kind.name(z.name || z.id).toLowerCase())) skipped.push(`${z.name || z.id} (already has one)`);
    else make.push([z]);
  }
  return { make, skipped };
}

function draftFor(st, zoneList) {
  const kind = KINDS[st.kind], ids = zoneList.map(z => z.id), id = () => AU.newDraft().id;
  const d = AU.newDraft();
  d.name = kind.key ? kind.name(zoneList[0].name || zoneList[0].id) : kind.name();
  d.run_mode = 'auto';
  d.triggers = [{ id: id(), type: 'zone', zone_ids: ids, group_ids: [], event: 'triggered', for_duration: null, trigger_filters: { ...st.filters } }];
  d.conditions = st.when === 'any' ? [] : [{ id: id(), type: 'zone_arm', zone_ids: ids, group_ids: [], state: st.when }];
  const action = { id: id(), type: kind.type, entity_ids: [], floor_ids: [], group_ids: [], zone_ids: ids, service: 'turn_on' };
  if (kind.type === 'light') Object.assign(action, { entity_ids_zone: [], entity_ids_other: [] });
  // The same start as "+ Notify" in the editor: nobody picked yet, a Disarm button on the phone.
  if (kind.type === 'notify') Object.assign(action, { target: '', title: '', message: 'HA-Overwatch: Zone triggered.', zone_ids: [], phone: { ...OW_NotifyOptions.defaults(), buttons: ['disarm_zone'] } });
  AU.normaliseActionControls(action);
  if (kind.type !== 'notify') {
    action.condition_mode = st.night ? 'night' : 'always';
    if (st.offMinutes > 0) { action.clear_mode = 'source_clears'; action.clear_for = hms(st.offMinutes); }
  }
  d.actions = [action];
  return d;
}

function render() {
  const st = AU._tpl, kind = KINDS[st.kind], esc = AU.escH;
  const p = plan(st);
  const chip = (on, attrs, text) => `<button type="button" ${attrs} style="padding:6px 11px;border-radius:7px;border:1px solid ${on ? 'rgba(10,132,255,0.7)' : 'rgba(255,255,255,0.14)'};background:${on ? 'rgba(10,132,255,0.22)' : 'rgba(255,255,255,0.04)'};color:#fff;font-size:var(--text-small);cursor:pointer;">${text}</button>`;
  const section = (title, body) => `<div style="margin-bottom:16px;"><div style="font-size:var(--text-small);font-weight:700;color:#ddd;margin-bottom:7px;">${title}</div>${body}</div>`;
  const count = kind.key ? p.make.length : (p.make[0] || []).length;
  AU._panelEl.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:16px 20px 14px;border-bottom:1px solid rgba(255,255,255,0.07);flex-shrink:0;">
      <span style="font-size:var(--text-main);font-weight:600;">Automation templates</span>
      <button id="owTplBack" style="${AU.btnStyle('rgba(255,255,255,0.08)','rgba(255,255,255,0.05)',true)}">\u2190 Back</button>
    </div>
    <div style="flex:1;overflow-y:auto;padding:16px 20px 20px;">
      <div style="font-size:var(--text-note);color:#a9adb2;margin-bottom:14px;">Pick what should happen. This makes normal automations you can open and change afterwards. Nothing you already have is changed.</div>
      ${section('When a zone is triggered, then', `<div style="display:flex;gap:8px;flex-wrap:wrap;">${Object.entries(KINDS).map(([k, v]) => chip(st.kind === k, `data-tpl-kind="${k}"`, esc(v.label))).join('')}</div>`)}
      ${section('Zones', `<div style="font-size:var(--text-note);color:#a9adb2;margin-bottom:6px;">Untick a zone to leave it out.</div><div style="display:flex;flex-wrap:wrap;gap:6px 14px;">${zonesSorted().map(z => `<label style="display:flex;align-items:center;gap:6px;font-size:var(--text-small);color:#ddd;"><input type="checkbox" data-tpl-zone="${esc(z.id)}" ${st.excluded.has(z.id) ? '' : 'checked'} style="accent-color:#0a84ff;">${esc(z.name || z.id)}</label>`).join('') || '<span style="color:#a9adb2;">No zones yet.</span>'}</div>`)}
      ${section('Triggered by', `<div style="display:flex;flex-wrap:wrap;gap:6px 14px;">${AU.TRIGGER_FILTER_KEYS.map(k => `<label style="display:flex;align-items:center;gap:6px;font-size:var(--text-small);color:#ddd;"><input type="checkbox" data-tpl-filter="${k}" ${st.filters[k] ? 'checked' : ''} style="accent-color:#0a84ff;">${esc(AU.TRIGGER_FILTER_LABELS[k] || k)}</label>`).join('')}</div>`)}
      ${section('While the zone is', `<div style="display:flex;gap:8px;flex-wrap:wrap;">${[['armed', 'Armed'], ['disarmed', 'Disarmed'], ['any', 'Either']].map(([v, t]) => chip(st.when === v, `data-tpl-when="${v}"`, t)).join('')}</div>`)}
      ${kind.key ? section('Timing', `<label style="display:flex;align-items:center;gap:8px;font-size:var(--text-small);color:#ddd;margin-bottom:8px;"><input type="checkbox" id="owTplNight" ${st.night ? 'checked' : ''} style="accent-color:#0a84ff;"> Only at night (sunset to sunrise)</label><label style="display:flex;align-items:center;gap:8px;font-size:var(--text-small);color:#ddd;">Turn off again <input id="owTplOff" type="number" min="0" max="240" value="${st.offMinutes}" style="${AU.inputStyle};width:80px;"> minutes after the zone clears (0 = leave on)</label>`) : ''}
      <div style="border-top:1px solid rgba(255,255,255,0.07);padding-top:14px;">
        <div style="font-size:var(--text-small);color:#ddd;margin-bottom:6px;">${kind.key ? `Makes ${count} automation${count === 1 ? '' : 's'}, one per zone${count ? ': ' + esc(p.make.map(([z]) => kind.name(z.name || z.id)).join(', ')) : ''}.` : `Opens one automation for ${count} zone${count === 1 ? '' : 's'}, for you to pick who gets it, then Save.`}</div>
        ${p.skipped.length ? `<div style="font-size:var(--text-note);color:#a9adb2;margin-bottom:8px;">Left out: ${esc(p.skipped.join(', '))}</div>` : ''}
        ${AU.TRIGGER_FILTER_KEYS.some(k => st.filters[k]) ? '' : '<div style="font-size:var(--text-note);color:#ff9d9a;margin-bottom:8px;">Tick at least one "Triggered by" type, or it will never run.</div>'}
        <button id="owTplCreate" ${count && AU.TRIGGER_FILTER_KEYS.some(k => st.filters[k]) ? '' : 'disabled'} style="${AU.btnStyle('#0064d2','rgba(0,100,210,0.18)')}">${kind.key ? `Create ${count} automation${count === 1 ? '' : 's'}` : 'Open in the editor'}</button>
      </div>
    </div>`;

  const el = AU._panelEl;
  el.querySelector('#owTplBack').onclick = () => { AU._tpl = null; AU.renderList(); };
  el.querySelectorAll('[data-tpl-kind]').forEach(b => b.onclick = () => { st.kind = b.dataset.tplKind; render(); });
  el.querySelectorAll('[data-tpl-when]').forEach(b => b.onclick = () => { st.when = b.dataset.tplWhen; render(); });
  el.querySelectorAll('[data-tpl-zone]').forEach(c => c.onchange = () => { if (c.checked) st.excluded.delete(c.dataset.tplZone); else st.excluded.add(c.dataset.tplZone); render(); });
  el.querySelectorAll('[data-tpl-filter]').forEach(c => c.onchange = () => { st.filters[c.dataset.tplFilter] = c.checked; render(); });
  const night = el.querySelector('#owTplNight'); if (night) night.onchange = () => { st.night = night.checked; };
  const off = el.querySelector('#owTplOff');
  if (off) { off.onchange = () => { st.offMinutes = Math.max(0, Math.min(240, Number(off.value) || 0)); }; off.onkeydown = e => e.stopPropagation(); }
  el.querySelector('#owTplCreate').onclick = () => create(st);
}

async function create(st) {
  const kind = KINDS[st.kind], p = plan(st);
  if (!kind.key) {
    AU._tpl = null;
    AU._editing = 'new'; AU._draft = draftFor(st, p.make[0]); AU._collapsedSteps = {};
    AU.renderEditor();
    return;
  }
  const btn = AU._panelEl.querySelector('#owTplCreate');
  if (btn) { btn.disabled = true; btn.textContent = 'Creating\u2026'; }
  const failed = [];
  for (const zl of p.make) {
    const d = draftFor(st, zl);
    const r = await AU.pushToHA(d);
    if (r?.ok === false) failed.push(`${d.name}: ${r.detail || 'failed'}`);
  }
  AU._tpl = null;
  await AU.loadFromHA();
  AU.renderList();
  if (failed.length) alert(`Some automations were not made:\n${failed.slice(0, 10).join('\n')}`);
}

AU.openTemplates = () => { AU._tpl = freshState(); render(); };
AU.templateDraftFor = draftFor;   // for tests
})();
