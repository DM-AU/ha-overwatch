/* HA Overwatch: Settings panel, part 1 of 3. Opening the panel and building it from its tabs.
 * Classic script: functions are global. Tab markup is in ow-settings-tabs.js, event wiring in
 * ow-settings-bind.js. See README.md in this folder. */

function openSettings(tab) {
  // Remove existing panel and re-render, then activate the requested tab
  const existing = document.getElementById("settingsPanel");
  if (existing) existing.remove();
  renderSettingsPanel();
  if (tab) {
    const panel = document.getElementById("settingsPanel");
    if (!panel) return;
    // Use classList to match how tab switching works internally
    panel.querySelectorAll(".settings-tab").forEach(t => t.classList.toggle("active", t.dataset.tab === tab));
    panel.querySelectorAll(".settings-tab-panel").forEach(p => {
      p.classList.toggle("active", p.dataset.panel === tab);
    });
  }
}

function renderSettingsPanel() {
  const existingEl = document.getElementById("settingsPanel");
  if (existingEl) { existingEl.classList.toggle("open"); return; }

  const panel = document.createElement("div");
  panel.className = "settings-panel open";
  panel.id = "settingsPanel";

  // isAdmin = came through HA ingress (authenticated), not direct LAN port
  // IS_DIRECT_MODE = accessed via http://ha-ip:8099 directly (no HA auth = browser/public user)
  const isAdmin = !IS_DIRECT_MODE;

  // Effective value: localStorage first, then ui.yaml default, then hard default
  const eff = (lsKey, cfgKey, def) =>
    localStorage.getItem(lsKey) ?? (uiConfig[cfgKey] != null ? String(uiConfig[cfgKey]) : def);
  const camPrefMode = window.OWLive ? window.OWLive.preferredMode() : 'snapshot';

  const curDir   = localStorage.getItem('ow_split_dir') || 'h';
  const curMode  = getViewMode();
  const isSplitH = curMode === 'split' && curDir === 'h';
  const isSplitV = curMode === 'split' && curDir === 'v';

  const adminBox = `
    <div class="settings-admin-notice">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" style="flex-shrink:0;margin-top:1px;">
        <circle cx="12" cy="12" r="10" stroke="#ff9500" stroke-width="1.8"/>
        <path d="M12 8v4m0 4h.01" stroke="#ff9500" stroke-width="2" stroke-linecap="round"/>
      </svg>
      <span>Admin only — managed via the HA Add-on panel.</span>
    </div>`;

  const perDeviceBadge = `<span class="settings-browser-badge">Per device</span>`;
  const adminBadge     = `<span class="settings-admin-badge">Admin default</span>`;

  const c = { isAdmin, eff, camPrefMode, curMode, isSplitH, isSplitV, adminBox, perDeviceBadge };

  panel.innerHTML = `
    <div class="settings-titlebar">
      <span class="settings-title">Settings</span>
      <button class="zones-editor-close" id="settingsCloseBtn">✕</button>
    </div>
    <div class="settings-tabs">
      <button class="settings-tab active" data-tab="ha">HA</button>
      <button class="settings-tab" data-tab="general">General</button>
      <button class="settings-tab" data-tab="alarm">Alarm</button>
      <button class="settings-tab" data-tab="zones">Zones</button>
      <button class="settings-tab" data-tab="cameras">Cameras</button>
    </div>
    <div class="settings-body">

`
    + settingsHaTabHtml(c)
    + settingsGeneralTabHtml(c)
    + settingsAlarmTabHtml(c)
    + settingsZonesTabHtml(c)
    + settingsCamerasTabHtml(c)
    + `    </div>
  `;

  settingsBindPanel(panel, isAdmin);
  if (!isAdmin) return;
  settingsBindAdmin();
  settingsBindDeviceChanges();
  document.getElementById('openReportsBtn')?.addEventListener('click', openReports);
  settingsBindPins();
}
