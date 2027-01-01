/* HA Overwatch: devices to sort out (D-069), dashboard side. Admins only.
 * No device joins a zone by itself: the server (server-modules/core/device-inbox.js) works out what waits, and does what the
 * buttons ask. This file shows it in three places:
 *   - the number of devices, on a sidebar button and on the button that opens the sidebar (deviceInboxOnHealth, from ow-log.js),
 *   - "You decide" in the Zone Editor, for the selected zone (deviceInboxZoneHtml),
 *   - the page "Devices to sort out", for every zone (openDeviceInbox).
 * Classic script: functions are global. Names come from Home Assistant, so everything goes through escapeHtml. */

let _inbox = null;            // the server's last answer
let _inboxCount = 0;
let _inboxKey = '';           // what the server had when it was loaded, see deviceInboxOnHealth
let _inboxBusy = false;
let _inboxSearch = '';
const _inboxOpen = new Set(); // items with their parts shown, and opened sections, kept through a redraw

// Called with each health check; devicesToSortOut is missing on a dashboard that is not an admin's.
function deviceInboxOnHealth(health) {
  const count = health.devicesToSortOut;
  if (typeof count !== 'number') return;
  const key = `${count}|${health.dataVersion}|${health.haRegistryRevision}|${health.deviceChangesSeq}`;
  const changed = key !== _inboxKey;
  _inboxKey = key;
  _inboxCount = count;
  _drawInboxBadge();
  if ((changed || !_inbox?.ready) && (count || _inbox)) loadDeviceInbox();
}

async function loadDeviceInbox() {
  try {
    const r = await fetch(apiPath('ow/device-inbox'), { cache: 'no-store' });
    if (r.ok) _setInbox(await r.json());
  } catch {
    // The next health check tries again.
  }
}

function _setInbox(box) {
  const same = JSON.stringify(box) === JSON.stringify(_inbox);
  _inbox = box;
  _inboxCount = box.count;
  _drawInboxBadge();
  if (same) return;
  _drawInboxPage();
  if (editorMode) renderZonesEditorStable(true, true);
}

function _drawInboxBadge() {
  const button = document.getElementById('inboxBtn');
  if (button) button.style.display = _inboxCount ? '' : 'none';
  for (const el of [button, document.getElementById('expandBtn')]) {
    if (!el) continue;
    let badge = el.querySelector('.inbox-badge');
    if (!badge) { badge = document.createElement('span'); badge.className = 'inbox-badge'; el.appendChild(badge); }
    badge.textContent = _inboxCount;
    badge.title = `${_inboxCount} device${_inboxCount === 1 ? '' : 's'} to sort out`;
    badge.style.display = _inboxCount ? '' : 'none';
  }
}

// How many devices a zone has to sort out, for the zone list.
function deviceInboxZoneCount(zoneId) {
  return _inbox ? [..._inbox.waiting, ..._inbox.decide].filter(i => i.zone_id === zoneId).length + deviceInboxTwins(zoneId).length : 0;
}

// Cameras of a zone that look like one (D-091), drawn by features/camera-merges/.
function deviceInboxTwins(zoneId = null) { return (_inbox?.same || []).filter(s => !zoneId || s.zone_ids[0] === zoneId); }

// The entities of a zone that "You decide" asks about, which its device list then leaves out.
function deviceInboxDecides(zoneId) {
  return new Set((_inbox?.decide || []).filter(i => i.zone_id === zoneId).flatMap(i => i.entities.map(e => e.id)));
}

/* ── Rows ── */
const _GHOST_TIP = 'The zone keeps it in its list, but Overwatch does not use it there. You can bring it back in the Zone Editor.';

// A button that asks the server for something: the item's key and the action. part: one entity of the item.
function _inboxButton(item, action, label, { main = false, part = '', tip = '' } = {}) {
  return `<button class="inbox-btn${main ? ' go' : ''}" data-inbox="${action}" data-key="${escapeHtml(item.key)}" data-part="${escapeHtml(part)}" title="${escapeHtml(tip)}">${escapeHtml(label)}</button>`;
}
function _inboxRow(item, buttons, note, parts = '') {
  return `<div class="inbox-row"><div class="inbox-name"><b title="${escapeHtml(item.entities.map(e => e.id).join('\n'))}">${escapeHtml(item.name)}</b><span>${escapeHtml(note)}</span></div><div class="inbox-buttons">${buttons}</div>${parts}</div>`;
}

function _waitingRow(item) {
  const open = _inboxOpen.has(item.key);
  const many = item.entities.length > 1
    ? `<button class="inbox-btn" data-inbox="toggle" data-key="${escapeHtml(item.key)}" aria-expanded="${open}">${open ? 'Hide parts' : `${item.entities.length} parts`}</button>` : '';
  const parts = many && open ? `<div class="inbox-parts">${item.entities.map(e => `<div class="inbox-row"><div class="inbox-name"><b title="${escapeHtml(e.id)}">${escapeHtml(e.name)}</b><span>${escapeHtml(e.type)}</span></div><div class="inbox-buttons">${
    _inboxButton(item, 'ghost', 'Ignore', { part: e.id, tip: _GHOST_TIP })}${_inboxButton(item, 'add', 'Add', { part: e.id, main: true })}</div></div>`).join('')}</div>` : '';
  return _inboxRow(item, many + _inboxButton(item, 'ghost', 'Ignore', { tip: _GHOST_TIP }) + _inboxButton(item, 'add', 'Add', { main: true }), item.what, parts);
}

function _decideRow(item) {
  const gone = !item.to_zone_id;
  return _inboxRow(item, _inboxButton(item, 'keep', 'Keep here', { tip: `It stays in ${item.zone}, and you are not asked again` })
    + (gone ? _inboxButton(item, 'remove', 'Remove', { main: true, tip: `Take it out of ${item.zone}` })
      : _inboxButton(item, 'move', `Move to ${item.to_zone}`, { main: true })), `${item.reason.charAt(0).toUpperCase()}${item.reason.slice(1)}`);
}

const _addAll = zoneId => `<button class="inbox-btn" data-inbox="addall" data-key="${escapeHtml(zoneId)}">Add all</button>`;

/* ── Zone Editor: "You decide" ── */
function deviceInboxZoneHtml(zone) {
  const mine = list => (_inbox?.[list] || []).filter(i => i.zone_id === zone.id);
  const waiting = mine('waiting'), decide = mine('decide');
  if (!waiting.length && !decide.length) return '';
  return `<div class="inbox-decide"><div class="inbox-head"><h4>You decide</h4>${waiting.length > 1 ? _addAll(zone.id) : ''}</div>
    ${waiting.length ? '<p>New in this Home Assistant area. Nothing here can trigger an alarm until you add it.</p>' : ''}
    ${waiting.map(_waitingRow).join('')}${decide.map(_decideRow).join('')}</div>`;
}

/* ── The page ── */
function openDeviceInbox() {
  if (!document.getElementById('deviceInbox')) {
    const page = document.createElement('div');
    page.id = 'deviceInbox';
    page.setAttribute('role', 'dialog');
    page.setAttribute('aria-label', 'Devices to sort out');
    page.innerHTML = '<div class="inbox-page"><div class="inbox-head"><h2>Devices to sort out</h2><button class="inbox-btn" id="inboxClose">Close</button></div><div id="inboxBody"></div></div>';
    document.body.appendChild(page);
    page.querySelector('#inboxClose').onclick = closeDeviceInbox;
    page.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') closeDeviceInbox(); });
    page.querySelector('#inboxClose').focus();
  }
  _drawInboxPage();
  loadDeviceInbox();
}
function closeDeviceInbox() { document.getElementById('deviceInbox')?.remove(); }

function _looseRow(item) {
  const options = [...zones].sort((a, b) => (a.name || '').localeCompare(b.name || '')).map(z => `<option value="${escapeHtml(z.id)}">${escapeHtml(z.name || z.id)}</option>`).join('');
  return _inboxRow(item, `<select class="inbox-zone" aria-label="Zone for ${escapeHtml(item.name)}"><option value="">Choose a zone</option>${options}</select>`
    + _inboxButton(item, 'ignore', 'Ignore', { tip: 'Take it off this list' }) + _inboxButton(item, 'add', 'Add', { main: true }),
  `${item.what}. ${item.area ? `Its area ${item.area} has no zone` : 'It has no area'}`);
}

// The page's fixed parts. A redraw fills them and leaves the search box alone: a new box would lose the cursor
// and close a phone's keyboard.
function _inboxShell(body) {
  const section = (id, title, note, search = '') => `<details class="inbox-section" data-section="${id}" ${_inboxOpen.has(id) ? 'open' : ''} hidden><summary>${title} (<span data-count></span>)</summary><p>${note}</p>${search}<div data-rows></div></details>`;
  body.innerHTML = `<div id="inboxTop"></div>
    ${section('loose', 'Not in any zone', 'They have no area in Home Assistant, or their area has no zone. They are not counted as waiting.',
    `<div class="inbox-head" hidden><input id="inboxSearch" type="search" placeholder="Search these devices" aria-label="Search these devices" value="${escapeHtml(_inboxSearch)}">${_inboxButton({ key: '' }, 'ignoreall', 'Ignore all shown')}</div>`)}
    ${section('ignored', 'Ignored', 'You took these off the list.')}`;
  body.querySelectorAll('details').forEach(d => d.addEventListener('toggle', () => { if (d.open) _inboxOpen.add(d.dataset.section); else _inboxOpen.delete(d.dataset.section); }));
  const search = body.querySelector('#inboxSearch');
  search.oninput = () => { _inboxSearch = search.value; _drawInboxPage(); };
}
function _fillInboxSection(body, id, shown, items, row) {
  const section = body.querySelector(`[data-section="${id}"]`);
  section.hidden = !shown;
  section.querySelector('[data-count]').textContent = items.length;
  section.querySelector('[data-rows]').innerHTML = items.map(row).join('');
}
const _looseShown = () => _inbox.loose.filter(i => `${i.name} ${i.what} ${i.area}`.toLowerCase().includes(_inboxSearch.toLowerCase()));

function _drawInboxPage() {
  const body = document.getElementById('inboxBody');
  if (!body) return;
  if (!_inbox?.ready) { body.innerHTML = `<p>${_inbox ? 'Waiting for Home Assistant\'s list of devices.' : 'Loading.'}</p>`; return; }
  if (!body.querySelector('#inboxTop')) _inboxShell(body);
  // A zone somebody chose but has not added yet stays chosen.
  const chosen = new Map([...body.querySelectorAll('.inbox-zone')].filter(s => s.value).map(s => [s.parentElement.querySelector('[data-key]').dataset.key, s.value]));
  const { waiting, decide, ignored } = _inbox;
  const byZone = new Map();
  for (const i of waiting) byZone.set(i.zone_id, [...(byZone.get(i.zone_id) || []), i]);
  body.querySelector('#inboxTop').innerHTML = `
    ${_inbox.same.length ? `<h3>Cameras that look like one</h3>${_inbox.same.map(cameraTwinHtml).join('')}` : ''}
    ${!waiting.length && !decide.length && !_inbox.same.length ? '<p>Nothing is waiting for you.</p>' : ''}
    ${waiting.length ? `<h3>New devices</h3><p>These are in the Home Assistant area of a zone. Nothing here can trigger an alarm until you add it.</p>${[...byZone].map(([id, items]) =>
      `<div class="inbox-head"><h4>${escapeHtml(items[0].zone)}</h4>${items.length > 1 ? _addAll(id) : ''}</div>${items.map(_waitingRow).join('')}`).join('')}` : ''}
    ${decide.length ? `<h3>Moved or gone</h3><p>A zone still uses these.</p>${decide.map(i => _decideRow({ ...i, name: `${i.zone}: ${i.name}` })).join('')}` : ''}`;
  const loose = _looseShown();
  _fillInboxSection(body, 'loose', _inbox.loose.length, loose, _looseRow);
  body.querySelector('#inboxSearch').parentElement.hidden = loose.length <= 8 && !_inboxSearch && document.activeElement?.id !== 'inboxSearch';
  _fillInboxSection(body, 'ignored', ignored.length, ignored, i => _inboxRow(i, _inboxButton(i, 'unignore', 'Show again'), i.what));
  body.querySelectorAll('.inbox-zone').forEach(s => { s.value = chosen.get(s.parentElement.querySelector('[data-key]').dataset.key) || ''; });
}

/* ── The buttons ── */
async function _inboxDo(requests, done) {
  if (_inboxBusy) return;
  _inboxBusy = true;
  try {
    await Promise.all([..._zoneSaveChains.values()]).catch(() => {});   // a zone still being saved would undo this
    let box = null;
    for (const body of requests) {
      const r = await fetch(apiPath('ow/device-inbox'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      box = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(box.error || `HTTP ${r.status}`);
    }
    await loadZones();
    await loadDoorPins();
    subscribeHAEntities();
    renderZones();
    _inbox = null;   // redraw also when only a zone changed
    _setInbox(box);
    showToast(done, 'ok');
  } catch (e) {
    showToast(`Not done: ${e.message}`, 'error');
    loadDeviceInbox();
  } finally {
    _inboxBusy = false;
  }
}

document.addEventListener('click', e => {
  const button = e.target.closest?.('[data-inbox]');
  if (!button || !_inbox || _inboxBusy) return;
  const { inbox: action, key, part } = button.dataset;
  const ids = i => i.entities.map(x => x.id);
  if (action === 'addall') {
    const items = _inbox.waiting.filter(i => i.zone_id === key);
    _inboxDo([{ action: 'add', zone_id: key, entity_ids: items.flatMap(ids) }], `${items.length} devices added to ${items[0]?.zone}`);
    return;
  }
  if (action === 'ignoreall') {
    const items = _looseShown();
    if (items.length && confirm(`Ignore ${items.length} devices? You can show them again under Ignored.`)) _inboxDo([{ action: 'ignore', entity_ids: items.flatMap(ids) }], `${items.length} devices ignored`);
    return;
  }
  const item = [..._inbox.waiting, ..._inbox.decide, ..._inbox.loose, ..._inbox.ignored].find(i => i.key === key);
  if (!item) return;
  if (action === 'toggle') {
    if (!_inboxOpen.delete(key)) _inboxOpen.add(key);
    _drawInboxPage();
    if (editorMode) renderZonesEditorStable(true);
    return;
  }
  let zoneId = item.zone_id, zoneName = item.zone;
  if (action === 'add' && !zoneId) {
    const select = button.parentElement.querySelector('.inbox-zone');
    zoneId = select?.value;
    if (!zoneId) { showToast('Choose a zone first', 'warn'); select?.focus(); return; }
    zoneName = zones.find(z => z.id === zoneId)?.name;
  }
  const name = (part && item.entities.find(x => x.id === part)?.name) || item.name;
  const said = { add: `${name} added to ${zoneName}`, ghost: `${name} is ignored in ${zoneName}`, keep: `${name} stays in ${zoneName}`, remove: `${name} removed from ${zoneName}`, move: `${name} moved to ${item.to_zone}`, ignore: `${name} ignored`, unignore: `${name} is on the list again` };
  _inboxDo([{ action, zone_id: zoneId, to_zone_id: item.to_zone_id, entity_ids: part ? [part] : ids(item) }], said[action]);
});
