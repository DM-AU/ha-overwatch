/* HA Overwatch: one camera from several integrations (D-091), dashboard side. Admins only.
 * The server (server-modules/core/camera-merges.js) finds the copies and does the merging. This file has
 *   - the card "These look like one camera", in the Zone Editor and on "Devices to sort out" (cameraTwinHtml),
 *   - the page to check the choices before merging (_mergeOpen),
 *   - what a merged camera adds to its row in the Zone Editor (cameraMergeSettingsHtml and the small ones above it).
 * One click and one change handler on the document serve them all (data-merge), so redrawing needs no wiring.
 * Classic script: functions are global. Names come from Home Assistant, so everything goes through escapeHtml. */

let _merging = null;    // the open page: { devices, merge, plan, choice }
let _mergeQueue = Promise.resolve();   // one after the other, so a second change made quickly is not lost
const _mergeLinking = new Set();   // rows where a copy is being chosen
const _mergeUnticked = new Map();   // suggestion -> devices that are not the same camera

const _camWorks = id => !!haStates[id] && haStates[id].state !== 'unavailable';
const _mergeButton = (action, label, data = {}, cls = '') => `<button type="button" class="merge-btn ${cls}" data-merge="${action}" ${Object.entries(data).map(([k, v]) => `data-${k}="${escapeHtml(v)}"`).join(' ')}>${escapeHtml(label)}</button>`;
const _mergeOptions = (list, chosen) => list.map(([v, t]) => `<option value="${escapeHtml(v)}" ${v === chosen ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('');
const _mergeSelect = (what, label, list, chosen, data = '') => `<label class="merge-field">${label}<select data-merge="${what}" ${data}>${_mergeOptions(list, chosen)}</select></label>`;
const _sourceList = m => [...new Map(m.copies.filter(c => c.used).map(c => [c.platform, c.source]))];
const _and = list => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;

/* ── The suggestion ── */
function cameraTwinHtml(s) {
  const live = s.plan.copies.filter(c => !c.offline), rest = s.plan.copies.filter(c => c.offline);
  // A new address each minute: a redraw in between shows the same picture without asking again.
  const m = cameraMerges.all.find(x => x.id === s.merge), out = _mergeUnticked.get(s.key) || new Set();
  // What is merged already stays; that is changed with "Separate again".
  const tick = c => { const fixed = !!m?.copies.some(x => x.device === c.device); return `<input type="checkbox" data-merge="tick" data-key="${escapeHtml(s.key)}" data-device="${escapeHtml(c.device)}" ${out.has(c.device) ? '' : 'checked'} ${fixed ? 'disabled' : ''}>`; };
  const n = s.plan.copies.filter(c => !out.has(c.device)).length, some = s.plan.copies.length > 2, views = s.plan.views.map(v => v.label);
  const picture = c => `<label class="merge-tick${out.has(c.device) ? ' off' : ''}"><img src="${escapeHtml(apiPath(`ow/snap-cache/${encodeURIComponent(c.camera)}`))}?t=${Math.floor(Date.now() / 60000)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
    <span class="merge-caption">${some ? tick(c) : ''}<span><b>${escapeHtml(c.name)}</b>${escapeHtml(c.source)}${out.has(c.device) ? '<br>Stays separate' : ''}</span></span></label>`;
  return `<section class="merge-card" data-key="${escapeHtml(s.key)}" aria-label="Possible duplicate"><h4>These look like one camera</h4><p>${escapeHtml(s.why)}${some ? ' Untick any that is not the same camera. It stays separate.' : ''}</p>
    <div class="merge-pictures">${live.map(picture).join('')}</div>
    ${rest.map(c => `<label class="merge-tick merge-tick-row">${tick(c)}<span>${escapeHtml(`${c.name} from ${c.source}, offline`)}</span></label>`).join('')}
    ${views.length > 1 && !out.size ? `<p>If you merge them all, ${escapeHtml(_and(views))} stay ${views.length} pictures of one camera, and what they detect counts once.</p>` : ''}
    <div class="merge-buttons">${n > 1 ? _mergeButton('review', out.size ? `Merge ${n} into one` : 'Merge into one', { key: s.key }, 'go') : ''}${_mergeButton('apart', 'Not the same camera', { key: s.key })}</div></section>`;
}

/* ── The page ── */
function _mergeOpen(devices, merge, plan) {
  _merging = { devices, merge, plan, choice: { name: plan.name, video: plan.video, low: plan.low[0] || '', source: plan.source, without: plan.without || [], off: plan.sensors.filter(g => !g.on).map(g => g.key) } };
  if (!document.getElementById('mergePage')) {
    const page = document.createElement('div');
    page.id = 'mergePage';
    page.setAttribute('role', 'dialog');
    page.setAttribute('aria-label', 'Merge into one camera');
    page.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') _mergeClose(); });
    page.addEventListener('input', e => { if (e.target.id === 'mergeName') _merging.choice.name = e.target.value; });
    document.body.appendChild(page);
  }
  _mergeDraw();
  document.querySelector('#mergePage h2').focus();
}
function _mergeClose() { _merging = null; document.getElementById('mergePage')?.remove(); }

const _backupNote = (sources, video) => {
  const others = sources.filter(([p]) => p !== video).map(([, name]) => name), chosen = sources.find(([p]) => p === video)?.[1];
  return others.length ? `If ${chosen} goes offline, ${_and(others)} takes over until it is back.` : '';
};
// "UniFi Protect has only still pictures of this camera in Home Assistant. Live video comes from Reolink."
const _streams = id => { const f = haStates[id]?.attributes?.supported_features; return f === undefined || f === null || (Number(f) & 2) !== 0; };
const _liveNote = views => {
  const v = views.find(x => x.backup && !_streams(x.camera) && _streams(x.backup));
  return v ? `<p>${escapeHtml(`${cameraSource(_cameraPlatform(v.camera))} has only still pictures of this camera in Home Assistant. Live video comes from ${cameraSource(_cameraPlatform(v.backup))}.`)}</p>` : '';
};
const _countNote = (sources, source) => source === 'both' ? 'One detection seen by both is one alarm and one line in a report. If one source is offline or misses it, the other still counts.'
  : `If ${sources.find(([p]) => p === source)?.[1]} goes offline, the other source takes over. What only the other one sees does not count.`;
const _countList = sources => [['both', sources.length > 2 ? 'All, counted once' : 'Both, counted once'], ...sources.map(([p, name]) => [p, `${name} only`])];

function _mergeDraw() {
  const page = document.getElementById('mergePage'), { plan, choice, merge } = _merging, sources = _sourceList(plan);
  const top = page.scrollTop, unused = plan.copies.filter(c => !c.used);
  const chip = g => { const on = !choice.off.includes(g.key); return `<button type="button" class="merge-chip${on ? '' : ' off'}" data-merge="kind" data-key="${escapeHtml(g.key)}" aria-pressed="${on}">${on ? '✓' : '✕'} ${escapeHtml(g.label)}</button>`; };
  page.innerHTML = `<div class="merge-page"><h2 tabindex="-1">Merge into one camera</h2><p>The best options are already chosen. Change any of them, now or later.</p>
    <label class="merge-field">Name<input id="mergeName" type="text" maxlength="80" value="${escapeHtml(choice.name)}" autocomplete="off"></label>
    <section><h3>Video</h3>${sources.length > 1 ? _mergeSelect('p-video', 'Picture from', sources, choice.video) : ''}<p>${escapeHtml(_backupNote(sources, choice.video))}</p>${_liveNote(plan.views)}
      ${plan.views.length > 1 ? `<p>This camera has ${plan.views.length} views, and both stay: ${escapeHtml(_and(plan.views.map(v => v.label)))}.</p>` : ''}
      ${_mergeSelect('p-low', 'Low resolution version', [['', 'None'], ...plan.lows.map(l => [l.id, l.name])], choice.low)}</section>
    ${plan.sensors.length ? `<section><h3>Detections</h3><div class="merge-chips">${plan.sensors.map(chip).join('')}</div>
      ${sources.length > 1 ? `${_mergeSelect('p-source', 'Detections from', _countList(sources), choice.source)}<p>${escapeHtml(_countNote(sources, choice.source))}</p>` : ''}</section>` : ''}
    ${plan.controls.length ? `<section><h3>Controls</h3><p>${escapeHtml(_and(plan.controls.map(c => `${c.name} from ${c.source}`)))}</p></section>` : ''}
    ${unused.length ? `<section><h3>Not used</h3>${unused.map(c => `<p>${escapeHtml(`${c.name} from ${c.source}${c.offline ? ', offline' : ''}`)}</p>`).join('')}</section>` : ''}
    <p class="merge-note">Nothing changes in Home Assistant. Zones, alarms and automations keep working, and you can separate the cameras again at any time.</p>
    <div class="merge-buttons">${_mergeButton('save', merge ? 'Save' : 'Merge', {}, 'go')}${_mergeButton('cancel', 'Cancel')}</div></div>`;
  page.scrollTop = top;
}

/* ── A merged camera in the Zone Editor ── */
// "UniFi Protect is offline, using Reolink"
function cameraTakeoverHtml(m) {
  const from = id => m.copies.find(c => c.platform === (id && _cameraPlatform(id)))?.source;
  const moved = m.views.map(v => [v.camera, cameraMerges.working(v.camera)]).find(([camera, now]) => now !== camera);
  if (moved) return `<span class="merge-offline">${escapeHtml(`${from(moved[0]) || 'The chosen source'} is offline, using ${from(moved[1]) || 'the other one'}`)}</span>`;
  const down = haStatesReadyForFault() ? m.copies.find(c => c.used && !_camWorks(c.camera)) : null;
  return down ? `<span class="merge-offline">${escapeHtml(`${down.source} is offline`)}</span>` : '';
}
const _cameraPlatform = id => (_haRegistry.entities || []).find(e => e.entity_id === id)?.platform;
function cameraCopyStateHtml(c) {
  if (!c) return '';
  const works = _camWorks(c.camera);
  return !c.used ? `${works ? 'Working' : 'Offline'}, not used` : works ? 'Working' : '<span class="merge-offline">Offline</span>';
}
const cameraMergeLows = m => Object.keys(m.cameras).filter(id => !m.views.some(v => v.camera === id) && _camWorks(id))
  .map(id => [id, `${cameraSource(_cameraPlatform(id))}, ${haStates[id].attributes?.friendly_name || id}`]);

function cameraMergeSettingsHtml(row) {
  const m = row.merge, sources = _sourceList(m), id = `data-id="${escapeHtml(m.id)}"`;
  return `<section class="merge-settings"><label class="merge-field">Name<input type="text" maxlength="80" data-merge="name" ${id} value="${escapeHtml(m.name)}" autocomplete="off"></label>
      ${sources.length > 1 ? `${_mergeSelect('video', 'Picture from', sources, m.video, id)}<p>${escapeHtml(_backupNote(sources, m.video))}</p>${_liveNote(m.views)}
      ${m.sensors.length ? `${_mergeSelect('source', 'Detections from', _countList(sources), m.source, id)}<p>${escapeHtml(_countNote(sources, m.source))}</p>` : ''}` : ''}</section>
    <section class="merge-settings"><h6>Merged from</h6>${m.copies.map((c, i) => `<div class="merge-copy"><span>${escapeHtml(`${c.name}, ${c.source}`)}</span><span data-zdev-state="${escapeHtml(row.key)}#c${i}">${cameraCopyStateHtml(c)}</span></div>`).join('')}
      <div class="merge-buttons">${_mergeButton('separate', 'Separate again', { id: m.id })}</div>${cameraLinkHtml(row)}</section>`;
}
// Linking by hand: a button, then a list of the other cameras, those of the same Home Assistant area first.
function cameraLinkHtml(row) {
  if (!_mergeLinking.has(row.key)) return _mergeButton('link', row.merge ? 'Add another copy…' : 'Merge with another copy…', { key: row.key }, 'quiet');
  const devices = new Map((_haRegistry.devices || []).map(d => [d.id, d])), mine = row.merge ? row.merge.copies.map(c => c.device) : [row.device?.id];
  const area = devices.get(mine[0])?.area_id, found = new Map();
  for (const e of _haRegistry.entities || []) {
    if (!e.entity_id.startsWith('camera.') || e.entity_id.startsWith('camera.overwatch_') || e.disabled_by || !devices.has(e.device_id) || mine.includes(e.device_id) || cameraMerges.ofDevice(e.device_id)) continue;
    const d = devices.get(e.device_id);
    found.set(d.id, { near: !!area && d.area_id === area, text: `${d.name_by_user || d.name || e.entity_id} (${cameraSource(e.platform)})` });
  }
  const list = [...found].sort(([, a], [, b]) => b.near - a.near || a.text.localeCompare(b.text)).map(([id, d]) => [id, d.text]);
  return _mergeSelect('linkto', 'The other copy of this camera', [['', list.length ? 'Choose a camera' : 'No other cameras'], ...list], '', `data-key="${escapeHtml(row.key)}" data-id="${escapeHtml(row.merge?.id || '')}" data-device="${escapeHtml(row.device?.id || '')}"`);
}

/* ── Asking the server ── */
function _mergeAsk(body, done) { return _mergeQueue = _mergeQueue.then(() => _mergeSend(body, done)); }
async function _mergeSend(body, done) {
  try {
    await Promise.all([..._zoneSaveChains.values()]).catch(() => {});   // a zone still being saved would undo this
    const r = await fetch(apiPath('ow/camera-merges'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const answer = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(answer.error || `HTTP ${r.status}`);
    if (done) {
      await loadZones();
      await loadDeviceInbox();
      subscribeHAEntities();
      renderZones();
      if (editorMode) renderZonesEditorStable(true, true);
      showToast(done, 'ok');
    }
    return answer;
  } catch (e) {
    showToast(`Not done: ${e.message}`, 'error');
    if (editorMode) renderZonesEditorStable(true, true);   // back to what is saved
    return null;
  }
}

document.addEventListener('click', async e => {
  const button = e.target.closest?.('button[data-merge]');
  if (!button) return;
  const { merge: action, key, id } = button.dataset, twin = deviceInboxTwins().find(s => s.key === key);
  if (action === 'review' && twin) {
    const all = twin.plan.copies.map(c => c.device), without = all.filter(d => _mergeUnticked.get(key)?.has(d)), devices = all.filter(d => !without.includes(d));
    const answer = without.length ? await _mergeAsk({ action: 'plan', merge: twin.merge || undefined, devices, choice: { without } }) : twin;
    if (answer) _mergeOpen(devices, twin.merge, answer.plan);
  }
  else if (action === 'apart' && twin) _mergeAsk({ action: 'apart', devices: twin.plan.copies.map(c => c.device) }, 'They stay separate cameras');
  else if (action === 'cancel') _mergeClose();
  else if (action === 'link') { _mergeLinking.add(key); renderZonesEditorStable(true); }
  else if (action === 'separate') { const m = cameraMerges.all.find(x => x.id === id); if (m) _mergeAsk({ action: 'separate', merge: id }, `${m.name} is separate cameras again`); }
  else if (action === 'kind') {
    const { choice } = _merging;
    choice.off = choice.off.includes(key) ? choice.off.filter(k => k !== key) : [...choice.off, key];
    _mergeDraw();
    document.querySelector(`#mergePage [data-key="${CSS.escape(key)}"]`)?.focus();
  } else if (action === 'save') {
    button.disabled = true;   // a second tap would merge what is merged
    const { devices, merge, choice } = _merging;
    const answer = await _mergeAsk({ action: merge ? 'change' : 'merge', devices, merge: merge || undefined, choice }, `${choice.name || 'The camera'} is one camera now`);
    if (answer) { _mergeLinking.clear(); _mergeClose(); } else button.disabled = false;
  }
});
document.addEventListener('change', async e => {
  const field = e.target.closest?.('select[data-merge], input[data-merge]');
  if (!field) return;
  const { merge: what, id, key, device } = field.dataset, value = field.value;
  if (what === 'tick') {
    const out = _mergeUnticked.get(key) || new Set(), twin = deviceInboxTwins().find(s => s.key === key);
    if (field.checked) out.delete(device); else out.add(device);
    _mergeUnticked.set(key, out);
    document.querySelectorAll('.merge-card').forEach(card => { if (twin && card.dataset.key === key) card.outerHTML = cameraTwinHtml(twin); });
    document.querySelector(`.merge-card input[data-key="${CSS.escape(key)}"][data-device="${CSS.escape(device)}"]`)?.focus();
    return;
  }
  if (what === 'linkto') {
    if (!value) return;
    const devices = id ? [value] : [device, value], answer = await _mergeAsk({ action: 'plan', merge: id || undefined, devices });
    if (answer) _mergeOpen(answer.plan.copies.map(c => c.device), id, answer.plan);
    return;
  }
  if (!what.startsWith('p-')) { _mergeAsk({ action: 'change', merge: id, choice: { [what]: value } }, 'Saved'); return; }
  _merging.choice[what.slice(2)] = value;
  if (what === 'p-video') {   // other channels are left for the low resolution version
    const { devices, merge, choice } = _merging, answer = await _mergeAsk({ action: 'plan', merge: merge || undefined, devices, choice: { ...choice, low: undefined } });
    if (answer && _merging) { _merging.plan = answer.plan; choice.low = answer.plan.low[0] || ''; }
  }
  if (_merging) _mergeDraw();
});
