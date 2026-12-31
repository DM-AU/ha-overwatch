/* HA Overwatch: "To check" on the History page (D-123): what someone has to look at, with a tick for what was reviewed. The ticks
 * are on the server (server-modules/core/review.js), so everyone who can open the History shares them. ow-history.js opens the page
 * and calls _revLoad() while this part is shown. On a wide screen the chosen one is beside the list, on a phone in its place in
 * it. A link in the Alarm Summary opens one: see reviewFromLink(). Classic script: functions are global. Names come from Home
 * Assistant, so everything goes through escapeHtml. */

const _REV_LEVEL = { alarm: 'Alarm', check: 'Check', ordinary: 'Ordinary' };
const _REV_KIND = { alarm: 'Triggered alarms', person: 'Person', vehicle: 'Vehicle', animal: 'Animal', door: 'Door', window: 'Window', motion: 'Motion', sound: 'Sound', smoke: 'Smoke', gas: 'Gas', gap: 'Offline' };
let _rev = null;             // { items, left, more } of the server
let _revPick = { show: 'open', day: '', zone: '', kind: '' };   // the filters
let _revId = '';             // the chosen one
let _revItem = null;         // the same with its reasons and pictures, or { id, error }
let _revLast = null;         // { ids, done }: what the last press changed, for "Undo"
let _revSaid = '';

/* ── A link in an email ── */
// The add-on is a frame in a page of Home Assistant, whose address says what to open: ?overwatch=<id>, or "review" for the list.
let _revLinkRead = false;
function reviewFromLink() {
  if (_revLinkRead) return;
  _revLinkRead = true;
  try {
    const page = window.parent, address = new URL(page.location.href), id = address.searchParams.get('overwatch');
    if (!id) return;
    address.searchParams.delete('overwatch');   // so that loading the page again does not open it again
    page.history.replaceState(page.history.state, '', address.pathname + address.search + address.hash);
    openHistory(id === 'review' ? '' : id, true);
  } catch {
    // Not in Home Assistant, or in a page that does not tell its address.
  }
}

/* ── Loading ── */
function _revReset(id) {
  _rev = _revItem = _revLast = null;
  _revPick = { show: 'open', day: '', zone: '', kind: '' };
  _revSaid = '';
  _revId = id || '';
}
const _revPath = () => `/review${_revPick.show === 'all' ? '?all=1' : ''}`;
async function _revLoad() {
  const path = _revPath();
  const answer = await _histAsk(path);
  if (path === _revPath()) _revTake(answer);
}
function _revTake({ time_zone, ...answer }) {
  _histZone = time_zone;
  if (JSON.stringify(answer) === JSON.stringify(_rev)) return;
  _rev = answer;
  _revDraw();
}
// link: it comes from an email, so it may be reviewed already or no longer there.
async function _revOpen(id, link = false) {
  _revId = id;
  _revItem = null;
  if (link && _rev) {
    const found = _rev.items.find(i => i.id === id);
    if (!found) _revSaid = 'What the link is about is no longer in this list.';
    else if (found.reviewed) _revPick.show = 'check';
  }
  _revDraw();
  if (link) document.querySelector(`#histList [data-row="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
  if (!id || !_rev?.items.some(i => i.id === id)) return;
  let item;
  try { item = await _histAsk(`/review?id=${encodeURIComponent(id)}`); } catch (e) { item = { id, error: e.message }; }
  if (_revId === id) { _revItem = item; _revDraw(); }
}
async function _revMark(ids, done, undo = false) {
  _revSaid = '';
  const at = [...document.querySelectorAll('#histList .rev-tick input')].indexOf(document.activeElement);
  const path = _revPath(), answer = await _histAsk(path, { ids, done });
  _revLast = undo ? null : { ids, done };
  delete answer.time_zone;
  if (path === _revPath()) _rev = answer;
  _revDraw();
  // The one that was ticked may have left the list: go on with the next.
  if (at >= 0 && !document.getElementById('historyPage')?.contains(document.activeElement)) {
    const ticks = document.querySelectorAll('#histList .rev-tick input');
    (ticks[Math.min(at, ticks.length - 1)] || document.querySelector('[data-rev=undo]'))?.focus();
  }
}

/* ── Drawing ── */
const _revOrdinary = i => i.level === 'ordinary';
function _revShown() {
  const p = _revPick;
  return (_rev?.items || []).filter(i => (p.show !== 'open' || !i.reviewed) && (!p.day || _histDay(i.at) === p.day) && (!p.zone || i.zones.includes(p.zone))
    && (!p.kind || (['alarm', 'gap'].includes(p.kind) ? i.what === p.kind : i.types.includes(p.kind))));
}
// Changes a part of the page only when it is different, and leaves the keyboard where it was.
function _revPut(box, html) {
  if (!box || box._revHtml === html) return;
  const key = box.contains(document.activeElement) && document.activeElement.dataset.key;
  box.innerHTML = html;
  box._revHtml = html;
  if (key) box.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}
const _revBy = r => `Reviewed${r.by ? ` by ${r.by}` : ''}, ${_histDay(r.at) === 'Today' ? '' : `${_histDay(r.at)}, `}${_histTime(r.at)}`;
const _revBadge = i => `<span class="rev-badge ${i.level}">${_REV_LEVEL[i.level] || 'Check'}</span>`;

function _revTabs() {
  const tab = (id, words) => `<button class="hist-chip" data-hist="tab" data-tab="${id}" data-key="tab-${id}" aria-pressed="${_histTab === id}">${words}</button>`;
  _revPut(document.getElementById('histTabs'), tab('check', `To check${_rev ? ` (${_rev.left})` : ''}`) + tab('all', 'Reports and alarms'));
}
function _revFilters() {
  const items = _rev.items, unique = names => [...new Set(names)].filter(Boolean);
  const select = (key, label, options) => `<label>${label}<select data-rev="${key}" data-key="${key}">${options.map(([v, text]) => `<option value="${escapeHtml(v)}" ${v === _revPick[key] ? 'selected' : ''}>${escapeHtml(text)}</option>`).join('')}</select></label>`;
  const chosen = (list, value) => (value && !list.includes(value) ? [...list, value] : list);   // a choice stays, also when nothing is left of it
  const kinds = chosen(Object.keys(_REV_KIND).filter(k => items.some(i => i.what === k || i.types.includes(k))), _revPick.kind);
  return `<div class="rev-filters">${select('show', 'Show', [['open', 'Not reviewed'], ['check', 'Reviewed ones too'], ['all', 'Ordinary ones too']])}
    ${select('day', 'Day', [['', 'All days'], ...chosen(unique(items.map(i => _histDay(i.at))).reverse(), _revPick.day).map(d => [d, d])])}
    ${select('zone', 'Zone', [['', 'All zones'], ...chosen(unique(items.flatMap(i => i.zones)), _revPick.zone).sort((a, b) => a.localeCompare(b)).map(z => [z, z])])}
    ${select('kind', 'What', [['', 'Everything'], ...kinds.map(k => [k, _REV_KIND[k]])])}</div>`;
}
function _revRow(i) {
  const open = i.id === _revId, id = escapeHtml(i.id), time = escapeHtml(_histTime(i.at)), title = escapeHtml(i.title);
  return `<div class="rev-row${open ? ' open' : ''}" data-row="${id}"><div class="rev-line">${_revOrdinary(i) ? '<span class="rev-tick"></span>'
    : `<label class="rev-tick"><input type="checkbox" data-rev="tick" data-id="${id}" data-key="tick-${id}" aria-label="Reviewed: ${title}, ${time}" ${i.reviewed ? 'checked' : ''}></label>`}
    <button class="rev-open" data-rev="open" data-id="${id}" data-key="open-${id}" aria-expanded="${open}"><span class="rev-when">${_revBadge(i)}<span>${time}</span></span><b>${title}</b>${i.reviewed ? `<span>${escapeHtml(_revBy(i.reviewed))}</span>` : ''}</button></div>
    ${open && !_histWide() ? `<div class="rev-detail">${_revDetail(i)}</div>` : ''}</div>`;
}
// Its pictures, why it is here, and its report.
function _revDetail(i) {
  const d = _revItem?.id === i.id ? _revItem : null;
  if (!d) return '<p>Loading.</p>';
  if (d.error) return `<p class="hist-bad">${escapeHtml(d.error)}</p>`;
  const file = name => escapeHtml(apiPath(`ow/history/file?id=${encodeURIComponent(i.entry)}&name=${encodeURIComponent(name)}`));
  return `${(d.pictures || []).length ? `<div class="hist-pictures">${d.pictures.map(p => `<figure><button data-hist="large" aria-label="Larger or smaller: ${escapeHtml(p.caption)}"><img loading="lazy" src="${file(p.file)}" alt="${escapeHtml(p.caption)}"></button><figcaption>${escapeHtml(p.caption)}</figcaption></figure>`).join('')}</div>` : ''}
    ${(d.lines || []).map(l => `<p>${escapeHtml(l)}</p>`).join('')}
    <div class="hist-buttons"><button class="inbox-btn" data-rev="report" data-id="${escapeHtml(i.entry)}">${i.entry.startsWith('night-') ? 'Open the Alarm Summary' : 'Open its report'}</button></div>`;
}
function _revDraw() {
  _revTabs();
  const list = document.getElementById('histList');
  if (!list || _histTab !== 'check') return;
  if (!document.getElementById('revList')) {
    list.innerHTML = '<div id="revFilters"></div><div id="revBar" class="rev-bar"></div><div id="revList"></div>';
    list._revHtml = null;
  }
  document.getElementById('historyPage').dataset.view = 'list';
  if (!_rev) { _revPut(document.getElementById('revList'), '<p>Loading.</p>'); return; }
  const shown = _revShown(), left = shown.filter(i => !_revOrdinary(i) && !i.reviewed), n = _revLast?.ids.length;
  _revPut(document.getElementById('revFilters'), _revFilters());
  const said = _revSaid || (_revLast ? `${n} marked as ${_revLast.done ? '' : 'not '}reviewed` : `${left.length} to review here`);
  _revPut(document.getElementById('revBar'), `<span role="status">${escapeHtml(said)}</span>${_revLast ? '<button class="inbox-btn" data-rev="undo" data-key="undo">Undo</button>' : ''}${left.length > 1 ? `<button class="inbox-btn go" data-rev="all" data-key="all">Tick all ${left.length} shown</button>` : ''}`);
  let day = '';
  _revPut(document.getElementById('revList'), (_rev.more ? '<p>Older ones are not shown.</p>' : '') + (shown.map(i => {
    const name = _histDay(i.at), heading = name === day ? '' : `<h3>${escapeHtml(name)}</h3>`;
    day = name;
    return heading + _revRow(i);
  }).join('') || `<p class="hist-note">${_rev.items.length ? 'Nothing left to review here.' : 'Nothing needs checking.'}</p>`));
  const side = document.getElementById('histEntry'), one = _rev.items.find(i => i.id === _revId);
  if (!_histWide()) return;
  _revPut(side, !one ? '<p class="hist-empty">Choose one to see it here.</p>' : `<p class="rev-when">${_revBadge(one)}<span>${escapeHtml(`${_histDay(one.at)}, ${_histTime(one.at)}`)}</span></p><h2>${escapeHtml(one.title)}</h2>${_revDetail(one)}
    ${_revOrdinary(one) ? '' : `<label class="rev-done"><input type="checkbox" data-rev="tick" data-id="${escapeHtml(one.id)}" data-key="side" ${one.reviewed ? 'checked' : ''}>Reviewed</label><p>${one.reviewed ? `${escapeHtml(_revBy(one.reviewed))}. ` : ''}Everyone who can open the History sees this.</p>`}`);
}

/* ── Buttons ── */
async function _revClick(event) {
  const button = event.target.closest('button[data-rev]');
  if (!button || button.disabled) return;
  const does = button.dataset.rev, id = button.dataset.id;
  await _revTry(async () => {
    if (does === 'open') await _revOpen(id === _revId && !_histWide() ? '' : id);
    else if (does === 'all') { button.disabled = true; await _revMark(_revShown().filter(i => !_revOrdinary(i) && !i.reviewed).map(i => i.id), true); }
    else if (does === 'undo') { button.disabled = true; await _revMark(_revLast.ids, !_revLast.done, true); }
    else if (does === 'report') {
      _histTab = 'all';
      _histView = 'entry';
      _histEntry = null;
      _revTabs();
      if (!_hist) await _histLoad('');
      const i = _rev.items.find(x => x.entry === id);
      await _histOpen(id, true, { at: i.at, title: i.title });
    }
  });
}
async function _revChange(event) {
  const { rev, id } = event.target.dataset, value = event.target.value;
  if (rev === 'tick') await _revTry(() => _revMark([id], event.target.checked));
  else if (rev) await _revTry(async () => { _revPick[rev] = value; _revLast = null; _revSaid = ''; _revDraw(); if (rev === 'show') await _revLoad(); });
}
// What failed is said, and the ticks are drawn as they are on the server.
async function _revTry(fn) {
  try { await fn(); } catch (e) {
    _revSaid = e.message;
    for (const id of ['revBar', 'revList', 'histEntry']) { const box = document.getElementById(id); if (box) box._revHtml = null; }
    _revDraw();
  }
}
