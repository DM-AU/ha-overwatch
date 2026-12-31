/* HA Overwatch: dashboard runtime, part 5 of 10 (split from app.js). Zone state change tracking and logging, auto floor switching, zone rendering, YAML export, zone editor DOM preservation.
 * Classic script sharing globals with the other parts; load order is set in index.html and cameras.html. */
/* ─── ZONE STATE CHANGE TRACKING & LOGGING ────────────────── */
// Called after every HA state update (not from the render loop).
// Compares all zone states against previous, logs transitions, starts fades.
function checkZoneStateChanges() {
  if (!haConnected) return;
  for (const zone of zones) {
    const sensors = zoneDetectingEntities(zone);
    const zoneDoorPins = doorPins.filter(p => doorPinZoneIds(p).includes(zone.id));
    // Compute raw state without the prev-state side effects
    let state = "normal";
    if (getZoneState(zone) === "disabled") {
      state = "disabled";
    } else {
      const anyTriggered = sensors.some(isEntityTriggered) || zoneDoorPins.some(isDoorTriggeredForZone);
      const anyUnavailable = !!zoneFaultEntity(zone);
      if (anyTriggered)   state = "triggered";
      else if (anyUnavailable) state = "fault";
    }

    const prev = zonePrevState[zone.id];

    // Normal → Triggered: clear any stale fade (zone is lit up again)
    if (prev !== "triggered" && state === "triggered") {
      delete zoneFadeState[zone.id]; // cancel any in-progress fade
      const triggeredEntity = sensors.find(isEntityTriggered) || sensors[0];
      const type            = detectEntityType(triggeredEntity || "");
      const zoneColour      = resolveColour(entityTypeColour(type));
      logEvent(
        "warn",
        `Detecting — ${triggeredEntity || "unknown"}`,
        "zone",
        { zoneName: zone.name || zone.id, zoneColour, entityId: triggeredEntity }
      );
      syncZoneToHA(zone, "triggered");
    }

    // Triggered → anything else (cleared): always start a fresh fade
    if (prev === "triggered" && state !== "triggered") {
      const type       = detectEntityType(sensors[0] || "");
      const zoneColour = resolveColour(entityTypeColour(type));
      // Fade in the colour the zone was drawn in (a door-only zone has no sensors[0]).
      // A zone left clear for a door (Settings "Zone flash for doors and windows") has nothing to fade.
      if (!(doorZoneFlashMode() === 'never' && !zoneLitState[zone.id])) startZoneFade(zone.id, zoneLitState[zone.id]?.hex || zoneColour); // always fresh — prev trigger cleared
      logEvent(
        "ok",
        `Clear`,
        "zone",
        { zoneName: zone.name || zone.id, zoneColour }
      );
      syncZoneToHA(zone, state);
    }

    // Normal → Fault (new offline entity)
    if (prev !== "fault" && state === "fault") {
      const offlineEntity = zoneFaultEntity(zone);
      logEvent(
        "warn",
        `Fault — ${offlineEntity || "unknown"}`,
        "zone",
        { zoneName: zone.name || zone.id, zoneColour: "#ff9500", entityId: offlineEntity }
      );
      syncZoneToHA(zone, "fault");
    }

    // Fault → normal/cleared
    if (prev === "fault" && state === "normal") {
      logEvent(
        "ok",
        `Fault cleared`,
        "zone",
        { zoneName: zone.name || zone.id, zoneColour: "#ff9500" }
      );
      syncZoneToHA(zone, "normal");
    }

    zonePrevState[zone.id] = state;
  }

  // ── Auto floor switching ──────────────────────────────────────
  if (floors.length > 1 && localStorage.getItem("ow_auto_floor") === "true") {
    _evaluateAutoFloor();
  }
}

// Auto floor switch state
let _autoFloorStayTimer   = null;
let _autoFloorReturnTimer = null;
let _autoFloorLocked      = false; // true while stay timer is running

function _evaluateAutoFloor() {
  // Find all currently triggered zones and their floors
  const triggered = zones.filter(z => {
    const state = getZoneState(z);
    return state === "triggered";
  });

  if (triggered.length === 0) {
    // Nothing triggered — if we're not locked, nothing to do
    // If stay timer already running, let it run
    return;
  }

  // Collision resolution: armed beats disarmed, then most recent sensor change
  function zoneScore(z) {
    const isArmed  = getZoneState(z) !== "disabled";
    const sensors  = z.sensors || [];
    const lastSeen = sensors.reduce((best, sid) => {
      const st = haStates[sid];
      if (!st) return best;
      const ts = new Date(st.last_changed || 0).getTime();
      return ts > best ? ts : best;
    }, 0);
    return { isArmed, lastSeen };
  }

  const winner = triggered.sort((a, b) => {
    const sa = zoneScore(a), sb = zoneScore(b);
    if (sa.isArmed !== sb.isArmed) return sa.isArmed ? -1 : 1;
    return sb.lastSeen - sa.lastSeen;
  })[0];

  const fi    = floors.findIndex(f => f.id === winner.floor_id) >= 0
    ? floors.findIndex(f => f.id === winner.floor_id)
    : 0;
  const targetFloorId = floors[fi]?.id;

  if (!targetFloorId || targetFloorId === activeFloorId) {
    // Already on the right floor — reset stay timer
    if (_autoFloorStayTimer) { clearTimeout(_autoFloorStayTimer); _autoFloorStayTimer = null; }
    _startStayTimer();
    return;
  }

  // Switch to winning floor
  _autoFloorLocked = true;
  if (_autoFloorReturnTimer) { clearTimeout(_autoFloorReturnTimer); _autoFloorReturnTimer = null; }
  setActiveFloor(targetFloorId);
  renderZones();
  if (editorMode) renderZonesEditorStable();
  if (document.getElementById("floorFlyout")) renderFloorFlyout();

  _startStayTimer();
}

function _startStayTimer() {
  if (_autoFloorStayTimer) clearTimeout(_autoFloorStayTimer);
  const staySecs = parseInt(localStorage.getItem("ow_floor_stay_secs") || "30");
  _autoFloorStayTimer = setTimeout(() => {
    _autoFloorStayTimer = null;
    _startReturnTimer();
  }, staySecs * 1000);
}

function _startReturnTimer() {
  if (_autoFloorReturnTimer) clearTimeout(_autoFloorReturnTimer);
  const returnSecs = parseInt(localStorage.getItem("ow_floor_return_secs") || "60");
  _autoFloorReturnTimer = setTimeout(() => {
    _autoFloorReturnTimer = null;
    _autoFloorLocked = false;
    const defaultFloorId = localStorage.getItem("ow_default_floor") || floors[0]?.id;
    if (defaultFloorId && defaultFloorId !== activeFloorId) {
      setActiveFloor(defaultFloorId);
      renderZones();
      if (editorMode) renderZonesEditorStable();
      if (document.getElementById("floorFlyout")) renderFloorFlyout();
    }
  }, returnSecs * 1000);
}
// Flash phase: alternates between high/low opacity — JS-driven, no CSS animation needed
let flashPhase = false;
setInterval(() => {
  flashPhase = !flashPhase;
  if (haConnected || Object.keys(zoneFadeState).length > 0) renderZones();

  // Live-update all dots in the dropdown if it's open
  if (haConnected) {
    const dd = document.getElementById("statusDropdown");
    if (dd && dd.style.display !== "none") {

      // ── Zone member dots ───────────────────────────────────
      dd.querySelectorAll(".zone-list-dot[data-zone-id]").forEach(dot => {
        const zone = zones.find(z => z.id === dot.dataset.zoneId);
        if (!zone) return;
        const st = getZoneState(zone);
        const isOff = getZoneState(zone) === "disabled";
        const activeEntity = zoneActiveTriggerEntity(zone);
        const anyActive = !!activeEntity;
        const isDisarmedActive = isOff && anyActive;
        const isTriggered = st === "triggered";
        dot.classList.toggle("flashing", isTriggered || isDisarmedActive);
        dot.style.background = isTriggered
          ? "#ff3b30"
          : isDisarmedActive
          ? resolveColour(entityTypeColourOff(detectEntityType(activeEntity || "door")))
          : st === "fault" ? "#ff9500"
          : isOff ? (zone.colorHex || "#0096ff")  // disarmed + clear → zone colour dimmed
          :          "#7cc0ff";                     // on + clear → blue
        dot.style.opacity = (isOff && !isDisarmedActive) ? "0.3" : "1";
      });

      // ── Group dots ─────────────────────────────────────────
      dd.querySelectorAll(".zone-list-dot[data-group-dot]").forEach(dot => {
        const gid = dot.dataset.groupDot;
        let members;
        if (gid === "__ungrouped") {
          const groupedIds = new Set(groups.flatMap(g => g.zone_ids || []));
          members = zones.filter(z => !groupedIds.has(z.id));
        } else {
          const group = groups.find(g => g.id === gid);
          if (!group) return;
          members = (group.zone_ids || []).map(id => zones.find(z => z.id === id)).filter(Boolean);
          dot._groupHex = group.colorHex || "#ff3b30";
        }
        const groupHex = dot._groupHex || "#888";

        if (!members.length) {
          dot.style.background = groupHex;
          dot.style.opacity = "0.3";
          dot.classList.remove("flashing");
          return;
        }

        const anyTriggered  = members.some(z => getZoneState(z) === "triggered");
        const allArmed      = members.every(z => getZoneState(z) !== 'disabled');
        const allDisarmed   = members.every(z => getZoneState(z) === "disabled");
        const someArmed     = !allArmed && !allDisarmed; // mixed

        // Colour logic:
        // Detecting → red, flashing. All on → blue. Some on → orange. All off → group colour (dimmed)
        const colour  = allDisarmed  ? groupHex
                      : anyTriggered ? "#ff3b30"
                      : someArmed    ? "#ff9500"
                      :                "#7cc0ff";
        const opacity = allDisarmed ? 0.35 : 1;
        const flash   = anyTriggered && !allDisarmed;

        dot.classList.toggle("flashing", flash);
        dot.style.background = colour;
        dot.style.opacity    = String(opacity);
      });
    }

    // Update status bar dot
    const dotEl = document.getElementById("statusDot");
    if (dotEl) {
      const anyTriggered = zones.some(z => getZoneState(z) === "triggered");
      if (anyTriggered) dotEl.classList.add("triggered");
      else if (!dotEl.classList.contains("armed-away") && !dotEl.classList.contains("armed-home")) {
        dotEl.classList.remove("triggered");
      }
    }
    refreshMonitoringStatusBar();
  }
}, 700);

function renderZones() {
  if (_pinDragging) return; // never re-render during drag — would remove dragged element
  // In multi-panel mode, render to each panel's SVG instead of the single zonesSvg
  if (getNumPanels() > 1 && document.querySelector('.floor-panel')) {
    renderAllPanelZones();
    return;
  }
  _renderZonesInternal();
  renderPins(); // render lights & sirens on single panel
}

// Internal zone drawing — draws into whatever element currently has id="zonesSvg"
// Called by renderZones() (single panel) and renderPanelZones() (multi-panel via ID swap)
function _renderZonesInternal(targetSvg) {
  const svg = targetSvg || document.getElementById("zonesSvg");
  if (!svg) return;
  // Clear SVG — but preserve any pin element currently being dragged
  if (_pinDragging) {
    // Remove everything EXCEPT the currently dragged pin element
    Array.from(svg.childNodes).forEach(child => {
      if (child.dataset?.pinId !== undefined && child === svg.querySelector(`[data-pin-id="${_draggingPinId}"]`)) return;
      svg.removeChild(child);
    });
  } else {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
  }

  const now = Date.now();
  const showHighlight      = highlightedZoneId  && now < highlightedUntil;
  const showGroupHighlight = highlightedGroupId && now < highlightedGroupUntil;

  // ── Group member highlight layer ────────────────────────────
  // Works in both editor mode (selectedGroupId) and live mode (highlightedGroupId from dropdown).
  const _curFloorId   = activeFloorId;
  const _isFirstFloor = !_curFloorId || floors.length === 0 || floors[0]?.id === _curFloorId;
  const activeGrpId  = (editorMode && selectedGroupId) ? selectedGroupId
                     : showGroupHighlight ? highlightedGroupId : null;
  if (activeGrpId) {
    const activeGrp = groups.find(g => g.id === activeGrpId);
    if (activeGrp) {
      const grpHex = activeGrp.colorHex || "#ff3b30";

      // Single fill-only pass — no per-polygon strokes so overlaps never show seams
      const fillGroup = document.createElementNS("http://www.w3.org/2000/svg", "g");
      fillGroup.setAttribute("fill", grpHex);
      fillGroup.setAttribute("fill-opacity", "0.72");
      fillGroup.setAttribute("stroke", "none");
      fillGroup.setAttribute("style", `filter: drop-shadow(0 0 3px ${grpHex})`);

      let hasMembers = false;
      (activeGrp.zone_ids || []).forEach(zid => {
        const zone = zones.find(z => z.id === zid);
        if (!zone || !zone.points?.length || zone.hidden) return;
        // Filter by floor: zones with floor_id only show on their assigned floor
        if (floors.length > 1 && zone.floor_id && zone.floor_id !== _curFloorId) return;
        const poly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
        poly.setAttribute("points", zone.points.map(p => `${p.x},${p.y}`).join(" "));
        fillGroup.appendChild(poly);
        hasMembers = true;
      });

      if (hasMembers) svg.appendChild(fillGroup);
    }
  }

  // Flash mode: 'zone' = only the triggered zone flashes, 'group' = all zones in the group flash
  const flashMode = localStorage.getItem('ow_flash_mode') || 'zone';
  const groupFlashZoneIds = new Set();
  if (flashMode === 'group') {
    zones.forEach(zone => {
      if (haConnected && getZoneState(zone) === 'triggered') {
        // Find which group this zone belongs to and add all member zones
        const parentGroup = groups.find(g => (g.zone_ids || []).includes(zone.id));
        if (parentGroup) {
          (parentGroup.zone_ids || []).forEach(id => groupFlashZoneIds.add(id));
        } else {
          groupFlashZoneIds.add(zone.id); // ungrouped — flash itself
        }
      }
    });
  }

  // Filter to active floor — zones with no floor_id belong to the first floor
  // Exception: in multi-panel mode, unassigned zones show on ALL panels so
  // panels aren't empty before users assign zones to floors.
  const currentFloorId = _curFloorId;
  const isFirstFloor   = _isFirstFloor;
  const inMultiPanel   = getNumPanels() > 1 && document.querySelector('.floor-panel');

  const handles = [];   // above every zone: one drawn later would cover the points of the zone being edited
  zones.forEach(zone => {
    const zoneFloor = zone.floor_id;
    if (currentFloorId && floors.length > 1) {
      // Zones with floor_id: only show on their assigned floor's panel
      if (zoneFloor && zoneFloor !== currentFloorId) return;
      // Zones without floor_id: belong to first floor only
      if (!zoneFloor && !isFirstFloor) return;
    }

    const pts = zone.points || [];
    if (!pts.length) return;


    const isSelected     = zone.id === selectedZoneId;
    const isHighlight    = showHighlight && zone.id === highlightedZoneId;
    const zoneState    = getZoneState(zone);
    const isDisabled   = zoneState === "disabled";
    const isHidden     = zone.hidden === true;
    const isTriggered  = haConnected && zoneState === "triggered";
    // Fault display must be independent from armed/disarmed state. getZoneState()
    // returns "disabled" before evaluating sensors when the zone is disarmed,
    // so render-time fault detection checks sensor availability directly.
    const hasUnavailableSensor = !!zoneFaultEntity(zone);
    const isFault      = haConnected && (zoneState === "fault" || hasUnavailableSensor);
    const fadeAlpha    = getZoneFadeAlpha(zone.id);
    const isFading     = fadeAlpha > 0;
    const showInLive   = isHighlight || isTriggered || isFault || isFading;

    // Hidden zones: never show in live mode, show faded outline in editor only
    if (isHidden && !editorMode) return;
    // In live mode: show all non-hidden zones (disarmed zones show with off-colours)
    if (!editorMode && !pts.length) return;

    // Group member zones are already rendered by the group layer above.
    // Skip individual rendering for them (unless they are also the selected zone).
    const activeGrp2 = (editorMode && selectedGroupId) ? groups.find(g => g.id === selectedGroupId)
                     : (showGroupHighlight && highlightedGroupId) ? groups.find(g => g.id === highlightedGroupId)
                     : null;
    if (activeGrp2 && (activeGrp2.zone_ids || []).includes(zone.id) && !isSelected && editorMode) return;

    const pointsStr = pts.map(p => `${p.x},${p.y}`).join(" ");

    const poly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    poly.setAttribute("points", pointsStr || "0,0");
    poly.dataset.zoneId = zone.id;

    let litHex = ""; // set when this zone is drawn lit in live mode (see noteZoneLit)
    let cls = "zone-polygon";
    if (editorMode && isSelected) cls += " selected";
    if (isHighlight) cls += " zone-highlight";
    poly.setAttribute("class", cls);

    if (isHighlight) {
      // Highlight: zone's own colour at strong opacity + glow, matching editor selected-zone style
      const hex = zone.colorHex || "#0096ff";
      poly.style.fill        = hexToRgba(hex, 0.72);
      poly.style.stroke      = hex;
      poly.style.strokeWidth = String(2.5 / zoom.scale);
      poly.style.filter      = `drop-shadow(0 0 4px ${hex})`;

    } else if (isHidden && editorMode) {
      // Hidden zone in editor: very faint dotted outline, not interactive
      poly.style.fill             = "rgba(80,80,80,0.06)";
      poly.style.stroke           = "rgba(80,80,80,0.20)";
      poly.style.strokeWidth      = String(1 / zoom.scale);
      poly.style.strokeDasharray  = String(4 / zoom.scale) + " " + String(6 / zoom.scale);
      poly.style.pointerEvents    = "none";

    } else if (isDisabled && editorMode) {
      // Disarmed zone in editor: preserve the configured zone colour, but dim/dash it
      // so the user can still see/edit zone geometry without implying the zone is armed.
      const hex = zone.colorHex || "#0096ff";
      if (isSelected) {
        poly.style.fill        = hexToRgba(hex, 0.55);
        poly.style.stroke      = hex;
        poly.style.strokeWidth = String(2.5 / zoom.scale);
      } else {
        poly.style.fill        = hexToRgba(hex, 0.16);
        poly.style.stroke      = hexToRgba(hex, 0.48);
        poly.style.strokeWidth = String(1 / zoom.scale);
      }
      poly.style.strokeDasharray = String(6 / zoom.scale) + " " + String(4 / zoom.scale);

    } else if (!editorMode && (isTriggered || (flashMode === 'group' && groupFlashZoneIds.has(zone.id) && haConnected))
               && !(doorZoneFlashMode() === 'never' && isTriggered && zoneOnlyDoorsActive(zone))) {
      const triggeredEntity = zoneActiveTriggerEntity(zone)
        || zoneActiveTriggerEntity(zones.find(z => groupFlashZoneIds.has(z.id) && getZoneState(z) === 'triggered'));
      const type = detectEntityType(triggeredEntity || "door");
      const hex  = resolveColour(entityTypeColour(type));
      const fillAlpha   = flashPhase ? 0.18 : 0.65;
      litHex = hex;
      poly.style.transition  = 'none'; // bypass CSS transition so flash is instant
      poly.style.fill        = hexToRgba(hex, fillAlpha);
      poly.style.stroke      = hexToRgba(hex, fillAlpha * 0.7);
      poly.style.strokeWidth = String(1 / zoom.scale);

    } else if (isFading) {
      const fadeHex = zoneFadeState[zone.id]?.hex || "#ff3b30";
      // Stroke fades in exact lockstep with fill
      poly.style.fill        = hexToRgba(fadeHex, fadeAlpha * 0.75);
      poly.style.stroke      = hexToRgba(fadeHex, fadeAlpha * 0.4);
      poly.style.strokeWidth = String(1 / zoom.scale);

    } else if (isFault) {
      // Fault: flash between dark orange and bright yellow for clear distinction
      poly.style.transition  = 'none';
      poly.style.fill        = flashPhase ? 'rgba(255,200,0,0.65)' : 'rgba(255,120,0,0.28)';
      poly.style.stroke      = flashPhase ? 'rgba(255,220,0,0.9)'  : 'rgba(255,120,0,0.5)';
      poly.style.strokeWidth = String(1.5 / zoom.scale);

    } else if (editorMode) {
      const hex = zone.colorHex || "#0096ff";
      if (isSelected) {
        // Selected zone: strong highlight matching group member style
        poly.style.fill        = hexToRgba(hex, 0.72);
        poly.style.stroke      = hex;
        poly.style.strokeWidth = String(2.5 / zoom.scale);
      } else {
        poly.style.fill        = hexToRgba(hex, 0.18);
        poly.style.stroke      = hexToRgba(hex, 0.35);
        poly.style.strokeWidth = String(1 / zoom.scale);
      }
    } else {
      // Live mode — transparent unless a sensor/door/window is active
      const activeEntity = zoneActiveTriggerEntity(zone);
      const anyActive = !!activeEntity;
      const hideDisarmedFlash = localStorage.getItem('ow_hide_disarmed_flash') === 'true';
      const doorsOnly = anyActive && doorZoneFlashMode() !== 'always' && zoneOnlyDoorsActive(zone);
      if (anyActive && isDisabled && !hideDisarmedFlash && !doorsOnly) {
        // Disarmed zone with active sensor/door/window — flash in off-colour
        const type = detectEntityType(activeEntity || "door");
        const hex  = resolveColour(entityTypeColourOff(type));
        const fillAlpha = flashPhase ? 0.15 : 0.45;
        litHex = hex;
        poly.style.fill        = hexToRgba(hex, fillAlpha);
        poly.style.stroke      = hexToRgba(hex, fillAlpha * 0.8);
        poly.style.strokeWidth = String(1 / zoom.scale);
      } else {
        // Clear zone — invisible but must still receive clicks. The zone whose pop-up is open gets a faint outline.
        poly.style.fill   = 'rgba(0,0,0,0)';
        const popupHex = typeof _zonePopupZoneId !== 'undefined' && _zonePopupZoneId === zone.id ? (zone.colorHex || '#0096ff') : '';
        poly.style.stroke = popupHex ? hexToRgba(popupHex, 0.55) : 'none';
        if (popupHex) { poly.style.strokeWidth = String(1.5 / zoom.scale); poly.style.strokeDasharray = String(5 / zoom.scale) + ' ' + String(4 / zoom.scale); }
      }
      // ALL live-mode polygons must be clickable to open the zone popup
      poly.style.pointerEvents = 'all';
    }

    svg.appendChild(poly);
    if (!editorMode && !isHighlight) noteZoneLit(zone.id, litHex);
    // In live mode, every zone polygon must be clickable to open the zone popup
    if (!editorMode && !isHidden) poly.style.pointerEvents = 'all';

    // Handles shown when editing points OR when actively creating this zone
    if (editorMode && isSelected && (isEditingPoints || (isCreatingZone && zone.id === currentNewZone?.id))) {
      const handleR = 7 / zoom.scale;
      pts.forEach((p, idx) => {
        const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        c.setAttribute("cx", p.x);
        c.setAttribute("cy", p.y);
        c.setAttribute("r", handleR);
        c.setAttribute("class", "zone-handle");
        c.dataset.zoneId = zone.id;
        c.dataset.index  = idx;
        handles.push(c);
      });
    }
  });
  handles.forEach(c => svg.appendChild(c));
}

// Resolve a colour value — if it's a CSS var, look it up from uiConfig directly
function resolveColour(col) {
  if (!col) return "#ff3b30";
  if (col.startsWith("#")) return col;
  // Fallback: return a safe default
  return "#ff3b30";
}

/* ─── YAML EXPORT ─────────────────────────────────────────── */
function generateZonesYaml() {
  let out = "zones:\n";
  zones.forEach(z => {
    out += ` - id: ${z.id}\n`;
    out += `   name: "${(z.name || "").replace(/"/g, '\\"')}"\n`;
    out += `   color: "${z.colorHex || "#0096ff"}"\n`;
    out += `   enabled: ${z.enabled !== false}\n`;
    out += `   points:\n`;
    (z.points  || []).forEach(p => { out += `     - [${Math.round(p.x)}, ${Math.round(p.y)}]\n`; });
    out += `   sensors:\n`;
    (z.sensors || []).forEach(s => { out += `     - ${s}\n`; });
    out += `   cameras:\n`;
    (z.cameras || []).forEach(s => { out += `     - ${s}\n`; });
    out += `   lights:\n`;
    (z.lights  || []).forEach(s => { out += `     - ${s}\n`; });
    out += `   sirens:\n`;
    (z.sirens  || []).forEach(s => { out += `     - ${s}\n`; });
  });
  return out;
}

/* ─── ENTITY DOT REFRESH (issue 11 — avoids full re-render while typing) ── */
function refreshEntityStateDots(container) {
  if (container) refreshZoneDeviceStates(container);   // features/zone-editor/ow-zed-devices.js
}

/* ─── ZONE EDITOR DOM PRESERVATION ─────────────────────── */
function captureZoneEditorScrollState(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll('.zed-list, .zed-right-content, #groupMemberList'))
    .map(el => ({ selector: el.id ? `#${CSS.escape(el.id)}` : `.${Array.from(el.classList).map(c => CSS.escape(c)).join('.')}`, page: _zedPhoneKey, scrollTop: el.scrollTop, scrollLeft: el.scrollLeft }));
}
function restoreZoneEditorScrollState(container, state) {
  if (!container || !state?.length) return;
  // At once, not on the next frame: a second redraw before that frame would read 0 and stay at the top.
  state.filter(s => s.page === _zedPhoneKey).forEach(s => { const el = container.querySelector(s.selector); if (el) { el.scrollTop = s.scrollTop; el.scrollLeft = s.scrollLeft; } });
}
// While the user scrolls inside the editor (wheel or touch, and a moment after for momentum),
// background redraws only refresh the state dots, so the list does not jump or stop mid-swipe
// (issue #64). Any tap or click in the editor ends this at once, so a button's redraw still runs.
let _zedUserScrollAt = 0;
const ZED_SCROLL_QUIET_MS = 2000;
(function watchZoneEditorScroll() {
  const inEditor = e => !!e.target?.closest?.('.zones-editor');
  const mark = e => { if (inEditor(e)) _zedUserScrollAt = Date.now(); };
  document.addEventListener('wheel', mark, { capture: true, passive: true });
  document.addEventListener('touchmove', mark, { capture: true, passive: true });
  document.addEventListener('touchend', mark, { capture: true, passive: true });
  document.addEventListener('pointerdown', e => { if (inEditor(e) && e.pointerType !== 'touch') _zedUserScrollAt = 0; }, true);
  document.addEventListener('click', e => { if (inEditor(e)) _zedUserScrollAt = 0; }, true);
})();
function zoneEditorUserScrolling() {
  return _zedUserScrollAt > 0 && Date.now() - _zedUserScrollAt < ZED_SCROLL_QUIET_MS;
}

function zoneEditorHasActiveControl(container) {
  const panel = container?.querySelector('.zones-editor');
  if (panel && zoneEditorUserScrolling()) return true;
  const activeEl = document.activeElement;
  if (!panel || !activeEl || !panel.contains(activeEl)) return false;
  return activeEl.matches('input, textarea, select, [contenteditable="true"]') || !!activeEl.closest('.entity-search-results, .zone-handle');
}
// A CSS selector that finds the same control again after a redraw. Most
// editor inputs have no id (for example a camera's Low res box), so fall back
// to tag, name and data-* attributes, which the markup sets per entity.
function zoneEditorControlSelector(el) {
  if (!el || !el.tagName) return '';
  if (el.id) return '#' + CSS.escape(el.id);
  let sel = el.tagName.toLowerCase();
  const name = el.getAttribute('name');
  if (name) sel += `[name="${CSS.escape(name)}"]`;
  const cls = [...el.classList].filter(c => !/^(active|is-|focus)/.test(c));
  cls.forEach(c => { sel += '.' + CSS.escape(c); });
  for (const a of el.attributes) if (a.name.startsWith('data-')) sel += `[${a.name}="${CSS.escape(a.value)}"]`;
  return sel;
}

/* Redraws the editor and puts back scroll, focus, the text being typed and
 * the caret. background: a redraw nobody asked for (HA registry sync and the
 * like). It waits until the user stops typing or scrolling, so a background
 * update never pulls focus out of a box mid-word. */
let _zedPendingBackgroundRender = null;
function renderZonesEditorStable(force = false, background = false) {
  const root = document.getElementById('zonesEditorContainer') || document;
  if (background && zoneEditorHasActiveControl(document.getElementById('zonesEditorContainer'))) {
    if (!_zedPendingBackgroundRender) {
      _zedPendingBackgroundRender = setInterval(() => {
        if (!editorMode) { clearInterval(_zedPendingBackgroundRender); _zedPendingBackgroundRender = null; return; }
        if (zoneEditorHasActiveControl(document.getElementById('zonesEditorContainer'))) return;
        clearInterval(_zedPendingBackgroundRender); _zedPendingBackgroundRender = null;
        renderZonesEditorStable(true);
      }, 1000);
    }
    return;
  }
  const state = captureZoneEditorScrollState(root);
  const active = document.activeElement;
  const inEditor = !!(active && active !== document.body && root.contains && root.contains(active));
  const activeSel = inEditor ? zoneEditorControlSelector(active) : '';
  const activeValue = inEditor && 'value' in active ? active.value : null;
  let selStart = null, selEnd = null;
  try { selStart = active.selectionStart; selEnd = active.selectionEnd; } catch {}
  renderZonesEditor(force);
  restoreZoneEditorScrollState(root, state);
  if (!activeSel) return;
  const restore = () => {
    let next = null;
    try { next = root.querySelector(activeSel); } catch {}
    if (!next || document.activeElement === next) return;
    next.focus({ preventScroll: true });
    if (activeValue !== null && 'value' in next && next.type !== 'checkbox' && next.type !== 'radio' && next.tagName !== 'SELECT') {
      if (next.value !== activeValue) next.value = activeValue;   // keep text typed but not yet saved
      try { if (selStart !== null) next.setSelectionRange(selStart, selEnd); } catch {}
    }
  };
  restore();                       // at once, so no keystroke lands outside the box
  requestAnimationFrame(restore);  // and again if a binder moved focus
}

/* ─── ZONE EDITOR DRAGGABLE PANEL HELPER moved to modules/ow-zone-editor.js ───────────────────────── */
/* ─── PIN RENDERING AND DRAGGING moved to modules/ow-pins.js ───────────────────────── */
