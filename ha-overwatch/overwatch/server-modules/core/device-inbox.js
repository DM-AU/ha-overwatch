/* HA Overwatch server: devices to sort out (D-069).
 * Part of the server, loaded by server.js after device-changes.js. Names shared with other parts are on S.
 *
 * Nothing joins a zone by itself. A device in a zone's HA area waits until an admin adds it to the zone or ghosts it
 * (the zone knows it, Overwatch ignores it). What waits is worked out from the zones each time, not stored:
 *   waiting   in the HA area of a zone, and neither used nor ghosted in any zone
 *   decide    still used by a zone, but HA moved it to another area or no longer has it
 *   loose     no area, or an area without a zone, and not used, ghosted or ignored
 * Only what was ignored, and what was kept in a zone, is saved (config/device-inbox.json).
 * The buttons change the zone file and the door pins here, so that two dashboards cannot overwrite each other. */
const fs   = require("fs");
const path = require("path");
const S = require("./shared");
require("./camera-merges");
const { HA_AREA_FILTERS } = require("../../core/ow-ha-filters")(entityId => (S.serverHaStates || {})[entityId]);

S.buildInbox = buildInbox;
S.deviceInbox = deviceInbox;
S.deviceInboxCount = deviceInboxCount;
S.changeDeviceInbox = changeDeviceInbox;
S.editZoneLists = editZoneLists;
S.zoneFileLists = zoneFileLists;
S.readZoneFile = id => fs.readFileSync(_zoneFile(id), "utf8");
S.editZoneFile = _editZoneFile;

const FILE = path.join("config", "device-inbox.json");
const LISTS = ["sensors", "cameras", "lights", "sirens"];
const kindOf = e => Object.keys(HA_AREA_FILTERS).find(k => HA_AREA_FILTERS[k](e));
const own = id => /^(binary_sensor\.overwatch_|camera\.overwatch_alert_)/.test(id);
const strings = v => Array.isArray(v) ? v.map(String) : [];

function _saved() {
  try { const d = JSON.parse(fs.readFileSync(S.safeDataPath(FILE), "utf8")); return { ignored: strings(d.ignored), kept: strings(d.kept) }; }
  catch { return { ignored: [], kept: [] }; }
}
function _save(d) {
  const p = S.safeDataPath(FILE);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(d, null, 2), "utf8");
}

// What an entity is, in words: "Door sensor", "Camera", "Light".
function _typeName(e, kind) {
  if (kind === "cameras") return "camera";
  if (kind === "lights") return "light";
  if (kind === "sirens") return "siren";
  const dc = String(e.device_class || e.original_device_class || S.serverHaStates?.[e.entity_id]?.attributes?.device_class || "");
  return dc ? `${dc.replace(/_/g, " ")} sensor` : kind === "doors" ? "door sensor" : "detection";
}
function _what(types) {
  const u = [...new Set(types)];
  const text = u.length > 3 ? `${u.slice(0, 3).join(", ")} and ${u.length - 3} more` : u.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/* Pure but for HA's states. flagged: the entities device-changes.js found to have moved or gone ("zone|entity").
 * reasonFor(zone, entityId): why an entity no longer belongs in a zone, as text, "" when it does. */
function buildInbox(reg, zones, doorPins, { flagged = [], ignored = [], kept = [] } = {}) {
  const devices = new Map((reg.devices || []).map(d => [d.id, d]));
  const areaNames = new Map((reg.areas || []).map(a => [a.area_id, a.name || a.area_id]));
  const entries = new Map((reg.entities || []).map(e => [e.entity_id, e]));
  const areaOf = e => e.area_id || devices.get(e.device_id)?.area_id || null;
  const used = new Set(zones.flatMap(z => [...S.zoneEntityIds(z, doorPins)]));
  const settled = new Set([...used, ...S.ghostedEntityIds(zones), ...S.coveredByMerges()]);
  const ignoring = new Set(ignored), keeping = new Set(kept);
  const zonesByArea = new Map();
  for (const z of zones) if (z.ha_area_id) zonesByArea.set(z.ha_area_id, [...(zonesByArea.get(z.ha_area_id) || []), z]);

  const nameOf = (id, e) => S.serverHaStates?.[id]?.attributes?.friendly_name || e?.name || e?.original_name || id;
  // One item for each device: a camera has many sensors, and it is one thing to decide about.
  const group = (map, prefix, id, e, extra) => {
    const key = `${prefix}|${e?.device_id ? `device:${e.device_id}` : `entity:${id}`}`;
    const kind = e ? kindOf(e) : "", d = e?.device_id && devices.get(e.device_id);
    if (!map.has(key)) map.set(key, { key, name: (d && (d.name_by_user || d.name)) || nameOf(id, e), device_id: e?.device_id || "", entities: [], ...extra });
    map.get(key).entities.push({ id, name: nameOf(id, e), kind: kind || "", type: e && kind ? _typeName(e, kind) : "" });
  };
  const list = map => [...map.values()].map(i => ({ ...i, what: _what(i.entities.map(x => x.type).filter(Boolean)) }))
    .sort((a, b) => (a.zone || "").localeCompare(b.zone || "") || a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));

  const waiting = new Map(), loose = new Map(), ignoredItems = new Map(), decide = new Map();
  for (const e of reg.entities || []) {
    const id = e.entity_id;
    if (e.disabled_by || e.hidden_by || own(id) || settled.has(id) || !kindOf(e)) continue;
    const area = areaOf(e), here = zonesByArea.get(area) || [];
    const where = { area: area ? areaNames.get(area) || area : "" };
    if (ignoring.has(id)) group(ignoredItems, "ignored", id, e, where);
    else if (!here.length) group(loose, "loose", id, e, where);
    else for (const z of here) group(waiting, z.id, id, e, { zone_id: z.id, zone: z.name || z.id, ...where });
  }
  for (const key of flagged) {
    const at = key.indexOf("|"), zone = zones.find(z => z.id === key.slice(0, at)), id = key.slice(at + 1);
    if (!zone || !S.zoneEntityIds(zone, doorPins).has(id)) continue;
    const reason = S.leftZoneReason(reg, zone, id);
    if (!reason || keeping.has(`${key}|${reason}`)) continue;
    const e = entries.get(id), target = e && (zonesByArea.get(areaOf(e)) || []).find(z => z.id !== zone.id);
    group(decide, `${zone.id}|${reason}`, id, e, { zone_id: zone.id, zone: zone.name || zone.id, reason, to_zone_id: target?.id || "", to_zone: target ? target.name || target.id : "" });
  }
  return { waiting: list(waiting), decide: list(decide), loose: list(loose), ignored: list(ignoredItems) };
}

// Before HA's lists are complete nothing is known, so nothing is shown and no button works.
function _ready() { return !!S.haRegistry?.loaded && Object.keys(S.serverHaStates || {}).length > 0; }

function deviceInbox() {
  if (!_ready()) return { ready: false, count: 0, same: [], waiting: [], decide: [], loose: [], ignored: [] };
  const box = buildInbox(S.haRegistry, S.loadZones(), S.loadPins("door_pins"), { flagged: S.loadDeviceChanges().flagged, ..._saved() });
  const same = S.cameraSuggestions();   // cameras that look like one, to merge or not (D-091)
  return { ready: true, count: box.waiting.length + box.decide.length + same.length, same, ...box };
}

// For the number on every admin's dashboard, asked for with each health check, so kept until something changes. Ten
// seconds at most: a new device can be known before its state is, which says what kind of sensor it is.
let _count = { key: "", value: 0, at: 0 };
function deviceInboxCount() {
  const key = `${S.dataVersion}|${S.haRegistry?.revision || 0}|${S.deviceChangesSeq}|${_ready()}`;
  if (_count.key !== key || Date.now() - _count.at > 10000) _count = { key, value: deviceInbox().count, at: Date.now() };
  return _count.value;
}

/* A zone file with entities added to or taken out of its lists. Only the lines of those lists change: the file also holds
 * what the server does not read, such as the shape. */
const SECTIONS = {
  sensors: ["sensors", "sensor_ids", "binary_sensors", "doors", "windows"], cameras: ["cameras", "camera_ids"], lights: ["lights", "light_ids"],
  sirens: ["sirens", "siren_ids"], ha_excluded_entities: ["ha_excluded_entities"],
};
const _listOf = name => Object.keys(SECTIONS).find(k => SECTIONS[k].includes(name));
const _idOf = line => (line.match(/^\s*-\s*(?:(?:entity_id|entity|id|value):\s*)?["']?([a-z0-9_]+\.[a-z0-9_]+)["']?,?\s*(?:#.*)?$/i) || [])[1];
function _oneLineEach(text) {   // "lights: [a, b]" becomes one line for each
  const lines = [];
  for (const line of String(text).replace(/\s*$/, "").split(/\r?\n/)) {
    const m = line.match(/^([a-z_]+):\s*\[(.*)\]\s*$/);
    if (m && _listOf(m[1])) lines.push(`${m[1]}:`, ...m[2].split(",").map(x => x.trim()).filter(Boolean).map(x => ` - ${x}`));
    else lines.push(line);
  }
  return lines;
}
// The lists as the file has them, with what the zone ignores still in.
function zoneFileLists(text) {
  const out = {};
  let list = "";
  for (const line of _oneLineEach(text)) {
    const header = line.match(/^([A-Za-z0-9_]+):/), id = header ? "" : list && _idOf(line);
    if (header) list = _listOf(header[1]) || "";
    if (id) out[list] = [...(out[list] || []), id];
  }
  return out;
}
function editZoneLists(text, { add = {}, remove = {} }) {
  const lines = _oneLineEach(text);
  const out = [], has = {};
  let list = "";
  for (const line of lines) {
    const header = line.match(/^([A-Za-z0-9_]+):/);
    if (header) list = _listOf(header[1]) || "";
    const id = list && !header ? _idOf(line) : "";
    if (id && (remove[list] || []).includes(id)) continue;
    if (id) (has[list] = has[list] || new Set()).add(id);
    out.push(line);
  }
  for (const [name, ids] of Object.entries(add)) {
    const fresh = [...new Set(ids)].filter(id => !has[name]?.has(id));
    if (!fresh.length) continue;
    let at = out.findIndex(l => new RegExp(`^${name}:\\s*$`).test(l));
    if (at < 0) at = out.push(`${name}:`) - 1;
    out.splice(at + 1, 0, ...fresh.map(id => ` - ${id}`));
  }
  return out.join("\n") + "\n";
}

function _zoneFile(zoneId) {
  const dir = path.join(S.DATA_DIR, "config", "zones");
  const index = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8"));
  const name = index.filter(f => !f.startsWith("group_") && f.endsWith(".yaml")).map(f => path.basename(f)).find(f => {
    try { return new RegExp(`^id:\\s*["']?${zoneId.replace(/[^\w-]/g, "\\$&")}["']?\\s*$`, "m").test(fs.readFileSync(path.join(dir, f), "utf8")); } catch { return false; }
  });
  if (!name) throw new Error("That zone no longer exists");
  return path.join(dir, name);
}
// change: { add, remove } of its lists. text: what else to do to the file.
function _editZoneFile(zoneId, { text: also = t => t, ...change }) {
  const file = _zoneFile(zoneId);
  fs.writeFileSync(file + ".tmp", also(editZoneLists(fs.readFileSync(file, "utf8"), change)), "utf8");
  fs.renameSync(file + ".tmp", file);
}

const _byKind = ids => {
  const out = {};
  for (const id of ids) {
    const e = (S.haRegistry.entities || []).find(x => x.entity_id === id) || { entity_id: id };
    const kind = kindOf(e);
    if (!kind) throw new Error(`Overwatch cannot use ${id} in a zone`);
    (out[kind] = out[kind] || []).push(id);
  }
  return out;
};

function _addToZone(zone, ids, ghost) {
  const { doors = [], ...lists } = _byKind(ids);
  // A ghosted device is in the zone's lists too, so that the Zone Editor shows it and can bring it back.
  _editZoneFile(zone.id, ghost ? { add: { ...lists, ha_excluded_entities: ids } } : { add: lists, remove: { ha_excluded_entities: ids } });
  for (const id of doors) {
    const pin = S.loadPins("door_pins").find(p => p.sensor_entity === id);
    if (pin) {
      const linked = S.doorPinLinkedZoneIds(pin);
      if (!linked.includes(zone.id)) S.savePin("door_pins", { ...pin, zone_ids: [...linked, zone.id], zone_id: linked[0] || zone.id });
      continue;
    }
    const e = (S.haRegistry.entities || []).find(x => x.entity_id === id);
    S.savePin("door_pins", {
      id: `door_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: S.serverHaStates[id]?.attributes?.friendly_name || e?.name || id.split(".").pop().replace(/_/g, " "),
      sensor_entity: id, control_entity: null, zone_id: zone.id, zone_ids: [zone.id], floor_id: zone.floor_id || null, x: null, y: null, rotation: 0,
    });
  }
}

function _removeFromZone(zone, ids) {
  _editZoneFile(zone.id, { remove: Object.fromEntries([...LISTS, "ha_excluded_entities"].map(k => [k, ids])) });
  for (const pin of S.loadPins("door_pins")) {
    const linked = S.doorPinLinkedZoneIds(pin);
    if (!linked.includes(zone.id)) continue;
    if (ids.includes(pin.sensor_entity)) {
      const others = linked.filter(z => z !== zone.id);   // a door that other zones use only leaves this one
      if (others.length) S.savePin("door_pins", { ...pin, zone_ids: others, zone_id: others[0] });
      else S.deletePin("door_pins", pin.id);
    } else if (ids.includes(pin.control_entity)) S.savePin("door_pins", { ...pin, control_entity: null });
  }
}

/* { action, entity_ids, zone_id, to_zone_id }
 *   add, ghost    into zone_id
 *   remove, keep  what moved or is gone: out of zone_id, or stay and do not ask again
 *   move          from zone_id to to_zone_id
 *   ignore, unignore   for a device in no zone */
async function changeDeviceInbox({ action, entity_ids, zone_id, to_zone_id } = {}) {
  if (!_ready()) throw new Error("Home Assistant's device list is not loaded yet. Try again in a minute");
  const ids = [...new Set(strings(entity_ids))];
  if (!ids.length || ids.length > 500 || !ids.every(id => /^[a-z0-9_]+\.[a-z0-9_]+$/.test(id))) throw new Error("No devices given");
  const zones = S.loadZones();
  const need = id => { const z = zones.find(x => x.id === id); if (!z) throw new Error("That zone no longer exists"); return z; };
  const saved = _saved();
  if (action === "add" || action === "ghost") {
    _addToZone(need(zone_id), ids, action === "ghost");
    saved.ignored = saved.ignored.filter(id => !ids.includes(id));
  } else if (action === "remove") _removeFromZone(need(zone_id), ids);
  else if (action === "move") {
    const from = need(zone_id), to = need(to_zone_id);
    _addToZone(to, ids, false);   // first in, then out: it is never in no zone at all
    _removeFromZone(from, ids);
  } else if (action === "keep") {
    const zone = need(zone_id);
    for (const id of ids) { const r = S.leftZoneReason(S.haRegistry, zone, id); if (r) saved.kept.push(`${zone.id}|${id}|${r}`); }
  } else if (action === "ignore") saved.ignored.push(...ids);
  else if (action === "unignore") saved.ignored = saved.ignored.filter(id => !ids.includes(id));
  else throw new Error("Unknown action");
  saved.ignored = [...new Set(saved.ignored)];
  saved.kept = [...new Set(saved.kept)].filter(k => zones.some(z => k.startsWith(`${z.id}|`)));
  _save(saved);
  S.bumpDataVersion();
  return deviceInbox();
}
