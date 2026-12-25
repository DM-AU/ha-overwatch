/* HA Overwatch: camera wall, part 3 of 4. Cameras in the status bar and its overlay, and the Retry button.
 * features/status-bar/ow-status-dropdown.js draws the overlay and leaves empty places for the camera parts:
 * [data-cam-zone] (a zone's cameras) and [data-cam-scope] (a button for all, a group's or a zone's cameras). */
(function () {
'use strict';
const CW = window.OW_CamInternal || (window.OW_CamInternal = {});

CW.renderCameraStatusBar = renderCameraStatusBar;

const CAM_ICON = `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><rect x="2" y="6" width="13" height="12" rx="2"/><path d="M15 11l7-4v10l-7-4z"/></svg>`;
const CAM_ICON_OFF = CAM_ICON.replace('</svg>', '<path d="M3 3l18 18"/></svg>');

// Toggles are locked on a directly opened dashboard that follows the camera switches in HA.
function camTogglesLocked() {
  return CW.camUseServerState() && !!document.querySelector('meta[name="ow-direct"]');
}

// The cameras a button covers. scope: "all", "group:<id>", "zone:<id>" or "none" (not in any group).
function scopeZones(scope) {
  const { zones, groups } = window.OW;
  const id = scope.slice(scope.indexOf(':') + 1);
  if (scope === 'all') return zones;
  if (scope === 'none') {
    const grouped = new Set((groups || []).flatMap(g => g.zone_ids || []));
    return zones.filter(z => !grouped.has(z.id));
  }
  if (scope.startsWith('zone:')) return zones.filter(z => z.id === id);
  const members = (groups || []).find(g => g.id === id)?.zone_ids || [];
  return zones.filter(z => members.includes(z.id));
}
// A camera here is a list of its channels in Home Assistant (CW.channelsByCamera), shown and switched as one.
// It is on while any of them is.
const zoneCameras = zones => CW.channelsByCamera(zones.flatMap(CW.visibleZoneCameras));
const camerasOn = cameras => cameras.filter(channels => channels.some(CW.camSwitchedOn)).length;

// Write only what changed: this runs on every camera update.
function setHtml(el, html) {
  if (el._owKey === html) return;
  el._owKey = html;
  el.innerHTML = html;
}

function scopeButtonHtml(scope) {
  const cameras = zoneCameras(scopeZones(scope)), total = cameras.length;
  if (!total || (scope.startsWith('zone:') && total < 2)) return '';
  const on = camerasOn(cameras);
  const state = on === 0 ? 'off' : on === total ? 'on' : 'some';
  const label = `${on} of ${total} cameras on. Turn ${on === total ? 'off' : 'on'} all.`;
  return `<button type="button" class="ow-cam-all ${state}" data-cam-set="${escapeHtml(scope)}" data-on="${on === total ? '' : '1'}"
    aria-label="${label}" title="${label}" ${camTogglesLocked() ? 'disabled' : ''}>${on ? CAM_ICON : CAM_ICON_OFF}<span>${on}/${total}</span></button>`;
}

// zone: the zone the row is listed under, whose toggle covers only that zone (#20); none for a
// pinned camera in no zone, whose toggle is the camera's own switch.
function cameraRowHtml(channels, activeIds, zone = null) {
  const switchedOn = channels.filter(CW.camSwitchedOn), switchOn = switchedOn.length > 0;
  const offHere = switchOn && switchedOn.every(id => CW.camZoneOff(zone, id));
  const on   = switchOn && !offHere;
  const live = on && channels.some(id => activeIds.has(id));
  const name = escapeHtml(CW.friendlyName(channels[0]));
  const lock = camTogglesLocked() ? 'disabled' : '';
  return `
    <div class="ow-cam-row${on ? '' : ' off'}">
      ${on ? CAM_ICON : CAM_ICON_OFF}
      <span class="ow-cam-name">${name}${channels.some(id => CW.camPinned.has(id)) ? ' 📌' : ''}</span>
      <span class="ow-cam-state${live ? ' live' : ''}" ${offHere ? 'title="Off in this zone only; its other zones still show it"' : ''}>${live ? 'Showing' : on ? 'On' : offHere ? 'Off here' : 'Off'}</span>
      <label class="zone-toggle-switch" style="flex-shrink:0;${lock ? 'opacity:0.4;' : ''}">
        <input type="checkbox" data-cam-toggle="${escapeHtml(channels.join(','))}" ${zone ? `data-cam-in-zone="${escapeHtml(zone.id)}"` : ''} aria-label="Show ${name}${zone ? ' in ' + escapeHtml(zone.name || zone.id) : ''}" ${on ? 'checked' : ''} ${lock}>
        <span class="zone-toggle-track"></span>
      </label>
    </div>`;
}

function renderCameraStatusBar() {
  if (!window.OW || !CW.camPinned) return;
  const zones = window.OW.zones || [];
  const all   = zoneCameras(zones);
  const activeIds = new Set(CW.getActiveCameras().map(c => c.id));

  const pill = document.getElementById('statusCams');
  if (pill) {
    const on = camerasOn(all);
    setHtml(pill, all.length ? `${on ? CAM_ICON : CAM_ICON_OFF}<span>${on ? `${on}/${all.length}` : 'Off'}</span>` : '');
    pill.className = `status-cams${activeIds.size ? ' live' : on ? '' : ' off'}`;
    pill.title = all.length ? `${on} of ${all.length} cameras on, ${activeIds.size} showing` : '';
  }

  const retry = document.getElementById('cameraStatusContainer');
  if (retry) {
    setHtml(retry, CW.camHidden.size
      ? `<button type="button" class="cam-mode-btn cam-retry-btn" title="Retry ${CW.camHidden.size} hidden camera(s)">↺ Retry</button>` : '');
    retry.onclick = retryHiddenCameras;
    retry.classList.toggle('on-right', window.OW.uiConfig.sidebar_position === 'left');
  }

  const body = document.getElementById('statusDropdownBody');
  if (!body || document.getElementById('statusDropdown').style.display === 'none') return;
  body.querySelectorAll('[data-cam-scope]').forEach(el => setHtml(el, scopeButtonHtml(el.dataset.camScope)));
  const byName = ids => CW.channelsByCamera(ids).sort((a, b) => CW.friendlyName(a[0]).localeCompare(CW.friendlyName(b[0])));
  body.querySelectorAll('[data-cam-zone]').forEach(el => {
    const zone = zones.find(z => z.id === el.dataset.camZone);
    setHtml(el, zone ? byName(CW.visibleZoneCameras(zone)).map(channels => cameraRowHtml(channels, activeIds, zone)).join('') : '');
  });
  // Pinned cameras that are in no zone.
  const inZones = new Set(all.flat());
  const pinned = byName([...CW.camPinned].filter(id => !CW.camIsHidden(id) && !inZones.has(id)));
  const pinnedEl = document.getElementById('statusDdPinned');
  if (pinnedEl) {
    setHtml(pinnedEl, pinned.length
      ? `<div class="ow-area-title">Pinned, in no zone</div>${pinned.map(channels => cameraRowHtml(channels, activeIds)).join('')}` : '');
  }
  body.onchange = e => {
    const channels = e.target.dataset?.camToggle;
    if (channels && !camTogglesLocked()) setCamera(channels.split(','), e.target.checked, e.target.dataset.camInZone || null);
  };
  body.onclick = e => {
    const btn = e.target.closest('[data-cam-set]');
    if (btn && !camTogglesLocked()) setCameraScope(btn.dataset.camSet, !!btn.dataset.on);
  };
}

function setCamera(channels, on, zoneId = null) {
  const zone = zoneId ? (window.OW.zones || []).find(z => z.id === zoneId) : null;
  if (!zone) {
    // Not the zone's switch: turning that off turns off every camera in the zone (D-042).
    channels.forEach(id => CW.camSetEnabled('camera', id, on));
    camerasChanged();
    return;
  }
  // Under a zone, the toggle covers that zone only (#20): its other zones keep showing it.
  const off = new Set(zone.cameras_off || []);
  channels.forEach(id => { if (on) off.delete(id); else off.add(id); });
  zone.cameras_off = [...off];
  if (typeof window.saveZone === 'function') window.saveZone(zone);
  // Turning it on here also needs a switch of its own on, or no zone would show it.
  if (on && !channels.some(CW.camSwitchedOn)) channels.forEach(id => CW.camSetEnabled('camera', id, true));
  renderCameraStatusBar();
  CW.renderCameraGrid();
}

function setCameraScope(scope, on) {
  const zones = scopeZones(scope).filter(z => CW.visibleZoneCameras(z).length > 0);
  if (scope === 'all') CW.camSetEnabled('all', 'all', on);
  if (scope.startsWith('group:') && CW.camUseServerState()) CW.camSetEnabled('camera_group', scope.slice(6), on);
  zones.forEach(z => {
    if (on && (z.cameras_off || []).length) { z.cameras_off = []; if (typeof window.saveZone === 'function') window.saveZone(z); }
    CW.camSetEnabled('zone', z.id, on);
    CW.visibleZoneCameras(z).forEach(id => CW.camSetEnabled('camera', id, on));
  });
  camerasChanged();
}

// With switches in HA the new state arrives as an event or with the next poll, which draws it.
function camerasChanged() {
  if (CW.camUseServerState()) return;
  renderCameraStatusBar();
  CW.renderCameraGrid();
}

function retryHiddenCameras() {
  CW.camHidden.clear();
  CW.camFailCount = {};
  const grid = document.getElementById('cameraGrid');
  if (grid) grid.innerHTML = '';
  CW.renderCameraGrid();
  renderCameraStatusBar();
}

/* ── Utility ─────────────────────────────────────────────────── */
function escapeHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
})();
