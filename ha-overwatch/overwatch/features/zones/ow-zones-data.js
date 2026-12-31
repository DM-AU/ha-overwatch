/* HA Overwatch: dashboard runtime, part 3 of 10 (split from app.js). Zone storage, zone groups, light, siren and camera pins, floor runtime glue, undo, HA entity type detection.
 * Classic script sharing globals with the other parts; load order is set in index.html and cameras.html. */
/* ─── ZONES STORAGE ───────────────────────────────────────── */
const ZONES_DIR = "ow/zone-files/";   // served by /ow/zone-files/ (config files are not static)

function zoneFilename(id) {
  return id.replace(/[^a-zA-Z0-9_-]/g, "_") + ".yaml";
}

function hexToRgba(hex, alpha) {
  let h = hex.replace("#", "");
  if (h.length === 3) h = h.split("").map(c => c + c).join("");
  const r = parseInt(h.substring(0, 2), 16);
  const g = parseInt(h.substring(2, 4), 16);
  const b = parseInt(h.substring(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}


const ZONE_ENTITY_LIST_KEYS = ['sensors', 'cameras', 'lights', 'sirens'];
const zonePersistedEntitySnapshot = new Map();
function cloneZoneEntityLists(zone) {
  const out = { ha_area_id: zone?.ha_area_id || '' };
  ZONE_ENTITY_LIST_KEYS.forEach(key => {
    out[key] = Array.isArray(zone?.[key]) ? zone[key].map(String).filter(Boolean) : [];
  });
  return out;
}
function rememberZoneEntitySnapshot(zone) {
  if (!zone?.id) return;
  zonePersistedEntitySnapshot.set(zone.id, cloneZoneEntityLists(zone));
}
function rememberAllZoneEntitySnapshots() {
  zones.forEach(rememberZoneEntitySnapshot);
}
function mergeUniqueEntityList(existing, incoming) {
  return [...new Set([...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]
    .map(String).filter(Boolean))]
    .sort((a,b)=>a.localeCompare(b, undefined, { sensitivity:'base', numeric:true }));
}
function preserveEntitiesOnHAAreaAssignment(zone) {
  if (!zone?.id || !zone.ha_area_id) return false;
  const previous = zonePersistedEntitySnapshot.get(zone.id);
  if (!previous) return false;
  // Only apply this guard when a HA area is newly assigned or changed. Normal manual deletes after
  // the zone already has the same HA area must still be respected.
  if ((previous.ha_area_id || '') === (zone.ha_area_id || '')) return false;
  let changed = false;
  ZONE_ENTITY_LIST_KEYS.forEach(key => {
    const before = JSON.stringify(zone[key] || []);
    zone[key] = mergeUniqueEntityList(zone[key], previous[key]);
    if (JSON.stringify(zone[key] || []) !== before) changed = true;
  });
  if (changed) logEvent('info', `Preserved existing zone entities while assigning HA area to ${zone.name || zone.id}.`, 'ha');
  return changed;
}

// A grid order number as stored: a finite number, or null for none.
function _gridNum(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function _parseCameraOrder(val) {
  const out = {};
  String(val || "").split(",").forEach(part => {
    const i = part.lastIndexOf("=");
    if (i < 1) return;
    const n = _gridNum(part.slice(i + 1).trim());
    if (n !== null) out[part.slice(0, i).trim()] = n;
  });
  return out;
}

function zoneToYaml(z) {
  let out = `id: ${z.id}\n`;
  out += `name: "${(z.name || "").replace(/"/g, '\\"')}"\n`;
  out += `color: "${z.colorHex || "#0096ff"}"\n`;
  out += `enabled: ${z.enabled !== false}\n`;
  if (z.outside) out += `outside: true\n`;
  out += `hidden: ${z.hidden === true}\n`;
  if (z.floor_id)    out += `floor_id: ${z.floor_id}\n`;
  if (z.ha_area_id)  out += `ha_area_id: ${z.ha_area_id}\n`;
  // Camera grid order (#109): the zone's number, and one per camera as "camera.x=2,camera.y=1"
  // on a single line, so older readers of the zone file skip it.
  if (_gridNum(z.grid_order) !== null) out += `grid_order: ${_gridNum(z.grid_order)}\n`;
  const camOrder = Object.entries(z.camera_order || {}).filter(([id, n]) => (z.cameras || []).includes(id) && _gridNum(n) !== null);
  if (camOrder.length) out += `camera_order: "${camOrder.map(([id, n]) => `${id}=${_gridNum(n)}`).join(",")}"\n`;
  // Cameras turned off in this zone only (#20), on one line like camera_order.
  const camsOff = (z.cameras_off || []).filter(id => (z.cameras || []).includes(id));
  if (camsOff.length) out += `cameras_off: "${camsOff.join(",")}"\n`;
  if (z.map_light && (z.lights || []).includes(z.map_light)) out += `map_light: ${z.map_light}\n`;
  // Where the Zone Editor put each kind's merged icon (D-116), on one line: "light=120,340;camera=80,60".
  const spots = Object.entries(z.icon_spots || {}).filter(([k, p]) => /^(light|siren|camera)$/.test(k) && Number.isFinite(p?.x) && Number.isFinite(p?.y));
  if (spots.length) out += `icon_spots: "${spots.map(([k, p]) => `${k}=${Math.round(p.x)},${Math.round(p.y)}`).join(";")}"\n`;
  out += `points:\n`;
  (z.points || []).forEach(p => { out += ` - [${Math.round(p.x)}, ${Math.round(p.y)}]\n`; });
  out += `sensors:\n`;
  (z.sensors || []).forEach(s => { out += ` - ${s}\n`; });
  out += `cameras:\n`;
  (z.cameras || []).forEach(s => { out += ` - ${s}\n`; });
  out += `lights:\n`;
  (z.lights || []).forEach(s => { out += ` - ${s}\n`; });
  out += `sirens:\n`;
  (z.sirens || []).forEach(s => { out += ` - ${s}\n`; });
  if ((z.ha_excluded_entities || []).length) {
    out += `ha_excluded_entities:\n`;
    (z.ha_excluded_entities || []).forEach(s => { out += ` - ${s}\n`; });
  }
  return out;
}

function _parseIconSpots(val) {
  const out = {};
  String(val || "").split(";").forEach(part => {
    const m = part.trim().match(/^(light|siren|camera)=(-?[\d.]+),(-?[\d.]+)$/);
    if (m) out[m[1]] = { x: parseFloat(m[2]), y: parseFloat(m[3]) };
  });
  return Object.keys(out).length ? out : undefined;
}

function parseZoneYaml(text) {
  const z = { points: [], sensors: [], cameras: [], lights: [], sirens: [], ha_excluded_entities: [], enabled: true, hidden: false };
  let section = "";

  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line === "points:")               { section = "points";               continue; }
    if (line === "sensors:")              { section = "sensors";              continue; }
    if (line === "cameras:")              { section = "cameras";              continue; }
    if (line === "lights:")               { section = "lights";               continue; }
    if (line === "sirens:")               { section = "sirens";               continue; }
    if (line === "ha_excluded_entities:") { section = "ha_excluded_entities"; continue; }

    if (line.startsWith("-")) {
      const val = line.slice(1).trim();
      if (section === "points") {
        const m = val.match(/\[\s*([\d.+-]+)\s*,\s*([\d.+-]+)\s*\]/);
        if (m) z.points.push({ x: parseFloat(m[1]), y: parseFloat(m[2]) });
      } else if (section === "sensors")              { z.sensors.push(val); }
      else if (section === "cameras")                { z.cameras.push(val); }
      else if (section === "lights")                 { z.lights.push(val); }
      else if (section === "sirens")                 { z.sirens.push(val); }
      else if (section === "ha_excluded_entities")   { z.ha_excluded_entities.push(val); }
      continue;
    }

    if (line.includes(":")) {
      section = "";
      const colonIdx = line.indexOf(":");
      const key = line.slice(0, colonIdx).trim();
      let val = line.slice(colonIdx + 1).trim();
      val = val.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
      if (key === "id")                     z.id              = val;
      else if (key === "name")              z.name            = val;
      else if (key === "enabled")           z.enabled         = val !== "false";
      else if (key === "hidden")            z.hidden          = val === "true";
      else if (key === "outside")           z.outside         = val === "true";
      else if (key === "floor_id")          z.floor_id        = val;
      else if (key === "ha_area_id")        z.ha_area_id      = val;
      else if (key === "map_light")         z.map_light       = val;
      else if (key === "icon_spots")        z.icon_spots      = _parseIconSpots(val);
      else if (key === "grid_order")        { const n = _gridNum(val); if (n !== null) z.grid_order = n; }
      else if (key === "camera_order")      z.camera_order    = _parseCameraOrder(val);
      else if (key === "cameras_off")       z.cameras_off     = val.split(",").map(s => s.trim()).filter(Boolean);
      else if (key === "color")             { z.colorHex = val; z.color = hexToRgba(val, 0.25); }
    }
  }

  if (!z.colorHex) z.colorHex = "#0096ff";
  if (!z.color)    z.color    = hexToRgba(z.colorHex, 0.25);
  return z;
}

async function loadZones() {
  await loadCameraMerges();
  try {
    const idxRes = await fetch(ZONES_DIR + "index.json?v=" + Date.now());
    if (!idxRes.ok) throw new Error("no index");
    const index = await idxRes.json();
    // Skip group files and index files that may have been added by saveGroup
    const zoneFiles = index.filter(f =>
      !f.startsWith("group_") && f !== "groups_index.json" && f.endsWith(".yaml")
    );
    const results = await Promise.all(zoneFiles.map(async filename => {
      const r = await fetch(ZONES_DIR + filename + "?v=" + Date.now());
      if (!r.ok) return null;
      return parseZoneYaml(await r.text());
    }));
    zones = results.filter(Boolean);
    rememberAllZoneEntitySnapshots();
  } catch {
    try { zones = JSON.parse(localStorage.getItem("zones") || "[]"); }
    catch { zones = []; }
    rememberAllZoneEntitySnapshots();
  }
}

// Zone saves for the same zone run one at a time, in order. Without this, rapid saves
// (e.g. dragging points) could land out of order, and a geometry save could read the
// zone file before an entity change had been written.
const _zoneSaveChains = new Map();
function queueZoneSave(zoneId, task) {
  const prev = _zoneSaveChains.get(zoneId) || Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  _zoneSaveChains.set(zoneId, next);
  next.finally(() => { if (_zoneSaveChains.get(zoneId) === next) _zoneSaveChains.delete(zoneId); }).catch(() => {});
  return next;
}

async function writeZoneFile(zone) {
  const res = await fetch(apiPath("ow/save-zone"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename: zoneFilename(zone.id), content: zoneToYaml(zone) })
  });
  if (!res.ok) throw new Error(res.statusText);
  // Update dataVersion baseline so we don't self-sync
  try { const h = await fetch(apiPath("ow/health"),{cache:"no-store"}); const d = await h.json(); if(d.dataVersion) _lastDataVersion = d.dataVersion; } catch{}
}

async function saveZone(zone) {
  preserveEntitiesOnHAAreaAssignment(zone);
  // Snapshot now, so a later in-memory change can't alter what this save writes.
  const snapshot = JSON.parse(JSON.stringify(zone));
  return queueZoneSave(zone.id, async () => {
    try {
      await writeZoneFile(snapshot);
    } catch {
      localStorage.setItem("zones", JSON.stringify(zones));
    }
    rememberZoneEntitySnapshot(snapshot);
    showSaveToast('Zone');
  });
}

// Save a zone's shape only (issue #9). Moving, reshaping or adding/removing points must never
// change the zone's sensors, cameras, lights, sirens or other settings. Reads the zone as saved
// on the server, replaces only its points, and writes that back. Calls during a drag are
// coalesced: only the latest shape is written, about four times a second.
const _zoneGeometryTimers = new Map();
function saveZoneGeometry(zone) {
  if (!zone?.id) return;
  const zoneId = zone.id;
  if (_zoneGeometryTimers.has(zoneId)) return; // a write is already scheduled; it will use the latest points
  _zoneGeometryTimers.set(zoneId, setTimeout(() => {
    _zoneGeometryTimers.delete(zoneId);
    queueZoneSave(zoneId, () => writeZoneGeometryNow(zoneId)).catch(() => {});
  }, 250));
}

async function writeZoneGeometryNow(zoneId) {
  const live = zones.find(z => z.id === zoneId);
  if (!live) return;
  const points = (live.points || []).map(p => ({ x: p.x, y: p.y }));
  let saved = null;
  try {
    const r = await fetch(ZONES_DIR + zoneFilename(zoneId) + "?v=" + Date.now(), { cache: "no-store" });
    if (r.ok) {
      const parsed = parseZoneYaml(await r.text());
      if (parsed?.id === zoneId) saved = parsed;
    }
  } catch {}
  if (!saved) {
    // Not on the server yet (brand-new zone) or unreadable: write the in-memory zone as is.
    const snapshot = JSON.parse(JSON.stringify(live));
    try { await writeZoneFile(snapshot); } catch { localStorage.setItem("zones", JSON.stringify(zones)); }
    rememberZoneEntitySnapshot(snapshot);
    showSaveToast('Zone');
    return;
  }
  saved.points = points;
  try { await writeZoneFile(saved); } catch { localStorage.setItem("zones", JSON.stringify(zones)); return; }
  // The server copy is the truth for everything except shape: bring this tablet's copy in line,
  // so a stale entity list here can't be written back later.
  ZONE_ENTITY_LIST_KEYS.concat(['ha_excluded_entities']).forEach(key => {
    if (JSON.stringify(live[key] || []) !== JSON.stringify(saved[key] || [])) live[key] = (saved[key] || []).slice();
  });
  rememberZoneEntitySnapshot(live);
  showSaveToast('Zone');
}

async function deleteZoneFile(zoneId) {
  const filename = zoneFilename(zoneId);
  try {
    const res = await fetch(apiPath("ow/delete-zone"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename })
    });
    if (!res.ok) throw new Error(res.statusText);
  } catch {
    localStorage.setItem("zones", JSON.stringify(zones));
  }
}

function saveZones() {
  zones.forEach(z => saveZone(z));
  localStorage.setItem("zones", JSON.stringify(zones));
}

/* ─── ZONE GROUPS ─────────────────────────────────────────── */
function groupFilename(id) { return `group_${id}.yaml`; }

function groupToYaml(g) {
  let out = `id: ${g.id}\n`;
  out += `name: "${(g.name || "").replace(/"/g, '\\"')}"\n`;
  out += `color: "${g.colorHex || "#ff3b30"}"\n`;
  if (_gridNum(g.grid_order) !== null) out += `grid_order: ${_gridNum(g.grid_order)}\n`;
  out += `zone_ids:\n`;
  (g.zone_ids || []).forEach(id => { out += ` - ${id}\n`; });
  return out;
}

function parseGroupYaml(text) {
  const g = { zone_ids: [] };
  let section = "";
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line === "zone_ids:") { section = "zone_ids"; continue; }
    if (line.startsWith("-") && section === "zone_ids") {
      g.zone_ids.push(line.slice(1).trim());
      continue;
    }
    if (line.includes(":")) {
      section = "";
      const ci = line.indexOf(":");
      const key = line.slice(0, ci).trim();
      let val = line.slice(ci + 1).trim().replace(/^"(.*)"$/, "$1");
      if (key === "id")    g.id    = val;
      if (key === "name")  g.name  = val;
      if (key === "color") g.colorHex = val;
      if (key === "grid_order") { const n = _gridNum(val); if (n !== null) g.grid_order = n; }
    }
  }
  return g;
}

async function loadGroups() {
  try {
    const res = await fetch(apiPath("ow/zone-files/groups_index.json") + "?v=" + Date.now());
    if (!res.ok) { groups = []; return; }
    const index = await res.json();
    const loaded = await Promise.all(index.map(async fname => {
      try {
        const r = await fetch(apiPath("ow/zone-files/" + fname) + "?v=" + Date.now());
        if (!r.ok) return null;
        return parseGroupYaml(await r.text());
      } catch { return null; }
    }));
    groups = loaded.filter(Boolean);
  } catch { groups = []; }
}

/* ─── LIGHTS & SIRENS ─────────────────────────────────────── */
async function loadLights() {
  try {
    const res = await fetch(apiPath("ow/lights") + "?v=" + Date.now());
    lights = res.ok ? await res.json() : [];
  } catch { lights = []; }
}
async function loadSirens() {
  try {
    const res = await fetch(apiPath("ow/sirens") + "?v=" + Date.now());
    sirens = res.ok ? await res.json() : [];
  } catch { sirens = []; }
}
async function saveLight(pin) {
  await fetch(apiPath("ow/save-light"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pin) });
  showSaveToast('Light');
  // Update our dataVersion baseline so we don't re-sync our own change
  try { const h = await fetch(apiPath("ow/health"),{cache:"no-store"}); const d = await h.json(); if(d.dataVersion) _lastDataVersion = d.dataVersion; } catch{}
}
async function saveSiren(pin) {
  await fetch(apiPath("ow/save-siren"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pin) });
  showSaveToast('Siren');
  try { const h = await fetch(apiPath("ow/health"),{cache:"no-store"}); const d = await h.json(); if(d.dataVersion) _lastDataVersion = d.dataVersion; } catch{}
}
async function deleteLight(id) {
  lights = lights.filter(p => p.id !== id);
  await fetch(apiPath("ow/delete-light"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
}
async function deleteSiren(id) {
  sirens = sirens.filter(p => p.id !== id);
  await fetch(apiPath("ow/delete-siren"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
}

/* ─── CAMERA PINS ─────────────────────────────────────────── */
async function loadCameraPins() {
  try {
    const res = await fetch(apiPath("ow/camera-pins") + "?v=" + Date.now());
    cameraPins = res.ok ? await res.json() : [];
  } catch { cameraPins = []; }
}
async function saveCameraPin(pin) {
  await fetch(apiPath("ow/save-camera-pin"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pin) });
  showSaveToast('Camera');
  try { const h = await fetch(apiPath("ow/health"),{cache:"no-store"}); const d = await h.json(); if(d.dataVersion) _lastDataVersion = d.dataVersion; } catch{}
}
async function deleteCameraPin(id) {
  cameraPins = cameraPins.filter(p => p.id !== id);
  await fetch(apiPath("ow/delete-camera-pin"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
}

/* ─── DOOR PIN STORAGE moved to modules/ow-door-pins.js ───────────────────────── */
/* ─── PIN SERVICE HELPERS moved to modules/ow-pins.js ───────────────────────── */
/* ─── DOOR PIN DISPLAY/CONTROL moved to modules/ow-door-pins.js ───────────────────────── */
/* ─── FLOOR STORAGE AND MULTI-PANEL RUNTIME moved to modules/ow-floors.js ───────────────────────── */
async function saveGroup(group) {
  const fname = groupFilename(group.id);
  try {
    // Save group YAML via save-zone route (same directory)
    await fetch(apiPath("ow/save-zone"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: fname, content: groupToYaml(group) })
    });
    // Update groups_index.json
    const indexRes = await fetch(apiPath("ow/zone-files/groups_index.json") + "?v=" + Date.now());
    let index = indexRes.ok ? await indexRes.json() : [];
    if (!index.includes(fname)) {
      index.push(fname);
      await fetch(apiPath("ow/save-zone"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: "groups_index.json", content: JSON.stringify(index, null, 2) })
      });
    }
    showSaveToast('Group');
  } catch { /* ignore */ }
}

async function deleteGroup(groupId) {
  const fname = groupFilename(groupId);
  try {
    await fetch(apiPath("ow/delete-zone"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: fname })
    });
    // Remove from groups_index.json
    const indexRes = await fetch(apiPath("ow/zone-files/groups_index.json") + "?v=" + Date.now());
    let index = indexRes.ok ? await indexRes.json() : [];
    index = index.filter(f => f !== fname);
    await fetch(apiPath("ow/save-zone"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: "groups_index.json", content: JSON.stringify(index, null, 2) })
    });
  } catch { /* ignore */ }
}

/* Group state helpers */
function getGroupState(group) {
  const members = (group.zone_ids || []).map(id => zones.find(z => z.id === id)).filter(Boolean);
  if (!members.length) return { anyTriggered: false, anyArmed: false, allDisarmed: true };
  const anyTriggered = members.some(z => getZoneState(z) === "triggered");
  const anyArmed     = members.some(z => getZoneState(z) !== "disabled");
  const allDisarmed  = members.every(z => getZoneState(z) === "disabled");
  return { anyTriggered, anyArmed, allDisarmed };
}


function currentGroupIdForZone(zoneId) {
  const group = groups.find(g => (g.zone_ids || []).includes(zoneId));
  return group ? group.id : '';
}

async function setZoneGroup(zoneId, groupId) {
  const changed = [];
  groups.forEach(g => {
    const before = (g.zone_ids || []).slice();
    g.zone_ids = before.filter(id => id !== zoneId);
    if (before.length !== g.zone_ids.length) changed.push(g);
  });
  if (groupId) {
    const target = groups.find(g => g.id === groupId);
    if (target && !(target.zone_ids || []).includes(zoneId)) {
      target.zone_ids = [...(target.zone_ids || []), zoneId];
      if (!changed.includes(target)) changed.push(target);
      localStorage.setItem(`zedGroup_${target.id}`, 'expanded');
    }
  }
  for (const g of changed) await saveGroup(g);
  selectedGroupId = null;
  renderZones();
  renderZonesEditorStable(true);
}

function setGroupArmed(groupId, armed) {
  const group = groups.find(g => g.id === groupId);
  if (!group) return;
  // The switch of each member zone in HA, and the group's own
  const switches = (group.zone_ids || []).map(id => zones.find(z => z.id === id)).filter(Boolean).map(zoneEntityId);
  switches.push(`switch.overwatch_zone_group_${groupSlug(group)}`);
  if (armed) owArmByPerson(switches);
  else owDisarmByPerson(switches);
  renderZonesEditorStable();
}

/* ─── UNDO ────────────────────────────────────────────────── */
function pushUndo() {
  undoStack.push(JSON.stringify(zones));
  if (undoStack.length > 50) undoStack.shift();
}

function undoZones() {
  if (!undoStack.length) return;
  try {
    const restored = JSON.parse(undoStack.pop());
    const currentById = new Map(zones.map(z => [z.id, z]));
    // Undo restores shapes. A zone that still exists keeps its current devices and settings (issue #9).
    const reshaped = new Set();
    zones = restored.map(old => {
      const cur = currentById.get(old.id);
      if (!cur) return old;
      if (JSON.stringify(cur.points || []) !== JSON.stringify(old.points || [])) reshaped.add(cur.id);
      cur.points = old.points || [];
      return cur;
    });
    zones.forEach(z => {
      if (!currentById.has(z.id)) saveZone(z); // zone was deleted after the snapshot: put it back whole
      else if (reshaped.has(z.id)) saveZoneGeometry(z);
    });
    localStorage.setItem("zones", JSON.stringify(zones));
    renderZones();
    renderZonesEditorStable();
  } catch { /* ignore */ }
}

/* ─── HA ENTITY TYPE DETECTION ───────────────────────────── */
function detectEntityType(entityId) {
  const id = (entityId || "").toLowerCase();
  if (id.startsWith("binary_sensor.") || id.startsWith("sensor.")) {
    if (id.includes("person") || id.includes("presence")) return "person";
    if (id.includes("animal") || id.includes("pet") || id.includes("dog") || id.includes("cat")) return "animal";
    if (id.includes("vehicle") || id.includes("car") || id.includes("truck")) return "vehicle";
    if (id.includes("motion") || id.includes("occupancy")) return "motion";
    if (id.includes("door")) return "door";
    if (id.includes("window")) return "window";
    if (id.includes("smoke")) return "smoke";
    if (id.includes("co") || id.includes("carbon_monoxide")) return "co";
  }
  if (id.startsWith("person.")) return "person";
  return "default";
}
