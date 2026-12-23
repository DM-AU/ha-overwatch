/* HA Overwatch server: the door and lock log (issue #33, D-074).
 * Every door, gate, garage door and lock that a zone or door pin uses is logged when it opens, closes, locks or unlocks,
 * with who or what did it where that can be known. Kept for KEEP_DAYS in config/door_log.json, so it survives a restart
 * and every dashboard shows the same log.
 * createDoorLog() has no I/O of its own, so scripts/test-door-log.js can run it without HA. */

const KEEP_DAYS = 30;
const MAX_ENTRIES = 5000;
const PRESS_MS = 15000;    // a lock follows a press on a dashboard within this time

const OPEN_CLASSES = new Set(["door", "garage_door", "window", "opening"]);
const COVER_CLASSES = new Set(["door", "garage", "gate"]);
const GONE = new Set(["unavailable", "unknown", "", undefined, null]);

// What a change means, or null when it is not one to log. kind: door, lock or cover.
function describe(entityId, oldState, newState, attrs = {}) {
  const domain = entityId.split(".")[0];
  if (oldState === newState) return null;
  if (newState === "unavailable") return { kind: domain === "lock" ? "lock" : "door", action: "offline", text: "went offline (Fault)" };
  // Coming back from offline is not an open or a close.
  if (GONE.has(oldState) || GONE.has(newState)) return null;
  if (domain === "binary_sensor") {
    if (newState === "on") return { kind: "door", action: "opened", text: "opened" };
    if (newState === "off") return { kind: "door", action: "closed", text: "closed" };
    return null;
  }
  if (domain === "lock") {
    const text = { locked: "locked", unlocked: "unlocked", open: "opened", jammed: "jammed" }[newState];
    return text ? { kind: "lock", action: newState, text } : null;   // locking and unlocking: wait for the result
  }
  if (domain === "cover") {
    if (newState === "open") return { kind: "cover", action: "opened", text: "opened" };
    if (newState === "closed") return { kind: "cover", action: "closed", text: "closed" };
    return null;   // opening and closing: wait for the result
  }
  return null;
}

// Doors and locks worth logging: door pins' sensors and controls, and a zone's door sensors, locks and door covers.
function doorEntities(zones, doorPins, states) {
  const out = new Map();   // entity id -> zone names
  const add = (id, zone) => {
    if (typeof id !== "string" || !id) return;
    if (!out.has(id)) out.set(id, new Set());
    if (zone) out.get(id).add(zone.name || zone.id);
  };
  const zoneById = new Map(zones.map(z => [z.id, z]));
  for (const pin of doorPins) {
    const linked = [...new Set([...(pin.zone_ids || []), pin.zone_id].filter(Boolean))].map(id => zoneById.get(id)).filter(Boolean);
    for (const id of [pin.sensor_entity, pin.control_entity]) {
      if (!id) continue;
      add(id, null);
      linked.forEach(z => add(id, z));
    }
  }
  for (const zone of zones) {
    const ghosted = new Set(zone.ha_excluded_entities || []);
    for (const id of zone.sensors || []) {
      if (typeof id !== "string" || ghosted.has(id)) continue;
      const domain = id.split(".")[0], cls = states[id]?.attributes?.device_class;
      if (domain === "lock" || (domain === "binary_sensor" && OPEN_CLASSES.has(cls)) || (domain === "cover" && COVER_CLASSES.has(cls))) add(id, zone);
    }
  }
  return out;
}

/* deps: load() -> saved list, save(list), now() */
function createDoorLog(deps) {
  const now = deps.now || Date.now;
  let entries = Array.isArray(deps.load?.()) ? deps.load() : [];
  let seq = entries.reduce((m, e) => Math.max(m, e.seq || 0), 0);
  const presses = new Map();   // entity id -> { at, by } from a dashboard button

  function prune() {
    const cutoff = now() - KEEP_DAYS * 86400000;
    entries = entries.filter(e => Date.parse(e.at) >= cutoff).slice(-MAX_ENTRIES);
  }

  // A dashboard asked HA to lock, unlock, open or close these. HA sees the add-on's own user behind it.
  function notePress(entityIds, by) {
    for (const id of entityIds) presses.set(id, { at: now(), by });
  }

  // source: { by, sure } from who-changed.js, or null for a sensor, which nobody turns.
  function record({ entity_id, name, zones, old_state, new_state, attributes, source }) {
    const what = describe(entity_id, old_state, new_state, attributes);
    if (!what) return null;
    let by = null;
    const press = presses.get(entity_id), pressed = press && now() - press.at <= PRESS_MS;
    if (what.action === "offline") { /* a Fault has no who */ }
    else if (what.kind === "door") {
      // A sensor has no who, unless its door was just opened from a dashboard with the door pin's control.
      if (pressed) { by = press.by; presses.delete(entity_id); }
    } else {
      if (source?.sure) by = source.by;
      else if (pressed) by = press.by;
      else if (attributes?.changed_by) by = `by ${attributes.changed_by}`;   // a lock's own record, such as a keypad user
      else if (!source || /unidentified/.test(source.by)) by = what.kind === "lock" ? "at the lock, or by its own app" : "at the door, or by its own app";
      else by = source?.by || null;
      presses.delete(entity_id);
    }
    const entry = { seq: ++seq, at: new Date(now()).toISOString(), entity_id, name: name || entity_id, zones: zones || [], kind: what.kind, action: what.action, text: what.text, by };
    entries.push(entry);
    prune();
    deps.save?.(entries);
    return entry;
  }

  // Newest first. since: only entries after this sequence number.
  function list({ since = 0, limit = 300 } = {}) {
    const out = [];
    for (let i = entries.length - 1; i >= 0 && out.length < limit; i--) {
      if (entries[i].seq <= since) break;
      out.push(entries[i]);
    }
    return out;
  }

  return { record, notePress, list, seq: () => seq };
}

module.exports = { createDoorLog, describe, doorEntities, KEEP_DAYS };
