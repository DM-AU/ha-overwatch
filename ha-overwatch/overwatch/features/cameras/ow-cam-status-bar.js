/* HA Overwatch: camera wall, part 3 of 4. Camera status bar and dot colours. */
(function () {
'use strict';
const CW = window.OW_CamInternal || (window.OW_CamInternal = {});

CW.camDotColour = camDotColour;
CW.camsDotState = camsDotState;
CW.zoneDotState = zoneDotState;
CW.groupDotState = groupDotState;
CW.renderCameraStatusBar = renderCameraStatusBar;

/* ── Camera status bar ───────────────────────────────────────── */
/* ── Dot colour helpers ──────────────────────────────────────── */
function camDotColour(isOn, isActive) {
  if (!isOn) return { colour: '#555', flash: false };
  if (isActive) return { colour: '#ff3b30', flash: true };
  return { colour: '#ff3b30', flash: false };
}

// Aggregate dot state for a set of camera IDs
function camsDotState(camIds, activeIds) {
  if (!camIds.length) return { colour: '#555', flash: false, dim: true };
  const anyOn     = camIds.some(id => CW.camIsEnabled('camera', id));
  const allOn     = camIds.every(id => CW.camIsEnabled('camera', id));
  const anyActive = camIds.some(id => activeIds.has(id));
  if (!anyOn)  return { colour: '#555',    flash: false,     dim: true };
  if (!allOn)  return { colour: '#ff9500', flash: anyActive, dim: false }; // orange = mixed
  return             { colour: '#ff3b30',  flash: anyActive, dim: false }; // red = all on
}

// Aggregate dot for a zone (respects zone-level toggle)
function zoneDotState(zone, activeIds) {
  const cameras = CW.visibleZoneCameras(zone);
  const zoneOn  = CW.camIsEnabled('zone', zone.id);
  if (!cameras.length || !zoneOn) return { colour: zone.colorHex || '#0096ff', flash: false, dim: true };
  return camsDotState(cameras, activeIds);
}

// Aggregate dot for a group (respects zone-level toggles for member zones)
function groupDotState(group, zones, activeIds) {
  const memberZones = (group.zone_ids || []).map(id => zones.find(z => z.id === id)).filter(Boolean)
    .filter(z => CW.visibleZoneCameras(z).length > 0);
  if (!memberZones.length) return { colour: group.colorHex || '#0096ff', flash: false, dim: true };

  // Collect all camera IDs that are in ON zones
  const allCams = memberZones.flatMap(z => {
    const zOn = CW.camIsEnabled('zone', z.id);
    return zOn ? CW.visibleZoneCameras(z) : [];
  });
  if (!allCams.length) return { colour: group.colorHex || '#0096ff', flash: false, dim: true };
  return camsDotState(allCams, activeIds);
}

// All camera IDs across all zones with cameras
function allCameraIds(zones) {
  return zones.flatMap(z => CW.visibleZoneCameras(z));
}

function renderCameraStatusBar() {
  const container = document.getElementById('cameraStatusContainer');
  if (!container) return;

  const OW       = window.OW;
  const zones    = OW.zones;
  const groups   = OW.groups;
  const activeCams = CW.getActiveCameras();
  const activeIds  = new Set(activeCams.map(c => c.id));

  // Lock toggles for direct browser users in server-defaults mode
  const isDirectBrowser = !!document.querySelector('meta[name="ow-direct"]');
  const lockedAttr      = (CW.camUseServerState() && isDirectBrowser) ? 'disabled' : '';

  // ── Compute master state ──────────────────────────────────────
  const allCams  = allCameraIds(zones);
  const masterOn = CW.camIsEnabled('global', 'all');
  const masterDot = camsDotState(allCams, activeIds);

  const zonesWithCameras = zones.filter(z => CW.visibleZoneCameras(z).length > 0);

  // ── Build 3-level tree: groups → zones → cameras ─────────────
  let zonesHtml = '';
  if (zonesWithCameras.length === 0) {
    zonesHtml = `<div class="cam-status-empty">No cameras configured in zones</div>`;
  } else {
    const groupedZoneIds = new Set((groups || []).flatMap(g => g.zone_ids || []));

    // Sort groups alphabetically
    const sortedGroups = [...(groups || [])].sort((a, b) =>
      (a.name || a.id).localeCompare(b.name || b.id));

    // Render a single zone row + its cameras
    const renderZoneRow = (zone, indent) => {
      const cameras  = [...CW.visibleZoneCameras(zone)].sort((a, b) =>
        CW.friendlyName(a).localeCompare(CW.friendlyName(b)));
      const zoneOn   = CW.camIsEnabled('zone', zone.id);
      const colKey   = `cam_zone_collapsed_${zone.id}`;
      const collapsed = localStorage.getItem(colKey) !== 'expanded';
      const dot = zoneDotState(zone, activeIds);
      const pl  = indent === 1 ? '28px' : '14px';

      let html = `
        <div class="cam-dd-zone-header${collapsed ? ' collapsed' : ''}"
             data-zone-id="${zone.id}" data-col-key="${colKey}"
             style="padding-left:${pl};">
          <div class="zone-list-dot${dot.flash ? ' flashing' : ''}"
            style="background:${dot.colour};opacity:${dot.dim ? 0.35 : 1};width:8px;height:8px;border-radius:50%;flex-shrink:0;"></div>
          <span class="cam-dd-zone-name">${escapeHtml(zone.name || zone.id)}</span>
          <svg class="cam-dd-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none"
            style="opacity:0.4;flex-shrink:0;transition:transform 0.2s;transform:rotate(${collapsed ? '-90' : '0'}deg)">
            <path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <label class="zone-toggle-switch" style="flex-shrink:0;" onclick="event.stopPropagation()">
            <input type="checkbox" class="cam-zone-toggle" data-zone-id="${zone.id}" ${zoneOn ? 'checked' : ''} ${lockedAttr}>
            <span class="zone-toggle-track"></span>
          </label>
        </div>
        <div class="cam-dd-cameras" data-zone-id="${zone.id}" style="display:${collapsed ? 'none' : ''};">`;

      cameras.forEach(camId => {
        const camOn    = CW.camIsEnabled('camera', camId);
        const isActive = activeIds.has(camId);
        const isPinned = CW.camPinned.has(camId);
        const dot      = camDotColour(camOn && zoneOn, isActive && camOn && zoneOn);
        const camPl    = indent === 1 ? '44px' : '28px';
        html += `
          <div class="cam-dd-cam-row" style="padding-left:${camPl};">
            <div class="zone-list-dot${dot.flash ? ' flashing' : ''}"
              style="background:${dot.colour};opacity:${camOn && zoneOn ? 1 : 0.3};width:6px;height:6px;border-radius:50%;flex-shrink:0;"></div>
            <span class="cam-dd-cam-name">${escapeHtml(CW.friendlyName(camId))}${isPinned ? ' <span style="font-size:9px;color:#ff9500;">📌</span>' : ''}</span>
            <label class="zone-toggle-switch" style="flex-shrink:0;" onclick="event.stopPropagation()">
              <input type="checkbox" class="cam-entity-toggle" data-cam-id="${camId}" ${camOn ? 'checked' : ''} ${lockedAttr}>
              <span class="zone-toggle-track"></span>
            </label>
          </div>`;
      });

      html += `</div>`;
      return html;
    };

    // Render groups (with their member zones)
    sortedGroups.forEach(group => {
      const memberZones = (group.zone_ids || [])
        .map(id => zones.find(z => z.id === id))
        .filter(z => z && CW.visibleZoneCameras(z).length > 0)
        .sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));
      if (!memberZones.length) return;

      const gColKey    = `cam_grp_collapsed_${group.id}`;
      const gCollapsed = localStorage.getItem(gColKey) !== 'expanded';
      const gDot       = groupDotState(group, zones, activeIds);

      // Group is "on" if ALL cameras in all member zones are on (derived from children)
      const gAllOn = CW.camIsEnabled('group', group.id);

      zonesHtml += `
        <div class="cam-dd-group-header${gCollapsed ? ' collapsed' : ''}"
             data-group-id="${group.id}" data-col-key="${gColKey}">
          <div class="zone-list-dot${gDot.flash ? ' flashing' : ''}"
            style="background:${gDot.colour};opacity:${gDot.dim ? 0.35 : 1};width:9px;height:9px;border-radius:50%;flex-shrink:0;"></div>
          <span class="cam-dd-group-name">${escapeHtml(group.name || group.id)}</span>
          <svg class="cam-dd-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none"
            style="opacity:0.4;flex-shrink:0;transition:transform 0.2s;transform:rotate(${gCollapsed ? '-90' : '0'}deg)">
            <path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <label class="zone-toggle-switch" style="flex-shrink:0;" onclick="event.stopPropagation()">
            <input type="checkbox" class="cam-group-toggle" data-group-id="${group.id}" ${gAllOn ? 'checked' : ''} ${lockedAttr}>
            <span class="zone-toggle-track"></span>
          </label>
        </div>
        <div class="cam-dd-group-zones" data-group-id="${group.id}" style="display:${gCollapsed ? 'none' : ''};">`;

      memberZones.forEach(zone => { zonesHtml += renderZoneRow(zone, 1); });
      zonesHtml += `</div>`;
    });

    // Ungrouped zones (sorted alphabetically)
    const ungroupedZones = zonesWithCameras
      .filter(z => !groupedZoneIds.has(z.id))
      .sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));

    if (ungroupedZones.length) {
      ungroupedZones.forEach(zone => { zonesHtml += renderZoneRow(zone, 0); });
    }

    // Pinned cameras not in any zone
    const allZoneCams = new Set(zones.flatMap(z => CW.visibleZoneCameras(z)));
    const orphanPins  = [...CW.camPinned].filter(id => !CW.camIsHidden(id) && !allZoneCams.has(id))
      .sort((a, b) => CW.friendlyName(a).localeCompare(CW.friendlyName(b)));
    if (orphanPins.length) {
      zonesHtml += `<div class="cam-dd-zone-header" style="border-top:1px solid rgba(255,255,255,0.06);cursor:default;">
        <div style="width:8px;height:8px;border-radius:50%;background:#ff9500;flex-shrink:0;"></div>
        <span class="cam-dd-zone-name" style="color:#777;">Pinned (no zone)</span>
      </div>`;
      orphanPins.forEach(camId => {
        const camOn    = CW.camIsEnabled('camera', camId);
        const isActive = activeIds.has(camId);
        const dot      = camDotColour(camOn, isActive && camOn);
        zonesHtml += `
          <div class="cam-dd-cam-row" style="padding-left:28px;">
            <div class="zone-list-dot${dot.flash ? ' flashing' : ''}"
              style="background:${dot.colour};opacity:${camOn ? 1 : 0.3};width:6px;height:6px;border-radius:50%;flex-shrink:0;"></div>
            <span class="cam-dd-cam-name">${escapeHtml(CW.friendlyName(camId))} <span style="font-size:9px;color:#ff9500;">📌</span></span>
            <label class="zone-toggle-switch" style="flex-shrink:0;">
              <input type="checkbox" class="cam-entity-toggle" data-cam-id="${camId}" ${camOn ? 'checked' : ''} ${lockedAttr}>
              <span class="zone-toggle-track"></span>
            </label>
          </div>`;
      });
    }
  }

  // ── Status bar pill ────────────────────────────────────────
  const anyActive    = activeCams.length > 0;
  const masterLabel  = masterOn ? 'Cameras Active' : 'Cameras Off';
  const masterColour = masterDot.dim ? '#555' : masterDot.colour;
  const masterFlash  = !masterDot.dim && masterDot.flash;

  const sidebarOnRight = (OW.uiConfig.sidebar_position || 'right') !== 'left';
  const hasHidden = CW.camHidden.size > 0;

  // Retry button (only shown when cameras are hidden due to failures)
  const retrySide = sidebarOnRight
    ? 'position:absolute;left:12px;top:0;display:flex;gap:4px;align-items:center;'
    : 'position:absolute;right:12px;top:0;display:flex;gap:4px;align-items:center;';

  const retryButton = hasHidden ? `
    <div style="${retrySide}">
      <button class="cam-mode-btn" id="camRetryBtn" style="color:#ff9500;border-color:rgba(255,149,0,0.3);" title="Retry ${CW.camHidden.size} hidden camera(s)">↺ Retry</button>
    </div>` : '';

  container.innerHTML = `
    ${retryButton}
    <div class="cam-status-bar" id="camStatusBar">
      <div class="cam-status-inner" id="camStatusToggle">
        <div class="zone-list-dot${masterFlash ? ' flashing' : ''}"
          style="width:8px;height:8px;border-radius:50%;flex-shrink:0;background:${masterColour};"></div>
        <span class="cam-status-label">${masterLabel}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" style="opacity:0.5;margin-left:4px;transition:transform 0.2s;transform:rotate(${CW.camStatusOpen ? '180' : '0'}deg)">
          <path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
    </div>
  `;

  // ── Portal dropdown — lives on body, escapes overflow:hidden clipping ──
  let dd = document.getElementById('camStatusDd');
  if (!dd) {
    dd = document.createElement('div');
    dd.id = 'camStatusDd';
    document.body.appendChild(dd);
  }
  dd.className = 'cam-status-dd cam-status-dd-portal';

  const lockedNote = (lockedAttr)
    ? `<div style="font-size:10px;color:#555;padding:6px 14px;border-top:1px solid rgba(255,255,255,0.05);">
        Camera toggles controlled by HA entities (server defaults).<br>
        Switch to Per device in Settings → Cameras to override locally.
       </div>` : '';

  dd.innerHTML = `
    <div class="cam-status-master">
      <div class="zone-list-dot${masterFlash ? ' flashing' : ''}"
        style="width:8px;height:8px;border-radius:50%;flex-shrink:0;background:${masterColour};opacity:${masterDot.dim ? 0.35 : 1};"></div>
      <span style="flex:1;font-size:11px;font-weight:600;color:#aaa;margin-left:6px;">All Cameras</span>
      <label class="zone-toggle-switch" style="flex-shrink:0;${lockedAttr ? 'opacity:0.4;' : ''}">
        <input type="checkbox" id="camGlobalToggle" ${masterOn ? 'checked' : ''} ${lockedAttr}>
        <span class="zone-toggle-track"></span>
      </label>
    </div>
    <div style="height:1px;background:rgba(255,255,255,0.06);margin:0 14px 4px;"></div>
    ${zonesHtml}
    ${lockedNote}
  `;
  dd.style.display = CW.camStatusOpen ? 'block' : 'none';

  function positionDropdown() {
    const toggle = document.getElementById('camStatusToggle');
    if (!toggle) return;
    const r = toggle.getBoundingClientRect();
    if (r.width === 0) return;
    dd.style.position  = 'fixed';
    dd.style.top       = (r.bottom + 6) + 'px';
    dd.style.left      = (r.left + r.width / 2) + 'px';
    dd.style.transform = 'translateX(-50%)';
    dd.style.zIndex    = '9000';
  }
  requestAnimationFrame(() => {
    positionDropdown();
    // Second attempt in case panel hasn't laid out yet
    setTimeout(positionDropdown, 100);
  });

  // Expose toggle function globally
  window._camToggle = () => {
    CW.camStatusOpen = !CW.camStatusOpen;
    localStorage.setItem('cam_status_open', CW.camStatusOpen ? 'true' : 'false');
    const d = document.getElementById('camStatusDd');
    if (d) d.style.display = CW.camStatusOpen ? 'block' : 'none';
    const chev = document.querySelector('#camStatusToggle svg');
    if (chev) chev.style.transform = `rotate(${CW.camStatusOpen ? '180' : '0'}deg)`;
    if (CW.camStatusOpen) positionDropdown();
  };

  // Wire onclick synchronously — element exists immediately after innerHTML
  const toggleEl = document.getElementById('camStatusToggle');
  if (toggleEl) toggleEl.onclick = window._camToggle;

  // Master toggle — server mode: let HA WS state_changed drive re-render
  //                  device mode: write localStorage then re-render immediately
  document.getElementById('camGlobalToggle')?.addEventListener('change', async e => {
    const on = e.target.checked;
    await CW.camSetEnabled('all', 'all', on);
    if (!CW.camUseServerState()) {
      zonesWithCameras.forEach(zone => {
        localStorage.setItem(CW.CAM_ZONE_PREFIX + zone.id, on ? 'true' : 'false');
        CW.visibleZoneCameras(zone).forEach(id => localStorage.setItem(CW.CAM_TOGGLE_PREFIX + id, on ? 'true' : 'false'));
      });
      renderCameraStatusBar(); CW.renderCameraGrid();
    }
    // Server mode: HA WS event will update haStates and trigger camUpdate → re-render
  });

  // Group header: collapse/expand
  document.querySelectorAll('.cam-dd-group-header').forEach(hdr => {
    hdr.addEventListener('click', e => {
      if (e.target.closest('label,input')) return;
      const colKey = hdr.dataset.colKey;
      const content = hdr.nextElementSibling;
      const isCol = content?.style.display === 'none';
      if (content) content.style.display = isCol ? '' : 'none';
      const chev = hdr.querySelector('.cam-dd-chevron');
      if (chev) chev.style.transform = `rotate(${isCol ? '0' : '-90'}deg)`;
      localStorage.setItem(colKey, isCol ? 'expanded' : 'collapsed');
    });
  });

  // Group toggles
  document.querySelectorAll('.cam-group-toggle').forEach(chk => {
    chk.addEventListener('change', async e => {
      const gid = e.target.dataset.groupId;
      const on  = e.target.checked;
      const group = (groups || []).find(g => g.id === gid);
      const memberZones = (group?.zone_ids || []).map(id => zones.find(z => z.id === id))
        .filter(z => z && CW.visibleZoneCameras(z).length > 0);
      // Always call the group-level switch first
      await CW.camSetEnabled('camera_group', gid, on);
      if (CW.camUseServerState()) {
        // Server mode: cascade group → member zones → cameras directly.
        // HA has no built-in cascade for camera group switches, so we must call each entity.
        memberZones.forEach(zone => {
          CW.camSetEnabled('zone', zone.id, on);
          CW.visibleZoneCameras(zone).forEach(camId => CW.camSetEnabled('camera', camId, on));
        });
        // Re-render will happen when HA WS state_changed events come back for each entity
      } else {
        memberZones.forEach(zone => {
          localStorage.setItem(CW.CAM_ZONE_PREFIX + zone.id, on ? 'true' : 'false');
          CW.visibleZoneCameras(zone).forEach(id => localStorage.setItem(CW.CAM_TOGGLE_PREFIX + id, on ? 'true' : 'false'));
        });
        renderCameraStatusBar(); CW.renderCameraGrid();
      }
    });
  });

  // Zone header: collapse/expand cameras
  document.querySelectorAll('.cam-dd-zone-header').forEach(hdr => {
    hdr.addEventListener('click', e => {
      if (e.target.closest('label,input')) return;
      const colKey = hdr.dataset.colKey;
      if (!colKey) return;
      const content = hdr.nextElementSibling;
      const isCol = content?.style.display === 'none';
      if (content) content.style.display = isCol ? '' : 'none';
      const chev = hdr.querySelector('.cam-dd-chevron');
      if (chev) chev.style.transform = `rotate(${isCol ? '0' : '-90'}deg)`;
      localStorage.setItem(colKey, isCol ? 'expanded' : 'collapsed');
    });
  });

  // Zone toggles
  document.querySelectorAll('.cam-zone-toggle').forEach(chk => {
    chk.addEventListener('change', async e => {
      const zid = e.target.dataset.zoneId;
      const on  = e.target.checked;
      const zone = zones.find(z => z.id === zid);
      await CW.camSetEnabled('zone', zid, on);
      if (CW.camUseServerState()) {
        // Server mode: cascade zone → member cameras directly.
        // HA has no built-in cascade for camera zone switches, so we call each entity.
        CW.visibleZoneCameras(zone).forEach(camId => CW.camSetEnabled('camera', camId, on));
        // Re-render will happen when HA WS state_changed events come back
      } else {
        localStorage.setItem(CW.CAM_ZONE_PREFIX + zid, on ? 'true' : 'false');
        CW.visibleZoneCameras(zone).forEach(id => localStorage.setItem(CW.CAM_TOGGLE_PREFIX + id, on ? 'true' : 'false'));
        renderCameraStatusBar(); CW.renderCameraGrid();
      }
    });
  });

  // Camera toggles
  document.querySelectorAll('.cam-entity-toggle').forEach(chk => {
    chk.addEventListener('change', async e => {
      const camId = e.target.dataset.camId;
      const on    = e.target.checked;
      await CW.camSetEnabled('camera', camId, on);

      if (CW.camUseServerState()) {
        // Server mode: bottom-up cascade — update zone and group switches to reflect new state.
        // The zone/group switch state is DERIVED from children (any off = parent off).
        // We update the zone switch immediately so /ow/states reflects truth on next poll.
        const parentZone = zones.find(z => (z.cameras || []).includes(camId));
        if (parentZone) {
          // Zone is ON only if ALL its cameras are still ON after this change
          const zoneNowOn = (parentZone.cameras || []).every(id =>
            id === camId ? on : CW.camIsEnabled('camera', id)
          );
          CW.camSetEnabled('zone', parentZone.id, zoneNowOn);

          // Group containing this zone: ON only if ALL member zones are now ON
          const parentGroup = (groups || []).find(g =>
            (g.zone_ids || []).includes(parentZone.id)
          );
          // Do NOT call camSetEnabled for the group — group display is derived from
          // children via camIsEnabled('group') so it reflects correctly without writing
          // to HA. Writing to the group HA switch would trigger server-side cascadeSwitchState
          // which would turn off ALL zones in the group, not just the one camera's zone.
        }
        // Re-render will happen on next /ow/states poll (Direct Mode) or WS state_changed
      } else {
        // Device mode: update localStorage bottom-up
        localStorage.setItem(CW.CAM_TOGGLE_PREFIX + camId, on ? 'true' : 'false');
        const parentZone = zones.find(z => (z.cameras || []).includes(camId));
        if (parentZone) {
          const allOn = (parentZone.cameras || []).every(id => CW.camIsEnabled('camera', id));
          localStorage.setItem(CW.CAM_ZONE_PREFIX + parentZone.id, allOn ? 'true' : 'false');
        }
        renderCameraStatusBar(); CW.renderCameraGrid();
      }
    });
  });

  const retryBtn = document.getElementById('camRetryBtn');
  if (retryBtn) retryBtn.onclick = () => {
    CW.camHidden.clear();
    CW.camFailCount = {};
    const grid = document.getElementById('cameraGrid');
    if (grid) grid.innerHTML = '';
    CW.renderCameraGrid();
    renderCameraStatusBar();
  };
}

/* ── Utility ─────────────────────────────────────────────────── */
function escapeHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
})();
