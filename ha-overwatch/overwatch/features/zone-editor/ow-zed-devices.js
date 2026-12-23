/* HA Overwatch: the devices of a zone, as one list in the Zone Editor (D-070).
 * One row for each Home Assistant device, whatever its entities are: sensors, cameras, lights, sirens, doors and windows.
 *   From the area   follows the zone's HA area. A switch says whether the zone uses the device or ignores (ghosts) it.
 *   Added by you    added by hand, or no longer in the area. Stays until it is removed.
 * A row opens to show its parts, with the settings of a camera and of a door. What waits to be added is in "You decide"
 * above the list (features/device-inbox/). Classic script: functions are global. Names come from Home Assistant, so
 * everything goes through escapeHtml. */

const ZDEV_LISTS = ['sensors', 'cameras', 'lights', 'sirens'];
const ZDEV_ORDER = ['doors', 'cameras', 'sensors', 'lights', 'sirens'];   // of the rows, and of the parts in a row
const ZDEV_DOOR_CLASSES = new Set(['door', 'window', 'garage_door', 'opening', 'gate', 'lock', 'awning', 'blind', 'curtain', 'damper', 'shutter', 'shade']);
const ZDEV_KIND_NAMES = { sensors: 'Sensor', cameras: 'Camera', lights: 'Light', sirens: 'Siren', doors: 'Door or window' };
const _zdevOpen = new Set();   // rows with their parts shown, kept through a redraw
let _zdevAddAs = '';           // "Add as" in the search, '' = work it out

/* ── What is in the zone ── */
// The devices of a zone: { key, name, fromArea, area, parts: [{ id, kind, pin, name }] }. pin: the door pin of a door.
function zoneDevices(zone) {
  const entries = new Map((_haRegistry.entities || []).map(e => [e.entity_id, e]));
  const haDevices = new Map((_haRegistry.devices || []).map(d => [d.id, d]));
  const inArea = new Set(haEntitiesForArea(zone.ha_area_id).map(e => e.entity_id));
  const asked = deviceInboxDecides(zone.id);
  const parts = ZDEV_LISTS.flatMap(kind => (zone[kind] || []).map(id => ({ id, kind })));
  for (const pin of doorPins) if (doorPinZoneIds(pin).includes(zone.id)) parts.push({ id: pin.sensor_entity || '', kind: 'doors', pin });
  parts.sort((a, b) => ZDEV_ORDER.indexOf(a.kind) - ZDEV_ORDER.indexOf(b.kind));
  const rows = new Map();
  for (const part of parts) {
    if (asked.has(part.id)) continue;   // "You decide" asks about it
    const entry = entries.get(part.id), device = haDevices.get(entry?.device_id), fromArea = inArea.has(part.id);
    part.name = part.pin?.name || haStates[part.id]?.attributes?.friendly_name || part.id.split('.').pop() || 'Door';
    const key = `${fromArea ? 'area' : 'hand'}|${device?.id || part.id || part.pin.id}`;
    if (!rows.has(key)) {
      const area = (_haRegistry.areas || []).find(a => a.area_id === (entry?.area_id || device?.area_id));
      rows.set(key, { key, fromArea, area: area?.name || '', deviceName: device?.name_by_user || device?.name || '', parts: [] });
    }
    rows.get(key).parts.push(part);
  }
  const rank = row => ZDEV_ORDER.indexOf(row.parts[0].kind);
  return [...rows.values()]
    .map(row => ({ ...row, name: (row.parts.length === 1 && row.parts[0].pin?.name) || row.deviceName || row.parts[0].name }))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
}

// What a new entity is added as. A switch can work a light or a siren, so that has to be chosen.
function zoneDeviceKind(id) {
  const domain = id.split('.')[0], deviceClass = String(haStates[id]?.attributes?.device_class || '').toLowerCase();
  if (domain === 'camera') return 'cameras';
  if (domain === 'light') return 'lights';
  if (domain === 'siren') return 'sirens';
  if (domain === 'switch') return '';
  return /^(binary_)?sensor$/.test(domain) && ZDEV_DOOR_CLASSES.has(deviceClass) ? 'doors' : 'sensors';
}

/* ── State and type, in words ── */
const _zdevGhosted = (zone, id) => (zone.ha_excluded_entities || []).includes(id);

function _zdevPartState(part) {
  const state = String(haStates[part.id]?.state || '').toLowerCase();
  if (!part.id) return { cls: '', text: 'No sensor' };
  if (!state || state === 'unavailable') return haConnected ? { cls: 'unavailable', text: 'Fault' } : { cls: '', text: '—' };
  const on = isEntityTriggered(part.id);
  const words = { doors: ['Open', 'Closed'], sensors: ['Detected', 'Clear'], lights: ['On', 'Off'], sirens: ['On', 'Off'] }[part.kind];
  const known = words && (on || ['off', 'closed', 'closing', 'locked', 'clear'].includes(state));
  return { cls: on ? (part.kind === 'lights' ? 'lit' : 'on') : 'off', text: known ? words[on ? 0 : 1] : state.charAt(0).toUpperCase() + state.slice(1) };
}

function zoneDeviceState(zone, parts) {
  const used = parts.filter(p => !_zdevGhosted(zone, p.id));
  if (!used.length) return { cls: '', text: 'Ignored' };
  const states = used.map(_zdevPartState), faults = states.filter(s => s.cls === 'unavailable').length;
  const main = states.find(s => s.cls === 'on') || states.find(s => s.cls === 'lit') || states.find(s => s.cls !== 'unavailable') || states[0];
  const more = [];
  if (faults && faults < states.length) more.push(`${faults} in fault`);
  if (used.length < parts.length) more.push(`${parts.length - used.length} ignored`);
  return { cls: main.cls, text: [main.text, ...more].join(', ') };
}

function _zdevType(part) {
  if (part.kind !== 'sensors' && part.kind !== 'doors') return ZDEV_KIND_NAMES[part.kind].toLowerCase();
  const deviceClass = haStates[part.id]?.attributes?.device_class;
  return deviceClass ? `${String(deviceClass).replace(/_/g, ' ')} sensor` : part.kind === 'doors' ? 'door sensor' : 'detection';
}
function _zdevWhat(row) {
  const types = [...new Set(row.parts.map(_zdevType))];
  const text = (types.length > 3 ? `${types.slice(0, 3).join(', ')} and ${types.length - 3} more` : types.join(', ')) + (row.fromArea || !row.area ? '' : `, from the ${row.area} area`);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// New states on the rows that are there, without touching what somebody is typing (refreshEntityStateDots).
function refreshZoneDeviceStates(container) {
  const zone = zones.find(z => z.id === selectedZoneId);
  const boxes = zone ? container.querySelectorAll('[data-zdev-state]') : [];
  if (!boxes.length) return;
  const rows = new Map(zoneDevices(zone).map(r => [r.key, r]));
  boxes.forEach(box => {
    const [key, part] = box.dataset.zdevState.split('#');
    const row = rows.get(key);
    const html = row && _zdevStateHtml(zone, part ? row.parts.filter((_, i) => String(i) === part) : row.parts);
    if (html && box.innerHTML !== html) box.innerHTML = html;
  });
}
function _zdevStateHtml(zone, parts) {
  const s = zoneDeviceState(zone, parts);
  return `<i class="zdev-dot ${s.cls}"></i>${escapeHtml(s.text)}`;
}

/* ── Markup ── */
const _zdevButton = (row, action, label, { part = '', tip = '', cls = '', name = '' } = {}) =>
  `<button type="button" class="zdev-btn ${cls}" data-zdev="${action}" data-key="${escapeHtml(row.key)}" data-part="${part}" title="${escapeHtml(tip)}"${name ? ` aria-label="${escapeHtml(name)}"` : ''}>${label}</button>`;
const _zdevSwitch = (row, on, name, part = '') => `<label class="zone-toggle-switch" title="${on ? 'Used. Turn off to ignore it' : 'Ignored. Turn on to use it'}">
    <input type="checkbox" data-zdev="use" data-key="${escapeHtml(row.key)}" data-part="${part}" ${on ? 'checked' : ''} aria-label="Use ${escapeHtml(name)}"><span class="zone-toggle-track"></span></label>`;

function _zdevPin(part) {
  if (part.kind === 'doors') return part.pin.x != null && part.pin.y != null ? part.pin : null;
  return { lights, sirens, cameras: cameraPins }[part.kind]?.find(p => p.entity_id === part.id) || null;
}
function _zdevMapButton(row, i) {
  const part = row.parts[i];
  if (part.kind === 'sensors') return '';
  const placed = !!_zdevPin(part);
  return _zdevButton(row, 'map', '📍', { part: i, cls: placed ? 'placed' : '', tip: placed ? 'On the map. Open its settings' : 'Place on the map', name: `${placed ? 'Map settings of' : 'Place on the map:'} ${part.name}` });
}

function _zdevCameraHtml(zone, id) {
  // The stored mapping itself: getCamLowRes() answers the high-res camera when this device always uses high resolution.
  const low = camLowResMap[id] || '', order = zone.camera_order?.[id];
  const off = low && localStorage.getItem('ow_cam_always_high_res') === 'true';
  return `<div class="zdev-fields"><label ${off ? 'title="Saved, but not used on this device: Settings > Cameras has Always use high resolution on"' : ''}>Low res${off ? ' (off here)' : ''}
      <input class="cam-low-res-input" data-high="${escapeHtml(id)}" type="text" value="${escapeHtml(low === id ? '' : low)}" placeholder="camera.entity_low (optional)" autocomplete="off"></label>
    <label class="short" title="Order in the camera grid among this zone's cameras: lower is further left. Numbers may repeat; empty goes last.">Order
      <input class="cam-grid-order" data-cam="${escapeHtml(id)}" type="number" step="1" inputmode="numeric" placeholder="—" value="${escapeHtml(order != null && order !== '' && Number.isFinite(Number(order)) ? String(order) : '')}"></label></div>`;
}

function _zdevPartHtml(zone, row, i) {
  const part = row.parts[i], many = row.parts.length > 1, ghosted = _zdevGhosted(zone, part.id);
  const links = part.pin ? doorPinZoneIds(part.pin).length : 0;
  const buttons = [
    part.pin ? _zdevButton(row, 'edit', 'Edit', { part: i, tip: 'Name, sensor, control and zones of this door or window' }) : '',
    links > 1 ? _zdevButton(row, 'links', `${links} zones`, { part: i, tip: 'Show the zones that use it' }) : '',
    part.pin && _zdevPin(part) ? '' : _zdevMapButton(row, i),   // Edit opens the same settings
    many && !row.fromArea ? _zdevButton(row, 'remove', '✕', { part: i, tip: 'Remove this part from the zone', name: `Remove ${part.name}` }) : '',
    many && (row.fromArea || ghosted) ? _zdevSwitch(row, !ghosted, part.name, i) : '',
  ].join('');
  return `<div class="zdev-part${ghosted ? ' ignored' : ''}"><div class="zdev-name">${many ? `<b>${escapeHtml(part.name)}</b>` : ''}<span class="zdev-id">${escapeHtml(part.id || 'No sensor chosen')}</span>
      ${many ? `<span data-zdev-state="${escapeHtml(row.key)}#${i}">${_zdevStateHtml(zone, [part])}</span>` : ''}</div>
    <div class="zdev-buttons">${buttons}</div>${part.kind === 'cameras' ? _zdevCameraHtml(zone, part.id) : ''}</div>`;
}

function _zdevRowHtml(zone, row, known) {
  const open = _zdevOpen.has(row.key), used = row.parts.some(p => !_zdevGhosted(zone, p.id));
  const mapped = row.parts.map((_, i) => _zdevMapButton(row, i)).filter(Boolean);
  return `<div class="zdev-row${used ? '' : ' ignored'}"><button type="button" class="zdev-name" data-zdev="open" data-key="${escapeHtml(row.key)}" aria-expanded="${open}">
      <b>${escapeHtml(row.name)}<i class="zdev-more" aria-hidden="true">${open ? '▾' : '▸'}</i></b><span><span data-zdev-state="${escapeHtml(row.key)}">${_zdevStateHtml(zone, row.parts)}</span> · ${escapeHtml(_zdevWhat(row))}</span></button>
    <div class="zdev-buttons">${mapped.length === 1 && !open ? mapped[0] : ''}
      ${known && (row.fromArea || !used) ? _zdevSwitch(row, used, row.name) : ''}
      ${known && !row.fromArea ? _zdevButton(row, 'remove', 'Remove', { tip: `Take it out of ${zone.name || 'this zone'}`, name: `Remove ${row.name}` }) : ''}</div>
    ${open ? `<div class="zdev-parts">${row.parts.map((_, i) => _zdevPartHtml(zone, row, i)).join('')}</div>` : ''}</div>`;
}

function zoneDevicesHtml(zone) {
  const known = !zone.ha_area_id || !!_haRegistry.loaded;   // until then nothing says which devices follow the area
  const rows = zoneDevices(zone), area = rows.filter(r => r.fromArea), hand = rows.filter(r => !r.fromArea);
  const areaName = (_haRegistry.areas || []).find(a => a.area_id === zone.ha_area_id)?.name || zone.ha_area_id;
  const section = (title, note, list) => `<h4>${escapeHtml(title)}</h4><p>${note}</p>${list.map(r => _zdevRowHtml(zone, r, known)).join('')}`;
  return `<div id="zoneDevices">
    ${zone.ha_area_id && known ? section(`From the ${areaName} area`, area.length ? 'Turn off the ones this zone should ignore.' : 'Nothing yet. New devices show under "You decide" first.', area) : ''}
    ${section(known ? zone.ha_area_id ? 'Added by you' : 'Devices' : 'Devices', known ? 'These stay until you remove them.' : 'Waiting for Home Assistant\'s list of devices.', hand)}
    <div class="zdev-add"><div class="zdev-add-row"><input type="text" id="zdevSearch" placeholder="Add a device" aria-label="Add a device: search by name or id" autocomplete="off">
      <select id="zdevAddAs" aria-label="Add as">${[['', 'As: automatic'], ...ZDEV_ORDER.map(k => [k, `As: ${ZDEV_KIND_NAMES[k].toLowerCase()}`])].map(([v, t]) => `<option value="${v}" ${v === _zdevAddAs ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div id="zdevResults" class="entity-search-results" style="display:none;"></div>
      <button type="button" class="zdev-btn" id="addDoorPinBtn">Place a door or window on the map</button></div>
    ${zoneMapLightHtml(zone)}</div>`;
}

/* ── Changes ── */
function _zdevSaved(zone) {
  saveZone(zone);
  subscribeHAEntities();
  renderZones();
  renderZonesEditorStable(true);
}

function _zdevUse(zone, parts, on) {
  const ids = parts.map(p => p.id).filter(Boolean);
  const others = (zone.ha_excluded_entities || []).filter(id => !ids.includes(id));
  zone.ha_excluded_entities = on ? others : [...others, ...ids];
  _zdevSaved(zone);
}

async function _zdevRemove(zone, parts) {
  const lost = parts.filter(p => p.pin && doorPinZoneIds(p.pin).length < 2 && _zdevPin(p));
  if (lost.length && !confirm(`Remove ${lost.map(p => p.name).join(', ')}? No other zone uses it, so its place on the map goes too.`)) return;
  for (const { pin } of parts.filter(p => p.pin)) {
    const others = doorPinZoneIds(pin).filter(id => id !== zone.id);   // a door that other zones use only leaves this one
    if (others.length) { pin.zone_ids = others; pin.zone_id = others[0]; await saveDoorPin(pin); } else await deleteDoorPin(pin.id);
  }
  for (const part of parts.filter(p => !p.pin)) zone[part.kind] = (zone[part.kind] || []).filter(id => id !== part.id);
  zone.ha_excluded_entities = (zone.ha_excluded_entities || []).filter(id => !parts.some(p => p.id === id));
  _zdevSaved(zone);
}

function _zdevAdd(zone, id) {
  id = String(id || '').trim().toLowerCase();
  if (!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(id)) { showToast('Choose a device from the list, or type its full id', 'warn'); return; }
  const kind = _zdevAddAs || zoneDeviceKind(id);
  if (!kind) { showToast('A switch can be a light or a siren. Choose which under "As", then add it again', 'warn'); document.getElementById('zdevAddAs')?.focus(); return; }
  if (kind === 'doors') {
    const pin = doorPins.find(p => p.sensor_entity === id);   // a door has one pin, used by one or more zones
    if (pin) { if (!doorPinZoneIds(pin).includes(zone.id)) { pin.zone_ids = [...doorPinZoneIds(pin), zone.id]; saveDoorPin(pin); } }
    else {
      const added = { id: 'door_' + Date.now(), name: haStates[id]?.attributes?.friendly_name || id.split('.').pop().replace(/_/g, ' '), sensor_entity: id, control_entity: null,
        zone_id: zone.id, floor_id: zone.floor_id || activeFloorId || null, x: null, y: null, rotation: 0 };
      doorPins.push(added);
      saveDoorPin(added);
    }
  } else if (!(zone[kind] || []).includes(id)) zone[kind] = [...(zone[kind] || []), id];
  zone.ha_excluded_entities = (zone.ha_excluded_entities || []).filter(x => x !== id);
  if (kind === 'sensors' && !haStates[id] && haConnected) fetchSingleEntityState(id);
  _zdevAddAs = '';
  const input = document.getElementById('zdevSearch');
  if (input) input.value = '';
  _zdevSaved(zone);
}

// Click the map to place something: one of the zone's devices, or a door without a sensor yet (part: null).
function _zdevPlace(zone, part) {
  const type = { cameras: 'camera', lights: 'light', sirens: 'siren' }[part?.kind] || 'door';
  if (type !== 'door' && _zdevPin(part)) { selectPin(type, _zdevPin(part).id); renderZones(); renderZonesEditor(true); return; }
  if (part?.pin && _zdevPin(part)) { selectPin('door', part.pin.id); renderZones(); renderZonesEditor(true); return; }
  placingPinType = type;
  placingEntityId = part?.id || '';
  placingZoneId = part?.pin?.zone_id || zone.id;
  if (part?.pin) _placingExistingPinId = part.pin.id;   // move this one, do not make another
  activePinId = null; activePinType = null;
  document.querySelectorAll('#zonesSvg, .fp-svg').forEach(s => { s.style.cursor = 'crosshair'; });
  showToast(`Click the map to place ${part?.name || 'the door or window'}`, 'info');
}

/* ── Wiring ── */
function _zdevSearch(zone, box, query) {
  query = query.trim().toLowerCase();
  if (!query) { box.style.display = 'none'; box.innerHTML = ''; return; }
  const here = new Set([...ZDEV_LISTS.flatMap(k => zone[k] || []), ...doorPins.filter(p => doorPinZoneIds(p).includes(zone.id)).map(p => p.sensor_entity)]);
  const hits = Object.keys(haStates).filter(id => !/^(switch|binary_sensor)\.overwatch_|^camera\.overwatch_alert_/.test(id) && !here.has(id)
    && `${id} ${haStates[id]?.attributes?.friendly_name || ''}`.toLowerCase().includes(query))
    .sort((a, b) => /^(binary_sensor|camera|light|siren)\./.test(b) - /^(binary_sensor|camera|light|siren)\./.test(a)).slice(0, 25);
  box.innerHTML = hits.map(id => {
    const kind = _zdevAddAs || zoneDeviceKind(id);
    return `<div class="entity-search-result" data-entity-id="${escapeHtml(id)}"><b>${escapeHtml(haStates[id]?.attributes?.friendly_name || id)}</b>
      <span class="entity-search-state">${escapeHtml(kind ? ZDEV_KIND_NAMES[kind] : 'Switch: choose light or siren first')} · ${escapeHtml(id)}</span></div>`;
  }).join('') || '<div class="entity-search-result"><span class="entity-search-state">Nothing found that is not in this zone already</span></div>';
  box.style.display = 'block';
}

function zedBindDevices(zone) {
  const root = document.getElementById('zoneDevices');
  if (!root) return;
  const partsOf = el => {
    const row = zoneDevices(zone).find(r => r.key === el.dataset.key);
    return !row ? [] : el.dataset.part === '' || el.dataset.part === undefined ? row.parts : [row.parts[Number(el.dataset.part)]].filter(Boolean);
  };
  root.addEventListener('click', e => {
    const button = e.target.closest('button[data-zdev]');
    if (!button) return;
    e.stopPropagation();
    const action = button.dataset.zdev, parts = partsOf(button);
    if (action === 'open') {
      if (!_zdevOpen.delete(button.dataset.key)) _zdevOpen.add(button.dataset.key);
      renderZonesEditorStable(true);
    } else if (!parts.length) renderZonesEditorStable(true);   // it is gone since this was drawn
    else if (action === 'remove') _zdevRemove(zone, parts);
    else if (action === 'map') _zdevPlace(zone, parts[0]);
    else if (action === 'edit') { selectPin('door', parts[0].pin.id); renderZones(); renderZonesEditor(true); }
    else if (action === 'links') openDoorLinksPopover(parts[0].pin.id, button);
  });
  root.querySelectorAll('input[data-zdev=use]').forEach(box => { box.onchange = () => _zdevUse(zone, partsOf(box), box.checked); });
  document.getElementById('addDoorPinBtn').onclick = () => _zdevPlace(zone, null);

  root.querySelectorAll('.cam-low-res-input').forEach(bindCamLowResLookup);
  // Camera grid order within this zone (#109): saved on change, not per keystroke.
  root.querySelectorAll('.cam-grid-order').forEach(box => {
    box.onchange = () => {
      zone.camera_order = { ...(zone.camera_order || {}) };
      if (box.value.trim() === '' || !Number.isFinite(Number(box.value))) delete zone.camera_order[box.dataset.cam];
      else zone.camera_order[box.dataset.cam] = Number(box.value);
      saveZone(zone);
    };
  });
  bindZoneMapLight(zone);

  const input = document.getElementById('zdevSearch'), results = document.getElementById('zdevResults');
  let wait = null;
  input.oninput = () => { clearTimeout(wait); wait = setTimeout(() => _zdevSearch(zone, results, input.value), 120); };
  input.onfocus = () => { if (input.value.trim()) _zdevSearch(zone, results, input.value); };
  input.onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Escape') { input.value = ''; _zdevSearch(zone, results, ''); }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    clearTimeout(wait);
    _zdevSearch(zone, results, input.value);
    _zdevAdd(zone, results.querySelector('[data-entity-id]')?.dataset.entityId || input.value);
  };
  document.getElementById('zdevAddAs').onchange = e => { _zdevAddAs = e.target.value; _zdevSearch(zone, results, input.value); };
  results.onclick = e => { const hit = e.target.closest('[data-entity-id]'); if (hit) _zdevAdd(zone, hit.dataset.entityId); };
}
