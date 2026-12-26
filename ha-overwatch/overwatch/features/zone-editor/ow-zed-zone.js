/* HA Overwatch: zone editor, part 4 of 4. Wiring the right panel for a zone (its tabs, devices,
 * cameras, behaviour), and the device row and search helpers it uses. See README.md in this folder. */

/* ── Zone config ── */
function zedBindZone(selectedZone) {
  // ── Zone config wiring ───────────────────────────────────
  if (selectedZone) {
    let _zoneOrigName = selectedZone.name || "";
    document.getElementById("zoneNameInput")?.addEventListener("input", e => {
      const clash = switchNameClash('zone', selectedZone.id, e.target.value);
      zedShowNameClash('zoneNameClash', switchClashText('zone', clash));
      if (clash) return; // not saved: it would share another switch
      selectedZone.name = e.target.value;
      saveZone(selectedZone);
      // Update the name label in the left panel tree immediately without full re-render
      // (renderZonesEditor early-returns when an input has focus to preserve cursor position)
      const treeItem = document.querySelector(`.zones-list-item[data-zone-id="${CSS.escape(selectedZone.id)}"]`);
      if (treeItem) {
        const nameSpan = treeItem.querySelector('span:first-of-type');
        if (nameSpan) nameSpan.textContent = e.target.value || '(unnamed)';
      }
    });
    document.getElementById("zoneNameInput")?.addEventListener("blur", e => {
      const clash = switchNameClash('zone', selectedZone.id, e.target.value);
      if (clash && e.target.value !== selectedZone.name) {
        showToast(`Name not changed: "${e.target.value.trim()}" would share a Home Assistant switch with ${clash}.`, 'warn');
        // Back to the name it had before this edit, not a half-typed one saved on the way.
        if (selectedZone.name !== _zoneOrigName && !switchNameClash('zone', selectedZone.id, _zoneOrigName)) {
          selectedZone.name = _zoneOrigName; saveZone(selectedZone);
        }
        e.target.value = selectedZone.name || '';
        zedShowNameClash('zoneNameClash', switchClashText('zone', switchNameClash('zone', selectedZone.id, selectedZone.name)));
      }
      const newName = (selectedZone.name || '').trim();
      if (newName && newName !== _zoneOrigName) {
        // The server updates the automations that use it (automation-sync.js).
        _zoneOrigName = newName;
        // The renamed zone's new HA switch starts armed or disarmed as the old one was:
        // the server tells the integration (#60), so nothing to send from here.
      }
    });

    document.getElementById("zoneColorInput")?.addEventListener("input", e => {
      selectedZone.colorHex = e.target.value;
      selectedZone.color = hexToRgba(e.target.value, 0.25);
      saveZone(selectedZone); renderZones();
    });

    document.getElementById("zoneEnabledToggle")?.addEventListener("change", e => {
      setZoneEnabled(selectedZone.id, e.target.checked); renderZonesEditor();
    });

    document.getElementById("zoneHiddenToggle")?.addEventListener("click", () => {
      setZoneHidden(selectedZone.id, !selectedZone.hidden); renderZonesEditor();
    });

    document.getElementById("zoneLinksBtn")?.addEventListener("click", () => openZoneLinks(selectedZone.id));
    document.getElementById("zoneOutside")?.addEventListener("change", e => {
      if (e.target.checked) selectedZone.outside = true; else delete selectedZone.outside;
      saveZone(selectedZone);
    });
    document.getElementById("zoneFloorSelect")?.addEventListener("change", e => {
      selectedZone.floor_id = e.target.value;
      saveZone(selectedZone);
      renderZones(); renderZonesEditor();
    });

    document.getElementById("zoneGroupSelect")?.addEventListener("change", e => {
      setZoneGroup(selectedZone.id, e.target.value || null);
    });

    document.getElementById("zoneGridOrder")?.addEventListener("change", e => {
      const n = e.target.value.trim() === '' ? null : Number(e.target.value);
      if (n === null || !Number.isFinite(n)) delete selectedZone.grid_order; else selectedZone.grid_order = n;
      saveZone(selectedZone);
    });

    // HA Area — assignment/removal must not change floors.
    // When unlinking or changing the area, default behaviour is to remove the old area's entities; Cancel keeps them as manual.
    zedBindAreaPicker(selectedZone, async newAreaId => {
      const oldAreaId = selectedZone.ha_area_id;
      const prevActiveFloorId = activeFloorId;
      const prevSelectedZoneId = selectedZoneId;
      const prevSelectedGroupId = selectedGroupId;
      const prevSuppressFloorChange = window._owSuppressFloorChange === true;
      window._owSuppressFloorChange = true;

      try {
        if (oldAreaId && oldAreaId !== newAreaId) {
          const removeOldAreaEntities = confirm(
            'Remove entities from the old HA Area?\n\n' +
            'OK = remove old HA Area sensors, cameras, lights, sirens, and door/window pins.\n' +
            'Cancel = keep them as manually managed entities.'
          );
          if (removeOldAreaEntities) {
            const oldAreaEntities = new Set(haEntitiesForArea(oldAreaId).map(e => e.entity_id));
            const oldDoorPins = doorPins.filter(p => doorPinZoneIds(p).includes(selectedZone.id) && oldAreaEntities.has(p.sensor_entity));
            for (const pin of oldDoorPins) {
              // A door that other zones use too only leaves this one.
              const others = doorPinZoneIds(pin).filter(id => id !== selectedZone.id);
              if (!others.length) { await deleteDoorPin(pin.id); continue; }
              pin.zone_ids = others; pin.zone_id = others[0];
              await saveDoorPin(pin);
            }
            ['sensors','cameras','lights','sirens'].forEach(tab => {
              selectedZone[tab] = (selectedZone[tab]||[]).filter(eid => !oldAreaEntities.has(eid));
            });
            selectedZone.ha_excluded_entities = (selectedZone.ha_excluded_entities||[]).filter(eid => !oldAreaEntities.has(eid));
            rememberZoneEntitySnapshot(selectedZone);   // or saveZone puts them back (preserveEntitiesOnHAAreaAssignment)
          }
        }

        selectedZone.ha_area_id = newAreaId;
        await saveZone(selectedZone);
        await loadDeviceInbox();   // the area's devices wait under "You decide"
      } finally {
        if (prevActiveFloorId && floors.some(f => f.id === prevActiveFloorId)) activeFloorId = prevActiveFloorId;
        if (activeFloorId) localStorage.setItem("ow_active_floor", activeFloorId);
        if (prevSelectedZoneId && zones.some(z => z.id === prevSelectedZoneId)) selectedZoneId = prevSelectedZoneId;
        if (prevSelectedGroupId && groups.some(g => g.id === prevSelectedGroupId)) selectedGroupId = prevSelectedGroupId;
        window._owSuppressFloorChange = prevSuppressFloorChange;
      }

      renderZones();
      renderZonesEditorStable ? renderZonesEditorStable(true) : renderZonesEditor(true);
      if (window._updateFloorBtn) window._updateFloorBtn();
    });

    zedBindDevices(selectedZone);
  } // end if (selectedZone && editorMode)
}



/* ─── THE ZONE'S HA AREA: a box that lists the areas A to Z and filters them as you type ─── */
function _zedAreaName(id) {
  return id ? (_haRegistry.areas || []).find(a => a.area_id === id)?.name || id : '';
}

function zedAreaPickerHtml(zone) {
  return `<div class="zed-area">
      <input type="text" id="zoneHAAreaInput" value="${escapeHtml(_zedAreaName(zone.ha_area_id))}" placeholder="— None —" autocomplete="off" spellcheck="false"
        role="combobox" aria-label="HA Area" aria-autocomplete="list" aria-expanded="false" aria-controls="zoneHAAreaList">
      <div id="zoneHAAreaList" class="entity-search-results" role="listbox" aria-label="HA areas" style="display:none;"></div>
    </div>`;
}

/* choose(areaId or null) is called only when another area is picked. Leaving the box without picking changes nothing. */
function zedBindAreaPicker(zone, choose) {
  const input = document.getElementById('zoneHAAreaInput'), list = document.getElementById('zoneHAAreaList');
  if (!input || !list) return;
  const current = zone.ha_area_id || '';
  const options = () => [...list.querySelectorAll('[data-area-id]')];
  const mark = option => {
    options().forEach(o => o.classList.toggle('is-marked', o === option));
    if (option) { input.setAttribute('aria-activedescendant', option.id); option.scrollIntoView({ block: 'nearest' }); }
    else input.removeAttribute('aria-activedescendant');
  };
  const close = () => { list.style.display = 'none'; input.setAttribute('aria-expanded', 'false'); mark(null); };
  const open = () => {
    const typed = input.value.trim().toLowerCase();
    const query = typed === _zedAreaName(current).toLowerCase() ? '' : typed;   // the area it has now is not a search
    const areas = [...(_haRegistry.areas || [])].filter(a => a.name.toLowerCase().includes(query))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
      .map(a => [a.area_id, a.name]);
    const shown = query ? areas : [['', '— None —'], ...areas];
    list.innerHTML = shown.map(([id, name], i) => `<div class="entity-search-result" role="option" id="zoneHAArea-${i}" data-area-id="${escapeHtml(id)}" aria-selected="${id === current}">${escapeHtml(name)}</div>`).join('')
      + (areas.length ? '' : `<div class="entity-search-state">${_haRegistry.loaded ? 'No area found' : 'Waiting for Home Assistant\'s list of areas'}</div>`);
    list.style.display = 'block';
    list.scrollTop = 0;
    input.setAttribute('aria-expanded', 'true');
    mark(query ? options()[0] : options().find(o => o.dataset.areaId === current));
  };
  const pick = option => {
    const id = option.dataset.areaId;
    input.blur();   // or the redraw focuses the box again and the list opens
    if (id !== current) choose(id || null);
  };

  input.onfocus = () => { input.select(); open(); };
  input.onclick = () => { if (list.style.display === 'none') open(); };
  input.oninput = open;
  input.onblur = () => { close(); input.value = _zedAreaName(zone.ha_area_id); };   // a change redraws the editor with the new one
  input.onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Escape') { input.value = _zedAreaName(current); close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
    e.preventDefault();
    if (list.style.display === 'none') { open(); return; }
    const all = options(), at = all.findIndex(o => o.classList.contains('is-marked'));
    if (e.key === 'Enter') { if (at >= 0) pick(all[at]); return; }
    mark(all[e.key === 'ArrowDown' ? Math.min(at + 1, all.length - 1) : Math.max(at - 1, 0)]);
  };
  list.onmousedown = e => e.preventDefault();   // keeps the box focused, so the list is still there for the click
  list.onclick = e => { const option = e.target.closest('[data-area-id]'); if (option) pick(option); };
}


/* ─── A CAMERA'S LOW-RES BOX (its row is in ow-zed-devices.js) ─── */
function bindCamLowResLookup(input) {
  if (!input || input._owLowResLookupBound) return;
  input._owLowResLookupBound = true;
  let resultsEl = input.parentElement?.querySelector('.cam-low-res-results');
  if (!resultsEl) {
    resultsEl = document.createElement('div');
    resultsEl.className = 'cam-low-res-results entity-search-results';
    resultsEl.style.cssText = 'position:absolute;left:18px;right:0;top:100%;z-index:20;background:rgba(12,12,12,0.98);border:1px solid rgba(255,255,255,0.12);border-radius:6px;max-height:180px;overflow-y:auto;display:none;box-shadow:0 8px 24px rgba(0,0,0,0.5);';
    if (input.parentElement) { input.parentElement.style.position = input.parentElement.style.position || 'relative'; input.parentElement.appendChild(resultsEl); }
  }
  function saveValue(value) { const highId = input.dataset.high; const lowVal = String(value || '').trim(); if (lowVal) camLowResMap[highId] = lowVal; else delete camLowResMap[highId]; input.value = lowVal; saveCamLowResMap(); }
  function renderResults(q) {
    const query = String(q || '').trim().toLowerCase();
    if (!query) { resultsEl.style.display = 'none'; resultsEl.innerHTML = ''; return; }
    const hits = Object.keys(haStates || {}).filter(id => id.startsWith('camera.')).filter(id => { const f = haStates[id]?.attributes?.friendly_name || ''; return id.toLowerCase().includes(query) || f.toLowerCase().includes(query); }).slice(0, 25);
    resultsEl.innerHTML = hits.length ? hits.map(id => `<div class="entity-search-result" data-entity-id="${escapeHtml(id)}"><span class="entity-search-id">${escapeHtml(id)}</span><span class="entity-search-state">${escapeHtml(haStates[id]?.state || '—')}</span></div>`).join('') : `<div class="entity-search-result" data-entity-id="${escapeHtml(query)}"><span class="entity-search-id">${escapeHtml(query)}</span><span class="entity-search-state">manual</span></div>`;
    resultsEl.style.display = 'block';
    resultsEl.querySelectorAll('.entity-search-result').forEach(el => { el.onclick = e => { e.stopPropagation(); saveValue(el.dataset.entityId); resultsEl.style.display = 'none'; }; });
  }
  let debounce = null;
  input.addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(() => renderResults(input.value), 80); });
  input.addEventListener('focus', () => { if (input.value.trim()) renderResults(input.value); });
  input.addEventListener('blur', () => { setTimeout(() => { resultsEl.style.display = 'none'; }, 150); saveValue(input.value); });
  input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); const first = resultsEl.querySelector('.entity-search-result'); saveValue(first ? first.dataset.entityId : input.value); resultsEl.style.display = 'none'; input.blur(); } if (e.key === 'Escape') resultsEl.style.display = 'none'; });
}

/* ─── SVG INTERACTION ─────────────────────────────────────── */
// Ray-casting point-in-polygon test
function isPointInPolygon(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, yi = pts[i].y;
    const xj = pts[j].x, yj = pts[j].y;
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function closestEdgeInfo(zone, fpX, fpY) {
  const pts = zone.points || [];
  if (pts.length < 2) return null;
  let bestIdx = 0, bestDist = Infinity, bestSnap = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (!lenSq) continue;
    const t = Math.max(0, Math.min(1, ((fpX - a.x) * dx + (fpY - a.y) * dy) / lenSq));
    const snapX = a.x + t * dx, snapY = a.y + t * dy;
    const dist = Math.hypot(fpX - snapX, fpY - snapY);
    if (dist < bestDist) { bestDist = dist; bestIdx = i; bestSnap = { x: snapX, y: snapY }; }
  }
  return { insertAfter: bestIdx, dist: bestDist, snap: bestSnap };
}

// While a zone's points are being edited, nothing on the map may leave that zone (D-075): not a tap on another zone,
// on empty map or on a map icon. Only the editor's own Done Editing button, the zone list, closing the editor or
// another of the editor's buttons ends it. A drag still pans the map.
function zedPointsLocked() {
  return editorMode && isEditingPoints && !!selectedZoneId && zones.some(z => z.id === selectedZoneId);
}
