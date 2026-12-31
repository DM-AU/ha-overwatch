/* HA Overwatch: the Zone Editor on a phone (D-116). One page at a time over the whole screen: the zone list, or a zone or group.
 * Drawing, placing something and "Map" leave only a bar below the floor plan, and a map icon's settings cover half of it.
 * It is the same editor: ow-zed-core.js builds it and calls zedPhoneBefore and zedPhoneAfter, and
 * styles/19-zone-editor-phone.css says what shows on which page. Larger screens never come here.
 * Classic script: functions are global. See README.md in this folder. */

// The same as in the style sheet. By width too, or a tablet would become a phone while its keyboard is open.
const ZED_PHONE = window.matchMedia('(max-width: 700px), (max-width: 950px) and (max-height: 500px)');
const zedIsPhone = () => ZED_PHONE.matches;
const _zedSideways = () => window.innerWidth > 500;

let _zedPhoneKey = null;      // the page that is showing, and of what. Null when this is not a phone
let _zedPhoneMap = null;      // "Map" was pressed: what was selected then
let _zedPhoneFrom = null;     // the zone or group that a map icon's settings go back to
let _zedPhoneZooms = null;    // where the maps were before the editor opened
let _zedPhoneTurning = null;
const _zedPhoneScroll = new Map();

const _zedPicked = () => activePinId || selectedZoneId || selectedGroupId || '';
function zedPhonePage() {
  if (placingPinType) return 'place';
  if (activePinId) return 'pin';
  if (_zedPhoneMap !== null) {
    if (!_zedPicked() || _zedPicked() === _zedPhoneMap) { _zedPhoneMap = _zedPicked(); return 'map'; }
    _zedPhoneMap = null;   // something else was tapped on the map: open it
  }
  if (selectedZoneId && (isCreatingZone || isEditingPoints)) return 'draw';
  return _zedPicked() ? 'edit' : 'list';
}

/* ── Around each redraw ── */
// True when another page is coming, which has to be drawn whatever has the focus.
function zedPhoneBefore(container) {
  if (!editorMode || !zedIsPhone()) { _zedPhoneLeave(); return false; }
  if (!_zedPhoneZooms) {
    _zedPhoneZooms = { one: { ...zoom }, panels: PANEL_ZOOMS.map(z => ({ ...z })), saved: localStorage.getItem('zoomScale') !== null };
    document.body.classList.add('zed-phone');
  }
  const page = zedPhonePage(), key = [page, _zedPicked(), page === 'list' ? '' : _zedSideways()].join(' ');
  if (key === _zedPhoneKey) return false;
  const old = container.querySelector(_zedPhoneKey?.startsWith('list') ? '.zed-list' : '.zed-right-content');
  if (old) _zedPhoneScroll.set(_zedPhoneKey, old.scrollTop);
  if (/^(map|draw|place)/.test(_zedPhoneKey || '')) {   // the phone sends the click of a tap on the map a moment later, to what is there then
    document.body.classList.add('zed-phone-turning');
    clearTimeout(_zedPhoneTurning);
    _zedPhoneTurning = setTimeout(() => document.body.classList.remove('zed-phone-turning'), 350);
  }
  _zedPhoneKey = key;
  document.body.dataset.zedPage = page;
  if (page === 'list') _zedPhoneFrom = null;
  if (page === 'edit') _zedPhoneFrom = { zone: selectedZoneId, group: selectedGroupId };
  return true;
}

function _zedPhoneLeave() {
  if (!_zedPhoneZooms) return;
  const was = _zedPhoneZooms;
  _zedPhoneZooms = _zedPhoneKey = _zedPhoneMap = _zedPhoneFrom = null;
  _zedPhoneScroll.clear();
  document.body.classList.remove('zed-phone');
  delete document.body.dataset.zedPage;
  document.querySelectorAll('.zed-other-floor').forEach(el => el.classList.remove('zed-other-floor'));
  if (document.querySelector('.floor-panel')) { was.panels.forEach((z, i) => { Object.assign(PANEL_ZOOMS[i], z); applyPanelTransform(i); }); return; }
  Object.assign(zoom, was.one);
  applyTransform();
  if (was.saved) saveZoom(); else ['zoomScale', 'zoomX', 'zoomY'].forEach(k => localStorage.removeItem(k));
}

const _zedBarButton = (action, label, cls = '', off = false) => `<button type="button" class="zed-phone-btn ${cls}" data-zed-phone="${action}" ${off ? 'disabled' : ''}>${label}</button>`;

function zedPhoneAfter(container, zone, group, turned) {
  if (!_zedPhoneKey) return;
  const page = document.body.dataset.zedPage, panel = container.querySelector('.zones-editor');
  const pin = page === 'pin' && [...lights, ...sirens, ...cameraPins, ...doorPins].find(p => p.id === activePinId);
  const title = pin ? pin.name || 'Map icon' : zone?.name || group?.name || 'Zones';
  const head = container.querySelector('.zones-editor-titlebar h3');
  head.textContent = title;
  if (page !== 'list') head.insertAdjacentHTML('beforebegin', _zedBarButton('back', page === 'pin' ? '‹ Back' : '‹ Zones'));
  if (page !== 'pin') head.insertAdjacentHTML('afterend', _zedBarButton('map', 'Map'));
  const shape = document.getElementById('editPointsBtn');
  if (shape) shape.textContent = (zone.points || []).length < 3 ? 'Draw on map' : 'Edit shape on map';

  let bar = '';
  if (page === 'draw') {
    const n = (zone.points || []).length;
    bar = `<p>${zedModeHint()}</p><div>${_zedBarButton('undo', '↩ Undo', '', !undoStack.length || (isCreatingZone && !n))}${
      isCreatingZone && n < 3 ? _zedBarButton('later', 'Draw it later') : _zedBarButton('done', '✔ Done', 'go')}</div>`;
  } else if (page === 'place') {
    bar = `<p>Tap the map to place ${escapeHtml(haStates[placingEntityId]?.attributes?.friendly_name || doorPins.find(p => p.id === _placingExistingPinId)?.name || 'the door or window')}.</p><div>${_zedBarButton('cancel', 'Cancel')}</div>`;
  } else if (page === 'map') {
    bar = `<p>Tap a zone or an icon to open it.</p><div>${_zedBarButton('unmap', zone || group ? `‹ ${escapeHtml(title)}` : '‹ Zones')}</div>`;
  }
  panel.classList.toggle('zed-barred', !!bar);
  if (bar) panel.insertAdjacentHTML('beforeend', `<div class="zed-phone-bar">${bar}</div>`);
  panel.querySelectorAll('[data-zed-phone]').forEach(b => { b.onclick = () => _zedPhoneDo(b.dataset.zedPhone); });

  _zedPhoneOneFloor();
  if (!turned) return;
  const scroll = container.querySelector(page === 'list' ? '.zed-list' : '.zed-right-content');
  if (scroll) scroll.scrollTop = _zedPhoneScroll.get(_zedPhoneKey) || 0;
  if (page !== 'list' && page !== 'edit') _zedPhoneFocus(page, zone, pin, panel);
}

function _zedPhoneDo(action) {
  document.activeElement?.blur();
  const draw = () => { renderZones(); renderZonesEditorStable(true); };
  if (action === 'undo') { undoZones(); draw(); }
  else if (action === 'done') document.getElementById('editPointsBtn').click();
  else if (action === 'later') { isCreatingZone = false; currentNewZone = null; draw(); }
  else if (action === 'map') { _zedPhoneMap = _zedPicked(); draw(); }
  else if (action === 'unmap') { _zedPhoneMap = null; draw(); }
  else if (action === 'cancel') {
    placingPinType = placingEntityId = placingZoneId = _placingExistingPinId = null;
    document.querySelectorAll('#zonesSvg, .fp-svg').forEach(s => { s.style.cursor = ''; });
    draw();
  } else if (action === 'back') {
    const to = activePinId ? _zedPhoneFrom : null;
    activePinId = activePinType = null;
    _zedPhoneMap = null;
    selectedZoneId = zones.some(z => z.id === to?.zone) ? to.zone : null;
    selectedGroupId = groups.some(g => g.id === to?.group) ? to.group : null;
    draw();
  }
}

/* ── The floor plan ── */
// With two floors side by side a phone shows the one that is being edited.
function _zedPhoneOneFloor() {
  const panels = [...document.querySelectorAll('.floor-panel')], mine = panels.findIndex((_, i) => getPanelFloor(i)?.id === activeFloorId);
  panels.forEach((el, i) => el.classList.toggle('zed-other-floor', mine >= 0 && i !== mine));
}

// Brings what is edited into the part of the map that the editor leaves free.
function _zedPhoneFocus(page, zone, pin, panel) {
  const i = [...document.querySelectorAll('.floor-panel')].findIndex(el => !el.classList.contains('zed-other-floor'));
  const map = i < 0 ? document.getElementById('main') : getPanelEl(i), img = i < 0 ? document.getElementById('floorplanImage') : getPanelImg(i);
  const w = img?.naturalWidth, h = img?.naturalHeight;
  if (!map || !w || !h) return;
  let box = [0, 0, w, h];
  const points = page === 'draw' || page === 'place' ? zone?.points || [] : [];
  if (pin && pin.x != null) box = [pin.x - w / 8, pin.y - h / 8, pin.x + w / 8, pin.y + h / 8];
  else if (points.length >= 3) box = [Math.min(...points.map(p => p.x)), Math.min(...points.map(p => p.y)), Math.max(...points.map(p => p.x)), Math.max(...points.map(p => p.y))];
  const all = map.getBoundingClientRect(), over = panel.getBoundingClientRect();
  const beside = page === 'pin' && _zedSideways(), free = { w: beside ? over.left - all.left : all.width, h: beside ? all.height : over.top - all.top };
  const pad = points.length >= 3 && !pin ? 48 : 8, z = i < 0 ? zoom : PANEL_ZOOMS[i];
  z.scale = Math.min(4, Math.max(0.05, Math.min((free.w - 2 * pad) / Math.max(1, box[2] - box[0]), (free.h - 2 * pad) / Math.max(1, box[3] - box[1]))));
  z.x = free.w / 2 - (box[0] + box[2]) / 2 * z.scale;
  z.y = free.h / 2 - (box[1] + box[3]) / 2 * z.scale;
  if (i < 0) applyTransform(); else applyPanelTransform(i);
}

// Turning the phone gives another layout. An opened keyboard does not change the width, so it redraws nothing.
let _zedPhoneShape = [zedIsPhone(), _zedSideways()].join();
window.addEventListener('resize', () => {
  const now = [zedIsPhone(), _zedSideways()].join();
  if (now === _zedPhoneShape) return;
  _zedPhoneShape = now;
  if (editorMode) renderZonesEditorStable(true);
});
