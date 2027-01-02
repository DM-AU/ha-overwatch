/* HA Overwatch: the History page (D-092), administrators only. Every alarm that was triggered, every detection report and daily
 * report, and who it was sent to. The server keeps it (server-modules/core/history.js); this file draws the list, one entry with
 * its pictures, and "What is kept". The part "To check" is in ow-review.js. On a wide screen the entry is beside the list, on a phone in its place.
 * While the page is open it asks the server again every 15 s. Classic script: functions are global. Names come from Home
 * Assistant, so everything goes through escapeHtml. */

const _HIST_KINDS = [['', 'All'], ['alarm', 'Alarms'], ['seen', 'Detections'], ['daily', 'Daily and summary'], ['short', 'Too short'], ['missed', 'Not sent']];
const _HIST_ICON = {
  alarm: 'M12 2l7 4v6c0 5-3 9-7 10-4-1-7-5-7-10V6zM12 8v5M12 16.5v.01',
  seen: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z',
  daily: 'M3 6h18v12H3zM3 7l9 6 9-6',
  short: 'M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18z',
  night: 'M20 14.5A8.5 8.5 0 019.5 4 8.5 8.5 0 1020 14.5z',
};
const _HIST_FIRST = 4;       // pictures shown before "Show all"
let _hist = null;            // { kind, entries, more, missed, keep_days, history_months, older: more pages were loaded }
let _histEntry = null;       // the open entry, or null
let _histView = 'list';      // what a phone shows: list, entry or keep
let _histAll = false;        // every picture of the entry is shown
let _histSaid = '';          // the answer to the last button
let _histTimer = null;
let _histZone;               // the time zone of the home: the page has the same times as the emails, wherever it is opened
let _histTab = 'all';        // which part is shown: check (ow-review.js) or all

// Called once the sidebar is there. A paired tablet may not see the history, so it has no button for it.
function bindHistoryButton() {
  const button = document.getElementById('historyBtn');
  if (!button) return;
  button.style.display = document.querySelector('meta[name="ow-direct"]') ? 'none' : '';
  button.onclick = () => openHistory();
  if (button.style.display !== 'none') reviewFromLink();
}

// link: from an email, with the id of one that needs checking, or '' for all of them.
// keep: straight to how long everything is kept.
function openHistory(id = '', link = false, keep = false) {
  if (document.getElementById('historyPage')) return;
  const page = document.createElement('div');
  page.id = 'historyPage';
  page.setAttribute('role', 'dialog');
  page.setAttribute('aria-label', 'History');
  page.innerHTML = `<header class="hist-head"><h2>History</h2><button class="inbox-btn" data-hist="keep">What is kept</button><button class="inbox-btn" data-hist="close">Close</button></header>
    <nav class="hist-chips" id="histTabs" aria-label="Parts of the History"></nav><div class="hist-panes"><div class="hist-list" id="histList"><p>Loading.</p></div><div class="hist-entry" id="histEntry"></div></div>`;
  document.body.appendChild(page);
  page.addEventListener('click', _histClick);
  page.addEventListener('click', _revClick);
  page.addEventListener('change', _revChange);
  page.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') closeHistory(); });
  // A picture that was deleted meanwhile. Errors do not bubble, so this listens on the way down.
  page.addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.closest('figure').remove(); }, true);
  _hist = _histEntry = null;
  _histView = 'list';
  _histSaid = '';
  page.querySelector('[data-hist=close]').focus();
  _revReset(id);
  if (keep) { _histTab = 'all'; _histShowKeep(); } else _histStart(id, link);
  _histTimer = setInterval(_histRefresh, 15000);
}
// First what needs checking. When nothing is left of that, the reports and alarms.
async function _histStart(id, link) {
  _histTab = 'check';
  try { await _revLoad(); } catch { /* the next round tries again */ }
  if (!document.getElementById('historyPage')) return;
  if (!link && !_rev?.left) _histShow('all');
  else if (id) await _revOpen(id, true);
  else { const first = _histWide() && _rev?.items.find(i => !i.reviewed); if (first) await _revOpen(first.id); }
}
function _histShow(tab) {
  _histTab = tab;
  _histView = 'list';
  _histSaid = '';
  _revTabs();
  for (const id of ['histList', 'histEntry']) { const box = document.getElementById(id); box.innerHTML = ''; box._revHtml = null; }
  if (tab === 'check') _revDraw(); else if (_hist) { _histDrawList(); _histDrawEntry(); } else _histLoad('');
}
function closeHistory() {
  clearInterval(_histTimer);
  document.getElementById('historyPage')?.remove();
}

/* ── Loading ── */
async function _histAsk(path, body) {
  const r = await fetch(apiPath(`ow/history${path}`), body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  const answer = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(answer.error || `The server answered ${r.status}`);
  return answer;
}
async function _histLoad(kind) {
  try {
    const answer = await _histAsk(`?kind=${kind}`);
    _histZone = answer.time_zone;
    _hist = { ...answer, kind };
    _histDrawList();
    // Beside the list there is always something to see.
    if (!_histEntry && _histView === 'list' && _hist.entries.length && _histWide()) _histOpen(_hist.entries[0].id, false);
    else _histDrawEntry();
  } catch (e) {
    const box = document.getElementById('histList');
    if (box) box.innerHTML = `<p>The history could not be loaded: ${escapeHtml(e.message)}</p>`;
  }
}
async function _histRefresh() {
  if (!document.hidden) _revLoad().catch(() => {});
  if (_histTab !== 'all' || document.hidden || !_hist || _hist.older) return;   // older pages are being read: leave the list alone
  const kind = _hist.kind;
  try {
    const answer = { ...await _histAsk(`?kind=${kind}`), kind };
    if (!_hist || _hist.kind !== kind || _hist.older || JSON.stringify(answer) === JSON.stringify(_hist)) return;
    const was = JSON.stringify(_hist.entries.find(e => e.id === _histEntry?.id)), now = JSON.stringify(answer.entries.find(e => e.id === _histEntry?.id));
    _hist = answer;
    _histDrawList();
    if (_histEntry && now && was !== now) _histOpen(_histEntry.id, false);
  } catch {
    // The next round tries again.
  }
}
async function _histOlder() {
  const kind = _hist.kind, answer = await _histAsk(`?kind=${kind}&before=${_hist.entries[_hist.entries.length - 1].at}`);
  if (_hist.kind !== kind) return;
  _hist = { ..._hist, entries: _hist.entries.concat(answer.entries), more: answer.more, older: true };
  _histDrawList();
}
// person: somebody tapped it, so a phone goes to it. known: what is known of one that is not in the list.
async function _histOpen(id, person = true, known = {}) {
  const other = id !== _histEntry?.id;
  if (person) { _histView = 'entry'; _histSaid = ''; }
  if (other) {
    _histAll = false;
    _histEntry = { id, kind: id.split('-')[0], sent: [], ...known, ..._hist?.entries.find(e => e.id === id), loading: true };
    if (person) document.getElementById('histEntry').scrollTop = 0;
    _histDrawList();
    _histDrawEntry();
  } else if (person) _histDrawEntry();
  try {
    const entry = await _histAsk(`/entry?id=${encodeURIComponent(id)}`);
    if (_histEntry?.id !== id) return;
    if (JSON.stringify(entry) !== JSON.stringify(_histEntry)) { _histEntry = entry; _histDrawEntry(); }
  } catch (e) {
    if (_histEntry?.id === id) { _histSaid = e.message; _histDrawEntry(); }
  }
}

/* ── Words ── */
const _histWide = () => window.innerWidth >= 900;
const _histAnd = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const _histTime = ms => new Date(ms).toLocaleTimeString([], { timeZone: _histZone, hour: 'numeric', minute: '2-digit' });
function _histDay(ms) {
  const date = (at, look) => new Date(at).toLocaleDateString([], { timeZone: _histZone, ...look }), same = at => date(at) === date(ms), now = Date.now();
  if (same(now)) return 'Today';
  if (same(now - 86400000)) return 'Yesterday';
  return date(ms, { weekday: 'long', day: 'numeric', month: 'long', ...(date(ms, { year: 'numeric' }) !== date(now, { year: 'numeric' }) && { year: 'numeric' }) });
}
function _histLasted(e) {
  const s = Math.max(1, Math.round((e.ended - e.at) / 1000)), min = Math.round(s / 60);
  return s < 60 ? `${s} s` : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}
const _histUnique = names => [...new Set(names)];
const _HIST_REASON = { ordinary: 'No email: nothing in it needs checking, and the alarm emails only what does', summary: 'No email: none is ticked in the alarm. It is in the Alarm Summary', off: 'No report: turned off for this alarm', nobody: 'No report: nobody is chosen to get it', old: 'Only its PDF is still there', short: 'Nothing was triggered, sent or run' };
// One line for the list: { text, tone }.
function _histSent(e) {
  const missed = _histUnique(e.sent.filter(s => ['failed', 'trying'].includes(s.state)).map(s => s.name));
  if (missed.length) return { text: `Not sent to ${_histAnd(missed)}`, tone: 'bad' };
  const names = channel => _histUnique(e.sent.filter(s => s.channel === channel && s.state === 'sent').map(s => s.name));
  const parts = [names('report').length && `emailed to ${_histAnd(names('report'))}`, names('alert').length && `alert to ${_histAnd(names('alert'))}`].filter(Boolean);
  if (parts.length) { const text = parts.join(', ') + (['summary', 'ordinary'].includes(e.reason) && !names('report').length ? `. ${_HIST_REASON[e.reason]}` : ''); return { text: text.charAt(0).toUpperCase() + text.slice(1), tone: 'good' }; }
  if (e.sent.some(s => s.state === 'waiting')) return { text: 'Being sent', tone: '' };
  return { text: _HIST_REASON[e.reason] || (e.ongoing ? 'Its report is sent when it is over' : 'Nothing was sent'), tone: '' };
}
function _histState(s) {
  if (s.state === 'sent') return { text: `Sent ${_histTime(s.at)}${_histDay(s.at) === 'Today' ? '' : `, ${_histDay(s.at)}`}`, tone: 'good' };
  if (s.state === 'waiting') return { text: 'Being sent', tone: '' };
  return { text: `Not sent: ${s.error || 'no reason given'}${s.state === 'failed' ? '. No longer tried' : s.next ? `. Next try at ${_histTime(s.next)}` : '. Still trying'}`, tone: 'bad' };
}

/* ── Drawing ── */
const _histIcon = kind => `<span class="hist-icon ${kind}"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${_HIST_ICON[kind] || ''}"/></svg></span>`;

function _histDrawList() {
  const box = document.getElementById('histList');
  if (!box || _histTab !== 'all') return;
  const chips = _HIST_KINDS.filter(([k]) => k !== 'missed' || _hist.missed || _hist.kind === 'missed').map(([k, label]) =>
    `<button class="hist-chip" data-hist="kind" data-kind="${k}" aria-pressed="${_hist.kind === k}">${label}${k === 'missed' ? ` (${_hist.missed})` : ''}</button>`).join('');
  let day = '';
  const rows = _hist.entries.map(e => {
    const sent = _histSent(e), name = _histDay(e.at), heading = name === day ? '' : `<h3>${escapeHtml(name)}</h3>`;
    day = name;
    const what = [e.what, !['daily', 'night', 'short'].includes(e.kind) && (e.ongoing ? 'still going on' : e.ended && _histLasted(e))].filter(Boolean).join(', ');
    return `${heading}<button class="hist-row" data-hist="open" data-id="${escapeHtml(e.id)}" aria-pressed="${e.id === _histEntry?.id}">${_histIcon(e.kind)}<span class="hist-words"><span class="hist-title"><b>${escapeHtml(e.title)}</b><span>${escapeHtml(_histTime(e.at))}</span></span><span>${escapeHtml(what)}</span><span class="hist-${sent.tone}">${escapeHtml(sent.text)}</span></span></button>`;
  }).join('');
  box.innerHTML = `<div class="hist-chips">${chips}</div>${rows || `<p>${_hist.kind ? 'Nothing here.' : 'Nothing yet. Alarms and reports are listed from now on.'}</p>`}
    ${_hist.more ? '<button class="inbox-btn" data-hist="older">Show older</button>' : ''}`;
}

function _histDrawEntry() {
  const page = document.getElementById('historyPage'), box = document.getElementById('histEntry');
  if (!box || _histTab !== 'all') return;
  page.dataset.view = _histView;
  if (_histView === 'keep') { box.innerHTML = _histKeepHtml(); return; }
  const e = _histEntry;
  if (!e) { box.innerHTML = '<p class="hist-empty">Choose an entry to see it here.</p>'; return; }
  const file = name => escapeHtml(apiPath(`ow/history/file?id=${encodeURIComponent(e.id)}&name=${encodeURIComponent(name)}`));
  const pictures = e.pictures || [], shown = _histAll ? pictures : pictures.slice(0, _HIST_FIRST), waiting = e.sent.some(s => s.channel === 'report' && s.state === 'waiting');
  const missed = _histUnique(e.sent.filter(s => s.channel === 'report' && !s.part && ['failed', 'trying'].includes(s.state)).map(s => s.name));
  const when = `${_histDay(e.at)}, ${_histTime(e.at)}${['daily', 'night', 'short'].includes(e.kind) ? '' : e.ongoing ? ', still going on' : e.ended ? `, for ${_histLasted(e)}` : ''}`;
  const why = e.gone ? `The pictures were deleted after ${e.keep_days} days, or to make room for newer ones.`
    : e.loading || pictures.length || ['daily', 'night', 'short'].includes(e.kind) ? ''
    : e.reason === 'old' ? 'This is from before the history was kept, so there is only the PDF.'
    : e.reason === 'off' ? 'No pictures, because reports are turned off for this alarm. You can turn them on in the Alarm Manager.'
    : e.ongoing ? 'No pictures yet.'
    : e.kind === 'seen' && !e.sent.some(s => s.channel === 'report') ? 'No pictures: they are only kept for reports by email.' : 'No pictures were received.';
  const said = _histSent(e);
  box.innerHTML = `<button class="hist-back" data-hist="back">&lsaquo; History</button>
    <div class="hist-top">${_histIcon(e.kind)}<div><h2>${escapeHtml(e.title)}</h2><p>${escapeHtml(when)}</p></div></div>
    ${e.summary ? `<p class="hist-summary">${escapeHtml(e.summary)}</p>` : ''}${e.open ? `<p class="hist-bad">${escapeHtml(e.open)}</p>` : ''}
    ${shown.length ? `<div class="hist-pictures">${shown.map(p => `<figure><button data-hist="large" aria-label="Larger or smaller: ${escapeHtml(p.caption)}"><img loading="lazy" src="${file(p.file)}" alt="${escapeHtml(p.caption)}"></button><figcaption>${escapeHtml(p.caption)}</figcaption></figure>`).join('')}</div>` : ''}
    ${pictures.length > shown.length ? `<button class="inbox-btn" data-hist="all">Show all ${pictures.length} pictures</button>` : ''}
    ${why ? `<p class="hist-note">${escapeHtml(why)}</p>` : ''}
    ${(e.facts || []).length ? `<dl class="hist-facts">${e.facts.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>` : ''}
    <h3>Sent</h3>${e.sent.length ? e.sent.map(s => { const state = _histState(s); return `<p class="hist-sent">${s.channel === 'report' ? 'Email to' : s.phone ? 'Phone alert to' : 'Alert to'} ${escapeHtml(s.name)}${s.part ? ', while it was going on' : ''}<span class="hist-${state.tone}">${escapeHtml(state.text)}</span></p>`; }).join('') : `<p>${escapeHtml(said.text)}</p>`}
    <div class="hist-buttons">${e.pdf ? `<a class="inbox-btn go" href="${file('pdf')}" target="_blank" rel="noopener">Open the PDF</a>` : ''}${e.can_send ? `<button class="inbox-btn" data-hist="send" ${waiting ? 'disabled' : ''}>${waiting ? 'Being sent' : `Send again${missed.length ? ` to ${escapeHtml(_histAnd(missed))}` : ''}`}</button>` : ''}</div>
    <p class="hist-said" role="status">${escapeHtml(_histSaid)}</p>
    ${(e.rows || []).length ? `<h3>What happened</h3><div class="hist-lines">${e.rows.map(r => `<div><time>${escapeHtml(r.time || _histTime(r.at))}</time><span>${escapeHtml(r.text)}${r.devices ? `<small>${escapeHtml(r.devices)}</small>` : ''}</span></div>`).join('')}</div>` : ''}
    ${e.text ? `<div class="hist-text">${escapeHtml(e.text)}</div>` : ''}${e.loading && !_histSaid ? '<p>Loading.</p>' : ''}`;
}

function _histKeepHtml() {
  const select = (id, label, value, options) => `<label>${label}<select id="${id}">${(options.some(o => o[0] === value) ? options : [...options, [value, `${value} ${id === 'histDays' ? 'days' : 'months'}`]].sort((a, b) => a[0] - b[0]))
    .map(([v, text]) => `<option value="${v}" ${v === value ? 'selected' : ''}>${text}</option>`).join('')}</select></label>`;
  return `<button class="hist-back" data-hist="back">&lsaquo; History</button><h2>What is kept</h2>
    ${select('histMonths', 'Keep the list for', _hist?.history_months || 12, [[3, '3 months'], [12, '12 months'], [24, '2 years']])}
    ${select('histDays', 'Keep pictures and PDFs for', _hist?.keep_days || 30, [[14, '14 days'], [30, '30 days'], [90, '90 days']])}
    <p>The list is only words, so it takes little space. Pictures and PDFs are in Home Assistant's media folder, at most 2 GB for alarms and, depending on the free space, 1 to 5 GB for detections. When that is full, the oldest PDFs go first, then old pictures are made smaller, and only then are they deleted.</p>
    <p>A shorter time deletes what is older.</p>
    <p>Only administrators can open History. Paired tablets cannot.</p>
    <div class="hist-buttons"><button class="inbox-btn go" data-hist="save">Save</button><button class="inbox-btn" data-hist="back">Cancel</button></div><p class="hist-said" role="status">${escapeHtml(_histSaid)}</p>`;
}

async function _histShowKeep() {
  if (_histTab !== 'all') _histShow('all');
  if (!_hist) await _histLoad('');
  if (_hist && document.getElementById('historyPage')) { _histView = 'keep'; _histSaid = ''; _histDrawEntry(); }
}

/* ── Buttons ── */
async function _histClick(event) {
  const button = event.target.closest('[data-hist]');
  if (!button || button.disabled) return;
  const does = button.dataset.hist;
  try {
    if (does === 'close') closeHistory();
    else if (does === 'tab') { if (button.dataset.tab !== _histTab) _histShow(button.dataset.tab); }
    else if (does === 'open') await _histOpen(button.dataset.id);
    else if (does === 'kind') { _histView = 'list'; if (_hist) await _histLoad(button.dataset.kind); }
    else if (does === 'older') { button.disabled = true; await _histOlder(); }
    else if (does === 'all') { _histAll = true; _histDrawEntry(); }
    else if (does === 'large') button.closest('figure').classList.toggle('large');
    else if (does === 'back') { _histView = 'list'; _histSaid = ''; _histDrawEntry(); }
    else if (does === 'keep') await _histShowKeep();
    else if (does === 'save') {
      button.disabled = true;
      await _histAsk('/settings', { history_months: Number(document.getElementById('histMonths').value), keep_days: Number(document.getElementById('histDays').value) });
      _histView = 'list';
      _histSaid = '';
      await _histLoad(_hist.kind);
    } else if (does === 'send') {
      button.disabled = true;
      const id = _histEntry.id, { targets } = await _histAsk('/send', { id });
      _histSaid = `Sending to ${_histAnd(targets)}.`;
      if (_histEntry?.id === id) await _histOpen(id, false);
      setTimeout(() => { if (_histEntry?.id === id && document.getElementById('historyPage')) { _histSaid = ''; _histOpen(id, false); _histRefresh(); } }, 6000);
    }
  } catch (e) { _histSaid = e.message; _histDrawEntry(); }
}
