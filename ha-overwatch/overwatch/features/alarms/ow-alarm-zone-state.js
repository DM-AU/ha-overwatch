/* HA Overwatch: dashboard runtime, part 4 of 10 (split from app.js). Alarm state helpers, zone fade, master alarm state, zone toggle source, entity sync to HA, zone state computation.
 * Classic script sharing globals with the other parts; load order is set in index.html and cameras.html. */
/* ─── ALARM STATE HELPERS ─────────────────────────────────── */
// v0.05.02 — effective Overwatch monitoring state.
// This is separate from Home Assistant's alarm_control_panel state.
// It resolves whether Overwatch is monitoring all configured zones, some zones, or none.
function zoneSwitchEnabledIgnoringMaster(zone) {
  if (!zone) return false;
  if (!zoneUseServerState()) {
    return localStorage.getItem(ZONE_LOCAL_PREFIX + zone.id) !== 'false';
  }
  const switchState = haStates[`switch.overwatch_zone_${zoneSlug(zone)}`];
  return switchState ? switchState.state !== "off" : zone.enabled !== false;
}

// Server mode: on while any zone is armed, so one tap disarms everything. The HA master switch is only
// a command to all zones; its own state does not say whether they are armed (D-038).
function masterSwitchEnabled() {
  if (!zoneUseServerState()) {
    return localStorage.getItem(ZONE_LOCAL_MASTER) !== 'false';
  }
  return zones.some(zoneSwitchEnabledIgnoringMaster);
}

// Is this zone armed? On a device that keeps its own zone states, that device's master counts too.
function zoneIsArmed(zone) {
  return zoneSwitchEnabledIgnoringMaster(zone) && (zoneUseServerState() || masterSwitchEnabled());
}

function getEffectiveMonitoringState() {
  const monitoredZones = zones.filter(Boolean); // hidden is visual-only and must not affect alarm state
  const anyTriggered = monitoredZones.some(z => getZoneState(z) === "triggered");
  const anyFault = monitoredZones.some(z => getZoneState(z) === "fault");

  const armedCount = monitoredZones.filter(zoneIsArmed).length;
  const detecting = zonesDetecting(monitoredZones);
  if (armedCount === 0) {
    return {
      state: "disarmed",
      label: "Off",
      colour: "#c3c7cc",
      armedCount: 0,
      disarmedCount: monitoredZones.length,
      total: monitoredZones.length,
      anyTriggered,
      anyFault
    };
  }

  const disarmedCount = monitoredZones.length - armedCount;

  if (detecting) {
    return {
      state: "triggered",
      label: "Detecting",
      colour: detecting.dot,
      armedCount,
      disarmedCount,
      total: monitoredZones.length,
      anyTriggered,
      anyFault
    };
  }

  if (disarmedCount > 0 || anyFault) {
    return {
      state: "partial",
      label: disarmedCount ? "Some off" : "Fault",
      colour: "#ff9500",
      armedCount,
      disarmedCount,
      total: monitoredZones.length,
      anyTriggered,
      anyFault
    };
  }

  return {
    state: "armed",
    label: "On",
    colour: "#7cc0ff",
    armedCount,
    disarmedCount,
    total: monitoredZones.length,
    anyTriggered,
    anyFault
  };
}

function refreshMonitoringStatusBar() {
  const statusEl = document.getElementById("statusText");
  const dotEl = document.getElementById("statusDot");
  const eff = getEffectiveMonitoringState();

  if (statusEl) {
    const zonesOn = eff.armedCount === 0 ? "Zones off" : eff.armedCount === eff.total ? "Zones on" : `Zones on ${eff.armedCount}/${eff.total}`;
    statusEl.textContent = ["Detecting", "Fault"].includes(eff.label) ? eff.label : zonesOn;
  }

  if (dotEl) {
    // This dot is about the zones, as the words beside it: blue, orange or grey, or flashing in the colour of what is detected.
    dotEl.className = `status-dot${eff.state === "triggered" ? " triggered" : ""}`;
    dotEl.style.background = eff.colour;
  }

  const masterDot = document.getElementById("masterStateDot");
  if (masterDot) {
    masterDot.style.background = eff.colour;
    masterDot.style.opacity = eff.state === "disarmed" ? "0.85" : "1";
    masterDot.classList.toggle("flashing", eff.state === "triggered");
  }

  const masterState = document.getElementById("masterStateLabel");
  if (masterState) {
    masterState.textContent = eff.label;
    masterState.style.color = eff.colour;
  }
}

// The colour of a zone that detects something (D-150): by what a detection means there now, not by its kind.
// armed: an alarm that is Armed covers it. on: the zone is on, and every alarm with it is Disarmed. off: the zone is off.
const ZONE_DETECTING = {
  armed: { dot: "#ff3b30", text: "#ff6b61" },
  on:    { dot: "#0a84ff", text: "#7cc0ff" },
  off:   { dot: "#868d94", text: "#c3c7cc" },
};

// Smoke and gas are red whatever the alarms and zones are at.
function isSmokeOrGas(entityId) {
  const cls = haStates[entityId]?.attributes?.device_class;
  return cls ? ["smoke", "gas", "carbon_monoxide"].includes(cls) : /(^|[._])(smoke|gas|co)(_|$)/.test(entityId);
}

// The zones of every alarm that is Armed (or Partial), worked out once per redraw. null: the alarms are not known yet.
let _armedCover = null;
function zonesOfArmedAlarms() {
  if (!owAlarmListKnown || !window.OW_Alarms) return null;
  if (!_armedCover) {
    const effs = owAlarmList.map(a => window.OW_Alarms.getAlarmEffectiveState(a)).filter(e => e.state !== "disarmed");
    _armedCover = new Set(effs.flatMap(e => e.selectedZoneIds));
    queueMicrotask(() => { _armedCover = null; });
  }
  return _armedCover;
}

function zoneDetectingLevel(zone) {
  if (zoneDetectingEntities(zone).some(e => isSmokeOrGas(e) && isEntityTriggered(e))) return "armed";
  if (!zoneIsArmed(zone)) return "off";
  const covered = zonesOfArmedAlarms();
  return !covered || covered.has(zone.id) ? "armed" : "on"; // not known yet: never make light of it
}
const zoneDetectingColour = zone => ZONE_DETECTING[zoneDetectingLevel(zone)].dot;

// For several zones together: red when any that is Detecting is red, else blue; null when none that is on detects anything.
function zonesDetecting(list) {
  const levels = list.filter(z => getZoneState(z) === "triggered").map(zoneDetectingLevel);
  return levels.length ? ZONE_DETECTING[levels.includes("armed") ? "armed" : "on"] : null;
}

// The dot and the word of one zone in the status overlay.
function zoneDotView(zone) {
  const state = getZoneState(zone), off = state === "disabled";
  const detecting = state === "triggered" || (off && haConnected && !!zoneActiveTriggerEntity(zone));
  const look = detecting ? ZONE_DETECTING[zoneDetectingLevel(zone)] : null;
  return {
    colour: look ? look.dot : state === "fault" ? "#ff9500" : off ? (zone.colorHex || "#0096ff") : "#7cc0ff",
    opacity: off && !detecting ? 0.3 : 1,
    flashing: detecting,
    label: state === "triggered" ? "detecting" : state === "fault" ? "fault" : off ? "off" : "on",
    labelColour: state === "triggered" ? look.text : "",
  };
}

// The same for a group, and how many of its zones are on.
function groupDotView(members, hex) {
  const on = members.filter(z => getZoneState(z) !== "disabled").length, detecting = zonesDetecting(members);
  return {
    on, total: members.length,
    colour: !on ? hex : detecting ? detecting.dot : on < members.length ? "#ff9500" : "#7cc0ff",
    opacity: on ? 1 : 0.35,
    flashing: !!detecting,
  };
}
function paintDot(dot, view) {
  if (!dot) return;
  dot.style.background = view.colour;
  dot.style.opacity = String(view.opacity);
  dot.classList.toggle("flashing", view.flashing);
}

/* ─── ZONE FADE STATE ─────────────────────────────────────── */
// When a zone's trigger clears, we fade it out over zone_fade_duration seconds
const zoneFadeState = {}; // zoneId -> { startedAt: ms, hex: string }

function startZoneFade(zoneId, hex) {
  zoneFadeState[zoneId] = { startedAt: Date.now(), hex };
}

function getZoneFadeAlpha(zoneId) {
  const fade = zoneFadeState[zoneId];
  if (!fade) return 0;
  // Read duration: localStorage overrides uiConfig, minimum 0.1s to avoid instant clear
  const _fadeLs = localStorage.getItem('ow_fade_duration');
  const _fadeCfg = parseFloat(uiConfig.zone_fade_duration);
  const _fadeVal = _fadeLs !== null ? parseFloat(_fadeLs) : (!isNaN(_fadeCfg) ? _fadeCfg : 3);
  const dur = Math.max(0.1, isNaN(_fadeVal) ? 3 : _fadeVal) * 1000;
  const elapsed = Date.now() - fade.startedAt;
  if (elapsed >= dur) {
    delete zoneFadeState[zoneId];
    return 0;
  }
  return 0.55 * (1 - elapsed / dur);
}

// The map lights a zone in three ways: its own trigger (armed), a trigger in its
// group (group flash mode), or an active sensor while disarmed. The renderer
// reports each lit zone here, so whichever way a zone was lit, it fades out in
// the colour it was showing when it goes dark (issue #27).
const zoneLitState = {}; // zoneId -> { hex: string, at: ms last drawn lit }
const ZONE_LIT_FADE_WINDOW_MS = 5000; // ignore stale marks, e.g. after a floor switch

function noteZoneLit(zoneId, hex) {
  const now = Date.now();
  if (hex) {
    zoneLitState[zoneId] = { hex, at: now };
    delete zoneFadeState[zoneId]; // lit again: any running fade is stale
    return;
  }
  const lit = zoneLitState[zoneId];
  if (!lit) return;
  delete zoneLitState[zoneId];
  if (!zoneFadeState[zoneId] && now - lit.at < ZONE_LIT_FADE_WINDOW_MS) startZoneFade(zoneId, lit.hex);
}

/* ─── MASTER ALARM STATE ──────────────────────────────────── */
// masterEnabled reads from the HA switch entity (switch.overwatch_zone_master).
// Falls back to localStorage for initial render before HA connects.
let masterEnabled = localStorage.getItem("masterEnabled") !== "false";

/* ─── ZONE TOGGLE SOURCE ──────────────────────────────────── */
// 'server' (default) = HA entities are source of truth, toggles call HA switches
// 'device'           = localStorage per-device, toggles don't affect HA
const ZONE_MODE_KEY        = 'ow_zone_source';
const ZONE_LOCAL_PREFIX    = 'ow_zone_enabled_';
const ZONE_LOCAL_MASTER    = 'ow_zone_master';
const ZONE_LOCAL_GROUP     = 'ow_zone_group_';

function zoneUseServerState() {
  return localStorage.getItem(ZONE_MODE_KEY) !== 'device';
}

// Read zone enabled state — from HA entities (server mode) or localStorage (device mode)
function zoneIsEnabled(zoneOrId) {
  const zone = typeof zoneOrId === 'string' ? zones.find(z => z.id === zoneOrId) : zoneOrId;
  if (!zoneUseServerState()) {
    return localStorage.getItem(ZONE_LOCAL_PREFIX + (zone?.id || zoneOrId)) !== 'false';
  }
  // Server mode — read from haStates (same as getZoneState does)
  return getZoneState(zone) !== 'disabled';
}

async function setMasterEnabled(val) {
  let by = "";
  if (!val && zoneUseServerState()) {
    const done = await owDisarmByPerson(["switch.overwatch_zone_master", ...groups.map(g => `switch.overwatch_zone_group_${groupSlug(g)}`), ...zones.map(zoneEntityId)]);
    if (!done.ok) return;
    by = done.by || "";
  }
  masterEnabled = !!val;
  localStorage.setItem("masterEnabled", masterEnabled);
  if (zoneUseServerState() && val) {
    // Server mode: call HA switch, cascade to all groups and zones
    owArmByPerson(["switch.overwatch_zone_master", ...groups.map(g => `switch.overwatch_zone_group_${groupSlug(g)}`), ...zones.map(zoneEntityId)]);
  } else if (!zoneUseServerState()) {
    // Device mode: store in localStorage
    localStorage.setItem(ZONE_LOCAL_MASTER, val ? 'true' : 'false');
    for (const z of zones) localStorage.setItem(ZONE_LOCAL_PREFIX + z.id, val ? 'true' : 'false');
    for (const g of groups) localStorage.setItem(ZONE_LOCAL_GROUP + g.id, val ? 'true' : 'false');
  }
  updateStatusDropdownInPlace();
  renderZones();
  refreshMonitoringStatusBar();
  logEvent("info", val ? "All zones turned on." : `All zones turned off${by}.`, "system");
}

const setZoneEnabled = (zoneId, val) => setZonesEnabled([zoneId], val);

// Several zones at once are one request, so a PIN is asked for once.
async function setZonesEnabled(zoneIds, val) {
  const list = zoneIds.map(id => zones.find(z => z.id === id)).filter(Boolean);
  if (!list.length) return;
  let by = "";
  if (zoneUseServerState()) {
    if (val) owArmByPerson(list.map(zoneEntityId));
    else {
      const done = await owDisarmByPerson(list.map(zoneEntityId));
      if (!done.ok) return;
      by = done.by || "";
    }
  } else {
    list.forEach(z => localStorage.setItem(ZONE_LOCAL_PREFIX + z.id, val ? 'true' : 'false'));
    updateStatusDropdownInPlace();
    renderZones();
  }
  refreshMonitoringStatusBar();
  list.forEach(zone => logEvent(
    "info",
    val ? `Zone turned on: ${zone.name || zone.id}` : `Zone turned off: ${zone.name || zone.id}${by}`,
    "zone",
    { zoneName: zone.name || zone.id, zoneColour: zone.colorHex || "#0096ff" }
  ));
}

// Issue 30: hide/show a zone visually — no HA entity, no alarm impact
function setZoneHidden(zoneId, hidden) {
  const zone = zones.find(z => z.id === zoneId);
  if (!zone) return;
  zone.hidden = !!hidden;
  saveZone(zone);
  updateStatusDropdownInPlace();
  renderZones();
  logEvent(
    "info",
    hidden ? `Zone hidden: ${zone.name || zone.id}` : `Zone visible: ${zone.name || zone.id}`,
    "zone",
    { zoneName: zone.name || zone.id, zoneColour: zone.colorHex || "#0096ff" }
  );
}

/* ─── ENTITY SYNC (dashboard → HA via service call) ──────── */
// Toggle a zone/group/master switch entity in HA directly.
// The dashboard reads the state back from haStates (WS subscription).
// Trigger HA to reload the Overwatch integration so new entities appear without HA restart.
// Debounced — multiple saves in quick succession only trigger one reload.
let _haReloadTimer = null;
function scheduleHAReload(delayMs = 3000) {
  if (_haReloadTimer) clearTimeout(_haReloadTimer);
  _haReloadTimer = setTimeout(async () => {
    try {
      await fetch(apiPath("ow/reload"), { method: "POST" });
      logEvent("info", "HA integration reloaded — new entities now active.", "system");
    } catch {}
  }, delayMs);
}

// Convert friendly name to HA entity ID slug
// "Asphalt Right" -> "asphalt_right" -> switch.overwatch_zone_asphalt_right
// Must match the nameSlug() function in server.js /ow/zones endpoint
function nameSlug(name) {
  return (name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}
function zoneSlug(zone)  { return nameSlug(zone.name)  || zone.id; }
function groupSlug(group) { return nameSlug(group.name) || group.id; }

// Zones, groups, floors and the master share one family of Home Assistant switch names
// (switch.overwatch_zone_<name>, ..._zone_group_<name>, ..._zone_floor_<id>, ..._zone_master),
// so two of them can end up with the same switch (#131). Returns what already uses the switch
// that `name` would give this zone or group, as "zone Front" or "group Front", or null.
function switchNameClash(kind, selfId, name) {
  const key = 'switch.overwatch_zone_' + (kind === 'group' ? 'group_' : '') + (nameSlug(name) || selfId);
  if (key === 'switch.overwatch_zone_master') return 'the master switch';
  for (const z of zones) if (!(kind === 'zone' && z.id === selfId) && 'switch.overwatch_zone_' + zoneSlug(z) === key) return `zone "${z.name || z.id}"`;
  for (const g of groups) if (!(kind === 'group' && g.id === selfId) && 'switch.overwatch_zone_group_' + groupSlug(g) === key) return `group "${g.name || g.id}"`;
  for (const f of (typeof floors !== 'undefined' ? floors : [])) if ('switch.overwatch_zone_floor_' + f.id === key) return `floor "${f.name || f.id}"`;
  return null;
}
// A name not taken yet, for a new zone or group: "New Zone", then "New Zone 2", ...
function freeSwitchName(kind, selfId, base) {
  for (let n = 1; ; n++) { const name = n === 1 ? base : `${base} ${n}`; if (!switchNameClash(kind, selfId, name)) return name; }
}
// Text for the warning under a name box, or '' when the name is free.
function switchClashText(kind, clash) {
  return clash ? `Shares its Home Assistant switch with ${clash}. Rename one of them so each ${kind} has its own switch.` : '';
}

function owCallSwitch(entityId, on) {
  if (IS_DIRECT_MODE) {
    // Direct Mode: no WebSocket — call HA via backend REST proxy
    fetch("ow/call-service", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domain: "switch", service: on ? "turn_on" : "turn_off", entity_id: entityId }),
    }).catch(e => console.warn("[OW] owCallSwitch REST failed:", e.message));
    return;
  }
  if (!haConnected || !haSocket) {
    console.warn("[OW] owCallSwitch skipped — not connected:", entityId);
    return;
  }
  console.log(`[OW] owCallSwitch: ${on ? "turn_on" : "turn_off"} ${entityId}`);
  sendHA({
    type: "call_service",
    domain: "switch",
    service: on ? "turn_on" : "turn_off",
    service_data: { entity_id: entityId },
  });
}

function zoneEntityId(zone) {
  return `switch.overwatch_zone_${zoneSlug(zone)}`;
}

/* ─── ZONE STATE COMPUTATION ──────────────────────────────── */
function isEntityTriggered(entityId) {
  const st = haStates[entityId];
  if (!st) return false;
  const s = (st.state || "").toLowerCase();
  return s === "on" || s === "open" || s === "opening" || s === "detected" || s === "home" || s === "triggered" || s === "unlocked";
}
// A door/window pin triggers its zones through its sensor, or its control when that is set to
// count. A ghosted entity is ignored here too, as the zone pop-up hides it (issue #66).
function isDoorTriggeredForZone(pin) {
  const sensorTrig  = !!(pin?.sensor_entity && !isEntityGhosted(pin.sensor_entity) && isEntityTriggered(pin.sensor_entity));
  const controlTrig = !!(pin?.control_entity && !isEntityGhosted(pin.control_entity) && doorPinControlTriggered(pin));
  return sensorTrig || controlTrig;
}

// Why a zone is lit on the map right now, for the zone pop-up: its own trigger entity, or the
// zone whose trigger is flashing its group (group flash mode). Empty when it is not lit.
function zoneLitReason(zone) {
  if (!zone) return null;
  const own = zoneActiveTriggerEntity(zone);
  if (own) return { from: zone, entity: own };
  if ((localStorage.getItem('ow_flash_mode') || 'zone') === 'group') {
    const group = groups.find(g => (g.zone_ids || []).includes(zone.id));
    const other = group && (group.zone_ids || []).map(id => zones.find(z => z.id === id))
      .find(z => z && z.id !== zone.id && getZoneState(z) === 'triggered');
    if (other) return { from: other, group: group.name || group.id, zone: other.name || other.id, entity: zoneActiveTriggerEntity(other) };
  }
  return null;
}

// The sensors that light the zone: not the ones about the device itself, such as its battery or connection (D-089).
function zoneDetectingEntities(zone) {
  return zoneTriggerEntities(zone).filter(e => !owStatusWords(haStates[e]));
}

function zoneTriggerEntities(zone) {
  if (!zone) return [];
  // Door pins are evaluated via isDoorTriggered() (sensor OR optional control).
  // This returns zone-linked sensor entities only.
  // A detection that several copies of one camera report is there once, as the copy to go by (D-091).
  return [...new Set((zone.sensors || []).filter(e => !isEntityGhosted(e)).map(e => cameraMerges.speaker(e)))];
}

// Fault (D-012): an entity that is missing from HA or reports "unavailable".
// Only judged once HA states have loaded, so startup never shows false faults.
// Called for every entity of every zone on every redraw, so it must stay cheap:
// the fallback stops counting at 51 instead of listing every HA entity (a
// large HA has thousands, and listing them each call used most of a weak
// PC's CPU).
function haStatesReadyForFault() {
  if (haStatesLoaded) return true;
  let n = 0;
  for (const _ in haStates) if (++n > 50) return true;
  return false;
}
function isEntityFaulted(entityId) {
  if (!entityId || !haStatesReadyForFault()) return false;
  const st = haStates[entityId];
  return !st || String(st.state || '').toLowerCase() === 'unavailable';
}

// Every entity whose loss makes a zone Fault: its sensors plus the sensor and
// control entities of the door/window pins linked to it. Ghosted entities are ignored.
function zoneFaultEntities(zone) {
  if (!zone) return [];
  const out = zoneTriggerEntities(zone).slice();
  doorPins.filter(p => doorPinZoneIds(p).includes(zone.id)).forEach(p => {
    [p.sensor_entity, p.control_entity].forEach(e => {
      if (e && !isEntityGhosted(e) && !out.includes(e)) out.push(e);
    });
  });
  return out;
}
function zoneFaultEntity(zone) {
  return zoneFaultEntities(zone).find(isEntityFaulted) || '';
}

function zoneActiveTriggerEntity(zone) {
  if (!zone) return '';
  const s = zoneDetectingEntities(zone).find(isEntityTriggered);
  if (s) return s;
  const dp = doorPins
    .filter(p => doorPinZoneIds(p).includes(zone.id))
    .find(p => isDoorTriggeredForZone(p));
  return dp ? (doorPinTriggerSourceEntity(dp) || dp.sensor_entity || dp.control_entity || '') : '';
}

// True when everything active in the zone is a door or window (#29): the door pin shows it already, so
// Settings > Display "Zone flash for doors and windows" may leave the zone itself clear. Its state is unchanged.
function zoneOnlyDoorsActive(zone) {
  if (!zone) return false;
  const sensors = zoneDetectingEntities(zone).filter(isEntityTriggered);
  const pins = doorPins.filter(p => doorPinZoneIds(p).includes(zone.id)).filter(p => isDoorTriggeredForZone(p));
  if (!sensors.length && !pins.length) return false;
  return sensors.every(e => { const t = detectEntityType(e); return t === 'door' || t === 'window'; });
}
// 'always' (default, the owner's choice): the zone flashes as it always has; 'armed': only an Armed zone; 'never'.
const doorZoneFlashMode = () => localStorage.getItem('ow_door_zone_flash') || 'always';

/* Track previous zone states to detect trigger→normal transitions */
const zonePrevState = {};

function getZoneState(zone) {
  // Read enabled state — from localStorage (device mode) or HA switch entities (server mode)
  if (!zoneIsArmed(zone)) return "disabled";
  if (!haConnected) return "normal";
  const sensors = zoneTriggerEntities(zone);
  const zoneDoorPins = doorPins.filter(p => doorPinZoneIds(p).includes(zone.id));
  if (!sensors.length && !zoneDoorPins.length) return "normal";
  const anyTriggered = zoneDetectingEntities(zone).some(isEntityTriggered) || zoneDoorPins.some(isDoorTriggeredForZone);
  // Fault covers sensors and linked door/window pins (see zoneFaultEntities).
  const anyUnavailable = !!zoneFaultEntity(zone);
  if (anyTriggered)   return "triggered";
  if (anyUnavailable) return "fault";
  return "normal";
}
