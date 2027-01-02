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
  renderZones();   // a faint outline shows which zone the pop-up is about (#29)

  const popup = document.createElement('div');
  popup.id = 'zonePopup';
  popup.style.cssText = `
    position:fixed; z-index:8000;
    background:rgba(14,14,14,0.97);
    border:1px solid rgba(255,255,255,0.12);
    border-radius:12px;
    box-shadow:0 8px 32px rgba(0,0,0,0.6);
    width:400px; max-width:calc(100vw - 20px); box-sizing:border-box; max-height:80vh;
    overflow-y:auto;
    font-size:16px; color:#fff;
    pointer-events:all;
    user-select:none;
  `;
  document.body.appendChild(popup);
  _zonePopupEl = popup;

  // Position: prefer right of click, flip left if near right edge
  const pw = Math.min(408, window.innerWidth - 12);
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
  const hadZone = _zonePopupZoneId;
  _zonePopupZoneId = null;
  if (hadZone) renderZones();
}

// "Last on / detected" line under each name (issue #77): "Now" while the device is on, open or detecting,
// otherwise how long ago it last changed (HA's last_changed, i.e. when it last turned off or
// closed). The tooltip gives the exact time. Blank for a Fault or a device HA has no time for.
function _zpAgo(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const ago = (n, unit) => `${n} ${unit}${n === 1 || unit === 'min' ? '' : 's'} ago`;
  if (s < 60) return 'Less than a minute ago';
  if (s < 3600) return ago(Math.floor(s / 60), 'min');
  if (s < 86400) return ago(Math.floor(s / 3600), 'hour');
  return ago(Math.floor(s / 86400), 'day');
}
function _zpLastSeen(entityId, activeNow) {
  if (!entityId || isEntityFaulted(entityId)) return { text: '', title: '' };
  if (activeNow) return { text: 'Now', title: 'On now' };
  const t = Date.parse(haStates[entityId]?.last_changed || '');
  if (!t) return { text: '', title: '' };
  return { text: _zpAgo(Date.now() - t), title: `Last on or detected until ${new Date(t).toLocaleString()}` };
}
function _zpLastSeenCell(entityId, activeNow) {
  const v = _zpLastSeen(entityId, activeNow);
  return `<small class="zp-last-seen" data-last-entity="${escapeHtml(entityId || '')}" title="${escapeHtml(v.title)}">${escapeHtml(v.text)}</small>`;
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

// The name from Home Assistant, or a readable form of the entity id when it has none.
function owDeviceName(entityId) {
  const own = haStates[entityId]?.attributes?.friendly_name;
  if (own) return own;
  const words = String(entityId || '').split('.').pop().replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
// A door or window keeps the name it was given in the Zone Editor, which starts as its entity id.
function _zpDoorName(pin) {
  const entity = pin.sensor_entity || pin.control_entity || '';
  const given = pin.name && pin.name !== entity && pin.name !== entity.split('.').pop() ? pin.name : '';
  return given || owDeviceName(entity) || 'Door or window';
}

// Fault (D-012): an unavailable entity shows Fault in orange, never on/off or closed.
const ZP_FAULT_COLOUR = '#ff9500';
const ZP_OPENING = ['door', 'garage_door', 'opening', 'window'];
// A lock is red when locked and green when unlocked (D-107), in the shades for text.
const _zpLockText = lock => ({ text: lock.text, color: { Locked: '#ff6b61', Unlocked: '#32d74b', Unknown: '#c3c7cc' }[lock.text] || '#ff9f0a' });
function _zpSensorView(e) {
  if (isEntityFaulted(e)) return { color: ZP_FAULT_COLOUR, text: 'Fault' };
  const lock = lockView(e);
  if (lock) return _zpLockText(lock);
  const status = owStatusWords(haStates[e]), triggered = !status && isEntityTriggered(e), state = String(haStates[e]?.state || '—');
  const words = status ? { on: status[0], off: status[1] } : ZP_OPENING.includes(haStates[e]?.attributes?.device_class) ? { on: 'Open', off: 'Closed' } : { on: 'Detecting', off: 'Clear' };
  return { color: triggered ? '#ff6b61' : '#32d74b', text: words[state] || state.charAt(0).toUpperCase() + state.slice(1) };
}
function _zpDoorView(pin) {
  if (isEntityFaulted(pin.sensor_entity) || isEntityFaulted(pin.control_entity)) return { color: ZP_FAULT_COLOUR, text: 'Fault' };
  const lock = lockView(pin.sensor_entity || pin.control_entity);
  if (lock) return _zpLockText(lock);
  const open = pin.sensor_entity ? doorPinIsOpen(pin) : false;
  const text = String(doorPinDisplayState(pin)).toLowerCase();
  return { color: open ? '#ff9f0a' : '#32d74b', text: text.charAt(0).toUpperCase() + text.slice(1) };
}
function _zpPaintToggles(popup) {
  popup.querySelectorAll('.zp-light-toggle, .zp-siren-toggle').forEach(btn => {
    const e = btn.dataset.entity;
    const fault = isEntityFaulted(e);
    const on = !fault && haStates[e]?.state === 'on';
    btn.disabled = fault;
    btn.title = fault ? "Fault: Home Assistant can't reach it" : '';
    btn.classList.toggle('on', on);
    btn.classList.toggle('fault', fault);
    const siren = btn.classList.contains('zp-siren-toggle');
    // A siren's button says what it does, and its state stands beside it. A light's button is a switch.
    btn.textContent = fault ? 'Fault' : siren ? (on ? 'Silence' : 'Sound') : on ? 'On' : 'Off';
    const said = btn.parentElement.querySelector('.zp-siren-state');
    if (said) { said.textContent = fault ? '' : on ? 'Sounding' : 'Silent'; said.style.color = on ? '#ff6b61' : '#c3c7cc'; }
  });
  // Lights have a button each way, usable while it would change something. A light in Fault counts for neither.
  popup.querySelectorAll('.zp-all-lights').forEach(btn => {
    const wanted = btn.dataset.on === '1';
    btn.disabled = !btn.dataset.entities.split(',').some(e => !isEntityFaulted(e) && (haStates[e]?.state === 'on') !== wanted);
  });
  popup.querySelectorAll('.zp-all-sirens').forEach(btn => {
    const sounding = btn.dataset.entities.split(',').some(e => haStates[e]?.state === 'on');   // one is enough: the button silences
    btn.textContent = sounding ? 'Silence all' : 'Sound all';
    btn.dataset.on = sounding ? '0' : '1';
    btn.classList.toggle('on', sounding);
  });
}

// "Detecting" line under the title: names what is lighting the zone on the map, including a
// ghost-free door control or another zone flashing the group (issue #66). Hidden when not lit.
function _zpPaintLitReason(popup, zone) {
  const el = popup.querySelector('#zpLitReason');
  if (!el) return;
  const r = zoneLitReason(zone);
  const nameOf = id => id ? owDeviceName(id) : '';
  if (!r) { el.style.display = 'none'; el.textContent = ''; return; }
  el.style.display = 'block';
  el.textContent = r.group
    ? `Flashing with group ${r.group}: ${r.zone} is Detecting${r.entity ? ', ' + nameOf(r.entity) : ''}`
    : `Detecting: ${nameOf(r.entity)}`;
  el.title = r.entity || '';
  el.style.color = ZONE_DETECTING[zoneDetectingLevel(r.from)].text;
}

// Turn this zone off for a while, then it is on again by itself (#83). The timer runs on the server.
function _zpPaintZoneTimer(popup, zone) {
  const el = popup.querySelector('#zpZoneTimer');
  if (!el) return;
  const timer = owZoneTimers.get(zone.id);
  const key = timer ? 'run|' + timer.ends_at : 'idle';
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  const mins = n => n >= 60 && n % 60 === 0 ? `${n / 60} h` : `${n} min`;
  el.innerHTML = timer
    ? `<span class="zp-zone-timer-left">On again in <b data-zone-left="${escapeHtml(zone.id)}">${alarmTimeLeft(timer)}</b></span>
       <button type="button" data-zt="add" data-min="${ALARM_TIMER_STEPS[0]}">+${mins(ALARM_TIMER_STEPS[0])}</button>
       <button type="button" data-zt="stop" title="Turn the zone on now">Turn on now</button>
       <button type="button" data-zt="stay" title="Stop the countdown and leave the zone off">∞</button>`
    : `<span class="zp-zone-timer-left">Off for</span>${ALARM_TIMER_STEPS.map(n => `<button type="button" data-zt="add" data-min="${n}">${mins(n)}</button>`).join('')}`;
  el.onclick = e => {
    const b = e.target.closest('[data-zt]');
    if (b) sendZoneTimer(zone.id, b.dataset.zt, Number(b.dataset.min) || undefined);
  };
}

// The zone's state in the title, and which of the two buttons (absent on a view-only device) applies.
function _zpPaintArmed(popup, zone) {
  const state = getZoneState(zone);
  const armed = zoneIsArmed(zone);
  const label = state === 'triggered' ? 'Detecting' : state === 'fault' ? 'Fault' : armed ? 'On' : 'Off';
  const status = popup.querySelector('#zpArmStatus');
  status.textContent = label;
  status.style.color = { Detecting: ZONE_DETECTING[zoneDetectingLevel(zone)].text, Fault: '#ff9f0a', On: '#7cc0ff', Off: '#c3c7cc' }[label];
  popup.querySelector('#zpArm')?.setAttribute('aria-pressed', String(armed));
  popup.querySelector('#zpDisarm')?.setAttribute('aria-pressed', String(!armed));
}

function renderZonePopupContent() {
  const popup = _zonePopupEl;
  if (!popup || !_zonePopupZoneId) return;
  const zone = zones.find(z => z.id === _zonePopupZoneId);
  if (!zone) { closeZonePopup(); return; }

  const showThumbs = localStorage.getItem('ow_zone_popup_thumbs') === 'true';
  const sensors_   = [...new Set((zone.sensors || []).filter(e => !isEntityGhosted(e)).map(e => cameraMerges.lead(e)))];
  const doors_     = doorPins.filter(p => doorPinZoneIds(p).includes(zone.id) && (p.sensor_entity || p.control_entity) && !isEntityGhosted(p.sensor_entity) && !isEntityGhosted(p.control_entity));
  const lights_    = (zone.lights  || []).filter(e => !isEntityGhosted(e));
  const sirens_    = (zone.sirens  || []).filter(e => !isEntityGhosted(e));
  const camWall    = window.OW_CamInternal;   // features/cameras/
  const cameras_   = camWall.oneChannelPerCamera((zone.cameras || []).filter(e => !isEntityGhosted(e)));

  // ── Arm/Disarm row ────────────────────────────────────────
  const showArmDisarm = canArmDisarm();
  const armHtml = `
    <div id="zpTitlebar" class="zp-title">
      <h2>${escapeHtml(zone.name)}</h2>
      <span id="zpArmStatus"></span>
      <button type="button" id="zpClose" aria-label="Close">✕</button>
    </div>
    ${showArmDisarm ? `
    <div class="zp-arm-row">
      <button type="button" id="zpArm">On</button>
      <button type="button" id="zpDisarm">Off</button>
    </div>
    <div id="zpZoneTimer" class="zp-zone-timer"></div>` : ''}
    <div id="zpLitReason" style="display:none;"></div>
    <section id="zpAlarms" data-zone-id="${escapeHtml(zone.id)}"></section>`;

  // A section: its header band, with buttons for all its devices when it has more than one to switch, then its rows.
  const allButton = (cls, entities, more = '', text = '') => `<button type="button" class="zp-btn ${cls}" data-entities="${escapeHtml(entities.join(','))}" ${more}>${text}</button>`;
  const section = (title, rows, allButtons = '') => rows.length ? `
    <section>
      <div class="zp-head"><h3>${title}</h3>${rows.length > 1 ? allButtons : ''}</div>
      ${rows.join('')}
    </section>` : '';
  const name = (entity, text, seen) => `<span class="zp-name" title="${escapeHtml(entity)}">${escapeHtml(text)}${seen}</span>`;
  const state = v => `<span class="zp-state" style="color:${v.color}">${escapeHtml(v.text)}</span>`;

  const sensorHtml = section('Sensors', sensors_.map(e => `
      <div class="zp-row" data-sensor-id="${escapeHtml(e)}">
        ${name(e, owDeviceName(e), _zpLastSeenCell(e, isEntityTriggered(cameraMerges.speaker(e))))}${state(_zpSensorView(cameraMerges.speaker(e)))}
      </div>`));

  const doorHtml = section('Doors and windows', doors_.map(pin => {
    const sensorId = pin.sensor_entity || '', info = doorControlInfo(pin);
    return `
      <div class="zp-row" data-door-pin-id="${escapeHtml(pin.id)}">
        ${name(sensorId || pin.control_entity, _zpDoorName(pin), sensorId ? _zpLastSeenCell(sensorId, doorPinIsOpen(pin)) : '')}${state(_zpDoorView(pin))}
        ${info ? `<button type="button" class="zp-btn zp-door-control" data-pin-id="${escapeHtml(pin.id)}" ${isEntityFaulted(pin.control_entity) ? 'disabled title="Fault: Home Assistant can&#39;t reach it"' : ''}>${escapeHtml(info.label)}</button>` : ''}
      </div>`;
  }));

  const switchRow = (e, cls) => `
      <div class="zp-row">
        ${name(e, owDeviceName(e), _zpLastSeenCell(e, haStates[e]?.state === 'on'))}${cls === 'zp-siren-toggle' ? '<span class="zp-state zp-siren-state"></span>' : ''}<button type="button" class="zp-btn ${cls}" data-entity="${escapeHtml(e)}"></button>
      </div>`;
  const lightHtml = section('Lights', lights_.map(e => switchRow(e, 'zp-light-toggle')),
    allButton('zp-all-lights', lights_, 'data-on="1"', 'All on') + allButton('zp-all-lights', lights_, 'data-on="0"', 'All off'));
  const sirenHtml = section('Sirens', sirens_.map(e => switchRow(e, 'zp-siren-toggle')), allButton('zp-all-sirens', sirens_));

  // The plain name, or the full one where two cameras would look the same.
  const cameraNames = cameras_.map(camWall.friendlyName);
  const cameraName = (e, i) => cameraNames.filter(n => n === cameraNames[i]).length > 1 ? owDeviceName(e) : cameraNames[i];
  const cameraHtml = section('Cameras', cameras_.map((e, i) => {
    const resolvedId = cameraMerges.working(getCamLowRes(e));
    const path = `ow/snap-cache/${encodeURIComponent(resolvedId)}`;
    const thumbUrl = `${window.OW?.apiPath ? window.OW.apiPath(path) : path}?t=${Date.now()}`;
    return `
      ${showThumbs ? `<img class="zp-thumb" data-cam="${escapeHtml(e)}" data-resolved-cam="${escapeHtml(resolvedId)}" src="${thumbUrl}" alt="" onerror="this.style.display='none'">` : ''}
      <div class="zp-row">
        ${name(e, cameraName(e, i), '')}<button type="button" class="zp-btn zp-cam-view" data-entity="${escapeHtml(e)}">View</button>
      </div>`;
  }));

  popup.innerHTML = `<div class="zp-body">${armHtml}${sensorHtml}${doorHtml}${lightHtml}${sirenHtml}${cameraHtml}</div>`;
  _zpPaintToggles(popup);
  _zpPaintLitReason(popup, zone);
  _zpPaintArmed(popup, zone);
  _zpPaintZoneTimer(popup, zone);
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
      owArmByPerson([zSwitchId]);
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
  popup.querySelectorAll('.zp-all-lights').forEach(btn => btn.addEventListener('click', () => {
    const turnOn = btn.dataset.on === '1';
    lights_.filter(e => !isEntityFaulted(e)).forEach(e => {
      if (haStates[e]) haStates[e] = { ...haStates[e], state: turnOn ? 'on' : 'off' };
      _callService(e, turnOn ? 'turn_on' : 'turn_off');
    });
    refreshZonePopupIfOpen();
  }));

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
        const res  = cameraMerges.working(getCamLowRes(e));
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
  _zpPaintZoneTimer(popup, zone);
  renderAlarmRows();

  // Sensor dots + state text
  popup.querySelectorAll('[data-sensor-id]').forEach(row => {
    const e = row.dataset.sensorId;
    const v = _zpSensorView(cameraMerges.speaker(e));
    const text = row.querySelector('.zp-state');
    if (text) { text.textContent = v.text; text.style.color = v.color; }
  });

  // Door/window rows + control button labels
  popup.querySelectorAll('[data-door-pin-id]').forEach(row => {
    const pin = doorPins.find(p => p.id === row.dataset.doorPinId);
    if (!pin) return;
    const v = _zpDoorView(pin);
    const text = row.querySelector('.zp-state');
    const btn = row.querySelector('.zp-door-control');
    const info = doorControlInfo(pin);
    if (text) { text.textContent = v.text; text.style.color = v.color; }
    if (btn && info) btn.textContent = info.label;
    if (btn) btn.disabled = isEntityFaulted(pin.control_entity);
  });

  // Light and siren buttons (Fault when unavailable)
  _zpPaintToggles(popup);
  _zpPaintLastSeen(popup);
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
    document.removeEventListener('pointerdown', second, true);
  };
  const second = ev => { if (ev.pointerId !== downEv.pointerId) off(); };   // two fingers zoom the map
  const move = ev => {
    t.lastX = ev.clientX; t.lastY = ev.clientY;
    if (Math.abs(ev.clientX - t.startX) > ZONE_TAP_SLOP_PX || Math.abs(ev.clientY - t.startY) > ZONE_TAP_SLOP_PX) t.moved = true;
  };
  const up = ev => { off(); if (!t.moved) onTap(ev.clientX || t.lastX, ev.clientY || t.lastY); };
  document.addEventListener('pointermove', move, true);
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', off, true);
  document.addEventListener('pointerdown', second, true);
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
    if (zedTouchDown(e, svg, ev => screenToFloorplan(ev.clientX, ev.clientY), activeFloorId)) return;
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
      if (e.button === 2) { e.stopPropagation(); return; }   // "contextmenu" below removes the point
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
    // If another zone is under the cursor, it is ignored; edit mode belongs to selectedZoneId only (D-075).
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

    // 5) Empty canvas click — deselect BUT let the event propagate so bindPan can pan.
    // While points are being edited, a stray tap must not leave the zone (D-075): only pan.
    if (zedPointsLocked()) return;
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
    zedFinishShape();
    e.stopPropagation();
  });

  svg.addEventListener("contextmenu", e => {
    if (!editorMode) return;
    e.preventDefault();
    if (zedWasTouch()) return;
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
