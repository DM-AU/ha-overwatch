/* HA Overwatch: merging map icons that touch (D-061).
 * Classic script sharing globals; load before modules/ow-pins.js.
 * Sizes here are screen pixels; the map's own coordinates are divided by the zoom scale. */
const PIN_MERGE_PX = 36;  // icons of one kind in one zone closer than this become one
const PIN_TOUCH_PX = 28;  // icons of one kind in different zones merge only when they really touch
const PIN_NUDGE_PX = 38;  // room a merged icon keeps from other icons

// Middle of a zone's shape, or null when that point falls outside it (an L-shaped zone).
function owZoneMiddle(zone) {
  const pts = zone?.points || [];
  if (pts.length < 3) return null;
  let area = 0, x = 0, y = 0;
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length], cross = p.x * q.y - q.x * p.y;
    area += cross; x += (p.x + q.x) * cross; y += (p.y + q.y) * cross;
  });
  if (!area) return null;
  const middle = { x: x / (3 * area), y: y / (3 * area) };
  return isPointInPolygon(middle.x, middle.y, pts) ? middle : null;
}

// items: [{ type, pin, zone }] of one floor; avoid: [{ x, y }] of other things on the map, such as doors.
// Returns [{ type, pins, x, y }]; a lone icon keeps its place.
function owMergePins(items, scale, avoid = []) {
  const near = (a, b, px) => Math.hypot(a.x - b.x, a.y - b.y) * scale < px;
  const total = new Map(), key = it => `${it.type}|${it.zone?.id || ''}`;
  items.forEach(it => total.set(key(it), (total.get(key(it)) || 0) + 1));

  function place(members) {
    const first = members[0], whole = first.zone && members.every(m => m.zone === first.zone) && members.length === total.get(key(first));
    // A place chosen in the Zone Editor stays exactly where it was put (D-116).
    const spot = members.length > 1 && whole ? owIconSpot(first.zone, first.type) : null;
    if (spot) return { type: first.type, members, x: spot.x, y: spot.y, fixed: true };
    const middle = members.length > 1 && whole ? owZoneMiddle(first.zone) : null;
    const mean = axis => members.reduce((sum, m) => sum + m.pin[axis], 0) / members.length;
    return { type: first.type, members, ...(middle || { x: mean('x'), y: mean('y') }) };
  }

  // 1. Within a zone, where a row of icons counts as touching from one to the next.
  let sets = [];
  items.forEach(it => {
    const hit = sets.filter(s => key(s[0]) === key(it) && s.some(m => near(m.pin, it.pin, PIN_MERGE_PX)));
    sets = sets.filter(s => !hit.includes(s));
    sets.push([...hit.flat(), it]);
  });
  const placed = sets.map(place);

  // 2. Across zones, only what still touches, so a tap does not reach further than it looks.
  for (let i = 0; i < placed.length; i++) {
    const j = placed.findIndex((p, n) => n > i && p.type === placed[i].type && near(p, placed[i], PIN_TOUCH_PX));
    if (j < 0) continue;
    placed[i] = place([...placed[i].members, ...placed[j].members]);
    placed.splice(j, 1);
    i = -1; // the new icon may touch another
  }

  // 3. A merged icon moves aside for icons and doors already there; a lone icon stays where it was put,
  // and so does a merged icon placed by hand.
  const done = placed.filter(p => p.members.length === 1 || p.fixed);
  const blocked = avoid.filter(a => a && a.x != null && a.y != null);
  placed.filter(p => p.members.length > 1 && !p.fixed).forEach(p => {
    const free = at => !done.some(d => near(d, at, PIN_NUDGE_PX)) && !blocked.some(d => near(d, at, PIN_NUDGE_PX));
    const step = (PIN_NUDGE_PX + 2) / scale;
    const spots = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0]]
      .map(([dx, dy]) => ({ x: p.x + dx * step, y: p.y + dy * step }));
    done.push({ ...p, ...(spots.find(free) || spots[0]) });
  });
  return done.map(({ type, members, x, y }) => ({ type, pins: members.map(m => m.pin), x, y }));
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

/* ─── PLACING A MERGED ICON IN THE ZONE EDITOR (D-116) ───── */
// For the zone being edited, one dashed marker per kind with two or more icons: where its merged icon
// goes when all of them merge. Drag it (mouse or finger) to choose the place; tap it to go back to the usual one.
const OW_SPOT_KINDS = [['light', 'lights', () => lights, 'Lights'], ['siren', 'sirens', () => sirens, 'Sirens'], ['camera', 'cameras', () => cameraPins, 'Cameras']];

function owDrawIconSpots(svg, scale, onFloor) {
  const zone = editorMode && selectedZoneId ? zones.find(z => z.id === selectedZoneId) : null;
  if (!zone || (zone.points || []).length < 3) return;
  OW_SPOT_KINDS.forEach(([type, field, all, label]) => {
    const pins = all().filter(p => p.entity_id && (zone[field] || []).includes(p.entity_id) && onFloor(p));
    if (pins.length < 2) return;
    const at = owIconSpot(zone, type) || owZoneMiddle(zone) || {
      x: pins.reduce((s, p) => s + p.x, 0) / pins.length, y: pins.reduce((s, p) => s + p.y, 0) / pins.length };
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
  mk('title', {}, g).textContent = `Where the ${label.toLowerCase()} of this zone show as one icon. Drag to move${placed ? '; tap to put it back in the middle' : ''}.`;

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
