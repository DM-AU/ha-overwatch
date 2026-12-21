/* HA Overwatch: camera wall, part 4 of 4. Update loop, modal bindings, full screen, camera-page sidebar, start-up. Load last. */
(function () {
'use strict';
const CW = window.OW_CamInternal || (window.OW_CamInternal = {});

/* ── Main update loop ────────────────────────────────────────── */
CW.camUpdateInterval = null;

function camUpdate() {
  CW.renderCameraGrid();

  const OW       = window.OW;
  if (!OW) return;
  const zones    = OW.zones || [];
  const groups   = OW.groups || [];
  const activeCams = CW.getActiveCameras();
  const activeIds  = new Set(activeCams.map(c => c.id));

  // ── Master dot (in status pill) ────────────────────────────
  const allCams = zones.flatMap(z => z.cameras || []);
  const mDot    = CW.camsDotState(allCams, activeIds);
  const masterDotEl = document.querySelector('#camStatusToggle .zone-list-dot');
  if (masterDotEl) {
    masterDotEl.style.background = mDot.dim ? '#555' : mDot.colour;
    masterDotEl.style.opacity    = mDot.dim ? '0.35' : '1';
    masterDotEl.classList.toggle('flashing', !mDot.dim && mDot.flash);
  }

  // ── Dropdown dots (only if open) ───────────────────────────
  const dd = document.getElementById('camStatusDd');
  if (!dd || dd.style.display === 'none') return;

  // Master dot inside dropdown
  const ddMasterDot = dd.querySelector('.cam-status-master .zone-list-dot');
  if (ddMasterDot) {
    ddMasterDot.style.background = mDot.dim ? '#555' : mDot.colour;
    ddMasterDot.style.opacity    = mDot.dim ? '0.35' : '1';
    ddMasterDot.classList.toggle('flashing', !mDot.dim && mDot.flash);
  }

  // Group dots
  dd.querySelectorAll('.cam-dd-group-header').forEach(hdr => {
    const gid   = hdr.dataset.groupId;
    const group = groups.find(g => g.id === gid);
    if (!group) return;
    const gDot  = CW.groupDotState(group, zones, activeIds);
    const dot   = hdr.querySelector('.zone-list-dot');
    if (dot) {
      dot.style.background = gDot.dim ? '#555' : gDot.colour;
      dot.style.opacity    = gDot.dim ? '0.35' : '1';
      dot.classList.toggle('flashing', !gDot.dim && gDot.flash);
    }
  });

  // Zone dots
  dd.querySelectorAll('.cam-dd-zone-header').forEach(hdr => {
    const zid  = hdr.dataset.zoneId;
    const zone = zones.find(z => z.id === zid);
    if (!zone) return;
    const zDot = CW.zoneDotState(zone, activeIds);
    const dot  = hdr.querySelector('.zone-list-dot');
    if (dot) {
      dot.style.background = zDot.dim ? (zone.colorHex || '#0096ff') : zDot.colour;
      dot.style.opacity    = zDot.dim ? '0.35' : '1';
      dot.classList.toggle('flashing', !zDot.dim && zDot.flash);
    }
  });

  // Camera dots
  dd.querySelectorAll('.cam-dd-cam-row').forEach(row => {
    const toggle = row.querySelector('.cam-entity-toggle');
    if (!toggle) return;
    const camId  = toggle.dataset.camId;
    const camOn  = CW.camIsEnabled('camera', camId);
    const isActive = activeIds.has(camId);
    const cDot   = CW.camDotColour(camOn, isActive && camOn);
    const dot    = row.querySelector('.zone-list-dot');
    if (dot) {
      dot.style.background = cDot.colour;
      dot.style.opacity    = camOn ? '1' : '0.3';
      dot.classList.toggle('flashing', cDot.flash);
    }
  });
}

/* ── Modal bindings ─────────────────────────────────────────── */
function bindModal() {
  // Inject fullscreen button into modal if not already present
  const modal = document.getElementById('cameraModal');
  if (modal && !document.getElementById('camModalFullscreenBtn')) {
    // Find the button row (contains camModalClose)
    const closeBtn = document.getElementById('camModalClose');
    if (closeBtn) {
      const fsBtn = document.createElement('button');
      fsBtn.id = 'camModalFullscreenBtn';
      fsBtn.textContent = '⛶';
      fsBtn.title = 'Full screen';
      fsBtn.style.cssText = closeBtn.style.cssText || '';
      fsBtn.className = closeBtn.className || 'cam-mode-btn';
      closeBtn.parentNode.insertBefore(fsBtn, closeBtn);
    }
  }

  document.getElementById('camModalClose')?.addEventListener('click', CW.closeCameraModal);
  document.getElementById('camModalBackdrop')?.addEventListener('click', CW.closeCameraModal);

  document.getElementById('camModalModeBtn')?.addEventListener('click', () => {
    CW.camModalMode = CW.camModalMode === 'live' ? 'snapshot' : 'live';
    const img     = document.getElementById('camModalImg');
    const modeBtn = document.getElementById('camModalModeBtn');
    if (img && modeBtn && CW.camModalEntityId) CW.updateModalMode(img, modeBtn, CW.camModalEntityId);
  });

  document.getElementById('camModalPinBtn')?.addEventListener('click', () => {
    if (!CW.camModalEntityId) return;
    const OW = window.OW;
    const pinBtn = document.getElementById('camModalPinBtn');
    if (CW.camPinned.has(CW.camModalEntityId)) {
      CW.camPinned.delete(CW.camModalEntityId);
      pinBtn.textContent = '📌 Pin';
    } else {
      CW.camPinned.add(CW.camModalEntityId);
      pinBtn.textContent = '📌 Unpin';
    }
    // Save to localStorage so pins survive browser refresh
    localStorage.setItem('ow_cam_pinned', JSON.stringify([...CW.camPinned]));
    OW.uiConfig.cam_pinned = JSON.stringify([...CW.camPinned]);
    CW.renderCameraStatusBar();
    CW.renderCameraGrid();
  });

  document.getElementById('camModalFullscreenBtn')?.addEventListener('click', () => {
    if (!CW.camModalEntityId) return;
    openCameraFullscreen(CW.camModalEntityId);
  });

  document.addEventListener('fullscreenchange', () => {
    const btn = document.getElementById('camModalFullscreenBtn');
    if (btn) btn.textContent = document.fullscreenElement ? '⊡' : '⛶';
  });
}

/* ── Proper fullscreen — dedicated overlay, then native API ──── */
function openCameraFullscreen(entityId) {
  // Remove any existing fullscreen overlay
  document.getElementById('camFullscreenOverlay')?.remove();

  // Same mode as the pop-up it was opened from (or this device's default).
  const isLive = !!window.OWLive && (CW.camModalOpen ? CW.camModalMode === 'live' : CW.camPreferredMode() === 'live');
  let fsLive = null;
  // Only one video at a time on a tablet: stop the pop-up's while full screen is open.
  const resumeModalLive = CW.camModalOpen && !!CW.camModalLive;
  CW.stopModalLive();
  const overlay = document.createElement('div');
  overlay.id = 'camFullscreenOverlay';
  overlay.style.cssText = `
    position:fixed; inset:0; z-index:99999;
    background:#000;
    display:flex; flex-direction:column; align-items:center; justify-content:center;
  `;

  const label = document.createElement('div');
  label.textContent = CW.friendlyName(entityId);
  label.style.cssText = 'position:absolute;top:12px;left:16px;color:#fff;font-size:14px;font-weight:600;opacity:0.8;z-index:2;';

  const closeBtn = document.createElement('button');
  closeBtn.textContent = '✕';
  closeBtn.style.cssText = 'position:absolute;top:10px;right:14px;background:rgba(0,0,0,0.5);border:1px solid rgba(255,255,255,0.2);color:#fff;border-radius:6px;padding:6px 12px;cursor:pointer;font-size:16px;z-index:2;';
  const closeOverlay = () => {
    if (!document.body.contains(overlay)) return;
    if (fsLive) { fsLive.stop(); fsLive = null; }
    overlay.remove();
    if (resumeModalLive && CW.camModalOpen && CW.camModalEntityId) {
      CW.updateModalMode(document.getElementById('camModalImg'), document.getElementById('camModalModeBtn'), CW.camModalEntityId);
    }
  };
  closeBtn.onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    closeOverlay();
  };

  const media = document.createElement('div');
  media.style.cssText = 'width:100%;height:100%;display:flex;align-items:center;justify-content:center;';

  media.className = 'cam-fs-media';
  const showFsSnapshot = () => {
    window.OWLive?.setBadge(media, false);
    const img = document.createElement('img');
    img.src = CW.camSnapshotUrl(entityId); // always high-res in fullscreen
    img.style.cssText = 'max-width:100%;max-height:100%;object-fit:contain;';
    // Refresh snapshot at configured interval
    const intervalMs = Math.max((CW.isIngressBrowser() ? 60 : 30) * 1000, (parseInt(localStorage.getItem('ow_snap_interval') || window.OW?.uiConfig?.cam_snapshot_interval || 30) || 30) * 1000);
    const timer = setInterval(() => {
      if (!document.body.contains(overlay)) { clearInterval(timer); return; }
      img.src = CW.camSnapshotUrl(entityId); // backend cache handles freshness
    }, intervalMs);
    media.appendChild(img);
  };
  if (isLive) {
    fsLive = window.OWLive.attach(media, entityId, {
      onFallback: () => { fsLive = null; if (document.body.contains(overlay)) showFsSnapshot(); },
    });
  } else {
    showFsSnapshot();
  }

  overlay.appendChild(label);
  overlay.appendChild(media);
  overlay.appendChild(closeBtn);
  document.body.appendChild(overlay);

  // Request native fullscreen on the overlay element
  overlay.requestFullscreen?.()
    || overlay.webkitRequestFullscreen?.()
    || overlay.mozRequestFullScreen?.();

  // Close on Escape
  const escHandler = e => {
    if (e.key === 'Escape') { closeOverlay(); document.removeEventListener('keydown', escHandler); }
  };
  document.addEventListener('keydown', escHandler);
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && document.body.contains(overlay)) closeOverlay();
  }, { once: true });
}

// buildCamYamlPatch removed — partial saves destroyed ui.yaml.
// Camera config persists via app.js buildYamlContent() on full Settings save.

/* ── Override sidebar loading for camera page ─────────────────── */
// app.js loads modules/sidebar.html by default.
// We hook after DOMContentLoaded once OW is ready to swap in camera sidebar.
async function initCameraPage() {
  const OW = window.OW;

  // Parse config
  // Load low-res map from dedicated file (more reliable than uiConfig round-trip)
  try {
    const r = await fetch(OW.apiPath('ow/cam-low-res-map') + '?v=' + Date.now());
    if (r.ok) {
      CW.camLowResMap = await r.json();
      OW.uiConfig.cam_low_res_map = JSON.stringify(CW.camLowResMap);
      console.log('[CAM] Low-res map loaded:', CW.camLowResMap);
    } else {
      CW.camLowResMap = JSON.parse(OW.uiConfig.cam_low_res_map || '{}');
      console.log('[CAM] Low-res map from uiConfig:', CW.camLowResMap);
    }
  } catch(e) { 
    console.warn('[CAM] Failed to load low-res map:', e);
    try { CW.camLowResMap = JSON.parse(OW.uiConfig.cam_low_res_map || '{}'); } catch { CW.camLowResMap = {}; }
  }

  // Load pinned cameras — localStorage first (per-device, persists refresh), fall back to uiConfig
  try {
    const stored = localStorage.getItem('ow_cam_pinned');
    CW.camPinned = new Set(JSON.parse(stored || OW.uiConfig.cam_pinned || '[]'));
  } catch { CW.camPinned = new Set(); }

  // Grid tiles, pop-up and full screen use this device's camera mode
  // (Settings > Display): live video by default, snapshots for old tablets.
  CW.camMode = 'snapshot';
  CW.camModalMode = CW.camPreferredMode();

  // Expose for settings panel source toggle
  window.renderCameraStatusBar = CW.renderCameraStatusBar;
  window.openCameraModal       = CW.openCameraModal;
  window.openCameraFullscreen  = openCameraFullscreen;
  window.setCamLowResMap       = map => { CW.camLowResMap = map; console.log('[CAM] Low-res map updated:', map); };

  // Initial renders
  CW.renderCameraStatusBar();
  CW.renderCameraGrid();
  bindModal();

  // snapshot-grid-v1.2: start bounded snapshot refresh only
  CW.startSnapshotRefresh();

  // Poll every 2s for zone state changes
  CW.camUpdateInterval = setInterval(camUpdate, 2000);

  // Close camera dropdown when clicking outside it
  document.addEventListener('pointerdown', e => {
    const dd = document.getElementById('camStatusDd');
    const bar = document.getElementById('camStatusToggle');
    if (!dd || dd.style.display === 'none') return;
    if (!dd.contains(e.target) && !bar?.contains(e.target)) {
      CW.camStatusOpen = false;
      dd.style.display = 'none';
      localStorage.setItem('cam_status_open', 'false');
    }
  });

  // Pause camera updates when tab is hidden — reduces HA/Protect load significantly
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      // Tab hidden: stop snapshot refresh and slow down camUpdate
      CW.stopSnapshotRefresh();
      CW.stopLiveRecycle();
      CW.stopModalLive(); // no video download while the screen is off or another app is in front
      CW.stopAllTileLive();
      if (CW.camUpdateInterval) { clearInterval(CW.camUpdateInterval); CW.camUpdateInterval = null; }
      CW.camUpdateInterval = setInterval(camUpdate, 30000); // 30s when hidden
    } else {
      // Tab visible again: resume normal operation with jitter
      if (CW.camUpdateInterval) { clearInterval(CW.camUpdateInterval); CW.camUpdateInterval = null; }
      CW.camUpdateInterval = setInterval(camUpdate, 2000);
      setTimeout(CW.startSnapshotRefresh, Math.random() * 500);
      CW.camTileLiveFailed.clear();
      CW.syncTileLive();
      if (CW.camModalOpen && CW.camModalEntityId && CW.camModalMode === 'live' && !CW.camModalLive) {
        CW.updateModalMode(document.getElementById('camModalImg'), document.getElementById('camModalModeBtn'), CW.camModalEntityId);
      }
    }
  });

  // Expose update function for app.js to call on HA state changes
  window.camUpdate = camUpdate;

  // Allow settings panel to change mode live
  window._camSetMode = (mode) => {
    CW.camMode = 'snapshot';
    window.OWLive?.setPreferredMode(mode);
    CW.camModalMode = CW.camPreferredMode();
    CW.camTileLiveFailed.clear();
    CW.stopLiveRecycle();
    CW.startSnapshotRefresh();
    CW.renderCameraGrid();
    CW.renderCameraStatusBar();
  };

  // Clear hidden cameras on HA reconnect
  window.camResetHidden = () => {
    CW.camHidden.clear();
    CW.camFailCount = {};
    CW.renderCameraGrid();
  };

  OW.logEvent('info', 'Camera dashboard initialised.', 'system');
}

/* ── Boot ────────────────────────────────────────────────────── */
window.addEventListener('DOMContentLoaded', () => {
  CW.waitForOW(initCameraPage);
});
})();
