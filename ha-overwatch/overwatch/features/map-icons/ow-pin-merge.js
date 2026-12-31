/* HA Overwatch: merging map icons that touch (D-061).
 * Classic script sharing globals; load before modules/ow-pins.js.
 * Sizes here are screen pixels; the map's own coordinates are divided by the zoom scale. */
const PIN_MERGE_PX = 36;  // icons of one kind in one zone closer than this become one
const PIN_TOUCH_PX = 28;  // icons of one kind in different zones merge only when they really touch

// items: [{ type, pin, zone }] of one floor. Returns [{ type, pins, x, y }]; a lone icon keeps its place.
// Icons are joined by how far apart they are on screen, one pair at a time, so zooming out only ever joins
// groups and zooming in only splits them (D-117). A group stands on one of its own icons, the one in the
// middle of the others, so it never lands where none of them is; once every icon of that kind in the zone has
// joined, it goes where the Zone Editor put it, if it did.
function owMergePins(items, scale) {
  const zoneOf = it => it.zone?.id || '';
  const total = new Map(), key = it => `${it.type}|${zoneOf(it)}`;
  items.forEach(it => total.set(key(it), (total.get(key(it)) || 0) + 1));
  // Union-find over the icons; a pair joins when it is close enough for its case.
  const up = items.map((_, i) => i), root = i => (up[i] === i ? i : (up[i] = root(up[i])));
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const a = items[i], b = items[j];
    if (a.type !== b.type) continue;
    const px = zoneOf(a) === zoneOf(b) ? PIN_MERGE_PX : PIN_TOUCH_PX;
    if (Math.hypot(a.pin.x - b.pin.x, a.pin.y - b.pin.y) * scale < px) up[root(i)] = root(j);
  }
  const groups = new Map();
  items.forEach((it, i) => { const r = root(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(it); });
  return [...groups.values()].map(members => {
    const first = members[0];
    const whole = members.length > 1 && first.zone && members.every(m => m.zone === first.zone) && members.length === total.get(key(first));
    const at = (whole && owIconSpot(first.zone, first.type)) || owMiddleIcon(members.map(m => m.pin));
    return { type: first.type, pins: members.map(m => m.pin), x: at.x, y: at.y };
  });
}

// The icon with the least way to all the others: where a group of them stands. Ties go to the first.
function owMiddleIcon(pins) {
  let best = pins[0], least = Infinity;
  pins.forEach(p => {
    const sum = pins.reduce((s, q) => s + Math.hypot(p.x - q.x, p.y - q.y), 0);
    if (sum < least - 1e-9) { least = sum; best = p; }
  });
  return { x: best.x, y: best.y };
}

// Where the Zone Editor put the merged icon of one kind in a zone, if it did.
function owIconSpot(zone, type) {
  const s = zone?.icon_spots?.[type];
  return s && Number.isFinite(s.x) && Number.isFinite(s.y) ? s : null;
}

/* ─── MERGED ICON ─────────────────────────────────────────── */
const owPinName = pin => haStates[pin.entity_id]?.attributes?.friendly_name || pin.name || pin.entity_id || 'Unnamed';
const owPinIsOn = pin => {
  const state = haStates[pin.entity_id]?.state;
  return state === 'on' || (state === 'unknown' && !!pin._localOn);
};

// One entry for each light the icons stand for (an icon can stand for a whole zone, D-062).
const owStandIns = (pins, stands) => [...new Set(pins.flatMap(p => stands?.get(p) || [p.entity_id]))].map(e => ({ entity_id: e }));

function makeMergedPin(group, scale) {
  const { type, pins, x, y, stands } = group;
  const devices = type === 'light' ? owStandIns(pins, stands) : pins;
  const on = devices.filter(owPinIsOn).length;
  const pin = { id: `merged-${pins[0].id}`, x, y };
  const g = type === 'light' ? makeLightPin(pin, on === devices.length, false, scale, { part: 'icon', someOn: on > 0 })
    : type === 'siren' ? makeSirenPin(pin, on > 0, false, scale, { part: 'icon' })
    : makeCameraPin(pin, false, scale, { part: 'icon' });
  const mk = (tag, attrs, parent = g) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    return parent.appendChild(el);
  };
  const count = String(devices.length), w = 12 + 7 * count.length;
  const badge = mk('g', { transform: `translate(${x + 12 / scale},${y - 11 / scale}) scale(${1 / scale})` });
  mk('rect', { x: -w / 2, y: -9.5, width: w, height: 19, rx: 9.5, fill: '#fff', stroke: 'rgba(0,0,0,0.65)', 'stroke-width': 1 }, badge);
  mk('text', { x: 0, y: 4.3, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 700, fill: '#111' }, badge).textContent = count;
  mk('title', {}).textContent = `${devices.length} ${type}s${type === 'camera' ? '' : `, ${on} on`}: ${devices.map(owPinName).join(', ')}`;
  bindPinTap(g, () => tapMergedPins(type, pins, stands));
  return g;
}

function tapMergedPins(type, icons, stands) {
  const pins = type === 'light' ? owStandIns(icons, stands) : icons;
  if (type === 'camera') { pickCamera(pins.filter(p => p.entity_id)); return; }
  const entities = [...new Set(pins.map(p => p.entity_id).filter(Boolean))];
  const service = pins.some(owPinIsOn) ? 'turn_off' : 'turn_on';
  if (type === 'light') { entities.forEach(e => _callService(e, service)); return; }
  const send = () => {
    entities.forEach(e => _callService(e, service));
    pins.forEach(p => { p._localOn = service === 'turn_on'; });
    renderZones();
  };
  if (service === 'turn_off' || entities.length < 2) { send(); return; }
  askPins(`Sound ${entities.length} sirens?`, `<ul>${pins.map(p => `<li><span>${escapeHtml(owPinName(p))}</span></li>`).join('')}</ul>`,
    '<button type="button" class="danger" data-pick="yes">Sound them</button>', send);
}

function pickCamera(pins) {
  const open = i => window.openCameraModal?.(pins[i].entity_id);
  if (pins.length < 2) { if (pins.length) open(0); return; }
  askPins('Which camera?', `<div class="ow-pin-list">${pins.map((p, i) => `<button type="button" data-pick="${i}">${escapeHtml(owPinName(p))}</button>`).join('')}</div>`, '', open);
}

// Small dialog with a Cancel button; onPick gets the data-pick of the button tapped.
function askPins(title, body, buttons, onPick) {
  const dlg = document.createElement('dialog');
  dlg.className = 'ow-arm-check ow-pin-ask';
  dlg.setAttribute('aria-labelledby', 'owPinAskTitle');
  dlg.innerHTML = `<h2 id="owPinAskTitle">${escapeHtml(title)}</h2>${body}<div>${buttons}<button type="button" data-pick="">Cancel</button></div>`;
  const close = () => { dlg.close?.(); dlg.remove(); };
  const opened = Date.now();
  dlg.addEventListener('click', e => {
    if (Date.now() - opened < 400) return; // on a touch screen the tap that opened this also clicks here
    const pick = e.target.closest('[data-pick]')?.dataset.pick;
    if (pick === undefined && e.target !== dlg) return;
    close();
    if (pick) onPick(pick);
  });
  dlg.addEventListener('cancel', e => { e.preventDefault(); close(); }); // Escape
  dlg.addEventListener('keydown', e => { if (e.key === 'Escape') e.stopPropagation(); });
  document.body.appendChild(dlg);
  if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', ''); // very old browsers
}

/* ─── PLACING A MERGED ICON IN THE ZONE EDITOR (D-117) ───── */
// For the zone being edited, one dashed marker per kind with two or more icons: where its merged icon
// goes when all of them merge. Drag it (mouse or finger) to choose the place; tap it to go back to the usual one, the icon in the middle of the others.
const OW_SPOT_KINDS = [['light', 'lights', () => lights, 'Lights'], ['siren', 'sirens', () => sirens, 'Sirens'], ['camera', 'cameras', () => cameraPins, 'Cameras']];

function owDrawIconSpots(svg, scale, onFloor) {
  const zone = editorMode && selectedZoneId ? zones.find(z => z.id === selectedZoneId) : null;
  if (!zone || (zone.points || []).length < 3) return;
  OW_SPOT_KINDS.forEach(([type, field, all, label]) => {
    const pins = all().filter(p => p.entity_id && (zone[field] || []).includes(p.entity_id) && onFloor(p));
    if (pins.length < 2) return;
    const at = owIconSpot(zone, type) || owMiddleIcon(pins);
    svg.appendChild(owIconSpotMarker(zone, type, label, pins.length, at, scale));
  });
}

function owIconSpotMarker(zone, type, label, count, at, scale) {
  const ns = 'http://www.w3.org/2000/svg';
  const mk = (tag, attrs, parent) => {
    const el = document.createElementNS(ns, tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    return parent ? parent.appendChild(el) : el;
  };
  const g = mk('g', { 'data-pin': 'spot', class: 'ow-icon-spot', style: 'cursor:move;touch-action:none' });
  const body = mk('g', { transform: `translate(${at.x},${at.y}) scale(${1 / scale})` }, g);
  const placed = !!owIconSpot(zone, type);
  mk('circle', { r: 22, fill: 'rgba(0,0,0,0.35)', stroke: '#fff', 'stroke-width': 2, 'stroke-dasharray': '5 4' }, body);
  mk('text', { y: -3, 'text-anchor': 'middle', 'font-size': 10, 'font-weight': 700, fill: '#fff' }, body).textContent = label;
  mk('text', { y: 11, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700, fill: '#fff' }, body).textContent = `${count} together`;
  mk('title', {}, g).textContent = `Where the ${label.toLowerCase()} of this zone show as one icon. Drag to move${placed ? '; tap to put it back on the middle icon' : ''}.`;

  let start = null, moved = false, pos = { ...at };
  g.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation(); e.preventDefault();
    start = { cx: e.clientX, cy: e.clientY, x: at.x, y: at.y }; moved = false;
    _pinDragging = true;
    g.setPointerCapture?.(e.pointerId);
  });
  g.addEventListener('pointermove', e => {
    if (!start) return;
    const ctm = g.ownerSVGElement?.getScreenCTM?.();
    const k = ctm ? Math.hypot(ctm.a, ctm.b) || scale : scale;
    const dx = (e.clientX - start.cx) / k, dy = (e.clientY - start.cy) / k;
    if (!moved && Math.hypot(dx * k, dy * k) < 4) return;
    moved = true;
    pos = { x: Math.round(start.x + dx), y: Math.round(start.y + dy) };
    body.setAttribute('transform', `translate(${pos.x},${pos.y}) scale(${1 / scale})`);
  });
  const end = e => {
    if (!start) return;
    start = null; _pinDragging = false;
    e.stopPropagation();
    if (e.type === 'pointercancel') { renderZones(); return; }
    if (moved) owSetIconSpot(zone, type, pos);
    else if (placed) owSetIconSpot(zone, type, null);
  };
  g.addEventListener('pointerup', end);
  g.addEventListener('pointercancel', end);
  return g;
}

function owSetIconSpot(zone, type, at) {
  const spots = { ...(zone.icon_spots || {}) };
  if (at) spots[type] = { x: at.x, y: at.y }; else delete spots[type];
  if (Object.keys(spots).length) zone.icon_spots = spots; else delete zone.icon_spots;
  saveZone(zone);
  renderZones();
}

/* ─── ZOOMING ─────────────────────────────────────────────── */
// Icons are sized and merged for one zoom scale, so draw them again while it changes, a few times a second at most.
let _pinRedrawTimer = null;
function redrawPinsAfterZoom(oldScale, newScale) {
  if (oldScale === newScale || _pinRedrawTimer || editorMode) return;
  _pinRedrawTimer = setTimeout(() => { _pinRedrawTimer = null; renderAllPins(); }, 120);
}
