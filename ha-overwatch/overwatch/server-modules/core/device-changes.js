/* HA Overwatch server: device changes report (issue #39, D-035).
 * Part of the server, loaded by server.js after the other core parts. Names shared with other
 * parts are on S (see README.md in this folder).
 *
 * Each time HA's registry finishes loading, this compares, for every zone linked to an HA area,
 * which devices (and device-less entities) are in that area with the last time it looked, and
 * records what joined or left. It also flags entities a zone still uses that HA no longer has,
 * or that moved out of the zone's area: those "need a decision" (removing them stays a manual
 * Sync in the zone editor, D-030). The very first run only records a baseline.
 *
 * Where changes go:
 *   - every dashboard's event log (Devices category), via /ow/device-changes and the health check,
 *   - an optional HA notification (persistent_notification, one card replaced on each change),
 *   - a daily email at a set time through an HA notify service, only on days with changes,
 *     from an editable subject and body template.
 */
const fs   = require("fs");
const path = require("path");
const S = require("./shared");

S.deviceChangesOnRegistry = deviceChangesOnRegistry;
S.loadDeviceChanges = loadDeviceChanges;
S.loadDeviceChangeSettings = loadDeviceChangeSettings;
S.saveDeviceChangeSettings = saveDeviceChangeSettings;
S.sendDeviceChangesEmail = sendDeviceChangesEmail;
S.deviceChangesSeq = 0;

const STATE_REL    = path.join("config", "device-changes.json");
const SETTINGS_REL = path.join("config", "device-changes-settings.json");
const MAX_CHANGES  = 500;
const KEEP_DAYS    = 30;

const DEFAULT_SETTINGS = {
  ha_notification: false,       // HA notification bell, off by default
  email_service: "",            // e.g. "notify.smtp"; empty = no email
  email_time: "08:00",          // local time (HA's time zone)
  email_subject: "HA Overwatch: device changes for {date}",
  email_body: "Device changes in the last day ({count}):\n\nJoined:\n{joined}\n\nNew zones:\n{new_zones}\n\nLeft:\n{left}\n\nNeeds a decision (open the zone editor and press Sync, or put the device back):\n{needs_decision}\n\nUnavailable now ({unavailable_count}):\n{unavailable}\n",
};

function _read(rel, fallback) { try { return JSON.parse(fs.readFileSync(S.safeDataPath(rel), "utf8")); } catch { return fallback; } }
function _write(rel, data) {
  const p = S.safeDataPath(rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 2), "utf8");
}

// The default body before unavailable devices were added; a saved copy of it is upgraded.
const OLD_DEFAULT_BODY = "Device changes in the last day ({count}):\n\nJoined:\n{joined}\n\nNew zones:\n{new_zones}\n\nLeft:\n{left}\n\nNeeds a decision (open the zone editor and press Sync, or put the device back):\n{needs_decision}\n";

function loadDeviceChangeSettings() {
  const s = { ...DEFAULT_SETTINGS, ..._read(SETTINGS_REL, {}) };
  if (s.email_body === OLD_DEFAULT_BODY) s.email_body = DEFAULT_SETTINGS.email_body;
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
    if (svc && !/^notify\.[a-z0-9_]+$/.test(svc)) throw new Error("Email service must be a notify service, such as notify.smtp");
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
//          seq, last_email_date, last_email_seq }
function loadDeviceChanges() {
  const st = _read(STATE_REL, {});
  return {
    baseline: st.baseline === true,
    areas: st.areas && typeof st.areas === "object" ? st.areas : {},
    flagged: Array.isArray(st.flagged) ? st.flagged : [],
    changes: Array.isArray(st.changes) ? st.changes : [],
    seq: Number(st.seq) || 0,
    last_email_date: st.last_email_date || "",
    last_email_seq: Number(st.last_email_seq) || 0,
  };
}
function saveDeviceChanges(st) {
  const cutoff = Date.now() - KEEP_DAYS * 86400000;
  st.changes = st.changes.filter(c => Date.parse(c.ts) >= cutoff).slice(-MAX_CHANGES);
  _write(STATE_REL, st);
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

// Pure diff, exported for tests: returns { changes, areas, flagged } without touching disk.
function diffDeviceChanges(reg, zones, doorPins, prev) {
  const changes = [];
  const areas = {};
  const flagged = new Set();
  const areaName = id => (reg.areas || []).find(a => a.area_id === id)?.name || id;
  const entityById = new Map((reg.entities || []).map(e => [e.entity_id, e]));
  const deviceArea = new Map((reg.devices || []).map(d => [d.id, d.area_id || null]));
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
    for (const entityId of _zoneEntities(zone, doorPins)) {
      const ent = entityById.get(entityId);
      let reason = "";
      if (!ent) {
        // Entities without a registry entry (e.g. some YAML-defined ones) are only judged by
        // their state: present in HA's states means it still exists.
        const states = S.serverHaStates || {};
        if (Object.keys(states).length && !states[entityId]) reason = "removed from Home Assistant";
      } else if (zone.ha_area_id) {
        const area = ent.area_id || (ent.device_id ? deviceArea.get(ent.device_id) : null);
        if (area && area !== zone.ha_area_id) reason = `moved to area ${areaName(area)}`;
      }
      if (!reason) continue;
      const flagKey = `${zone.id}|${entityId}`;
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

function renderDeviceChangesTemplate(tpl, changes, date, unavailable = []) {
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
  };
  return String(tpl || "").replace(/\{(date|count|joined|new_zones|left|needs_decision|all|unavailable_count|unavailable)\}/g, (_, k) => values[k]);
}
S.renderDeviceChangesTemplate = renderDeviceChangesTemplate;

// Sends the email now. test=true sends even with no changes and does not mark them sent.
async function sendDeviceChangesEmail({ test = false } = {}) {
  const settings = loadDeviceChangeSettings();
  if (!settings.email_service) throw new Error("No email service chosen");
  const st = loadDeviceChanges();
  const pending = st.changes.filter(c => c.seq > st.last_email_seq);
  const unavailable = unavailableZoneDevices();
  // Sent on days with changes, or while any device a zone uses is unavailable.
  if (!pending.length && !unavailable.length && !test) return { sent: false, reason: "nothing to report" };
  const tz = await _timeZone();
  const date = _localParts(new Date(), tz).date;
  const sample = pending.length ? pending : [];
  const title = (test ? "[Test] " : "") + renderDeviceChangesTemplate(settings.email_subject, sample, date, unavailable);
  const message = renderDeviceChangesTemplate(settings.email_body, sample, date, unavailable);
  const service = settings.email_service.replace(/^notify\./, "");
  const r = await S._haApiRequest("POST", `/api/services/notify/${encodeURIComponent(service)}`, { title, message });
  if (r.status < 200 || r.status >= 300) throw new Error(`HA answered ${r.status}: ${String(r.body || "").slice(0, 200)}`);
  if (!test) {
    const fresh = loadDeviceChanges();
    fresh.last_email_seq = Math.max(fresh.last_email_seq, 0, ...pending.map(c => c.seq));
    fresh.last_email_date = date;
    saveDeviceChanges(fresh);
  }
  return { sent: true, count: pending.length, unavailable: unavailable.length };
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
    if (!r.sent) { st.last_email_date = now.date; saveDeviceChanges(st); }
    else console.log(`[HA-Overwatch] Device changes email sent (${r.count} changes, ${r.unavailable} unavailable) via ${settings.email_service}`);
  } catch (e) {
    console.warn("[HA-Overwatch] Device changes email failed:", e.message);
  }
}

if (require.main !== module && !process.env.OW_NO_TIMERS) {
  S.deviceChangesSeq = loadDeviceChanges().seq;
  setInterval(_emailTick, 60 * 1000).unref?.();
  // Zones the dashboards create for new HA areas appear after the registry change that caused
  // them, so look again every 10 minutes as well.
  setInterval(deviceChangesOnRegistry, 10 * 60 * 1000).unref?.();
}
