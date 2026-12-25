/* HA Overwatch: device changes report, dashboard side (issue #39, D-035).
 * The server records devices that join or leave zones (server-modules/core/device-changes.js).
 * This file:
 *   - adds each new change to this dashboard's event log, under the Devices category, when the
 *     health check reports a new sequence number (deviceChangesOnHealth, called from ow-log.js);
 *   - draws the admin-only "Device changes" section in Settings' Zones tab and wires it up.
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
          <div class="settings-section-title">Daily Report and Device Changes <span class="settings-admin-badge">ADMIN ONLY</span></div>
          <div style="font-size:var(--text-note);color:#a9adb2;margin-bottom:6px;">When devices join or leave a zone's HA area, Overwatch logs it here and in the event log (Devices). No device is added to a zone by itself: new ones wait until you add or ignore them, and the daily report lists them.</div>
          ${typeof openDeviceInbox === 'function' ? '<div class="settings-field"><button class="settings-btn" id="devChgInbox">Devices to sort out</button></div>' : ''}
          <div class="settings-field">
            <label><input type="checkbox" id="devChgHaNotify"> Also show a Home Assistant notification</label>
          </div>
          <div class="settings-field">
            <label>Daily report by email to</label>
            <select id="devChgService"><option value="">Off (no email)</option></select>
            <div style="font-size:var(--text-note);color:#a9adb2;margin-top:2px;">Email addresses come from Home Assistant's SMTP integration; other notify entities and actions are listed after them. It lists problems with alarms, automations and Overwatch itself from the last day, devices in fault, and what changed. Sent only when there is something to tell.</div>
          </div>
          <div class="settings-field">
            <label>Send at</label>
            <input type="time" id="devChgTime" value="08:00">
          </div>
          <div class="settings-field">
            <label>Subject</label>
            <input type="text" id="devChgSubject">
          </div>
          <div class="settings-field">
            <label>Text, for phones and other targets without an email layout</label>
            <textarea id="devChgBody" rows="7" style="width:100%;box-sizing:border-box;font-family:inherit;font-size:var(--text-note);"></textarea>
            <div style="font-size:var(--text-note);color:#a9adb2;margin-top:2px;">Placeholders: {date} {count} {joined} {new_zones} {left} {needs_decision} {all} {unavailable} {unavailable_count} {needs_action} {action_count} {problems} {problem_count} {unlinked_zones} {unlinked_count}</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="settings-btn" id="devChgSave">Save</button>
            <button class="settings-btn" id="devChgTest" style="opacity:0.8;">Send test email</button>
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

  const [settings, reports, list] = await Promise.all([
    fetch(apiPath('ow/device-changes/settings'), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null),
    fetch(apiPath('ow/alarm-reports'), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null),
    fetch(apiPath('ow/device-changes'), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null),
  ]);
  if (!document.body.contains(section)) return; // Settings closed meanwhile

  const select = $('devChgService');
  const targets = reports?.targets || [];
  const chosen = settings?.email_service;
  if (chosen && !targets.some(t => t.id === chosen)) targets.push({ id: chosen, name: chosen });
  targets.forEach(t => { const o = document.createElement('option'); o.value = t.id; o.textContent = t.email ? `Email: ${t.name}` : t.name; select.appendChild(o); });

  if (settings) {
    $('devChgHaNotify').checked = settings.ha_notification === true;
    select.value = settings.email_service || '';
    $('devChgTime').value = settings.email_time || '08:00';
    $('devChgSubject').value = settings.email_subject || '';
    $('devChgBody').value = settings.email_body || '';
  } else {
    status('Could not load device change settings.', '#ff9500');
  }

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

  const values = () => ({
    ha_notification: $('devChgHaNotify').checked,
    email_service: select.value,
    email_time: $('devChgTime').value || '08:00',
    email_subject: $('devChgSubject').value,
    email_body: $('devChgBody').value,
  });
  const save = async () => {
    const r = await fetch(apiPath('ow/device-changes/settings'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values()) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  };
  $('devChgSave').addEventListener('click', async () => {
    try { await save(); status('Saved.', '#32d74b'); }
    catch (e) { status('Not saved: ' + e.message, '#ff3b30'); }
  });
  $('devChgTest').addEventListener('click', async () => {
    if (!select.value) { status('Choose who gets it first.', '#ff9500'); return; }
    status('Sending…');
    try {
      await save();
      const r = await fetch(apiPath('ow/device-changes/test-email'), { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      status(`Test sent through ${select.value}.`, '#32d74b');
    } catch (e) { status('Test failed: ' + e.message, '#ff3b30'); }
  });
}
