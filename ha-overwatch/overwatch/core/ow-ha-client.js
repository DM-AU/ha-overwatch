/* HA Overwatch: dashboard runtime, part 7 of 10 (split from app.js). Browser connection to Home Assistant: WebSocket, reconnect, direct-mode poller, state fetch and subscriptions, status from alarm.
 * Classic script sharing globals with the other parts; load order is set in index.html and cameras.html. */
/* ─── CONNECTION LOG PANEL moved to modules/ow-log.js ───────────────────────── */
function apiPath(rel) {
  return BASE_PATH ? `${BASE_PATH}/${rel}` : rel;
}

/* ─── SERVER HEALTH AND HA STATUS HELPERS moved to modules/ow-log.js ───────────────────────── */

function startHARealtimeWatchdog() {
  if (window.__owHaRealtimeWatchdog) clearInterval(window.__owHaRealtimeWatchdog);
  window.__owHaRealtimeWatchdog = setInterval(() => {
    if (!haConnected || !haSocket || haSocket.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    const lastLive = Math.max(haLastRealtimeEventAt || 0, haLastFullStateFetchAt || 0);
    if (lastLive && now - lastLive > 90000) {
      logEvent("warn", "HA realtime stale; forcing websocket reconnect.", "ha");
      resetHARealtimeState("realtime watchdog");
      try { haSocket.close(); } catch {}
      scheduleReconnect();
    }
  }, 30000);
}

function connectHA() {
  if (haSocket && (haSocket.readyState === WebSocket.OPEN || haSocket.readyState === WebSocket.CONNECTING)) return;
  if (haReconnectTimer) clearTimeout(haReconnectTimer);

  let wsUrl;
  const pageIsHttps = window.location.protocol === "https:";

  if (isAddonMode) {
    // Add-on / direct LAN mode: connect to our own server's WebSocket proxy.
    // The proxy handles auth server-side.
    const proto = pageIsHttps ? "wss:" : "ws:";
    const host  = window.location.host;
    // Direct mode has no BASE_PATH — just use the host directly
    wsUrl = `${proto}//${host}${BASE_PATH}/ws/api/websocket`;
    logEvent("info", IS_DIRECT_MODE
      ? "Connecting to HA via direct WebSocket proxy…"
      : "Connecting to HA via add-on WebSocket proxy…", "ha");
  } else {
    // Standalone mode: connect directly to HA WebSocket
    if (!uiConfig.ha_url) return;
    if (!uiConfig.ha_token) {
      logEvent("warn", "HA token required in standalone mode. Enter it in Settings.", "ha");
      return;
    }
    let haUrl = uiConfig.ha_url.replace(/\/$/, "");
    if (pageIsHttps && haUrl.startsWith("http://")) {
      haUrl = haUrl.replace("http://", "https://");
    }
    wsUrl = haUrl.replace(/^http/, "ws") + "/api/websocket";
    logEvent("info", `Connecting to HA at ${haUrl}…`, "ha");
  }

  try {
    haSocket = new WebSocket(wsUrl);
  } catch (e) {
    logEvent("error", "WebSocket creation failed: " + e.message, "ha");
    setHAStatus("error");
    scheduleReconnect();
    return;
  }

  haSocket.onopen = () => {
    logEvent("info", "WebSocket opened, awaiting HA auth…", "ha");
  };

  haSocket.onmessage = e => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }

    if (msg.type === "auth_required") {
      if (isAddonMode) {
        // Proxy will intercept this and replace with the real stored token server-side.
        // We send a placeholder so the browser participates in the auth flow normally.
        haSocket.send(JSON.stringify({ type: "auth", access_token: "addon-proxy" }));
      } else {
        haSocket.send(JSON.stringify({ type: "auth", access_token: uiConfig.ha_token }));
      }
    }

    if (msg.type === "auth_ok") {
      haConnected = true;
      haEverConnected = true;
      haReconnectDelay = 1000;     // reset exponential backoff
      resetHARealtimeState("auth_ok reconnect");
      showReconnectBanner(false);
      setHAStatus("connected");
      logEvent("ok", "Connected to Home Assistant (" + (msg.ha_version || "?") + ")", "ha");
      startHARealtimeWatchdog();
      fetchAllStates();
      subscribeHAEntities();
      // Clear camera failure state on reconnect so cameras auto-recover
      if (window.camResetHidden) window.camResetHidden();
      // Re-render panels now that haConnected=true so zone states are visible
      if (getNumPanels() > 1) renderAllPanelZones(); else renderZones();
    }

    if (msg.type === "auth_invalid") {
      haConnected = false;
      setHAStatus("error");
      // Only show error toast if we've connected before — suppresses noise on first load
      if (haEverConnected) {
        logEvent("error", "HA authentication failed. Check your Long-Lived Access Token.", "ha");
      }
      haSocket.close();
    }

    if (msg.type === "result" && msg.success && Array.isArray(msg.result)) {
      haStates = {};
      for (const st of msg.result) {
        haStates[st.entity_id] = st;
      }
      haLastFullStateFetchAt = Date.now();
      haStatesLoaded = true; // mark states as fully loaded — safe to show fault state now
      logEvent("info", `Fetched ${msg.result.length} entity states from HA.`, "ha");

      // Re-run subscribeHAEntities now that haStates is populated —
      // the first call (at auth_ok) had an empty haStates so auto-detection was blind
      subscribeHAEntities();

      // Apply alarm entity state immediately
      const alarmEntity = uiConfig.alarm_entity;
      if (alarmEntity && haStates[alarmEntity]) {
        updateStatusFromAlarm(alarmEntity, haStates[alarmEntity]);
      } else {
        const autoAlarm = otherAlarmPanel();
        if (autoAlarm) updateStatusFromAlarm(autoAlarm, haStates[autoAlarm]);
      }
      checkOfflineZoneEntities();
      checkZoneStateChanges();   // log any zones already triggered at connect time
      renderZones();
        if (editorMode && !document.activeElement?.closest('.zed-right')) renderZonesEditorStable();
      // Notify camera page if loaded
      if (window.OW && window.camUpdate) window.camUpdate();
    }

    if (msg.type === "result" && !msg.success) {
      logEvent("warn", `HA command failed (id=${msg.id}): ${msg.error?.message || "unknown error"}`, "ha");
    }

    if (msg.type === "event" && msg.event?.event_type === "state_changed") {
      haLastRealtimeEventAt = Date.now();
      const data = msg.event.data;
      if (data?.new_state) {
        const prev = haStates[data.entity_id];
        haStates[data.entity_id] = data.new_state;

        // Cascade only on a real on<->off flip of an Overwatch switch. When HA
        // restarts its switches pass through unavailable/unknown; treating that
        // as "on" used to reset every zone and camera after a reboot.
        const owOld = String(data.old_state?.state || "").toLowerCase();
        const owNew = String(data.new_state.state || "").toLowerCase();
        const owSwitchFlip = (owOld === "on" || owOld === "off") && (owNew === "on" || owNew === "off") && owOld !== owNew;

        // Sync masterEnabled when the HA master switch changes
        if (owSwitchFlip && data.entity_id === "switch.overwatch_zone_master") {
          const newMaster = (data.new_state.state || "").toLowerCase() !== "off";
          if (masterEnabled !== newMaster) {
            masterEnabled = newMaster;
            localStorage.setItem("masterEnabled", masterEnabled);
          }
          // Cascade master to all zones and groups
          const on = newMaster;
          for (const g of groups) owCallSwitch(`switch.overwatch_zone_group_${groupSlug(g)}`, on);
          for (const z of zones)  owCallSwitch(`switch.overwatch_zone_${zoneSlug(z)}`, on);
        }

        // When a ZONE group switch changes in HA, cascade to member zones
        if (owSwitchFlip && data.entity_id.startsWith("switch.overwatch_zone_group_")) {
          const groupSwitchId = data.entity_id; // e.g. switch.overwatch_zone_group_house
          const on = (data.new_state.state || "").toLowerCase() !== "off";
          // Find which group this is
          const matchGroup = groups.find(g =>
            `switch.overwatch_zone_group_${groupSlug(g)}` === groupSwitchId);
          if (matchGroup) {
            (matchGroup.zone_ids || []).forEach(zid => {
              const z = zones.find(z => z.id === zid);
              if (z) owCallSwitch(`switch.overwatch_zone_${zoneSlug(z)}`, on);
            });
          }
        }

        // When a CAMERA group switch changes in HA, cascade to member zones and cameras
        if (owSwitchFlip && data.entity_id.startsWith("switch.overwatch_camera_group_")) {
          const on = (data.new_state.state || "").toLowerCase() !== "off";
          const matchGroup = groups.find(g =>
            `switch.overwatch_camera_group_${groupSlug(g)}` === data.entity_id);
          if (matchGroup) {
            (matchGroup.zone_ids || []).forEach(zid => {
              const z = zones.find(z => z.id === zid);
              if (z && (z.cameras || []).length > 0) {
                owCallSwitch(`switch.overwatch_camera_zone_${nameSlug(z.name) || z.id}`, on);
                (z.cameras || []).forEach(camId => {
                  const safe = camId.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_');
                  owCallSwitch(`switch.overwatch_camera_${safe}`, on);
                });
              }
            });
          }
        }

        // When a CAMERA zone switch changes in HA, cascade to member cameras
        if (owSwitchFlip && data.entity_id.startsWith("switch.overwatch_camera_zone_")) {
          const on = (data.new_state.state || "").toLowerCase() !== "off";
          const slug = data.entity_id.replace("switch.overwatch_camera_zone_", "");
          const matchZone = zones.find(z => (nameSlug(z.name) || z.id) === slug);
          if (matchZone) {
            (matchZone.cameras || []).forEach(camId => {
              const safe = camId.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_');
              owCallSwitch(`switch.overwatch_camera_${safe}`, on);
            });
          }
        }

        // When a ZONE floor switch changes, cascade to all zones on that floor
        if (owSwitchFlip && data.entity_id.startsWith("switch.overwatch_zone_floor_")) {
          const on = (data.new_state.state || "").toLowerCase() !== "off";
          const fid = data.entity_id.replace("switch.overwatch_zone_floor_", "");
          const isFirstFloor1 = floors.length === 0 || floors[0].id === fid;
          zones.filter(z => z.floor_id === fid || (!z.floor_id && isFirstFloor1)).forEach(z => {
            owCallSwitch(`switch.overwatch_zone_${zoneSlug(z)}`, on);
          });
        }

        // When a CAMERA floor switch changes, cascade to zones + cameras on that floor
        if (owSwitchFlip && data.entity_id.startsWith("switch.overwatch_camera_floor_")) {
          const on = (data.new_state.state || "").toLowerCase() !== "off";
          const fid = data.entity_id.replace("switch.overwatch_camera_floor_", "");
          const isFirstFloor2 = floors.length === 0 || floors[0].id === fid;
          zones.filter(z => (z.floor_id === fid || (!z.floor_id && isFirstFloor2)) && (z.cameras || []).length > 0).forEach(z => {
            owCallSwitch(`switch.overwatch_camera_zone_${nameSlug(z.name) || z.id}`, on);
            (z.cameras || []).forEach(camId => {
              const safe = camId.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_');
              owCallSwitch(`switch.overwatch_camera_${safe}`, on);
            });
          });
        }

        // When camera_all changes in HA, cascade to all zones and cameras
        if (owSwitchFlip && data.entity_id === "switch.overwatch_camera_all") {
          const on = (data.new_state.state || "").toLowerCase() !== "off";
          zones.forEach(z => {
            if ((z.cameras || []).length > 0) {
              owCallSwitch(`switch.overwatch_camera_zone_${nameSlug(z.name) || z.id}`, on);
              (z.cameras || []).forEach(camId => {
                const safe = camId.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_');
                owCallSwitch(`switch.overwatch_camera_${safe}`, on);
              });
            }
          });
        }

        // Re-render when any overwatch switch changes
        if (data.entity_id.startsWith("switch.overwatch_")) {
          updateStatusDropdownInPlace();
          refreshMonitoringStatusBar();
          renderZones();
          // Re-render camera status bar when a camera switch changes
          if (window.renderCameraStatusBar &&
              data.entity_id.startsWith("switch.overwatch_camera_")) {
            window.renderCameraStatusBar();
          }
        }

        if (data.entity_id.startsWith("switch.overwatch_alarm_")) renderAlarmRows();

        // Always update status bar for the configured alarm entity or any other alarm_control_panel
        // This runs regardless of haSubscribedEntities to prevent missed status updates
        const alarmEntity = uiConfig.alarm_entity || "";
        const isAlarmEnt  = alarmEntity
          ? data.entity_id === alarmEntity
          : isOtherAlarmPanel(data.entity_id);
        if (isAlarmEnt) {
          updateStatusFromAlarm(data.entity_id, data.new_state);
          renderStatusDropdown();
        }

        // Log zone entity online/offline transitions
        const isZoneEntity = haSubscribedEntities.has(data.entity_id) &&
                             !data.entity_id.startsWith("alarm_control_panel.");
        if (isZoneEntity) {
          const newSt  = (data.new_state.state || "").toLowerCase();
          const prevSt = (prev?.state || "").toLowerCase();
          if (newSt === "unavailable" && prevSt !== "unavailable") {
            logEvent("warn", `Entity offline: ${data.entity_id}`, "entity", { entityId: data.entity_id });
          } else if (prevSt === "unavailable" && newSt !== "unavailable") {
            logEvent("ok", `Entity back online: ${data.entity_id} (${data.new_state.state})`, "entity", { entityId: data.entity_id });
          }
        }

        // Keep an open zone popup live for all HA state changes. This covers lights/sensors/doors
        // even if the entity was not in haSubscribedEntities when the popup was opened.
        refreshZonePopupIfOpen();

        // Render zones + check for zone state transitions when a subscribed entity changes
        if (haSubscribedEntities.has(data.entity_id)) {
          checkZoneStateChanges();
          renderZones();
          if (editorMode) renderZonesEditorStable();
          if (window.camUpdate) window.camUpdate();
        }

        // Start pin animation loop when a light or siren entity changes state
        const isPinEntity = [...lights, ...sirens].some(p => p.entity_id === data.entity_id)
          || doorPins.some(p => p.sensor_entity === data.entity_id || p.control_entity === data.entity_id);
        if (isPinEntity) { startPinAnimLoop(); renderZones(); }
      }
    }
  };

  haSocket.onclose = (ev) => {
    haConnected = false;
    resetHARealtimeState("socket closed");
    setHAStatus("disconnected");
    showReconnectBanner(true);
    const reason = ev.reason ? ` (${ev.reason})` : "";
    if (haEverConnected) {
      logEvent("warn", `HA WebSocket disconnected (code ${ev.code})${reason}. Retrying in ${Math.round(haReconnectDelay/1000)}s…`, "ha");
    }
    // Code 1006 = abnormal closure (HA restarting/not ready).
    // Use a longer delay to avoid hammering HA with failed auth attempts
    // which generate "Login attempt failed" notifications.
    if (ev.code === 1006 && haReconnectDelay < 5000) {
      haReconnectDelay = 5000;
    }
    haSocket = null;
    scheduleReconnect();
  };

  haSocket.onerror = () => {
    haConnected = false;
    resetHARealtimeState("socket error");
    setHAStatus("error");
    showReconnectBanner(true);
    if (haEverConnected) {
      logEvent("error", "HA WebSocket error. Is the HA URL correct and reachable?", "ha");
    }
    try { haSocket.close(); } catch {}
    scheduleReconnect();
  };
}

function scheduleReconnect() {
  if (IS_DIRECT_MODE) return; // Direct Mode uses poller, not WebSocket reconnect
  if (haReconnectTimer) clearTimeout(haReconnectTimer);
  haReconnectTimer = setTimeout(() => {
    connectHA();
    // Exponential backoff: double delay up to 30s
    haReconnectDelay = Math.min(haReconnectDelay * 2, 30000);
  }, haReconnectDelay);
}

// Direct Mode state poller — replaces WebSocket in Direct Mode.
// Polls /ow/states every 1s. It asks only for what changed since the last poll
// (?since=<seq>): the full list of every HA entity each second was megabytes a
// second on a large HA, blocked the add-on while it built the reply and left no
// room for camera video on this port. The screen is redrawn only when
// something changed.
let directModePollTimer = null;
let directModeStatesSeq = -1;
function startDirectModePoller() {
  if (!IS_DIRECT_MODE) return;
  async function poll() {
    let nextPoll = 1000;
    try {
      const res = await fetch(`ow/states?since=${directModeStatesSeq}`, { cache: "no-store" });
      if (res.ok) {
        const body = await res.json();
        const states = body.full ? (body.states || {}) : null;
        const changes = body.full ? null : (body.changes || {});
        const entityCount = states ? Object.keys(states).length : Object.keys(haStates).length;
        const changedCount = changes ? Object.keys(changes).length : entityCount;

        if (entityCount === 0) {
          // Cache not ready yet — retry quickly
          nextPoll = 500;
        } else if (haConnected && changedCount === 0) {
          directModeStatesSeq = body.seq;   // nothing changed: nothing to redraw
          haLastFullStateFetchAt = Date.now();
        } else {
          directModeStatesSeq = body.seq;
          if (states) {
            haStates = {};
            Object.values(states).forEach(st => {
              if (st.entity_id) haStates[st.entity_id] = st;
            });
          } else {
            Object.entries(changes).forEach(([id, st]) => { if (st) haStates[id] = st; else delete haStates[id]; });
          }
          haLastFullStateFetchAt = Date.now();
          haStatesLoaded = true;   // as the WebSocket path does after get_states

          // Like the WebSocket path: redraw only for entities the dashboard
          // shows (zone devices, Overwatch switches, cameras, alarm panels).
          const relevant = !changes || !haConnected || Object.keys(changes).some(id =>
            haSubscribedEntities.has(id) || id.startsWith("switch.overwatch_") || id.startsWith("camera.") || id.startsWith("alarm_control_panel."));
          if (relevant) {
          if (!haConnected) {
            haConnected = true;
            haEverConnected = true;
            setHAStatus("connected");
            logEvent("ok", `Direct Mode: ${entityCount} entity states loaded from backend.`, "ha");
            subscribeHAEntities(); // builds the entity set (no WS send in direct mode)
            // Re-render panels now that haConnected=true
            if (getNumPanels() > 1) renderAllPanelZones(); else renderZones();
          }

          // Always re-render on each poll so zone colours and alarm state stay live
          checkZoneStateChanges();
          renderZones();
          // Sync masterEnabled from haStates so master toggle reflects HA state
          const masterSwitch = haStates["switch.overwatch_zone_master"];
          if (masterSwitch) masterEnabled = masterSwitch.state !== "off";
          // Re-render zone status dropdown so toggles reflect latest haStates
          updateStatusDropdownInPlace();
          refreshMonitoringStatusBar();
          // Keep the open zone popup live in Direct Mode (/ow/states polling).
          refreshZonePopupIfOpen();
          // Re-render camera status bar and grid so toggle states reflect latest haStates
          if (window.renderCameraStatusBar) { window.renderCameraStatusBar(); applyStatusVisibility(); }
          if (window.camUpdate) window.camUpdate();
          // Refresh floor flyout dots if open
          if (document.getElementById("floorFlyout")) renderFloorFlyout();
          const alarmEntity = uiConfig.alarm_entity ||
            otherAlarmPanel();
          if (alarmEntity && haStates[alarmEntity]) {
            updateStatusFromAlarm(alarmEntity, haStates[alarmEntity]);
          }
          }
        }
      }
    } catch (e) {
      if (haConnected) {
        haConnected = false;
        setHAStatus("error");
        logEvent("warn", "Direct Mode: lost contact with backend.", "ha");
      }
    }
    directModePollTimer = setTimeout(poll, nextPoll);
  }
  poll();
}

function showReconnectBanner(show) {
  let banner = document.getElementById("owReconnectBanner");
  if (show) {
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "owReconnectBanner";
      banner.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:9999;background:rgba(255,149,0,0.92);color:#000;font-size:12px;font-weight:600;text-align:center;padding:4px 8px;pointer-events:none;";
      banner.textContent = "⚡ Reconnecting to Home Assistant…";
      document.body.appendChild(banner);
    }
  } else {
    if (banner) banner.remove();
  }
}

function sendHA(payload) {
  if (!haSocket || haSocket.readyState !== WebSocket.OPEN) return;
  payload.id = haMsgId++;
  haSocket.send(JSON.stringify(payload));
}

function fetchAllStates() {
  haLastFullStateFetchAt = Date.now();
  sendHA({ type: "get_states" });
}

// Fetch a single entity's current state from HA and insert into haStates.
// Used when a new entity is added to a zone that wasn't in the initial get_states response.
function fetchSingleEntityState(entityId) {
  sendHA({
    type: "get_states",
    id: undefined, // sendHA assigns the id
  });
  // Simpler: use the REST API via our proxy
  fetch(apiPath("ow/states") + "?v=" + Date.now())
    .then(r => r.ok ? r.json() : null)
    .then(states => {
      if (!states) return;
      // states is an object: entity_id -> state_obj
      if (states[entityId]) {
        haStates[entityId] = states[entityId];
      } else {
        // Entity genuinely doesn't exist in HA — insert a placeholder so !st doesn't fault
        haStates[entityId] = { entity_id: entityId, state: "unknown", attributes: {} };
      }
      renderZones();
    })
    .catch(() => {
      // On failure insert placeholder so !st doesn't permanently fault
      if (!haStates[entityId]) {
        haStates[entityId] = { entity_id: entityId, state: "unknown", attributes: {} };
      }
    });
}

function subscribeHAEntities() {
  if (!haConnected) return;

  // Subscribe to ALL state_changed events once — one sub covers everything
  if (!haSubscribedEntities.has("__subscribed__")) {
    haSubscribedEntities.add("__subscribed__");
    sendHA({ type: "subscribe_events", event_type: "state_changed" });
  }

  // Rebuild the set of entities we care about (does NOT cancel the subscription above)
  // We keep "__subscribed__" so the guard above still works on future calls
  haSubscribedEntities.clear();
  haSubscribedEntities.add("__subscribed__");

  // Alarm panel entity (any domain — could be input_boolean, switch, etc.)
  if (uiConfig.alarm_entity) haSubscribedEntities.add(uiConfig.alarm_entity);

  // Auto-detect alarm_control_panel entities
  Object.keys(haStates).forEach(id => {
    if (isOtherAlarmPanel(id)) haSubscribedEntities.add(id);
  });

  // All zone device entities
  for (const zone of zones) {
    for (const s of (zone.sensors || []))  haSubscribedEntities.add(s);
    for (const s of (zone.cameras || []))  haSubscribedEntities.add(s);
    for (const s of (zone.lights  || []))  haSubscribedEntities.add(s);
    for (const s of (zone.sirens  || []))  haSubscribedEntities.add(s);
    // Zone arm switch — so armed/disarmed changes from HA/dashboard update the editor and suppress logic
    const zSwitchId = `switch.overwatch_zone_${zoneSlug(zone)}`;
    haSubscribedEntities.add(zSwitchId);
  }
  // Master arm switch
  haSubscribedEntities.add('switch.overwatch_zone_master');

  // Door pin sensor entities
  for (const pin of doorPins) {
    if (pin.sensor_entity)  haSubscribedEntities.add(pin.sensor_entity);
    if (pin.control_entity) haSubscribedEntities.add(pin.control_entity);
  }

  // Map pin entities (lights and sirens placed on map)
  for (const pin of lights) if (pin.entity_id) haSubscribedEntities.add(pin.entity_id);
  for (const pin of sirens) if (pin.entity_id) haSubscribedEntities.add(pin.entity_id);
}

/* Track last logged alarm state to avoid duplicate entries on reconnect */
let lastLoggedAlarmState = null;

function updateStatusFromAlarm(entityId, newState) {
  const alarmEntity = uiConfig.alarm_entity || "";
  const isAlarm = alarmEntity
    ? entityId === alarmEntity
    : isOtherAlarmPanel(entityId);
  if (!isAlarm) return;

  const rawState = (newState?.state || "").toLowerCase();
  const inverted  = !!uiConfig.alarm_entity_inverted;

  // For generic on/off entities, apply inversion to get effective state
  let effectiveArmed;
  if (rawState === "on")  effectiveArmed = !inverted;
  else if (rawState === "off") effectiveArmed = inverted;
  else effectiveArmed = isAlarmArmed();

  const statusEl = document.getElementById("statusText");
  const dotEl    = document.getElementById("statusDot");

  // Human-readable label for this state
  const labelArmed    = uiConfig.alarm_label_armed    || "Armed";
  const labelDisarmed = uiConfig.alarm_label_disarmed || "Disarmed";

  const labels = {
    disarmed:    labelDisarmed,
    armed_home:  `${labelArmed} Home`,
    armed_away:  `${labelArmed} Away`,
    armed_night: `${labelArmed} Night`,
    armed_vacation: `${labelArmed} Vacation`,
    armed_custom_bypass: "Partial",
    triggered:   "⚠ TRIGGERED",
    pending:     "Pending…",
    arming:      "Arming…",
    unavailable: "Unavailable",
  };
  let label = labels[rawState];
  if (!label) {
    if (rawState === "on")       label = inverted ? labelDisarmed : labelArmed;
    else if (rawState === "off") label = inverted ? labelArmed    : labelDisarmed;
    else                         label = rawState || uiConfig.status;
  }

  if (statusEl) statusEl.textContent = label;

  if (dotEl) {
    dotEl.className = "status-dot";
    // Only pulse when a zone is actually triggered — not just because system is armed
    const anyZoneTriggered = haConnected && zones.some(z => getZoneState(z) === "triggered");
    if (rawState === "triggered" || anyZoneTriggered) {
      dotEl.classList.add("triggered");         // red + pulse
    } else if (rawState === "armed_away") {
      dotEl.classList.add("armed-away");         // solid colour, no pulse
    } else if (rawState === "armed_home" || rawState === "armed_night") {
      dotEl.classList.add("armed-home");
    } else if (rawState === "pending" || rawState === "arming") {
      dotEl.classList.add("pending");
    } else if (effectiveArmed) {
      dotEl.classList.add("armed-away");         // generic armed — solid, no pulse
    }
  }

  // Issue 27: log alarm state changes — only when state actually changes
  refreshMonitoringStatusBar();

  if (rawState !== lastLoggedAlarmState) {
    lastLoggedAlarmState = rawState;

    // Pick log level: triggered = error, everything else = info
    let level = "info";
    if (rawState === "triggered") level = "error";
    else if (rawState === "disarmed" || rawState === "off") level = "ok";

    logEvent(level, `Alarm: ${label} (${entityId})`, "ha");
  }
}

/* ─── SETTINGS PANEL ──────────────────────────────────────── */
/* ─── SETTINGS PANEL moved to modules/ow-settings.js ───────────────────────── */
/* makeDraggable moved to modules/ow-settings.js */
