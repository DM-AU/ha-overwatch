/* HA Overwatch: the door and lock log, dashboard side (issue #33, D-074).
 * The server keeps the log (server-modules/core/door-log.js) for 30 days. This file shows it under the
 * "Doors" tab of the Log panel (modules/ow-log.js calls doorLogBodyHtml and doorLogShown), with date,
 * door, what happened and who did it. While that tab is open it asks the server for new entries every
 * 10 s; nothing runs while the tab is closed. Names come from Home Assistant, so they are escaped. */

let _doorLog = [];          // newest first
let _doorLogSeq = 0;
let _doorLogTimer = null;
let _doorLogLoaded = false;

async function _doorLogFetch() {
  if (document.hidden) return;
  try {
    const r = await fetch(apiPath('ow/door-log') + '?since=' + _doorLogSeq, { cache: 'no-store' });
    if (!r.ok) return;
    const data = await r.json();
    if (data.seq < _doorLogSeq) { _doorLog = []; _doorLogSeq = 0; return _doorLogFetch(); }   // the server's log was reset
    const fresh = data.entries || [];
    _doorLogSeq = data.seq || _doorLogSeq;
    if (fresh.length || !_doorLogLoaded) {
      _doorLog = fresh.concat(_doorLog).slice(0, 500);
      _doorLogLoaded = true;
      renderLogPanel(false);
    }
  } catch {
    // The next tick tries again.
  }
}

// Called by the Log panel when the Doors tab is shown or left, and when the panel closes.
function doorLogShown(shown) {
  if (shown && !_doorLogTimer) { _doorLogFetch(); _doorLogTimer = setInterval(_doorLogFetch, 10000); }
  if (!shown && _doorLogTimer) { clearInterval(_doorLogTimer); _doorLogTimer = null; }
}

const _DOOR_LOG_COLOUR = { opened: '#ff9f0a', unlocked: '#ff9f0a', open: '#ff9f0a', closed: '#32d74b', locked: '#32d74b', jammed: '#ff3b30', offline: '#ff3b30' };

function _doorLogWhen(iso) {
  const d = new Date(iso), today = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  if (d.toDateString() === today.toDateString()) return time;
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + time;
}

function doorLogBodyHtml(query) {
  if (!_doorLogLoaded) return '<div class="log-empty">Loading the door log\u2026</div>';
  const q = (query || '').trim().toLowerCase();
  const rows = _doorLog.filter(e => !q || [e.name, e.text, e.by, e.entity_id, ...(e.zones || [])].some(s => String(s || '').toLowerCase().includes(q)));
  if (!rows.length) return `<div class="log-empty">${_doorLog.length ? 'No matching entries.' : 'No door or lock has changed in the last 30 days.'}</div>`;
  return rows.map(e => `
      <div class="log-entry log-cat-doors">
        <span class="log-ts">${escapeHtml(_doorLogWhen(e.at))}</span>
        <span class="log-icon" style="color:${_DOOR_LOG_COLOUR[e.action] || '#888'}">\u25cf</span>
        <span class="log-msg">${(e.zones || []).length ? `<span class="log-zone-name" style="color:#ffcc00">${escapeHtml(e.zones.join(', '))}</span> ` : ''}${escapeHtml(e.name)} ${escapeHtml(e.text)}${e.by ? ` <span class="log-door-by">${escapeHtml(e.by)}</span>` : ''}</span>
      </div>`).join('');
}
