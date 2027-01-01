/* ─── HA-Overwatch Pins Module ────────────────────────────────
 * Stable baseline: v1.551.36.11.
 * Scope: map pins, pin drag/save, pin tap services, pin animation loop.
 * Classic browser script; load before app.js.
 */

function togglePinEntity(entityId, pinId) {
  if (!entityId) return;

  // Light tap modes
  const lightPin = lights.find(p => p.id === pinId);
  if (lightPin?.tapAll) {
    const zone = zones.find(z => (z.lights || []).includes(entityId));
    if (zone?.lights?.length) {
      const reachable = zone.lights.filter(e => !isEntityFaulted(e));   // one in Fault must not keep "off" out of reach
      const allOn = reachable.every(e => haStates[e]?.state === 'on');
      reachable.forEach(e => _callService(e, allOn ? 'turn_off' : 'turn_on'));
      return;
    }
  }

  // Siren tap modes
  const sirenPin = sirens.find(p => p.id === pinId);
  if (sirenPin) {
    const state   = haStates[entityId]?.state;
    const isOn    = state === 'on' || (state === 'unknown' && sirenPin._localOn);
    const service = isOn ? 'turn_off' : 'turn_on';

    if (sirenPin.tapAll) {
      // All sirens across all zones
      const allEntities = [...new Set(zones.flatMap(z => z.sirens || []).concat(sirens.map(p => p.entity_id).filter(Boolean)))];
      allEntities.forEach(e => _callService(e, service));
      sirens.forEach(p => { p._localOn = !isOn; });
    } else if (sirenPin.tapZone) {
      // All sirens in this zone
      const zone = zones.find(z => (z.sirens || []).includes(entityId));
      if (zone?.sirens?.length) zone.sirens.forEach(e => _callService(e, service));
      // Also update _localOn for all siren pins with matching zone
    } else {
      _callService(entityId, service);
      sirenPin._localOn = !isOn;
    }
    renderZones();
    return;
  }

  // Default toggle
  _callService(entityId, haStates[entityId]?.state === 'on' ? 'turn_off' : 'turn_on');
}

function _callService(entityId, service) {
  if (!entityId) return;
  const domain = entityId.startsWith("light.") ? "light" : entityId.startsWith("siren.") ? "siren" : "switch";
  _callDomainService(domain, service, entityId);
}

function _callDomainService(domain, service, entityId) {
  if (!domain || !service || !entityId) return;
  if (IS_DIRECT_MODE) {
    fetch("ow/call-service", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ domain, service, entity_id: entityId, pressed: domain === "lock" || domain === "cover" || domain === "button" }) }).catch(e => console.warn("[OW] call-service failed:", e.message));
  } else if (haConnected && haSocket) {
    sendHA({ type: "call_service", domain, service, service_data: { entity_id: entityId } });
  }
}

function renderPins(panelIdx) {
  const hideLights  = localStorage.getItem('ow_hide_lights')   === 'true';
  const hideSirens  = localStorage.getItem('ow_hide_sirens')   === 'true';
  const hideCameras = localStorage.getItem('ow_hide_cam_pins') === 'true';

  // Determine SVG and floor context
  let svg, floorId, isFirst;
  if (panelIdx !== undefined) {
    svg     = getPanelSvg(panelIdx);
    const f = getPanelFloor(panelIdx);
    floorId = f?.id || null;
    isFirst = floors.length === 0 || floors[0]?.id === floorId;
  } else {
    svg     = document.getElementById('zonesSvg');
    floorId = activeFloorId;
    isFirst = !floorId || floors.length === 0 || floors[0]?.id === floorId;
  }
  if (!svg) return;

  // Remove existing pin elements (they have data-pin attribute)
  // Skip removal if a pin is being dragged — would break pointer capture
  if (!_pinDragging) {
    svg.querySelectorAll('[data-pin]').forEach(el => el.remove());
  }

  const scale = (panelIdx !== undefined ? PANEL_ZOOMS[panelIdx]?.scale : zoom.scale) || 1;

  const lightStands = editorMode ? new Map(lights.map(p => [p, [p.entity_id]])) : owLightsOnMap();

  // Icons that merge with others at this zoom (never in the Zone Editor): each keeps its glow, the merged icon is drawn last
  const merged = editorMode ? [] : mergedPins();
  const inMerged = new Set(merged.flatMap(m => m.pins));
  const look = pin => inMerged.has(pin) ? { part: 'glow' } : undefined;

  function mergedPins() {
    const kinds = [['light', 'lights', hideLights ? [] : [...lightStands.keys()]], ['siren', 'sirens', hideSirens ? [] : sirens], ['camera', 'cameras', hideCameras ? [] : cameraPins]];
    const items = kinds.flatMap(([type, field, pins]) => pins.filter(pinOnFloor)
      .map(pin => ({ type, pin, zone: pin.entity_id ? zones.find(z => (z[field] || []).includes(pin.entity_id)) : null })));
    return owMergePins(items, scale).filter(m => m.pins.length > 1).map(m => ({ ...m, stands: lightStands }));
  }

  // Helper: is pin visible on this floor?
  function pinOnFloor(pin) {
    if (!pin.floor_id) return isFirst;
    return pin.floor_id === floorId;
  }

  // Render lights
  if (!hideLights) {
    lightStands.forEach((stands, pin) => {
      if (!pinOnFloor(pin)) return;
      const isOn   = stands.some(e => haStates[e]?.state === 'on');
      const isEdit = editorMode && activePinType === 'light' && activePinId === pin.id;
      svg.appendChild(makeLightPin(pin, isOn, isEdit, scale, { ...look(pin), stands }));
    });
  }

  // Render sirens
  if (!hideSirens) {
    sirens.forEach(pin => {
      if (!pinOnFloor(pin)) return;
      const sirenState = haStates[pin.entity_id]?.state;
      const isOn   = sirenState === 'on' || (sirenState === 'unknown' && pin._localOn);
      const isEdit = editorMode && activePinType === 'siren' && activePinId === pin.id;
      svg.appendChild(makeSirenPin(pin, isOn || isEdit, isEdit, scale, look(pin)));
    });
  }

  // Render camera pins
  if (!hideCameras) {
    cameraPins.forEach(pin => {
      if (!pinOnFloor(pin) || inMerged.has(pin)) return;
      const isEdit = editorMode && activePinType === 'camera' && activePinId === pin.id;
      svg.appendChild(makeCameraPin(pin, isEdit, scale));
    });
  }

  // Render door pins (always visible — doors are structural). doorPx = screen pixels per map unit, so a
  // door knows when it is too small to read.
  const _ctm = svg.getScreenCTM ? svg.getScreenCTM() : null;
  const doorPx = _ctm ? Math.hypot(_ctm.a, _ctm.b) || scale : scale;
  doorPins.forEach(pin => {
    if (!pinOnFloor(pin)) return;
    if (pin.x == null || pin.y == null) return; // not placed on map yet
    const isEdit = editorMode && activePinType === 'door' && activePinId === pin.id;
    svg.appendChild(makeDoorPin(pin, isEdit, scale, doorPx));
  });

  merged.forEach(m => svg.appendChild(makeMergedPin(m, scale)));
  if (editorMode && typeof owDrawIconSpots === 'function') owDrawIconSpots(svg, scale, pinOnFloor);
}

function renderAllPins() {
  renderPins();
  if (getNumPanels() > 1) for (let i = 0; i < getNumPanels(); i++) renderPins(i);
}

// A tap that did not move, in live mode.
function bindPinTap(g, onTap) {
  let moved = false;
  g.addEventListener('pointerdown', e => { moved = false; e.stopPropagation(); });
  g.addEventListener('pointermove', e => { if (Math.hypot(e.movementX, e.movementY) > 2) moved = true; });
  g.addEventListener('pointerup', e => { e.stopPropagation(); if (!moved) onTap(); });
}

// look.part draws only the glow or only the icon, for icons that are merged (features/map-icons/).

function makeLightPin(pin, isOn, isEdit, scale, look = {}) {
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  g.setAttribute('data-pin', 'light');
  g.setAttribute('data-pin-id', pin.id);
  g.style.cursor = 'pointer';
  g.style.pointerEvents = 'all';

  const ICON_R   = 14 / scale;           // icon badge radius — scales with zoom so it stays same screen size
  const cx = pin.x, cy = pin.y;
  const hasDir   = pin.direction !== undefined && pin.direction !== null && pin.direction !== '';
  // Glow radius — each slider step = 1.5% of image width (finer control)
  const svgEl   = g.closest('svg') || document.getElementById('zonesSvg');
  const imgW    = svgEl ? Number(svgEl.getAttribute('width') || 2000) : 2000;
  const glowRadius = (pin.radius || 3) * (imgW * 0.006); // smaller steps: 1→0.6%, 10→6%

  const showGlow = look.part !== 'icon' && (isOn || (editorMode && isEdit));

  if (showGlow) {
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    // Very slow, very subtle breathing — mostly steady, just a gentle pulse
    const breathe = isOn ? (0.85 + 0.15 * Math.sin(Date.now() / 3000 * Math.PI)) : 0.65;

    // Check if any zone at this location is currently triggered — dim glow so zone takes priority
    const nearTriggeredZone = zones.some(z => {
      const state = getZoneState(z);
      if (state !== 'triggered' && state !== 'fault') return false;
      const pts = z.points || [];
      if (pts.length < 3) return false;
      return isPointInPolygon(pin.x, pin.y, pts);
    });
    const glowOpacityScale = nearTriggeredZone ? 0.15 : 1.0; // near transparent when zone triggered

    if (!hasDir) {
      // ── Omnidirectional radial glow ────────────────────────
      const grad = document.createElementNS('http://www.w3.org/2000/svg', 'radialGradient');
      grad.id = `lg-${pin.id}`;
      grad.setAttribute('cx', '50%'); grad.setAttribute('cy', '50%'); grad.setAttribute('r', '50%');
      const s1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
      s1.setAttribute('offset', '0%');   s1.setAttribute('stop-color', '#ffff44'); s1.setAttribute('stop-opacity', String((0.75 + 0.25 * breathe) * glowOpacityScale));
      const s2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
      s2.setAttribute('offset', '45%');  s2.setAttribute('stop-color', '#ffee00'); s2.setAttribute('stop-opacity', String((0.35 + 0.30 * breathe) * glowOpacityScale));
      const s3 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
      s3.setAttribute('offset', '100%'); s3.setAttribute('stop-color', '#ffcc00'); s3.setAttribute('stop-opacity', String((0.05 + 0.10 * breathe) * glowOpacityScale));
      grad.appendChild(s1); grad.appendChild(s2); grad.appendChild(s3); defs.appendChild(grad); g.appendChild(defs);

      const glow = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      glow.setAttribute('cx', cx); glow.setAttribute('cy', cy);
      glow.setAttribute('r', glowRadius);
      glow.setAttribute('fill', `url(#lg-${pin.id})`);
      glow.setAttribute('pointer-events', 'none');
      g.appendChild(glow);

    } else {
      // ── Directional cone + small source glow ───────────────
      const dir    = Number(pin.direction);
      const spread = pin.spread || 35; // degrees half-angle
      const rad    = d => d * Math.PI / 180;

      // Cone gradient
      const coneGrad = document.createElementNS('http://www.w3.org/2000/svg', 'radialGradient');
      coneGrad.id = `lg-cone-${pin.id}`;
      coneGrad.setAttribute('cx', '0%'); coneGrad.setAttribute('cy', '50%');
      coneGrad.setAttribute('r', '100%'); coneGrad.setAttribute('fx', '0%');
      const c1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
      c1.setAttribute('offset', '0%'); c1.setAttribute('stop-color', '#ffee88'); c1.setAttribute('stop-opacity', String(0.25 + 0.55 * breathe));
      const c2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
      c2.setAttribute('offset', '100%'); c2.setAttribute('stop-color', '#ffaa00'); c2.setAttribute('stop-opacity', '0');
      coneGrad.appendChild(c1); coneGrad.appendChild(c2); defs.appendChild(coneGrad); g.appendChild(defs);

      // Cone path: arc-tipped triangle
      const x1 = cx + glowRadius * Math.sin(rad(dir - spread));
      const y1 = cy - glowRadius * Math.cos(rad(dir - spread));
      const x2 = cx + glowRadius * Math.sin(rad(dir + spread));
      const y2 = cy - glowRadius * Math.cos(rad(dir + spread));
      const xM = cx + glowRadius * Math.sin(rad(dir));
      const yM = cy - glowRadius * Math.cos(rad(dir));
      const cone = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      cone.setAttribute('d', `M${cx},${cy} L${x1},${y1} Q${xM},${yM} ${x2},${y2} Z`);
      cone.setAttribute('fill', `url(#lg-cone-${pin.id})`);
      cone.setAttribute('pointer-events', 'none');
      g.appendChild(cone);

      // Small tight source glow at icon
      const srcGrad = document.createElementNS('http://www.w3.org/2000/svg', 'radialGradient');
      srcGrad.id = `lg-src-${pin.id}`;
      srcGrad.setAttribute('cx', '50%'); srcGrad.setAttribute('cy', '50%'); srcGrad.setAttribute('r', '50%');
      const ss1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
      ss1.setAttribute('offset', '0%'); ss1.setAttribute('stop-color', '#ffee88'); ss1.setAttribute('stop-opacity', '0.7');
      const ss2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
      ss2.setAttribute('offset', '100%'); ss2.setAttribute('stop-color', '#ffaa00'); ss2.setAttribute('stop-opacity', '0');
      srcGrad.appendChild(ss1); srcGrad.appendChild(ss2); defs.appendChild(srcGrad);

      const srcGlow = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      srcGlow.setAttribute('cx', cx); srcGlow.setAttribute('cy', cy);
      srcGlow.setAttribute('r', ICON_R * 2.5);
      srcGlow.setAttribute('fill', `url(#lg-src-${pin.id})`);
      srcGlow.setAttribute('pointer-events', 'none');
      g.appendChild(srcGlow);
    }
  }

  if (look.part === 'glow') { g.style.pointerEvents = 'none'; return g; }

  // Small subtle background to make icon readable on any background
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  bg.setAttribute('cx', cx); bg.setAttribute('cy', cy); bg.setAttribute('r', ICON_R * 0.9);
  bg.setAttribute('fill', 'rgba(0,0,0,0.45)');
  bg.setAttribute('stroke', isEdit ? '#0096ff' : (isOn || look.someOn ? 'rgba(255,220,0,0.6)' : 'rgba(255,255,255,0.12)'));
  bg.setAttribute('stroke-width', String((isEdit ? 2.5 : 1) / scale));
  g.appendChild(bg);

  // Clean geometric bulb icon — simple shapes readable at any size
  const iconScale = ICON_R / 10;
  const iconG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  iconG.setAttribute('transform', `translate(${cx},${cy}) scale(${iconScale})`);
  const mk = (tag, attrs) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([k,v]) => el.setAttribute(k, v));
    return el;
  };
  if (isOn) {
    iconG.appendChild(mk('circle', {cx:'0',cy:'-1',r:'6',fill:'#ffee00'}));
    iconG.appendChild(mk('rect',   {x:'-3',y:'4',width:'6',height:'2.5',rx:'1',fill:'#ffcc00'}));
    iconG.appendChild(mk('circle', {cx:'-2',cy:'-3',r:'1.5',fill:'rgba(255,255,255,0.45)'}));
  } else if (look.someOn) {
    // Merged icon with only some of its lights on: a yellow outline
    iconG.appendChild(mk('circle', {cx:'0',cy:'-1',r:'6',fill:'none',stroke:'#ffdd22','stroke-width':'1.8'}));
    iconG.appendChild(mk('rect',   {x:'-3',y:'4',width:'6',height:'2.5',rx:'1',fill:'none',stroke:'#ffdd22','stroke-width':'1.8'}));
  } else {
    iconG.appendChild(mk('circle', {cx:'0',cy:'-1',r:'6',fill:'none',stroke:'#ccc','stroke-width':'1.8'}));
    iconG.appendChild(mk('rect',   {x:'-3',y:'4',width:'6',height:'2.5',rx:'1',fill:'none',stroke:'#ccc','stroke-width':'1.8'}));
    iconG.appendChild(mk('line',   {x1:'-4.5',y1:'5',x2:'4.5',y2:'-6',stroke:'#ff6666','stroke-width':'1.8','stroke-linecap':'round'}));
  }
  g.appendChild(iconG);

  // Live mode: tap to toggle. Editor mode: handled by makePinDraggable (tap=select, drag=move)
  if (editorMode) {
    makePinDraggable(g, pin, 'light');
  } else if (!look.part) {
    bindPinTap(g, () => look.stands?.length > 1 ? tapMergedPins('light', [pin], new Map([[pin, look.stands]])) : togglePinEntity(pin.entity_id, pin.id));
  }

  return g;
}

function makeSirenPin(pin, isOn, isEdit, scale, look = {}) {
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  g.setAttribute('data-pin', 'siren');
  g.setAttribute('data-pin-id', pin.id);
  g.style.cursor = 'pointer';
  g.style.pointerEvents = 'all'; // always clickable even when SVG is pointer-events:none

  const R  = 14 / scale;
  const cx = pin.x, cy = pin.y;

  // Pulsing rings + flash glow when on
  if (isOn && look.part !== 'icon') {
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    const grad = document.createElementNS('http://www.w3.org/2000/svg', 'radialGradient');
    grad.id = `sg-${pin.id}`;
    grad.setAttribute('cx', '50%'); grad.setAttribute('cy', '50%'); grad.setAttribute('r', '50%');
    const s1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    s1.setAttribute('offset', '0%'); s1.setAttribute('stop-color', '#ff3b30'); s1.setAttribute('stop-opacity', String(flashPhase ? 0.7 : 0.35));
    const s2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    s2.setAttribute('offset', '100%'); s2.setAttribute('stop-color', '#ff3b30'); s2.setAttribute('stop-opacity', '0');
    grad.appendChild(s1); grad.appendChild(s2); defs.appendChild(grad); g.appendChild(defs);

    // 3 rings at different expansion stages driven by time
    const ringPhase = (Date.now() % 1600) / 1600;
    const maxRingR  = R * (2 + (pin.radius || 4)); // radius setting controls max expansion

    // Red glow scaled to match ring max size
    const flashGlow = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
    flashGlow.setAttribute('cx', cx); flashGlow.setAttribute('cy', cy);
    flashGlow.setAttribute('rx', maxRingR); flashGlow.setAttribute('ry', maxRingR);
    flashGlow.setAttribute('fill', `url(#sg-${pin.id})`);
    g.appendChild(flashGlow);
    [0, 0.33, 0.66].forEach((offset) => {
      const phase = (ringPhase + offset) % 1;
      const ringR = R * 1.2 + (maxRingR - R * 1.2) * phase;
      const ringO = Math.max(0, 0.7 * (1 - phase));
      const ring  = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      ring.setAttribute('cx', cx); ring.setAttribute('cy', cy);
      ring.setAttribute('r', ringR);
      ring.setAttribute('fill', 'none');
      ring.setAttribute('stroke', '#ff3b30');
      ring.setAttribute('stroke-width', String(1.5 / scale));
      ring.setAttribute('opacity', String(ringO));
      g.appendChild(ring);
    });
  }

  if (look.part === 'glow') { g.style.pointerEvents = 'none'; return g; }

  // Subtle background circle — matches light icon style
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  bg.setAttribute('cx', cx); bg.setAttribute('cy', cy); bg.setAttribute('r', R * 0.9);
  bg.setAttribute('fill', isOn ? 'rgba(40,0,0,0.5)' : 'rgba(40,40,40,0.5)');
  bg.setAttribute('stroke', isEdit ? '#0096ff' : (isOn ? 'rgba(255,80,60,0.7)' : 'rgba(255,255,255,0.35)'));
  bg.setAttribute('stroke-width', String((isEdit ? 2.5 : 1.2) / scale));
  g.appendChild(bg);

  // No edit ring needed — bg stroke handles it
  if (isEdit) {
    // Already handled above
  }

  // MDI bell icon — mdi:bell / mdi:bell-outline
  const iconG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  const sirenIconScale = R / 12;
  iconG.setAttribute('transform', `translate(${cx - 12 * sirenIconScale},${cy - 12 * sirenIconScale}) scale(${sirenIconScale})`);
  const bell = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  bell.setAttribute('d', 'M21,19V20H3V19L5,17V11C5,7.9 7.03,5.17 10,4.29C10,4.19 10,4.1 10,4A2,2 0 0,1 12,2A2,2 0 0,1 14,4C14,4.1 14,4.19 14,4.29C16.97,5.17 19,7.9 19,11V17L21,19M14,21A2,2 0 0,1 12,23A2,2 0 0,1 10,21');
  bell.setAttribute('fill', isOn ? '#ff3b30' : 'none');
  bell.setAttribute('stroke', isOn ? '#ff1a0e' : '#ccc');
  bell.setAttribute('stroke-width', isOn ? '0.5' : '1.2');
  iconG.appendChild(bell);
  // Off-state: red diagonal slash in MDI 0-24 coordinate space
  if (!isOn) {
    const slash = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    slash.setAttribute('x1', '2');  slash.setAttribute('y1', '22');
    slash.setAttribute('x2', '22'); slash.setAttribute('y2', '2');
    slash.setAttribute('stroke', '#ff5555');
    slash.setAttribute('stroke-width', '2');
    slash.setAttribute('stroke-linecap', 'round');
    iconG.appendChild(slash);
  }
  g.appendChild(iconG);

  if (editorMode) {
    makePinDraggable(g, pin, 'siren');
  } else if (!look.part) {
    bindPinTap(g, () => togglePinEntity(pin.entity_id, pin.id));
  }

  return g;
}

function makeCameraPin(pin, isEdit, scale, look = {}) {
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  g.setAttribute('data-pin', 'camera');
  g.setAttribute('data-pin-id', pin.id);
  g.style.cursor = 'pointer';
  g.style.pointerEvents = 'all';

  const R  = 14 / scale;
  const cx = pin.x, cy = pin.y;

  // Background circle
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  bg.setAttribute('cx', cx); bg.setAttribute('cy', cy); bg.setAttribute('r', R * 0.9);
  bg.setAttribute('fill', 'rgba(0,0,0,0.25)');
  bg.setAttribute('stroke', isEdit ? '#0096ff' : 'rgba(100,180,255,0.5)');
  bg.setAttribute('stroke-width', String((isEdit ? 2.5 : 1.2) / scale));
  g.appendChild(bg);

  // Camera icon — simple geometric: rectangle body + circle lens
  const iconS = R / 10;
  const iconG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  iconG.setAttribute('transform', `translate(${cx},${cy}) scale(${iconS})`);
  const mk = (tag, attrs) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([k,v]) => el.setAttribute(k,v));
    return el;
  };
  // Camera body
  iconG.appendChild(mk('rect', {x:'-7',y:'-4',width:'14',height:'10',rx:'2',fill:'none',stroke:'#64b4ff','stroke-width':'1.5'}));
  // Lens
  iconG.appendChild(mk('circle', {cx:'0',cy:'1',r:'3.2',fill:'none',stroke:'#64b4ff','stroke-width':'1.5'}));
  // Viewfinder bump on top-left
  iconG.appendChild(mk('rect', {x:'-5',y:'-7',width:'4',height:'3',rx:'1',fill:'#64b4ff'}));
  g.appendChild(iconG);

  // Interaction
  if (editorMode) {
    makePinDraggable(g, pin, 'camera');
  } else if (!look.part) {
    bindPinTap(g, () => { if (pin.entity_id) window.openCameraModal?.(pin.entity_id); });
  }

  return g;
}

let activePinType = null; // 'light' | 'siren' | 'camera' | 'door' | null
let activePinId   = null;
let placingPinType  = null; // 'light' | 'siren' | 'camera' — click-to-place mode
let placingEntityId = null;
let placingZoneId   = null;
let _placingExistingPinId = null; // if set, update existing pin position rather than create new

function selectPin(type, id) {
  // A tap on a map icon while a zone's points are being edited would leave that zone: ignore it (D-075).
  if (typeof zedPointsLocked === 'function' && zedPointsLocked()) return;
  // Toggle — clicking same pin deselects it
  if (activePinType === type && activePinId === id) {
    activePinId = null; activePinType = null;
  } else {
    activePinType   = type;
    activePinId     = id;
    selectedZoneId  = null;
    selectedGroupId = null;
  }
}

// Called when user clicks a map to place a pin (single or multi-panel)
function placePinAtFloorplanCoord(x, y, floorId) {
  const type     = placingPinType;
  const entityId = placingEntityId || '';
  const zoneId   = placingZoneId;
  const existingPinId = _placingExistingPinId;
  placingPinType  = null;
  placingEntityId = null;
  placingZoneId   = null;
  _placingExistingPinId = null;
  // Reset cursors
  document.querySelectorAll('#zonesSvg, .fp-svg').forEach(s => s.style.cursor = '');

  // If placing an existing unpositioned pin (e.g. from search-add), just update its position
  if (existingPinId && type === 'door') {
    const existing = doorPins.find(p => p.id === existingPinId);
    if (existing) {
      existing.x = Math.round(x);
      existing.y = Math.round(y);
      existing.floor_id = floorId || activeFloorId || null;
      saveDoorPin(existing);
      selectPin('door', existing.id);
      renderZones(); renderZonesEditor();
      return;
    }
  }

  // Inherit floor from the zone the entity belongs to
  const zone = zones.find(z => z.id === zoneId);
  const pinFloor = zone?.floor_id || floorId || activeFloorId || null;

  const pin = {
    id:        (type === 'light' ? 'light_' : type === 'siren' ? 'siren_' : type === 'door' ? 'door_' : 'campin_') + Date.now(),
    // Home Assistant's friendly name, not the entity id (#30)
    name:      haStates[entityId]?.attributes?.friendly_name || (entityId || '').split('.').pop().replace(/_/g, ' ') || (type === 'light' ? 'New Light' : type === 'siren' ? 'New Siren' : type === 'door' ? 'New Door' : 'New Camera'),
    entity_id: type === 'door' ? undefined : entityId,
    sensor_entity: type === 'door' ? '' : undefined,
    control_entity: type === 'door' ? null : undefined,
    zone_ids: type === 'door' ? [zoneId] : undefined,
    zone_id:   type === 'door' ? zoneId : undefined,
    floor_id:  pinFloor,
    x:         Math.round(x),
    y:         Math.round(y),
    rotation:  0,
    direction: type !== 'door' ? null : undefined,
  };
  if (type === 'light')  { lights.push(pin);      saveLight(pin);      selectPin('light',  pin.id); }
  else if (type === 'siren') { sirens.push(pin);  saveSiren(pin);      selectPin('siren',  pin.id); }
  else if (type === 'door') { doorPins.push(pin); saveDoorPin(pin);    selectPin('door',   pin.id); }
  else                   { cameraPins.push(pin);  saveCameraPin(pin);  selectPin('camera', pin.id); }
  renderZones(); renderZonesEditor();
}

function makeDoorPin(pin, isEdit, scale, px) {
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  g.setAttribute('data-pin', 'door');
  g.setAttribute('data-pin-id', pin.id);
  g.style.cursor = 'pointer';
  g.style.pointerEvents = 'all';

  const sensorState  = haStates[pin.sensor_entity]?.state;
  const isOpen       = ['on','open','opening','detected','unlocked'].includes(String(sensorState || '').toLowerCase());
  // A sensor HA can't read is a Fault (orange), and a door without a sensor is grey: never shown as closed.
  const noSensor     = !pin.sensor_entity || ['unavailable','unknown'].includes(String(sensorState || 'unavailable').toLowerCase());
  const controlState = pin.control_entity ? haStates[pin.control_entity]?.state : null;
  const isLocked     = controlState === 'locked' || controlState === 'off';
  const isUnlocked   = controlState === 'unlocked' || controlState === 'on';
  const hasControl   = !!pin.control_entity;

  const rootCS     = getComputedStyle(document.documentElement);
  const colOnDoor  = rootCS.getPropertyValue('--color-door-open').trim()  || '#ff6b35';

  // Zone arm state — find the zone this pin belongs to
  const linkedZones = doorPinZoneIds(pin).map(zid => zones.find(z => z.id === zid)).filter(Boolean);
  const zoneArmed   = linkedZones.length ? linkedZones.some(z => getZoneState(z) !== 'disabled') : true;

  // Open door: the chosen "zone on" colour, also when its zone is off, so that it never looks closed (D-107)
  // Closed door: always green (safe, shut)
  const colNone = isEntityFaulted(pin.sensor_entity) ? '#ff9500' : '#888';
  const colOpen = noSensor ? colNone : colOnDoor;
  // A lock used as the door's sensor has the lock's colours: red when locked, green when unlocked.
  const col     = noSensor ? colNone : lockView(pin.sensor_entity)?.color || (isOpen ? colOpen : '#34c759');

  const mk = (tag, attrs) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([k,v]) => el.setAttribute(k,String(v)));
    return el;
  };

  // Door drawing (#29, round 2): plan symbols as on an architect's drawing, so each type reads without a
  // label. Local frame: the opening runs along x from -W/2 to W/2 on the wall line y = 0. A hinged door
  // swings to -y and a roller door's drum sits on +y, as before, so doors already placed keep their room.
  const W   = Math.max(4, pin.sizeW || 20);
  const H   = Math.max(1, pin.sizeH || 4);
  const T   = Math.max(0.5, W * 0.05);
  const LT  = Math.min(Math.max(H * 0.8, W * 0.06), W * 0.14);   // leaf thickness
  const LN  = Math.max(LT * 0.3, W * 0.012);                      // fine line width

  const doorType  = pin.doorType || 'single';
  const doorHand  = pin.doorHand || 'left';

  const cx = pin.x, cy = pin.y;
  const rot = pin.rotation || 0;
  const iconG = mk('g', { transform: `translate(${cx},${cy}) rotate(${rot})` });
  const L = -W/2, R = W/2;

  // Swing of one leaf hinged at hx, reaching dir (+1 right, -1 left) across len.
  function leaf(hx, dir, len) {
    const r = len, ex = hx + dir * r, sweep = dir > 0 ? 1 : 0;
    const wedge = `M ${hx} 0 L ${hx} ${-r} A ${r} ${r} 0 0 ${sweep} ${ex} 0 Z`;
    const arc   = `M ${hx} ${-r} A ${r} ${r} 0 0 ${sweep} ${ex} 0`;
    if (isOpen) {
      iconG.appendChild(mk('path', { d:wedge, fill:col, 'fill-opacity':'0.24' }));
      iconG.appendChild(mk('path', { d:arc, fill:'none', stroke:col, 'stroke-width':LN * 1.3 }));
      iconG.appendChild(mk('rect', { x:hx - LT/2, y:-r, width:LT, height:r, rx:LT*0.25, fill:col }));
    } else {
      iconG.appendChild(mk('path', { d:wedge, fill:col, 'fill-opacity':'0.06' }));
      iconG.appendChild(mk('path', { d:arc, fill:'none', stroke:col, 'stroke-width':LN, 'stroke-opacity':'0.45' }));
      iconG.appendChild(mk('rect', { x:Math.min(hx, ex), y:-LT/2, width:r, height:LT, rx:LT*0.25, fill:col }));
    }
    iconG.appendChild(mk('circle', { cx:hx, cy:0, r:LT*0.32, fill:'#101214' }));
  }

  if (doorType === 'sliding') {
    // Two panels on two tracks, overlapping in the middle when shut. Open: the moving panel has slid over
    // the fixed one on its "Slides to" side, the clear gap is dashed and an arrow shows the way it went.
    const toLeft = doorHand === 'left';
    const pt = LT * 0.9, ty = LT * 0.55, pw = W/2 + pt;
    const fixedX = toLeft ? L : R - pw;
    const movX   = isOpen ? fixedX : (toLeft ? R - pw : L);
    iconG.appendChild(mk('rect', { x:fixedX, y:ty - pt/2, width:pw, height:pt, rx:pt*0.3, fill:col, 'fill-opacity':'0.7' }));
    iconG.appendChild(mk('rect', { x:movX, y:-ty - pt/2, width:pw, height:pt, rx:pt*0.3, fill:col, stroke:'#101214', 'stroke-width':pt*0.25 }));
    if (isOpen) {
      const g0 = toLeft ? L + pw : L, g1 = g0 + (W - pw);
      iconG.appendChild(mk('line', { x1:g0 + LN, y1:0, x2:g1 - LN, y2:0, stroke:col, 'stroke-width':LN * 1.4, 'stroke-dasharray':`${LT*0.6},${LT*0.5}` }));
      const mid = (g0 + g1) / 2, a = Math.max(W * 0.08, Math.min(W * 0.16, LT * 1.6)), d = toLeft ? -1 : 1, y = -(ty + pt/2 + a * 0.9);
      iconG.appendChild(mk('path', { d:`M ${mid - d*a} ${y} h ${d*2*a} m ${-d*a*0.75} ${-a*0.65} l ${d*a*0.75} ${a*0.65} l ${-d*a*0.75} ${a*0.65}`,
        fill:'none', stroke:col, 'stroke-width':LN * 2, 'stroke-linecap':'round', 'stroke-linejoin':'round' }));
    } else {
      iconG.appendChild(mk('path', { d:`M ${L} ${-LT*1.1} v ${LT*2.2} M ${R} ${-LT*1.1} v ${LT*2.2}`, stroke:col, 'stroke-width':LN * 1.4, 'stroke-opacity':'0.7' }));
    }

  } else if (doorType === 'roller') {
    // Roller or garage door: a slatted curtain across the opening when shut. Open: the door is drawn
    // raised inside, dashed, as plans show an overhead door.
    const d = Math.min(W * 0.5, W * 0.35 + H);
    iconG.appendChild(mk('rect', { x:L + LN, y:LT * 0.7, width:W - LN*2, height:d, fill:col, 'fill-opacity':isOpen ? '0.18' : '0.05',
      stroke:col, 'stroke-width':LN, 'stroke-dasharray':`${LT*0.9},${LT*0.6}`, 'stroke-opacity':isOpen ? '0.95' : '0.35' }));
    if (!isOpen) {
      iconG.appendChild(mk('rect', { x:L, y:-LT*0.7, width:W, height:LT*1.4, rx:LT*0.3, fill:col }));
      const n = Math.max(3, Math.round(W / (LT * 2.2)));
      for (let i = 1; i < n; i++) {
        const x = L + W * i / n;
        iconG.appendChild(mk('line', { x1:x, y1:-LT*0.7, x2:x, y2:LT*0.7, stroke:'#101214', 'stroke-opacity':'0.55', 'stroke-width':LN * 0.8 }));
      }
    }

  } else if (doorType === 'double') {
    leaf(L, 1, W/2 - LN);
    leaf(R, -1, W/2 - LN);
  } else {
    // Single hinged door: ONE leaf, its swing drawn faint when shut and filled when open.
    if (doorHand === 'left') leaf(L, 1, W); else leaf(R, -1, W);
  }

  // Zoomed far out, a door gets too small to read: add a status dot of fixed screen size in the doorway.
  const ppu = px || scale;
  if (W * ppu < 26) {
    const pr = 4.5 / ppu;
    iconG.appendChild(mk('circle', { cx:0, cy:0, r:pr, fill:col, stroke:'#101214', 'stroke-width':pr * 0.35 }));
  }

  // Open in an armed zone: a soft, still glow behind the door. No moving rings (#29, round 2): they hid the
  // door symbol and redrew every pin ten times a second, too much for an old wall tablet.
  if (isOpen && !isEdit) {
    const suppressDisarmed = localStorage.getItem('ow_hide_door_alert_disarmed') === 'true';
    if (!suppressDisarmed || zoneArmed) {
      const glowR  = (W/2) * (0.8 + (pin.auraRadius || 3) * 0.4);
      const glowId = `dg-${pin.id}`;
      const defs = mk('defs', {});
      const grad = mk('radialGradient', { id:glowId, cx:'50%', cy:'50%', r:'50%' });
      grad.appendChild(mk('stop', { offset:'0%', 'stop-color':col, 'stop-opacity':'0.3' }));
      grad.appendChild(mk('stop', { offset:'100%', 'stop-color':col, 'stop-opacity':'0' }));
      defs.appendChild(grad);
      iconG.insertBefore(mk('circle', { cx:0, cy:0, r:glowR, fill:`url(#${glowId})` }), iconG.firstChild);
      iconG.insertBefore(defs, iconG.firstChild);
    }
  }

  // Editor box
  if (isEdit) {
    iconG.appendChild(mk('rect', {
      x:-W/2-T, y:-W/2-T, width:W+T*2, height:W/2+H/2+T*2,
      fill:'none', stroke:'#0096ff', 'stroke-width':1.5/scale,
      rx:1.5/scale, 'stroke-dasharray':`${3/scale},${2/scale}`
    }));
  }

  // Lock badge: a padlock, always upright, at least 5 pixels in radius on the screen. A relay that works a lock is on when unlocked.
  const lock = lockView(pin.control_entity) || (/^(switch|input_boolean)\./.test(pin.control_entity || '') && (isLocked || isUnlocked)
    ? { text: isLocked ? 'Locked' : 'Unlocked', color: LOCK_COLOURS[isLocked ? 'Locked' : 'Unlocked'] } : null);
  if (lock) {
    const br = Math.max(W * 0.16, 5 / ppu), u = br / 10;
    const badge = mk('g', { 'data-lock': lock.text, transform: `translate(${W/2 + br*1.3},${-H/2}) rotate(${-rot}) scale(${u})` });
    badge.appendChild(mk('circle', { cx:0, cy:0, r:10, fill:lock.color, stroke:'#101214', 'stroke-width':1.5 }));
    badge.appendChild(mk('path', { d: lock.text === 'Unlocked' ? 'M -3 -0.5 V -3.5 A 3 3 0 0 1 2.6 -5' : 'M -3 -0.5 V -3 A 3 3 0 0 1 3 -3 V -0.5', fill:'none', stroke:'#101214', 'stroke-width':1.8, 'stroke-linecap':'round' }));
    badge.appendChild(mk('rect', { x:-4.6, y:-0.8, width:9.2, height:6.6, rx:1.2, fill:'#101214' }));
    iconG.appendChild(badge);
  }

  g.appendChild(iconG);

  if (editorMode) {
    makePinDraggable(g, pin, 'door');
  } else {
    let _moved = false;
    g.addEventListener('pointerdown', e => { _moved = false; e.stopPropagation(); });
    g.addEventListener('pointermove', e => { if (Math.hypot(e.movementX, e.movementY) > 2) _moved = true; });
    g.addEventListener('pointerup', e => {
      e.stopPropagation();
      if (_moved) return;
      if (!hasControl || !pin.control_entity) return;
      const sensorName = haStates[pin.sensor_entity]?.attributes?.friendly_name || haStates[pin.control_entity]?.attributes?.friendly_name;
      const label  = (pin.name && pin.name !== pin.sensor_entity?.split('.').pop() ? pin.name : '') || sensorName || 'the door';
      const action = isLocked ? 'Unlock' : isUnlocked ? 'Lock' : isOpen ? 'Close' : 'Open';
      if (confirm(`${action} ${label}?`)) {
        const domain = pin.control_entity.startsWith('lock.') ? 'lock' : 'switch';
        const svc    = domain === 'lock' ? (isLocked ? 'unlock' : 'lock') : (isLocked ? 'turn_on' : 'turn_off');
        _callService(pin.control_entity, svc);
      }
    });
  }
  return g;
}

function makePinDraggable(g, pin, type) {
  let dragging = false, startClient = null, startPos = null, hasMoved = false;

  g.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.preventDefault();
    dragging      = true;
    _pinDragging  = true;
    _draggingPinId = pin.id;
    hasMoved      = false;
    startClient   = { x: e.clientX, y: e.clientY };
    startPos      = { x: pin.x, y: pin.y };
    g.setPointerCapture(e.pointerId);
  });

  g.addEventListener('pointermove', e => {
    if (!dragging) return;
    const dx = e.clientX - startClient.x;
    const dy = e.clientY - startClient.y;
    if (!hasMoved && Math.hypot(dx, dy) < 4) return;
    hasMoved = true;
    // Get zoom scale for this panel/single
    const panelSvg = g.closest('.fp-svg');
    let s = zoom.scale || 1;
    if (panelSvg) {
      const match = panelSvg.id?.match(/fp-svg-(\d+)/);
      if (match) s = PANEL_ZOOMS[Number(match[1])]?.scale || 1;
    }
    const newX = Math.round(startPos.x + dx / s);
    const newY = Math.round(startPos.y + dy / s);
    // Move g visually via SVG translate — no DOM recreation, pointer capture preserved
    g.setAttribute('transform', `translate(${newX - startPos.x},${newY - startPos.y})`);
    pin.x = newX;
    pin.y = newY;
  });

  g.addEventListener('pointerup', e => {
    if (!dragging) return;
    dragging       = false;
    _pinDragging   = false;
    _draggingPinId = null;
    g.removeAttribute('transform');
    if (hasMoved) {
      if (type === 'light')  saveLight(pin);
      else if (type === 'siren') saveSiren(pin);
      else if (type === 'camera') saveCameraPin(pin);
      else saveDoorPin(pin);
      renderZones();
    } else {
      e.stopPropagation(); // prevent SVG empty-canvas handler from clearing activePinId
      selectPin(type, pin.id);
      console.log('[OW PIN] tap: activePinId=', activePinId, 'selectedZoneId=', selectedZoneId);
      renderZones();
      renderZonesEditor();
    }
  });

  g.addEventListener('pointercancel', () => { dragging = false; _pinDragging = false; _draggingPinId = null; g.removeAttribute('transform'); });
}

let _pinAnimRunning = false;
let _pinDragging    = false; // set during drag to suppress renderPins from removing the dragged element
let _draggingPinId  = null;  // id of pin currently being dragged

function startPinAnimLoop() {
  if (_pinAnimRunning) return;
  _pinAnimRunning = true;
  function loop() {
    // Don't run animation loop in editor mode (causes flicker on selected pins)
    // or during drag (would interfere with pointer capture)
    if (editorMode || _pinDragging) { _pinAnimRunning = false; return; }
    const hasActiveSirens = sirens.some(p => haStates[p.entity_id]?.state === 'on');
    const hasActiveLights = [...owLightsOnMap().values()].flat().some(e => haStates[e]?.state === 'on');
    // Open doors no longer animate (#29), so they don't keep this loop running.
    if (hasActiveSirens || hasActiveLights) {
      renderAllPins();
      // About 10 redraws a second is smooth enough for the siren rings and light glow;
      // every screen frame (60 or more a second) rebuilt all pins and kept a
      // weak PC's CPU and GPU busy.
      setTimeout(loop, 100);
    } else {
      _pinAnimRunning = false;
    }
  }
  requestAnimationFrame(loop);
}
