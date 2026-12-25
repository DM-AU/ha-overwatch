/* HA Overwatch: action sets, named lists of actions that alarms and automations share (D-082). The list of sets, the set
 * editor, and what the Automation Editor and the alarm editor both need to use one. The set editor is the Automation
 * Editor's action cards on a layer of its own, so it opens over either. A set says what is done and what is turned off how
 * long after the end; the alarm or automation that uses it says when it starts and when it is over.
 * What a set and a use hold, and what they are made into: server-modules/core/action-sets.js. Classic script. */
(function () {
'use strict';
const AU = window.OW_AutoInternal || (window.OW_AutoInternal = {});

const esc = s => AU.escH(s ?? '').replace(/'/g, '&#39;');
const uid = () => 'set_' + Math.random().toString(36).slice(2, 10);
const copy = v => JSON.parse(JSON.stringify(v));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const listed = parts => parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] || '';
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });

let sets = [], uses = {}, loaded = false;

async function request(path, body) {
  const r = await fetch(window.OW.apiPath(path), body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `error ${r.status}`);
  return data;
}
async function load() {
  OW_NotifyOptions.load();
  try { const d = await request('ow/action-sets'); sets = d.sets.sort(byName); uses = d.uses; loaded = true; }
  catch (e) { console.warn('[OW-Auto] action sets:', e); }
  return loaded;
}

/* ── What a set does, in words ── */
const setOf = use => use.own || sets.find(s => s.id === use.set_id);
const steps = use => setOf(use)?.actions || [];
const nameOfEntity = id => AU.haStates()[id]?.attributes?.friendly_name || id.split('.').pop().replace(/_/g, ' ');
const named = (ids, noun) => ids.length && ids.length <= 2 ? listed(ids.map(nameOfEntity)) : `${ids.length || 'no'} ${noun}s`;
function stepDevices(s) {
  const ids = ['light', 'siren', 'camera'].includes(s.type) ? AU.stepDevices(s) : s.entity_ids || [];
  return [...new Set([...ids, ...(s.entity_ids_other || []), ...(s.entity_ids_extra || []), ...(s.entity_id ? [s.entity_id] : [])])];
}
function stepText(s) {
  const what = named(stepDevices(s), s.type === 'camera_view' ? 'camera view' : ['light', 'siren', 'camera'].includes(s.type) ? s.type : 'device');
  const service = s.service || 'turn_on';
  if (s.type === 'notify') return `notify ${OW_NotifyOptions.summary(AU.notifyOptions(s)) || 'nobody yet'}`;
  if (s.type === 'arm') { const t = AU.armSummary(s); return t.charAt(0).toLowerCase() + t.slice(1); }
  if (s.type === 'camera') return `${service.replace(/_/g, ' ')} on ${what}`;
  if (s.type === 'camera_view') return `${{ turn_on: 'show', turn_off: 'hide' }[service] || 'toggle'} ${what}`;
  if (s.type === 'entity' && String(s.entity_id).startsWith('script.')) return `run ${what}`;
  return `${{ turn_on: 'turn on', turn_off: 'turn off' }[service] || service.replace(/_/g, ' ')} ${what}`;
}
const setText = set => set.actions.length ? cap(listed(set.actions.map(stepText))) : 'No actions yet';
const canUndo = s => (s.service || 'turn_on') === 'turn_on' && AU.conditionCanTurnOffAction(s);
function wait(text) {
  const [h, m, s] = String(text || '').split(':').map(Number), part = (n, word) => n > 0 && `${n} ${word}${n === 1 ? '' : 's'}`;
  return listed([part(h, 'hour'), part(m, 'minute'), part(s, 'second')].filter(Boolean));
}
function undoText(set) {
  const parts = set.actions.filter(s => canUndo(s) && s.undo !== false).map(s => {
    const what = named(stepDevices(s), s.type === 'camera_view' ? 'camera view' : s.type === 'entity' ? 'device' : s.type), after = wait(s.undo_for);
    return `${s.type === 'camera_view' ? `hides ${what}` : `turns off ${what}`} ${after ? `after ${after}` : 'at once'}`;
  });
  return parts.length ? `When it is over, the set ${listed(parts)}. What another action set still needs stays on until that is over too.` : 'Nothing in this set is turned off when it is over.';
}

/* ── Using a set ── */
const isLost = use => loaded && !setOf(use);
const useName = use => use.own ? `${use.own.name}, own copy` : setOf(use)?.name || 'Unknown action set';
const useText = use => isLost(use) ? 'This action set is no longer there, so Home Assistant keeps what it had. Remove it here, or add another'
  : setOf(use) ? setText(setOf(use)) : 'The action sets could not be loaded';
const useUndoText = use => setOf(use) ? undoText(setOf(use)) : '';
const undoes = use => steps(use).some(s => canUndo(s) && s.undo !== false);

// The list to choose from, inside either editor. on: { add(set), make() or nothing, close() }.
function pickerHtml(used, makeLabel) {
  const row = s => `<div class="ow-set-row"><div><b>${esc(s.name)}</b><span>${esc(setText(s))}</span></div><button type="button" class="ow-set-btn" data-set-pick="${esc(s.id)}" ${used.includes(s.id) ? 'disabled' : ''}>${used.includes(s.id) ? 'Added' : 'Add'}</button></div>`;
  return `<div class="ow-set-box" data-set-picker><b>Choose an action set</b>${sets.map(row).join('') || `<span>${loaded ? 'There are no action sets yet.' : 'The action sets could not be loaded.'}</span>`}
    <div class="ow-set-btns">${loaded ? '<button type="button" class="ow-set-btn" data-set-new>New action set</button>' : ''}${loaded && makeLabel ? `<button type="button" class="ow-set-btn" data-set-make>${esc(makeLabel)}</button>` : ''}<button type="button" class="ow-set-btn" data-set-close>Close</button></div></div>`;
}
function wirePicker(root, on) {
  const box = root.querySelector('[data-set-picker]');
  if (!box) return;
  box.querySelectorAll('[data-set-pick]').forEach(b => { b.onclick = () => on.add(sets.find(s => s.id === b.dataset.setPick)); });
  box.querySelector('[data-set-close]').onclick = on.close;
  const fresh = box.querySelector('[data-set-new]'), make = box.querySelector('[data-set-make]');
  if (fresh) fresh.onclick = () => openEditor({ id: uid(), name: '', actions: [] }, on.add);
  if (make) make.onclick = on.make;
}

// Opens the set of a use, or its own copy. done() runs after it was saved.
function editUse(use, done) {
  if (use.own) openEditor(use.own, saved => { use.own = saved; done(); }, true);
  else if (setOf(use)) openEditor(setOf(use), done);
}

// What a use decides, or an action's own settings, is not part of a step.
const CONTROLS = ['trigger_for', 'condition_mode', 'time_after', 'time_before', 'condition_entity', 'condition_state', 'trigger_filters', 'clear_mode', 'clear_for', 'clear_match', 'clear_conditions', 'maintain_state', 'off_when_limit_ends', 'maintain_interval', 'maintain_on'];
const asStep = a => Object.fromEntries(Object.entries(copy(a)).filter(([k]) => !CONTROLS.includes(k)));
/* One start and one end for actions that are to become a set, taken from them, or a text that says why it cannot be.
 * ends: the ways to end that a use has. */
function sharedStart(actions, ends) {
  const start = a => ({ trigger_for: a.trigger_for || '00:00:00', condition_mode: a.condition_mode || 'always',
    ...(a.condition_mode === 'time' ? { time_after: a.time_after, time_before: a.time_before } : {}), ...(a.condition_mode === 'entity' ? { condition_entity: a.condition_entity, condition_state: a.condition_state } : {}),
    ...(a.trigger_filters ? { trigger_filters: a.trigger_filters } : {}) });
  if (new Set(actions.map(a => JSON.stringify(start(a)))).size > 1) return 'These actions do not all start at the same time or under the same "Only run". A set starts as one, so make those the same first, or add the actions to a new set yourself.';
  const over = [...new Set(actions.map(a => a.clear_mode || 'none').filter(mode => mode !== 'none'))];
  if (over.length > 1 || over.some(mode => !ends.includes(mode))) return 'These actions are not all turned off by the same thing. A set ends as one, so make that the same first, or add the actions to a new set yourself.';
  return { ...copy(start(actions[0])), clear_mode: over[0] || ends[0], clear_for: '00:00:00' };
}

/* ── In the Automation Editor ── */
const newUse = set => AU.normaliseActionControls({ id: uid(), type: 'set', set_id: set.id, clear_mode: 'source_clears', clear_for: '00:00:00' });

function setUseCard(a, moveControls) {
  AU.normaliseActionControls(a);
  const over = [['source_clears', 'What started it has cleared'], ['after_delay', 'A set time after it started'], ['none', 'Never: leave everything on']];
  const inner = `${AU.actionCommonControlsHtml(a)}
    <div style="display:${undoes(a) ? 'grid' : 'none'};grid-template-columns:1fr 160px;gap:8px;margin-bottom:8px;">
      <div><label style="${AU.labelStyle}">It is over when</label><select id="act-clear-mode-${a.id}" style="${AU.selectStyle}">${over.map(([v, t]) => `<option value="${v}" ${a.clear_mode === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div data-set-time style="visibility:${a.clear_mode === 'after_delay' ? 'visible' : 'hidden'}"><label style="${AU.labelStyle}">Time</label><input id="act-clear-for-${a.id}" type="text" value="${esc(a.clear_for)}" placeholder="HH:MM:SS" pattern="\\d{2}:\\d{2}:\\d{2}" style="${AU.inputStyle}"/></div>
    </div>
    <div data-set-undo style="font-size:var(--text-note);color:#a9adb2;line-height:1.45;">${esc(useUndoText(a))}</div>`;
  const edit = setOf(a) ? `<button type="button" class="ow-set-btn" data-set-edit="${esc(a.id)}">${a.own ? 'Edit copy' : 'Edit set'}</button>` : '';
  return `<div class="ow-set-use">${AU.stepCard(a.id, `Action set: ${useName(a)}`, inner, 'action', edit + moveControls, AU.actionSummary(a))}</div>`;
}
function wireSetUse(a) {
  const edit = AU._panelEl.querySelector(`[data-set-edit="${CSS.escape(a.id)}"]`), mode = AU._panelEl.querySelector(`#act-clear-mode-${CSS.escape(a.id)}`);
  if (edit) edit.onclick = () => editUse(a, AU.renderEditorKeepScroll);
  mode?.addEventListener('change', () => { AU._panelEl.querySelector(`#act-clear-for-${CSS.escape(a.id)}`).closest('[data-set-time]').style.visibility = mode.value === 'after_delay' ? 'visible' : 'hidden'; });
}
const automationPicker = () => {
  const own = AU._draft.actions.filter(a => a.type !== 'set').length;
  return pickerHtml(AU._draft.actions.filter(a => a.type === 'set').map(a => a.set_id), own && "Make a set from this automation's own actions");
};
function wireAutomationPicker() {
  const show = on => { AU._pickSet = on; AU.renderEditorKeepScroll(); };
  const open = AU._panelEl.querySelector('[data-set-open]');
  if (open) open.onclick = () => show(!AU._pickSet);
  wirePicker(AU._panelEl, {
    close: () => show(false),
    add: set => { AU._draft.actions.push(newUse(set)); show(false); },
    make: () => {
      const own = AU._draft.actions.filter(a => a.type !== 'set'), start = sharedStart(own, ['source_clears', 'after_delay']);
      if (typeof start === 'string') { alert(start); return; }
      const actions = own.map(a => ({ ...asStep(a), id: uid(), undo: (a.clear_mode || 'none') !== 'none', undo_for: a.clear_for || '00:00:00' }));
      openEditor({ id: uid(), name: '', actions }, set => {
        const at = AU._draft.actions.indexOf(own[0]);
        AU._draft.actions.splice(at, 1, { ...newUse(set), ...start });
        AU._draft.actions = AU._draft.actions.filter(a => !own.includes(a));
        show(false);
      });
    },
  });
}

/* ── The set editor ── */
async function openEditor(set, done, own = false) {
  if (AU._setEdit) return;
  const below = { _panelEl: AU._panelEl, _draft: AU._draft, _editing: AU._editing, _collapsed: AU._collapsed };
  AU._setEdit = { id: set.id, own, known: sets.some(s => s.id === set.id), done, below };
  // Where it is used can have changed since the sets were loaded.
  await Promise.all([AU._setEdit.known && load(), ...(AU._open ? [] : [AU.loadHAEntities(), AU.loadDoorPins(), AU.loadAutomationAlarms()])]);
  if (AU._setEdit.known) set = sets.find(s => s.id === set.id) || set;
  AU.loadHAServices('camera');
  const layer = document.createElement('div');
  layer.id = 'owSetEditor';
  layer.className = 'ow-set-layer';
  document.body.appendChild(layer);
  Object.assign(AU, { _panelEl: layer, _editing: 'set', _collapsed: {}, _draft: { name: set.name, triggers: [], conditions: [], actions: copy(set.actions) } });
  AU.renderEditor();
  if (!set.name) layer.querySelector('#owSetName').focus();
}
function closeEditor() {
  AU._panelEl.remove();
  Object.assign(AU, AU._setEdit.below);
  AU._setEdit = null;
}

const usedBy = id => uses[id] || [];
function usedText(id) {
  const of = kind => usedBy(id).filter(u => u.kind === kind).map(u => u.name), alarms = of('alarm'), autos = of('automation');
  return [alarms.length && `Alarm${alarms.length > 1 ? 's' : ''}: ${listed(alarms)}.`, autos.length && `Automation${autos.length > 1 ? 's' : ''}: ${listed(autos)}.`].filter(Boolean).join(' ');
}
const places = n => n === 1 ? '1 place' : `${n} places`;

function renderSetEditor() {
  const { id, own, known } = AU._setEdit, d = AU._draft, used = known ? usedBy(id) : [];
  AU._panelEl.innerHTML = `
    <div class="ow-set-head"><b>${own ? 'Edit this copy' : known ? 'Edit action set' : 'New action set'}</b>
      <button id="owSetSave" style="${AU.btnStyle('#0064d2', 'rgba(0,100,210,0.18)')}">Save</button><button id="owSetBack" style="${AU.btnStyle('rgba(255,255,255,0.06)', 'rgba(255,255,255,0.04)', true)}">Back</button></div>
    <div id="owAutoScrollBody" class="ow-set-body">
      <label style="${AU.labelStyle}" for="owSetName">Name</label>
      <input id="owSetName" type="text" maxlength="80" placeholder="Front lights and camera" value="${esc(d.name)}" style="${AU.inputStyle}"/>
      ${own ? '<div class="ow-set-box"><b>Only used here</b><span>This is a copy from an action set that was deleted. What you change here changes nothing else.</span></div>'
        : used.length ? `<div class="ow-set-box"><b>Used in ${places(used.length)}</b><span>${esc(usedText(id))}</span>${used.length > 1 ? '<span class="warn">Saving changes all of them.</span>' : ''}</div>` : ''}
      ${AU.editorSection('🎯', 'Actions', 'Each alarm or automation decides when the set starts and when it is over. The set decides what it does then.', 'actions', AU._collapsed.actions,
        d.actions.map((a, i) => AU.actionCard(a, i, d.actions.length)).join('') || AU.emptyStepMsg('No actions yet.'),
        [['light', 'Light'], ['siren', 'Siren'], ['notify', 'Notify'], ['arm', 'Alarm or zone'], ['camera_view', 'Camera view'], ['camera', 'Camera'], ['script', 'HA Script'], ['entity', 'Other entity']]
          .map(([type, label]) => `<button class="ow-add-btn" data-add-action="${type}">+ ${label}</button>`).join(''))}
    </div>`;
  const name = AU._panelEl.querySelector('#owSetName');
  name.oninput = () => { d.name = name.value; };
  name.onkeydown = e => e.stopPropagation();
  AU.wireEditorSteps();
  AU._panelEl.querySelector('#owSetBack').onclick = closeEditor;
  AU._panelEl.querySelector('#owSetSave').onclick = saveEditor;
}

async function saveEditor() {
  const { id, own, done } = AU._setEdit, name = AU._draft.name.trim(), btn = AU._panelEl.querySelector('#owSetSave');
  if (!name) { alert('Give the action set a name.'); return; }
  if (!AU._draft.actions.length) { alert('Add at least one action.'); return; }
  const actions = AU._draft.actions.map(asStep);
  // A copy that is changed goes its own way: with its own ids it no longer waits for the other copies.
  if (own) { closeEditor(); done({ name, actions: actions.map(a => ({ ...a, id: uid() })) }); return; }
  btn.disabled = true; btn.textContent = 'Saving…';
  let result;
  try { result = await request('ow/action-sets', { id, name, actions }); }
  catch (e) { alert(`Not saved: ${e.message}`); btn.disabled = false; btn.textContent = 'Save'; return; }
  await changed();
  closeEditor();
  report(result, `${name} saved`);
  done(sets.find(s => s.id === id) || result.set);
}

// The sets and, when it is open, the automations: what is on the screen must not be older than what was just stored.
const changed = () => Promise.all([load(), AU._open && AU.loadFromHA({ keepOnError: true })]);
function report({ left = [], errors = [] }, fine) {
  const lines = [
    left.length && `Changed in Home Assistant itself, so left as it was there: ${listed(left)}. Open and save it in the Automation Editor to bring it up to date.`,
    errors.length && `Not updated in Home Assistant:\n${errors.join('\n')}`,
  ].filter(Boolean);
  if (lines.length) alert([`${fine}.`, ...lines].join('\n\n')); else window.showToast?.(`${fine} ✓`, 'ok');
}

// Under a step in the set editor, in place of when it starts and ends.
function stepUndoHtml(a) {
  const view = a.type === 'camera_view';
  return `<div data-set-step-undo="${esc(a.id)}" style="display:${canUndo(a) ? 'grid' : 'none'};grid-template-columns:1fr 160px;gap:8px;margin-top:10px;">
    <div><label style="${AU.labelStyle}">When it is over</label><select id="set-undo-${a.id}" style="${AU.selectStyle}"><option value="1">${view ? 'Hide again' : 'Turn off again'}</option><option value="" ${a.undo === false ? 'selected' : ''}>${view ? 'Leave showing' : 'Leave on'}</option></select></div>
    <div style="visibility:${a.undo === false ? 'hidden' : 'visible'}"><label style="${AU.labelStyle}">After</label><input id="set-undo-for-${a.id}" type="text" value="${esc(a.undo_for || '00:00:00')}" placeholder="HH:MM:SS" pattern="\\d{2}:\\d{2}:\\d{2}" style="${AU.inputStyle}"/></div></div>`;
}
function wireStepUndo(a) {
  const box = AU._panelEl.querySelector(`[data-set-step-undo="${CSS.escape(a.id)}"]`), time = AU._panelEl.querySelector(`#set-undo-for-${CSS.escape(a.id)}`);
  if (!box) return;
  const summary = () => { const el = AU._panelEl.querySelector(`[data-step-summary="${CSS.escape(a.id)}"]`); if (el) el.textContent = AU.actionSummary(a); };
  const card = box.closest('[data-set-step]');
  // After the card's own handlers: what is done, or to which device, decides whether it can be turned off again.
  ['change', 'input', 'mousedown'].forEach(type => card.addEventListener(type, () => setTimeout(() => { box.style.display = canUndo(a) ? 'grid' : 'none'; summary(); })));
  AU.wireSelect(`set-undo-${a.id}`, v => { a.undo = !!v; time.parentElement.style.visibility = v ? 'visible' : 'hidden'; });
  AU.wireInput(`set-undo-for-${a.id}`, v => { a.undo_for = v; });
}
const stepSummary = a => { const after = wait(a.undo_for); return `${cap(stepText(a))}${canUndo(a) && a.undo !== false ? `, and ${a.type === 'camera_view' ? 'hide' : 'turn off'} ${after ? `${after} after it is over` : 'when it is over'}` : ''}.`; };

/* ── The list ── */
function tabsHtml() {
  const tab = (id, label) => `<button type="button" class="ow-set-tab" data-set-tab="${id}" aria-pressed="${(AU._tab || 'automations') === id}">${label}</button>`;
  return `<div class="ow-set-tabs">${tab('automations', 'Automations')}${tab('sets', 'Action sets')}</div>`;
}
function wireTabs() {
  AU._panelEl.querySelectorAll('[data-set-tab]').forEach(b => { b.onclick = () => { AU._tab = b.dataset.setTab; AU._askDelete = null; AU.renderList(); if (AU._tab === 'sets') refreshList(); }; });
}

async function refreshList() { await load(); if (AU._open && !AU._editing && AU._tab === 'sets' && !AU._askDelete) AU.renderList(); }

function deleteHtml(s) {
  const used = usedBy(s.id), one = used.length === 1;
  if (!used.length) return `<div class="ow-set-ask"><span>Nothing uses this set. Delete it?</span><div class="ow-set-btns"><button type="button" class="ow-set-btn red" data-set-delete="copy">Delete</button><button type="button" class="ow-set-btn" data-set-keep>Keep it</button></div></div>`;
  const where = one ? esc(used[0].name) : used.length === 2 ? 'both places' : `all ${used.length} places`;
  return `<div class="ow-set-ask"><span><b>Give ${one ? 'it' : 'each place'} a copy:</b> nothing stops working. After that ${one ? 'the actions are its own' : 'you change the copies one by one'}.</span>
    <span><b>Remove the actions:</b> ${one ? `${where} no longer does` : 'they no longer do'} what this set did. Everything else in ${one ? 'it' : 'them'} stays.</span>
    <div class="ow-set-btns"><button type="button" class="ow-set-btn" data-set-delete="copy">Copy into ${where}, then delete</button><button type="button" class="ow-set-btn red" data-set-delete="remove">Remove from ${where}, then delete</button><button type="button" class="ow-set-btn" data-set-keep>Keep it</button></div></div>`;
}
function renderSetList() {
  const p = AU._panelEl;
  p.innerHTML = `
    <div class="ow-set-head"><b>Action sets</b>${loaded ? `<button id="owSetNew" style="${AU.btnStyle('#0064d2', 'rgba(0,100,210,0.18)')}">+ New action set</button>` : ''}<button id="owAutoCloseBtn" style="${AU.btnStyle('rgba(255,255,255,0.08)', 'rgba(255,255,255,0.05)', true)}">✕ Close</button></div>
    ${tabsHtml()}
    <div class="ow-set-body"><p>An action set is a list of actions with a name, such as the front lights and a camera. Add it to any alarm or automation, change it here once, and every place that uses it follows.</p>
      ${sets.map(s => `<div class="ow-set-card" data-set="${esc(s.id)}"><div class="ow-set-row"><div><b>${esc(s.name)}</b><span>${esc(setText(s))}</span><span>${usedBy(s.id).length ? `Used by ${esc(listed(usedBy(s.id).map(u => u.name)))}` : 'Not used yet'}</span></div>
        <button type="button" class="ow-set-btn" data-set-open>Edit</button><button type="button" class="ow-set-btn" data-set-ask>Delete</button></div>${AU._askDelete === s.id ? deleteHtml(s) : ''}</div>`).join('')
      || `<p>${loaded ? 'There are no action sets yet.' : AU._refreshing ? 'Loading…' : 'The action sets could not be loaded.'}</p>`}
    </div>`;
  wireTabs();
  p.querySelector('#owAutoCloseBtn').onclick = AU.close;
  const fresh = p.querySelector('#owSetNew');
  if (fresh) fresh.onclick = () => openEditor({ id: uid(), name: '', actions: [] }, AU.renderList);
  p.querySelectorAll('[data-set]').forEach(card => {
    const set = sets.find(s => s.id === card.dataset.set), ask = id => { AU._askDelete = id; renderSetList(); };
    card.querySelector('[data-set-open]').onclick = () => openEditor(set, AU.renderList);
    card.querySelector('[data-set-ask]').onclick = () => ask(set.id);
    card.querySelectorAll('[data-set-keep]').forEach(b => { b.onclick = () => ask(null); });
    card.querySelectorAll('[data-set-delete]').forEach(b => {
      b.onclick = async () => {
        card.querySelectorAll('button').forEach(x => { x.disabled = true; });
        b.textContent = 'Deleting…';
        try {
          const result = await request('ow/action-sets/delete', { id: set.id, mode: b.dataset.setDelete });
          await changed();
          report(result, result.deleted ? `${set.name} deleted` : `${set.name} was not deleted`);
        } catch (e) { alert(`Not deleted: ${e.message}`); }
        AU._askDelete = null;
        if (AU._open && !AU._editing) AU.renderList();
      };
    });
  });
}

const style = document.createElement('style');
style.textContent = `
  .ow-set-layer{position:fixed;inset:0;z-index:9700;background:#08080a;display:flex;flex-direction:column;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",sans-serif;font-size:var(--text-small);color:#e0e0e0;overflow:hidden}
  .ow-set-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:14px 18px 12px;border-bottom:1px solid rgba(255,255,255,.07);flex-shrink:0}.ow-set-head>b{font-size:var(--text-main);font-weight:600;flex:1}
  .ow-set-body{flex:1;overflow-y:auto;padding:14px 18px 40px}.ow-set-body>p{margin:0 0 12px;color:#a9adb2;line-height:1.45}
  .ow-set-tabs{display:flex;gap:8px;padding:12px 20px 0;flex-shrink:0}
  .ow-set-tab,.ow-set-btn{min-height:36px;padding:6px 14px;border:1px solid rgba(255,255,255,.16);border-radius:8px;background:rgba(255,255,255,.06);color:#ddd;font:inherit;font-size:var(--text-small);font-weight:600;cursor:pointer}
  .ow-set-tab[aria-pressed=true]{background:#e8eaec;color:#111}.ow-set-btn:disabled{opacity:.45;cursor:default}.ow-set-btn.red{color:#ff9a93;border-color:rgba(255,69,58,.45)}
  .ow-set-box,.ow-set-card,.ow-set-ask{display:flex;flex-direction:column;gap:10px;margin:10px 0;padding:12px;border:1px solid rgba(255,255,255,.12);border-radius:10px;background:rgba(255,255,255,.04);font-size:var(--text-small);line-height:1.45}
  .ow-set-box span{color:#a9adb2}.ow-set-box span.warn{color:#ffd479}.ow-set-ask{margin:0;border-color:#8a5a12;background:#241a0b}
  .ow-set-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.ow-set-row>div{flex:1 1 220px;min-width:0;display:flex;flex-direction:column;overflow-wrap:anywhere}.ow-set-row span{color:#a9adb2}
  .ow-set-btns{display:flex;flex-wrap:wrap;gap:8px}
  .ow-set-use>div{background:#14202b!important;border-color:#2f7fc4!important}`;
document.head.appendChild(style);

Object.assign(AU, { setUseCard, wireSetUse, automationPicker, wireAutomationPicker, renderSetEditor, renderSetList, stepUndoHtml, wireStepUndo, stepSummary, setTabsHtml: tabsHtml, wireSetTabs: wireTabs, loadSets: load, setSteps: steps, setUseText: useText });
window.OW_ActionSets = { load, uid, steps, undoes, useName, useText, useUndoText, pickerHtml, wirePicker, editUse, openEditor, sharedStart, asStep, exists: use => !!setOf(use) };
})();
