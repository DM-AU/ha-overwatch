/* HA Overwatch: live camera player (HLS through Home Assistant).
 *
 * Used by the camera wall for grid tiles (plain HLS), the camera pop-up and
 * full-screen view (low-latency HLS). See D-032 and D-033.
 *
 * How it plays:
 *   1. GET ow/camera-stream/<camera>  -> the add-on asks HA to start (or
 *      reuse) the camera's HLS stream and returns a same-origin URL.
 *   2. Browsers with Media Source Extensions use hls.js (loaded on first use
 *      from ow/vendor/hls.light.min.js). Others use built-in HLS (iPad Safari).
 *   3. Anything that fails (no stream source, no HLS support, no picture
 *      within START_TIMEOUT_MS, repeated errors) calls onFallback(reason) and
 *      the caller shows snapshots instead.
 *
 * Usage:
 *   const h = OWLive.attach(containerEl, 'camera.front', { onFallback, onPlaying });
 *   h.stop();   // always call when the view closes: stops the download
 *   OWLive.setBadge(containerEl, false);  // snapshot-only views: show the SNAPSHOT badge
 *
 * Every camera view carries a small corner badge: a green dot while video
 * plays, a camera icon while showing snapshots. attach() keeps it up to date.
 * While video plays the badge also shows how far behind real time the picture
 * is ("5s"), and turns amber with "buffering" while the player waits for
 * video. The delay is measured from the time stamps Home Assistant writes into
 * the stream (EXT-X-PROGRAM-DATE-TIME), so it covers camera to HA to screen,
 * given the tablet's clock is right; without them it is the player's distance
 * from the newest video HA has.
 *
 * Plain script, no framework (CLAUDE.md: light enough for old wall tablets).
 */
(function () {
  'use strict';

  const START_TIMEOUT_MS = 20000;   // no first frame by then -> snapshots (4K cameras can take a while)
  const MAX_RESTARTS     = 2;       // re-ask HA for the stream after a fatal error

  let hlsJsPromise = null;

  // 'h2' (through Home Assistant's HTTPS, no connection limit) or 'http/1.1'
  // (the add-on's own port: six connections for the whole page).
  function pageProtocol() {
    try { const n = performance.getEntriesByType('navigation')[0]; if (n && n.nextHopProtocol) return n.nextHopProtocol; } catch {}
    return location.protocol === 'https:' ? 'https' : 'http';
  }
  const loggedFallbacks = new Set();
  const CAMERA_ICON = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 7h3l2-2h6l2 2h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zm8 3a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"/></svg>';

  function apiPath(rel) {
    return window.OW?.apiPath ? window.OW.apiPath(rel) : rel;
  }

  function nativeHls(video) {
    return !!video.canPlayType('application/vnd.apple.mpegurl');
  }

  function mseAvailable() {
    return !!(window.MediaSource || window.ManagedMediaSource || window.WebKitMediaSource);
  }

  function loadHlsJs() {
    if (window.Hls) return Promise.resolve(window.Hls);
    if (hlsJsPromise) return hlsJsPromise;
    hlsJsPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = apiPath('ow/vendor/hls.light.min.js');
      s.async = true;
      s.onload = () => (window.Hls ? resolve(window.Hls) : reject(new Error('hls.js did not load')));
      s.onerror = () => { hlsJsPromise = null; reject(new Error('hls.js download failed')); };
      document.head.appendChild(s);
    });
    return hlsJsPromise;
  }

  async function requestStreamUrl(entityId) {
    const r = await fetch(apiPath(`ow/camera-stream/${encodeURIComponent(entityId)}`) + `?_=${Date.now()}`, { cache: 'no-store' });
    let body = null;
    try { body = await r.json(); } catch {}
    if (!r.ok || !body?.ok || !body.url) {
      const e = new Error(body?.message || body?.reason || `HTTP ${r.status}`);
      e.reason = body?.reason || `http_${r.status}`;
      throw e;
    }
    return apiPath(body.url);
  }

  function preferredMode() {
    // Per device. A new key on purpose: older versions forced 'snapshot' into
    // the previous keys on every page load.
    return localStorage.getItem('ow_cam_mode_v6') === 'snapshot' ? 'snapshot' : 'live';
  }

  function setPreferredMode(mode) {
    localStorage.setItem('ow_cam_mode_v6', mode === 'snapshot' ? 'snapshot' : 'live');
  }

  // Corner badge (CSS .cam-live-badge): green dot (live) or camera icon (snapshot).
  function setBadge(container, live) {
    if (!container) return;
    let b = null;
    for (const el of container.children) if (el.classList && el.classList.contains('cam-live-badge')) { b = el; break; }
    if (!b) {
      b = document.createElement('div');
      b.className = 'cam-live-badge';
      container.appendChild(b);
    }
    const res = container.dataset.res || '';   // 'HD' or 'SD' on grid tiles (set by the camera grid)
    if (b.dataset.live === String(!!live) && b.dataset.res === res) return;
    b.dataset.live = String(!!live);
    b.dataset.res = res;
    b.classList.toggle('is-live', !!live);
    b.classList.toggle('has-res', !!res);
    b.classList.remove('is-buffering');
    b.innerHTML = (live ? '<span class="cam-live-delay"></span>' : CAMERA_ICON)
      + (res ? `<span class="cam-res-chip ${res === 'HD' ? 'is-hd' : 'is-sd'}">${res}</span>` : '');
    b.title = live ? 'Live video' : 'Snapshot';
    delete b.dataset.info;
  }

  // Live badge text: seconds behind real time, or "buffering" while stalled.
  function setLiveInfo(container, delaySec, buffering) {
    const b = container && [...container.children].find(el => el.classList && el.classList.contains('cam-live-badge'));
    if (!b || !b.classList.contains('is-live')) return;
    const text = buffering ? 'buffering' : (delaySec == null ? '' : `${Math.round(delaySec)}s`);
    const key = `${text}|${buffering}`;
    if (b.dataset.info === key) return;   // touch the DOM only when it changes
    b.dataset.info = key;
    b.classList.toggle('is-buffering', !!buffering);
    const span = b.querySelector('.cam-live-delay');
    if (span) span.textContent = text;
    b.title = buffering ? 'Live video: waiting for video'
      : (delaySec == null ? 'Live video' : `Live video, about ${Math.round(delaySec)} seconds behind real time`);
  }

  function attach(container, entityId, opts = {}) {
    const onFallback = typeof opts.onFallback === 'function' ? opts.onFallback : () => {};
    const onPlaying  = typeof opts.onPlaying  === 'function' ? opts.onPlaying  : () => {};
    // Low-latency HLS keeps a "blocking" playlist request open per stream. A
    // browser allows only six connections to the add-on port, so a grid of
    // streams must use plain HLS (short requests, a few seconds more delay).
    const lowLatency = opts.lowLatency !== false;
    const startTimeoutMs = opts.startTimeoutMs || START_TIMEOUT_MS;

    const video = document.createElement('video');
    video.className = 'cam-live-video';
    video.muted = true;               // autoplay needs muted; camera audio is a post-1.0 item
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.disablePictureInPicture = true;
    container.appendChild(video);
    setBadge(container, false);   // snapshot is showing until the first frame

    let stopped = false;
    let hls = null;
    let restarts = 0;
    let startTimer = null;
    let started = false;
    let stage = 'requesting_stream';   // last loading step reached, for error reasons
    let mediaRecoveries = 0;
    let buffering = false;
    let infoTimer = null;

    // Seconds behind real time, or null when it cannot be told.
    function delaySeconds() {
      let when = null;
      if (hls && hls.playingDate) when = hls.playingDate.getTime();
      else if (!hls && video.getStartDate) {
        const start = video.getStartDate().getTime();
        if (start > 0) when = start + video.currentTime * 1000;
      }
      if (when) {
        const d = (Date.now() - when) / 1000;
        if (d >= 0 && d < 120) return d;   // outside that the clocks disagree
      }
      if (hls && hls.latency > 0) return hls.latency;
      return null;
    }

    // Seconds between the playing position and the newest video the player has
    // been told about. Unlike delaySeconds() it does not depend on clocks.
    function behindEdge() {
      if (hls) return hls.latency > 0 ? hls.latency : null;
      try { const r = video.seekable; if (r && r.length) return r.end(r.length - 1) - video.currentTime; } catch {}
      return null;
    }
    // Catch up without seeking past the video already downloaded. A seek
    // beyond it throws away the segment being loaded, and on a slow link the
    // player then never catches up (seen as "buf" below zero and endless
    // buffering). So: jump forward only within what is buffered.
    function bufferedEndAhead() {
      try {
        const b = video.buffered, t = video.currentTime;
        for (let i = 0; i < b.length; i++) if (b.end(i) > t + 0.5) return b.end(i);
      } catch {}
      return null;
    }
    function catchUp() {
      try {
        const end = bufferedEndAhead();
        if (end == null) return;
        let target = end - 1;
        if (hls && hls.liveSyncPosition) target = Math.min(target, hls.liveSyncPosition);
        if (target > video.currentTime + 2) video.currentTime = target;
        video.play?.().catch(() => {});
      } catch {}
    }
    // Stuck buffering: skip a hole if video is buffered further on; otherwise
    // let the download finish, and only after STUCK_RELOAD_MS reload from live.
    function recoverStall(stuckMs) {
      try {
        const b = video.buffered, t = video.currentTime;
        for (let i = 0; i < b.length; i++) {
          if (b.start(i) > t + 0.05) { video.currentTime = b.start(i) + 0.1; video.play?.().catch(() => {}); return true; }
        }
        if (stuckMs > STUCK_RELOAD_MS && hls) { hls.stopLoad(); hls.startLoad(-1); return true; }
      } catch {}
      return false;
    }

    // After a stall the player can stay far behind, and on a slow device it
    // drifts further each time (tiles were seen 40 s behind). Every 2 s: if the
    // picture is more than MAX_BEHIND_S behind the newest video twice in a row,
    // catch up within the buffer; if buffering lasts over STUCK_MS, recover.
    const MAX_BEHIND_S = opts.maxBehindSec || 15;
    const STUCK_MS = 8000;
    const STUCK_RELOAD_MS = 20000;
    let farChecks = 0, bufferingSince = 0;
    // Stream diagnostics (Settings > Cameras: "Show stream diagnostics", per
    // device). One line on the view, updated with the badge every 2 s:
    // page protocol (h2 has no six-connection limit, http/1.1 does), picture
    // size, average segment load time against segment length (load time near or
    // above the length means the network or the connections cannot keep up),
    // seconds buffered ahead, dropped frames (the device cannot decode fast
    // enough) and stalls so far.
    const diag = { frags: 0, loadMs: 0, waitMs: 0, fragDur: 0, stalls: 0, haFrags: 0, haMs: 0 };
    function renderDiag() {
      let el = container.querySelector(':scope > .cam-diag');
      if (localStorage.getItem('ow_cam_diag') !== 'true') { if (el) el.remove(); return; }
      if (!el) { el = document.createElement('div'); el.className = 'cam-diag'; container.appendChild(el); }
      const parts = [];
      parts.push(pageProtocol());
      if (video.videoWidth) parts.push(`${video.videoWidth}x${video.videoHeight}`);
      if (diag.frags) parts.push(`seg ${(diag.loadMs / diag.frags / 1000).toFixed(1)}s/${(diag.fragDur / diag.frags).toFixed(1)}s (wait ${(diag.waitMs / diag.frags / 1000).toFixed(1)}s${diag.haFrags ? `, HA ${(diag.haMs / diag.haFrags / 1000).toFixed(1)}s` : ''})`);
      try { const b = video.buffered; if (b.length) parts.push(`buf ${(b.end(b.length - 1) - video.currentTime).toFixed(1)}s`); } catch {}
      try { const q = video.getVideoPlaybackQuality && video.getVideoPlaybackQuality(); if (q && q.totalVideoFrames) parts.push(`drop ${Math.round(100 * q.droppedVideoFrames / q.totalVideoFrames)}%`); } catch {}
      const behind = behindEdge();
      if (behind != null) parts.push(`edge ${behind.toFixed(1)}s`);
      parts.push(`stalls ${diag.stalls}`);
      el.textContent = parts.join(' · ');
    }

    function updateInfo() {
      if (stopped || !started) return;
      setLiveInfo(container, delaySeconds(), buffering);
      renderDiag();
      const behind = behindEdge();
      farChecks = (!buffering && behind != null && behind > MAX_BEHIND_S) ? farChecks + 1 : 0;
      if (buffering && !bufferingSince) bufferingSince = Date.now();
      if (!buffering) bufferingSince = 0;
      if (farChecks >= 2) { farChecks = 0; catchUp(); }
      const stuckMs = bufferingSince ? Date.now() - bufferingSince : 0;
      if (stuckMs > STUCK_MS && recoverStall(stuckMs)) bufferingSince = Date.now();
    }

    function cleanupPlayer() {
      if (hls) { try { hls.destroy(); } catch {} hls = null; }
      try { video.pause(); video.removeAttribute('src'); video.load(); } catch {}
    }

    function stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(startTimer);
      clearInterval(infoTimer);
      cleanupPlayer();
      video.remove();
      container.querySelector(':scope > .cam-diag')?.remove();
      setBadge(container, false);
    }

    function fail(reason) {
      if (stopped) return;
      // Logged once per camera and reason, in the 'camera' category so it goes
      // to the event log without a pop-up (a routine fallback is not an alarm).
      const key = `${entityId}|${reason}`;
      if (!loggedFallbacks.has(key)) {
        loggedFallbacks.add(key);
        window.OW?.logEvent?.('warn', `Live video unavailable for ${entityId} (${reason}); showing snapshots.`, 'camera');
      }
      stop();
      onFallback(reason);
    }

    function armStartTimer() {
      clearTimeout(startTimer);
      // The reason says how far loading got (e.g. no_picture@playlist_loaded
      // or no_picture@manifest_hvc1.1.6.L153), so a failure can be traced.
      startTimer = setTimeout(() => { if (!started) fail(`no_picture@${stage}`); }, startTimeoutMs);
    }

    video.addEventListener('playing', () => {
      if (stopped) return;
      buffering = false;
      if (!started) {
        started = true; clearTimeout(startTimer); setBadge(container, true); onPlaying();
        infoTimer = setInterval(updateInfo, 2000);   // one light timer per playing video
      }
      updateInfo();
    });
    // 'waiting': playback stopped for lack of video (the pauses seen on screen).
    video.addEventListener('waiting', () => { if (started && !stopped) { if (!buffering) diag.stalls++; buffering = true; updateInfo(); } });

    async function restart(reason) {
      if (stopped) return;
      if (restarts >= MAX_RESTARTS) { fail(reason); return; }
      restarts++;
      cleanupPlayer();
      await begin();
    }

    async function begin() {
      armStartTimer();
      let url;
      try { url = await requestStreamUrl(entityId); }
      catch (e) { fail(e.reason || 'stream_unavailable'); return; }
      if (stopped) return;

      if (mseAvailable()) {
        let Hls;
        try { Hls = await loadHlsJs(); } catch { Hls = null; }
        if (stopped) return;
        if (Hls && Hls.isSupported()) {
          hls = new Hls({
            lowLatencyMode: lowLatency,    // HA serves LL-HLS; off for grid tiles (see above)
            // Grid tiles: how far behind live to play, in seconds, not segments.
            // Cameras send 2 s or 5 s segments; counting segments left a 2 s
            // stream only ~4 s of room (any slow segment stalled it) and made
            // hls.js jump to live, past the downloaded video, at just 10 s
            // behind. The pop-up (low latency) keeps hls.js's own targets.
            ...(lowLatency ? { liveSyncDurationCount: 2, liveMaxLatencyDurationCount: 5 }
                           : { liveSyncDuration: 8, liveMaxLatencyDuration: 30 }),
            maxLiveSyncPlaybackRate: 1.5,  // catch up after a stall instead of drifting behind
            backBufferLength: 10,          // keep memory low on old tablets
            maxBufferLength: 10,
            manifestLoadingTimeOut: 20000,
            levelLoadingTimeOut: 20000,
            fragLoadingTimeOut: 20000,
          });
          hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
            const codecs = (data.levels && data.levels[0] && data.levels[0].attrs && data.levels[0].attrs.CODECS) || '';
            stage = `manifest_${codecs || 'nocodecs'}`;
            // A camera sending H.265 to a browser without H.265 support never shows a picture.
            const MS = window.ManagedMediaSource || window.MediaSource;
            const vcodec = codecs.split(',').map(c => c.trim()).find(c => /^(avc|hvc|hev|av01|vp09)/.test(c));
            if (vcodec && MS && MS.isTypeSupported && !MS.isTypeSupported(`video/mp4; codecs="${vcodec}"`)) fail(`codec_unsupported_${vcodec}`);
          });
          hls.on(Hls.Events.LEVEL_LOADED, () => { if (!/^(frag|buffer)/.test(stage)) stage = 'playlist_loaded'; });
          hls.on(Hls.Events.FRAG_LOADED, (_evt, data) => {
            if (stage !== 'buffered') stage = 'fragment_loaded';
            // Load time from request to last byte, and the part spent before the
            // first byte (queued in the browser or waiting on the add-on and HA).
            const st = data && data.frag && data.frag.stats && data.frag.stats.loading;
            if (st && st.end > st.start) {
              diag.frags++; diag.loadMs += st.end - st.start; diag.waitMs += Math.max(0, (st.first || st.end) - st.start);
              diag.fragDur += data.frag.duration || 0;
              if (diag.frags > 20) { const k = 20 / diag.frags; diag.frags = 20; diag.loadMs *= k; diag.waitMs *= k; diag.fragDur *= k; }   // recent average
            }
            // The add-on reports how long HA took to start answering (X-OW-HA-Wait),
            // so "wait" can be split into HA's part and the rest (add-on, proxy, network).
            try {
              const v = parseInt(data.networkDetails && data.networkDetails.getResponseHeader && data.networkDetails.getResponseHeader('X-OW-HA-Wait'), 10);
              if (Number.isFinite(v)) {
                diag.haFrags++; diag.haMs += v;
                if (diag.haFrags > 20) { diag.haMs *= 20 / diag.haFrags; diag.haFrags = 20; }
              }
            } catch {}
          });
          hls.on(Hls.Events.FRAG_BUFFERED, () => { stage = 'buffered'; });
          hls.on(Hls.Events.ERROR, (_evt, data) => {
            if (!data) return;
            if (!data.fatal) { if (!started && data.details) stage = `${stage}+${data.details}`.slice(0, 120); return; }
            if (data.details === Hls.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR) {
              // e.g. an H.265 camera on a browser or PC without H.265 decoding
              const m = /CODECS[^"]*"([^"]+)"/.exec(String(data.reason || data.error?.message || ''));
              fail(`codec_unsupported_${m ? m[1] : 'unknown'}`);
              return;
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 1) {
              mediaRecoveries++;
              try { hls.recoverMediaError(); return; } catch {}
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) { fail(`media_${data.details || 'error'}`); return; }
            // Network errors usually mean HA ended an idle stream: ask for a new one.
            // The reason names the failing step and HTTP status, e.g. manifestLoadError_404.
            const code = data.response && data.response.code;
            restart(`${data.details || data.type || 'hls_error'}${code ? '_' + code : ''}`);
          });
          hls.loadSource(url);
          hls.attachMedia(video);
          video.play?.().catch(() => {});
          return;
        }
      }

      if (nativeHls(video)) {
        video.src = url;
        video.onerror = () => restart('native_error');
        video.play?.().catch(() => {});
        return;
      }

      fail('no_hls_support');
    }

    begin();
    return { stop, video };
  }

  // Diagnostics line for a view that is not playing video (snapshot fallback).
  function setDiagText(container, text) {
    if (!container) return;
    let el = container.querySelector(':scope > .cam-diag');
    if (localStorage.getItem('ow_cam_diag') !== 'true' || !text) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.className = 'cam-diag'; container.appendChild(el); }
    el.textContent = `${pageProtocol()} · ${text}`;
  }

  window.OWLive = { attach, preferredMode, setPreferredMode, setBadge, setLiveInfo, setDiagText };
})();
