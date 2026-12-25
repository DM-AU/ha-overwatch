/* HA Overwatch: device changes report, dashboard side (issue #39, D-035).
 * The server records devices that join or leave zones (server-modules/core/device-changes.js).
 * This file:
 *   - adds each new change to this dashboard's event log, under the Devices category, when the
 *     health check reports a new sequence number (deviceChangesOnHealth, called from ow-log.js);
 *   - draws the admin-only "Device changes" section in Settings' Zones tab and wires it up;
 *   - draws and wires up the Daily Report on the Reports page (features/reports/).
 * Classic script: its functions are global, like the rest of the dashboard. Names and entity ids
 * come from Home Assistant, so they are always set with textContent or escapeHtml. */

let _deviceChangesSeq = null;      // last sequence number this dashboard has logged
let _deviceChangesFetching = false;

function _deviceChangeLevel(c) { return c.kind === 'needs_decision' ? 'warn' : 'info'; }

// Called from checkServerHealth() with data.deviceChangesSeq. The first call only records where
// the server is, so a page load does not replay old changes (they are listed in Settings).
async function deviceChangesOnHealth(seq) {
  if (typeof seq !== 'number') return;
  if (_deviceChangesSeq === null || seq < _deviceChangesSeq) { _deviceChangesSeq = seq; return; }
  if (seq === _deviceChangesSeq || _deviceChangesFetching) return;
  _deviceChangesFetching = true;
  try {
    const r = await fetch(apiPath('ow/device-changes') + '?since=' + _deviceChangesSeq, { cache: 'no-store' });
    if (!r.ok) return;
    const data = await r.json();
    for (const c of data.changes || []) {
      logEvent(_deviceChangeLevel(c), c.text || `${c.kind}: ${c.name || c.entity_id || ''}`, 'devices', { zoneName: c.zone || '' });
    }
    _deviceChangesSeq = typeof data.seq === 'number' ? data.seq : seq;
  } catch {
    // Next health check tries again.
  } finally {
    _deviceChangesFetching = false;
  }
}

/* ── Settings section (Zones tab, admin only) ─────────────── */
function settingsDeviceChangesHtml(c) {
  if (!c.isAdmin) return '';
  return `
        <div class="settings-section" id="devChgSection">
          <div class="settings-section-title">Device Changes <span class="settings-admin-badge">ADMIN ONLY</span></div>
          <div style="font-size:var(--text-note);color:#a9adb2;margin-bottom:6px;">When devices join or leave a zone's HA area, Overwatch logs it here and in the event log (Devices). No device is added to a zone by itself: new ones wait until you add or ignore them, and the Daily Report lists them.</div>
          ${typeof openDeviceInbox === 'function' ? '<div class="settings-field"><button class="settings-btn" id="devChgInbox">Devices to sort out</button></div>' : ''}
          <div class="settings-field">
            <label><input type="checkbox" id="devChgHaNotify"> Also show a Home Assistant notification</label>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="settings-btn" id="devChgSave">Save</button>
          </div>
          <div id="devChgStatus" style="font-size:var(--text-note);color:#888;margin-top:5px;min-height:14px;"></div>
          <div class="settings-section-title" style="margin-top:10px;">Recent changes (30 days)</div>
          <div id="devChgList" style="max-height:180px;overflow:auto;font-size:var(--text-note);color:#bbb;"></div>
        </div>`;
}

async function settingsBindDeviceChanges() {
  const section = document.getElementById('devChgSection');
  if (!section) return;
  const $ = id => document.getElementById(id);
  $('devChgInbox')?.addEventListener('click', openDeviceInbox);
  const status = (msg, colour = '#888') => { const s = $('devChgStatus'); if (s) { s.textContent = msg; s.style.color = colour; } };

  const [settings, list] = await Promise.all([_deviceSettings(), fetch(apiPath('ow/device-changes'), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null)]);
  if (!document.body.contains(section)) return; // Settings closed meanwhile

  if (settings) $('devChgHaNotify').checked = settings.ha_notification === true;
  else status('Could not load device change settings.', '#ff9500');

  const listEl = $('devChgList');
  const changes = (list?.changes || []).slice().reverse();
  if (!changes.length) listEl.textContent = 'No changes recorded yet.';
  changes.forEach(c => {
    const row = document.createElement('div');
    row.style.cssText = 'padding:3px 0;border-bottom:1px solid rgba(255,255,255,0.05);';
    if (c.kind === 'needs_decision') row.style.color = '#ff9500';
    const when = new Date(c.ts);
    row.textContent = `${isNaN(when) ? '' : when.toLocaleString()}  ${c.text || ''}`;
    listEl.appendChild(row);
  });

  $('devChgSave').addEventListener('click', async () => {
    try { await _deviceSettings({ ha_notification: $('devChgHaNotify').checked }); status('Saved.', '#32d74b'); }
    catch (e) { status('Not saved: ' + e.message, '#ff3b30'); }
  });
}

// Reads the settings, null when that fails, or saves those that are given.
async function _deviceSettings(body) {
  if (!body) return fetch(apiPath('ow/device-changes/settings'), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
  const r = await fetch(apiPath('ow/device-changes/settings'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

/* ── The Daily Report, on the Reports page (features/reports/) ── */
function dailyReportHtml() {
  return `<h3>Daily Report</h3>
    <p>Devices and problems: what went wrong with alarms, automations and Overwatch itself in the last day, devices in fault, and what changed. Sent only when there is something to tell.</p>
    <label class="links-field">Send it to<select id="dailyService"><option value="">Nobody</option></select></label>
    <label class="links-field">Send it at<input type="time" id="dailyTime" value="08:00"></label>
    <details><summary>Subject and text</summary>
      <label class="links-field">Subject<input type="text" id="dailySubject"></label>
      <label class="links-field">Text, for phones and other targets without an email layout<textarea id="dailyBody" rows="7"></textarea></label>
      <p>Placeholders: {date} {count} {joined} {new_zones} {left} {needs_decision} {all} {unavailable} {unavailable_count} {needs_action} {action_count} {problems} {problem_count} {unlinked_zones} {unlinked_count}</p></details>
    <div class="reports-buttons"><button class="inbox-btn go" id="dailySave" disabled>Save</button><button class="inbox-btn" id="dailyTest" disabled>Send a test</button></div>
    <p role="status" id="dailySaid"></p>`;
}
async function bindDailyReport(page) {
  const $ = id => page.querySelector(`#${id}`), select = $('dailyService'), say = text => { $('dailySaid').textContent = text; };
  const [settings, reports] = await Promise.all([_deviceSettings(), fetch(apiPath('ow/alarm-reports'), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null)]);
  if (!settings) { say('The Daily Report could not be loaded.'); return; }   // saving now would overwrite it
  const targets = [...(reports?.targets || [])], chosen = settings.email_service;
  if (chosen && !targets.some(t => t.id === chosen)) targets.push({ id: chosen, name: chosen });
  targets.forEach(t => { const o = document.createElement('option'); o.value = t.id; o.textContent = t.email ? `Email: ${t.name}` : t.name; select.appendChild(o); });
  select.value = chosen || '';
  $('dailyTime').value = settings.email_time || '08:00';
  $('dailySubject').value = settings.email_subject || '';
  $('dailyBody').value = settings.email_body || '';
  $('dailySave').disabled = $('dailyTest').disabled = false;
  const save = () => _deviceSettings({ email_service: select.value, email_time: $('dailyTime').value || '08:00', email_subject: $('dailySubject').value, email_body: $('dailyBody').value });
  $('dailySave').addEventListener('click', async () => {
    try { await save(); say('Saved.'); } catch (e) { say(`Not saved: ${e.message}`); }
  });
  $('dailyTest').addEventListener('click', async () => {
    if (!select.value) { say('Choose who gets it first.'); return; }
    say('Sending.');
    try {
      await save();
      const r = await fetch(apiPath('ow/device-changes/test-email'), { method: 'POST' }), d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      say('Test sent.');
    } catch (e) { say(`Not sent: ${e.message}`); }
  });
}
