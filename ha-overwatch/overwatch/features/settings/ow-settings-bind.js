/* HA Overwatch: Settings panel, part 3 of 3. Event wiring once the panel is in the page.
 * settingsBindPanel: everything any device can change (stored per device). settingsBindAdmin:
 * server settings, pairing, saving ui.yaml; only called for an admin. See README.md in this folder. */

function settingsBindPanel(panel, isAdmin) {
  document.body.appendChild(panel);
  makeDraggable(panel, panel.querySelector(".settings-titlebar"), "settingsPanel");
  document.getElementById("settingsCloseBtn").onclick = () => panel.classList.remove("open");
  panel.addEventListener("pointerdown", e => e.stopPropagation());

  // Live-update HA connection status every 2s while settings is open
  const connPollTimer = setInterval(() => {
    if (!panel.classList.contains("open")) { clearInterval(connPollTimer); return; }
    updateSettingsConnectionBox();
  }, 2000);

  // ── Tab switching ────────────────────────────────────────────
  panel.querySelectorAll(".settings-tab").forEach(tab => {
    tab.onclick = () => {
      panel.querySelectorAll(".settings-tab").forEach(t => t.classList.remove("active"));
      panel.querySelectorAll(".settings-tab-panel").forEach(p => p.classList.remove("active"));
      tab.classList.add("active");
      panel.querySelector(`.settings-tab-panel[data-panel="${tab.dataset.tab}"]`)?.classList.add("active");
    };
  });

  // ── View mode ────────────────────────────────────────────────
  panel.querySelectorAll(".settings-toggle[data-view]").forEach(btn => {
    btn.onclick = () => {
      panel.querySelectorAll(".settings-toggle[data-view]").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      const v = btn.dataset.view;
      if (v === 'split-h') {
        localStorage.setItem('ow_split_dir', 'h');
        document.body.setAttribute('data-split-dir', 'h');
        setViewMode('split');
      } else if (v === 'split-v') {
        localStorage.setItem('ow_split_dir', 'v');
        document.body.setAttribute('data-split-dir', 'v');
        setViewMode('split');
      } else {
        setViewMode(v);
      }
      // Re-render settings to show/hide floor panel options
      openSettings("general");
    };
  });

  // ── Floor panels ─────────────────────────────────────────────
  panel.querySelectorAll(".settings-toggle[data-panels]").forEach(btn => {
    btn.onclick = () => {
      panel.querySelectorAll(".settings-toggle[data-panels]").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      const n   = parseInt(btn.dataset.panels);
      const dir = btn.dataset.panelsDir || 'h';
      localStorage.setItem('ow_map_panels', n);
      if (n >= 2) localStorage.setItem('ow_panels_dir', dir);
      applyFloorPanels();
      openSettings("general"); // re-render to show/hide selectors
    };
  });

  const p0sel = document.getElementById("panel0FloorSel");
  const p1sel = document.getElementById("panel1FloorSel");
  if (p0sel) p0sel.onchange = () => {
    localStorage.setItem('ow_panel_0_floor', p0sel.value);
    applyFloorPanels();
  };
  if (p1sel) p1sel.onchange = () => {
    localStorage.setItem('ow_panel_1_floor', p1sel.value);
    applyFloorPanels();
  };

  // ── Flash mode ───────────────────────────────────────────────
  panel.querySelectorAll(".settings-toggle[data-flash]").forEach(btn => {
    btn.onclick = () => {
      panel.querySelectorAll(".settings-toggle[data-flash]").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      localStorage.setItem('ow_flash_mode', btn.dataset.flash);
    };
  });

  // ── Camera source toggle (server/device) ────────────────────
  panel.querySelectorAll(".settings-toggle[data-camsource]").forEach(btn => {
    btn.onclick = async () => {
      panel.querySelectorAll(".settings-toggle[data-camsource]").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      localStorage.setItem('ow_cam_source', btn.dataset.camsource);
      // If switching to server mode, fetch latest state immediately
      if (btn.dataset.camsource !== 'device' && window._camRefreshServerState) {
        await window._camRefreshServerState();
      }
      // Re-render both the status bar (dropdown locked state + dots) and grid
      if (window.renderCameraStatusBar) { window.renderCameraStatusBar(); applyStatusVisibility(); }
      if (window.camUpdate) window.camUpdate();
    };
  });

  // ── Zone source toggle (server/device) ──────────────────────
  panel.querySelectorAll(".settings-toggle[data-zonesource]").forEach(btn => {
    btn.onclick = () => {
      panel.querySelectorAll(".settings-toggle[data-zonesource]").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      localStorage.setItem(ZONE_MODE_KEY, btn.dataset.zonesource);
      renderStatusDropdown();
      renderZones();
    };
  });

  // ── Zone behaviour — auto-save to localStorage on change ─────
  document.getElementById("cfgFadeDuration")?.addEventListener("change", function() {
    localStorage.setItem('ow_fade_duration', this.value);
  });

  // ── Camera display — auto-save to localStorage on change ─────
  panel.querySelectorAll(".settings-toggle[data-cammode]").forEach(btn => {
    btn.onclick = () => {
      panel.querySelectorAll(".settings-toggle[data-cammode]").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      const mode = btn.dataset.cammode === 'snapshot' ? 'snapshot' : 'live';
      if (window.OWLive) window.OWLive.setPreferredMode(mode);
      if (window._camSetMode) window._camSetMode(mode);
    };
  });

  // ── Camera performance — auto-save to localStorage on change ──
  document.getElementById("cfgSnapInterval")?.addEventListener("change", function() {
    localStorage.setItem('ow_snap_interval', this.value);
  });
  document.getElementById("cfgCamCooldown")?.addEventListener("change", function() {
    localStorage.setItem('ow_cam_cooldown', this.value);
  });

  // ── Camera labels ────────────────────────────────────────────
  document.getElementById("cfgHideCamLabels")?.addEventListener("change", function() {
    localStorage.setItem('ow_hide_cam_labels', this.checked ? 'true' : 'false');
    document.querySelectorAll('.cam-tile-label').forEach(el => {
      el.style.display = this.checked ? 'none' : '';
    });
  });

  document.getElementById("cfgCamDiag")?.addEventListener("change", function() {
    localStorage.setItem('ow_cam_diag', this.checked ? 'true' : 'false');
    if (!this.checked) document.querySelectorAll('.cam-diag').forEach(el => el.remove());
  });

  document.getElementById("cfgCamMaxLive")?.addEventListener("change", function() {
    localStorage.setItem('ow_cam_max_live', this.value);
    window.OW_CamInternal?.syncTileLive?.();
  });

  document.getElementById("cfgCamEqualGrid")?.addEventListener("change", function() {
    localStorage.setItem('ow_cam_equal_grid', this.checked ? 'true' : 'false');
    window.OW_CamInternal?.layoutCameraGrid?.();
  });

  document.getElementById("cfgAlwaysHighRes")?.addEventListener("change", function() {
    localStorage.setItem('ow_cam_always_high_res', this.checked ? 'true' : 'false');
    if (window.renderCameraStatusBar) { window.renderCameraStatusBar(); applyStatusVisibility(); }
  });
  document.getElementById("cfgHideDisarmedCams")?.addEventListener("change", function() {
    localStorage.setItem('ow_hide_disarmed_cams', this.checked ? 'true' : 'false');
    if (window.renderCameraStatusBar) { window.renderCameraStatusBar(); applyStatusVisibility(); }
  });

  // ── Sidebar position ─────────────────────────────────────────
  const sbRight = document.getElementById("sidebarRight");
  const sbLeft  = document.getElementById("sidebarLeft");
  if (sbRight) sbRight.onclick = () => {
    uiConfig.sidebar_position = "right"; applyConfig(); updateExpandBtn(uiConfig.sidebar_collapsed);
    sbRight.classList.add("active"); sbLeft?.classList.remove("active");
  };
  if (sbLeft) sbLeft.onclick = () => {
    uiConfig.sidebar_position = "left"; applyConfig(); updateExpandBtn(uiConfig.sidebar_collapsed);
    sbLeft.classList.add("active"); sbRight?.classList.remove("active");
  };

  // ── Status panel visibility ───────────────────────────────────
  const hideZoneChk = document.getElementById("hideZoneStatusChk");
  const hideCamChk  = document.getElementById("hideCamStatusChk");
  if (hideZoneChk) hideZoneChk.onchange = () => {
    localStorage.setItem("ow_hide_zone_status", hideZoneChk.checked);
    applyStatusVisibility();
  };
  if (hideCamChk) hideCamChk.onchange = () => {
    localStorage.setItem("ow_hide_camera_status", hideCamChk.checked);
    applyStatusVisibility();
  };

  // ── Map icon visibility ───────────────────────────────────────
  document.getElementById("hideDisarmedFlashChk")?.addEventListener("change", function() {
    localStorage.setItem('ow_hide_disarmed_flash', this.checked ? 'true' : 'false');
    renderZones();
  });

  document.getElementById("smokeCoAlwaysArmedChk")?.addEventListener("change", function() {
    localStorage.setItem('ow_smoke_co_always_armed', this.checked ? 'true' : 'false');
    renderZones();
  });

  document.getElementById("hideDoorAlertDisarmedChk")?.addEventListener("change", function() {
    localStorage.setItem('ow_hide_door_alert_disarmed', this.checked ? 'true' : 'false');
    renderZones();
  });

  const hideLightsChk  = document.getElementById('hideLightsChk');
  const hideSirensChk  = document.getElementById('hideSirensChk');
  const hideCamPinsChk = document.getElementById('hideCamPinsChk');
  if (hideLightsChk) hideLightsChk.onchange = () => {
    localStorage.setItem('ow_hide_lights', hideLightsChk.checked ? 'true' : 'false');
    renderZones();
  };
  if (hideSirensChk) hideSirensChk.onchange = () => {
    localStorage.setItem('ow_hide_sirens', hideSirensChk.checked ? 'true' : 'false');
    renderZones();
  };
  if (hideCamPinsChk) hideCamPinsChk.onchange = () => {
    localStorage.setItem('ow_hide_cam_pins', hideCamPinsChk.checked ? 'true' : 'false');
    renderZones();
  };
  const zonePopupThumbsChk = document.getElementById('zonePopupThumbsChk');
  if (zonePopupThumbsChk) zonePopupThumbsChk.onchange = () => {
    localStorage.setItem('ow_zone_popup_thumbs', zonePopupThumbsChk.checked ? 'true' : 'false');
    refreshZonePopupIfOpen();
  };

  // ── Floor settings ────────────────────────────────────────────
  const hideFloorLabelChk = document.getElementById("hideFloorLabelChk");
  if (hideFloorLabelChk) hideFloorLabelChk.onchange = () => {
    localStorage.setItem('ow_hide_floor_label', hideFloorLabelChk.checked);
    applyFloorPanels(); // rebuild panels to show/hide labels
  };

  const camFloorOnlyChk = document.getElementById("camFloorOnlyChk");
  const autoFloorChk    = document.getElementById("autoFloorChk");
  const defaultFloorSel = document.getElementById("defaultFloorSel");
  const floorStayInput  = document.getElementById("floorStayChk");
  const floorReturnInput = document.getElementById("floorReturnChk");
  const floorSubSettings = autoFloorChk?.closest(".settings-field")?.nextElementSibling;

  if (camFloorOnlyChk) camFloorOnlyChk.onchange = () => {
    localStorage.setItem("ow_cam_floor_only", camFloorOnlyChk.checked);
    if (window.renderCameraStatusBar) { window.renderCameraStatusBar(); applyStatusVisibility(); }
    if (window.camUpdate) window.camUpdate();
  };
  if (autoFloorChk) autoFloorChk.onchange = () => {
    localStorage.setItem("ow_auto_floor", autoFloorChk.checked);
    // Toggle sub-settings opacity
    const sub = document.querySelector("#autoFloorChk")?.closest("label")?.nextElementSibling;
    if (sub) sub.style.cssText = `padding-left:24px;display:flex;flex-direction:column;gap:6px;${!autoFloorChk.checked ? 'opacity:0.4;pointer-events:none;' : ''}`;
  };
  if (defaultFloorSel) defaultFloorSel.onchange = () => {
    localStorage.setItem("ow_default_floor", defaultFloorSel.value);
  };
  if (floorStayInput) floorStayInput.onchange = () => {
    localStorage.setItem("ow_floor_stay_secs", floorStayInput.value);
  };
  if (floorReturnInput) floorReturnInput.onchange = () => {
    localStorage.setItem("ow_floor_return_secs", floorReturnInput.value);
  };

  // ── Save zone behaviour to localStorage ──────────────────────
  // ── Colours — auto-save to localStorage on change ────────────
  const colourMap = {
    cfgColOnPerson: 'ow_color_on_person',  cfgColOnMotion:  'ow_color_on_motion',
    cfgColOnDoor:   'ow_color_on_door',    cfgColOnWindow:  'ow_color_on_window',
    cfgColOnAnimal: 'ow_color_on_animal',  cfgColOnVehicle: 'ow_color_on_vehicle',
    cfgColOnSmoke:  'ow_color_on_smoke',   cfgColOnCo:      'ow_color_on_co',
    cfgColOffPerson:'ow_color_off_person', cfgColOffMotion: 'ow_color_off_motion',
    cfgColOffDoor:  'ow_color_off_door',   cfgColOffWindow: 'ow_color_off_window',
    cfgColOffAnimal:'ow_color_off_animal', cfgColOffVehicle:'ow_color_off_vehicle',
    cfgColOffSmoke: 'ow_color_off_smoke',  cfgColOffCo:     'ow_color_off_co',
  };
  Object.entries(colourMap).forEach(([id, lsKey]) => {
    document.getElementById(id)?.addEventListener("input", function() {
      localStorage.setItem(lsKey, this.value);
      applyConfig();   // update CSS variables immediately
      renderZones();   // re-render floorplan with new colours
    });
  });

  if (!isAdmin) {
    // Non-admin: still wire the reset button
    document.getElementById("resetColoursBtn")?.addEventListener("click", () => {
      const colourLsKeys = [
        'ow_color_on_person','ow_color_on_motion','ow_color_on_door','ow_color_on_window',
        'ow_color_on_animal','ow_color_on_vehicle','ow_color_on_smoke','ow_color_on_co','ow_color_on_default',
        'ow_color_off_person','ow_color_off_motion','ow_color_off_door','ow_color_off_window',
        'ow_color_off_animal','ow_color_off_vehicle','ow_color_off_smoke','ow_color_off_co','ow_color_off_default',
        'ow_color_zone_triggered','ow_color_zone_fault','ow_color_zone_bypassed','ow_color_zone_armed','ow_color_zone_normal'
      ];
      colourLsKeys.forEach(k => localStorage.removeItem(k));
      applyConfig();
      renderZones();
      openSettings('zones');
      const st = document.getElementById('resetColoursStatus');
      if (st) { st.textContent = '✓ Reset'; setTimeout(() => st.textContent = '', 2000); }
    });
    return;  // ══ Admin-only bindings below ══════════
  }
}

function settingsBindAdmin() {
  // ── Alarm entity live search ─────────────────────────────────
  const alarmInput   = document.getElementById("cfgAlarmEntity");
  const alarmResults = document.getElementById("alarmEntityResults");
  if (alarmInput && alarmResults) {
    alarmInput.oninput = () => {
      const q = alarmInput.value.trim().toLowerCase();
      if (!q || !haConnected) { alarmResults.style.display = "none"; return; }
      const hits = Object.keys(haStates).filter(id => id.toLowerCase().includes(q)).slice(0, 20)
        .map(id => ({ id, state: haStates[id]?.state || "—", friendly: haStates[id]?.attributes?.friendly_name || "" }));
      if (!hits.length) { alarmResults.style.display = "none"; return; }
      alarmResults.innerHTML = hits.map(h => `
        <div class="entity-search-result" data-entity-id="${escapeHtml(h.id)}">
          <span class="entity-search-id">${escapeHtml(h.id)}</span>
          <span class="entity-search-state">${escapeHtml(h.state)}</span>
          ${h.friendly ? `<span class="entity-search-friendly">${escapeHtml(h.friendly)}</span>` : ""}
        </div>`).join("");
      alarmResults.style.display = "block";
      alarmResults.querySelectorAll(".entity-search-result").forEach(el => {
        el.onclick = () => { alarmInput.value = el.dataset.entityId; alarmResults.style.display = "none"; };
      });
    };
    document.addEventListener("pointerdown", function hideAlarm(e) {
      if (!alarmInput.contains(e.target) && !alarmResults.contains(e.target)) {
        alarmResults.style.display = "none";
        document.removeEventListener("pointerdown", hideAlarm);
      }
    });
  }

  // ── Floors settings ────────────────────────────────────────────
  // Helper: upload a floorplan image and return the path
  async function uploadFloorplanFile(file, statusEl) {
    if (statusEl) statusEl.textContent = "Uploading…";
    const form = new FormData(); form.append("file", file);
    const res = await fetch(apiPath("ow/upload-floorplan"), { method: "POST", body: form });
    if (!res.ok) throw new Error("Upload failed (" + res.status + ")");
    const data = await res.json().catch(() => ({}));
    const imgPath = data.path || ("img/" + file.name);
    if (statusEl) { statusEl.textContent = "✓ " + imgPath; statusEl.style.color = "#32d74b"; }
    return imgPath;
  }

  // ── Build ui.yaml ────────────────────────────────────────────
  function buildYamlContent() {
    const g = id => document.getElementById(id)?.value || "";
    return (
      `ui:\n` +
      `  ha_url: "${uiConfig.ha_url || ""}"\n` +
      `  ha_token: "${g("cfgHaToken") || uiConfig.ha_token || ""}"\n` +
      `  alarm_entity: "${g("cfgAlarmEntity") || uiConfig.alarm_entity || ""}"\n` +
      `  alarm_entity_inverted: ${document.getElementById("cfgAlarmInverted")?.checked ?? false}\n` +
      `  alarm_label_armed: "${g("cfgLabelArmed") || uiConfig.alarm_label_armed || "Armed"}"\n` +
      `  alarm_label_disarmed: "${g("cfgLabelDisarmed") || uiConfig.alarm_label_disarmed || "Disarmed"}"\n` +
      `  sidebar_position: "${uiConfig.sidebar_position}"\n` +
      `  floorplan: "${activeFloor()?.floorplan || uiConfig.floorplan || "img/floorplan.png"}"\n` +
      `  zone_fade_duration: ${g("cfgFadeDuration") || uiConfig.zone_fade_duration || 3}\n` +
      `  color_on_person: "${g("cfgColOnPerson") || uiConfig.color_on_person}"\n` +
      `  color_on_motion: "${g("cfgColOnMotion") || uiConfig.color_on_motion}"\n` +
      `  color_on_door: "${g("cfgColOnDoor") || uiConfig.color_on_door}"\n` +
      `  color_on_window: "${g("cfgColOnWindow") || uiConfig.color_on_window}"\n` +
      `  color_on_animal: "${g("cfgColOnAnimal") || uiConfig.color_on_animal}"\n` +
      `  color_on_vehicle: "${g("cfgColOnVehicle") || uiConfig.color_on_vehicle}"\n` +
      `  color_on_smoke: "${g("cfgColOnSmoke") || uiConfig.color_on_smoke}"\n` +
      `  color_on_co: "${g("cfgColOnCo") || uiConfig.color_on_co}"\n` +
      `  color_off_person: "${g("cfgColOffPerson") || uiConfig.color_off_person}"\n` +
      `  color_off_motion: "${g("cfgColOffMotion") || uiConfig.color_off_motion}"\n` +
      `  color_off_door: "${g("cfgColOffDoor") || uiConfig.color_off_door}"\n` +
      `  color_off_window: "${g("cfgColOffWindow") || uiConfig.color_off_window}"\n` +
      `  color_off_animal: "${g("cfgColOffAnimal") || uiConfig.color_off_animal}"\n` +
      `  color_off_vehicle: "${g("cfgColOffVehicle") || uiConfig.color_off_vehicle}"\n` +
      `  color_off_smoke: "${g("cfgColOffSmoke") || uiConfig.color_off_smoke}"\n` +
      `  color_off_co: "${g("cfgColOffCo") || uiConfig.color_off_co}"\n` +
      `  cam_default_mode: "${uiConfig.cam_default_mode || "snapshot"}"\n` +
      `  cam_snapshot_interval: ${uiConfig.cam_snapshot_interval || 2}\n` +
      `  cam_cooldown: ${uiConfig.cam_cooldown || 30}\n` +
      `  cam_max_visible: ${uiConfig.cam_max_visible || 0}\n` +
      `  cam_sort_order: "${uiConfig.cam_sort_order || "recent_first"}"\n` +
      `  cam_fail_hide_seconds: ${uiConfig.cam_fail_hide_seconds || 5}\n` +
      `  cam_low_res_map: '${uiConfig.cam_low_res_map || "{}"}'\n` +
      `  cam_pinned: '${uiConfig.cam_pinned || "[]"}'\n`
    );
  }

  async function saveYaml(statusId) {
    const el = document.getElementById(statusId);
    if (el) { el.textContent = "Saving…"; el.style.color = "#888"; }
    try {
      const res = await fetch(apiPath("ow/save-config"), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: "config/ui.yaml", content: buildYamlContent() })
      });
      if (res.ok) {
        if (el) { el.textContent = "✓ Saved"; el.style.color = "#32d74b"; }
        await loadConfig();
      } else if (el) { el.textContent = "✗ Save failed"; el.style.color = "#ff3b30"; }
    } catch (e) { if (el) { el.textContent = "✗ " + e.message; el.style.color = "#ff3b30"; } }
  }

  // ── HA connect ───────────────────────────────────────────────
  const connectBtn    = document.getElementById("settingsSaveHaBtn");
  const tokenField    = document.getElementById("cfgHaToken");
  const connectStatus = document.getElementById("haConnectStatus");

  // Paired devices (server-modules/auth.js)
  async function renderPairedDevices() {
    const box = document.getElementById("owPairedList");
    if (!box) return;
    try {
      const r = await fetch(apiPath("ow/auth/devices") + "?v=" + Date.now(), { cache: "no-store" });
      const d = await r.json();
      const list = d.devices || [];
      box.innerHTML = list.length ? list.map(dev => `
        <div style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.06);">
          <div style="flex:1;min-width:0;">
            <div style="color:#e0e0e0;">${escapeHtml(dev.name)}</div>
            <div style="font-size:10px;color:#666;">${escapeHtml(dev.last_ip || "")} · last seen ${dev.last_seen_at ? escapeHtml(new Date(dev.last_seen_at).toLocaleString()) : "never"}</div>
          </div>
          <button class="settings-btn owRevokeDevBtn" data-id="${escapeHtml(dev.id)}" style="width:auto;padding:3px 10px;">Remove</button>
        </div>`).join("") : '<div style="color:#666;">No devices paired yet.</div>';
      box.querySelectorAll(".owRevokeDevBtn").forEach(btn => btn.addEventListener("click", async () => {
        if (!confirm("Remove this device? It will need a new pairing code to open Overwatch again.")) return;
        await fetch(apiPath("ow/auth/revoke"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: btn.dataset.id }) });
        renderPairedDevices();
      }));
    } catch { box.textContent = "Could not load paired devices."; }
  }
  renderPairedDevices();
  document.getElementById("owPairCodeBtn")?.addEventListener("click", async () => {
    try {
      const r = await fetch(apiPath("ow/auth/pairing-code"), { method: "POST" });
      const d = await r.json();
      if (!d.code) throw new Error(d.error || "failed");
      document.getElementById("owPairCodeBox").style.display = "block";
      document.getElementById("owPairCodeValue").textContent = d.code;
      document.getElementById("owPairCodeExpiry").textContent = "Valid until " + new Date(d.expires_at).toLocaleTimeString() + ", for one device.";
    } catch (e) { alert("Could not create a pairing code: " + e.message); }
  });

  // Arm/Disarm IP allow list
  document.getElementById("saveArmIpsBtn")?.addEventListener("click", async () => {
    const raw = document.getElementById("cfgArmAllowedIps")?.value || "";
    const ips = raw.split("\n").map(s => s.trim()).filter(Boolean);
    await saveArmAllowedIps(ips);
    const btn = document.getElementById("saveArmIpsBtn");
    if (btn) { btn.textContent = "✓ Saved"; setTimeout(() => btn.textContent = "Save allowed IPs", 1500); }
  });
  if (tokenField && connectBtn) {
    tokenField.addEventListener("input", () => {
      connectBtn.style.opacity = "1";
      connectBtn.textContent = "Connect to Home Assistant";
    });
  }
  if (connectBtn) {
    connectBtn.onclick = async () => {
      const newToken = tokenField?.value.trim() || "";
      if (!newToken && !uiConfig.ha_token) {
        if (connectStatus) { connectStatus.textContent = "✗ Enter a token first."; connectStatus.style.color = "#ff3b30"; }
        return;
      }
      if (newToken) {
        uiConfig.ha_token = newToken;
        try {
          await fetch(apiPath("ow/save-config"), {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename: "config/ui.yaml", content: buildYamlContent() })
          });
        } catch { /* non-fatal */ }
      }
      if (haSocket) { haSocket.onclose = null; haSocket.close(); haSocket = null; haConnected = false; }
      if (!IS_DIRECT_MODE) connectHA();
      if (connectStatus) { connectStatus.textContent = "Connecting…"; connectStatus.style.color = "#888"; }
    };
  }

  document.getElementById("settingsSaveAlarmBtn")?.addEventListener("click",   () => saveYaml("alarmSaveStatus"));

  // ── Zone Colours collapsible ─────────────────────────────────
  // Use document-level delegation so it works regardless of tab state
  if (!window._zoneColourDelegationBound) {
    window._zoneColourDelegationBound = true;
    document.addEventListener('click', e => {
      const toggle = e.target.closest('#zoneColourToggle');
      if (!toggle) return;
      const body    = document.getElementById('zoneColourBody');
      const chevron = document.getElementById('zoneColourChevron');
      if (!body) return;
      const open = body.style.display === 'none' || body.style.display === '';
      body.style.display    = open ? 'block' : 'none';
      if (chevron) chevron.style.transform = open ? 'rotate(180deg)' : '';
      localStorage.setItem('ow_zone_colour_open', String(open));
    });
  }
  // Set initial open state
  const _zcb = document.getElementById('zoneColourBody');
  const _zcc = document.getElementById('zoneColourChevron');
  const _zcOpen = localStorage.getItem('ow_zone_colour_open') !== 'false';
  if (_zcb) _zcb.style.display = _zcOpen ? 'block' : 'none';
  if (_zcc) _zcc.style.transform = _zcOpen ? 'rotate(180deg)' : '';

  document.getElementById("settingsSaveColoursYamlLink")?.addEventListener("click", e => {
    e.preventDefault();
    saveYaml("coloursSaveStatus");
  });

  document.getElementById("resetColoursBtn")?.addEventListener("click", () => {
    // Clear all localStorage colour overrides — revert to server uiConfig values
    const colourLsKeys = [
      'ow_color_on_person','ow_color_on_motion','ow_color_on_door','ow_color_on_window',
      'ow_color_on_smoke','ow_color_on_co','ow_color_on_default',
      'ow_color_off_person','ow_color_off_motion','ow_color_off_door','ow_color_off_window',
      'ow_color_off_smoke','ow_color_off_co','ow_color_off_default',
      'ow_color_triggered_door','ow_color_zone_triggered','ow_color_zone_fault',
      'ow_color_zone_bypassed','ow_color_zone_armed','ow_color_zone_normal'
    ];
    colourLsKeys.forEach(k => localStorage.removeItem(k));
    applyConfig();
    renderZones();
    openSettings('zones');
    const st = document.getElementById('resetColoursStatus');
    if (st) { st.textContent = '✓ Reset'; setTimeout(() => st.textContent = '', 2000); }
  });
  document.getElementById("settingsSavePerfYamlLink")?.addEventListener("click", e => {
    e.preventDefault();
    // Update uiConfig with current localStorage overrides before saving to yaml
    const interval = localStorage.getItem('ow_snap_interval');
    const cooldown = localStorage.getItem('ow_cam_cooldown');
    if (interval) uiConfig.cam_snapshot_interval = parseFloat(interval);
    if (cooldown) uiConfig.cam_cooldown = parseFloat(cooldown);
    saveYaml("perfSaveStatus");
  });
}
