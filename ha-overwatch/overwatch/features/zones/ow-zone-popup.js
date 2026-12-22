/* HA Overwatch: dashboard runtime, part 6 of 10 (split from app.js). Zone detail popup and zone SVG event binding.
 * Classic script sharing globals with the other parts; load order is set in index.html and cameras.html. */
/* ─── ZONE DETAIL POPUP ───────────────────────────────────── */
let _zonePopupZoneId = null;
let _zonePopupEl     = null;
let _zonePopupTimer  = null; // for camera snapshot refresh
let _zpAgoTimer      = null; // ticks the "last on / detected" column

function openZonePopup(zoneId, clientX, clientY) {
  closeZonePopup();
  _zonePopupZoneId = zoneId;

  const popup = document.createElement('div');
  popup.id = 'zonePopup';
  popup.style.cssText = `
    position:fixed; z-index:8000;
    background:rgba(14,14,14,0.97);
    border:1px solid rgba(255,255,255,0.12);
    border-radius:12px;
    box-shadow:0 8px 32px rgba(0,0,0,0.6);
    width:360px; max-width:calc(100vw - 20px); box-sizing:border-box; max-height:80vh;
    overflow-y:auto;
    font-size:13px; color:#e0e0e0;
    pointer-events:all;
    user-select:none;
  `;
  document.body.appendChild(popup);
  _zonePopupEl = popup;

  // Position: prefer right of click, flip left if near right edge
  const pw = Math.min(368, window.innerWidth - 12);
  let left = clientX + 12;
  let top  = clientY - 40;
  if (left + pw > window.innerWidth  - 10) left = clientX - pw - 12;
  if (top  + 500 > window.innerHeight - 10) top  = window.innerHeight - 510;
  if (top  < 10) top = 10;
  popup.style.left = Math.max(10, left) + 'px';
  popup.style.top  = top  + 'px';

  // ── Make draggable via title bar ─────────────────────────
  renderZonePopupContent();
  // Opening an alarm's timer makes the popup taller, so check again whenever its size changes.
  const keepOnScreen = () => {
    const lowest = Math.max(10, window.innerHeight - popup.offsetHeight - 10);
    if (popup.offsetTop > lowest) popup.style.top = lowest + 'px';
  };
  keepOnScreen();
  popup._sizeWatch = window.ResizeObserver ? new ResizeObserver(keepOnScreen) : null;
  popup._sizeWatch?.observe(popup);

  // ── Click-outside to close ────────────────────────────────
  // Defer by one frame so the opening click doesn't immediately close it
  requestAnimationFrame(() => {
    function _outsideClose(e) {
      // Zone polygon clicks are handled by the map click-toggle logic.
      // Ignoring them here prevents the outside-close handler from eating same-zone toggles.
      if (e.target?.classList?.contains('zone-polygon')) return;
      if (e.target?.closest?.('.ow-arm-check')) return; // answering a question the popup asked
      if (_zonePopupEl && !_zonePopupEl.contains(e.target)) {
        closeZonePopup();
        document.removeEventListener('pointerdown', _outsideClose, true);
      }
    }
    document.addEventListener('pointerdown', _outsideClose, true);
    // Store ref so closeZonePopup can remove it if called programmatically
    popup._outsideClose = _outsideClose;
  });

  // Attach drag after content is rendered (need the titlebar)
  requestAnimationFrame(() => {
    const titlebar = popup.querySelector('#zpTitlebar');
    if (!titlebar) return;
    let dragging = false, ox = 0, oy = 0;
    titlebar.style.cursor = 'grab';
    titlebar.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return; // don't drag on button clicks
      dragging = true;
      ox = e.clientX - popup.offsetLeft;
      oy = e.clientY - popup.offsetTop;
      titlebar.style.cursor = 'grabbing';
      titlebar.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    titlebar.addEventListener('pointermove', e => {
      if (!dragging) return;
      let nx = e.clientX - ox;
      let ny = e.clientY - oy;
      nx = Math.max(0, Math.min(window.innerWidth  - popup.offsetWidth,  nx));
      ny = Math.max(0, Math.min(window.innerHeight - popup.offsetHeight, ny));
      popup.style.left = nx + 'px';
      popup.style.top  = ny + 'px';
    });
    titlebar.addEventListener('pointerup',    () => { dragging = false; titlebar.style.cursor = 'grab'; });
    titlebar.addEventListener('pointercancel',() => { dragging = false; titlebar.style.cursor = 'grab'; });
  });
}

function closeZonePopup() {
  if (_zonePopupTimer) { clearInterval(_zonePopupTimer); _zonePopupTimer = null; }
  if (_zpAgoTimer) { clearInterval(_zpAgoTimer); _zpAgoTimer = null; }
  if (_zonePopupEl) {
    if (_zonePopupEl._outsideClose) {
      document.removeEventListener('pointerdown', _zonePopupEl._outsideClose, true);
    }
    _zonePopupEl._sizeWatch?.disconnect();
    _zonePopupEl.remove();
    _zonePopupEl = null;
  }
  _zonePopupZoneId = null;
}

// "Last on / detected" column (issue #77): "now" while the device is on, open or detecting,
// otherwise how long ago it last changed (HA's last_changed, i.e. when it last turned off or
// closed). The tooltip gives the exact time. Blank for a Fault or a device HA has no time for.
function _zpAgo(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
function _zpLastSeen(entityId, activeNow) {
  if (!entityId || isEntityFaulted(entityId)) return { text: '', title: '' };
  if (activeNow) return { text: 'now', title: 'On now' };
  const t = Date.parse(haStates[entityId]?.last_changed || '');
  if (!t) return { text: '', title: '' };
  return { text: _zpAgo(Date.now() - t), title: `Last on or detected until ${new Date(t).toLocaleString()}` };
}
function _zpLastSeenCell(entityId, activeNow) {
  const v = _zpLastSeen(entityId, activeNow);
  return `<span class="zp-last-seen" data-last-entity="${escapeHtml(entityId || '')}" title="${escapeHtml(v.title)}" style="color:#777;font-size:10px;min-width:30px;text-align:right;margin-left:6px;flex-shrink:0;">${escapeHtml(v.text)}</span>`;
}
// Repaints every last-seen cell from the current HA states (on refresh and every 30 s).
function _zpPaintLastSeen(popup) {
  popup.querySelectorAll('.zp-last-seen').forEach(el => {
    const e = el.dataset.lastEntity;
    const row = el.closest('[data-door-pin-id]');
    const pin = row ? doorPins.find(p => p.id === row.dataset.doorPinId) : null;
    const active = pin ? (pin.sensor_entity ? doorPinIsOpen(pin) : false)
      : (haStates[e]?.state === 'on' || isEntityTriggered(e));
    const v = _zpLastSeen(e, active);
    if (el.textContent !== v.text) el.textContent = v.text;
    el.title = v.title;
  });
}

// Fault (D-012): an unavailable entity shows FAULT in orange, never on/off or closed.
const ZP_FAULT_COLOUR = '#ff9500';
function _zpSensorView(e) {
  if (isEntityFaulted(e)) return { dot: ZP_FAULT_COLOUR, color: ZP_FAULT_COLOUR, text: 'FAULT' };
  const triggered = isEntityTriggered(e);
  const state = haStates[e]?.state || '—';
  return { dot: triggered ? '#ff3b30' : '#34c759', color: triggered ? '#ff6b6b' : '#34c759', text: String(state).toUpperCase() };
}
function _zpDoorView(pin) {
  if (isEntityFaulted(pin.sensor_entity) || isEntityFaulted(pin.control_entity)) {
    return { dot: ZP_FAULT_COLOUR, color: ZP_FAULT_COLOUR, text: 'FAULT' };
  }
  const open = pin.sensor_entity ? doorPinIsOpen(pin) : false;
  const c = open ? '#ff9500' : '#34c759';
  return { dot: c, color: c, text: String(doorPinDisplayState(pin)).toUpperCase() };
}
function _zpPaintToggles(popup) {
  const paint = (sel, onBg, onBorder, onColour) => popup.querySelectorAll(sel).forEach(btn => {
    const e = btn.dataset.entity;
    const fault = isEntityFaulted(e);
    const on = !fault && haStates[e]?.state === 'on';
    btn.disabled           = fault;
    btn.title              = fault ? 'Fault: unavailable in Home Assistant' : '';
    btn.style.cursor       = fault ? 'default' : 'pointer';
    btn.style.background   = fault ? 'rgba(255,149,0,0.12)' : on ? onBg : 'rgba(255,255,255,0.06)';
    btn.style.borderColor  = fault ? 'rgba(255,149,0,0.5)'  : on ? onBorder : 'rgba(255,255,255,0.12)';
    btn.style.color        = fault ? ZP_FAULT_COLOUR : on ? onColour : '#888';
    btn.textContent        = fault ? 'FAULT' : on ? 'ON' : 'OFF';
  });
  paint('.zp-light-toggle', 'rgba(255,204,0,0.2)', 'rgba(255,204,0,0.5)', '#ffcc00');
  paint('.zp-siren-toggle', 'rgba(255,59,48,0.2)', 'rgba(255,59,48,0.5)', '#ff6b6b');
}

// "Triggered by" line under the title: names what is lighting the zone on the map, including a
// ghost-free door control or another zone flashing the group (issue #66). Hidden when not lit.
function _zpPaintLitReason(popup, zone) {
  const el = popup.querySelector('#zpLitReason');
  if (!el) return;
  const r = zoneLitReason(zone);
  const nameOf = id => haStates[id]?.attributes?.friendly_name || id || '';
  if (!r) { el.style.display = 'none'; el.textContent = ''; return; }
  el.style.display = 'block';
  el.textContent = r.group
    ? `Flashing with group ${r.group}: ${r.zone} triggered${r.entity ? ' by ' + nameOf(r.entity) : ''}`
    : `Triggered by ${nameOf(r.entity)}${r.entity && nameOf(r.entity) !== r.entity ? ' (' + r.entity + ')' : ''}`;
}

// The zone's state in the title, and which of the two buttons (absent on a view-only device) applies.
function _zpPaintArmed(popup, zone) {
  const state = getZoneState(zone);
  const armed = zoneIsArmed(zone);
  const label = state === 'triggered' ? 'Triggered' : state === 'fault' ? 'Fault' : armed ? 'Armed' : 'Disarmed';
  const status = popup.querySelector('#zpArmStatus');
  status.textContent = label;
  status.style.color = { Triggered: '#ff6b61', Fault: '#ff9f0a', Armed: '#ff6b61', Disarmed: '#32d74b' }[label];
  popup.querySelector('#zpArm')?.setAttribute('aria-pressed', String(armed));
  popup.querySelector('#zpDisarm')?.setAttribute('aria-pressed', String(!armed));
}

function renderZonePopupContent() {
  const popup = _zonePopupEl;
  if (!popup || !_zonePopupZoneId) return;
  const zone = zones.find(z => z.id === _zonePopupZoneId);
  if (!zone) { closeZonePopup(); return; }

  const showThumbs = localStorage.getItem('ow_zone_popup_thumbs') === 'true';
  const sensors_   = (zone.sensors || []).filter(e => !isEntityGhosted(e));
  const doors_     = doorPins.filter(p => doorPinZoneIds(p).includes(zone.id) && (p.sensor_entity || p.control_entity) && !isEntityGhosted(p.sensor_entity) && !isEntityGhosted(p.control_entity));
  const lights_    = (zone.lights  || []).filter(e => !isEntityGhosted(e));
  const sirens_    = (zone.sirens  || []).filter(e => !isEntityGhosted(e));
  const cameras_   = (zone.cameras || []).filter(e => !isEntityGhosted(e));

  // ── Arm/Disarm row ────────────────────────────────────────
  const showArmDisarm = canArmDisarm();
  const armHtml = `
    <div id="zpTitlebar" style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid rgba(255,255,255,0.08);">
      <div style="font-weight:600;font-size:14px;color:#fff;flex:1;">🏠 ${escapeHtml(zone.name)}</div>
      <span id="zpArmStatus" class="ow-alarm-state"></span>
      <button id="zpClose" aria-label="Close" style="margin-left:10px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:#888;border-radius:6px;padding:4px 8px;cursor:pointer;font-size:12px;line-height:1;">✕</button>
    </div>
    ${showArmDisarm ? `
    <div class="zp-arm-row">
      <button type="button" id="zpArm">Arm</button>
      <button type="button" id="zpDisarm">Disarm</button>
    </div>` : ''}
    <div id="zpLitReason" style="display:none;margin:-6px 0 10px;font-size:11px;color:#ff6b6b;"></div>
    <section id="zpAlarms" data-zone-id="${escapeHtml(zone.id)}"></section>`;

  // ── Sensors ───────────────────────────────────────────────
  const sensorHtml = sensors_.length ? `
    <div style="margin-bottom:10px;">
      <div style="font-size:10px;text-transform:uppercase;color:#555;letter-spacing:0.1em;margin-bottom:4px;">Sensors</div>
      ${sensors_.map(e => {
        const v = _zpSensorView(e);
        return `<div data-sensor-id="${escapeHtml(e)}" style="display:flex;align-items:center;padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.04);">
          <span class="sensor-dot" style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${v.dot};margin-right:7px;flex-shrink:0;"></span>
          <span style="flex:1;color:#ccc;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(e.split('.').pop())}</span>
          ${_zpLastSeenCell(e, isEntityTriggered(e))}
          <span class="sensor-state" style="color:${v.color};font-size:11px;font-weight:600;margin-left:6px;">${escapeHtml(v.text)}</span>
        </div>`;
      }).join('')}
    </div>` : '';

  // ── Doors & Windows ───────────────────────────────────────
  const doorHtml = doors_.length ? `
    <div style="margin-bottom:10px;">
      <div style="font-size:10px;text-transform:uppercase;color:#555;letter-spacing:0.1em;margin-bottom:4px;">Doors & Windows</div>
      ${doors_.map(pin => {
        const sensorId = pin.sensor_entity || '';
        const v = _zpDoorView(pin);
        const info = doorControlInfo(pin);
        const label = pin.name || sensorId.split('.').pop() || pin.control_entity || 'door/window';
        return `<div class="zp-door-row" data-door-pin-id="${escapeHtml(pin.id)}" data-door-sensor-id="${escapeHtml(sensorId)}" style="display:flex;align-items:center;padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.04);gap:6px;">
          <span class="door-dot" style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${v.dot};flex-shrink:0;"></span>
          <span title="${escapeHtml(sensorId)}" style="flex:1;color:#ccc;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">🚪 ${escapeHtml(label)}</span>
          ${sensorId ? _zpLastSeenCell(sensorId, doorPinIsOpen(pin)) : ''}
          <span class="door-state" style="color:${v.color};font-size:11px;font-weight:600;margin-left:4px;">${escapeHtml(v.text)}</span>
          ${info ? `<button class="zp-door-control" data-pin-id="${escapeHtml(pin.id)}" ${isEntityFaulted(pin.control_entity) ? 'disabled title="Fault: unavailable in Home Assistant"' : ''} style="background:rgba(0,150,255,0.15);border:1px solid rgba(0,150,255,0.35);color:#4db8ff;border-radius:5px;padding:3px 8px;cursor:pointer;font-size:11px;flex-shrink:0;">${escapeHtml(info.label)}</button>` : ''}
        </div>`;
      }).join('')}
    </div>` : '';

  // ── Lights ────────────────────────────────────────────────
  const allLightsOn  = lights_.length && lights_.every(e => haStates[e]?.state === 'on');
  const someLight    = lights_.some(e => haStates[e]?.state === 'on');
  const lightHtml = lights_.length ? `
    <div style="margin-bottom:10px;">
      <div style="display:flex;align-items:center;margin-bottom:4px;">
        <div style="font-size:10px;text-transform:uppercase;color:#555;letter-spacing:0.1em;flex:1;">Lights</div>
        ${lights_.length > 1 ? `<button class="zp-all-lights" data-on="${allLightsOn ? '0' : '1'}"
          style="background:${someLight ? 'rgba(255,204,0,0.2)' : 'rgba(255,255,255,0.06)'};border:1px solid ${someLight ? 'rgba(255,204,0,0.4)' : 'rgba(255,255,255,0.1)'};color:${someLight ? '#ffcc00' : '#888'};border-radius:5px;padding:2px 8px;cursor:pointer;font-size:10px;font-weight:600;">
          ${allLightsOn ? 'All OFF' : 'All ON'}</button>` : ''}
      </div>
      ${lights_.map(e => {
        return `<div style="display:flex;align-items:center;padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.04);">
          <span style="flex:1;color:#ccc;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">💡 ${escapeHtml(e.split('.').pop())}</span>
          ${_zpLastSeenCell(e, haStates[e]?.state === 'on')}
          <button class="zp-light-toggle" data-entity="${escapeHtml(e)}"
            style="border-radius:5px;padding:3px 10px;cursor:pointer;font-size:11px;font-weight:600;min-width:40px;"></button>
        </div>`;
      }).join('')}
    </div>` : '';

  // ── Sirens ────────────────────────────────────────────────
  const allSirensOn  = sirens_.length && sirens_.every(e => haStates[e]?.state === 'on');
  const someSiren    = sirens_.some(e => haStates[e]?.state === 'on');
  const sirenHtml = sirens_.length ? `
    <div style="margin-bottom:10px;">
      <div style="display:flex;align-items:center;margin-bottom:4px;">
        <div style="font-size:10px;text-transform:uppercase;color:#555;letter-spacing:0.1em;flex:1;">Sirens</div>
        ${sirens_.length > 1 ? `<button class="zp-all-sirens" data-on="${allSirensOn ? '0' : '1'}"
          style="background:${someSiren ? 'rgba(255,59,48,0.2)' : 'rgba(255,255,255,0.06)'};border:1px solid ${someSiren ? 'rgba(255,59,48,0.4)' : 'rgba(255,255,255,0.1)'};color:${someSiren ? '#ff6b6b' : '#888'};border-radius:5px;padding:2px 8px;cursor:pointer;font-size:10px;font-weight:600;">
          ${allSirensOn ? 'All OFF' : 'All ON'}</button>` : ''}
      </div>
      ${sirens_.map(e => {
        return `<div style="display:flex;align-items:center;padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.04);">
          <span style="flex:1;color:#ccc;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">🔊 ${escapeHtml(e.split('.').pop())}</span>
          ${_zpLastSeenCell(e, haStates[e]?.state === 'on')}
          <button class="zp-siren-toggle" data-entity="${escapeHtml(e)}"
            style="border-radius:5px;padding:3px 10px;cursor:pointer;font-size:11px;font-weight:600;min-width:40px;"></button>
        </div>`;
      }).join('')}
    </div>` : '';

  // ── Cameras ───────────────────────────────────────────────
  const cameraHtml = cameras_.length ? `
    <div style="margin-bottom:6px;">
      <div style="font-size:10px;text-transform:uppercase;color:#555;letter-spacing:0.1em;margin-bottom:4px;">Cameras</div>
      ${cameras_.map(e => {
        const resolvedId = getCamLowRes(e);
        const thumbUrl = showThumbs
          ? ((window.OW && window.OW.apiPath)
              ? window.OW.apiPath(`ow/snap-cache/${encodeURIComponent(resolvedId)}`)
              : `ow/snap-cache/${encodeURIComponent(resolvedId)}`) + `?t=${Date.now()}`
          : null;
        return `<div style="margin-bottom:6px;">
          ${showThumbs ? `<img data-cam="${escapeHtml(e)}" data-resolved-cam="${escapeHtml(resolvedId)}" src="${thumbUrl}" style="width:100%;height:120px;object-fit:cover;border-radius:6px;background:#111;display:block;margin-bottom:4px;" onerror="this.style.display='none'">` : ''}
          <div style="display:flex;align-items:center;padding:2px 0;">
            <span style="flex:1;color:#ccc;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">📷 ${escapeHtml(e.split('.').pop())}</span>
            <button class="zp-cam-view" data-entity="${escapeHtml(e)}" style="background:rgba(0,150,255,0.15);border:1px solid rgba(0,150,255,0.35);color:#0096ff;border-radius:5px;padding:3px 10px;cursor:pointer;font-size:11px;">▶ View</button>
          </div>
        </div>`;
      }).join('')}
    </div>` : '';

  popup.innerHTML = `<div style="padding:14px;">${armHtml}${sensorHtml}${doorHtml}${lightHtml}${sirenHtml}${cameraHtml}</div>`;
  _zpPaintToggles(popup);
  _zpPaintLitReason(popup, zone);
  _zpPaintArmed(popup, zone);
  mountZonePopupAlarms();
  // Relative times age even with no state change: repaint the small column every 30 s.
  if (_zpAgoTimer) clearInterval(_zpAgoTimer);
  _zpAgoTimer = setInterval(() => { if (_zonePopupEl) _zpPaintLastSeen(_zonePopupEl); }, 30000);

  // ── Wire events ───────────────────────────────────────────
  popup.querySelector('#zpClose')?.addEventListener('click', closeZonePopup);

  popup.querySelectorAll('.zp-door-control').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const pin = doorPins.find(p => p.id === btn.dataset.pinId);
      if (!pin) return;
      callDoorPinControl(pin);
      setTimeout(refreshZonePopupIfOpen, 250);
    });
  });

  popup.querySelectorAll('.zp-door-links').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); openDoorLinksPopover(btn.dataset.pinId, btn); });
  });

  // Arm/Disarm — optimistic: flip the zone switch in haStates immediately
  // Arm/Disarm — only for IPs in the allowed list
  const zSwitchId = `switch.overwatch_zone_${zoneSlug(zone)}`;
  if (canArmDisarm()) {
    popup.querySelector('#zpArm')?.addEventListener('click', () => {
      owCallSwitch(zSwitchId, true);
      if (haStates[zSwitchId]) haStates[zSwitchId] = { ...haStates[zSwitchId], state: 'on' };
      else haStates[zSwitchId] = { state: 'on' };
      refreshZonePopupIfOpen();
    });
    popup.querySelector('#zpDisarm')?.addEventListener('click', async () => {
      if (!(await owDisarmByPerson([zSwitchId])).ok) return;
      if (haStates[zSwitchId]) haStates[zSwitchId] = { ...haStates[zSwitchId], state: 'off' };
      else haStates[zSwitchId] = { state: 'off' };
      refreshZonePopupIfOpen();
    });
  }

  // Individual light toggles — optimistic
  popup.querySelectorAll('.zp-light-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      const e = btn.dataset.entity;
      if (isEntityFaulted(e)) return;
      const on = haStates[e]?.state === 'on';
      if (haStates[e]) haStates[e] = { ...haStates[e], state: on ? 'off' : 'on' };
      _callService(e, on ? 'turn_off' : 'turn_on');
      refreshZonePopupIfOpen();
    });
  });

  // All lights on/off
  popup.querySelector('.zp-all-lights')?.addEventListener('click', btn => {
    const turnOn = btn.currentTarget.dataset.on === '1';
    lights_.filter(e => !isEntityFaulted(e)).forEach(e => {
      if (haStates[e]) haStates[e] = { ...haStates[e], state: turnOn ? 'on' : 'off' };
      _callService(e, turnOn ? 'turn_on' : 'turn_off');
    });
    refreshZonePopupIfOpen();
  });

  // Individual siren toggles — optimistic
  popup.querySelectorAll('.zp-siren-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      const e = btn.dataset.entity;
      if (isEntityFaulted(e)) return;
      const on = haStates[e]?.state === 'on';
      if (haStates[e]) haStates[e] = { ...haStates[e], state: on ? 'off' : 'on' };
      _callService(e, on ? 'turn_off' : 'turn_on');
      refreshZonePopupIfOpen();
    });
  });

  // All sirens on/off
  popup.querySelector('.zp-all-sirens')?.addEventListener('click', btn => {
    const turnOn = btn.currentTarget.dataset.on === '1';
    sirens_.filter(e => !isEntityFaulted(e)).forEach(e => {
      if (haStates[e]) haStates[e] = { ...haStates[e], state: turnOn ? 'on' : 'off' };
      _callService(e, turnOn ? 'turn_on' : 'turn_off');
    });
    refreshZonePopupIfOpen();
  });

  // Camera view buttons
  popup.querySelectorAll('.zp-cam-view').forEach(btn => {
    btn.addEventListener('click', () => {
      if (window.openCameraModal) window.openCameraModal(btn.dataset.entity);
    });
  });

  // Re-attach drag (titlebar was recreated)
  const titlebar = popup.querySelector('#zpTitlebar');
  if (titlebar && !titlebar._dragBound) {
    titlebar._dragBound = true;
    let dragging = false, ox = 0, oy = 0;
    titlebar.style.cursor = 'grab';
    titlebar.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      dragging = true; ox = e.clientX - popup.offsetLeft; oy = e.clientY - popup.offsetTop;
      titlebar.style.cursor = 'grabbing'; titlebar.setPointerCapture(e.pointerId); e.preventDefault();
    });
    titlebar.addEventListener('pointermove', e => {
      if (!dragging) return;
      popup.style.left = Math.max(0, Math.min(window.innerWidth  - popup.offsetWidth,  e.clientX - ox)) + 'px';
      popup.style.top  = Math.max(0, Math.min(window.innerHeight - popup.offsetHeight, e.clientY - oy)) + 'px';
    });
    titlebar.addEventListener('pointerup',    () => { dragging = false; titlebar.style.cursor = 'grab'; });
    titlebar.addEventListener('pointercancel',() => { dragging = false; titlebar.style.cursor = 'grab'; });
  }

  // Thumbnail refresh — match snapshot interval setting, only update <img> srcs (don't re-render whole popup)
  if (_zonePopupTimer) { clearInterval(_zonePopupTimer); _zonePopupTimer = null; }
  if (showThumbs && cameras_.length) {
    const intervalMs = (parseInt(localStorage.getItem('ow_snap_interval') || window.OW?.uiConfig?.cam_snapshot_interval || 2) || 2) * 1000;
    _zonePopupTimer = setInterval(() => {
      popup.querySelectorAll('img[data-cam]').forEach(img => {
        const e    = img.dataset.cam;
        const res  = getCamLowRes(e);
        const base = (window.OW && window.OW.apiPath)
          ? window.OW.apiPath(`ow/snap-cache/${encodeURIComponent(res)}`)
          : `ow/snap-cache/${encodeURIComponent(res)}`;
        img.src = `${base}?t=${Date.now()}`;
        img.style.display = 'block';
      });
    }, intervalMs);
  }
}

// Surgical refresh — update button states/sensor dots WITHOUT rebuilding img tags
function refreshZonePopupIfOpen() {
  const popup = _zonePopupEl;
  if (!popup || !_zonePopupZoneId) return;
  const zone = zones.find(z => z.id === _zonePopupZoneId);
  if (!zone) { closeZonePopup(); return; }

  _zpPaintLitReason(popup, zone);

  _zpPaintArmed(popup, zone);
  renderAlarmRows();

  // Sensor dots + state text
  popup.querySelectorAll('[data-sensor-id]').forEach(row => {
    const e = row.dataset.sensorId;
    const v = _zpSensorView(e);
    const dot  = row.querySelector('.sensor-dot');
    const text = row.querySelector('.sensor-state');
    if (dot)  { dot.style.background = v.dot; }
    if (text) { text.textContent = v.text; text.style.color = v.color; }
  });

  // Door/window rows + control button labels
  popup.querySelectorAll('[data-door-pin-id]').forEach(row => {
    const pin = doorPins.find(p => p.id === row.dataset.doorPinId);
    if (!pin) return;
    const v = _zpDoorView(pin);
    const dot = row.querySelector('.door-dot');
    const text = row.querySelector('.door-state');
    const btn = row.querySelector('.zp-door-control');
    const info = doorControlInfo(pin);
    if (dot)  { dot.style.background = v.dot; }
    if (text) { text.textContent = v.text; text.style.color = v.color; }
    if (btn && info) btn.textContent = info.label;
    if (btn) btn.disabled = isEntityFaulted(pin.control_entity);
  });

  // Light and siren buttons (Fault when unavailable)
  _zpPaintToggles(popup);
  _zpPaintLastSeen(popup);

  // All-on/off buttons
  const lights_ = zone.lights || [];
  const sirens_ = zone.sirens || [];
  const allLightsOn = lights_.length && lights_.every(e => haStates[e]?.state === 'on');
  const allSirensOn = sirens_.length && sirens_.every(e => haStates[e]?.state === 'on');
  const allLightsBtn = popup.querySelector('.zp-all-lights');
  const allSirensBtn = popup.querySelector('.zp-all-sirens');
  if (allLightsBtn) { allLightsBtn.textContent = allLightsOn ? 'All OFF' : 'All ON'; allLightsBtn.dataset.on = allLightsOn ? '0' : '1'; }
  if (allSirensBtn) { allSirensBtn.textContent = allSirensOn ? 'All OFF' : 'All ON'; allSirensBtn.dataset.on = allSirensOn ? '0' : '1'; }
}

/* ─── PIN ANIMATION LOOP moved to modules/ow-pins.js ───────────────────────── */
/* ─── ZONE EDITOR UI moved to modules/ow-zone-editor.js ───────────────────────── */
// A press on a zone is a tap only if the pointer is released without moving: then onTap(ev)
// runs. A press that moves is a map pan, which the pan handlers do on their own, so callers must
// not stop the pointerdown from propagating. Used by the single map and both floor panels, in live
// mode (zone pop-up) and in the Zone Editor (selecting a zone), issue #65.
const ZONE_TAP_SLOP_PX = 7;
function zoneTapOrPan(downEv, onTap) {
  const t = { startX: downEv.clientX, startY: downEv.clientY, lastX: downEv.clientX, lastY: downEv.clientY, moved: false };
  const off = () => {
    document.removeEventListener('pointermove', move, true);
    document.removeEventListener('pointerup', up, true);
    document.removeEventListener('pointercancel', off, true);
  };
  const move = ev => {
    t.lastX = ev.clientX; t.lastY = ev.clientY;
    if (Math.abs(ev.clientX - t.startX) > ZONE_TAP_SLOP_PX || Math.abs(ev.clientY - t.startY) > ZONE_TAP_SLOP_PX) t.moved = true;
  };
  const up = ev => { off(); if (!t.moved) onTap(ev.clientX || t.lastX, ev.clientY || t.lastY); };
  document.addEventListener('pointermove', move, true);
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', off, true);
}

// Live mode tap on a zone: toggle its pop-up.
function zoneTapTogglePopup(zoneId, x, y) {
  const z = zones.find(q => q.id === zoneId);
  if (!z || z.hidden) return;
  if (_zonePopupEl && _zonePopupZoneId === zoneId) closeZonePopup();
  else openZonePopup(zoneId, x, y);
}

// Zone Editor tap on a zone (not while editing points): select it, or deselect it if selected.
function zoneTapSelectInEditor(zoneId) {
  if (!editorMode) return;
  if (selectedZoneId === zoneId) {
    if (typeof clearZoneEditorSelection === 'function') clearZoneEditorSelection(true);
    else { selectedZoneId = null; renderZones(); renderZonesEditorStable(); }
    return;
  }
  selectedZoneId  = zoneId;
  selectedGroupId = null;
  activePinId = null; activePinType = null;
  renderZones();
  renderZonesEditorStable();
}

function bindZonesSvgEvents() {
  const svg = document.getElementById("zonesSvg");
  if (!svg) return;

  svg.addEventListener("pointerdown", e => {
    const target = e.target;
    const sx = e.clientX, sy = e.clientY;
    const fp = screenToFloorplan(sx, sy);

    // In live mode — use document-level pointerup so normal map panning still works.
    // A simple click toggles the zone popup; a drag/pan never opens it.
    if (!editorMode) {
      if (target.classList.contains("zone-polygon")) {
        const zoneId = target.dataset.zoneId;
        const zone   = zones.find(z => z.id === zoneId);
        if (zone?.hidden) { e.stopPropagation(); return; }
        zoneTapOrPan(e, (x, y) => zoneTapTogglePopup(zoneId, x, y));
        // Do not stop propagation; the map pan handler must still receive this event.
      }
      return;
    }

    // 0) Place a new light/siren pin
    if (placingPinType) {
      placePinAtFloorplanCoord(fp.x, fp.y, activeFloorId);
      e.stopPropagation(); return;
    }

    // 1) Dragging a vertex handle — capture and block pan
    if (target.classList.contains("zone-handle")) {
      draggingHandle = { zoneId: target.dataset.zoneId, idx: Number(target.dataset.index) };
      svg.setPointerCapture(e.pointerId);
      e.stopPropagation();
      return;
    }

    // 2) Drawing a new zone — add point BEFORE polygon selection.
    // While creating, every floorplan click is point placement. Other zones must not steal the click.
    if (isCreatingZone && currentNewZone) {
      pushUndo();
      currentNewZone.points.push({ x: fp.x, y: fp.y });
      saveZoneGeometry(currentNewZone);
      renderZones();
      const countSpan = document.querySelector(`.zones-list-item[data-zone-id="${currentNewZone.id}"] span:last-child`);
      if (countSpan) countSpan.textContent = `${currentNewZone.points.length}pts`;
      e.stopPropagation();
      return;
    }

    // 3) Inserting a point (Edit Points mode)
    // Click outside the selected zone → insert new point at exact click position on closest edge.
    // If another zone is under the cursor, it is ignored; edit mode belongs to selectedZoneId only.
    if (isEditingPoints && selectedZoneId) {
      const zone = zones.find(z => z.id === selectedZoneId);
      if (zone && (zone.points || []).length >= 2) {
        const insideSelectedZone = isPointInPolygon(fp.x, fp.y, zone.points);
        if (!insideSelectedZone) {
          const info = closestEdgeInfo(zone, fp.x, fp.y);
          if (info) {
            pushUndo();
            // Insert at exact clicked position, not snapped to edge midpoint.
            zone.points.splice(info.insertAfter + 1, 0, { x: Math.round(fp.x), y: Math.round(fp.y) });
            saveZoneGeometry(zone);
            renderZones();
            renderZonesEditorStable();
            e.stopPropagation();
            return;
          }
        }
        // Click inside selected zone but on a different overlapping polygon: drag selected zone, not the other zone.
        if (insideSelectedZone && target.classList.contains("zone-polygon") && target.dataset.zoneId !== selectedZoneId) {
          draggingZone = { zoneId: selectedZoneId, startPoints: zone.points.map(p => ({ ...p })) };
          dragStart = { x: sx, y: sy };
          svg.setPointerCapture(e.pointerId);
          e.stopPropagation();
          return;
        }
        // Click inside selected zone — fall through to polygon handler to start drag when target is selected polygon.
      }
    }

    // 4) Clicking a polygon — in live mode open zone popup, in editor mode select it.
    if (target.classList.contains("zone-polygon")) {
      const zoneId = target.dataset.zoneId;
      const zone   = zones.find(z => z.id === zoneId);
      if (zone?.hidden) { e.stopPropagation(); return; }

      // LIVE MODE is handled above by the pointerdown document-level click-toggle guard.
      if (!editorMode) return;

      // Point editing is isolated to the selected zone. Other zones cannot be selected or dragged.
      if (isEditingPoints && selectedZoneId && zoneId !== selectedZoneId) {
        e.stopPropagation();
        return;
      }
      // Not editing points: select (or deselect) on a tap, and let a drag pan the map (#65).
      if (!isEditingPoints) {
        zoneTapOrPan(e, () => zoneTapSelectInEditor(zoneId));
        return;
      }
      selectedZoneId  = zoneId;
      selectedGroupId = null;
      activePinId = null; activePinType = null;
      // In edit points mode: clicking inside zone starts a drag of the whole zone
      if (isEditingPoints && zone) {
        draggingZone = { zoneId, startPoints: zone.points.map(p => ({ ...p })) };
        dragStart = { x: sx, y: sy };
        svg.setPointerCapture(e.pointerId);
      }
      renderZones();
      renderZonesEditorStable();
      e.stopPropagation();
      return;
    }

    // 5) Empty canvas click — deselect BUT let the event propagate so bindPan can pan
    selectedZoneId    = null;
    selectedGroupId   = null;
    highlightedZoneId = null; highlightedUntil      = 0;
    highlightedGroupId = null; highlightedGroupUntil = 0;
    isEditingPoints = false;
    activePinId = null; activePinType = null;
    placingPinType = null;
    const svgEl = document.getElementById('zonesSvg');
    if (svgEl) svgEl.style.cursor = '';
    renderZones();
    renderZonesEditorStable();
    // Do NOT stopPropagation here — outer pan handler will pick it up
  });

  svg.addEventListener("pointermove", e => {
    if (!editorMode) return;
    const sx = e.clientX, sy = e.clientY;
    if (draggingHandle) {
      const zone = zones.find(z => z.id === draggingHandle.zoneId);
      if (!zone) return;
      zone.points[draggingHandle.idx] = screenToFloorplan(sx, sy);
      saveZoneGeometry(zone);
      renderZones();
    } else if (draggingZone && dragStart) {
      const zone = zones.find(z => z.id === draggingZone.zoneId);
      if (!zone) return;
      const dxF = (sx - dragStart.x) / zoom.scale;
      const dyF = (sy - dragStart.y) / zoom.scale;
      zone.points = draggingZone.startPoints.map(p => ({ x: p.x + dxF, y: p.y + dyF }));
      saveZoneGeometry(zone);
      renderZones();
    }
  });

  svg.addEventListener("pointerup", e => {
    if (draggingHandle || draggingZone) {
      try { svg.releasePointerCapture(e.pointerId); } catch {}
    }
    draggingHandle = null;
    draggingZone   = null;
    dragStart      = null;
  });

  svg.addEventListener("dblclick", e => {
    if (!editorMode || !isCreatingZone || !currentNewZone) return;
    if (currentNewZone.points.length < 3) { alert("A zone needs at least 3 points."); return; }
    const finishedZone = currentNewZone;
    isCreatingZone = false;
    currentNewZone = null;
    saveZoneGeometry(finishedZone); // only this zone's shape changed; don't rewrite every zone (issue #9)
    renderZonesEditorStable();
    scheduleHAReload(); // zone is now complete — create HA entity
    e.stopPropagation();
  });

  svg.addEventListener("contextmenu", e => {
    if (!editorMode) return;
    e.preventDefault();
    const target = e.target;
    if (target.classList.contains("zone-handle") && isEditingPoints) {
      const zone = zones.find(z => z.id === target.dataset.zoneId);
      if (!zone || zone.points.length <= 3) return;
      pushUndo();
      zone.points.splice(Number(target.dataset.index), 1);
      saveZoneGeometry(zone);
      renderZones();
      renderZonesEditorStable();
    }
  });
}
