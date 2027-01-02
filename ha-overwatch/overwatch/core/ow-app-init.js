/* HA Overwatch: dashboard runtime, part 10 of 10 (split from app.js). Search UI and floor switcher bindings, zone editor map helpers, live refresh, start-up (init) and view mode. Load last.
 * Classic script sharing globals with the other parts; load order is set in index.html and cameras.html. */
/* ─── SEARCH UI BINDINGS ──────────────────────────────────── */
/* bindCommonSidebarButtons moved to modules/ow-sidebar.js */
// ── Floor switcher flyout ────────────────────────────────────
function bindFloorSwitcher() {
  const btn = document.getElementById("floorsBtn");
  if (!btn) return;

  // Show/hide button based on floor count
  function updateFloorBtn() {
    btn.style.display = floors.length > 1 ? "" : "none";
    // Update active state
    btn.classList.toggle("active", document.getElementById("floorFlyout") !== null);
  }
  updateFloorBtn();
  // Re-check when floors change
  window._updateFloorBtn = updateFloorBtn;

  btn.onclick = (e) => {
    e.stopPropagation();
    const existing = document.getElementById("floorFlyout");
    if (existing) { existing.remove(); btn.classList.remove("active"); phoneShade(); return; }
    btn.classList.add("active");
    renderFloorFlyout();
  };
}

/* ─── FLOOR CONFIG PANEL moved to modules/ow-settings.js ───────────────────────── */
/* ─── HA AREA SYNC HELPERS moved to modules/ow-settings.js ───────────────────────── */
function renderFloorFlyout() {
  const existing = document.getElementById("floorFlyout");
  if (existing) existing.remove();

  const btn     = document.getElementById("floorsBtn");
  const sidebar = document.getElementById("sidebarEl");
  if (!btn || !sidebar) return;

  const flyout = document.createElement("div");
  flyout.id = "floorFlyout";
  flyout.style.cssText = `
    position:fixed;
    background:rgba(14,14,14,0.97);
    border:1px solid rgba(255,255,255,0.12);
    border-radius:12px;
    padding:8px;
    z-index:500;
    min-width:180px;
    box-shadow:0 8px 32px rgba(0,0,0,0.6);
    backdrop-filter:blur(10px);
  `;

  // Position next to the button
  const btnRect     = btn.getBoundingClientRect();
  const isLeft      = sidebar.classList.contains("left");
  flyout.style.top  = Math.round(btnRect.top) + "px";
  if (isLeft) {
    flyout.style.left = Math.round(btnRect.right + 8) + "px";
  } else {
    flyout.style.right = Math.round(window.innerWidth - btnRect.left + 8) + "px";
  }

  // Build floor items
  floors.forEach((f, fi) => {
    const floorZones  = zones.filter(z => z.floor_id === f.id || (!z.floor_id && fi === 0));
    const hasTriggered = floorZones.some(z => getZoneState(z) === "triggered");
    const allDisabled  = floorZones.length > 0 && floorZones.every(z => getZoneState(z) === "disabled");
    const hasFault     = floorZones.some(z => getZoneState(z) === "fault");
    const dotColour    = hasTriggered ? "#ff3b30" : hasFault ? "#ff9500" : allDisabled ? "#555" : "#7cc0ff";

    const row = document.createElement("button");
    const isActive = f.id === activeFloorId;
    row.style.cssText = `
      display:flex;align-items:center;gap:10px;width:100%;
      background:${isActive ? "rgba(0,150,255,0.15)" : "transparent"};
      border:1px solid ${isActive ? "rgba(0,150,255,0.35)" : "transparent"};
      border-radius:8px;padding:8px 10px;cursor:pointer;
      color:${isActive ? "#fff" : "rgba(255,255,255,0.7)"};
      font-size:var(--text-main);font-weight:${isActive ? "600" : "400"};
      text-align:left;transition:background 0.15s;
    `;
    row.onmouseover = () => { if (!isActive) row.style.background = "rgba(255,255,255,0.06)"; };
    row.onmouseout  = () => { if (!isActive) row.style.background = "transparent"; };

    row.innerHTML = `
      <span style="width:8px;height:8px;border-radius:50%;background:${dotColour};flex-shrink:0;display:inline-block;${hasTriggered ? "animation:pulse-dot 0.8s infinite;" : ""}"></span>
      <span style="flex:1;">${escapeHtml(f.name)}</span>
      <span style="font-size:var(--text-note);color:#a9adb2;">${floorZones.length} zone${floorZones.length !== 1 ? "s" : ""}</span>
    `;

    row.onclick = () => {
      setActiveFloor(f.id);
      if (editorMode) renderZonesEditorStable();
      flyout.remove();
      document.getElementById("floorsBtn")?.classList.remove("active");
      phoneShade();
    };

    flyout.appendChild(row);
  });

  document.body.appendChild(flyout);
  phoneShade();

  // Dismiss on outside click
  setTimeout(() => {
    document.addEventListener("pointerdown", function dismiss(e) {
      if (!flyout.contains(e.target) && e.target.id !== "floorsBtn" && e.target.id !== "phoneShade") {
        flyout.remove();
        document.getElementById("floorsBtn")?.classList.remove("active");
        document.removeEventListener("pointerdown", dismiss);
      }
    });
  }, 0);
}

function bindSearchUI() {
  const searchPanelHtml = `
    <div class="search-panel" id="searchPanel" aria-hidden="true">
      <div class="search-header" id="searchTitlebar">
        <span class="search-title">Search</span>
        <button class="search-close" id="searchCloseBtn">✕</button>
      </div>
      <input type="text" class="search-input" id="searchInput" placeholder="Zone name or entity…" autocomplete="off">
      <div class="search-results" id="searchResults"></div>
      <div class="search-hint">Search zones and entities</div>
    </div>
  `;
  document.body.insertAdjacentHTML("beforeend", searchPanelHtml);

  // Make search panel draggable (issue 9)
  const panel    = document.getElementById("searchPanel");
  const titlebar = document.getElementById("searchTitlebar");
  makeDraggable(panel, titlebar, "searchPanel");

  const searchBtn   = document.getElementById("searchBtn");

  if (searchBtn)   searchBtn.onclick   = () => setSearchOpen(!searchOpen);

  document.getElementById("searchCloseBtn").onclick = () => setSearchOpen(false);
  panel.addEventListener("pointerdown", e => e.stopPropagation());

  const input = document.getElementById("searchInput");
  input.oninput = () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => runSearch(input.value), 80);
  };
  input.onkeydown = e => { if (e.key === "Escape") setSearchOpen(false); };

  document.addEventListener("pointerdown", e => {
    if (!searchOpen) return;
    if (panel.contains(e.target)) return;
    if (searchBtn && searchBtn.contains(e.target)) return;
    setSearchOpen(false);
  });
}


/* ─── ZONE EDITOR MAP INTERACTION HELPERS ─────────────────── */
function setZoneSvgInteractionState() {
  const enabled = editorMode ? 'all' : 'none';
  document.querySelectorAll('#zonesSvg, .fp-svg').forEach(svg => {
    svg.style.pointerEvents = enabled;
    if (!editorMode) svg.style.cursor = '';
  });
}

function clearZoneEditorSelection(render = true) {
  selectedZoneId = null;
  selectedGroupId = null;
  highlightedZoneId = null;
  highlightedUntil = 0;
  highlightedGroupId = null;
  highlightedGroupUntil = 0;
  isEditingPoints = false;
  activePinId = null;
  activePinType = null;
  placingPinType = null;
  placingEntityId = null;
  placingZoneId = null;
  _placingExistingPinId = null;
  document.querySelectorAll('#zonesSvg, .fp-svg').forEach(svg => { svg.style.cursor = ''; });
  if (render) {
    renderZones();
    renderZonesEditorStable();
  }
}

/* ─── ZONES BUTTON ACTIVE STATE ───────────────────────────── */
function bindZonesButton() {
  const zonesBtn = document.getElementById("zonesBtn");
  if (!zonesBtn) return;
  zonesBtn.onclick = () => {
    editorMode = !editorMode;
    isCreatingZone = false;
    isEditingPoints = false;
    currentNewZone = null;
    if (editorMode) {
      editorPosRestored = false; // allow position restore on open
      // Load HA registry for floor/area linking (non-blocking)
      if (!_haRegistry.loaded) loadHARegistry().then(() => renderZonesEditorStable());
    }
    zonesBtn.classList.toggle("active", editorMode);
    setZoneSvgInteractionState();
    renderZonesEditorStable();
    renderZones();
  };
}

/* ─── LIVE REFRESH ────────────────────────────────────────── */
// Zone flash interval is declared alongside renderZones above.
// This stub kept for clarity.
function startLiveRefresh() { /* flash driven by interval in renderZones block */ }

/* ─── INIT ────────────────────────────────────────────────── */
function initFloorplan() {
  const img     = document.getElementById("floorplanImage");
  const wrapper = document.getElementById("floorplanWrapper");
  const svg     = document.getElementById("zonesSvg");
  if (!img || !wrapper || !svg) return;

  function getPanelSize() {
    // Use the map panel dimensions — not the full viewport
    const panel = document.getElementById("mapPanel") || document.querySelector(".split-panel-map");
    if (panel && panel.offsetWidth > 0) {
      return { vw: panel.offsetWidth, vh: panel.offsetHeight };
    }
    return { vw: window.innerWidth, vh: window.innerHeight };
  }

  function onLoad() {
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    if (!iw || !ih) return;

    wrapper.style.width  = iw + "px";
    wrapper.style.height = ih + "px";
    svg.setAttribute("width",  iw);
    svg.setAttribute("height", ih);
    svg.setAttribute("viewBox", `0 0 ${iw} ${ih}`);

    if (!localStorage.getItem("zoomScale")) {
      const { vw, vh } = getPanelSize();
      zoom.scale = Math.min(vw / iw, vh / ih, 1);
      zoom.x = (vw - iw * zoom.scale) / 2;
      zoom.y = (vh - ih * zoom.scale) / 2;
      applyTransform();
    } else {
      loadZoom();
    }
    renderZones();
  }

  if (img.complete && img.naturalWidth) {
    onLoad();
  } else {
    img.onload = onLoad;
  }
}

async function init() {
  // Unified page — always load floorplan sidebar
  await loadModule("sidebarContainer", "sidebar.html");

  if (!document.getElementById("sidebarEl")) {
    console.warn('[HA-Overwatch] sidebarEl not found — check module paths');
  }

  await loadModule("expandBtnContainer", "expand-btn.html");
  await loadModule("statusContainer", "status.html");
  await loadModule("zonesEditorContainer", "zones-editor.html");

  bindZoomControls();
  bindZoomControlsMultiPanel(); // wraps zoom/reset for multi-panel mode
  bindPan();
  // initFloorplan() called after loadFloors() so the saved floor image is used
  bindZonesButton();
  bindStatusBar();
  refreshMonitoringStatusBar();
  applyStatusVisibility(); // apply hide prefs after DOM is ready
  bindSearchUI();

  bindSidebarToggle();
  bindCommonSidebarButtons();
  bindFloorSwitcher();
  initViewToggle();  // apply startup view mode, wire split handle drag
  // Hide zones editor button for non-admin (direct browser access)
  if (IS_DIRECT_MODE) {
    const zonesBtn = document.getElementById("zonesBtn");
    if (zonesBtn) zonesBtn.style.display = "none";
  }

  // Automations button — admin only (hidden in direct/public mode)
  const automationsBtn = document.getElementById("automationsBtn");
  if (automationsBtn) {
    if (IS_DIRECT_MODE) {
      automationsBtn.style.display = "none"; // hide completely in direct/public mode
    } else {
      automationsBtn.onclick = () => {
        if (window.OW_Automations?.toggle) {
          window.OW_Automations.toggle();
        }
      };
    }
  }

  
  // Alarms button — admin only (hidden in direct/public mode)
  const alarmsBtn = document.getElementById("alarmsBtn");
  if (alarmsBtn) {
    if (IS_DIRECT_MODE) {
      alarmsBtn.style.display = "none";
    } else {
      alarmsBtn.onclick = () => {
        if (window.OW_Alarms?.toggle) window.OW_Alarms.toggle();
      };
    }
  }

await loadZones();
  await loadGroups();
  await loadFloors();   // sets activeFloorId, loads correct floor image, calls initFloorplan
  await loadLights();
  await loadSirens();
  await loadCameraPins();
  await loadDoorPins();
  // Load low-res camera map from dedicated file
  try {
    const r = await fetch(apiPath("ow/cam-low-res-map") + "?v=" + Date.now());
    camLowResMap = r.ok ? await r.json() : {};
  } catch { try { camLowResMap = JSON.parse(uiConfig.cam_low_res_map || '{}'); } catch { camLowResMap = {}; } }
  if (window.setCamLowResMap) window.setCamLowResMap(camLowResMap);
  if (window.OW) window.OW.uiConfig = { ...uiConfig, cam_low_res_map: JSON.stringify(camLowResMap) };

  await loadArmAllowedIps();
  window._updateFloorBtn?.(); // show/hide floor switcher based on floor count
  bindZonesSvgEvents();
  applyFloorPanels();   // build single or multi-panel layout based on saved settings
  renderZonesEditorStable();
  renderZones();
  await loadConfig();

  await startServerHealthCheck();

  if (!haConnected) {
    if (IS_DIRECT_MODE) {
      startDirectModePoller(); // Direct Mode: poll /ow/states, no WebSocket
    } else {
      connectHA();             // Ingress Mode: WebSocket via proxy
    }
  }

  startLiveRefresh();
  logEvent("info", "HA-Overwatch initialised.", "system");

  subscribeHAEntities();

  // ── Expose shared state for cameras.js ─────────────────────
  // These are live references — cameras.js reads them directly.
  window.OW = {
    get zones()         { return zones; },
    get groups()        { return groups; },
    get floors()        { return floors; },
    get activeFloorId() { return activeFloorId; },
    activeFloor,
    setActiveFloor,
    get haStates()      { return haStates; },
    get haConnected()   { return haConnected; },
    get uiConfig()      { return uiConfig; },
    get masterEnabled() { return masterEnabled; },
    get isAddonMode()   { return isAddonMode; },
    isEntityTriggered,
    zoneTriggerEntities,
    zoneActiveTriggerEntity,
    isEntityGhosted,
    get cameraMerges()  { return cameraMerges; },
    preserveEntitiesOnHAAreaAssignment,
    getZoneState,
    apiPath,
    logEvent,
    renderSettingsPanel,
    renderLogPanel,
    getHASocket: () => haSocket,
    // sendHA shared with cameras.js — MUST use this, not raw haSocket.send,
    // to avoid "Identifier values have to increase" errors (shared haMsgId counter)
    sendHA,
  };
  window.renderSettingsPanel      = renderSettingsPanel;
  window.renderLogPanel           = renderLogPanel;
  window.isAddonMode              = isAddonMode;
  window.bindSidebarToggle        = bindSidebarToggle;
  window.bindCommonSidebarButtons = bindCommonSidebarButtons;
  window.setViewMode              = setViewMode;   // so cameras.js view buttons work
}

/* ─── VIEW MODE (Map / Split / Cameras) ───────────────────── */
const VIEW_MODES = ['map', 'split', 'cameras'];

function getViewMode() {
  const saved = localStorage.getItem('ow_view_mode') || 'map';
  return VIEW_MODES.includes(saved) ? saved : 'map';
}

function setViewMode(mode) {
  localStorage.setItem('ow_view_mode', mode);
  // Remove all view classes, add the right one
  document.body.classList.remove('view-map', 'view-cameras', 'view-split');
  document.body.classList.add(`view-${mode}`);
  // Update toggle button states
  document.querySelectorAll('.view-toggle-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === mode);
  });
  // Resize floorplan if switching to map or split
  if (mode === 'map' || mode === 'split') {
    setTimeout(() => fitFloorplanToPanel(), 50);
  }
  // Notify cameras.js
  if (window.camUpdate) window.camUpdate();
}

function initViewToggle() {
  // Restore split direction and apply startup view — no floating widget
  const savedDir = localStorage.getItem('ow_split_dir') || 'h';
  document.body.setAttribute('data-split-dir', savedDir);
  applySplitPct(parseFloat(localStorage.getItem('ow_split_pos') || '50'));

  // Apply startup view mode — default to split-h if nothing saved
  const startMode = localStorage.getItem('ow_view_mode') || 'split';
  setViewMode(startMode);

  // Split handle drag
  const handle = document.getElementById('splitHandle');
  if (handle) {
    let dragging = false, startPos = 0, startPct = 50;
    let rafPending = false;

    handle.addEventListener('pointerdown', e => {
      if (mapLocked) return; // locked
      dragging  = true;
      handle.classList.add('dragging');
      const isV = document.body.getAttribute('data-split-dir') === 'v';
      startPos  = isV ? e.clientY : e.clientX;
      startPct  = parseFloat(localStorage.getItem('ow_split_pos') || '50');
      handle.setPointerCapture(e.pointerId);
      e.preventDefault();
    });

    handle.addEventListener('pointermove', e => {
      if (!dragging) return;
      const root  = document.getElementById('splitRoot');
      if (!root) return;
      const isV   = document.body.getAttribute('data-split-dir') === 'v';
      const total = isV ? root.offsetHeight : root.offsetWidth;
      const delta = isV ? e.clientY - startPos : e.clientX - startPos;
      const pct   = Math.max(20, Math.min(80, startPct + (delta / total * 100)));
      applySplitPct(pct);
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(() => { rafPending = false; fitFloorplanToPanel(); });
      }
    });

    handle.addEventListener('pointerup', () => {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove('dragging');
      const root = document.getElementById('splitRoot');
      const pct  = parseFloat(root?.style.getPropertyValue('--split-pct') || '50');
      localStorage.setItem('ow_split_pos', pct.toFixed(1));
      fitFloorplanToPanel();
    });
  }
}
function fitFloorplanToPanel() {
  // Multi-panel mode — fit each panel independently
  if (getNumPanels() > 1 && document.querySelector('.floor-panel')) {
    const n = getNumPanels();
    for (let i = 0; i < n; i++) fitPanelToContainer(i);
    return;
  }
  const img = document.getElementById('floorplanImage');
  if (!img || !img.naturalWidth) return;
  const panel = document.getElementById('mapPanel');
  const vw = (panel && panel.offsetWidth  > 0) ? panel.offsetWidth  : window.innerWidth;
  const vh = (panel && panel.offsetHeight > 0) ? panel.offsetHeight : window.innerHeight;
  const iw = img.naturalWidth, ih = img.naturalHeight;
  zoom.scale = Math.min(vw / iw, vh / ih, 1);
  zoom.x = (vw - iw * zoom.scale) / 2;
  zoom.y = (vh - ih * zoom.scale) / 2;
  applyTransform();
  renderZones();
}

function applySplitPct(pct) {
  const root = document.getElementById('splitRoot');
  if (root) root.style.setProperty('--split-pct', `${pct.toFixed(1)}%`);
}


window.addEventListener("DOMContentLoaded", init);
