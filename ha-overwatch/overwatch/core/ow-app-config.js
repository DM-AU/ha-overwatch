/* HA Overwatch: dashboard runtime, part 2 of 10 (split from app.js). YAML parser, loading and applying ui.yaml, sidebar, zoom and pan, polling, coordinate helpers.
 * Classic script sharing globals with the other parts; load order is set in index.html and cameras.html. */
/* ─── YAML PARSER (flat key: value, handles colon-containing values) ── */
function parseYaml(text) {
  const lines = text.split("\n");
  const out = {};
  for (let raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line === "ui:") continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx < 0) continue;
    const key = line.slice(0, colonIdx).trim();
    if (!key || key.includes(" ")) continue;
    const vRaw = line.slice(colonIdx + 1).trim();
    let v = vRaw.replace(/\s+#.*$/, "");           // strip inline comments
    v = v.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1"); // strip quotes
    if (v === "")      { out[key] = "";    continue; }
    if (v === "true")  { out[key] = true;  continue; }
    if (v === "false") { out[key] = false; continue; }
    const num = Number(v);
    out[key] = (!isNaN(num) && v !== "") ? num : v;
  }
  return out;
}

/* ─── LOAD CONFIG ─────────────────────────────────────────── */
let lastConfigHash = "";

async function loadConfig() {
  try {
    const res = await fetch(apiPath("ow/ui-config") + "?v=" + Date.now());
    if (!res.ok) return;
    const text = await res.text();
    // Simple hash to detect changes
    const hash = text.length + "|" + text.slice(0, 120) + text.slice(-60);
    if (hash === lastConfigHash) return;
    lastConfigHash = hash;
    lastConfig = text;
    const parsed = parseYaml(text);
    uiConfig = { ...uiConfig, ...parsed };
    applyConfig();
  } catch { /* ignore */ }
}


function getSidebarCollapsedPreference() {
  const saved = localStorage.getItem("ow_sidebar_collapsed");
  if (saved === "true") return true;
  if (saved === "false") return false;
  // Dashboard-safe default: first load starts with the sidebar closed.
  return true;
}

function setSidebarCollapsedPreference(collapsed) {
  localStorage.setItem("ow_sidebar_collapsed", collapsed ? "true" : "false");
  uiConfig.sidebar_collapsed = !!collapsed;
}

/* ─── APPLY CONFIG ────────────────────────────────────────── */
function applyConfig() {
  const root = document.documentElement;
  root.style.setProperty("--sidebar-icon-size", uiConfig.sidebar_icon_size + "px");
  root.style.setProperty("--sidebar-icon-padding", uiConfig.sidebar_icon_padding + "px");
  root.style.setProperty("--map-icon-size", uiConfig.map_icon_size + "px");

  // Apply colour overrides from config
  const colorMap = {
    "--color-triggered-person":  "color_triggered_person",
    "--color-triggered-motion":  "color_triggered_motion",
    "--color-triggered-door":    "color_triggered_door",
    "--color-triggered-window":  "color_triggered_window",
    "--color-triggered-smoke":   "color_triggered_smoke",
    "--color-triggered-co":      "color_triggered_co",
    "--color-triggered-default": "color_triggered_default",
    "--color-zone-normal":       "color_zone_normal",
    "--color-zone-triggered":    "color_zone_triggered",
    "--color-zone-fault":        "color_zone_fault",
    "--color-zone-bypassed":     "color_zone_bypassed",
    "--color-zone-armed":        "color_zone_armed",
    "--color-door-open":         "color_on_door",
    "--color-door-closed":       "color_off_door",
  };
  for (const [cssVar, cfgKey] of Object.entries(colorMap)) {
    // Check localStorage override first (set by settings colour pickers)
    const lsKey = 'ow_' + cfgKey;
    const val = localStorage.getItem(lsKey) || uiConfig[cfgKey];
    if (val) root.style.setProperty(cssVar, val);
  }

  const statusEl = document.getElementById("statusText");
  if (statusEl) statusEl.textContent = uiConfig.status;

  const fp = document.getElementById("floorplanImage");
  if (fp && uiConfig.floorplan) {
    // v0.05.35.07: if floors are loaded, the active floor owns the image.
    // Prevent config polling from reverting the map image to the default floorplan.
    const activeFloorPlan = (typeof activeFloor === 'function' ? activeFloor()?.floorplan : null) || uiConfig.floorplan;
    const fpPath   = apiPath(activeFloorPlan);
    const newBase  = fpPath.split("?")[0];
    const curBase  = fp.src.split("?")[0].replace(window.location.origin, "").replace(/^\/api\/hassio_ingress\/[^/]+/, "");
    if (!fp.dataset.loaded || !fp.src.includes(encodeURIComponent(activeFloorPlan).replace(/%20/g, " ").split("/").pop().split("?")[0])) {
      fp.src = fpPath + "?v=" + Date.now();
      fp.dataset.loaded = "1";
      fp.onload = initFloorplan;
    } else if (!fp.dataset.initialized) {
      fp.dataset.initialized = "1";
      initFloorplan();
    }
  }

  const sidebar = document.getElementById("sidebarEl");
  if (sidebar) {
    sidebar.classList.remove("left", "right");
    sidebar.classList.add(uiConfig.sidebar_position || "right");

    // Per-browser dashboard preference. If no preference exists yet, default closed.
    // Do not let ui.yaml polling reopen the sidebar on wall dashboards.
    const collapsed = getSidebarCollapsedPreference();
    uiConfig.sidebar_collapsed = collapsed;
    if (collapsed) {
      sidebar.classList.add("collapsed");
      updateExpandBtn(true);
    } else {
      sidebar.classList.remove("collapsed");
      updateExpandBtn(false);
    }
  }

  restartPolling();

  // Re-connect HA if credentials changed — skip in Direct Mode (backend handles HA), add-on mode, or already connected
  if (!IS_DIRECT_MODE && !haConnected && isAddonMode === false && uiConfig.ha_url && uiConfig.ha_token) {
    connectHA();
  }

  // Re-apply alarm status in case alarm_entity or alarm_entity_inverted changed in config
  if (haConnected) {
    const alarmEntity = uiConfig.alarm_entity;
    if (alarmEntity && haStates[alarmEntity]) {
      updateStatusFromAlarm(alarmEntity, haStates[alarmEntity]);
    } else {
      const autoAlarm = Object.keys(haStates).find(id => id.startsWith("alarm_control_panel."));
      if (autoAlarm) updateStatusFromAlarm(autoAlarm, haStates[autoAlarm]);
    }
    subscribeHAEntities(); // re-register alarm entity in subscription set
  }

  applyStatusVisibility();
}

function applyStatusVisibility() {
  // Zone status bar + dropdown
  const hideZone = localStorage.getItem("ow_hide_zone_status") === "true";
  const statusBar = document.getElementById("statusBar");
  const statusDd  = document.getElementById("statusDropdown");
  if (statusBar) statusBar.style.display = hideZone ? "none" : "";
  if (statusDd && hideZone) statusDd.style.display = "none";

  // Camera status — button rendered by cameras.js; hide by known IDs or sibling of dropdown
  const hideCam  = localStorage.getItem("ow_hide_camera_status") === "true";
  const camStatusDd  = document.getElementById("camStatusDd");
  // Try known wrapper ID first, then fall back to the dropdown's parent
  const camStatusBar = document.getElementById("camStatusBar")
    || (camStatusDd ? camStatusDd.previousElementSibling : null);
  if (camStatusBar) camStatusBar.style.display = hideCam ? "none" : "";
  if (camStatusDd) camStatusDd.style.display = hideCam ? "none" : (camStatusDd.style.display === "none" ? "none" : "");
}

/* ─── EXPAND / COLLAPSE SIDEBAR ───────────────────────────── */
/* updateExpandBtn moved to modules/ow-sidebar.js */
/* bindSidebarToggle moved to modules/ow-sidebar.js */
/* ─── ZOOM / PAN ──────────────────────────────────────────── */
// Strategy: transform the entire #floorplanWrapper (image + SVG overlay together).
// This means zones ALWAYS align perfectly at any zoom/pan — no coordinate math needed for rendering.
// Points are stored in "natural image px" space (image at scale=1, origin top-left of wrapper).

function applyTransform() {
  const wrapper = document.getElementById("floorplanWrapper");
  if (wrapper) wrapper.style.transform = `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`;
  if (editorMode) renderZones();
}

function saveZoom() {
  localStorage.setItem("zoomScale", zoom.scale);
  localStorage.setItem("zoomX", zoom.x);
  localStorage.setItem("zoomY", zoom.y);
}

function loadZoom() {
  zoom.scale = Number(localStorage.getItem("zoomScale")) || 1;
  zoom.x     = Number(localStorage.getItem("zoomX"))     || 0;
  zoom.y     = Number(localStorage.getItem("zoomY"))     || 0;
  applyTransform();
}

function bindZoomControls() {
  const zoomIn    = document.getElementById("zoomIn");
  const zoomOut   = document.getElementById("zoomOut");
  const zoomReset = document.getElementById("zoomReset");
  if (!zoomIn) return;

  function zoomAroundCenter(factor) {
    if (mapLocked && !editorMode) return;
    const panel = document.getElementById("mapPanel");
    const vw = (panel && panel.offsetWidth > 0) ? panel.offsetWidth : window.innerWidth;
    const vh = (panel && panel.offsetHeight > 0) ? panel.offsetHeight : window.innerHeight;
    const cx = vw / 2, cy = vh / 2;
    zoom.x = cx - (cx - zoom.x) * factor;
    zoom.y = cy - (cy - zoom.y) * factor;
    zoom.scale = Math.min(10, Math.max(0.1, zoom.scale * factor));
    applyTransform(); saveZoom();
  }

  zoomIn.onclick    = () => zoomAroundCenter(1.15);
  zoomOut.onclick   = () => zoomAroundCenter(1 / 1.15);
  zoomReset.onclick = () => {
    if (mapLocked && !editorMode) return;
    const wrapper = document.getElementById("floorplanWrapper");
    const img     = document.getElementById("floorplanImage");
    if (wrapper && img) {
      const panel = document.getElementById("mapPanel");
      const vw = (panel && panel.offsetWidth > 0) ? panel.offsetWidth : window.innerWidth;
      const vh = (panel && panel.offsetHeight > 0) ? panel.offsetHeight : window.innerHeight;
      const iw = img.naturalWidth  || img.offsetWidth;
      const ih = img.naturalHeight || img.offsetHeight;
      zoom.scale = Math.min(vw / iw, vh / ih, 1);
      zoom.x = (vw - iw * zoom.scale) / 2;
      zoom.y = (vh - ih * zoom.scale) / 2;
    } else {
      zoom.scale = 1; zoom.x = 0; zoom.y = 0;
    }
    applyTransform(); saveZoom();
  };

  // Map lock button
  const lockBtn = document.getElementById('mapLockBtn');
  function applyLockState() {
    const icon = document.getElementById('mapLockIcon');
    if (!icon) return;
    if (mapLocked) {
      // Locked padlock
      icon.innerHTML = `
        <rect x="5" y="11" width="14" height="10" rx="2" stroke="rgba(255,200,0,0.9)" stroke-width="2"/>
        <path d="M8 11V7a4 4 0 0 1 8 0v4" stroke="rgba(255,200,0,0.9)" stroke-width="2" stroke-linecap="round"/>
        <circle cx="12" cy="16" r="1.5" fill="rgba(255,200,0,0.9)"/>`;
      lockBtn?.classList.add('active');
    } else {
      // Unlocked padlock
      icon.innerHTML = `
        <rect x="5" y="11" width="14" height="10" rx="2" stroke="rgba(255,255,255,0.9)" stroke-width="2"/>
        <path d="M8 11V7a4 4 0 0 1 7.9-.9" stroke="rgba(255,255,255,0.9)" stroke-width="2" stroke-linecap="round"/>
        <circle cx="12" cy="16" r="1.5" fill="rgba(255,255,255,0.9)"/>`;
      lockBtn?.classList.remove('active');
    }
  }
  if (lockBtn) {
    applyLockState();
    lockBtn.onclick = () => {
      mapLocked = !mapLocked;
      localStorage.setItem('ow_map_locked', mapLocked ? 'true' : 'false');
      applyLockState();
      // Update handle cursors
      const splitH = document.getElementById('splitHandle');
      if (splitH) splitH.style.cursor = mapLocked ? 'default' : '';
      document.querySelectorAll('.floor-panel-handle').forEach(h => {
        h.style.cursor = mapLocked ? 'default' : '';
      });
    };
  }
}

function bindPan() {
  const outer = document.querySelector(".main") || document.body;
  let dragging = false, startX = 0, startY = 0;

  outer.addEventListener("pointerdown", e => {
    // In multi-panel mode, floor panels handle their own pan
    if (getNumPanels() > 1 && e.target.closest('.floor-panel')) return;
    // Don't pan when interacting with map pins
    if (e.target.closest('[data-pin]')) return;
    // Don't pan when map is locked
    if (mapLocked && !editorMode) return;
    if (editorMode) {
      const t = e.target;
      // Don't start pan on zone handles, or on polygons while editing points (they drag the zone).
      // Otherwise a drag that starts on a zone pans the map; a tap selects the zone (#65).
      if (t.classList.contains("zone-handle")) return;
      if (t.classList.contains("zone-polygon") && isEditingPoints) return;
      if (isCreatingZone) return;
      if (e.target.closest(".zones-editor")) return;
    }
    if (e.target.closest(".search-panel, .settings-panel, .log-panel, .sidebar, .zoom-controls, .status-bar, .expand-btn")) return;
    dragging = true;
    startX = e.clientX - zoom.x;
    startY = e.clientY - zoom.y;
    outer.setPointerCapture(e.pointerId);
  });

  outer.addEventListener("pointermove", e => {
    if (!dragging) return;
    if (getNumPanels() > 1) { dragging = false; return; }
    zoom.x = e.clientX - startX;
    zoom.y = e.clientY - startY;
    applyTransform();
  });

  outer.addEventListener("pointerup", () => {
    if (!dragging) return;
    dragging = false;
    saveZoom();
  });

  // Issue 6: mouse wheel zoom around cursor
  outer.addEventListener("wheel", e => {
    if (e.target.closest(".zones-editor, .search-panel, .settings-panel, .log-panel, .sidebar, .zoom-controls")) return;
    if (mapLocked && !editorMode) return; // locked
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const rect   = outer.getBoundingClientRect();
    const cx     = e.clientX - rect.left;
    const cy     = e.clientY - rect.top;
    const newScale = Math.min(10, Math.max(0.1, zoom.scale * factor));
    // Zoom around cursor
    zoom.x = cx - (cx - zoom.x) * (newScale / zoom.scale);
    zoom.y = cy - (cy - zoom.y) * (newScale / zoom.scale);
    zoom.scale = newScale;
    // Clamp so map can't fly off-screen
    const img = document.getElementById('floorplanImage') || document.querySelector('.fp-img');
    if (img && img.naturalWidth) {
      const iw = img.naturalWidth * zoom.scale;
      const ih = img.naturalHeight * zoom.scale;
      const margin = 100;
      zoom.x = Math.min(rect.width  - margin, Math.max(-(iw - margin), zoom.x));
      zoom.y = Math.min(rect.height - margin, Math.max(-(ih - margin), zoom.y));
    }
    applyTransform();
    saveZoom();
  }, { passive: false });
}

/* ─── POLLING ─────────────────────────────────────────────── */
function restartPolling() {
  if (pollingTimer) clearInterval(pollingTimer);
  pollingTimer = setInterval(loadConfig, uiConfig.polling_interval * 1000);
}

/* ─── COORDINATE HELPERS ──────────────────────────────────── */
// Convert viewport screen coords → wrapper-local image coords
function screenToFloorplan(sx, sy) {
  return {
    x: (sx - zoom.x) / zoom.scale,
    y: (sy - zoom.y) / zoom.scale,
  };
}

// Not needed for rendering (SVG is inside the transformed wrapper)
// but kept for focusZone / animateZoomTo compatibility
function floorplanToScreen(fx, fy) {
  return {
    x: fx * zoom.scale + zoom.x,
    y: fy * zoom.scale + zoom.y,
  };
}
