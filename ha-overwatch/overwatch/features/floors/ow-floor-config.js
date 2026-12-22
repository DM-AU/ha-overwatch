/* HA Overwatch: the floor configuration panel, and syncing or creating zones from Home Assistant
 * areas (used by the floor panel and the zone editor). Classic script: functions are global.
 * See README.md in this folder. */

function openFloorConfigPanel(floorId) {
  const floor = floors.find(f => f.id === floorId);
  if (!floor) return;

  document.getElementById('owFloorConfigPanel')?.remove();

  const panel = document.createElement('div');
  panel.id = 'owFloorConfigPanel';
  panel.style.cssText = `
    position:fixed; top:120px; left:50%; transform:translateX(-50%);
    background:rgba(18,18,18,0.98); border:1px solid rgba(255,255,255,0.12);
    border-radius:14px; z-index:600; width:420px; max-width:94vw;
    box-shadow:0 16px 48px rgba(0,0,0,0.7); backdrop-filter:blur(16px);
    max-height:85vh; display:flex; flex-direction:column;
  `;

  // Make draggable
  let dragging = false, ox = 0, oy = 0;
  const titlebar = document.createElement('div');
  titlebar.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:14px 16px 10px;cursor:grab;border-bottom:1px solid rgba(255,255,255,0.07);flex-shrink:0;user-select:none;';
  titlebar.onmousedown = e => {
    if (e.target.tagName === 'BUTTON' || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    dragging = true; ox = e.clientX - panel.offsetLeft; oy = e.clientY - panel.offsetTop;
    titlebar.style.cursor = 'grabbing';
  };
  document.addEventListener('mousemove', e => { if (!dragging) return; panel.style.left = (e.clientX - ox) + 'px'; panel.style.top = (e.clientY - oy) + 'px'; panel.style.transform = 'none'; });
  document.addEventListener('mouseup', () => { dragging = false; titlebar.style.cursor = 'grab'; });

  const body = document.createElement('div');
  body.style.cssText = 'padding:14px 16px;overflow-y:auto;flex:1;';

  function render() {
    const haFloors = _haRegistry.floors || [];
    const haAreas  = _haRegistry.areas  || [];
    const linkedHAFloor = haFloors.find(hf => hf.floor_id === floor.ha_floor_id);
    const floorAreas = floor.ha_floor_id ? haAreas.filter(a => a.floor_id === floor.ha_floor_id) : [];
    const linkedAreaIds = floor.ha_linked_area_ids || [];
    const autoAdd = floor.ha_auto_add_areas !== false;
    const floorZones = zones.filter(z => z.floor_id === floor.id);

    // Titlebar content
    titlebar.innerHTML = `
      <div>
        <div style="font-size:var(--text-small);font-weight:700;color:#fff;">Floor Configuration</div>
        <div style="font-size:var(--text-note);color:#a9adb2;margin-top:1px;" id="owFloorConfigFloorName">${escapeHtml(floor.name)}</div>
      </div>
      <button id="owFloorConfigClose" style="background:none;border:none;color:#a9adb2;cursor:pointer;font-size:var(--text-title);padding:0 4px;line-height:1;">✕</button>
    `;
    titlebar.querySelector('#owFloorConfigClose').onclick = () => panel.remove();

    // Body content
    body.innerHTML = `
      <div style="margin-bottom:12px;">
        <label style="font-size:var(--text-note);color:#888;display:block;margin-bottom:4px;">Floor Name</label>
        <input id="owFloorNameInput" type="text" value="${escapeHtml(floor.name)}" style="width:100%;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:#fff;border-radius:8px;padding:7px 10px;font-size:var(--text-small);outline:none;box-sizing:border-box;">
      </div>

      <div style="margin-bottom:12px;">
        <label style="font-size:var(--text-note);color:#888;display:block;margin-bottom:4px;">Floorplan Image</label>
        <div style="display:flex;gap:6px;align-items:center;">
          <input id="owFloorFpInput" type="text" value="${escapeHtml(floor.floorplan||'')}" placeholder="img/floorplan.png"
            style="flex:1;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:#ccc;border-radius:8px;padding:7px 10px;font-size:var(--text-small);outline:none;">
          <label style="background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.15);border-radius:8px;padding:7px 10px;cursor:pointer;font-size:var(--text-small);color:#aaa;flex-shrink:0;">↑ Upload<input type="file" id="owFloorFpFile" accept="image/*" style="display:none;"></label>
        </div>
        ${floor.floorplan ? `<div style="font-size:var(--text-note);color:#a9adb2;margin-top:3px;">${floorZones.length} zone${floorZones.length!==1?'s':''} on this floor</div>` : ''}
      </div>

      <div style="height:1px;background:rgba(255,255,255,0.07);margin:14px 0;"></div>

      <div style="margin-bottom:10px;">
        <label style="font-size:var(--text-note);color:#888;display:block;margin-bottom:4px;">HA Floor Link <span style="color:#a9adb2;font-weight:400;text-transform:none;">(optional)</span></label>
        <select id="owFloorHASelect" style="width:100%;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:#ccc;border-radius:8px;padding:7px 10px;font-size:var(--text-small);outline:none;">
          <option value="">— Not linked —</option>
          ${haFloors.map(hf => `<option value="${escapeHtml(hf.floor_id)}" ${floor.ha_floor_id === hf.floor_id ? 'selected' : ''}>${escapeHtml(hf.name)}</option>`).join('')}
        </select>
        ${!_haRegistry.loaded ? '<div style="font-size:var(--text-note);color:#f90;margin-top:4px;">⚠ HA registry not loaded — open in HA add-on mode</div>' : ''}
      </div>

      ${floor.ha_floor_id ? `
        <div style="margin-bottom:12px;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
            <label style="font-size:var(--text-note);color:#888;">HA Areas → OW Zones</label>
            <label style="display:flex;align-items:center;gap:5px;font-size:var(--text-note);color:#a9adb2;cursor:pointer;">
              <input type="checkbox" id="owFloorAutoAdd" ${autoAdd?'checked':''} style="accent-color:#0064d2;">
              Auto-add new areas
            </label>
          </div>
          <div style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.07);border-radius:8px;overflow:hidden;">
            ${floorAreas.length ? floorAreas.map(area => {
              const isLinked = linkedAreaIds.includes(area.area_id);
              const existingZone = zones.find(z => z.ha_area_id === area.area_id);
              return `<label style="display:flex;align-items:center;gap:8px;padding:8px 12px;cursor:pointer;border-bottom:1px solid rgba(255,255,255,0.04);">
                <input type="checkbox" class="ow-area-chk" data-area-id="${escapeHtml(area.area_id)}" data-area-name="${escapeHtml(area.name)}" ${isLinked?'checked':''} style="accent-color:#0064d2;flex-shrink:0;">
                <span style="flex:1;font-size:var(--text-small);color:#ccc;">${escapeHtml(area.name)}</span>
                ${existingZone ? `<span style="font-size:var(--text-note);color:#4db8ff;background:rgba(0,100,255,0.1);padding:2px 6px;border-radius:4px;">${escapeHtml(existingZone.name)}</span>` : '<span style="font-size:var(--text-note);color:#a9adb2;">no zone yet</span>'}
              </label>`;
            }).join('') : '<div style="padding:12px;color:#a9adb2;font-size:var(--text-small);text-align:center;">No areas on this HA floor</div>'}
          </div>
        </div>
      ` : ''}

      <div style="display:flex;gap:8px;margin-top:14px;">
        <button id="owFloorRegistryRefresh" style="background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);color:#a9adb2;border-radius:8px;padding:7px 12px;cursor:pointer;font-size:var(--text-small);">↻ Refresh HA</button>
        <button id="owFloorDeleteBtn" style="background:rgba(255,59,48,0.1);border:1px solid rgba(255,59,48,0.25);color:#ff3b30;border-radius:8px;padding:7px 12px;cursor:pointer;font-size:var(--text-small);">Delete Floor</button>
        <button id="owFloorSaveBtn" style="margin-left:auto;background:rgba(0,100,210,0.2);border:1px solid rgba(0,100,210,0.4);color:#4db8ff;border-radius:8px;padding:7px 16px;cursor:pointer;font-size:var(--text-small);font-weight:600;">Save</button>
      </div>
    `;

    // Wire name input
    body.querySelector('#owFloorNameInput').oninput = e => {
      floor.name = e.target.value;
      titlebar.querySelector('#owFloorConfigFloorName').textContent = e.target.value;
    };

    // Wire floorplan path input
    body.querySelector('#owFloorFpInput').oninput = e => { floor.floorplan = e.target.value.trim() || null; };

    // Wire floorplan file upload
    body.querySelector('#owFloorFpFile').onchange = async e => {
      const file = e.target.files?.[0]; if (!file) return;
      const fd = new FormData(); fd.append('file', file);
      const r = await fetch(apiPath('ow/upload-floorplan'), { method: 'POST', body: fd });
      if (r.ok) { const d = await r.json(); if (d.path) { floor.floorplan = d.path; body.querySelector('#owFloorFpInput').value = d.path; } }
    };

    // Wire HA floor select
    body.querySelector('#owFloorHASelect').onchange = async e => {
      floor.ha_floor_id = e.target.value || null;
      floor.ha_linked_area_ids = [];
      await saveFloor(floor);
      render();
    };

    // Wire auto-add checkbox
    body.querySelector('#owFloorAutoAdd')?.addEventListener('change', e => { floor.ha_auto_add_areas = e.target.checked; });

    // Wire area checkboxes
    body.querySelectorAll('.ow-area-chk').forEach(chk => {
      chk.addEventListener('change', async () => {
        const areaId = chk.dataset.areaId;
        const areaName = chk.dataset.areaName;
        if (!floor.ha_linked_area_ids) floor.ha_linked_area_ids = [];
        if (chk.checked) {
          if (!floor.ha_linked_area_ids.includes(areaId)) floor.ha_linked_area_ids.push(areaId);
          const existing = zones.find(z => z.ha_area_id === areaId);
          if (!existing) await createZoneFromHAArea(areaId, areaName, floor.id);
        } else {
          floor.ha_linked_area_ids = floor.ha_linked_area_ids.filter(id => id !== areaId);
        }
        await saveFloor(floor);
        render();
        renderZonesEditor();
      });
    });

    // Wire refresh
    body.querySelector('#owFloorRegistryRefresh').onclick = async () => {
      await fetch(apiPath('ow/ha-registry/refresh'), { method: 'POST' });
      await loadHARegistry();
      render();
    };

    // Wire delete
    body.querySelector('#owFloorDeleteBtn').onclick = async () => {
      if (!confirm(`Delete floor "${floor.name}"? Zones on this floor will become ungrouped.`)) return;
      await deleteFloor(floor.id);
      panel.remove();
      renderZonesEditor(); renderZones();
    };

    // Wire save
    body.querySelector('#owFloorSaveBtn').onclick = async () => {
      await saveFloor(floor);
      renderZonesEditor(); renderZones();
      showToast('Floor saved ✓', 'ok');
    };
  }

  render();
  panel.appendChild(titlebar);
  panel.appendChild(body);
  document.body.appendChild(panel);

  // Dismiss on outside click
  setTimeout(() => {
    document.addEventListener('pointerdown', function dismiss(e) {
      if (!panel.contains(e.target)) { panel.remove(); document.removeEventListener('pointerdown', dismiss); }
    });
  }, 100);
}

// Sync a zone's entity tabs from its linked HA area.
// This is authoritative for HA-linked zones: adds current HA area entities and removes stale ones.
async function syncZoneFromHAArea(zone, opts = {}) {
  if (!zone?.ha_area_id) { showToast('No HA area mapped to this zone', 'warn'); return; }
  if (opts.forceRefresh || !_haRegistry.loaded) await loadHARegistry(!!opts.forceRefresh);
  if (!_haRegistry.loaded) { showToast('HA registry not loaded', 'warn'); return; }
  const areaEntities = haEntitiesForArea(zone.ha_area_id);
  const byType = {
    sensors: new Set(areaEntities.filter(e => HA_AREA_FILTERS.sensors(e)).map(e => e.entity_id)),
    cameras: new Set(areaEntities.filter(e => HA_AREA_FILTERS.cameras(e)).map(e => e.entity_id)),
    lights:  new Set(areaEntities.filter(e => HA_AREA_FILTERS.lights(e)).map(e => e.entity_id)),
    sirens:  new Set(areaEntities.filter(e => HA_AREA_FILTERS.sirens(e)).map(e => e.entity_id)),
    doors:   new Set(areaEntities.filter(e => HA_AREA_FILTERS.doors(e)).map(e => e.entity_id)),
  };
  const allAreaEntityIds = new Set(areaEntities.map(e => e.entity_id));
  let added = 0, removed = 0;
  function reconcileArray(type) { const before = zone[type] || []; const wanted = byType[type] || new Set(); const next = before.filter(eid => wanted.has(eid)); removed += before.length - next.length; wanted.forEach(eid => { if (!next.includes(eid)) { next.push(eid); added++; } }); zone[type] = next; }
  ['sensors', 'cameras', 'lights', 'sirens'].forEach(reconcileArray);
  const beforeGhosts = zone.ha_excluded_entities || [];
  zone.ha_excluded_entities = beforeGhosts.filter(eid => allAreaEntityIds.has(eid));
  removed += beforeGhosts.length - zone.ha_excluded_entities.length;
  const staleDoorPins = doorPins.filter(p => doorPinZoneIds(p).includes(zone.id) && p.sensor_entity && !byType.doors.has(p.sensor_entity));
  for (const p of staleDoorPins) { doorPins = doorPins.filter(dp => dp.id !== p.id); await fetch(apiPath('ow/delete-door-pin'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: p.id }) }).catch(() => null); removed++; }
  for (const e of areaEntities.filter(e => byType.doors.has(e.entity_id))) if (!doorPins.some(p => p.sensor_entity === e.entity_id && doorPinZoneIds(p).includes(zone.id))) { const newPin = { id: 'door_' + Date.now() + '_' + Math.random().toString(36).slice(2,6), name: haStates[e.entity_id]?.attributes?.friendly_name || e.name || e.entity_id.split('.').pop().replace(/_/g,' '), sensor_entity: e.entity_id, control_entity: null, zone_id: zone.id, floor_id: zone.floor_id || null, x: null, y: null, rotation: 0 }; doorPins.push(newPin); await saveDoorPin(newPin); added++; }
  await saveZone(zone); subscribeHAEntities(); renderZones(); if (window.renderCameraStatusBar) window.renderCameraStatusBar(); if (window.camUpdate) window.camUpdate();
  showToast(`Synced HA area: ${added} added, ${removed} removed ✓`, (added || removed) ? 'ok' : 'info');
}

// Create an OW zone linked to a HA area with no map points
async function createZoneFromHAArea(areaId, areaName, floorId) {
  const id = 'zone_' + areaId.replace(/[^a-z0-9]/gi, '_') + '_' + Date.now();
  const zone = {
    id, name: areaName, colorHex: '#0096ff', color: hexToRgba('#0096ff', 0.25),
    enabled: true, hidden: false,
    floor_id: floorId, ha_area_id: areaId,
    points: [], sensors: [], cameras: [], lights: [], sirens: [], ha_excluded_entities: [],
  };
  zones.push(zone);
  // Add to zone index
  const idxRes = await fetch(ZONES_DIR + 'index.json?v=' + Date.now());
  let index = idxRes.ok ? await idxRes.json() : [];
  const filename = zoneFilename(id);
  if (!index.includes(filename)) index.push(filename);
  await fetch(apiPath('ow/save-zone'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filename: 'index.json', content: JSON.stringify(index, null, 2) }) });
  await saveZone(zone);
  showToast(`Zone "${areaName}" created from HA area ✓`, 'ok');
  renderZonesEditor();
  return zone;
}
