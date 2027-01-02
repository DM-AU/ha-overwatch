/* HA Overwatch server: device changes and the daily report (issues #39 and #68, D-035, D-067).
 * Part of the server, loaded by server.js after the other core parts. Names shared with other
 * parts are on S (see README.md in this folder).
 *
 * Each time HA's registry finishes loading, this compares, for every zone linked to an HA area,
 * which devices (and device-less entities) are in that area with the last time it looked, and
 * records what joined or left. It also flags entities a zone still uses that HA no longer has,
 * or that moved out of the zone's area: those "need a decision" (only the owner takes a device out
 * of a zone, D-068). One that never was in the area was added by hand and is left alone. The very
 * first run only records a baseline. What waits for that decision, and to be added or ghosted, is
 * in device-inbox.js (D-069).
 *
 * Where changes go:
 *   - every dashboard's event log (Devices category), via /ow/device-changes and the health check,
 *   - an optional HA notification (persistent_notification, one card replaced on each change),
 *   - the daily report, an email at a set time through an HA notify entity or action (ha-email.js), on days with changes
 *     or problems (report-problems.js, D-103), or while something is unavailable or needs action. device-email.js writes it; what is not an email account gets
 *     the editable text. The subject is editable for both.
 */
const fs   = require("fs");
const path = require("path");
const S = require("./shared");
const { buildDeviceEmail } = require("./device-email");
const { dailyReason } = require("./report-reason");
const { clockText } = require("./report-words");
const { collectProblems, AREAS } = require("./report-problems");
const { alarmsWithSensors } = require("./alarm-sensors");
const pauseEditor = require("../../features/alarms/ow-alarm-pause-editor");
const { HA_AREA_FILTERS } = require("../../core/ow-ha-filters")(entityId => (S.serverHaStates || {})[entityId]);

S.deviceChangesOnRegistry = deviceChangesOnRegistry;
S.loadDeviceChanges = loadDeviceChanges;
S.loadDeviceChangeSettings = loadDeviceChangeSettings;
S.saveDeviceChangeSettings = saveDeviceChangeSettings;
S.sendDeviceChangesEmail = sendDeviceChangesEmail;
S.zoneEntityIds = _zoneEntities;
S.leftZoneReason = leftZoneReason;
S.deviceChangesSeq = 0;

const STATE_REL    = path.join("config", "device-changes.json");
const SETTINGS_REL = path.join("config", "device-changes-settings.json");
// Version 1 never knew which zones have an area. Its baseline is empty, and comparing with it would report every zone as new.
// Version 2 also marked devices added by hand from another area as moved, without reporting it.
const STATE_VERSION = 3;
const MAX_CHANGES  = 500;
const KEEP_DAYS    = 30;

const DEFAULT_SETTINGS = {
  ha_notification: false,       // HA notification bell, off by default
  email_service: "",            // a notify entity or action; empty = no email
  email_time: "08:00",          // local time (HA's time zone)
  email_subject: "HA Overwatch: daily report for {date}",
  email_body: "Problems ({problem_count}):\n{problems}\n\nNeeds action ({action_count}):\n{needs_action}\n\nIn fault now ({unavailable_count}):\n{unavailable}\n\nJoined:\n{joined}\n\nNew zones:\n{new_zones}\n\nLeft:\n{left}\n\nZones not linked to a Home Assistant area ({unlinked_count}):\n{unlinked_zones}\n",
};
// Earlier defaults: a saved copy of one is upgraded.
const OLD_SUBJECTS = ["HA Overwatch: device changes for {date}"];
const OLD_BODIES = [
  "Needs action ({action_count}):\n{needs_action}\n\nIn fault now ({unavailable_count}):\n{unavailable}\n\nJoined:\n{joined}\n\nNew zones:\n{new_zones}\n\nLeft:\n{left}\n\nZones not linked to a Home Assistant area ({unlinked_count}):\n{unlinked_zones}\n",
  "Needs action ({action_count}):\n{needs_action}\n\nUnavailable now ({unavailable_count}):\n{unavailable}\n\nJoined:\n{joined}\n\nNew zones:\n{new_zones}\n\nLeft:\n{left}\n\nZones not linked to a Home Assistant area ({unlinked_count}):\n{unlinked_zones}\n",
  "Device changes in the last day ({count}):\n\nJoined:\n{joined}\n\nNew zones:\n{new_zones}\n\nLeft:\n{left}\n\nNeeds a decision (open the zone editor and press Sync, or put the device back):\n{needs_decision}\n\nUnavailable now ({unavailable_count}):\n{unavailable}\n",
  "Device changes in the last day ({count}):\n\nJoined:\n{joined}\n\nNew zones:\n{new_zones}\n\nLeft:\n{left}\n\nNeeds a decision (open the zone editor and press Sync, or put the device back):\n{needs_decision}\n",
];

function _read(rel, fallback) { try { return JSON.parse(fs.readFileSync(S.safeDataPath(rel), "utf8")); } catch { return fallback; } }
function _write(rel, data) {
  const p = S.safeDataPath(rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 2), "utf8");
}

function loadDeviceChangeSettings() {
  const s = { ...DEFAULT_SETTINGS, ..._read(SETTINGS_REL, {}) };
  if (OLD_SUBJECTS.includes(s.email_subject)) s.email_subject = DEFAULT_SETTINGS.email_subject;
  if (OLD_BODIES.includes(s.email_body)) s.email_body = DEFAULT_SETTINGS.email_body;
  s.ha_notification = s.ha_notification === true;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(s.email_time || ""))) s.email_time = DEFAULT_SETTINGS.email_time;
  return s;
}
function saveDeviceChangeSettings(input) {
  const cur = loadDeviceChangeSettings();
  const next = { ...cur };
  if ("ha_notification" in input) next.ha_notification = input.ha_notification === true;
  if ("email_service" in input) {
    const svc = String(input.email_service || "").trim();
    if (svc && !/^notify\.[a-z0-9_]+$/.test(svc)) throw new Error("The email must go to a notify entity or action, such as notify.smtp");
    next.email_service = svc;
  }
  if ("email_time" in input) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(input.email_time || ""))) throw new Error("Time must be HH:MM");
    next.email_time = input.email_time;
  }
  if ("email_subject" in input) next.email_subject = String(input.email_subject || "").slice(0, 300) || DEFAULT_SETTINGS.email_subject;
  if ("email_body" in input) next.email_body = String(input.email_body || "").slice(0, 5000) || DEFAULT_SETTINGS.email_body;
  _write(SETTINGS_REL, next);
  return next;
}

// state: { baseline: bool, areas: { zoneId: [memberKey] }, flagged: [ "zoneId|entityId" ],
//          changes: [ { seq, ts, kind, zone_id, zone, area, key, name, entity_id } ],
//          seq, last_email_date, last_email_seq,
//          down: { entityId: date it was first in the report as unavailable }, absent before the first report }
function loadDeviceChanges() {
  const st = _read(STATE_REL, {});
  const reported = c => c.kind === "needs_decision" && `${c.zone_id}|${c.entity_id}`;
  if (st.version === 2) st.flagged = (st.flagged || []).filter(key => (st.changes || []).some(c => reported(c) === key));
  return {
    baseline: st.baseline === true && st.version >= 2,
    areas: st.areas && typeof st.areas === "object" ? st.areas : {},
    flagged: Array.isArray(st.flagged) ? st.flagged : [],
    changes: Array.isArray(st.changes) ? st.changes : [],
    seq: Number(st.seq) || 0,
    last_email_date: st.last_email_date || "",
    last_email_seq: Number(st.last_email_seq) || 0,
    ...(st.down && typeof st.down === "object" ? { down: st.down } : {}),
  };
}
function saveDeviceChanges(st) {
  const cutoff = Date.now() - KEEP_DAYS * 86400000;
  st.changes = st.changes.filter(c => Date.parse(c.ts) >= cutoff).slice(-MAX_CHANGES);
  _write(STATE_REL, { ...st, version: STATE_VERSION });
}

// Area members, matching the dashboard's haEntitiesForArea(): devices in the area, and entities
// assigned to the area directly. Disabled and hidden entities are left out.
function _areaMembers(reg, areaId) {
  const members = new Map(); // key -> name
  for (const d of reg.devices || []) {
    if (d.area_id === areaId) members.set("device:" + d.id, d.name_by_user || d.name || d.id);
  }
  for (const e of reg.entities || []) {
    if (e.area_id !== areaId || e.disabled_by || e.hidden_by) continue;
    if (e.device_id && members.has("device:" + e.device_id)) continue;
    members.set("entity:" + e.entity_id, e.name || e.original_name || e.entity_id);
  }
  return members;
}

// Every entity a zone uses: its lists plus the door/window pins linked to it.
function _zoneEntities(zone, doorPins) {
  const out = new Set();
  for (const k of ["sensors", "cameras", "lights", "sirens"]) for (const e of zone[k] || []) if (e) out.add(e);
  for (const p of doorPins || []) {
    const zids = Array.isArray(p.zone_ids) && p.zone_ids.length ? p.zone_ids : (p.zone_id ? [p.zone_id] : []);
    if (!zids.includes(zone.id)) continue;
    if (p.sensor_entity) out.add(p.sensor_entity);
    if (p.control_entity) out.add(p.control_entity);
  }
  for (const e of zone.ha_excluded_entities || []) out.delete(e); // ghosted entities are ignored
  return out;
}

// Why an entity that a zone uses no longer belongs there, "" when it does. A device added by hand from another area gives a
// reason too: whether it moved is for the caller to know.
function leftZoneReason(reg, zone, entityId) {
  const ent = (reg.entities || []).find(e => e.entity_id === entityId);
  if (!ent) {
    // Entities without a registry entry (e.g. some YAML-defined ones) are only judged by
    // their state: present in HA's states means it still exists.
    const states = S.serverHaStates || {};
    return Object.keys(states).length && !states[entityId] ? "removed from Home Assistant" : "";
  }
  if (!zone.ha_area_id) return "";
  const area = ent.area_id || (ent.device_id ? (reg.devices || []).find(d => d.id === ent.device_id)?.area_id : null);
  return area && area !== zone.ha_area_id ? `moved to area ${(reg.areas || []).find(a => a.area_id === area)?.name || area}` : "";
}

// Pure diff, exported for tests: returns { changes, areas, flagged } without touching disk.
function diffDeviceChanges(reg, zones, doorPins, prev) {
  const changes = [];
  const areas = {};
  const flagged = new Set();
  const areaName = id => (reg.areas || []).find(a => a.area_id === id)?.name || id;
  const entityById = new Map((reg.entities || []).map(e => [e.entity_id, e]));
  const prevFlagged = new Set(prev.flagged || []);

  for (const zone of zones) {
    if (!zone?.id) continue;
    const zoneName = zone.name || zone.id;
    if (zone.ha_area_id) {
      const now = _areaMembers(reg, zone.ha_area_id);
      const before = prev.areas?.[zone.id];
      if (prev.baseline && !Array.isArray(before)) {
        changes.push({ kind: "new_zone", zone_id: zone.id, zone: zoneName, area: areaName(zone.ha_area_id), name: zoneName });
      } else if (prev.baseline) {
        const beforeSet = new Set(before.map(m => typeof m === "string" ? m : m.key));
        const beforeNames = new Map(before.filter(m => typeof m === "object").map(m => [m.key, m.name]));
        for (const [key, name] of now) {
          if (!beforeSet.has(key)) changes.push({ kind: "joined", zone_id: zone.id, zone: zoneName, area: areaName(zone.ha_area_id), key, name });
        }
        for (const key of beforeSet) {
          if (!now.has(key)) changes.push({ kind: "left", zone_id: zone.id, zone: zoneName, area: areaName(zone.ha_area_id), key, name: beforeNames.get(key) || key.replace(/^(device|entity):/, "") });
        }
      }
      areas[zone.id] = [...now].map(([key, name]) => ({ key, name }));
    }
    // Entities the zone still uses but HA no longer has, or that left the zone's area.
    const wasInArea = new Set((prev.areas?.[zone.id] || []).map(m => typeof m === "string" ? m : m.key));
    for (const entityId of _zoneEntities(zone, doorPins)) {
      const flagKey = `${zone.id}|${entityId}`;
      const ent = entityById.get(entityId), reason = leftZoneReason(reg, zone, entityId);
      if (!reason) continue;
      if (ent && !wasInArea.has(`device:${ent.device_id}`) && !wasInArea.has(`entity:${entityId}`) && !prevFlagged.has(flagKey)) continue;
      flagged.add(flagKey);
      if (prev.baseline && !prevFlagged.has(flagKey)) {
        changes.push({ kind: "needs_decision", zone_id: zone.id, zone: zoneName, entity_id: entityId, name: entityId, reason });
      }
    }
  }
  return { changes, areas, flagged: [...flagged] };
}
S.diffDeviceChanges = diffDeviceChanges;

function _describe(c) {
  if (c.kind === "joined") return `${c.name} joined HA area ${c.area} (zone ${c.zone})`;
  if (c.kind === "new_zone") return `New zone ${c.zone} created for HA area ${c.area}`;
  if (c.kind === "left") return `${c.name} left HA area ${c.area} (zone ${c.zone})`;
  return `${c.entity_id} in zone ${c.zone}: ${c.reason}. The zone still uses it.`;
}
S.describeDeviceChange = _describe;

// Called after every completed registry load (ha-registry-states.js).
let _running = false;
async function deviceChangesOnRegistry() {
  if (_running || !S.haRegistry?.loaded) return;
  _running = true;
  try {
    const st = loadDeviceChanges();
    const zones = S.loadZones();
    const doorPins = S.loadPins("door_pins");
    const { changes, areas, flagged } = diffDeviceChanges(S.haRegistry, zones, doorPins, st);
    st.areas = areas;
    st.flagged = flagged;
    const firstRun = !st.baseline;
    st.baseline = true;
    const ts = new Date().toISOString();
    for (const c of changes) { st.seq += 1; st.changes.push({ seq: st.seq, ts, ...c, text: _describe(c) }); }
    saveDeviceChanges(st);
    S.deviceChangesSeq = st.seq;
    if (firstRun) console.log(`[HA-Overwatch] Device changes: baseline recorded for ${Object.keys(areas).length} HA-linked zones`);
    if (changes.length) {
      console.log(`[HA-Overwatch] Device changes: ${changes.length} new — ${changes.map(_describe).join("; ")}`);
      await _updateHANotification(st).catch(e => console.warn("[HA-Overwatch] Device changes HA notification failed:", e.message));
    }
  } catch (e) {
    console.warn("[HA-Overwatch] Device changes check failed:", e.message);
  } finally {
    _running = false;
  }
}

async function _updateHANotification(st) {
  const settings = loadDeviceChangeSettings();
  if (!settings.ha_notification) return;
  const since = Date.now() - 86400000;
  const recent = st.changes.filter(c => Date.parse(c.ts) >= since);
  if (!recent.length) return;
  const lines = recent.slice(-30).map(c => `- ${c.text || _describe(c)}`);
  await S._haApiRequest("POST", "/api/services/persistent_notification/create", {
    notification_id: "ha_overwatch_device_changes",
    title: "HA Overwatch: device changes",
    message: `Last 24 hours (${recent.length}):\n${lines.join("\n")}${recent.length > 30 ? "\n…" : ""}`,
  });
}

/* ─── Daily email ────────────────────────────────────────── */
let _haTimeZone = null;
async function _timeZone() {
  if (_haTimeZone) return _haTimeZone;
  try {
    const r = await S._haApiRequest("GET", "/api/config", null);
    const tz = JSON.parse(r.body || "{}").time_zone;
    if (tz) { new Intl.DateTimeFormat("en", { timeZone: tz }); _haTimeZone = tz; }
  } catch {}
  return _haTimeZone || process.env.TZ || "UTC";
}
function _localParts(date, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(date).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

// Devices the zones use that are unavailable (or missing) in HA right now: each entity once,
// with the zones that use it. Ghosted entities are left out. Needs HA states to be loaded.
function unavailableZoneDevices(zones = S.loadZones(), doorPins = S.loadPins("door_pins"), states = S.serverHaStates || {}) {
  if (!Object.keys(states).length) return [];
  const byEntity = new Map();
  for (const zone of zones) {
    for (const entityId of _zoneEntities(zone, doorPins)) {
      const st = states[entityId];
      const state = st ? String(st.state || "").toLowerCase() : "missing";
      if (st && state !== "unavailable") continue;
      if (!byEntity.has(entityId)) byEntity.set(entityId, { entity_id: entityId, name: st?.attributes?.friendly_name || entityId, state, type: st?.attributes?.device_class || entityId.split(".")[0], zones: [] });
      byEntity.get(entityId).zones.push(zone.name || zone.id);
    }
  }
  return [...byEntity.values()].sort((a, b) => a.name.localeCompare(b.name));
}
S.unavailableZoneDevices = unavailableZoneDevices;

const _live = e => !e.disabled_by && !e.hidden_by;
const _entry = (reg, entityId) => (reg.entities || []).find(e => e.entity_id === entityId);
const _devicePath = id => `/config/devices/device/${encodeURIComponent(id)}`;

// The page in Home Assistant of an entity: its device, else its history. "" when it is gone.
function _entityPath(reg, entityId) {
  const e = _entry(reg, entityId);
  if (e?.device_id) return _devicePath(e.device_id);
  return e || S.serverHaStates?.[entityId] ? `/history?entity_id=${encodeURIComponent(entityId)}` : "";
}

/* What became of a device that joined an area: "added", "waiting" (part of it is neither used nor ghosted anywhere, see
 * device-inbox.js), "hidden" (ghosted), "unused" (nothing in it that a zone uses) or "gone" (no longer in the area, or the zone is
 * gone). `key`: "device:<id>", "entity:<id>", or null for the whole area. */
function joinedStatus(reg, zones, doorPins, { zone_id, key = null }) {
  const zone = zones.find(z => z.id === zone_id);
  if (!zone?.ha_area_id) return "gone";
  const deviceIds = new Set((reg.devices || []).filter(d => d.area_id === zone.ha_area_id).map(d => d.id));
  const inArea = (reg.entities || []).filter(e => _live(e) && (e.area_id === zone.ha_area_id || deviceIds.has(e.device_id)));
  const mine = !key ? inArea : inArea.filter(e => key === `device:${e.device_id}` || key === `entity:${e.entity_id}`);
  if (key && !mine.length && !(key.startsWith("device:") && deviceIds.has(key.slice(7)))) return "gone";
  const usable = mine.filter(e => Object.values(HA_AREA_FILTERS).some(f => f(e)));
  if (!usable.length) return "unused";
  const ghosted = S.ghostedEntityIds(zones), used = new Set(zones.flatMap(z => [..._zoneEntities(z, doorPins)]));
  const wanted = usable.filter(e => !ghosted.has(e.entity_id));
  if (!wanted.length) return "hidden";
  return wanted.every(e => used.has(e.entity_id)) ? "added" : "waiting";
}
S.joinedStatus = joinedStatus;

// Zones without a linked area, with how many devices each uses.
function unlinkedZones(reg, zones, doorPins) {
  return zones.filter(z => !z.ha_area_id).map(z => ({
    name: z.name || z.id,
    devices: new Set([..._zoneEntities(z, doorPins)].map(id => _entry(reg, id)?.device_id || id)).size,
  })).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
}
S.unlinkedZones = unlinkedZones;

/* Everything the report says: the changes since the last one, and `box`, the devices to sort out now (device-inbox.js).
 * Pure but for HA's states. */
function collectReport(st, reg, zones, doorPins, unavailable, box) {
  const isNew = c => c.seq > st.last_email_seq;
  const areaPath = name => { const a = (reg.areas || []).find(x => x.name === name); return a ? `/config/areas/area/${encodeURIComponent(a.area_id)}` : ""; };
  const pathOf = c => {
    if (c.kind === "new_zone") return areaPath(c.area);
    if (c.entity_id) return _entityPath(reg, c.entity_id);
    const [type, id] = [String(c.key || "").split(":")[0], String(c.key || "").replace(/^[a-z]+:/, "")];
    if (type === "device") return (reg.devices || []).some(d => d.id === id) ? _devicePath(id) : "";
    return id ? _entityPath(reg, id) : "";
  };
  const changes = st.changes.filter(isNew).map(c => ({ ...c, path: pathOf(c), ...(["joined", "new_zone"].includes(c.kind) ? { status: joinedStatus(reg, zones, doorPins, c) } : {}) }));
  const actions = [...box.decide.map(i => ({ ...i, kind: "needs_decision" })), ...box.waiting.map(i => ({ ...i, kind: "waiting" }))]
    .map(i => ({ ...i, path: _entityPath(reg, i.entities[0].id) }));
  const acting = new Set(actions.flatMap(c => c.entities.map(e => e.id)));   // one HA no longer has needs action: listed once
  const down = unavailable.filter(u => !(u.state === "missing" && acting.has(u.entity_id))).map(u => {
    const e = _entry(reg, u.entity_id), d = e?.device_id && (reg.devices || []).find(x => x.id === e.device_id);
    return { ...u, path: _entityPath(reg, u.entity_id), device_id: d?.id || "", device: d ? d.name_by_user || d.name || "" : "", since: st.down ? st.down[u.entity_id] || "" : undefined };
  });
  return { changes, actions, unavailable: down, unlinked: unlinkedZones(reg, zones, doorPins), zoneCount: zones.length };
}
S.collectReport = collectReport;

// Unavailable devices for the email, grouped by zone, then sorted by type
// (device class, else domain) and name. Every entry is unavailable, so only a
// device missing from Home Assistant altogether says so.
function _unavailableByZone(unavailable) {
  if (!unavailable.length) return "- none";
  const byZone = new Map();
  for (const u of unavailable) for (const z of u.zones) {
    if (!byZone.has(z)) byZone.set(z, []);
    byZone.get(z).push(u);
  }
  const cmp = (a, b) => String(a).localeCompare(String(b), undefined, { sensitivity: "base" });
  return [...byZone.keys()].sort(cmp).map(z => {
    const lines = byZone.get(z)
      .sort((a, b) => cmp(a.type, b.type) || cmp(a.name, b.name) || cmp(a.entity_id, b.entity_id))
      .map(u => `- ${u.type}: ${u.name}${u.name !== u.entity_id ? ` (${u.entity_id})` : ""}${u.state === "missing" ? ", not found in Home Assistant" : ""}`);
    return `${z}:\n${lines.join("\n")}`;
  }).join("\n\n");
}

function _actionText(c) {
  return c.kind === "needs_decision" ? `${c.zone}: ${c.name}: ${c.reason}. Move it, remove it or keep it.` : `${c.zone}: ${c.name} is waiting. Add it or ignore it.`;
}

/* The problems of the last day with alarms, automations and Overwatch itself (report-problems.js). One part that cannot be
 * read must not stop the report. */
async function reportProblems({ timeZone, locale }, today) {
  const from = Date.now() - 86400000, reg = S.haRegistry, states = S.serverHaStates || {};
  const attempt = async (work, instead) => { try { return await work(); } catch (e) { console.warn("[HA-Overwatch] Daily report: part of the problems could not be read:", e.message); return instead; } };
  const clock = new Intl.DateTimeFormat(locale, { timeZone, weekday: "long", hour: "numeric", minute: "2-digit" });
  const nameOf = id => states[id]?.attributes?.friendly_name || id;
  // While Home Assistant is still starting, not everything is there yet: then nothing is said to be missing.
  const running = await attempt(async () => JSON.parse((await S._haApiRequest("GET", "/api/config")).body).state === "RUNNING", false);
  const services = running && await attempt(async () => Object.keys(JSON.parse((await S._haApiRequest("GET", "/api/services")).body).find(d => d.domain === "notify")?.services || {}), null);
  return attempt(async () => collectProblems({
    time: ms => clock.format(ms), nameOf, nameOfTarget: S.notifyTargetName,
    alarms: alarmsWithSensors(), missed: S.historyMissed(from, today), health: S.appHealth.since(from),
    automations: S.automationProblems.list().filter(p => Date.parse(p.last_at) >= from),
    unloaded: running ? await attempt(() => S.unloadedAutomations(), []) : [],
    known: target => (services ? services.includes(target.slice("notify.".length)) || S.isPlainMessageTarget(target) : null),
    pauseProblems: alarm => pauseEditor.problems(alarm, states),
    broken: id => running && (!states[id] || states[id].state === "unavailable"),
    cameraName: id => (states[id] && states[id].state !== "unavailable" ? nameOf(id) : null),
    cameraPath: id => _entityPath(reg, id),
  }), [{ area: "app", tone: "warn", count: 1, path: "", title: "Problems could not be looked up", text: "This report may miss problems with alarms and automations.", fix: "Look in the add-on's log in Home Assistant under Settings, Apps, HA Overwatch, Log." }]);
}

function _problemsText(problems) {
  if (!problems.length) return "- none";
  return Object.entries(AREAS).map(([area, title]) => [title, problems.filter(p => p.area === area)]).filter(([, own]) => own.length)
    .map(([title, own]) => `${title}:\n${own.map(p => `- ${p.title}${p.count > 1 ? ` (${p.count} times)` : ""}. ${p.text} ${p.fix}`).join("\n")}`).join("\n\n");
}

function renderDeviceChangesTemplate(tpl, changes, date, unavailable = [], { actions = [], unlinked = [], problems = [] } = {}) {
  const list = kind => {
    const items = changes.filter(c => c.kind === kind).map(c => `- ${c.text || _describe(c)}`);
    return items.length ? items.join("\n") : "- none";
  };
  const values = {
    date, count: String(changes.length),
    joined: list("joined"), new_zones: list("new_zone"), left: list("left"), needs_decision: list("needs_decision"),
    all: changes.map(c => `- ${c.text || _describe(c)}`).join("\n") || "- none",
    unavailable_count: String(unavailable.length),
    unavailable: _unavailableByZone(unavailable),
    action_count: String(actions.length),
    needs_action: actions.map(c => `- ${_actionText(c)}`).join("\n") || "- none",
    problem_count: String(problems.length),
    problems: _problemsText(problems),
    unlinked_count: String(unlinked.length),
    unlinked_zones: unlinked.map(z => `- ${z.name}: ${z.devices} device${z.devices === 1 ? "" : "s"}`).join("\n") || "- none",
  };
  return String(tpl || "").replace(/\{(date|count|joined|new_zones|left|needs_decision|all|unavailable_count|unavailable|action_count|needs_action|problem_count|problems|unlinked_count|unlinked_zones)\}/g, (_, k) => values[k]);
}
S.renderDeviceChangesTemplate = renderDeviceChangesTemplate;
S.haTimeZone = _timeZone;

// Sends the email now. test=true sends even with no changes and does not mark them sent.
async function sendDeviceChangesEmail({ test = false } = {}) {
  const settings = loadDeviceChangeSettings();
  if (!settings.email_service) throw new Error("No email service chosen");
  if (!S.haRegistry?.loaded) throw new Error("Home Assistant's device list is not loaded yet. Try again in a minute");
  const st = loadDeviceChanges();
  const report = collectReport(st, S.haRegistry, S.loadZones(), S.loadPins("door_pins"), unavailableZoneDevices(), S.deviceInbox());
  const { changes, actions, unavailable } = report;
  const now = new Date();
  const { timeZone, locale } = await S.mailOptions();
  const date = _localParts(now, timeZone).date;
  const problems = report.problems = await reportProblems({ timeZone, locale }, date);
  if (!changes.length && !unavailable.length && !actions.length && !problems.length && !test) return { sent: false, reason: "nothing to report" };
  const fill = tpl => renderDeviceChangesTemplate(tpl, changes, date, unavailable, report);
  const message = { subject: (test ? "[Test] " : "") + fill(settings.email_subject), text: fill(settings.email_body) };
  if (S.isEmailTarget(settings.email_service)) message.html = buildDeviceEmail({ ...report, ...await _links(), test, now, timeZone, locale, reason: dailyReason({ test, at: clockText(settings.email_time, locale) }) });
  const note = error => { if (!test) S.historyDaily({ day: date, target: settings.email_service, text: message.text, error, what: `${problems.length} problem${problems.length === 1 ? "" : "s"}, ${changes.length} changed, ${unavailable.length} in fault, ${actions.length} to sort out` }); };
  try { await S.sendHaMessage(settings.email_service, message); }
  catch (e) { note(e.message); throw e; }
  note("");
  if (!test) {
    const fresh = loadDeviceChanges();
    fresh.last_email_seq = Math.max(fresh.last_email_seq, 0, ...changes.map(c => c.seq));
    fresh.last_email_date = date;
    _noteDown(fresh, unavailable, date);
    saveDeviceChanges(fresh);
  }
  return { sent: true, count: changes.length, unavailable: unavailable.length };
}

// Remembers since when each device is in the report. One that works again is forgotten.
function _noteDown(st, unavailable, date) {
  st.down = Object.fromEntries(unavailable.map(u => [u.entity_id, st.down?.[u.entity_id] || date]));
}

// The report matters more than its links: without an address it goes without them, and says why.
async function _links() {
  const where = "Enter one in Home Assistant under Settings, System, Network.";
  try {
    const { base, outside } = await S.haWebAddress();
    if (!base) return { linkNote: `There are no links, because Home Assistant has no address for them. ${where}` };
    return { base, overwatch: await S.overwatchPage(), linkNote: outside ? "" : `The links only work at home, because Home Assistant has no address for use away from home. ${where}` };
  } catch (e) {
    console.warn("[HA-Overwatch] Daily report without links:", e.message);
    return { linkNote: "There are no links, because Home Assistant did not give its address." };
  }
}

async function _emailTick() {
  try {
    const settings = loadDeviceChangeSettings();
    if (!settings.email_service || !S.haListenerConnected) return;
    const tz = await _timeZone();
    const now = _localParts(new Date(), tz);
    const st = loadDeviceChanges();
    if (st.last_email_date === now.date || now.time < settings.email_time) return;
    const r = await sendDeviceChangesEmail();
    if (!r.sent) { st.last_email_date = now.date; _noteDown(st, [], now.date); saveDeviceChanges(st); }
    else console.log(`[HA-Overwatch] Daily report sent (${r.count} changes, ${r.unavailable} unavailable) via ${settings.email_service}`);
  } catch (e) {
    console.warn("[HA-Overwatch] Daily report failed:", e.message);
  }
}

if (require.main !== module && !process.env.OW_NO_TIMERS) {
  S.deviceChangesSeq = loadDeviceChanges().seq;
  setInterval(_emailTick, 60 * 1000).unref?.();
  // Zones the dashboards create for new HA areas appear after the registry change that caused
  // them, so look again every 10 minutes as well.
  setInterval(deviceChangesOnRegistry, 10 * 60 * 1000).unref?.();
}
