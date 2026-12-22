/* HA Overwatch: dashboard runtime, part 9 of 10 (split from app.js). The status bar's
 * full-page overlay: alarms, and areas with their zones and cameras, updated in place.
 * Classic script sharing globals with the other parts; load order is set in index.html and cameras.html. */
/* ─── IN-PLACE STATUS DROPDOWN UPDATE ────────────────────────
 * Updates dots, toggles, eye buttons, and state labels without
 * rebuilding the list — preserves scroll position.
 * Falls back to full re-render if dropdown isn't open.
 * ─────────────────────────────────────────────────────────── */
function updateStatusDropdownInPlace() {
  const dd = document.getElementById("statusDropdown");
  if (!dd || dd.style.display === "none") return;
  const body = document.getElementById("statusDropdownBody");
  if (!body) return;

  const eyeOpen   = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M1 12C1 12 5 5 12 5s11 7 11 7-4 7-11 7S1 12 1 12z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="2"/></svg>`;
  const eyeClosed = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M1 12C1 12 5 5 12 5s11 7 11 7-4 7-11 7S1 12 1 12z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 3l18 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;

  // Master toggle
  const masterChk = body.querySelector("#masterToggleChk");
  if (masterChk) {
    masterChk.checked  = masterSwitchEnabled();
    const mLocked = !canArmDisarm();
    masterChk.disabled = mLocked;
    if (masterChk.closest('label')) masterChk.closest('label').style.opacity = mLocked ? '0.4' : '';
  }
  refreshMonitoringStatusBar();
  renderAlarmRows();

  // Per-zone: toggle, eye, dot, state label
  body.querySelectorAll(".zone-enabled-chk[data-zone-id]").forEach(chk => {
    const zone = zones.find(z => z.id === chk.dataset.zoneId);
    if (!zone) return;
    const _zst  = getZoneState(zone);
    const zLocked = !canArmDisarm();
    chk.checked  = _zst !== "disabled";
    chk.disabled = zLocked;
    if (chk.closest('label')) chk.closest('label').style.opacity = zLocked ? '0.4' : '';

    const row = chk.closest(".status-dd-zone");
    if (!row) return;
    const isOff = _zst === "disabled";
    const st    = getZoneState(zone);
    const isTriggeredZone = st === "triggered";
    const activeEntity = haConnected ? zoneActiveTriggerEntity(zone) : '';
    const anyActive = !!activeEntity;
    const isDisarmedActive = isOff && anyActive;

    const dotColour = isTriggeredZone ? "#ff3b30"
      : isDisarmedActive ? resolveColour(entityTypeColourOff(detectEntityType(activeEntity || "door")))
      : st === "fault" ? "#ff9500"
      : isOff ? (zone.colorHex || "#0096ff")
      :          "#ff3b30";
    const dotOpacity = (isOff && !isDisarmedActive) ? 0.3 : 1;
    const stateLabel = isTriggeredZone ? "triggered" : st === "fault" ? "fault" : isOff ? "disarmed" : "armed";

    const dot = row.querySelector(`.zone-list-dot[data-zone-id="${zone.id}"]`);
    if (dot) { dot.style.background = dotColour; dot.style.opacity = String(dotOpacity); }

    const stateEl = row.querySelector(".status-dd-state");
    if (stateEl) { stateEl.textContent = stateLabel; stateEl.className = `status-dd-state ${stateLabel}`; }

    const nameEl = row.querySelector(".status-dd-zname");
    if (nameEl) nameEl.style.opacity = zone.hidden ? "0.5" : "1";

    const eyeBtn = row.querySelector(`.zone-eye-btn[data-zone-id="${zone.id}"]`);
    if (eyeBtn) {
      eyeBtn.innerHTML = zone.hidden ? eyeClosed : eyeOpen;
      eyeBtn.style.color = zone.hidden ? "rgba(255,255,255,0.25)" : "rgba(255,255,255,0.65)";
    }
  });

  // Per-group: toggle, eye, dot
  body.querySelectorAll(".group-armed-chk[data-group-id]").forEach(chk => {
    const group = groups.find(g => g.id === chk.dataset.groupId);
    if (!group) return;
    const members = (group.zone_ids || []).map(id => zones.find(z => z.id === id)).filter(Boolean);
    const allArmed = members.length > 0 && members.every(z => getZoneState(z) !== 'disabled');
    const gLocked = !canArmDisarm();
    chk.checked  = allArmed;
    chk.disabled = gLocked;
    if (chk.closest('label')) chk.closest('label').style.opacity = gLocked ? '0.4' : '';

    const hdr = chk.closest(".status-dd-group-header");
    if (!hdr) return;
    const allDisarmed  = members.every(z => getZoneState(z) === "disabled");
    const someArmed    = !allArmed && !allDisarmed;
    const anyTriggered = members.some(z => getZoneState(z) === "triggered");
    const gHex  = group.colorHex || "#ff3b30";
    const colour = allDisarmed ? gHex : someArmed ? "#ff9500" : "#ff3b30";
    const opacity = allDisarmed ? 0.35 : 1;

    const dot = hdr.querySelector(`.zone-list-dot[data-group-dot="${group.id}"]`);
    if (dot) { dot.style.background = colour; dot.style.opacity = String(opacity); dot.classList.toggle("flashing", anyTriggered && !allDisarmed); }

    const allMembHidden = members.length > 0 && members.every(z => z.hidden);
    const eyeBtn = hdr.querySelector(".group-eye-btn");
    if (eyeBtn) { eyeBtn.innerHTML = allMembHidden ? eyeClosed : eyeOpen; eyeBtn.style.color = allMembHidden ? "rgba(255,255,255,0.25)" : "rgba(255,255,255,0.65)"; }
  });

  // Ungrouped toggle + dot
  const ungroupedChk = body.querySelector(".ungrouped-armed-chk");
  if (ungroupedChk) {
    const groupedIds = new Set(groups.flatMap(g => g.zone_ids || []));
    const ung = zones.filter(z => !groupedIds.has(z.id));
    const allArmed   = ung.length > 0 && ung.every(z => getZoneState(z) !== 'disabled');
    const allDisarmed = ung.every(z => getZoneState(z) === "disabled");
    const someArmed  = !allArmed && !allDisarmed;
    const anyTriggered = ung.some(z => getZoneState(z) === "triggered");
    ungroupedChk.checked = allArmed;
    const hdr = ungroupedChk.closest(".status-dd-group-header");
    if (hdr) {
      const colour  = allDisarmed ? "#888" : someArmed ? "#ff9500" : "#ff3b30";
      const opacity = allDisarmed ? 0.35 : 1;
      const dot = hdr.querySelector(".zone-list-dot[data-group-dot='__ungrouped']");
      if (dot) { dot.style.background = colour; dot.style.opacity = String(opacity); dot.classList.toggle("flashing", anyTriggered && !allDisarmed); }
      const allHidn = ung.length > 0 && ung.every(z => z.hidden);
      const eyeBtn  = hdr.querySelector(".ungrouped-eye-btn");
      if (eyeBtn) { eyeBtn.innerHTML = allHidn ? eyeClosed : eyeOpen; eyeBtn.style.color = allHidn ? "rgba(255,255,255,0.25)" : "rgba(255,255,255,0.65)"; }
    }
  }

  // Master eye
  const allHidden = zones.length > 0 && zones.every(z => z.hidden);
  const masterEye = body.querySelector("#masterEyeBtn");
  if (masterEye) { masterEye.innerHTML = allHidden ? eyeClosed : eyeOpen; masterEye.style.color = allHidden ? "rgba(255,255,255,0.25)" : "rgba(255,255,255,0.65)"; }
}

function renderStatusDropdown() {
  const body = document.getElementById("statusDropdownBody");
  if (!body) return;

  const eyeOpen   = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M1 12C1 12 5 5 12 5s11 7 11 7-4 7-11 7S1 12 1 12z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="2"/></svg>`;
  const eyeClosed = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M1 12C1 12 5 5 12 5s11 7 11 7-4 7-11 7S1 12 1 12z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 3l18 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;

  const allHidden = zones.length > 0 && zones.every(z => z.hidden);

  // Build zone row HTML (shared by group members and ungrouped)
  function zoneRow(z, indented = false) {
    const state = getZoneState(z);
    const isOff = getZoneState(z) === 'disabled';
    const isTriggeredZone = state === "triggered";
    const activeEntity = haConnected ? zoneActiveTriggerEntity(z) : '';
    const anyActive = !!activeEntity;
    const isDisarmedActive = isOff && anyActive;
    // Locked = server mode on a Direct Mode browser (no WS to call HA switches)
    const zoneLocked = !canArmDisarm();
    const dotColour = isTriggeredZone ? "#ff3b30"
      : isDisarmedActive ? resolveColour(entityTypeColourOff(detectEntityType(activeEntity || "door")))
      : state === "fault" ? "#ff9500"
      : isOff ? (z.colorHex || "#0096ff")  // disarmed + clear → zone colour (dimmed by opacity)
      :          "#ff3b30";                  // armed + clear → red
    const dotFlashing = isTriggeredZone || isDisarmedActive;
    const dotOpacity  = (isOff && !isDisarmedActive) ? 0.3 : 1;
    const stateLabel  = isTriggeredZone ? "triggered" : state === "fault" ? "fault" : isOff ? "disarmed" : "armed";
    return `
      <div class="status-dd-zone status-dd-zone-indented">
        <div class="zone-list-dot${dotFlashing ? ' flashing' : ''}" data-zone-id="${z.id}" style="background:${dotColour};flex-shrink:0;opacity:${dotOpacity};"></div>
        <span class="status-dd-zname" title="Show on the map" style="opacity:${z.hidden ? 0.5 : 1}">${escapeHtml(z.name || z.id)}</span>
        <span class="status-dd-state ${stateLabel}">${stateLabel}</span>
        <span data-cam-scope="zone:${z.id}"></span>
        <button class="zone-eye-btn" data-zone-id="${z.id}"
          style="background:none;border:none;padding:0 2px;cursor:pointer;color:${z.hidden ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.65)'};line-height:0;flex-shrink:0;"
        >${z.hidden ? eyeClosed : eyeOpen}</button>
        <label class="zone-toggle-switch" style="flex-shrink:0;${zoneLocked ? 'opacity:0.4;' : ''}">
          <input type="checkbox" class="zone-enabled-chk" data-zone-id="${z.id}" ${getZoneState(z) !== "disabled" ? "checked" : ""} ${zoneLocked ? "disabled" : ""}>
          <span class="zone-toggle-track"></span>
        </label>
      </div>
      <div class="ow-cams" data-cam-zone="${z.id}"></div>`;
  }

  // Build group section
  function groupSection(g) {
    const members = (g.zone_ids || [])
      .map(id => zones.find(z => z.id === id))
      .filter(Boolean)
      .sort((a, b) => (a.name||a.id).localeCompare(b.name||b.id));
    const allArmed    = members.length > 0 && members.every(z => getZoneState(z) !== 'disabled');
    const allDisarmed = members.length === 0 || members.every(z => getZoneState(z) === 'disabled');
    const anyTriggered = members.some(z => getZoneState(z) === "triggered");
    const allMembHidden = members.length > 0 && members.every(z => z.hidden);
    const gHex        = g.colorHex || "#ff3b30";
    const anyArmed    = !allDisarmed;
    const someArmed   = anyArmed && !allArmed;   // mixed
    const gDotColour  = allDisarmed ? gHex
                      : someArmed   ? "#ff9500"   // orange = mixed
                      :               "#ff3b30";  // red = all armed
    const gDotOpacity = allDisarmed ? 0.35 : 1;
    const gDotFlash   = anyTriggered && !allDisarmed;
    const storageKey  = `ddGroup_${g.id}`;
    const collapsed   = localStorage.getItem(storageKey) === "collapsed";
    return `
      <section class="ow-area">
      <div class="status-dd-group-header" data-group-id="${g.id}" data-storage-key="${storageKey}">
        <span class="status-dd-chevron" style="font-size:9px;color:#555;width:10px;flex-shrink:0;transition:transform 0.2s;display:inline-block;transform:rotate(${collapsed ? '-90' : '0'}deg);">▾</span>
        <div class="zone-list-dot${gDotFlash ? ' flashing' : ''}" data-group-dot="${g.id}"
          style="background:${gDotColour};opacity:${gDotOpacity};flex-shrink:0;width:8px;height:8px;border-radius:50%;"></div>
        <span class="ow-area-name">${escapeHtml(g.name || g.id)}</span>
        <span data-cam-scope="group:${g.id}"></span>
        <button class="zone-eye-btn group-eye-btn" data-group-id="${g.id}"
          style="background:none;border:none;padding:0 2px;cursor:pointer;color:${allMembHidden ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.65)'};line-height:0;flex-shrink:0;"
        >${allMembHidden ? eyeClosed : eyeOpen}</button>
        <label class="zone-toggle-switch" style="flex-shrink:0;${!canArmDisarm() ? 'opacity:0.4;pointer-events:none;' : ''}">
          <input type="checkbox" class="group-armed-chk" data-group-id="${g.id}" ${allArmed ? "checked" : ""} ${!canArmDisarm() ? "disabled" : ""}>
          <span class="zone-toggle-track"></span>
        </label>
      </div>
      <div class="status-dd-group-members" data-group-id="${g.id}" style="${collapsed ? 'display:none;' : ''}">
        ${members.map(z => zoneRow(z, true)).join("") || `<div style="padding:4px 14px 4px 32px;font-size:11px;color:#888;">No zones</div>`}
      </div>
      </section>`;
  }

  function ungroupedSection(ungroupedZones) {
    const storageKey  = "ddGroup___ungrouped";
    const collapsed   = localStorage.getItem(storageKey) === "collapsed";
    const allArmed    = ungroupedZones.length > 0 && ungroupedZones.every(z => getZoneState(z) !== 'disabled');
    const allDisarmed = ungroupedZones.every(z => !zoneIsArmed(z));
    const anyTriggered = ungroupedZones.some(z => getZoneState(z) === "triggered");
    const someArmed   = !allArmed && !allDisarmed;
    const allHidn     = ungroupedZones.length > 0 && ungroupedZones.every(z => z.hidden);
    const dotColour   = allDisarmed ? "#888"
                      : someArmed   ? "#ff9500"
                      :               "#ff3b30";
    const dotOpacity  = allDisarmed ? 0.35 : 1;
    const dotFlash    = anyTriggered && !allDisarmed;
    return `
      <section class="ow-area">
      <div class="status-dd-group-header ungrouped-header" data-group-id="__ungrouped" data-storage-key="${storageKey}">
        <span class="status-dd-chevron" style="font-size:9px;color:#555;width:10px;flex-shrink:0;transition:transform 0.2s;display:inline-block;transform:rotate(${collapsed ? '-90' : '0'}deg);">▾</span>
        <div class="zone-list-dot${dotFlash ? ' flashing' : ''}" data-group-dot="__ungrouped"
          style="background:${dotColour};opacity:${dotOpacity};flex-shrink:0;width:8px;height:8px;border-radius:50%;"></div>
        <span class="ow-area-name">Ungrouped</span>
        <span data-cam-scope="none"></span>
        <button class="zone-eye-btn ungrouped-eye-btn"
          style="background:none;border:none;padding:0 2px;cursor:pointer;color:${allHidn ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.65)'};line-height:0;flex-shrink:0;"
        >${allHidn ? eyeClosed : eyeOpen}</button>
        <label class="zone-toggle-switch" style="flex-shrink:0;${!canArmDisarm() ? 'opacity:0.4;pointer-events:none;' : ''}">
          <input type="checkbox" class="ungrouped-armed-chk" ${allArmed ? "checked" : ""} ${!canArmDisarm() ? "disabled" : ""}>
          <span class="zone-toggle-track"></span>
        </label>
      </div>
      <div class="status-dd-group-members" data-group-id="__ungrouped" style="${collapsed ? 'display:none;' : ''}">
        ${ungroupedZones.map(z => zoneRow(z, true)).join("")}
      </div>
      </section>`;
  }

  const groupedZoneIds = new Set(groups.flatMap(g => g.zone_ids || []));
  const ungroupedZones = zones
    .filter(z => !groupedZoneIds.has(z.id))
    .sort((a, b) => (a.name||a.id).localeCompare(b.name||b.id));
  const sortedGroups = [...groups].sort((a, b) => (a.name||"").localeCompare(b.name||""));
  const masterMon = getEffectiveMonitoringState();
  const masterStateText = masterMon.label.toLowerCase().replace(" ", "_");

  body.innerHTML = `
    <div class="status-dd-zones">
      <section class="ow-dd-alarms"><h2>Alarms</h2><div id="statusDdAlarms"></div></section>
      <section class="ow-dd-areas"><h2>Areas</h2>
      <div class="status-dd-master">
        <div id="masterStateDot" class="zone-list-dot${masterMon.state === 'triggered' ? ' flashing' : ''}" style="background:${masterMon.colour};width:8px;height:8px;border-radius:50%;flex-shrink:0;opacity:${masterMon.state === 'disarmed' ? 0.85 : 1};"></div>
        <span class="ow-area-name">All zones</span>
        <span id="masterStateLabel" class="status-dd-state" style="color:${masterMon.colour};">${masterStateText}</span>
        <span data-cam-scope="all"></span>
        <button class="zone-eye-btn" id="masterEyeBtn"
          style="background:none;border:none;padding:0 2px;cursor:pointer;color:${allHidden ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.65)'};line-height:0;flex-shrink:0;"
        >${allHidden ? eyeClosed : eyeOpen}</button>
        <label class="zone-toggle-switch" style="flex-shrink:0;${!canArmDisarm() ? 'opacity:0.4;pointer-events:none;' : ''}">
          <input type="checkbox" id="masterToggleChk" ${masterSwitchEnabled() ? "checked" : ""} ${!canArmDisarm() ? "disabled" : ""}>
          <span class="zone-toggle-track"></span>
        </label>
      </div>
      <div class="ow-areas">
      ${sortedGroups.map(g => groupSection(g)).join("")}
      ${ungroupedZones.length > 0 ? ungroupedSection(ungroupedZones) : ""}
      ${zones.length === 0 ? `<div class="status-dd-empty">No zones configured</div>` : ""}
      <section class="ow-area" id="statusDdPinned"></section>
      </div>
      </section>
    </div>
  `;

  mountAlarmRows();
  window.renderCameraStatusBar?.(); // fills in the camera parts

  // Master toggle
  document.getElementById("masterToggleChk")?.addEventListener("change", e => { if (canArmDisarm()) setMasterEnabled(e.target.checked); });

  // Master eye
  document.getElementById("masterEyeBtn")?.addEventListener("click", e => {
    e.stopPropagation();
    const anyVisible = zones.some(z => !z.hidden);
    zones.forEach(z => setZoneHidden(z.id, anyVisible));
  });

  // Group header collapse toggle
  body.querySelectorAll(".status-dd-group-header").forEach(hdr => {
    hdr.addEventListener("click", e => {
      if (e.target.closest("button,input,label")) return;
      const gid = hdr.dataset.groupId;
      const key = hdr.dataset.storageKey;
      const membersEl = body.querySelector(`.status-dd-group-members[data-group-id="${gid}"]`);
      const chevron = hdr.querySelector(".status-dd-chevron");
      if (!membersEl) return;
      const wasCollapsed = membersEl.style.display === "none";
      membersEl.style.display = wasCollapsed ? "" : "none";
      if (chevron) chevron.style.transform = `rotate(${wasCollapsed ? "0" : "-90"}deg)`;
      localStorage.setItem(key, wasCollapsed ? "expanded" : "collapsed");
    });
  });

  // Zone row click → close the overlay, which covers the map, and highlight the zone there
  body.querySelectorAll(".status-dd-zone").forEach(row => {
    row.addEventListener("click", e => {
      if (e.target.closest("button,input,label")) return;
      const dot = row.querySelector(".zone-list-dot[data-zone-id]");
      if (!dot) return;
      const zid = dot.dataset.zoneId;
      if (zid) { setStatusOverlayOpen(false); setHighlightFromDropdown(zid); }
    });
  });

  // Group eye buttons
  body.querySelectorAll(".group-eye-btn").forEach(btn => {
    btn.addEventListener("click", e => {
      e.stopPropagation();
      const gid = btn.dataset.groupId;
      const group = groups.find(g => g.id === gid);
      if (!group) return;
      const members = (group.zone_ids || []).map(id => zones.find(z => z.id === id)).filter(Boolean);
      const anyVisible = members.some(z => !z.hidden);
      members.forEach(z => setZoneHidden(z.id, anyVisible));
    });
  });

  // Group arm toggles
  body.querySelectorAll(".group-armed-chk").forEach(chk => {
    chk.addEventListener("change", e => { if (canArmDisarm()) setGroupArmed(e.target.dataset.groupId, e.target.checked); });
  });

  // Ungrouped eye toggle
  body.querySelector(".ungrouped-eye-btn")?.addEventListener("click", e => {
    e.stopPropagation();
    const groupedIds = new Set(groups.flatMap(g => g.zone_ids || []));
    const ung = zones.filter(z => !groupedIds.has(z.id));
    const anyVisible = ung.some(z => !z.hidden);
    ung.forEach(z => setZoneHidden(z.id, anyVisible));
  });

  // Ungrouped arm toggle
  body.querySelector(".ungrouped-armed-chk")?.addEventListener("change", e => {
    if (!canArmDisarm()) return;
    const groupedIds = new Set(groups.flatMap(g => g.zone_ids || []));
    const ung = zones.filter(z => !groupedIds.has(z.id));
    ung.forEach(z => setZoneEnabled(z.id, e.target.checked));
  });

  // Zone eye buttons
  body.querySelectorAll(".zone-eye-btn[data-zone-id]").forEach(btn => {
    btn.addEventListener("click", e => {
      e.stopPropagation();
      const zone = zones.find(z => z.id === btn.dataset.zoneId);
      if (zone) setZoneHidden(btn.dataset.zoneId, !zone.hidden);
    });
  });

  // Zone arm toggles
  body.querySelectorAll(".zone-enabled-chk").forEach(chk => {
    chk.addEventListener("change", e => { if (canArmDisarm()) setZoneEnabled(e.target.dataset.zoneId, e.target.checked); });
  });
}

function setStatusOverlayOpen(open) {
  const dropdown = document.getElementById("statusDropdown");
  if (!dropdown) return;
  dropdown.style.display = open ? "block" : "none";
  document.getElementById("statusContainer").classList.toggle("open", open);
  document.getElementById("statusBar").setAttribute("aria-expanded", String(open));
  if (open) {
    renderStatusDropdown();
    refreshMonitoringStatusBar();
  }
}

function bindStatusBar() {
  const bar       = document.getElementById("statusBar");
  const dropdown  = document.getElementById("statusDropdown");
  const container = document.getElementById("statusContainer");
  if (!bar || !dropdown || !container) return;

  // One bar for the whole page: out of the map panel, which is hidden in the camera view.
  document.body.appendChild(container);

  const isOpen = () => dropdown.style.display !== "none";
  const toggle = () => setStatusOverlayOpen(!isOpen());
  bar.addEventListener("click", toggle);
  bar.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); }
  });
  document.getElementById("statusClose").addEventListener("click", () => setStatusOverlayOpen(false));
  document.addEventListener("keydown", e => { if (e.key === "Escape" && isOpen()) setStatusOverlayOpen(false); });
  // A tap on the empty part of the page closes it too.
  dropdown.addEventListener("click", e => {
    if (!e.target.closest(".ow-alarm-row, .ow-area, .status-dd-master, button") && e.target.isConnected) setStatusOverlayOpen(false);
  });
}
