/* HA Overwatch: the devices of a zone, as one list in the Zone Editor (D-070).
 * One row for each Home Assistant device, under a heading for its kind and with that kind's icon: a camera with its detections is a camera.
 *   From the area   follows the zone's HA area. A switch says whether the zone uses the device or ignores (ghosts) it.
 *   Added by you    added by hand, or no longer in the area. Stays until it is removed.
 * A row opens to show its parts (D-080): video channels, doors, lights and sirens as lines, sensors as small buttons, entity ids on
 * request. What waits to be added is in "You decide" above the list (features/device-inbox/). Classic script: functions are
 * global. Names come from Home Assistant, so everything goes through escapeHtml. */

const ZDEV_LISTS = ['sensors', 'cameras', 'lights', 'sirens'];
const ZDEV_ORDER = ['cameras', 'doors', 'sensors', 'lights', 'sirens'];   // of the rows, and of the parts in a row: the first part says what the device is
const ZDEV_DOOR_CLASSES = new Set(['door', 'window', 'garage_door', 'opening', 'gate', 'lock', 'awning', 'blind', 'curtain', 'damper', 'shutter', 'shade']);
const ZDEV_KIND_NAMES = { sensors: 'Sensor', cameras: 'Camera', lights: 'Light', sirens: 'Siren', doors: 'Door or window' };
const ZDEV_TITLES = { cameras: 'Cameras', doors: 'Doors and windows', sensors: 'Motion and other sensors', lights: 'Lights', sirens: 'Sirens', status: 'Device status' };
const ZDEV_ROWS = [...ZDEV_ORDER, 'status'];   // the headings. status: a device with nothing but sensors about itself (D-088)
const _zdevStatusWords = part => part.kind === 'sensors' ? owStatusWords(haStates[part.id]) : undefined;   // core/ow-device-status.js
const ZDEV_ICONS = {   // paths in a 24 x 24 box
  cameras: 'M3 7h12v10H3zM15 11l6-3v8l-6-3', doors: 'M6 21V3h12v18M3 21h18M14 12h.01', lights: 'M9 18h6M10 21h4M8.5 15a6 6 0 1 1 7 0z',
  sensors: 'M12 12h.01M8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7M5.6 18.4a9 9 0 0 1 0-12.8M18.4 5.6a9 9 0 0 1 0 12.8', sirens: 'M7 17v-5a5 5 0 0 1 10 0v5M4 21h16v-4H4zM12 3V2M4.5 6l-1-1M19.5 6l1-1',
  status: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01',
  pin: 'M12 22s7-7.2 7-12.5a7 7 0 0 0-14 0C5 14.8 12 22 12 22zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5', used: 'M5 12.5l4.5 4.5L19 7.5', off: 'M6 6l12 12M18 6L6 18', open: 'M6 9l6 6 6-6', closed: 'M9 6l6 6-6 6',
};
const _zdevOpen = new Set();   // rows with their parts shown, kept through a redraw
const _zdevIds = new Set();    // rows with their entity ids shown
const _zdevOtherLow = new Set();   // cameras whose low-res version is being searched for among all cameras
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
  parts.sort((a, b) => ZDEV_ORDER.indexOf(a.kind) - ZDEV_ORDER.indexOf(b.kind) || !!_zdevStatusWords(a) - !!_zdevStatusWords(b));   // a motion sensor speaks for its device before its battery
  const rows = new Map();
  const listed = new Set();
  for (const part of parts) {
    if (asked.has(part.id)) continue;   // "You decide" asks about it
    const entry = entries.get(part.id), merge = cameraMerges.ofDevice(entry?.device_id);
    if (merge) {   // one row for all copies, with each detection once (D-091)
      part.ids = cameraMerges.sensorsOf(part.id);
      if (listed.has(part.ids[0])) continue;
      listed.add(part.id = part.ids[0]);
      part.label = (merge.sensors.find(g => g.ids[0] === part.id) || cameraMerges.ofCamera(part.id)?.view)?.label;
    }
    const device = merge ? { id: `merge:${merge.id}`, name: merge.name } : haDevices.get(entry?.device_id);
    const fromArea = merge ? merge.copies.some(c => haDevices.get(c.device)?.area_id === zone.ha_area_id && zone.ha_area_id) || part.ids.some(id => inArea.has(id)) : inArea.has(part.id);
    part.name = part.pin?.name || haStates[part.id]?.attributes?.friendly_name || part.id.split('.').pop() || 'Door';
    const key = `${fromArea ? 'area' : 'hand'}|${device?.id || part.id || part.pin.id}`;
    if (!rows.has(key)) {
      const area = (_haRegistry.areas || []).find(a => a.area_id === (entry?.area_id || device?.area_id));
      rows.set(key, { key, fromArea, area: area?.name || '', device, deviceName: device?.name_by_user || device?.name || '', parts: [], ...(merge && { merge }) });
    }
    rows.get(key).parts.push(part);
  }
  const rank = row => ZDEV_ROWS.indexOf(row.kind);
  return [...rows.values()]
    .map(row => ({ ...row, kind: row.parts.every(_zdevStatusWords) ? 'status' : row.parts[0].kind, name: (row.parts.length === 1 && row.parts[0].pin?.name) || row.deviceName || row.parts[0].name }))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
}

/* ── Where a camera comes from (D-087) ──
 * A camera can be in Home Assistant more than once, by its own integration and by a recorder's, often with one name. */
function _zdevPlatform(row) {
  const id = row.parts.find(p => p.kind === 'cameras')?.id;
  return (id && (_haRegistry.entities || []).find(e => e.entity_id === id)?.platform) || '';
}
function zoneDeviceSource(row) {
  if (row.merge) return [...new Set(row.merge.copies.filter(c => c.used).map(c => c.source))].join(' and ');
  return cameraSource(_zdevPlatform(row));   // core/ow-camera-source.js
}
// The other rows that are the same camera. Only from another integration: the channels of one recorder can share its serial number.
function zoneDeviceTwins(rows, row) {
  const mine = cameraHardware(row.device), from = _zdevPlatform(row);
  if (!from || !mine.length) return [];
  return rows.filter(r => r !== row && _zdevPlatform(r) && _zdevPlatform(r) !== from && cameraHardware(r.device).some(v => mine.includes(v)));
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

// A part's name without its device's: "Driveway camera Person detected" is "Person" on the driveway camera.
function zoneDevicePartName(row, part) {
  if (part.label) return part.label;
  const words = part.name.split(/\s+/), device = row.deviceName.toLowerCase().split(/\s+/);
  let n = 0;
  while (n < words.length && words[n].toLowerCase() === device[n]) n++;
  const left = words.slice(n).join(' ').replace(/^[-–:\s]+/, '').replace(/\s*\b(detected|detection)$/i, '');
  if (!left) return part.kind === 'cameras' ? 'Main channel' : part.name;
  return left.charAt(0).toUpperCase() + left.slice(1);
}

/* ── State, in words ── */
const _zdevGhosted = (zone, id) => (zone.ha_excluded_entities || []).includes(id);

function _zdevPartState(part) {
  const id = part.kind === 'cameras' ? cameraMerges.working(part.id) : cameraMerges.speaker(part.id);
  const state = String(haStates[id]?.state || '').toLowerCase();
  if (!part.id) return { cls: '', text: 'No sensor' };
  if (!state || state === 'unavailable') return haConnected ? { cls: 'unavailable', text: 'Fault' } : { cls: '', text: '—' };
  const on = isEntityTriggered(id);
  const status = _zdevStatusWords(part);
  if (status && ['on', 'off'].includes(state)) return { cls: 'off', text: status[on ? 0 : 1] };   // no red dot: nothing is detected
  const words = { doors: ['Open', 'Closed'], sensors: ['Detecting', 'Clear'], lights: ['On', 'Off'], sirens: ['Sounding', 'Silent'] }[part.kind];
  const known = words && (on || ['off', 'closed', 'closing', 'locked', 'clear'].includes(state));
  return { cls: on ? (part.kind === 'lights' ? 'lit' : 'on') : 'off', text: known ? words[on ? 0 : 1] : state.charAt(0).toUpperCase() + state.slice(1) };
}

// The state of a device: what it is first (a door open, a camera recording), then what it detects, and what is wrong or off.
function zoneDeviceState(zone, row) {
  const used = row.parts.filter(p => !_zdevGhosted(zone, p.id));
  if (!used.length) return { cls: '', text: 'Ignored' };
  const states = used.map(part => ({ part, ..._zdevPartState(part) }));
  const same = states.filter(s => s.part.kind === used[0].kind), active = s => s.cls === 'on' || s.cls === 'lit';
  const lead = same.find(active) || same.find(s => s.cls !== 'unavailable') || same[0];
  const now = states.filter(s => s.cls === 'on' && s.part.kind === 'sensors').map(s => zoneDevicePartName(row, s.part));
  const more = [], faults = states.filter(s => s.cls === 'unavailable' && s !== lead).length, sensors = row.parts.filter(p => p.kind === 'sensors');
  if (now.length && row.parts.length > 1) more.push(`Detecting: ${now.slice(0, 2).join(' and ')}${now.length > 2 ? ` and ${now.length - 2} more` : ''}`);
  if (faults) more.push(`${faults} in fault`);
  const ignored = row.parts.length - used.length, off = sensors.filter(p => _zdevGhosted(zone, p.id)).length;
  if (row.kind === 'cameras' && off) more.push(`${sensors.length - off} of ${sensors.length} detections used`);
  else if (row.kind === 'cameras' && sensors.length && !more.length) more.push(`${sensors.length} detection${sensors.length === 1 ? '' : 's'}`);
  else if (ignored) more.push(`${ignored} ignored`);
  const text = lead.part.kind === 'sensors' && more.length && now.length ? more : [lead.text, ...more];
  return { cls: now.length ? 'on' : lead.cls, text: text.join(', ') };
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
    const html = !row ? null : !part ? _zdevStateHtml(zone, row) : part[0] === 'c' ? cameraCopyStateHtml(row.merge?.copies[part.slice(1)]) : row.parts[part] ? _zdevPartStateHtml(zone, row.parts[part], box.dataset.brief === '1') : null;
    if (html !== null && box.innerHTML !== html) box.innerHTML = html;
  });
}
// A dot only for what stands out: on, lit or in fault.
const _zdevDot = cls => cls && cls !== 'off' ? `<i class="zdev-dot ${cls}"></i>` : '';
function _zdevStateHtml(zone, row) {
  const s = zoneDeviceState(zone, row);
  return _zdevDot(s.cls) + escapeHtml(s.text) + (row.merge ? cameraTakeoverHtml(row.merge) : '');
}
// brief: on a small button, where only a detection going on now and a fault are shown.
function _zdevPartStateHtml(zone, part, brief) {
  if (_zdevGhosted(zone, part.id)) return brief ? '' : 'Ignored';
  const s = _zdevPartState(part);
  if (!brief) return _zdevDot(s.cls) + escapeHtml(s.text);
  return s.cls === 'on' ? _zdevDot('on') : s.cls === 'unavailable' ? `${_zdevDot(s.cls)}Fault` : '';
}

/* ── Markup ── */
const _zdevIcon = name => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${ZDEV_ICONS[name]}"/></svg>`;
const _zdevButton = (row, action, label, { part = '', tip = '', cls = '', name = '' } = {}) =>
  `<button type="button" class="zdev-btn ${cls}" data-zdev="${action}" data-key="${escapeHtml(row.key)}" data-part="${part}" title="${escapeHtml(tip)}"${name ? ` aria-label="${escapeHtml(name)}"` : ''}>${label}</button>`;
const _zdevSwitch = (row, on, name, part = '') => `<label class="zone-toggle-switch" title="${on ? 'Used. Turn off to ignore it' : 'Ignored. Turn on to use it'}">
    <input type="checkbox" data-zdev="use" data-key="${escapeHtml(row.key)}" data-part="${part}" ${on ? 'checked' : ''} aria-label="Use ${escapeHtml(name)}"><span class="zone-toggle-track"></span></label>`;

function _zdevPin(part) {
  if (part.kind === 'doors') return part.pin.x != null && part.pin.y != null ? part.pin : null;
  const view = id => part.kind === 'cameras' && cameraMerges.ofCamera(id)?.view.camera || id;   // placed as another copy of it
  return { lights, sirens, cameras: cameraPins }[part.kind]?.find(p => view(p.entity_id) === part.id) || null;
}
function _zdevMapButton(row, i) {
  const part = row.parts[i];
  if (part.kind === 'sensors') return '';
  const placed = !!_zdevPin(part);
  return _zdevButton(row, 'map', _zdevIcon('pin'), { part: i, cls: placed ? 'icon placed' : 'icon', tip: placed ? 'On the map. Open its settings' : 'Place on the map', name: `${placed ? 'Map settings of' : 'Place on the map:'} ${part.name}` });
}

function _zdevCameraHtml(zone, row, id) {
  // The stored mapping itself: getCamLowRes() answers the high-res camera when this device always uses high resolution.
  const stored = camLowResMap[id] || '', low = stored === id ? '' : stored, order = zone.camera_order?.[id];
  const off = low && localStorage.getItem('ow_cam_always_high_res') === 'true';
  const channels = row.merge ? cameraMergeLows(row.merge) : row.parts.filter(p => p.kind === 'cameras' && p.id !== id).map(p => [p.id, zoneDevicePartName(row, p)]);
  if (low && !channels.some(([c]) => c === low)) channels.push([low, haStates[low]?.attributes?.friendly_name || low]);
  const other = _zdevOtherLow.has(id);
  return `<div class="zdev-fields"><label ${off ? 'title="Saved, but not used on this device: Settings > Cameras has Always use high resolution on"' : ''}>Low resolution version${off ? ' (off here)' : ''}
      ${other ? `<input class="cam-low-res-input" data-high="${escapeHtml(id)}" type="text" value="${escapeHtml(low)}" placeholder="Search cameras" autocomplete="off">`
    : `<select class="cam-low-res-pick" data-high="${escapeHtml(id)}">${[['', 'None'], ...channels, ['other', 'Another camera…']].map(([v, t]) => `<option value="${escapeHtml(v)}" ${v === low ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}</select>`}</label>
    <label class="short" title="Order in the camera grid among this zone's cameras: lower is further left. Numbers may repeat; empty goes last.">Order
      <input class="cam-grid-order" data-cam="${escapeHtml(id)}" type="number" step="1" inputmode="numeric" placeholder="—" value="${escapeHtml(order != null && order !== '' && Number.isFinite(Number(order)) ? String(order) : '')}"></label></div>`;
}

// A camera, door, light or siren of a device, as a line.
function _zdevLineHtml(zone, row, i) {
  const part = row.parts[i], many = row.parts.length > 1, ghosted = _zdevGhosted(zone, part.id), name = zoneDevicePartName(row, part);
  const links = part.pin ? doorPinZoneIds(part.pin).length : 0;
  const isLowRes = row.parts.some(p => p.kind === 'cameras' && p.id !== part.id && camLowResMap[p.id] === part.id);   // it is chosen on the other one
  return `<div class="zdev-line${ghosted ? ' ignored' : ''}"><div class="zdev-name"><b>${escapeHtml(name)}</b><span data-zdev-state="${escapeHtml(row.key)}#${i}">${_zdevPartStateHtml(zone, part)}</span></div>
    <div class="zdev-buttons">${part.pin ? _zdevButton(row, 'edit', 'Edit', { part: i, tip: 'Name, sensor, control and zones of this door or window' }) : ''}
      ${links > 1 ? _zdevButton(row, 'links', `${links} zones`, { part: i, tip: 'Show the zones that use it' }) : ''}
      ${part.pin && _zdevPin(part) ? '' : _zdevMapButton(row, i)}
      ${many && !row.fromArea ? _zdevButton(row, 'remove', '✕', { part: i, tip: 'Remove this part from the zone', name: `Remove ${name}` }) : ''}
      ${many && (row.fromArea || ghosted) ? _zdevSwitch(row, !ghosted, name, i) : ''}</div>
    ${part.kind === 'cameras' && !isLowRes ? _zdevCameraHtml(zone, row, part.id) : ''}</div>`;
}

// The sensors of a device, as small buttons. From the area a tap ignores one or uses it again. One added by hand is removed:
// ignoring it would also ignore it in the zone it comes from.
function _zdevSensorsHtml(zone, row) {
  const sensors = row.parts.map((part, i) => ({ part, i, name: zoneDevicePartName(row, part), used: !_zdevGhosted(zone, part.id) })).filter(s => s.part.kind === 'sensors');
  if (!sensors.length || row.parts.length < 2) return '';
  const used = sensors.filter(s => s.used).length, all = used === sensors.length;
  const chip = ({ i, name, used: on }) => {
    const [action, tip] = !on ? ['on', 'Ignored. Tap to use it'] : row.fromArea ? ['off', 'Used. Tap to ignore it'] : ['remove', 'Tap to remove it from the zone'];
    return `<button type="button" class="zdev-chip${on ? '' : ' ignored'}" data-zdev="${action}" data-key="${escapeHtml(row.key)}" data-part="${i}" title="${tip}" ${action === 'remove' ? `aria-label="Remove ${escapeHtml(name)}"` : `aria-pressed="${on}"`}>${
      _zdevIcon(action === 'off' ? 'used' : 'off')}${escapeHtml(name)}<span data-zdev-state="${escapeHtml(row.key)}#${i}" data-brief="1">${_zdevPartStateHtml(zone, row.parts[i], true)}</span></button>`;
  };
  return `<section><div class="zdev-head"><h6>${row.kind === 'cameras' ? 'Detections' : 'Sensors'}: ${all ? 'all used' : `${used} of ${sensors.length} used`}</h6>
    ${row.fromArea && sensors.length > 1 ? _zdevButton(row, all ? 'off' : 'on', all ? 'Ignore all' : 'Use all', { part: 'sensors', cls: 'link' }) : ''}</div>
    <div class="zdev-chips">${sensors.map(chip).join('')}</div></section>`;
}

function _zdevBodyHtml(zone, row) {
  const kinds = [...new Set(row.parts.map(p => p.kind))], ids = _zdevIds.has(row.key);
  const lines = kinds.filter(k => k !== 'sensors').map(kind => `<section>${kinds.length > 1 ? `<h6>${kind === 'cameras' ? 'Video' : ZDEV_TITLES[kind]}</h6>` : ''}${
    row.parts.map((p, i) => p.kind === kind ? _zdevLineHtml(zone, row, i) : '').join('')}</section>`).join('');
  return `<div class="zdev-body">${lines}${_zdevSensorsHtml(zone, row)}${row.merge ? cameraMergeSettingsHtml(row) : row.kind === 'cameras' ? `<section>${cameraLinkHtml(row)}</section>` : ''}
    <section>${_zdevButton(row, 'ids', ids ? 'Hide entity IDs' : 'Show entity IDs', { cls: 'link' })}
      ${ids ? row.parts.flatMap(p => p.ids || [p.id]).map(id => `<div class="zdev-id">${escapeHtml(id || 'No sensor chosen')}</div>`).join('') : ''}</section></div>`;
}

function _zdevRowHtml(zone, row, known, rows) {
  const source = zoneDeviceSource(row), twins = zoneDeviceTwins(rows, row).map(t => `${t.name} (${zoneDeviceSource(t)})`);
  const opens = row.parts.length > 1 || row.kind === 'cameras' || row.kind === 'doors', open = opens && _zdevOpen.has(row.key);
  const used = row.parts.some(p => !_zdevGhosted(zone, p.id)), mapped = row.parts.map((_, i) => _zdevMapButton(row, i)).filter(Boolean);
  const face = `<span class="zdev-tile ${row.kind}">${_zdevIcon(row.kind)}</span><span class="zdev-name"><b>${escapeHtml(row.name)}</b>
      <span>${source ? `${escapeHtml(source)} · ` : ''}<span data-zdev-state="${escapeHtml(row.key)}">${_zdevStateHtml(zone, row)}</span>${row.fromArea || !row.area ? '' : ` · from the ${escapeHtml(row.area)} area`}</span>${twins.length ? `<span class="zdev-twin">Same camera as ${escapeHtml(twins.join(', '))}</span>` : ''}</span>`;
  return `<div class="zdev-row${used ? '' : ' ignored'}${open ? ' open' : ''}"><div class="zdev-top">
    ${opens ? `<button type="button" class="zdev-face" data-zdev="open" data-key="${escapeHtml(row.key)}" aria-expanded="${open}">${face}${_zdevIcon(open ? 'open' : 'closed')}</button>`
    : `<div class="zdev-face" title="${escapeHtml(row.parts[0].id)}">${face}</div>`}
    <div class="zdev-buttons">${mapped.length === 1 && !open ? mapped[0] : ''}
      ${known && (row.fromArea || !used) ? _zdevSwitch(row, used, row.name) : ''}
      ${known && !row.fromArea ? _zdevButton(row, 'remove', 'Remove', { tip: `Take it out of ${zone.name || 'this zone'}`, name: `Remove ${row.name}` }) : ''}</div></div>
    ${open ? _zdevBodyHtml(zone, row) : ''}</div>`;
}

function zoneDevicesHtml(zone) {
  const known = !zone.ha_area_id || !!_haRegistry.loaded;   // until then nothing says which devices follow the area
  const rows = zoneDevices(zone), area = rows.filter(r => r.fromArea), hand = rows.filter(r => !r.fromArea);
  const areaName = (_haRegistry.areas || []).find(a => a.area_id === zone.ha_area_id)?.name || zone.ha_area_id;
  // A few devices added by hand need no headings: their icons say what they are.
  const section = (title, note, list) => `<h4>${escapeHtml(title)}</h4><p>${note}</p>${ZDEV_ROWS.map(kind => {
    const mine = list.filter(r => r.kind === kind);
    return mine.length ? `${list === hand && list.length < 5 && kind !== 'status' ? '' : `<h5>${ZDEV_TITLES[kind]} (${mine.length})</h5>`}${kind === 'status' ? '<p>About the device itself. These never light the zone or trigger an alarm.</p>' : ''}${mine.map(r => _zdevRowHtml(zone, r, known, rows)).join('')}` : '';
  }).join('')}`;
  return `<div id="zoneDevices">
    ${zone.ha_area_id && known ? section(`From the ${areaName} area`, area.length ? 'Turn off the ones this zone should ignore. Tap a device to see its parts.' : 'Nothing yet. New devices show under "You decide" first.', area) : ''}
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
  const ids = parts.flatMap(p => p.ids || p.id).filter(Boolean);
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
  for (const part of parts.filter(p => !p.pin)) zone[part.kind] = (zone[part.kind] || []).filter(id => !(part.ids || [part.id]).includes(id));
  zone.ha_excluded_entities = (zone.ha_excluded_entities || []).filter(id => !parts.some(p => (p.ids || [p.id]).includes(id)));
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
  if (zedIsPhone()) { renderZones(); renderZonesEditorStable(true); return; }   // its bar says so
  showToast(`${_zedTouchScreen() ? 'Tap' : 'Click'} the map to place ${part?.name || 'the door or window'}`, 'info');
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
    return !row ? [] : !el.dataset.part ? row.parts : el.dataset.part === 'sensors' ? row.parts.filter(p => p.kind === 'sensors') : [row.parts[Number(el.dataset.part)]].filter(Boolean);
  };
  root.addEventListener('click', e => {
    const button = e.target.closest('button[data-zdev]');
    if (!button) return;
    e.stopPropagation();
    const action = button.dataset.zdev, parts = partsOf(button);
    if (action === 'open') {
      _zdevOtherLow.clear();
      if (!_zdevOpen.delete(button.dataset.key)) _zdevOpen.add(button.dataset.key);
      renderZonesEditorStable(true);
    } else if (action === 'ids') {
      if (!_zdevIds.delete(button.dataset.key)) _zdevIds.add(button.dataset.key);
      renderZonesEditorStable(true);
    } else if (!parts.length) renderZonesEditorStable(true);   // it is gone since this was drawn
    else if (action === 'on' || action === 'off') _zdevUse(zone, parts, action === 'on');
    else if (action === 'remove') _zdevRemove(zone, parts);
    else if (action === 'map') _zdevPlace(zone, parts[0]);
    else if (action === 'edit') { selectPin('door', parts[0].pin.id); renderZones(); renderZonesEditor(true); }
    else if (action === 'links') openDoorLinksPopover(parts[0].pin.id, button);
  });
  root.querySelectorAll('input[data-zdev=use]').forEach(box => { box.onchange = () => _zdevUse(zone, partsOf(box), box.checked); });
  document.getElementById('addDoorPinBtn').onclick = () => _zdevPlace(zone, null);

  root.querySelectorAll('.cam-low-res-input').forEach(bindCamLowResLookup);
  root.querySelectorAll('.cam-low-res-pick').forEach(box => {
    box.onchange = () => {
      const id = box.dataset.high;
      if (box.value === 'other') _zdevOtherLow.add(id);
      else {
        if (box.value) camLowResMap[id] = box.value; else delete camLowResMap[id];
        saveCamLowResMap();
      }
      renderZonesEditorStable(true);
      if (box.value === 'other') root.ownerDocument.querySelector(`.cam-low-res-input[data-high="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    };
  });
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
