/* HA Overwatch: the Reports page (D-105), administrators only: everything about reports that is set once for the whole home. The
 * Alarm Summary, which alarms email at once, the Daily Report (its fields are in features/device-changes/) and the way to
 * "Joining detections" (features/zone-links/). Every choice is saved as it is made, except in the Daily Report, which has a button.
 * Classic script: functions are global. Names come from people, so everything goes through escapeHtml. */

let _reports = null;       // what the server answered: the settings of the Alarm Summary, see core/alarm-summary.js
let _reportsSaid = '';
const _REPORT_MODES = [['now', 'Email at once'], ['sum', 'Summary only'], ['both', 'Both']];

// The way in: the first thing on the Alarm tab in Settings, for administrators.
const settingsReportsHtml = ({ isAdmin }) => (!isAdmin ? '' : `<div class="settings-section">
          <div class="settings-section-title">Reports <span class="settings-admin-badge">ADMIN ONLY</span></div>
          <div style="font-size:var(--text-note);color:#a9adb2;margin-bottom:6px;">The daily Alarm Summary, which alarms email at once, the Daily Report on devices and problems, and joining detections.</div>
          <div class="settings-field"><button class="settings-btn" id="openReportsBtn">Open Reports</button></div>
        </div>`);

async function openReports() {
  if (document.getElementById('reportsPage')) return;
  const page = document.createElement('div');
  page.id = 'reportsPage';
  page.className = 'links-page';
  page.setAttribute('role', 'dialog');
  page.setAttribute('aria-label', 'Reports');
  page.innerHTML = `<div class="links-head"><div><h2 tabindex="-1">Reports</h2><p>These settings are for the whole home. What each alarm reports, and to whom, is in the alarm itself.</p></div><button class="inbox-btn" data-reports="close">Close</button></div>
    <div class="reports-panes"><div id="reportsSummary"><section><p>Loading.</p></section></div><div><div id="reportsAlarms"></div><div id="reportsAuto"></div><div id="reportsLinks"></div>
      <section>${dailyReportHtml()}</section>
      <section><h3>Joining detections</h3><p>Someone who walks from zone to zone gives one report instead of several. Overwatch reads from the floor plan which zones are next to each other.</p><button class="inbox-btn" data-reports="zones">Check the zones</button></section></div></div>
    <p role="status" class="links-said" id="reportsSaid"></p>`;
  document.body.appendChild(page);
  page._from = document.activeElement;
  page.addEventListener('click', _reportsClick);
  page.addEventListener('change', _reportsChange);
  page.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') _reportsClose(); });
  page.querySelector('h2').focus();
  _reports = null;
  _reportsSaid = '';
  bindDailyReport(page);
  _reportsAuto();
  try { _reports = await _reportsAsk(); _reportsDraw(); }
  catch (e) { const box = document.getElementById('reportsSummary'); if (box) box.innerHTML = `<section><p>The Alarm Summary could not be loaded: ${escapeHtml(e.message)}</p></section>`; }
}
function _reportsClose() {
  const page = document.getElementById('reportsPage');
  page?.remove();
  if (page?._from?.isConnected) page._from.focus();
}

async function _reportsAsk(body, path = '') {
  const r = await fetch(apiPath(`ow/alarm-summary${path}`), body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  const answer = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(answer.error || `The server answered ${r.status}`);
  return answer;
}
async function _reportsSave(body) {
  try { _reports = await _reportsAsk(body); _reportsSaid = 'Saved.'; }
  catch (e) { _reportsSaid = `Not saved: ${e.message}`; }
  _reportsDraw();
}
async function _reportsTest() {
  _reportsSaid = 'Sending one about the time until now.';
  _reportsDraw();
  try { await _reportsAsk({}, '/test'); _reportsSaid = 'Sent.'; }
  catch (e) { _reportsSaid = `Not sent: ${e.message}`; }
  _reportsDraw();
}

/* ── Drawing ── */
const _reportsList = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const _reportsTick = (attrs, on, text) => `<label class="links-tick"><input type="checkbox" ${attrs} ${on ? 'checked' : ''}><span>${escapeHtml(text)}</span></label>`;

function _reportsSummaryHtml() {
  const s = _reports, known = s.targets_known, gone = s.targets.filter(t => !known.some(k => k.id === t)).map(id => ({ id, name: `${id} (not found)` })), option = (v, on, text) => `<option value="${v}" ${v === on ? 'selected' : ''}>${text}</option>`;
  const zoneTicks = zones.filter(z => !z.hidden).sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id)).map(z => _reportsTick(`data-reports-zone="${escapeHtml(z.id)}"`, s.zones.includes(z.id), z.name || z.id)).join('');
  return `<section><h3>Alarm Summary</h3>
    <p>One email a day about your alarms: what was triggered, what was detected, and when they were armed and disarmed. With pictures and a PDF.</p>
    ${_reportsTick('data-reports-set="enabled"', s.enabled, 'Send an Alarm Summary')}
    ${!s.enabled ? '' : `${s.targets.length ? '' : '<p class="links-warn">Choose who gets it.</p>'}
      <div class="links-times"><label class="links-field">Send it at<input type="time" data-reports-set="at" value="${s.at}"></label>
        <label class="links-field">It covers<select data-reports-set="span">${option('day', s.span, 'The last 24 hours')}${option('night', s.span, 'Only the night')}</select></label></div>
      ${s.span === 'night' ? `<label class="links-field">The night starts at<input type="time" data-reports-set="night_from" value="${s.night_from}"></label>` : ''}
      <h4>Alarms</h4>${_reportsTick('data-reports-all', !s.alarms, 'All alarms, also ones added later')}
      ${s.alarms ? `<div class="links-zones">${s.alarms_known.map(a => _reportsTick(`data-reports-alarm="${escapeHtml(a.id)}"`, s.alarms.includes(a.id), a.name)).join('')}</div>` : ''}
      <h4>Send it to</h4>${[...gone, ...known].map(t => _reportsTick(`data-reports-to="${escapeHtml(t.id)}"`, s.targets.includes(t.id), t.name)).join('') || '<p>No email addresses found. Add the SMTP integration in Home Assistant.</p>'}
      <h4>Zones that no alarm reports</h4><details ${s.zones.length || document.querySelector('#reportsSummary details')?.open ? 'open' : ''}><summary>${s.zones.length ? `${s.zones.length} added` : 'None added'}</summary>
        <p>People, animals, vehicles and doors in these zones are in the summary as well. Tick an indoor zone only if you want people at home in it.</p><div class="links-zones">${zoneTicks}</div></details>
      ${_reportsTick('data-reports-set="empty"', s.empty, 'Send it also when nothing happened')}
      <button class="inbox-btn" data-reports="test" ${s.targets.length ? '' : 'disabled'}>Send one now</button>`}</section>`;
}

function _reportsAlarmsHtml() {
  const s = _reports, works = s.enabled && s.targets.length > 0, inIt = a => !s.alarms || s.alarms.includes(a.id);
  const choice = (a, kind, label) => {
    const c = a[kind];
    if (!c.any) return '<span class="reports-none">Nothing is set to Report</span>';
    if (!c.can) return `<span class="reports-none">${works && inIt(a) ? `Summary only${kind === 'triggered' ? ', without pictures' : ''}. ` : ''}No email is set up in this alarm</span>`;
    if (!works || !inIt(a)) return '<span class="reports-none">Email at once</span>';
    return `<select aria-label="${escapeHtml(a.name)}, ${label.toLowerCase()}" data-reports-mode="${kind}" data-reports-of="${escapeHtml(a.id)}">${_REPORT_MODES.map(([v, text]) => `<option value="${v}" ${v === c.mode ? 'selected' : ''}>${text}</option>`).join('')}</select>`;
  };
  const some = works && s.alarms_known.some(a => inIt(a) && a.seen.can && a.seen.mode !== 'sum');
  return `<section><h3>Emails from each alarm</h3><p>Which alarms email about each event, and which are only in the summary. Phone alerts stay as they are.${works ? '' : ' You can choose this when the Alarm Summary is on and someone gets it.'}</p>
    ${s.missing.map(m => `<p class="links-warn">${escapeHtml(m.name)} gets no emails about ${escapeHtml(_reportsList(m.alarms))} any more. Add them to the Alarm Summary, or let the alarm email at once.</p>`).join('')}
    ${some ? '<button class="inbox-btn" data-reports="quiet">Other detections: summary only, for all alarms</button>' : ''}
    <div class="reports-row reports-top"><span>Alarm</span><span>When triggered</span><span>Other detections</span></div>
    ${s.alarms_known.map(a => `<div class="reports-row"><b>${escapeHtml(a.name)}</b><div><small>When triggered</small>${choice(a, 'triggered', 'When triggered')}</div><div><small>Other detections</small>${choice(a, 'seen', 'Other detections')}</div></div>`).join('') || '<p>There are no alarms yet.</p>'}</section>`;
}

// What the automatic rules of the alarms did, or would have done (D-111).
const _AUTO_LEVELS = { armed: ['Armed', 'red'], partial: ['Partial', 'orange'], zones_on: ['Disarmed, zones on', 'green'], zones_off: ['Disarmed, zones off', 'green'], mixed: ['Disarmed, some zones on', 'green'] };
async function _reportsAuto(all = false) {
  let data;
  try { const r = await fetch(apiPath('ow/alarm-auto'), { cache: 'no-store' }); if (!r.ok) return; data = await r.json(); } catch { return; }
  const host = document.getElementById('reportsAuto');
  if (!host || !(data.alarms.length || data.log.length)) return;
  const shown = all ? data.log : data.log.slice(0, 20), pill = level => `<b class="auto-${_AUTO_LEVELS[level][1]}">${_AUTO_LEVELS[level][0]}</b>`;
  host.innerHTML = `<section><h3>Automatic levels</h3><p>What the rules of each alarm did, or would have done where they are set to Only report. You set them in the alarm itself.</p>
    ${shown.map(e => `<div class="reports-auto"><time>${escapeHtml(new Date(e.at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}</time>
      <div><span><b>${escapeHtml(e.name)}</b> ${e.did ? 'changed to' : 'would be'}</span> ${pill(e.level)}<small>Because ${escapeHtml(e.why)}. ${e.was === e.level ? 'It was that already' : `It was ${_AUTO_LEVELS[e.was][0]}`}.</small></div></div>`).join('') || '<p>Nothing yet.</p>'}
    ${shown.length < data.log.length ? `<button class="inbox-btn" data-reports="auto">Show all ${data.log.length}</button>` : ''}</section>`;
}

function _reportsLinksHtml() {
  const { on, problem, keep_days: days } = _reports.links;
  return `<section><h3>Reports that are too big to email</h3>
    ${_reportsTick('data-reports-set="public_links"', on, 'Send a link that opens without signing in')}
    <p>The email then has some of the pictures and a link to the full report. Only for a report that is too big, and the link opens only that report, at the address of Home Assistant.</p>
    <p>Anyone who has the link can see its pictures, also when the email is forwarded. It is deleted with the report, after ${days === 1 ? '1 day' : `${Number(days)} days`}. When you untick this, all links stop working at once.</p>
    ${problem ? `<p class="links-warn">${escapeHtml(problem)}</p>` : ''}</section>`;
}

function _reportsDraw() {
  const page = document.getElementById('reportsPage');
  if (!page || !_reports) return;
  const top = page.scrollTop, active = document.activeElement, attrs = active && page.contains(active) ? [...active.attributes].filter(a => a.name.startsWith('data-reports')) : [];
  document.getElementById('reportsSummary').innerHTML = _reportsSummaryHtml();
  document.getElementById('reportsAlarms').innerHTML = _reportsAlarmsHtml();
  document.getElementById('reportsLinks').innerHTML = _reportsLinksHtml();
  document.getElementById('reportsSaid').textContent = _reportsSaid;
  page.scrollTop = top;
  // The same control again after a redraw, for a keyboard.
  if (attrs.length && !active.isConnected) [...page.querySelectorAll('input, select, button')].find(x => attrs.every(a => x.getAttribute(a.name) === a.value))?.focus();
}

/* ── What a person does ── */
function _reportsClick(e) {
  const action = e.target.closest('[data-reports]')?.dataset.reports;
  if (action === 'close') _reportsClose();
  else if (action === 'zones') openZoneLinks();
  else if (action === 'auto') _reportsAuto(true);
  else if (action === 'test') _reportsTest();
  else if (action === 'quiet') _reportsSave({ mode: { kind: 'seen', value: 'sum' } });
}
function _reportsChange({ target: t }) {
  const d = t.dataset, chosen = (list, id) => (t.checked ? [...list, id] : list.filter(x => x !== id));
  if ('reportsSet' in d) _reportsSave({ [d.reportsSet]: t.type === 'checkbox' ? t.checked : t.value });
  else if ('reportsAll' in d) _reportsSave({ alarms: t.checked ? null : _reports.alarms_known.map(a => a.id) });
  else if ('reportsAlarm' in d) _reportsSave({ alarms: chosen(_reports.alarms, d.reportsAlarm) });
  else if ('reportsTo' in d) _reportsSave({ targets: chosen(_reports.targets, d.reportsTo) });
  else if ('reportsZone' in d) _reportsSave({ zones: chosen(_reports.zones, d.reportsZone) });
  else if ('reportsMode' in d) _reportsSave({ mode: { alarm: d.reportsOf, kind: d.reportsMode, value: t.value } });
}
