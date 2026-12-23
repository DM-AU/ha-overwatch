/* HA Overwatch: zone editor, part 2 of 4. Markup: the zone list (left) and the right panel for a
 * zone, a group or a pin. Each function returns an HTML string. See README.md in this folder. */

/* ── Left panel: zone list with group headers ── */
function zedZoneListHtml() {
  // Only show zones on the active floor
  const curFloorId = activeFloorId;
  const firstFloor = !curFloorId || floors.length === 0 || floors[0]?.id === curFloorId;
  const floorZones = floors.length > 1
    ? zones.filter(z => z.floor_id === curFloorId || (!z.floor_id && firstFloor))
    : zones;

  const sortedGroups = [...groups].sort((a, b) => (a.name||"").localeCompare(b.name||""));
  const groupedZoneIds = new Set(groups.flatMap(g => g.zone_ids || []));
  const ungroupedZones = floorZones.filter(z => !groupedZoneIds.has(z.id))
    .sort((a, b) => (a.name||a.id).localeCompare(b.name||b.id));
  let html = "";

  sortedGroups.forEach(g => {
    // Skip groups with no members on current floor
    const hasFloorMembers = (g.zone_ids || []).some(id => floorZones.find(z => z.id === id));
    // Always show selected group or groups with no members yet (newly created)
    if (floors.length > 1 && !hasFloorMembers && g.id !== selectedGroupId && (g.zone_ids || []).length > 0) return;
    const gSel = g.id === selectedGroupId;
    const gState = getGroupState(g);
    const gHex    = g.colorHex || "#ff3b30";
    const gColour = gState.anyTriggered ? "#ff3b30" : gState.anyArmed ? gHex : gHex;
    const gOpacity = gState.anyArmed ? 1 : 0.35;
    const gFlash  = gState.anyTriggered;
    const storageKey = `zedGroup_${g.id}`;
    const collapsed  = localStorage.getItem(storageKey) !== "expanded";
    html += `
        <div class="zed-group-header ${gSel ? 'selected' : ''}" data-group-id="${g.id}" data-storage-key="${storageKey}">
          <div class="zone-list-dot${gFlash ? ' flashing' : ''}" style="background:${gColour};opacity:${gOpacity};width:6px;height:6px;flex-shrink:0;"></div>
          <span style="flex:1;font-size:var(--text-note);font-weight:600;color:#999;">${escapeHtml(g.name || g.id)}</span>
          <span class="zed-chevron" style="font-size:var(--text-note);color:#a9adb2;transition:transform 0.2s;display:inline-block;transform:rotate(${collapsed ? '-90' : '0'}deg);">▾</span>
        </div>
        <div class="zed-group-members" data-group-id="${g.id}" style="${collapsed ? 'display:none;' : ''}">`;
    const memberZones = (g.zone_ids || [])
      .map(id => floorZones.find(zz => zz.id === id))
      .filter(Boolean)
      .sort((a, b) => (a.name||a.id).localeCompare(b.name||b.id));
    memberZones.forEach(z => { html += zedZoneItemHtml(z, true); });
    html += `</div>`;
  });

  if (ungroupedZones.length > 0) {
    html += `<div class="zed-group-header" style="cursor:default;">
        <div style="width:6px;height:6px;flex-shrink:0;background:transparent;"></div>
        <span style="flex:1;font-size:var(--text-note);font-weight:600;color:#a9adb2;">Ungrouped</span>
      </div>`;
    ungroupedZones.forEach(z => { html += zedZoneItemHtml(z, false); });
  }
  return html || `<div style="color:#a9adb2;font-size:var(--text-note);padding:8px;">No zones yet.</div>`;
}

function zedZoneItemHtml(z, indented) {
  const state = getZoneState(z);
  const isOff = getZoneState(z) === "disabled";
  const activeEntity = zoneActiveTriggerEntity(z);
  const dotColour = isOff ? "#444" :
    state === "triggered" ? resolveColour(entityTypeColour(detectEntityType(activeEntity || (z.sensors||[])[0] || "door"))) :
    state === "fault" ? "#ff9500" : (z.colorHex || "#0096ff");
  const sel = z.id === selectedZoneId;
  return `<div class="zones-list-item ${sel ? 'selected' : ''}" data-zone-id="${z.id}" style="${indented ? 'padding-left:20px;' : ''}">
      <div class="zone-list-dot" style="background:${dotColour};opacity:${isOff ? 0.4 : 1};"></div>
      <span style="flex:1;opacity:${isOff ? 0.5 : 1};font-size:var(--text-small);">${escapeHtml(z.name || z.id)}</span>
      ${z.hidden ? `<span style="font-size:var(--text-note);color:#a9adb2;">hidden</span>` : state === "triggered" ? `<span style="font-size:var(--text-note);color:#ff3b30;">⚠</span>` : `<span style="font-size:var(--text-note);color:#a9adb2;">${(z.points||[]).length}pt</span>`}
    </div>`;
}

/* Camera grid order number for a zone or group (#109): lower shows further left. */
function zedGridOrderRow(id, value, what) {
  const v = (value === '' || value == null || !Number.isFinite(Number(value))) ? '' : String(Number(value));
  return `<div class="zones-editor-row" style="align-items:center;gap:8px;">
            <label style="flex:0 0 auto;" for="${id}">Camera order</label>
            <input type="number" id="${id}" step="1" value="${v}" placeholder="—" inputmode="numeric"
              title="Where this ${what}'s cameras go in the camera grid when cameras are arranged by zone: lower is further left. Numbers may repeat; empty goes last."
              style="width:64px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:5px 8px;color:#fff;font-size:var(--text-small);">
            <span style="font-size:var(--text-note);color:#a9adb2;">lower = further left</span>
          </div>`;
}

/* ── Right panel for a light, siren, camera or door pin ── */
function zedPinPanelHtml() {
  const pin = activePinType === 'light'   ? lights.find(p => p.id === activePinId)
            : activePinType === 'siren'   ? sirens.find(p => p.id === activePinId)
            : activePinType === 'camera'  ? cameraPins.find(p => p.id === activePinId)
            : activePinType === 'door'    ? doorPins.find(p => p.id === activePinId)
            : null;
  if (!pin) return '';

  const isLight  = activePinType === 'light';
  const isCamera = activePinType === 'camera';
  const isDoor   = activePinType === 'door';
  const label    = isLight ? 'Light' : isCamera ? 'Camera' : isDoor ? 'Door' : 'Siren';
  const icon     = isLight ? '💡'   : isCamera ? '📷'     : isDoor ? '🚪'   : '🔊';

  return `
      <div class="zed-right-content">
        <div class="zones-editor-section-title">${icon} ${label}</div>
        <div class="zones-editor-row">
          <label>Name</label>
          <input id="pinNameInput" class="zones-editor-input" value="${escapeHtml(pin.name || '')}" placeholder="Name">
        </div>
        ${isDoor ? `
        <div class="zones-editor-row">
          <label>Sensor entity</label>
          <div style="position:relative;flex:1;">
            <input id="pinEntityInput" class="zones-editor-input" value="${escapeHtml(pin.sensor_entity || '')}"
              placeholder="binary_sensor.door_contact" autocomplete="off" style="width:100%;">
            <div id="pinEntityResults" style="display:none;position:absolute;top:100%;left:0;right:0;background:#1a1a1a;border:1px solid rgba(255,255,255,0.15);border-radius:6px;z-index:100;max-height:160px;overflow-y:auto;"></div>
          </div>
        </div>
        <div class="zones-editor-row">
          <label>Control entity</label>
          <div style="position:relative;flex:1;">
            <input id="pinControlEntityInput" class="zones-editor-input" value="${escapeHtml(pin.control_entity || '')}"
              placeholder="lock.* or switch.* (optional)" autocomplete="off" style="width:100%;">
            <div id="pinCtrlResults" style="display:none;position:absolute;top:100%;left:0;right:0;background:#1a1a1a;border:1px solid rgba(255,255,255,0.15);border-radius:6px;z-index:100;max-height:160px;overflow-y:auto;"></div>
          </div>
        </div>

        <div style="position:relative;margin-top:6px;">
          <div style="display:flex;align-items:center;gap:8px;">
            <label style="font-size:var(--text-small);color:#aaa;flex:1;display:flex;align-items:center;gap:8px;">
              <input type="checkbox" id="pinControlCountsChk" ${pin.control_counts_as_trigger ? 'checked' : ''} style="accent-color:#0096ff;">
              <span>Count control entity as triggered</span>
            </label>
            <button id="pinControlTriggerCog" title="Trigger settings" style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:#888;border-radius:7px;padding:4px 8px;cursor:pointer;font-size:var(--text-small);line-height:1;">⚙</button>
          </div>
          <div id="pinControlTriggerPopover" style="display:none;position:absolute;right:0;top:100%;margin-top:6px;background:rgba(14,14,14,0.98);border:1px solid rgba(255,255,255,0.12);border-radius:10px;box-shadow:0 10px 32px rgba(0,0,0,0.65);padding:10px 12px;z-index:120;min-width:220px;">
            <div style="font-size:var(--text-note);color:#a9adb2;margin-bottom:6px;">Trigger when control state is…</div>
            <select id="pinControlTriggerSelect" style="width:100%;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:7px 8px;color:#ddd;font-size:var(--text-small);">
              <option value="">Auto</option>
              <option value="unlocked">unlocked</option>
              <option value="open">open</option>
              <option value="on">on</option>
            </select>
            <div style="font-size:var(--text-note);color:#a9adb2;margin-top:6px;line-height:1.25;">Auto infers: lock→unlocked, cover→open, switch→on. Unknown domains do nothing unless overridden.</div>
          </div>
        </div>

        <div style="margin-top:10px;">
          <label style="font-size:var(--text-small);color:#aaa;">Linked zones</label>
          <input id="pinZonesSearchInput" type="text" value="" placeholder="Search zones…" autocomplete="off"
            style="box-sizing:border-box;width:100%;margin-top:6px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:6px 8px;color:#ccc;font-size:var(--text-small);outline:none;">
          <div id="pinZonesList" style="margin-top:6px;border:1px solid rgba(255,255,255,0.10);border-radius:10px;padding:6px 8px;max-height:160px;overflow:auto;"></div>
          <div style="font-size:var(--text-note);color:#a9adb2;margin-top:3px;">Checked zones float to the top. List is alphabetical.</div>
        </div>

        <div style="margin-top:10px;">
          <label style="font-size:var(--text-small);color:#aaa;">Door type</label>
          <div style="display:flex;gap:6px;margin-top:4px;flex-wrap:wrap;">
            <button id="doorTypeSingle"  class="settings-toggle ${(pin.doorType||'single')==='single' ?'active':''}" style="flex:1;font-size:var(--text-note);min-width:60px;">Single</button>
            <button id="doorTypeDouble"  class="settings-toggle ${pin.doorType==='double' ?'active':''}" style="flex:1;font-size:var(--text-note);min-width:60px;">Double</button>
            <button id="doorTypeSliding" class="settings-toggle ${pin.doorType==='sliding'?'active':''}" style="flex:1;font-size:var(--text-note);min-width:60px;">Sliding</button>
          </div>
        </div>
        <div style="margin-top:8px;${(pin.doorType==='double'||pin.doorType==='sliding')?'display:none;':''}" id="doorHandRow">
          <label style="font-size:var(--text-small);color:#aaa;">Hinge side</label>
          <div style="display:flex;gap:6px;margin-top:4px;">
            <button id="doorHandLeft"  class="settings-toggle ${(pin.doorHand||'left')==='left' ?'active':''}" style="flex:1;font-size:var(--text-note);">Left</button>
            <button id="doorHandRight" class="settings-toggle ${pin.doorHand==='right'?'active':''}" style="flex:1;font-size:var(--text-note);">Right</button>
          </div>
        </div>
        <div style="margin-top:8px;">
          <label style="font-size:var(--text-small);color:#aaa;">Width <span id="pinSizeWVal" style="color:#64b4ff;font-weight:600;">${pin.sizeW||20}</span></label>
          <input id="pinSizeWInput" type="range" min="4" max="100" step="1" value="${pin.sizeW||20}"
            style="width:100%;accent-color:#64b4ff;margin-top:4px;display:block;">
          <div style="font-size:var(--text-note);color:#a9adb2;margin-top:1px;">Door opening width on map</div>
        </div>
        <div style="margin-top:6px;">
          <label style="font-size:var(--text-small);color:#aaa;">Height <span id="pinSizeDVal" style="color:#64b4ff;font-weight:600;">${pin.sizeH||4}</span></label>
          <input id="pinSizeDInput" type="range" min="1" max="30" step="1" value="${pin.sizeH||4}"
            style="width:100%;accent-color:#64b4ff;margin-top:4px;display:block;">
          <div style="font-size:var(--text-note);color:#a9adb2;margin-top:1px;">Frame/wall thickness on map</div>
        </div>
        <div style="margin-top:6px;">
          <label style="font-size:var(--text-small);color:#aaa;">Aura radius <span id="pinAuraRadVal" style="color:#ff6b6b;font-weight:600;">${pin.auraRadius||3}</span></label>
          <input id="pinAuraRadInput" type="range" min="1" max="10" step="1" value="${pin.auraRadius||3}"
            style="width:100%;accent-color:#ff6b6b;margin-top:4px;display:block;">
          <div style="font-size:var(--text-note);color:#a9adb2;margin-top:1px;">Open door aura size</div>
        </div>
        <div style="margin-top:8px;">
          <label style="font-size:var(--text-small);color:#aaa;">Rotation <span id="pinRotationVal" style="color:#64b4ff;font-weight:600;">${pin.rotation || 0}°</span></label>
          <input id="pinRotationInput" type="range" min="0" max="359" step="1" value="${pin.rotation || 0}"
            style="width:100%;accent-color:#64b4ff;margin-top:4px;display:block;">
          <div style="font-size:var(--text-note);color:#a9adb2;margin-top:2px;">Rotate to align with wall</div>
        </div>` : `
        <div class="zones-editor-row">
          <label>Entity</label>
          <input id="pinEntityInput" class="zones-editor-input" value="${escapeHtml(pin.entity_id || '')}"
            placeholder="${isLight ? 'light.* or switch.*' : isCamera ? 'camera.*' : 'switch.* or siren.*'}" autocomplete="off">
        </div>`}
        ${isLight ? `
        <div style="margin-top:12px;border-top:1px solid rgba(255,255,255,0.06);padding-top:10px;">
          <label style="font-size:var(--text-small);color:#aaa;">Range <span id="pinRadiusVal" style="color:#ffcc44;font-weight:600;">${pin.radius || 3}</span></label>
          <input id="pinRadiusInput" type="range" min="1" max="10" step="1" value="${pin.radius || 3}"
            style="width:100%;accent-color:#ffcc44;margin-top:4px;display:block;">
          <div style="font-size:var(--text-note);color:#a9adb2;margin-top:2px;">Distance glow extends from icon</div>
        </div>
        <div style="margin-top:12px;">
          <label style="font-size:var(--text-small);color:#aaa;">Direction <span id="pinDirVal" style="color:#ffcc44;font-weight:600;">${pin.direction !== null && pin.direction !== undefined && pin.direction !== '' ? pin.direction + '°' : 'none'}</span></label>
          <input id="pinDirectionInput" type="range" min="-1" max="359" step="1" value="${pin.direction !== null && pin.direction !== undefined && pin.direction !== '' ? pin.direction : -1}"
            style="width:100%;accent-color:#ffcc44;margin-top:4px;display:block;">
          <div style="font-size:var(--text-note);color:#a9adb2;margin-top:2px;">Slide fully left for omnidirectional glow</div>
        </div>
        <div id="pinSpreadRow" style="margin-top:12px;${(pin.direction !== null && pin.direction !== undefined && pin.direction !== '') ? '' : 'display:none;'}">
          <label style="font-size:var(--text-small);color:#aaa;">Spread <span id="pinSpreadVal" style="color:#ffcc44;font-weight:600;">${pin.spread || 35}°</span></label>
          <input id="pinSpreadInput" type="range" min="5" max="90" step="5" value="${pin.spread || 35}"
            style="width:100%;accent-color:#ffcc44;margin-top:4px;display:block;">
          <div style="font-size:var(--text-note);color:#a9adb2;margin-top:2px;">Cone half-angle — narrow for spotlight, wide for flood</div>
        </div>
        ` : ''}
        <div class="zones-editor-row" style="margin-top:4px;">
          <label style="color:#a9adb2;font-size:var(--text-note);">Position</label>
          <span style="font-size:var(--text-note);color:#a9adb2;">${Math.round(pin.x)}, ${Math.round(pin.y)}</span>
        </div>
        ${isLight ? `
        <div style="margin-top:10px;border-top:1px solid rgba(255,255,255,0.06);padding-top:8px;">
          <label style="font-size:var(--text-small);color:#aaa;">Tap action</label>
          <div style="display:flex;gap:6px;margin-top:4px;">
            <button id="pinTapThis" class="settings-toggle ${!pin.tapAll && !pin.tapAllSirens ? 'active' : ''}" style="flex:1;font-size:var(--text-note);">This light</button>
            <button id="pinTapAll"  class="settings-toggle ${pin.tapAll ? 'active' : ''}" style="flex:1;font-size:var(--text-note);">All zone lights</button>
          </div>
        </div>` : isCamera ? `
        <div style="margin-top:10px;border-top:1px solid rgba(255,255,255,0.06);padding-top:8px;">
          <div style="font-size:var(--text-note);color:#a9adb2;">Tap opens full-screen camera view.</div>
        </div>` : isDoor ? `
        <div style="margin-top:10px;border-top:1px solid rgba(255,255,255,0.06);padding-top:8px;">
          <div style="font-size:var(--text-note);color:#a9adb2;">Tap will show a confirmation before toggling the control entity.</div>
        </div>` : `
        <div style="margin-top:10px;border-top:1px solid rgba(255,255,255,0.06);padding-top:8px;">
          <label style="font-size:var(--text-small);color:#aaa;">Tap action</label>
          <div style="display:flex;gap:6px;margin-top:4px;flex-wrap:wrap;">
            <button id="pinTapThis"       class="settings-toggle ${!pin.tapZone && !pin.tapAll ? 'active' : ''}" style="flex:1;font-size:var(--text-note);min-width:80px;">This siren</button>
            <button id="pinTapZone"       class="settings-toggle ${pin.tapZone ? 'active' : ''}"                 style="flex:1;font-size:var(--text-note);min-width:80px;">Zone sirens</button>
            <button id="pinTapAllSirens"  class="settings-toggle ${pin.tapAll  ? 'active' : ''}"                 style="flex:1;font-size:var(--text-note);min-width:80px;">All sirens</button>
          </div>
        </div>
        <div style="margin-top:10px;">
          <label style="font-size:var(--text-small);color:#aaa;">Aura radius <span id="pinRadiusVal" style="color:#ff6666;font-weight:600;">${pin.radius || 4}</span></label>
          <input id="pinRadiusInput" type="range" min="1" max="10" step="1" value="${pin.radius || 4}"
            style="width:100%;accent-color:#ff6666;margin-top:4px;display:block;">
          <div style="font-size:var(--text-note);color:#a9adb2;margin-top:2px;">Pulsing ring size when active</div>
        </div>`}
        <button id="pinDoneBtn" style="margin-top:10px;background:rgba(0,150,255,0.15);border:1px solid rgba(0,150,255,0.4);color:#0096ff;border-radius:8px;padding:6px 12px;cursor:pointer;width:100%;font-size:var(--text-small);">Done</button>
        <button id="pinDeleteBtn" style="margin-top:6px;background:rgba(255,59,48,0.15);border:1px solid rgba(255,59,48,0.4);color:#ff3b30;border-radius:8px;padding:6px 12px;cursor:pointer;width:100%;font-size:var(--text-small);">Delete ${label}</button>
      </div>`;
}

/* ── Right panel for a group or a zone ── */
function zedRightPanelHtml(selectedZone, selectedGroup) {
  if (selectedGroup && !selectedZone) {
    // Group config panel
    const members = (selectedGroup.zone_ids || []).map(id => zones.find(z => z.id === id)).filter(Boolean);
    const allArmed = members.length > 0 && members.every(z => getZoneState(z) !== 'disabled');
    return `
        <div class="zed-right-content">
          <div class="zones-editor-row"><label>Group Name</label>
            <input type="text" id="groupNameInput" value="${escapeHtml(selectedGroup.name || "")}" placeholder="Group name">
          </div>
          <div class="zones-editor-row"><label>Colour</label>
            <input type="color" id="groupColorInput" value="${selectedGroup.colorHex || '#ff3b30'}">
          </div>
          ${zedGridOrderRow('groupGridOrder', selectedGroup.grid_order, 'group')}
          <div class="zones-editor-row" style="align-items:center;">
            <label>Group Armed</label>
            <label class="zone-toggle-switch">
              <input type="checkbox" id="groupArmedToggle" ${allArmed ? "checked" : ""}>
              <span class="zone-toggle-track"></span>
            </label>
          </div>
          <div style="font-size:var(--text-note);color:#a9adb2;margin-top:4px;">Members</div>
          <div id="groupMemberList" style="border:1px solid #222;border-radius:8px;padding:4px;flex:1;overflow-y:auto;">
            ${[...zones]
            .sort((a, b) => {
              const aIn = (selectedGroup.zone_ids || []).includes(a.id);
              const bIn = (selectedGroup.zone_ids || []).includes(b.id);
              if (aIn !== bIn) return aIn ? -1 : 1; // checked first
              return (a.name||a.id).localeCompare(b.name||b.id);
            })
            .map(z => {
              const inGroup = (selectedGroup.zone_ids || []).includes(z.id);
              return `<label style="display:flex;align-items:center;gap:6px;padding:4px 6px;cursor:pointer;border-radius:6px;${inGroup ? 'background:rgba(255,255,255,0.04);' : ''}">
                  <input type="checkbox" class="group-member-chk" data-zone-id="${z.id}" ${inGroup ? "checked" : ""} style="accent-color:#0096ff;">
                  <div class="zone-list-dot" style="background:${z.colorHex || '#0096ff'};width:6px;height:6px;flex-shrink:0;"></div>
                  <span style="font-size:var(--text-small);color:${inGroup ? '#fff' : '#888'};">${escapeHtml(z.name || z.id)}</span>
                  ${floors.length > 1 ? `<span style="font-size:var(--text-note);color:#a9adb2;margin-left:auto;">${escapeHtml(floors.find(f => f.id === z.floor_id)?.name || floors[0]?.name || '')}</span>` : ''}
                </label>`;
            }).join("")}
          </div>
        </div>`;
  }

  if (selectedZone) {
    // Zone config panel
    const modeHint = isCreatingZone
      ? `<div class="zone-mode-hint">✏️ Click map to add points · Double-click to finish</div>`
      : isEditingPoints
      ? `<div class="zone-mode-hint">🔧 Click edge to insert · Right-click handle to remove</div>`
      : "";
    return `
        <div class="zed-right-content">
          ${modeHint}
          <div class="zones-editor-row"><label>Name</label>
            <input type="text" id="zoneNameInput" value="${escapeHtml(selectedZone.name || "")}" placeholder="Zone name">
          </div>
          <div class="zones-editor-row"><label>Colour</label>
            <input type="color" id="zoneColorInput" value="${selectedZone.colorHex || '#0096ff'}">
          </div>
          <div class="zones-editor-row" style="align-items:center;gap:8px;">
            <label style="flex:0 0 auto;">Armed</label>
            <label class="zone-toggle-switch">
              <input type="checkbox" id="zoneEnabledToggle" ${zoneIsEnabled(selectedZone) ? "checked" : ""}>
              <span class="zone-toggle-track"></span>
            </label>
            <span style="flex:1;"></span>
            <span style="font-size:var(--text-note);color:#a9adb2;">Visible</span>
            <button id="zoneHiddenToggle"
              style="background:none;border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:5px 8px;cursor:pointer;line-height:0;color:${selectedZone.hidden ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.7)'};"
            >${selectedZone.hidden
            ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M1 12C1 12 5 5 12 5s11 7 11 7-4 7-11 7S1 12 1 12z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 3l18 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`
            : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M1 12C1 12 5 5 12 5s11 7 11 7-4 7-11 7S1 12 1 12z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="2"/></svg>`
          }</button>
          </div>
          ${floors.length > 1 ? `
          <div class="zones-editor-row" style="align-items:center;">
            <label style="flex:0 0 auto;">Floor</label>
            <select id="zoneFloorSelect" style="flex:1;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:5px 8px;color:#fff;font-size:var(--text-small);">
              ${floors.map(f => `<option value="${f.id}" ${(selectedZone.floor_id || floors[0]?.id) === f.id ? 'selected' : ''}>${escapeHtml(f.name)}</option>`).join('')}
            </select>
          </div>` : ''}
          <div class="zones-editor-row" style="align-items:center;">
            <label style="flex:0 0 auto;">Group</label>
            <select id="zoneGroupSelect" style="flex:1;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:5px 8px;color:#fff;font-size:var(--text-small);">
              <option value="">— Ungrouped —</option>
              ${[...groups].sort((a,b)=>(a.name||a.id).localeCompare(b.name||b.id)).map(g => `<option value="${escapeHtml(g.id)}" ${currentGroupIdForZone(selectedZone.id) === g.id ? 'selected' : ''}>${escapeHtml(g.name || g.id)}</option>`).join('')}
            </select>
          </div>
          ${zedGridOrderRow('zoneGridOrder', selectedZone.grid_order, 'zone')}
          <div class="zones-editor-row" style="align-items:center;">
            <label style="flex:0 0 auto;">HA Area</label>
            <select id="zoneHAAreaSelect" style="flex:1;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:5px 8px;color:#fff;font-size:var(--text-small);">
              <option value="">— None —</option>
              ${(_haRegistry.areas||[]).map(a => `<option value="${escapeHtml(a.area_id)}" ${selectedZone.ha_area_id === a.area_id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
            </select>
            ${selectedZone.ha_area_id ? `<button id="zoneHAAreaSync" title="Add what is missing from the HA area. Nothing is removed." style="background:rgba(0,150,255,0.1);border:1px solid rgba(0,150,255,0.3);color:#4db8ff;border-radius:7px;padding:5px 8px;cursor:pointer;font-size:var(--text-note);margin-left:6px;flex-shrink:0;">↻ Sync</button>` : ''}
          </div>
          <div class="ha-section" style="margin-top:2px;flex:1;display:flex;flex-direction:column;">
            <div class="ha-device-tabs" id="haDeviceTabs">
              <button class="ha-device-tab ${_activeZoneTab==='sensors'?'active':''}" data-tab="sensors">Sensors</button>
              <button class="ha-device-tab ${_activeZoneTab==='cameras'?'active':''}" data-tab="cameras">Cameras</button>
              <button class="ha-device-tab ${_activeZoneTab==='lights'?'active':''}" data-tab="lights">Lights</button>
              <button class="ha-device-tab ${_activeZoneTab==='sirens'?'active':''}" data-tab="sirens">Sirens</button>
              <button class="ha-device-tab ${_activeZoneTab==='doors'?'active':''}" data-tab="doors">Doors &amp; Windows</button>
            </div>
            <div class="ha-tab-panel" id="tabPanel_sensors" style="${_activeZoneTab==='sensors'?'flex:1;overflow-y:auto;':'display:none;'}">
              <div class="entity-search-wrap"><input type="text" id="entitySearchInput" class="entity-search-input" placeholder="Search HA entities…" autocomplete="off">
              <div class="entity-search-results" id="entitySearchResults" style="display:none;"></div></div>
              <div class="ha-entity-list" id="zoneEntityList">${(selectedZone.sensors||[]).map(e=>deviceRow(e,"sensors",selectedZone)).join("")}</div>
            </div>
            <div class="ha-tab-panel" id="tabPanel_cameras" style="${_activeZoneTab==='cameras'?'flex:1;overflow-y:auto;':'display:none;'}">
              <div class="entity-search-wrap"><input type="text" id="cameraSearchInput" class="entity-search-input" placeholder="Search camera entities…" autocomplete="off">
              <div class="entity-search-results" id="cameraSearchResults" style="display:none;"></div></div>
              <div class="ha-entity-list" id="zoneCameraList">${(selectedZone.cameras||[]).map(e=>deviceRow(e,"cameras",selectedZone)).join("")}</div>
            </div>
            <div class="ha-tab-panel" id="tabPanel_lights" style="${_activeZoneTab==='lights'?'flex:1;overflow-y:auto;':'display:none;'}">
              <div class="entity-search-wrap"><input type="text" id="lightSearchInput" class="entity-search-input" placeholder="Search light entities…" autocomplete="off">
              <div class="entity-search-results" id="lightSearchResults" style="display:none;"></div></div>
              ${zoneMapLightHtml(selectedZone)}
              <div class="ha-entity-list" id="zoneLightList">${(selectedZone.lights||[]).map(e=>deviceRow(e,"lights",selectedZone)).join("")}</div>
            </div>
            <div class="ha-tab-panel" id="tabPanel_sirens" style="${_activeZoneTab==='sirens'?'flex:1;overflow-y:auto;':'display:none;'}">
              <div class="entity-search-wrap"><input type="text" id="sirenSearchInput" class="entity-search-input" placeholder="Search siren entities…" autocomplete="off">
              <div class="entity-search-results" id="sirenSearchResults" style="display:none;"></div></div>
              <div class="ha-entity-list" id="zoneSirenList">${(selectedZone.sirens||[]).map(e=>deviceRow(e,"sirens",selectedZone)).join("")}</div>
            </div>
            <div class="ha-tab-panel" id="tabPanel_doors" style="${_activeZoneTab==='doors'?'flex:1;overflow-y:auto;':'display:none;'}">
              <div style="font-size:var(--text-note);color:#a9adb2;padding:6px 0 8px;">Place door &amp; window sensors on the map. Each has a sensor (open/closed) and an optional control entity (lock/switch). Use the search below to add a sensor without placing it on the map.</div>
              <div class="entity-search-wrap"><input type="text" id="doorSearchInput" class="entity-search-input" placeholder="Search doors &amp; windows…" autocomplete="off">
              <div class="entity-search-results" id="doorSearchResults" style="display:none;"></div></div>
              <div class="ha-entity-list" id="zoneDoorList">${doorPins.filter(p=>doorPinZoneIds(p).includes(selectedZone.id)).map(p=>doorPinRow(p, selectedZone)).join("")}</div>
              <button id="addDoorPinBtn" style="margin-top:8px;width:100%;background:rgba(0,150,255,0.1);border:1px solid rgba(0,150,255,0.3);color:#0096ff;border-radius:6px;padding:6px;cursor:pointer;font-size:var(--text-small);">+ Place Door or Window on Map</button>
            </div>
          </div>
        </div>`;
  }

  // Nothing selected — hide right panel
  return ``;
}
