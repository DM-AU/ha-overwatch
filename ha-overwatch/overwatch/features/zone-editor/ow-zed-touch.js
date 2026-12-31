/* HA Overwatch: fingers on the floor plan. bindMapPinch zooms a map with two fingers, in and out of the Zone Editor.
 * zedTouchDown is the Zone Editor's part for one finger: a tap acts when the finger leaves, so a pan or a pinch never adds a
 * point, a point can be grabbed from a finger's width away, and holding it removes it. A mouse never comes here.
 * Classic script: functions are global. See README.md in this folder. */

const ZED_TOUCH_REACH_PX = 24, ZED_TOUCH_ON_PX = 12, ZED_TOUCH_SLOP_PX = 7, ZED_TOUCH_HOLD_MS = 600;
const _zedTouchScreen = () => window.matchMedia('(pointer: coarse)').matches;

/* ── Two fingers: zoom around the place between them ── */
let _mapPinch = null;   // the map being pinched
const mapPinching = () => !!_mapPinch;
function bindMapPinch(el, getZoom, apply, done) {
  const fingers = new Map();
  let from = null;
  const measure = () => {
    const [a, b] = [...fingers.values()], box = el.getBoundingClientRect();
    return { x: (a.x + b.x) / 2 - box.left, y: (a.y + b.y) / 2 - box.top, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };
  el.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    if (e.isPrimary) { fingers.clear(); if (_mapPinch === el) _mapPinch = null; }
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size !== 2 || _pinDragging || (mapLocked && !editorMode)) return;
    _mapPinch = el;
    zedTouchCancel();
    from = { ...measure(), zoom: { ...getZoom() } };
    // The map redraws while it zooms, and a finger on something that is gone would be lost.
    for (const id of fingers.keys()) { try { el.setPointerCapture(id); } catch {} }
  }, true);
  el.addEventListener('pointermove', e => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (_mapPinch !== el || fingers.size !== 2) return;
    const now = measure(), z = getZoom(), scale = Math.min(10, Math.max(0.05, from.zoom.scale * now.d / from.d)), by = scale / from.zoom.scale;
    z.scale = scale;
    z.x = now.x - (from.x - from.zoom.x) * by;
    z.y = now.y - (from.y - from.zoom.y) * by;
    apply();
  }, true);
  const lift = e => {
    if (!fingers.delete(e.pointerId) || _mapPinch !== el || fingers.size > 1) return;
    _mapPinch = null;
    done?.();
  };
  el.addEventListener('pointerup', lift, true);
  el.addEventListener('pointercancel', lift, true);
}

/* ── One finger in the Zone Editor ── */
let _zedTouch = null, _zedTouchAt = 0;
// Holding a finger on a point also sends "contextmenu" on some phones, which is the mouse's way to remove a point.
const zedWasTouch = () => Date.now() - _zedTouchAt < 2000;

function _zedNearestPoint(svg, x, y, reach) {
  let best = -1;
  svg.querySelectorAll('.zone-handle').forEach(h => {
    const box = h.getBoundingClientRect(), away = Math.hypot(box.left + box.width / 2 - x, box.top + box.height / 2 - y);
    if (away <= reach) { reach = away; best = Number(h.dataset.index); }
  });
  return best;
}

// toPoint(event) gives the place on the floor plan. True when the finger is dealt with here.
function zedTouchDown(e, svg, toPoint, floorId) {
  if (e.pointerType !== 'touch') return false;
  _zedTouchAt = Date.now();
  if (!editorMode) return false;
  if (mapPinching()) return true;
  zedTouchCancel();
  const start = toPoint(e), creating = isCreatingZone && !!currentNewZone;
  const zone = placingPinType ? null : creating ? currentNewZone : isEditingPoints ? zones.find(z => z.id === selectedZoneId) : null;
  const near = zone ? _zedNearestPoint(svg, e.clientX, e.clientY, ZED_TOUCH_REACH_PX) : -1;
  const inside = !!zone && !creating && isPointInPolygon(start.x, start.y, zone.points || []);
  const t = _zedTouch = { id: e.pointerId, x: e.clientX, y: e.clientY, start, zone, near, inside, moved: false, on: zone ? _zedNearestPoint(svg, e.clientX, e.clientY, ZED_TOUCH_ON_PX) : -1, before: (zone?.points || []).map(p => ({ ...p })),
    drags: near >= 0 ? 'point' : inside ? 'zone' : '', tapped: e.target.classList?.contains('zone-polygon') ? e.target.dataset.zoneId : '' };
  if (t.drags) { e.stopPropagation(); try { svg.setPointerCapture(e.pointerId); } catch {} }   // otherwise the map pans

  const move = ev => {
    if (ev.pointerId !== t.id) return;
    _zedTouchAt = Date.now();
    if (!t.moved && Math.hypot(ev.clientX - t.x, ev.clientY - t.y) <= ZED_TOUCH_SLOP_PX) return;
    if (!t.moved && t.drags) pushUndo();
    t.moved = true;
    clearTimeout(t.hold);
    if (!t.drags) return;
    const at = toPoint(ev), dx = at.x - start.x, dy = at.y - start.y;
    zone.points = t.before.map((p, i) => t.drags === 'zone' || i === near ? { x: p.x + dx, y: p.y + dy } : { ...p });
    saveZoneGeometry(zone);
    renderZones();
  };
  const up = ev => {
    if (ev.pointerId !== t.id) return;
    t.end();
    if (!t.moved) _zedTap(t, creating, floorId);
  };
  const lost = ev => { if (ev.pointerId === t.id) zedTouchCancel(); };
  t.end = () => {
    _zedTouch = null;
    clearTimeout(t.hold);
    document.removeEventListener('pointermove', move, true);
    document.removeEventListener('pointerup', up, true);
    document.removeEventListener('pointercancel', lost, true);
  };
  document.addEventListener('pointermove', move, true);
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', lost, true);
  if (near >= 0) t.hold = setTimeout(() => {
    t.end();
    if (!creating && zone.points.length <= 3) { showToast('A zone needs at least 3 points', 'warn'); return; }
    pushUndo();
    zone.points.splice(near, 1);
    navigator.vibrate?.(30);
    _zedShapeChanged(zone);
  }, ZED_TOUCH_HOLD_MS);
  return true;
}

// A second finger came, or the phone took the touch: whatever was dragged goes back.
function zedTouchCancel() {
  const t = _zedTouch;
  if (!t) return;
  t.end();
  if (!t.moved || !t.drags) return;
  undoStack.pop();
  t.zone.points = t.before;
  saveZoneGeometry(t.zone);
  renderZones();
}

function _zedShapeChanged(zone) {
  saveZoneGeometry(zone);
  renderZones();
  renderZonesEditorStable();
}

function _zedTap(t, creating, floorId) {
  const { zone, on, start } = t;   // a tap beside a point, not on it, adds one
  if (placingPinType) placePinAtFloorplanCoord(start.x, start.y, floorId);
  else if (creating) {
    if (on === 0 && zone.points.length >= 3) { zedFinishShape(); return; }   // back at the first point: the shape is closed
    if (on >= 0) return;
    pushUndo();
    zone.points.push(start);
    _zedShapeChanged(zone);
  } else if (zone) {
    const edge = on < 0 && !t.inside && closestEdgeInfo(zone, start.x, start.y);
    if (!edge) return;
    pushUndo();
    zone.points.splice(edge.insertAfter + 1, 0, { x: Math.round(start.x), y: Math.round(start.y) });
    _zedShapeChanged(zone);
  } else if (zedIsPhone()) { if (t.tapped) { selectedZoneId = t.tapped; selectedGroupId = null; _zedPhoneMap = null; renderZones(); renderZonesEditorStable(true); } }   // elsewhere: stay on the map
  else if (t.tapped) zoneTapSelectInEditor(t.tapped);
  else clearZoneEditorSelection(true);
}

/* ── The end of drawing a zone, by double-click, the button or a tap on the first point ── */
function zedFinishShape() {
  if (!currentNewZone) return;
  if (currentNewZone.points.length < 3) { alert('A zone needs at least 3 points.'); return; }
  const finished = currentNewZone;
  isCreatingZone = false;
  currentNewZone = null;
  saveZoneGeometry(finished);   // only this zone's shape changed; don't rewrite every zone (issue #9)
  renderZones();
  renderZonesEditorStable();
  scheduleHAReload();   // the zone is complete: create its Home Assistant entity
}
