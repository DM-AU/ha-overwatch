/* HA Overwatch: zone editor, part 4 of 4. Wiring the right panel for a zone (its tabs, devices,
 * cameras, behaviour), and the device row and search helpers it uses. See README.md in this folder. */

/* ── Zone config ── */
function zedBindZone(selectedZone) {
  // ── Zone config wiring ───────────────────────────────────
  if (selectedZone) {
    let _zoneOrigName = selectedZone.name || "";
    document.getElementById("zoneNameInput")?.addEventListener("input", e => {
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
      const newName = e.target.value.trim();
      if (newName && newName !== _zoneOrigName) {
        // Re-push all OW automations so entity IDs reflect the new slug
        if (window.OW_Automations?.repushAll) {
          window.OW_Automations.repushAll().then(() =>
            logEvent("ok", `Automations updated for renamed zone "${newName}".`, "system")
          );
        } else {
          logEvent("warn",
            `Zone renamed to "${newName}". Re-open Automation Editor and re-save any automations referencing this zone.`,
            "system");
        }
        _zoneOrigName = newName;
        // Re-sync the new entity state to HA
        owEntitySet("zone", selectedZone.id, selectedZone.enabled !== false);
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

    // HA Area select — assignment/removal must not change floors.
    // When unlinking or changing the area, default behaviour is to remove the old area's entities; Cancel keeps them as manual.
    document.getElementById("zoneHAAreaSelect")?.addEventListener("change", async e => {
      const oldAreaId = selectedZone.ha_area_id;
      const newAreaId = e.target.value || null;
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
        if (newAreaId && typeof syncZoneFromHAArea === 'function') await syncZoneFromHAArea(selectedZone, { forceRefresh: true });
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

    // HA Area sync button — adds what the zone is missing from its HA area, without changing floors
    document.getElementById("zoneHAAreaSync")?.addEventListener("click", async () => {
      const prevActiveFloorId = activeFloorId;
      const prevSelectedZoneId = selectedZoneId;
      const prevSelectedGroupId = selectedGroupId;
      const prevSuppressFloorChange = window._owSuppressFloorChange === true;
      window._owSuppressFloorChange = true;
      try {
        if (typeof syncZoneFromHAArea === 'function') await syncZoneFromHAArea(selectedZone, { forceRefresh: true });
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

    // Device tabs
    document.getElementById("haDeviceTabs")?.querySelectorAll(".ha-device-tab").forEach(btn => {
      btn.addEventListener("click", () => {
        _activeZoneTab = btn.dataset.tab; // persist across re-renders
        document.querySelectorAll(".ha-device-tab").forEach(b => b.classList.remove("active"));
        document.querySelectorAll(".ha-tab-panel").forEach(p => { p.style.display = "none"; p.style.flex = ""; });
        btn.classList.add("active");
        const panel = document.getElementById("tabPanel_" + btn.dataset.tab);
        if (panel) { panel.style.display = ""; panel.style.flex = "1"; panel.style.overflowY = "auto"; }
      });
    });

    // Entity remove + ghost buttons
    ["sensors","cameras","lights","sirens"].forEach(devType => {
      const listId = { sensors:"zoneEntityList", cameras:"zoneCameraList", lights:"zoneLightList", sirens:"zoneSirenList" }[devType];
      document.getElementById(listId)?.querySelectorAll(".ha-entity-remove").forEach(btn => {
        btn.onclick = e => {
          e.stopPropagation();
          selectedZone[devType] = (selectedZone[devType]||[]).filter(s => s !== btn.dataset.entityId);
          saveZone(selectedZone);
          if (devType === "sensors") subscribeHAEntities();
          renderZonesEditor();
        };
      });
      // Ghost toggle — adds/removes from ha_excluded_entities
      document.getElementById(listId)?.querySelectorAll(".ha-entity-ghost").forEach(btn => {
        btn.onclick = e => {
          e.stopPropagation();
          const eid = btn.dataset.entityId;
          if (!selectedZone.ha_excluded_entities) selectedZone.ha_excluded_entities = [];
          const ex = selectedZone.ha_excluded_entities;
          if (ex.includes(eid)) {
            selectedZone.ha_excluded_entities = ex.filter(x => x !== eid); // restore
          } else {
            ex.push(eid); // ghost
          }
          saveZone(selectedZone);
          renderZonesEditor();
        };
      });
    });

    bindDeviceSearch(selectedZone, "entitySearchInput", "entitySearchResults", "sensors",  "zoneEntityList");
    bindDeviceSearch(selectedZone, "cameraSearchInput", "cameraSearchResults", "cameras",  "zoneCameraList");
    bindZoneMapLight(selectedZone);
    bindDeviceSearch(selectedZone, "lightSearchInput",  "lightSearchResults",  "lights",   "zoneLightList");
    bindDeviceSearch(selectedZone, "sirenSearchInput",  "sirenSearchResults",  "sirens",   "zoneSirenList");

    // Doors tab — Place, Edit, Delete
    // Door search — selecting entity pre-fills sensor and enters place mode
    const doorSearchEl = document.getElementById('doorSearchInput');
    if (doorSearchEl) {
      doorSearchEl.addEventListener('keydown', e => e.stopPropagation());
      const triggerDoorSearch = (e) => {
        e.stopPropagation();
        const q = e.target.value.trim().toLowerCase();
        const resultsEl = document.getElementById('doorSearchResults');
        if (!resultsEl) return;
        const DOOR_CLASSES = new Set(['door','window','garage_door','opening','lock','gate','awning','blind','curtain','damper','shutter','shade']);
        // When no query: show all door/window class entities. When query: also match id/name.
        const matches = Object.keys(haStates).filter(id => {
          if (!id.startsWith('binary_sensor.') && !id.startsWith('sensor.')) return false;
          const attrs = haStates[id]?.attributes || {};
          const dc = (attrs.device_class || '').toLowerCase();
          const fn = (attrs.friendly_name || '').toLowerCase();
          const isDoorType = DOOR_CLASSES.has(dc);
          if (!q) return isDoorType; // no query → show only door/window class
          const matchesQuery = id.toLowerCase().includes(q) || fn.includes(q);
          return matchesQuery; // with query → show any matching sensor
        }).sort((a, b) => {
          // Sort door/window class entities to top
          const da = DOOR_CLASSES.has((haStates[a]?.attributes?.device_class||'').toLowerCase());
          const db = DOOR_CLASSES.has((haStates[b]?.attributes?.device_class||'').toLowerCase());
          return (db ? 1 : 0) - (da ? 1 : 0);
        }).slice(0, 50);
        resultsEl.innerHTML = (matches.length ? matches : []).map(id => {
          const attrs = haStates[id]?.attributes || {};
          const fn = attrs.friendly_name || id.split('.').pop().replace(/_/g,' ');
          const dc = attrs.device_class || '';
          return `<div class="entity-search-result" data-entity-id="${escapeHtml(id)}">${escapeHtml(fn)} <span style="color:#a9adb2;font-size:var(--text-note);">${escapeHtml(id)}${dc ? ' · '+escapeHtml(dc) : ''}</span></div>`;
        }).join('') || `<div style="padding:6px;color:#a9adb2;font-size:var(--text-small);">${q ? 'No matches' : 'No door/window sensors found'}</div>`;
        resultsEl.style.display = 'block';
        resultsEl.querySelectorAll('.entity-search-result').forEach(row => {
          row.addEventListener('click', () => {
            const entityId = row.dataset.entityId;
            // Create a door pin directly without requiring map placement
            // Pin is created with no x/y position (won't render on map until placed)
            const zone = selectedZone;
            const newPin = {
              id:             'door_' + Date.now(),
              name:           entityId.split('.').pop().replace(/_/g, ' '),
              sensor_entity:  entityId,
              control_entity: null,
              zone_id:        zone.id,
              floor_id:       zone.floor_id || activeFloorId || null,
              x:              null,
              y:              null,
              rotation:       0,
            };
            doorPins.push(newPin);
            saveDoorPin(newPin);
            doorSearchEl.value = '';
            resultsEl.innerHTML = '';
            resultsEl.style.display = 'none';
            renderZonesEditor();
            logEvent('info', `Added ${entityId} as door/window sensor. Use "Place on Map" to position it.`, 'system');
          });
        });
      };
      doorSearchEl.addEventListener('input', triggerDoorSearch);
      doorSearchEl.addEventListener('focus', triggerDoorSearch);
      // Close results when clicking outside the search box
      document.addEventListener('click', function closeDoorSearch(e) {
        if (!doorSearchEl.isConnected) { document.removeEventListener('click', closeDoorSearch); return; }
        const wrap = doorSearchEl.closest('.entity-search-wrap');
        if (wrap && !wrap.contains(e.target)) {
          const resultsEl = document.getElementById('doorSearchResults');
          if (resultsEl) { resultsEl.innerHTML = ''; resultsEl.style.display = 'none'; }
        }
      });
    }

    document.getElementById("addDoorPinBtn")?.addEventListener("click", () => {
      // Enter crosshair mode — user clicks the map to place the door
      placingPinType  = 'door';
      placingEntityId = '';
      placingZoneId   = selectedZone.id;
      document.querySelectorAll('#zonesSvg, .fp-svg').forEach(s => s.style.cursor = 'crosshair');
      // Show hint
      logEvent('info', 'Click the map to place the door icon.', 'system');
    });

    document.querySelectorAll(".door-pin-place-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const pin = doorPins.find(p => p.id === btn.dataset.id);
        if (!pin) return;
        placingPinType  = 'door';
        placingEntityId = pin.sensor_entity || '';
        placingZoneId   = pin.zone_id;
        _placingExistingPinId = pin.id; // flag to update existing pin rather than create new
        document.querySelectorAll('#zonesSvg, .fp-svg').forEach(s => s.style.cursor = 'crosshair');
        logEvent('info', `Click the map to place ${pin.name || pin.sensor_entity}`, 'system');
      });
    });

    document.querySelectorAll(".door-pin-edit-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        selectPin('door', btn.dataset.id);
        renderZones(); renderZonesEditor();
      });
    });

    document.querySelectorAll(".door-pin-links-btn").forEach(btn => {
      btn.addEventListener("click", e => { e.stopPropagation(); openDoorLinksPopover(btn.dataset.id, btn); });
    });

    document.querySelectorAll(".door-pin-ghost").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const id = btn.dataset.entityId;
        selectedZone.ha_excluded_entities = selectedZone.ha_excluded_entities || [];
        if (selectedZone.ha_excluded_entities.includes(id)) {
          selectedZone.ha_excluded_entities = selectedZone.ha_excluded_entities.filter(x => x !== id);
        } else {
          selectedZone.ha_excluded_entities.push(id);
        }
        saveZone(selectedZone);
        subscribeHAEntities();
        renderZones(); renderZonesEditor();
      });
    });

    document.querySelectorAll(".door-pin-delete-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        if (!confirm("Delete this door pin?")) return;
        deleteDoorPin(btn.dataset.id);
        renderZones(); renderZonesEditor();
      });
    });
  } // end if (selectedZone && editorMode)
}



/* ─── DEVICE ROW HELPER ───────────────────────────────────── */
// Door pin summary row in zone editor Doors tab
function doorPinRow(pin, zone) {
  normalizeDoorPin(pin);
  const sState = haStates[pin.sensor_entity]?.state;
  const isOpen = ['on','open','opening','detected','unlocked'].includes(String(sState || '').toLowerCase());
  const excluded = !!(zone && pin.sensor_entity && (zone.ha_excluded_entities || []).includes(pin.sensor_entity));
  const colour = excluded ? '#777' : sState === undefined ? '#555' : isOpen ? '#ff9500' : '#34c759';
  const isPlaced = pin.x != null && pin.y != null;
  const zCount = doorPinZoneIds(pin).length;

  const editBtn = `<button class="door-pin-edit-btn" data-id="${escapeHtml(pin.id)}" style="background:none;border:1px solid rgba(255,255,255,0.15);border-radius:4px;padding:2px 6px;cursor:pointer;font-size:var(--text-note);color:#888;flex-shrink:0;">Edit</button>`;
  const placeBtn = !isPlaced
    ? `<button class="door-pin-place-btn" data-id="${escapeHtml(pin.id)}" style="background:none;border:1px solid rgba(0,150,255,0.4);border-radius:4px;padding:2px 6px;cursor:pointer;font-size:var(--text-note);color:#4db8ff;flex-shrink:0;">📍 Place</button>${editBtn}`
    : editBtn;
  const ghostBtn = zone?.ha_area_id && pin.sensor_entity
    ? `<button class="door-pin-ghost" data-entity-id="${escapeHtml(pin.sensor_entity)}" title="${excluded ? 'Restore entity' : 'Ghost entity — keep visible but ignore in Overwatch'}" style="background:none;border:1px solid ${excluded ? 'rgba(255,149,0,0.5)' : 'rgba(255,255,255,0.12)'};border-radius:4px;padding:2px 6px;cursor:pointer;font-size:var(--text-note);color:${excluded ? '#ff9500' : '#555'};flex-shrink:0;">${excluded ? '👻 Hidden' : '👻'}</button>`
    : '';
  const linkBtn = zCount > 1
    ? `<button class="door-pin-links-btn" data-id="${escapeHtml(pin.id)}" title="View linked zones" style="background:none;border:1px solid rgba(255,255,255,0.12);border-radius:4px;padding:2px 6px;cursor:pointer;font-size:var(--text-note);color:#a9adb2;flex-shrink:0;">🔗 ${zCount}</button>`
    : '';

  return `<div class="ha-entity-row" data-door-pin-id="${escapeHtml(pin.id)}" style="flex-wrap:wrap;gap:6px;${excluded ? 'opacity:0.45;' : ''}">
    <div class="ha-entity-state" style="background:${colour};flex-shrink:0;"></div>
    <span class="ha-entity-id" title="${escapeHtml(pin.sensor_entity||'')}">${escapeHtml(pin.name || pin.sensor_entity?.split('.').pop() || 'Door')}</span>
    <span class="ha-entity-type" style="font-size:var(--text-note);color:#a9adb2;">${excluded ? 'GHOSTED' : sState ? (isOpen?'OPEN':'CLOSED') : '—'}</span>
    ${linkBtn}
    ${ghostBtn}
    ${placeBtn}
    <button class="door-pin-delete-btn" data-id="${escapeHtml(pin.id)}" style="background:none;border:none;color:#ff3b30;cursor:pointer;font-size:var(--text-small);flex-shrink:0;">✕</button>
  </div>`;
}



function isZoneHAAreaEntity(zone, entityId) {
  if (!zone?.ha_area_id || !entityId || typeof haEntitiesForArea !== 'function') return false;
  try {
    return haEntitiesForArea(zone.ha_area_id).some(e => e.entity_id === entityId);
  } catch {
    return false;
  }
}

function deviceRow(entityId, devType, zone) {
  const st = haStates[entityId];
  const stateStr  = st ? st.state : (haConnected ? "unavailable" : "—");
  const stateClass = st ? (isEntityTriggered(entityId) ? "on" : "off") : "unavailable";
  const shortId   = entityId.split(".").pop() || entityId;
  const fn        = st?.attributes?.friendly_name;
  const displayName = fn || shortId;
  const icons = { sensors:"⬡", cameras:"⊡", lights:"⊙", sirens:"⊛" };
  const icon = icons[devType] || "·";

  // Ghost state only applies to entities that are actually derived from the linked HA Area.
  // Manually-added entities in an HA-linked zone remain manually removable.
  const excluded = zone && (zone.ha_excluded_entities || []).includes(entityId);
  const isHAAreaEntity = isZoneHAAreaEntity(zone, entityId);
  const ghostBtn = isHAAreaEntity
    ? `<button class="ha-entity-ghost" data-entity-id="${escapeHtml(entityId)}" title="${excluded ? 'Restore HA Area entity (currently hidden from automations & search)' : 'Hide HA Area entity (ghost — removes from automations & search but keeps the area link)'}"
        style="background:none;border:1px solid ${excluded ? 'rgba(255,149,0,0.5)' : 'rgba(255,255,255,0.12)'};border-radius:4px;padding:2px 6px;cursor:pointer;font-size:var(--text-note);color:${excluded ? '#ff9500' : '#555'};flex-shrink:0;"
        >${excluded ? '👻 Hidden' : '👻'}</button>`
    : '';
  const showDelete = !isHAAreaEntity;

  // For lights and sirens: show pin button — filled if already placed, outline if not
  let pinBtn = '';
  if (devType === 'lights' || devType === 'sirens' || devType === 'cameras') {
    const pinArr = devType === 'lights' ? lights : devType === 'sirens' ? sirens : cameraPins;
    const pinType = devType === 'lights' ? 'light' : devType === 'sirens' ? 'siren' : 'camera';
    const alreadyPlaced = pinArr.some(p => p.entity_id === entityId);
    pinBtn = `<button class="ha-entity-pin" data-entity-id="${escapeHtml(entityId)}" data-pin-type="${pinType}"
      title="${alreadyPlaced ? 'Reposition on map' : 'Place on map'}"
      style="background:none;border:1px solid ${alreadyPlaced ? '#64b4ff' : 'rgba(255,255,255,0.2)'};border-radius:4px;padding:2px 5px;cursor:pointer;font-size:var(--text-note);color:${alreadyPlaced ? '#64b4ff' : '#666'};flex-shrink:0;">📍</button>`;
  }

  // Camera: low-res entity sub-row
  const lowResRow = devType === 'cameras' ? (() => {
    // Show the stored mapping itself: getCamLowRes() returns the high-res camera
    // when this device has "Always use high resolution" on, which made a
    // just-picked low-res camera vanish on the next redraw.
    const lowId = camLowResMap[entityId] || '';
    const forceHigh = localStorage.getItem('ow_cam_always_high_res') === 'true';
    return `<div class="cam-low-res-row" style="display:flex;align-items:center;gap:6px;padding:2px 0 4px 18px;width:100%;">
      <span style="font-size:var(--text-note);color:#a9adb2;white-space:nowrap;" ${forceHigh && lowId ? 'title="Saved, but not used on this device: Settings > Cameras has Always use high resolution on"' : ''}>Low res${forceHigh && lowId ? ' (off here)' : ''}:</span>
      <input class="cam-low-res-input" data-high="${escapeHtml(entityId)}"
        type="text" value="${escapeHtml(lowId === entityId ? '' : lowId)}"
        placeholder="camera.entity_low (optional)"
        style="flex:1;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);border-radius:4px;padding:2px 6px;font-size:var(--text-note);color:#ccc;outline:none;"
        autocomplete="off">
      <span style="font-size:var(--text-note);color:#a9adb2;white-space:nowrap;" title="Order in the camera grid among this zone's cameras: lower is further left. Numbers may repeat; empty goes last.">Order:</span>
      <input class="cam-grid-order" data-cam="${escapeHtml(entityId)}" type="number" step="1" inputmode="numeric" placeholder="—"
        value="${escapeHtml(zone && Number.isFinite(Number(zone.camera_order?.[entityId])) && zone.camera_order?.[entityId] !== '' && zone.camera_order?.[entityId] != null ? String(zone.camera_order[entityId]) : '')}"
        style="width:44px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);border-radius:4px;padding:2px 4px;font-size:var(--text-note);color:#ccc;outline:none;">
    </div>`;
  })() : '';

  return `
    <div class="ha-entity-row" data-entity-id="${escapeHtml(entityId)}" data-dev-type="${devType}" style="flex-wrap:wrap;${excluded ? 'opacity:0.4;' : ''}">
      <span style="font-size:var(--text-note);color:#a9adb2;flex-shrink:0;">${icon}</span>
      <div class="ha-entity-state ${stateClass}"></div>
      <span class="ha-entity-id" title="${escapeHtml(entityId)}">${escapeHtml(displayName)}</span>
      <span class="ha-entity-type">${escapeHtml(stateStr)}</span>
      ${ghostBtn}
      ${pinBtn}
      ${showDelete ? `<button class="ha-entity-remove" data-entity-id="${escapeHtml(entityId)}" title="Remove">✕</button>` : ''}
      ${lowResRow}
    </div>`;
}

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

/* ─── DEVICE SEARCH (replaces bindEntitySearch, handles all device types) ─── */
function bindDeviceSearch(selectedZone, inputId, resultsId, devType, listId) {
  const input     = document.getElementById(inputId);
  const resultsEl = document.getElementById(resultsId);
  const listEl    = document.getElementById(listId);
  if (!input || !selectedZone) return;

  function refreshList() {
    if (!listEl) return;
    listEl.innerHTML = (selectedZone[devType] || []).map(id => deviceRow(id, devType, selectedZone)).join("");
    listEl.querySelectorAll(".ha-entity-remove").forEach(btn => {
      btn.onclick = e => {
        e.stopPropagation();
        const id = btn.dataset.entityId;
        selectedZone[devType] = (selectedZone[devType] || []).filter(s => s !== id);
        saveZone(selectedZone);
        if (devType === "sensors") subscribeHAEntities();
        refreshList();
      };
    });
    listEl.querySelectorAll(".ha-entity-ghost").forEach(btn => {
      btn.onclick = e => {
        e.stopPropagation();
        const id = btn.dataset.entityId;
        selectedZone.ha_excluded_entities = selectedZone.ha_excluded_entities || [];
        if (selectedZone.ha_excluded_entities.includes(id)) {
          selectedZone.ha_excluded_entities = selectedZone.ha_excluded_entities.filter(x => x !== id);
        } else {
          selectedZone.ha_excluded_entities.push(id);
        }
        saveZone(selectedZone);
        subscribeHAEntities();
        renderZones();
        refreshList();
      };
    });
    // Low-res camera input — dynamic camera.* lookup + save on select/blur/enter
    listEl.querySelectorAll(".cam-low-res-input").forEach(bindCamLowResLookup);
    // Camera grid order within this zone (#109): saved on change, not per keystroke.
    listEl.querySelectorAll(".cam-grid-order").forEach(inp => {
      inp.onchange = () => {
        const cam = inp.dataset.cam;
        const n = inp.value.trim() === '' ? null : Number(inp.value);
        selectedZone.camera_order = { ...(selectedZone.camera_order || {}) };
        if (n === null || !Number.isFinite(n)) delete selectedZone.camera_order[cam];
        else selectedZone.camera_order[cam] = n;
        saveZone(selectedZone);
      };
    });
    // Pin button — enter placement mode for this entity
    listEl.querySelectorAll(".ha-entity-pin").forEach(btn => {
      btn.onclick = e => {
        e.stopPropagation();
        const entityId = btn.dataset.entityId;
        const pinType  = btn.dataset.pinType; // 'light' or 'siren'
        // If already placed, select it for repositioning
        const existing = pinType === 'light'
          ? lights.find(p => p.entity_id === entityId)
          : pinType === 'siren'
            ? sirens.find(p => p.entity_id === entityId)
            : cameraPins.find(p => p.entity_id === entityId);
        if (existing) {
          selectPin(pinType, existing.id);
          renderZones(); renderZonesEditor();
          return;
        }
        // Enter placement mode
        placingPinType   = pinType;
        placingEntityId  = entityId;
        placingZoneId    = selectedZone.id;
        activePinId      = null; activePinType = null;
        // Show crosshair on all SVGs
        document.querySelectorAll('#zonesSvg, .fp-svg').forEach(s => s.style.cursor = 'crosshair');
        showToast(`Click the map to place ${pinType === 'light' ? '💡' : '🔊'} ${entityId.split('.').pop()}`, 'info');
      };
    });
  }

  function addDevice(entityId) {
    entityId = entityId.trim();
    if (!entityId) return;
    if (!(selectedZone[devType] || []).includes(entityId)) {
      selectedZone[devType] = [...(selectedZone[devType] || []), entityId];
      saveZone(selectedZone);
      if (devType === "sensors") {
        subscribeHAEntities();
        // If this entity isn't in haStates yet (brand new / never seen), fetch it
        // so getZoneState doesn't immediately fault due to !st
        if (!haStates[entityId] && haConnected) {
          fetchSingleEntityState(entityId);
        }
      }
    }
    input.value = "";
    if (resultsEl) { resultsEl.innerHTML = ""; resultsEl.style.display = "none"; }
    refreshList();
  }

  function runSearch(q) {
    if (!resultsEl) return;
    const query = q.trim().toLowerCase();
    if (!query) { resultsEl.style.display = "none"; return; }
    let candidates = [];
    if (haConnected && Object.keys(haStates).length > 0) {
      candidates = Object.keys(haStates)
        .filter(id => {
          const low = id.toLowerCase();
          // Exclude Overwatch's own entities from the picker (circular reference prevention)
          if (low.startsWith("switch.overwatch_") ||
              low.startsWith("binary_sensor.overwatch_") ||
              low.startsWith("camera.overwatch_alert_")) return false;
          return low.includes(query);
        })
        .slice(0, 25)
        .map(id => ({ id, state: haStates[id]?.state || "—", friendly: haStates[id]?.attributes?.friendly_name || "" }));
    } else {
      candidates = [{ id: query, state: "add manually", friendly: "Press Enter to add" }];
    }
    if (!candidates.length) candidates = [{ id: query, state: "not found", friendly: "Press Enter to add anyway" }];
    resultsEl.innerHTML = candidates.map(c => `
      <div class="entity-search-result" data-entity-id="${escapeHtml(c.id)}">
        <span class="entity-search-id">${escapeHtml(c.id)}</span>
        <span class="entity-search-state">${escapeHtml(c.state)}</span>
        ${c.friendly ? `<span class="entity-search-friendly">${escapeHtml(c.friendly)}</span>` : ""}
      </div>`).join("");
    resultsEl.style.display = "block";
    resultsEl.querySelectorAll(".entity-search-result").forEach(el => {
      el.onclick = () => addDevice(el.dataset.entityId);
    });
  }

  let debounce = null;
  input.oninput = () => { clearTimeout(debounce); debounce = setTimeout(() => runSearch(input.value), 120); };
  input.onkeydown = e => {
    if (e.key === "Enter") {
      e.preventDefault();
      const first = resultsEl?.querySelector(".entity-search-result");
      addDevice(first ? first.dataset.entityId : input.value);
    }
    if (e.key === "Escape") { if (resultsEl) { resultsEl.style.display = "none"; } input.value = ""; }
  };
  document.addEventListener("pointerdown", function outside(e) {
    if (!input.contains(e.target) && !(resultsEl && resultsEl.contains(e.target))) {
      if (resultsEl) resultsEl.style.display = "none";
      document.removeEventListener("pointerdown", outside);
    }
  });
  refreshList();
}

/* ─── ENTITY SEARCH (legacy alias kept so old references don't throw) ──── */
function bindEntitySearch(zone) { bindDeviceSearch(zone, "entitySearchInput", "entitySearchResults", "sensors", "zoneEntityList"); }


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
