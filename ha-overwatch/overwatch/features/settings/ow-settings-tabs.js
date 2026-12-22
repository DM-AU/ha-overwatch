/* HA Overwatch: Settings panel, part 2 of 3. The markup of each tab, one function per tab.
 * Each takes the values renderSettingsPanel works out (c) and returns an HTML string; the panel
 * joins them in order. See README.md in this folder. */

/* ── HA tab ── */
function settingsHaTabHtml(c) {
  const { isAdmin, adminBox } = c;
  return `      <!-- ══ HA TAB ══════════════════════════════════════════════ -->
      <div class="settings-tab-panel active" data-panel="ha">

        ${!isAdmin ? `
        <div class="settings-section-title">HOME ASSISTANT <span class="settings-admin-badge">ADMIN ONLY</span></div>
        ${adminBox}
        <div class="settings-section" style="margin-top:10px;">
          <div class="settings-section-title">This Device</div>
          <div class="settings-field">
            <label>IP Address</label>
            <div style="display:flex;align-items:center;gap:8px;">
              <code style="background:rgba(0,150,255,0.12);border:1px solid rgba(0,150,255,0.3);border-radius:6px;padding:4px 10px;color:#4db8ff;font-size:13px;letter-spacing:0.05em;">${CLIENT_IP || '(unknown)'}</code>
              <button onclick="navigator.clipboard?.writeText('${CLIENT_IP || ''}')" style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:#888;border-radius:6px;padding:4px 10px;cursor:pointer;font-size:11px;">Copy</button>
            </div>
            <div style="font-size:11px;color:#555;margin-top:4px;">Share with your admin to get arm/disarm access.</div>
          </div>
        </div>` : ''}

        <div id="haConnectionStatus" class="settings-connection-box ${haConnected ? 'connected' : 'disconnected'}">
          <div class="settings-connection-label">${haConnected ? '✓ Connected to Home Assistant' : '✗ Not connected'}</div>
          <div class="settings-connection-sub">${!IS_DIRECT_MODE ? 'Running as HA Add-on. Enter token once to connect.' : 'Connection managed by admin via Add-on.'}</div>
        </div>

        <div class="settings-section" ${!isAdmin ? 'style="opacity:0.45;pointer-events:none;"' : ''}>
          <div class="settings-field">
            <label>HA URL</label>
            ${isAdmin
              ? `<input type="text" id="cfgHaUrl" value="${escapeHtml(uiConfig.ha_url || '')}" placeholder="http://homeassistant.local:8123">`
              : `<div class="settings-readonly">${escapeHtml(uiConfig.ha_url || 'Auto (add-on mode)')}</div>`}
          </div>
          <div class="settings-field">
            <label>Long-Lived Access Token</label>
            ${isAdmin
              ? `<input type="password" id="cfgHaToken" placeholder="${uiConfig.ha_token ? '●●●●●●●● (saved)' : 'eyJ…'}">`
              : `<div class="settings-readonly">●●●●●●●● ${uiConfig.ha_token ? '(saved)' : '(not set)'}</div>`}
          </div>
          ${isAdmin ? `
          <button class="settings-btn" id="settingsSaveHaBtn" style="${haConnected ? 'opacity:0.6;' : ''}">
            ${haConnected ? '✓ Connected — click to reconnect' : 'Connect to Home Assistant'}
          </button>
          <div id="haConnectStatus" style="font-size:11px;color:#888;margin-top:5px;min-height:14px;text-align:center;"></div>` : `
          <div class="settings-readonly" style="text-align:center;color:#555;font-size:11px;">To manage HA connection: open Overwatch in the HA Add-on panel as an admin.</div>`}
        </div>

        ${isAdmin ? `
        <div class="settings-section">
          <div class="settings-section-title">Zone Arm/Disarm Access</div>
          <div class="settings-field">
            <label>Allowed IP addresses</label>
            <textarea id="cfgArmAllowedIps" rows="3" placeholder="192.168.1.10&#10;192.168.1.11&#10;10.0.0.5"
              style="width:100%;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:6px 8px;color:#e0e0e0;font-size:12px;resize:vertical;font-family:monospace;"
            >${escapeHtml(_armAllowedIps.join('\n'))}</textarea>
            <div style="font-size:11px;color:#555;margin-top:3px;">One entry per line: an exact address (192.168.1.20), a range (192.168.1.0/24) or a partial address (192.168.1.). Only these devices can arm/disarm; the server enforces it. Leave empty to disable arm/disarm for all devices.</div>
            <div style="font-size:11px;color:#888;margin-top:4px;">Your current IP: <strong style="color:#0096ff;">${CLIENT_IP || '(unknown)'}</strong></div>
          </div>
          <button class="settings-btn" id="saveArmIpsBtn" style="margin-top:4px;">Save allowed IPs</button>
        </div>
        <div class="settings-section">
          <div class="settings-section-title">Paired Devices</div>
          <div style="font-size:11px;color:#555;margin-bottom:6px;">Wall tablets and browsers opening Overwatch on its own port must be paired once. Create a code here, then enter it on the device within 10 minutes.</div>
          <button class="settings-btn" id="owPairCodeBtn">Create pairing code</button>
          <div id="owPairCodeBox" style="display:none;text-align:center;margin:8px 0;">
            <div style="font-size:28px;letter-spacing:0.3em;font-family:monospace;color:#4db8ff;" id="owPairCodeValue"></div>
            <div style="font-size:11px;color:#888;" id="owPairCodeExpiry"></div>
          </div>
          <div id="owPairedList" style="margin-top:8px;font-size:12px;color:#aaa;">Loading…</div>
        </div>` : ''}
      </div>

`;
}

/* ── General tab ── */
function settingsGeneralTabHtml(c) {
  const { isAdmin, curMode, isSplitH, isSplitV, perDeviceBadge } = c;
  return `      <!-- ══ GENERAL TAB ═════════════════════════════════════════ -->
      <div class="settings-tab-panel" data-panel="general">

        <div class="settings-section">
          <div class="settings-section-title">Default View ${perDeviceBadge}</div>
          <div class="settings-field">

            <!-- Level 1: Main view -->
            <div style="font-size:11px;color:#666;margin-bottom:4px;">Main view</div>
            <div class="settings-toggle-row" id="mainViewRow">
              <button class="settings-toggle ${curMode === 'map' ? 'active' : ''}" data-view="map">Floorplan</button>
              <button class="settings-toggle ${isSplitH ? 'active' : ''}" data-view="split-h">Split ↔</button>
              <button class="settings-toggle ${isSplitV ? 'active' : ''}" data-view="split-v">Split ↕</button>
              <button class="settings-toggle ${curMode === 'cameras' ? 'active' : ''}" data-view="cameras">Cameras</button>
            </div>

            <!-- Level 2: Floor panels (shown when map or split is active) -->
            ${(curMode === 'map' || curMode === 'split') && floors.length > 1 ? (()=>{
              const numPanels = parseInt(localStorage.getItem('ow_map_panels')||'1');
              const panelsDir = localStorage.getItem('ow_panels_dir')||'h';
              return '<div style="margin-top:10px;">'
                + '<div style="font-size:11px;color:#666;margin-bottom:4px;">Floor panels</div>'
                + '<div class="settings-toggle-row" id="floorPanelRow">'
                + '<button class="settings-toggle' + (numPanels===1?' active':'') + '" data-panels="1">1 Panel</button>'
                + '<button class="settings-toggle' + (numPanels===2&&panelsDir==='h'?' active':'') + '" data-panels="2" data-panels-dir="h">2 ↔</button>'
                + '<button class="settings-toggle' + (numPanels===2&&panelsDir==='v'?' active':'') + '" data-panels="2" data-panels-dir="v">2 ↕</button>'
                + '</div>'
                + (numPanels >= 2 ? (()=>{
                    const p0 = localStorage.getItem('ow_panel_0_floor') || (floors[0]?.id||'');
                    const p1 = localStorage.getItem('ow_panel_1_floor') || (floors[1]?.id||floors[0]?.id||'');
                    const floorOpts = floors.map(f=>'<option value="'+f.id+'">'+ f.name +'</option>').join('');
                    return '<div style="margin-top:8px;display:flex;flex-direction:column;gap:6px;">'
                      + '<div style="display:flex;align-items:center;gap:8px;">'
                      + '<span style="font-size:11px;color:#888;width:52px;">Panel 1</span>'
                      + '<select id="panel0FloorSel" style="flex:1;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:4px 8px;color:#fff;font-size:12px;">'
                      + floors.map(f=>'<option value="'+f.id+'"'+(f.id===p0?' selected':'')+'>'+f.name+'</option>').join('')
                      + '</select></div>'
                      + '<div style="display:flex;align-items:center;gap:8px;">'
                      + '<span style="font-size:11px;color:#888;width:52px;">Panel 2</span>'
                      + '<select id="panel1FloorSel" style="flex:1;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:4px 8px;color:#fff;font-size:12px;">'
                      + floors.map(f=>'<option value="'+f.id+'"'+(f.id===p1?' selected':'')+'>'+f.name+'</option>').join('')
                      + '</select></div>'
                      + '</div>';
                  })() : '')
                + '</div>';
            })() : ''}

            <div style="font-size:11px;color:#777;margin-top:6px;">Saved per device.</div>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-section-title">Sidebar ${perDeviceBadge}</div>
          <div class="settings-field">
            <label>Position</label>
            <div class="settings-toggle-row">
              <button class="settings-toggle ${uiConfig.sidebar_position !== 'left' ? 'active' : ''}" id="sidebarRight">Right</button>
              <button class="settings-toggle ${uiConfig.sidebar_position === 'left' ? 'active' : ''}" id="sidebarLeft">Left</button>
            </div>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-section-title">Floor Settings ${perDeviceBadge}</div>
          ${floors.length <= 1
            ? '<div style="font-size:11px;color:#666;">Add multiple floors in the Zones tab to enable floor settings.</div>'
            : (() => {
                const multiPanel = getNumPanels() > 1;
                const disStyle   = multiPanel ? 'opacity:0.35;pointer-events:none;' : '';
                const mpNote     = multiPanel ? '<div style="font-size:10px;color:#666;padding-bottom:6px;">Multi-panel active — auto-switch and camera floor filter are unavailable.</div>' : '';
                const autoOn     = localStorage.getItem('ow_auto_floor') === 'true';
                const subStyle   = autoOn ? '' : 'opacity:0.4;pointer-events:none;';
                return mpNote
                  + '<div style="display:flex;flex-direction:column;gap:8px;">'
                  + '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;">'
                  + '<input type="checkbox" id="hideFloorLabelChk" ' + (localStorage.getItem('ow_hide_floor_label')==='true' ? 'checked' : '') + '>'
                  + '<span>Hide floor name label on panels</span></label>'
                  + '<div style="' + disStyle + 'display:flex;flex-direction:column;gap:8px;">'
                  + '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;">'
                  + '<input type="checkbox" id="camFloorOnlyChk" ' + (localStorage.getItem('ow_cam_floor_only')==='true' ? 'checked' : '') + (multiPanel ? ' disabled' : '') + '>'
                  + '<span>Show cameras for current floor only</span></label>'
                  + '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;">'
                  + '<input type="checkbox" id="autoFloorChk" ' + (autoOn ? 'checked' : '') + (multiPanel ? ' disabled' : '') + '>'
                  + '<span>Auto-switch floor on motion</span></label>'
                  + '<div style="padding-left:24px;display:flex;flex-direction:column;gap:6px;' + subStyle + '">'
                  + '<div style="display:flex;align-items:center;gap:8px;">'
                  + '<label style="flex:1;font-size:12px;">Default floor</label>'
                  + '<select id="defaultFloorSel" style="background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:4px 8px;color:#fff;font-size:12px;">'
                  + floors.map(f => '<option value="' + f.id + '"' + (localStorage.getItem('ow_default_floor')===f.id?' selected':'') + '>' + escapeHtml(f.name) + '</option>').join('')
                  + '</select></div>'
                  + '<div style="display:flex;align-items:center;gap:8px;">'
                  + '<label style="flex:1;font-size:12px;">Stay on triggered floor (s)</label>'
                  + '<input type="number" id="floorStayChk" min="5" max="600" value="' + (localStorage.getItem('ow_floor_stay_secs')||'30') + '" style="width:60px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:4px 8px;color:#fff;font-size:12px;"></div>'
                  + '<div style="display:flex;align-items:center;gap:8px;">'
                  + '<label style="flex:1;font-size:12px;">Return-to-default cooldown (s)</label>'
                  + '<input type="number" id="floorReturnChk" min="5" max="600" value="' + (localStorage.getItem('ow_floor_return_secs')||'60') + '" style="width:60px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:4px 8px;color:#fff;font-size:12px;"></div>'
                  + '</div></div></div>';
              })()
          }
        </div>

        <div class="settings-section">
          <div class="settings-section-title">Status Panels ${perDeviceBadge}</div>
          <div class="settings-field">
            <label class="settings-checkbox-row">
              <input type="checkbox" id="hideZoneStatusChk" ${localStorage.getItem('ow_hide_zone_status') === 'true' ? 'checked' : ''}>
              Hide the status bar <span style="font-size:11px;color:#777;margin-left:4px;">With its alarms, zones and cameras menu</span>
            </label>
          </div>
        </div>

        ${isAdmin ? `
        <div class="settings-section">
          <div class="settings-section-title">HA Integration <span class="settings-admin-badge">Admin</span></div>
          <div style="font-size:11px;color:#666;line-height:1.6;">
            The HA Overwatch custom component is written to
            <code style="background:rgba(255,255,255,0.05);padding:1px 4px;border-radius:3px;font-size:10px;">/config/custom_components/ha_overwatch/</code>
            automatically on add-on start.<br><br>
            To activate:
            <ol style="margin:6px 0 0 16px;padding:0;">
              <li>Restart Home Assistant</li>
              <li>Go to <b>Settings → Devices &amp; Services → Add Integration</b></li>
              <li>Search for <b>HA Overwatch</b> and follow the steps</li>
            </ol>
            <br>
            Entities created: <code style="font-size:10px;">switch.overwatch_*</code> and <code style="font-size:10px;">binary_sensor.overwatch_*</code>
          </div>
        </div>` : ''}

      </div>

`;
}

/* ── Alarm tab ── */
function settingsAlarmTabHtml(c) {
  const { isAdmin, adminBox } = c;
  return `      <!-- ══ ALARM TAB ════════════════════════════════════════════ -->
      <div class="settings-tab-panel" data-panel="alarm">
        <div class="settings-section-title">ALARM CONFIGURATION <span class="settings-admin-badge">ADMIN ONLY</span></div>
        ${adminBox}
        <div class="settings-section" ${!isAdmin ? 'style="opacity:0.45;pointer-events:none;"' : ''}>
          <div class="settings-field">
            <label>Alarm Panel Entity</label>
            ${isAdmin ? `
            <div class="entity-search-wrap" style="position:relative;">
              <input type="text" id="cfgAlarmEntity" value="${escapeHtml(uiConfig.alarm_entity || '')}"
                placeholder="alarm_control_panel.home_alarm" autocomplete="off">
              <div class="entity-search-results" id="alarmEntityResults" style="display:none;"></div>
            </div>
            <div style="font-size:11px;color:#777;margin-top:3px;">Supports alarm_control_panel, input_boolean, switch, etc.</div>
            ` : `<div class="settings-readonly">${escapeHtml(uiConfig.alarm_entity || '—')}${
              uiConfig.alarm_entity && haStates[uiConfig.alarm_entity]?.attributes?.friendly_name
                ? `<span style="color:#666;font-size:11px;display:block;margin-top:2px;">${escapeHtml(haStates[uiConfig.alarm_entity].attributes.friendly_name)}</span>`
                : ''
            }</div>`}
          </div>
          <div class="settings-field">
            <label style="display:flex;align-items:center;gap:8px;">
              <input type="checkbox" id="cfgAlarmInverted" ${uiConfig.alarm_entity_inverted ? 'checked' : ''}
                ${!isAdmin ? 'disabled' : ''} style="width:16px;height:16px;accent-color:#ffcc00;">
              <span>Invert alarm entity (OFF = Armed)</span>
            </label>
          </div>
          <div class="settings-field">
            <label>Label when armed</label>
            ${isAdmin
              ? `<input type="text" id="cfgLabelArmed" value="${escapeHtml(uiConfig.alarm_label_armed || 'Armed')}" style="max-width:160px;">`
              : `<div class="settings-readonly">${escapeHtml(uiConfig.alarm_label_armed || 'Armed')}</div>`}
          </div>
          <div class="settings-field">
            <label>Label when disarmed</label>
            ${isAdmin
              ? `<input type="text" id="cfgLabelDisarmed" value="${escapeHtml(uiConfig.alarm_label_disarmed || 'Disarmed')}" style="max-width:160px;">`
              : `<div class="settings-readonly">${escapeHtml(uiConfig.alarm_label_disarmed || 'Disarmed')}</div>`}
          </div>
          ${isAdmin ? `
          <button class="settings-btn" id="settingsSaveAlarmBtn">Save Alarm Settings</button>
          <div id="alarmSaveStatus" style="font-size:11px;color:#888;margin-top:6px;text-align:center;"></div>` : ''}
        </div>
${settingsPinsHtml(c)}
      </div>

`;
}

/* ── Zones tab ── */
function settingsZonesTabHtml(c) {
  const { isAdmin, eff, perDeviceBadge } = c;
  return `      <!-- ══ ZONES TAB ════════════════════════════════════════════ -->
      <div class="settings-tab-panel" data-panel="zones">

        <div class="settings-section">
          <div class="settings-section-title">Zone Toggle Source ${perDeviceBadge}</div>
          <div class="settings-toggle-row">
            <button class="settings-toggle ${localStorage.getItem('ow_zone_source') !== 'device' ? 'active' : ''}" data-zonesource="server">HA defaults (server)</button>
            <button class="settings-toggle ${localStorage.getItem('ow_zone_source') === 'device' ? 'active' : ''}" data-zonesource="device">Per device (this browser)</button>
          </div>
          <div style="font-size:11px;color:#777;margin-top:4px;"><b>HA defaults:</b> zone toggles reflect HA switch state. Locked on remote browsers (no WebSocket).<br><b>Per device:</b> each browser stores its own zone on/off state independently of HA.</div>
        </div>

        <div class="settings-section">
          <div class="settings-section-title">Floorplan Behaviour ${perDeviceBadge}</div>
          <div style="font-size:11px;color:#666;margin-bottom:4px;">Saved per device. Admin sets the default via ui.yaml; browser overrides locally.</div>
          <div class="settings-field">
            <label>Zone fade-out (seconds)</label>
            <input type="number" id="cfgFadeDuration" value="${eff('ow_fade_duration','zone_fade_duration','3')}"
              min="0" max="30" step="0.5" style="width:80px;background:#0a0a0a;border:1px solid #2a2a2a;border-radius:8px;color:#fff;padding:6px 8px;font-size:13px;outline:none;">
            <div style="font-size:11px;color:#777;margin-top:3px;">How long a zone fades out after trigger clears. 0 = instant.</div>
          </div>
          <div class="settings-field">
            <label>Flash behaviour when triggered</label>
            <div class="settings-toggle-row">
              <button class="settings-toggle ${eff('ow_flash_mode','zone_flash_mode','zone') === 'zone'  ? 'active' : ''}" data-flash="zone">Zone only</button>
              <button class="settings-toggle ${eff('ow_flash_mode','zone_flash_mode','zone') === 'group' ? 'active' : ''}" data-flash="group">Whole group</button>
            </div>
            <div style="font-size:11px;color:#777;margin-top:4px;"><b>Zone only:</b> just the triggered zone flashes.<br><b>Whole group:</b> all zones in the group flash.</div>
          </div>
          <div class="settings-field" style="margin-top:10px;">
            <label>Disarmed zone behaviour</label>
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:6px;">
              <input type="checkbox" id="hideDisarmedFlashChk" ${localStorage.getItem('ow_hide_disarmed_flash') === 'true' ? 'checked' : ''}>
              Hide flashing on disarmed zones with active sensors
            </label>
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:6px;">
              <input type="checkbox" id="smokeCoAlwaysArmedChk" ${localStorage.getItem('ow_smoke_co_always_armed') === 'true' ? 'checked' : ''}>
              Treat Smoke &amp; CO as always armed
              <span style="font-size:11px;color:#777;margin-left:2px;">(use armed colours even when disarmed)</span>
            </label>
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:6px;">
              <input type="checkbox" id="hideDoorAlertDisarmedChk" ${localStorage.getItem('ow_hide_door_alert_disarmed') === 'true' ? 'checked' : ''}>
              Suppress open door/window alerts for disarmed zones
              <span style="font-size:11px;color:#777;margin-left:2px;">(no animation when zone is disarmed)</span>
            </label>
          </div>
          <div class="settings-field">
            <label>Map icons</label>
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:6px;">
              <input type="checkbox" id="hideLightsChk" ${localStorage.getItem('ow_hide_lights') === 'true' ? 'checked' : ''}>
              Hide light icons on map
            </label>
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:4px;">
              <input type="checkbox" id="hideSirensChk" ${localStorage.getItem('ow_hide_sirens') === 'true' ? 'checked' : ''}>
              Hide siren icons on map
            </label>
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:4px;">
              <input type="checkbox" id="hideCamPinsChk" ${localStorage.getItem('ow_hide_cam_pins') === 'true' ? 'checked' : ''}>
              Hide camera icons on map
            </label>
            <div style="margin-top:10px;border-top:1px solid rgba(255,255,255,0.06);padding-top:8px;">
              <label style="font-size:12px;color:#aaa;display:block;margin-bottom:4px;">Zone detail popup</label>
              <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
                <input type="checkbox" id="zonePopupThumbsChk" ${localStorage.getItem('ow_zone_popup_thumbs') === 'true' ? 'checked' : ''}>
                Show camera thumbnails in zone panel
              </label>
            </div>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-section-title" id="zoneColourToggle"
            style="cursor:pointer;user-select:none;display:flex;align-items:center;justify-content:space-between;">
            <span>Zone Colours ${perDeviceBadge}</span>
            <span id="zoneColourChevron" style="font-size:10px;color:#666;transition:transform 0.2s;">▼</span>
          </div>
          <div id="zoneColourBody" style="display:none;">
          <div style="font-size:11px;color:#666;margin-bottom:6px;">Admin sets server defaults. Browser saves locally and overrides them per device.</div>
          <div class="settings-section-title" style="font-size:10px;margin-top:4px;">Armed</div>
          <div class="settings-color-grid">
            <div class="settings-color-item"><label>Person</label><input type="color" id="cfgColOnPerson" value="${eff('ow_color_on_person','color_on_person','#ff3b30')}"></div>
            <div class="settings-color-item"><label>Motion</label><input type="color" id="cfgColOnMotion" value="${eff('ow_color_on_motion','color_on_motion','#ff9500')}"></div>
            <div class="settings-color-item"><label>Door</label><input type="color" id="cfgColOnDoor" value="${eff('ow_color_on_door','color_on_door','#ff6b35')}"></div>
            <div class="settings-color-item"><label>Window</label><input type="color" id="cfgColOnWindow" value="${eff('ow_color_on_window','color_on_window','#ff9f0a')}"></div>
            <div class="settings-color-item"><label>Animal</label><input type="color" id="cfgColOnAnimal" value="${eff('ow_color_on_animal','color_on_animal','#ff6b00')}"></div>
            <div class="settings-color-item"><label>Vehicle</label><input type="color" id="cfgColOnVehicle" value="${eff('ow_color_on_vehicle','color_on_vehicle','#ff3b80')}"></div>
            <div class="settings-color-item"><label>Smoke</label><input type="color" id="cfgColOnSmoke" value="${eff('ow_color_on_smoke','color_on_smoke','#ff2d55')}"></div>
            <div class="settings-color-item"><label>CO/Gas</label><input type="color" id="cfgColOnCo" value="${eff('ow_color_on_co','color_on_co','#bf5af2')}"></div>
          </div>
          <div class="settings-section-title" style="font-size:10px;margin-top:10px;">Disarmed</div>
          <div class="settings-color-grid">
            <div class="settings-color-item"><label>Person</label><input type="color" id="cfgColOffPerson" value="${eff('ow_color_off_person','color_off_person','#4cd964')}"></div>
            <div class="settings-color-item"><label>Motion</label><input type="color" id="cfgColOffMotion" value="${eff('ow_color_off_motion','color_off_motion','#5ac8fa')}"></div>
            <div class="settings-color-item"><label>Door</label><input type="color" id="cfgColOffDoor" value="${eff('ow_color_off_door','color_off_door','#ffcc00')}"></div>
            <div class="settings-color-item"><label>Window</label><input type="color" id="cfgColOffWindow" value="${eff('ow_color_off_window','color_off_window','#ffcc00')}"></div>
            <div class="settings-color-item"><label>Animal</label><input type="color" id="cfgColOffAnimal" value="${eff('ow_color_off_animal','color_off_animal','#aad400')}"></div>
            <div class="settings-color-item"><label>Vehicle</label><input type="color" id="cfgColOffVehicle" value="${eff('ow_color_off_vehicle','color_off_vehicle','#00c7be')}"></div>
            <div class="settings-color-item"><label>Smoke</label><input type="color" id="cfgColOffSmoke" value="${eff('ow_color_off_smoke','color_off_smoke','#ff6b6b')}"></div>
            <div class="settings-color-item"><label>CO/Gas</label><input type="color" id="cfgColOffCo" value="${eff('ow_color_off_co','color_off_co','#cc73f8')}"></div>
          </div>
          ${isAdmin ? `<div style="font-size:10px;color:#444;margin-top:4px;">Admin: <a href="#" id="settingsSaveColoursYamlLink" style="color:#666;">Save as server default</a></div>` : `
          <div style="margin-top:8px;">
            <button id="resetColoursBtn" style="background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.12);color:#888;border-radius:6px;padding:4px 10px;cursor:pointer;font-size:11px;">Reset to server defaults</button>
            <span id="resetColoursStatus" style="font-size:10px;color:#555;margin-left:6px;"></span>
          </div>`}
          </div><!-- /zoneColourBody -->
        </div>
${settingsDeviceChangesHtml(c)}
      </div>

`;
}

/* ── Cameras tab ── */
function settingsCamerasTabHtml(c) {
  const { isAdmin, eff, camPrefMode, perDeviceBadge } = c;
  return `      <!-- ══ CAMERAS TAB ══════════════════════════════════════════ -->
      <div class="settings-tab-panel" data-panel="cameras">

        <div class="settings-section">
          <div class="settings-section-title">Camera Toggle Source ${perDeviceBadge}</div>
          <div class="settings-field">
            <label>Camera visibility controlled by</label>
            <div class="settings-toggle-row">
              <button class="settings-toggle ${localStorage.getItem('ow_cam_source') !== 'device' ? 'active' : ''}" data-camsource="server">Server defaults (HA entities)</button>
              <button class="settings-toggle ${localStorage.getItem('ow_cam_source') === 'device' ? 'active' : ''}" data-camsource="device">Per device (this browser)</button>
            </div>
            <div style="font-size:11px;color:#777;margin-top:4px;">
              <b>Server defaults:</b> camera visibility follows HA entity states — consistent across all browsers and controllable via HA automations.<br>
              <b>Per device:</b> this browser uses its own camera toggle settings, ignoring HA entity state.
            </div>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-section-title">Display ${perDeviceBadge}</div>
          <div class="settings-field">
            <label>Camera view</label>
            <div class="settings-toggle-row">
              <button class="settings-toggle ${camPrefMode === 'snapshot' ? 'active' : ''}" data-cammode="snapshot">Snapshot</button>
              <button class="settings-toggle ${camPrefMode === 'live' ? 'active' : ''}" data-cammode="live">Live</button>
            </div>
            <div style="font-size:11px;color:#777;margin-top:4px;"><b>Live:</b> grid tiles, pop-up and full screen play video through Home Assistant. A camera that cannot stream shows snapshots.<br><b>Snapshot:</b> still images refreshed every few seconds. Lighter, for old tablets.</div>
          </div>
          <div class="settings-field" id="hideCamLabelsField" style="margin-top:6px;">
            <label style="display:flex;align-items:center;gap:10px;cursor:pointer;">
              <input type="checkbox" id="cfgHideCamLabels" ${eff('ow_hide_cam_labels','cam_hide_labels','false') === 'true' ? 'checked' : ''}
                style="width:16px;height:16px;accent-color:#0096ff;cursor:pointer;">
              <span>Hide camera name labels on tiles</span>
            </label>
          </div>
          <div class="settings-field" style="margin-top:6px;">
            <label style="display:flex;align-items:center;gap:10px;cursor:pointer;">
              <input type="checkbox" id="cfgCamDiag" ${localStorage.getItem('ow_cam_diag') === 'true' ? 'checked' : ''}
                style="width:16px;height:16px;accent-color:#0096ff;cursor:pointer;">
              <span>Show stream diagnostics on camera views (this device)</span>
            </label>
            <div style="font-size:11px;color:#777;margin-top:4px;">One line per view: connection (h2 or http/1.1), picture size, segment load time / length and wait before the first byte, seconds buffered, dropped frames, distance from live, stalls. Tiles on snapshots show why.</div>
          </div>
          <div class="settings-field" style="margin-top:6px;">
            <label>Live tiles on this device</label>
            <select id="cfgCamMaxLive" style="background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:4px 8px;color:#fff;">
              ${[0,1,2,3,4,6,8].map(n => `<option value="${n}" ${String(parseInt(localStorage.getItem('ow_cam_max_live') || '0', 10) || 0) === String(n) ? 'selected' : ''}>${n === 0 ? 'All' : n}</option>`).join('')}
            </select>
            <div style="font-size:11px;color:#777;margin-top:4px;">With Live on, only the first tiles in the grid play video; the rest show snapshots. Lower it on a tablet that buffers or falls behind.</div>
          </div>
          <div class="settings-field" style="margin-top:6px;">
            <label>Camera order on this device</label>
            <select id="cfgCamOrder" style="background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:4px 8px;color:#fff;">
              ${[['earliest_first', 'Detection time, earliest first'], ['recent_first', 'Detection time, latest first'], ['zone_detection', 'By zone, first detection first'], ['zone_preference', 'By zone, Camera order numbers first']]
                .map(([v, t]) => `<option value="${v}" ${window.OW_CamInternal?.camOrderMode?.() === v ? 'selected' : ''}>${t}</option>`).join('')}
            </select>
            <div style="font-size:11px;color:#777;margin-top:4px;">Pinned cameras always come first. "By zone" keeps cameras of the same floor, zone group and zone together and lines them up by the Camera order numbers set in the Zone Editor (lower is further left). With "Camera order numbers first" those numbers also decide between groups, so a detection never moves a group; detection time only breaks ties.</div>
          </div>
          <div class="settings-field" style="margin-top:6px;">
            <label style="display:flex;align-items:center;gap:10px;cursor:pointer;">
              <input type="checkbox" id="cfgCamEqualGrid" ${localStorage.getItem('ow_cam_equal_grid') === 'true' ? 'checked' : ''}
                style="width:16px;height:16px;accent-color:#0096ff;cursor:pointer;">
              <span>Equal size camera tiles (off: tiles follow each camera's shape)</span>
            </label>
          </div>
          <div class="settings-field" style="margin-top:6px;">
            <label style="display:flex;align-items:center;gap:10px;cursor:pointer;">
              <input type="checkbox" id="cfgAlwaysHighRes" ${localStorage.getItem('ow_cam_always_high_res') === 'true' ? 'checked' : ''}
                style="width:16px;height:16px;accent-color:#0096ff;cursor:pointer;">
              <span>Always use high resolution (ignore low-res assignments)</span>
            </label>
          </div>
          <div class="settings-field" style="margin-top:6px;">
            <label style="display:flex;align-items:center;gap:10px;cursor:pointer;">
              <input type="checkbox" id="cfgHideDisarmedCams" ${localStorage.getItem('ow_hide_disarmed_cams') === 'true' ? 'checked' : ''}
                style="width:16px;height:16px;accent-color:#0096ff;cursor:pointer;">
              <span>Hide cameras from disarmed zones in camera panel</span>
            </label>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-section-title">Performance ${perDeviceBadge}</div>
          <div style="font-size:11px;color:#666;margin-bottom:6px;">Admin sets the default. Browser overrides locally without changing server config.</div>
          <div class="settings-field">
            <label>Snapshot refresh interval (seconds)</label>
            <input type="number" id="cfgSnapInterval" value="${eff('ow_snap_interval','cam_snapshot_interval','2')}"
              min="1" max="30" style="width:70px;background:#0a0a0a;border:1px solid #2a2a2a;border-radius:8px;color:#fff;padding:6px 8px;font-size:13px;outline:none;">
          </div>
          <div class="settings-field">
            <label>Camera cooldown after zone clears (seconds)</label>
            <input type="number" id="cfgCamCooldown" value="${eff('ow_cam_cooldown','cam_cooldown','30')}"
              min="0" max="300" style="width:70px;background:#0a0a0a;border:1px solid #2a2a2a;border-radius:8px;color:#fff;padding:6px 8px;font-size:13px;outline:none;">
          </div>
          ${isAdmin ? `
          <div style="font-size:10px;color:#444;margin-top:6px;">Admin: <a href="#" id="settingsSavePerfYamlLink" style="color:#666;">Save as server default</a></div>` : ''}
        </div>

      </div>

`;
}
