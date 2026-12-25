/* HA Overwatch: camera wall, part 2 of 4. Camera grid, live video on tiles, snapshot refresh, failure handling, modal. */
(function () {
'use strict';
const CW = window.OW_CamInternal || (window.OW_CamInternal = {});

CW.renderCameraGrid = renderCameraGrid;
CW.layoutCameraGrid = layoutCameraGrid;
CW.stopAllTileLive = stopAllTileLive;
CW.syncTileLive = syncTileLive;
CW.startSnapshotRefresh = startSnapshotRefresh;
CW.stopSnapshotRefresh = stopSnapshotRefresh;
CW.stopLiveRecycle = stopLiveRecycle;
CW.openCameraModal = openCameraModal;
CW.camPreferredMode = camPreferredMode;
CW.stopModalLive = stopModalLive;
CW.updateModalMode = updateModalMode;
CW.closeCameraModal = closeCameraModal;

/* ── Render camera grid ─────────────────────────────────────── */
function renderCameraGrid() {
  const grid   = document.getElementById('cameraGrid');
  const empty  = document.getElementById('cameraEmpty');
  if (!grid) return;

  const cameras = CW.getActiveCameras();
  const cfg     = window.OW.uiConfig;
  // camMode is set by user via Snapshot/Live buttons — do NOT override it here
  // (initial value is set once in initCameraPage from uiConfig)

  if (cameras.length === 0) {
    stopAllTileLive();
    grid.style.display  = 'none';
    if (empty) empty.style.display = 'flex';
    return;
  }

  grid.style.display  = '';
  if (empty) empty.style.display = 'none';

  watchGridShape(grid);

  // Build a set of current ids
  const currentIds = new Set(cameras.map(c => c.id));

  // Remove tiles no longer active
  [...grid.querySelectorAll('.cam-tile')].forEach(tile => {
    if (!currentIds.has(tile.dataset.entityId)) { stopTileLive(tile.dataset.entityId); tile.remove(); }
  });

  // Add or update tiles. A tile's place comes from data-order (and CSS order), not
  // from its place in the DOM: moving a playing <video> in the DOM pauses it.
  cameras.forEach((cam, index) => {
    const tileId   = `cam-tile-${cam.id.replace(/\W/g, '_')}`;
    const tileEntity = CW.tileEntityFor(cam.id);
    let tile = document.getElementById(tileId);

    if (!tile) {
      tile = document.createElement('div');
      tile.className        = 'cam-tile';
      tile.id               = tileId;
      tile.dataset.entityId = cam.id;

      const label = document.createElement('div');
      label.className = 'cam-tile-label';
      setTileLabel(label, cam.id, tileEntity);
      if (localStorage.getItem('ow_hide_cam_labels') === 'true') label.style.display = 'none';

      const media = document.createElement('div');
      media.className = 'cam-tile-media';

      const img = document.createElement('img');
      img.className = 'cam-tile-img';
      img.src = CW.camSnapshotUrl(tileEntity);
      img.alt = '';
      attachFailureHandler(img, cam.id);
      media.appendChild(img);
      media.dataset.res = CW.camQuality(tileEntity);
      window.OWLive?.setBadge(media, false);

      if (cam.pinned) {
        const pin = document.createElement('div');
        pin.className = 'cam-tile-pin';
        pin.title = 'Pinned camera';
        pin.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2L8 9H3l7.5 6-3 7L12 18l4.5 4-3-7L21 9h-5z"/></svg>`;
        tile.appendChild(pin);
      }

      tile.appendChild(label);
      tile.appendChild(media);

      tile.addEventListener('click', () => openCameraModal(cam.id));
      grid.appendChild(tile);
    } else {
      // Update label in case friendly name changed
      const label = tile.querySelector('.cam-tile-label');
      if (label) setTileLabel(label, cam.id, tileEntity);
    }
    if (tile.dataset.order !== String(index)) { tile.dataset.order = String(index); tile.style.order = String(index); }
  });

  layoutCameraGrid();
  syncTileLive();
}

/* Camera name, plus a small note saying which stream the tile shows: "low res"
 * or "high res" (CW.camQuality).
 * Touches the DOM only when the text changes. */
function setTileLabel(label, camId, tileEntity) {
  const name = CW.friendlyName(camId);
  const chip = CW.camQuality(tileEntity), low = chip === 'SD';
  // HD / SD chip in the corner badge, shown even with names hidden.
  const media = label.parentElement?.querySelector('.cam-tile-media');
  if (media && media.dataset.res !== chip) {
    media.dataset.res = chip;
    const badge = media.querySelector('.cam-live-badge');
    if (badge) { delete badge.dataset.res; window.OWLive?.setBadge(media, badge.classList.contains('is-live')); }
  }
  const key = name + '|' + low;
  if (label.dataset.key === key) return;
  label.dataset.key = key;
  label.textContent = name;
  const res = document.createElement('span');
  res.className = 'cam-tile-res' + (low ? '' : ' is-high');
  res.textContent = low ? 'low res' : 'high res';
  label.appendChild(res);
}

/* ── Tile layout ──────────────────────────────────────────────
 * Default: tiles follow each camera's shape (CW.computeFitLayout, #53).
 * Settings > Cameras "Equal size camera tiles" keeps the old equal grid. */
function camEqualGrid() { return localStorage.getItem('ow_cam_equal_grid') === 'true'; }

// The grid's tiles in display order (data-order, set by renderCameraGrid).
function orderedTiles(grid) {
  return [...grid.querySelectorAll('.cam-tile')].sort((a, b) => (+a.dataset.order || 0) - (+b.dataset.order || 0));
}

function layoutCameraGrid() {
  const grid = document.getElementById('cameraGrid');
  if (!grid || grid.style.display === 'none') return;
  const tiles = orderedTiles(grid);
  if (camEqualGrid()) {
    grid.classList.remove('cam-grid-fit');
    const { cols, rows } = CW.computeGrid(tiles.length);
    grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    grid.style.gridTemplateRows    = `repeat(${rows}, 1fr)`;
    tiles.forEach(t => { t.style.left = t.style.top = t.style.width = t.style.height = ''; });
    return;
  }
  grid.classList.add('cam-grid-fit');
  grid.style.gridTemplateColumns = grid.style.gridTemplateRows = '';
  const PAD = 4, GAP = 4;
  const W = grid.clientWidth - PAD * 2, H = grid.clientHeight - PAD * 2;
  if (W <= 0 || H <= 0) return;
  const boxes = CW.computeFitLayout(tiles.map(t => CW.camAspect(t.dataset.entityId)), W, H, GAP);
  tiles.forEach((t, i) => {
    const b = boxes[i]; if (!b) return;
    t.style.left = (PAD + b.x) + 'px'; t.style.top = (PAD + b.y) + 'px';
    t.style.width = b.w + 'px'; t.style.height = b.h + 'px';
  });
}

let camLayoutTimer = null;
function scheduleCameraLayout() {
  clearTimeout(camLayoutTimer);
  camLayoutTimer = setTimeout(layoutCameraGrid, 120);
}

/* Learns camera shapes from loaded snapshots and video (load and
 * loadedmetadata do not bubble, so listen in the capture phase), and lays the
 * grid out again when its size changes. Set up once per grid element. */
function watchGridShape(grid) {
  if (grid.dataset.owShapeWatch) return;
  grid.dataset.owShapeWatch = '1';
  const learn = (e) => {
    const el = e.target;
    const tile = el && el.closest && el.closest('.cam-tile');
    if (!tile) return;
    const w = el.tagName === 'VIDEO' ? el.videoWidth : el.naturalWidth;
    const h = el.tagName === 'VIDEO' ? el.videoHeight : el.naturalHeight;
    if (CW.noteCamAspect(tile.dataset.entityId, w, h) && !camEqualGrid()) scheduleCameraLayout();
  };
  grid.addEventListener('load', learn, true);
  grid.addEventListener('loadedmetadata', learn, true);
  if (window.ResizeObserver) new ResizeObserver(scheduleCameraLayout).observe(grid);
  else window.addEventListener('resize', scheduleCameraLayout);
}

/* ── Live video on grid tiles (Settings > Display: Live) ─────────
 * Each tile plays its tile entity (the low-res camera when one is mapped)
 * through modules/ow-camera-live.js. The snapshot stays visible until the
 * first frame, and a tile that cannot stream stays on snapshots. */
function stopTileLive(entityId) {
  const entry = CW.camTileLive.get(entityId);
  if (!entry) return;
  entry.handle.stop();
  CW.camTileLive.delete(entityId);
  const img = document.getElementById(`cam-tile-${entityId.replace(/\W/g, '_')}`)?.querySelector('.cam-tile-img');
  if (img) { img.style.display = ''; img.src = CW.camSnapshotUrl(CW.tileEntityFor(entityId)); }
}

function stopAllTileLive() {
  [...CW.camTileLive.keys()].forEach(stopTileLive);
}

function syncTileLive() {
  const grid = document.getElementById('cameraGrid');
  const wantLive = !!window.OWLive && camPreferredMode() === 'live' && !document.hidden;
  const tiles = grid ? orderedTiles(grid) : [];
  const present = new Set(tiles.map(t => t.dataset.entityId));
  [...CW.camTileLive.keys()].forEach(id => { if (!wantLive || !present.has(id)) stopTileLive(id); });
  if (!wantLive) return;
  // Start one tile at a time, a moment apart, so HA is not asked to open every
  // camera stream at once and the tablet's connections are not flooded.
  // Settings > Cameras: at most this many live tiles on this device (0 = all).
  // The first tiles in the grid play; the rest stay on snapshots.
  const maxLive = parseInt(localStorage.getItem('ow_cam_max_live') || '0', 10) || 0;
  const liveTiles = maxLive > 0 ? tiles.slice(0, maxLive) : tiles;
  const liveIds = new Set(liveTiles.map(t => t.dataset.entityId));
  // A merged camera plays from its other copy while the chosen one is offline, and goes back after.
  const moved = id => CW.camTileLive.get(id).entity !== CW.tileEntityFor(id) && !!window.OW.cameraMerges?.ofCamera(id);
  [...CW.camTileLive.keys()].forEach(id => { if (!liveIds.has(id) || moved(id)) stopTileLive(id); });
  const pending = liveTiles.filter(tile => {
    const camId = tile.dataset.entityId;
    return !CW.camTileLive.has(camId) && Date.now() - (CW.camTileLiveFailed.get(camId) || 0) >= CW.CAM_TILE_LIVE_RETRY_MS;
  });
  if (pending.length > 1) { clearTimeout(CW.camTileLiveTimer); CW.camTileLiveTimer = setTimeout(syncTileLive, CW.CAM_TILE_LIVE_STAGGER_MS); }
  pending.slice(0, 1).forEach(tile => {
    const camId = tile.dataset.entityId;
    const media = tile.querySelector('.cam-tile-media');
    const img = tile.querySelector('.cam-tile-img');
    if (!media) return;
    const entry = { handle: null, playing: false, entity: CW.tileEntityFor(camId) };
    entry.handle = window.OWLive.attach(media, entry.entity, {
      lowLatency: false,
      startTimeoutMs: 30000,
      onPlaying: () => {
        if (CW.camTileLive.get(camId) !== entry) return;
        window.OWLive.setDiagText(media, '');
        entry.playing = true;
        if (img) img.style.display = 'none';
        entry.handle.video.style.display = '';
      },
      onFallback: (reason) => {
        if (CW.camTileLive.get(camId) !== entry) return;
        window.OWLive.setDiagText(media, `snapshot: ${reason}`);
        CW.camTileLive.delete(camId);
        CW.camTileLiveFailed.set(camId, Date.now());
        if (img) { img.style.display = ''; img.src = CW.camSnapshotUrl(CW.tileEntityFor(camId)); }
      },
    });
    entry.handle.video.style.display = 'none';
    CW.camTileLive.set(camId, entry);
  });
}

/* ── Snapshot refresh ───────────────────────────────────────── */
function startSnapshotRefresh() {
  stopSnapshotRefresh();
  const configuredSec = parseFloat(localStorage.getItem("ow_snap_interval") || window.OW?.uiConfig?.cam_snapshot_interval || 1) || 1;
  // Browser polling can be 1-2s. Server bounds upstream fetches globally.
  const intervalMs = Math.max(1000, Math.min(2000, configuredSec * 1000));

  CW.camSnapshotTimer = setInterval(() => {
    if (document.hidden) return;
    document.querySelectorAll('.cam-tile-img').forEach(img => {
      const tile = img.closest('.cam-tile');
      if (!tile) return;
      // A browser allows six connections to the add-on, shared by every
      // snapshot and every live stream on the page. So: no snapshot for a tile
      // whose video is playing or still starting, and no new request while the
      // last one for this tile is still loading. Otherwise slow snapshot
      // requests pile up, starve the video, and tiles stall or fall back.
      if (CW.camTileLive.has(tile.dataset.entityId)) return;
      if (!img.complete) return;
      img.src = CW.camSnapshotUrl(CW.tileEntityFor(tile.dataset.entityId));
    });

    if (CW.camModalOpen && CW.camModalEntityId && !CW.camModalLive) {
      const modalImg = document.getElementById('camModalImg');
      if (modalImg) modalImg.src = CW.camSnapshotUrl(CW.streamEntityFor(CW.camModalEntityId));
    }
  }, intervalMs);
}

function stopSnapshotRefresh() {
  if (CW.camSnapshotTimer) { clearInterval(CW.camSnapshotTimer); CW.camSnapshotTimer = null; }
}

function refreshLiveStreams() {
  // snapshot-grid-v1.2: HA live streams are disabled. Use snap-cache refresh instead.
  if (document.hidden) return;
  document.querySelectorAll('.cam-tile-img').forEach(img => {
    const tile = img.closest('.cam-tile');
    if (!tile) return;
    img.src = CW.camSnapshotUrl(CW.tileEntityFor(tile.dataset.entityId));
  });
}

function startLiveRecycle() {
  // snapshot-grid-v1.2: no HA live stream recycle.
  stopLiveRecycle();
}

function stopLiveRecycle() {
  if (CW.camLiveRecycleTimer) { clearInterval(CW.camLiveRecycleTimer); CW.camLiveRecycleTimer = null; }
}

/* ── Failure handling ───────────────────────────────────────── */
function attachFailureHandler(img, entityId) {
  let logged = false;
  img.onerror = () => {
    if (!logged) {
      logged = true;
      window.OW?.logEvent?.('warn', `Camera snapshot failed; will retry via bounded cache: ${entityId}`, 'system');
    }
    img.dataset.owFailed = 'true';
  };
  img.onload = () => {
    logged = false;
    img.dataset.owFailed = 'false';
  };
}

/* ── Modal ───────────────────────────────────────────────────── */
function openCameraModal(entityId) {
  CW.camModalOpen    = true;
  CW.camModalEntityId = entityId;
  CW.camModalMode    = camPreferredMode();

  const modal   = document.getElementById('cameraModal');
  const title   = document.getElementById('camModalTitle');
  const modeBtn = document.getElementById('camModalModeBtn');
  const pinBtn  = document.getElementById('camModalPinBtn');
  const img     = document.getElementById('camModalImg');

  if (!modal) return;

  title.textContent = CW.friendlyName(entityId);
  updateModalMode(img, modeBtn, entityId);
  pinBtn.textContent = CW.camPinned.has(entityId) ? '📌 Unpin' : '📌 Pin';

  modal.style.display = 'flex';
}

function camPreferredMode() {
  return window.OWLive ? window.OWLive.preferredMode() : 'snapshot';
}

function stopModalLive() {
  if (CW.camModalLive) { CW.camModalLive.stop(); CW.camModalLive = null; }
}

// Shows the pop-up camera in camModalMode. Live falls back to snapshots on its own.
function updateModalMode(img, modeBtn, camera) {
  const entityId = CW.streamEntityFor(camera);
  stopModalLive();
  const showSnapshot = () => {
    CW.camModalMode = 'snapshot';
    if (modeBtn) { modeBtn.textContent = 'Snapshot'; modeBtn.title = 'Showing snapshots. Tap for live video.'; }
    if (img) { img.style.display = ''; img.src = CW.camSnapshotUrl(entityId); }
    window.OWLive?.setBadge(img?.closest('.cam-modal-content'), false);
  };
  const content = img?.closest('.cam-modal-content');
  if (content) content.dataset.res = CW.camQuality(entityId);
  if (CW.camModalMode !== 'live' || !window.OWLive || !content) { showSnapshot(); return; }

  // Keep the snapshot visible until the first video frame arrives.
  if (img) { img.style.display = ''; img.src = CW.camSnapshotUrl(entityId); }
  if (modeBtn) { modeBtn.textContent = 'Live…'; modeBtn.title = 'Starting live video. Tap for snapshots.'; }
  const handle = window.OWLive.attach(content, entityId, {
    onPlaying: () => {
      if (CW.camModalLive !== handle) return;
      if (img) img.style.display = 'none';
      handle.video.style.display = '';
      if (modeBtn) { modeBtn.textContent = '● Live'; modeBtn.title = 'Showing live video. Tap for snapshots.'; }
    },
    onFallback: () => {
      if (CW.camModalLive !== handle) return;
      CW.camModalLive = null;
      showSnapshot();
    },
  });
  handle.video.style.display = 'none';
  CW.camModalLive = handle;
}

function closeCameraModal() {
  stopModalLive();
  CW.camModalOpen     = false;
  CW.camModalEntityId = null;
  const modal = document.getElementById('cameraModal');
  if (modal) modal.style.display = 'none';
  const img = document.getElementById('camModalImg');
  if (img) { img.src = ''; img.style.display = ''; }
}
})();
