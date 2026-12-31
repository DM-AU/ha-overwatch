/* HA Overwatch: zone editor, part 1 of 4. Editor state, dragging and resizing, and renderZonesEditor,
 * which builds the editor from the panel markup (ow-zed-panels.js) and wires it (ow-zed-bind-*.js).
 * Classic script: functions are global. See README.md in this folder. */

/* ─── ZONES EDITOR PANEL (draggable) ──────────────────────── */
let editorPosRestored = false;
let editorDrag = { active: false, startX: 0, startY: 0 };
let editorSize = { w: 600, h: 560 };
let editorPos  = { x: 20, y: 70 };

// Restore saved editor size and position
(function() {
  const sw = localStorage.getItem('editorW'), sh = localStorage.getItem('editorH');
  if (sw) editorSize.w = Math.max(240, parseInt(sw));
  if (sh) editorSize.h = Math.max(300, parseInt(sh));
  const sx = localStorage.getItem('editorX'), sy = localStorage.getItem('editorY');
  if (sx !== null) editorPos.x = Math.max(0, Math.min(window.innerWidth  - 50, parseInt(sx)));
  if (sy !== null) editorPos.y = Math.max(0, Math.min(window.innerHeight - 50, parseInt(sy)));
})();

function makeDraggableEditor(containerEl) {
  const container = containerEl || document.getElementById("zonesEditorContainer");
  if (!container) return;
  const panel = container.querySelector(".zones-editor");
  const titlebar = container.querySelector(".zones-editor-titlebar");
  if (!panel || !titlebar) return;

  // Restore saved position only once per session
  if (!editorPosRestored) {
    editorPosRestored = true;
    const savedX = localStorage.getItem("editorX");
    const savedY = localStorage.getItem("editorY");
    if (savedX !== null) editorPos.x = Math.max(0, Math.min(window.innerWidth  - 50, parseInt(savedX)));
    if (savedY !== null) editorPos.y = Math.max(0, Math.min(window.innerHeight - 50, parseInt(savedY)));
  }

  panel.style.left = editorPos.x + "px";
  panel.style.top  = editorPos.y + "px";

  // Remove any old listeners by cloning the titlebar (simplest approach)
  const newTitlebar = titlebar.cloneNode(true);
  titlebar.parentNode.replaceChild(newTitlebar, titlebar);

  newTitlebar.addEventListener("pointerdown", e => {
    // Don't drag if clicking the close button
    if (e.target.closest(".zones-editor-close") || zedIsPhone()) return;
    editorDrag.active = true;
    editorDrag.startX = e.clientX - editorPos.x;
    editorDrag.startY = e.clientY - editorPos.y;
    newTitlebar.setPointerCapture(e.pointerId);
    e.preventDefault();
  });

  newTitlebar.addEventListener("pointermove", e => {
    if (!editorDrag.active) return;
    editorPos.x = Math.max(0, Math.min(window.innerWidth  - 50, e.clientX - editorDrag.startX));
    editorPos.y = Math.max(0, Math.min(window.innerHeight - 50, e.clientY - editorDrag.startY));
    panel.style.left = editorPos.x + "px";
    panel.style.top  = editorPos.y + "px";
  });

  newTitlebar.addEventListener("pointerup", () => {
    editorDrag.active = false;
    localStorage.setItem("editorX", editorPos.x);
    localStorage.setItem("editorY", editorPos.y);
  });

  // Re-wire close button on the cloned titlebar
  const closeBtn = newTitlebar.querySelector("#zonesCloseBtn");
  if (closeBtn) {
    closeBtn.onclick = () => {
      editorMode = false;
      isCreatingZone = false;
      isEditingPoints = false;
      currentNewZone = null;
      activePinId = null; activePinType = null;
      placingPinType = null; placingEntityId = null;
      editorPosRestored = false;
      setZoneSvgInteractionState();
      const zonesBtn = document.getElementById("zonesBtn");
      if (zonesBtn) zonesBtn.classList.remove("active");
      closeDoorLinksPopover();
      renderZonesEditor();
      renderZones();
    };
  }
}

/* ─── PIN RENDERING (LIGHTS & SIRENS) ────────────────────── */
// panelIdx: undefined = single panel, number = multi-panel index

function renderZonesEditor(force = false) {
  const container = document.getElementById("zonesEditorContainer");
  if (!container) return;

  const turned = zedPhoneBefore(container);   // on a phone: is this another page?
  if (!editorMode) { container.innerHTML = ""; return; }

  // Don't blow away DOM while the user is interacting with editor controls.
  if (!force && !turned && zoneEditorHasActiveControl(container)) {
    refreshEntityStateDots(container);
    return;
  }
  const __zedScrollState = captureZoneEditorScrollState(container);

  const selectedZone  = selectedZoneId  ? zones.find(z => z.id === selectedZoneId)   : null;
  const selectedGroup = selectedGroupId ? groups.find(g => g.id === selectedGroupId) : null;

  const needsPoints   = selectedZone && (selectedZone.points || []).length < 3;
  const editPtsLabel  = isCreatingZone ? "✔ Finish shape" : isEditingPoints ? "✔ Done Editing" : needsPoints ? "Add Points" : "Edit Zone";
  const hasSelection = !!(selectedZone || selectedGroup || activePinId);
  // Use saved size if user has customised it, otherwise default narrow when nothing selected
  // When something is selected, guarantee both panels fit
  const editorW = hasSelection ? Math.max(editorSize.w, 420) : 260;
  const editorH = editorSize.h;

  container.innerHTML = `
    <div class="zones-editor" style="left:${editorPos.x}px;top:${editorPos.y}px;width:${editorW}px;height:${editorH}px;">
      <div class="zones-editor-titlebar">
        <h3>Zones ${floors.length > 1 ? `<span style="font-size:var(--text-note);font-weight:400;color:#a9adb2;margin-left:6px;">— ${escapeHtml(activeFloor()?.name || '')}</span>` : ''}</h3>
        <button class="zones-editor-close" id="zonesCloseBtn" title="Close editor">✕</button>
      </div>
      <div class="zed-body">
        <!-- LEFT PANEL -->
          <div class="zed-left" style="${(!selectedZone && !selectedGroup && !activePinId) ? 'border-right:none;width:100%;' : '' }">
          ${floors.length > 1 ? (
            '<div style="padding:4px 8px;border-bottom:1px solid rgba(255,255,255,0.06);display:flex;align-items:center;gap:4px;">'
            + '<select id="editorFloorSelect" style="flex:1;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:5px 8px;color:#fff;font-size:var(--text-small);">'
            + floors.map(f => '<option value="' + f.id + '"' + (f.id === activeFloorId ? ' selected' : '') + '>' + escapeHtml(f.name) + (zedInboxCount(zedFloorZones(f.id)) ? ` (${zedInboxCount(zedFloorZones(f.id))} to sort out)` : '') + '</option>').join('')
            + '</select>'
            + (!IS_DIRECT_MODE ? '<button id="floorConfigZedBtn" title="Configure floor" style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:5px 8px;color:#888;font-size:var(--text-small);cursor:pointer;flex-shrink:0;">⚙</button>' : '')
            + '</div>'
          ) : (!IS_DIRECT_MODE ? '<div style="padding:4px 8px;border-bottom:1px solid rgba(255,255,255,0.06);display:flex;justify-content:flex-end;"><button id="floorConfigZedBtn" title="Configure floor" style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:5px 8px;color:#888;font-size:var(--text-small);cursor:pointer;">⚙ Configure floor</button></div>' : '')}
          <div class="zed-list" id="zonesList">${zedZoneListHtml()}</div>
          <div class="zed-actions">
            <button id="addGroupBtn">+ Group</button>
            <button id="addZoneBtn">+ Zone</button>
            ${!IS_DIRECT_MODE ? '<button id="addFloorZedBtn">+ Floor</button>' : ''}
            ${selectedZone ? `<button id="editPointsBtn" style="${isEditingPoints ? 'border-color:rgba(255,204,0,0.5);color:#ffcc00;' : ''}">${editPtsLabel}</button>` : ""}
            ${selectedZone ? `<button id="undoZonesBtn" title="Undo last change">↩ Undo</button>` : ""}
            ${(selectedZone || selectedGroup) ? `<button id="deleteZoneBtn" class="danger">Delete</button>` : ""}
          </div>
        </div>
        <!-- RIGHT PANEL — completely hidden when nothing selected -->
        <div class="zed-right" style="${(!selectedZone && !selectedGroup && !activePinId) ? 'display:none;' : ''}">${activePinId ? zedPinPanelHtml() : zedRightPanelHtml(selectedZone, selectedGroup)}</div>
      </div>
      <div class="zed-resize-handle" id="zedResizeHandle"></div>
    </div>
  `;

  restoreZoneEditorScrollState(container, __zedScrollState);

  zedBindCommon(container, selectedZone, selectedGroup);
  zedBindGroup(selectedZone, selectedGroup);
  zedBindPin();
  zedBindZone(selectedZone);
  zedBindFrame(container);
  zedPhoneAfter(container, selectedZone, selectedGroup, turned);
}

/* ── New states from Home Assistant ──
 * They arrive several times a second, so they never rebuild the editor: that would lose a tap halfway, the focus and the
 * place somebody scrolled to. Only what shows a state changes, at most four times a second. */
let _zedLiveTimer = null;
function refreshZonesEditorLive() {
  if (!editorMode || _zedLiveTimer) return;
  _zedLiveTimer = setTimeout(() => {
    _zedLiveTimer = null;
    const container = document.getElementById("zonesEditorContainer"), list = container?.querySelector("#zonesList");
    if (!editorMode || !list) return;
    const fresh = document.createElement("template"), rows = ".zones-list-item, .zed-group-header";
    fresh.innerHTML = zedZoneListHtml();
    const now = [...list.querySelectorAll(rows)], next = [...fresh.content.querySelectorAll(rows)];
    // Other zones than before (a zone was added, another floor): that is for the redraw of whatever changed them.
    if (now.length === next.length) now.forEach((row, i) => { if (row.dataset.zoneId === next[i].dataset.zoneId && row.innerHTML !== next[i].innerHTML) row.innerHTML = next[i].innerHTML; });
    refreshZoneDeviceStates(container);
    const armed = (id, on) => { const box = document.getElementById(id); if (box && box !== document.activeElement) box.checked = on; };
    const zone = zones.find(z => z.id === selectedZoneId), group = groups.find(g => g.id === selectedGroupId);
    if (zone) armed("zoneEnabledToggle", zoneIsEnabled(zone));
    const members = (group?.zone_ids || []).map(id => zones.find(z => z.id === id)).filter(Boolean);
    if (group) armed("groupArmedToggle", members.length > 0 && members.every(z => getZoneState(z) !== "disabled"));
  }, 250);
}

/* ── Wiring shared by every view: list clicks, floors, add/delete, edit points ── */
function zedBindCommon(container, selectedZone, selectedGroup) {
  // ── Wire events ────────────────────────────────────────────
  // Zone list item clicks
  container.querySelectorAll(".zones-list-item").forEach(item => {
    item.onclick = () => {
      selectedZoneId  = item.dataset.zoneId;
      selectedGroupId = null;
      activePinId     = null; activePinType = null; // deselect any pin
      isCreatingZone = false; currentNewZone = null;
      renderZones(); renderZonesEditor();
    };
  });

  // Group header clicks
  container.querySelectorAll(".zed-group-header[data-group-id]").forEach(hdr => {
    hdr.onclick = (e) => {
      const gid = hdr.dataset.groupId;
      const key = hdr.dataset.storageKey;
      // If clicking the chevron area (right side), toggle collapse only
      const chevron = hdr.querySelector(".zed-chevron");
      const membersEl = container.querySelector(`.zed-group-members[data-group-id="${gid}"]`);
      if (membersEl && key) {
        const collapsed = membersEl.style.display === "none";
        membersEl.style.display = collapsed ? "" : "none";
        if (chevron) chevron.style.transform = `rotate(${collapsed ? "0" : "-90"}deg)`;
        localStorage.setItem(key, collapsed ? "expanded" : "collapsed");
      }
      // Also select the group (show right panel)
      selectedGroupId = gid;
      selectedZoneId  = null;
      activePinId = null; activePinType = null;
      renderZones();
      // Re-render only the left panel actions + right panel without blowing away the list
      // Full re-render needed to show right panel
      renderZonesEditor();
    };
  });

  // Floor selector — switches active floor, reloads floorplan and re-renders zone list
  document.getElementById("editorFloorSelect")?.addEventListener("change", e => {
    setActiveFloor(e.target.value);
    selectedZoneId  = null;
    selectedGroupId = null;
    activePinId = null; activePinType = null;
    isCreatingZone = false; currentNewZone = null;
    renderZonesEditor(true);
    renderZones();
  });

  // Floor config button (⚙ inline in floor selector)
  document.getElementById("floorConfigZedBtn")?.addEventListener("click", () => {
    openFloorConfigPanel(activeFloorId || floors[0]?.id);
  });

  // Add Floor
  document.getElementById("addFloorZedBtn")?.addEventListener("click", async () => {
    const name = prompt("New floor name:", "New Floor");
    if (!name?.trim()) return;
    const id = "floor_" + Date.now();
    const newFloor = { id, name: name.trim(), floorplan: null, ha_floor_id: null, ha_auto_add_areas: true, ha_linked_area_ids: [] };
    const res = await saveFloor(newFloor);
    if (res?.floors) { floors.length = 0; res.floors.forEach(f => floors.push(f)); }
    setActiveFloor(id);
    // Open config panel immediately so user can set floorplan image
    renderZonesEditor();
    openFloorConfigPanel(id);
  });

  // Add Zone
  document.getElementById("addZoneBtn")?.addEventListener("click", () => {
    const id = "zone_" + Date.now();
    const nz = { id, name: freeSwitchName("zone", id, "New Zone"), colorHex: "#0096ff", color: hexToRgba("#0096ff", 0.25),
                 points: [], sensors: [], cameras: [], lights: [], sirens: [], enabled: true, hidden: false,
                 floor_id: activeFloorId || null };
    pushUndo(); zones.push(nz);
    selectedZoneId = id; selectedGroupId = null;
    isCreatingZone = true; isEditingPoints = false; currentNewZone = nz;
    saveZone(nz); renderZones(); renderZonesEditor();
    scheduleHAReload(); // new zone = new HA entity needed
  });

  // Add Group
  document.getElementById("addGroupBtn")?.addEventListener("click", () => {
    const id = "grp_" + Date.now();
    const ng = { id, name: freeSwitchName("group", id, "New Group"), colorHex: "#ff3b30", zone_ids: [] };
    groups.push(ng);
    selectedGroupId = id; selectedZoneId = null;
    saveGroup(ng); renderZonesEditor();
  });

  // Add Light / Add Siren — now triggered via 📍 button in zone's Lights/Sirens tab

  // Delete
  document.getElementById("deleteZoneBtn")?.addEventListener("click", () => {
    if (selectedGroup && !selectedZone) {
      if (!confirm(`Delete group "${selectedGroup.name}"?`)) return;
      deleteGroup(selectedGroupId);
      groups = groups.filter(g => g.id !== selectedGroupId);
      selectedGroupId = null;
      renderZonesEditor();
    } else if (selectedZone) {
      if (zedIsPhone() && !confirm(`Delete zone "${selectedZone.name || selectedZone.id}"?`)) return;   // Undo is not in the list there
      pushUndo();
      deleteZoneFile(selectedZoneId);
      zones = zones.filter(z => z.id !== selectedZoneId);
      // Remove from any group
      groups.forEach(g => { g.zone_ids = (g.zone_ids||[]).filter(id => id !== selectedZoneId); saveGroup(g); });
      selectedZoneId = null; isCreatingZone = false; isEditingPoints = false; currentNewZone = null;
      renderZones(); renderZonesEditor();
      scheduleHAReload(); // zone deleted — remove HA entity
    }
  });

  // Edit Zone points
  document.getElementById("editPointsBtn")?.addEventListener("click", () => {
    const zone = zones.find(z => z.id === selectedZoneId);
    if (isCreatingZone && currentNewZone && currentNewZone === zone) { zedFinishShape(); return; }
    if (zone && (zone.points || []).length < 3) {
      // Zone not complete yet — resume creation mode so more points can be added
      isCreatingZone  = true;
      isEditingPoints = false;
      currentNewZone  = zone;
    } else {
      isEditingPoints = !isEditingPoints;
      isCreatingZone  = false;
      currentNewZone  = null;
    }
    renderZones(); renderZonesEditor();
  });
}

/* ── Undo, export, resize handle, dragging ── */
function zedBindFrame(container) {
  // ── Undo / Export ────────────────────────────────────────
  document.getElementById("undoZonesBtn")?.addEventListener("click", undoZones);

  const exportBtn = document.getElementById("exportZonesBtn");
  if (exportBtn) {
    exportBtn.onclick = () => {
      const blob = new Blob([generateZonesYaml()], { type: "text/yaml" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = "zones_export.yaml"; a.click();
      URL.revokeObjectURL(url);
    };
    // Import button
    if (!document.getElementById("importZonesBtn")) {
      const importBtn = document.createElement("button");
      importBtn.id = "importZonesBtn"; importBtn.textContent = "Import YAML";
      const importInput = document.createElement("input");
      importInput.id = "importZonesFile"; importInput.type = "file"; importInput.accept = ".yaml,.yml,.txt"; importInput.style.display = "none";
      exportBtn.insertAdjacentElement("afterend", importBtn);
      importBtn.insertAdjacentElement("afterend", importInput);
      importBtn.onclick = () => importInput.click();
      importInput.onchange = () => {
        const file = importInput.files[0]; if (!file) return;
        const reader = new FileReader();
        reader.onload = e => { try { importZonesFromYaml(e.target.result); } catch {} };
        reader.readAsText(file);
      };
    }
  }

  // ── Resize handle (bottom-right corner) ──────────────────
  const resizeHandle = document.getElementById("zedResizeHandle");
  if (resizeHandle) {
    let resizing = false, rsx = 0, rsy = 0, rsw = 0, rsh = 0;
    resizeHandle.addEventListener("pointerdown", e => {
      resizing = true; rsx = e.clientX; rsy = e.clientY;
      rsw = editorSize.w; rsh = editorSize.h;
      resizeHandle.setPointerCapture(e.pointerId);
      e.stopPropagation(); e.preventDefault();
    });
    resizeHandle.addEventListener("pointermove", e => {
      if (!resizing) return;
      editorSize.w = Math.max(240, rsw + (e.clientX - rsx));
      editorSize.h = Math.max(300, rsh + (e.clientY - rsy));
      const panel = container.querySelector(".zones-editor");
      if (panel) { panel.style.width = editorSize.w + "px"; panel.style.height = editorSize.h + "px"; }
    });
    resizeHandle.addEventListener("pointerup", () => { resizing = false; localStorage.setItem("editorW", editorSize.w); localStorage.setItem("editorH", editorSize.h); });
  }

  // Restore draggable
  const titlebar = container.querySelector(".zones-editor-titlebar");
  if (titlebar && !titlebar._draggableWired) {
    makeDraggableEditor(container);
    titlebar._draggableWired = true;
  }
}
