/* HA Overwatch server: what the floors, groups, zones and single devices ticked in an automation's step stand for (D-078).
 * A step stores what was ticked, in floor_ids, group_ids and zone_ids as in an alarm (features/alarms/ow-alarm-members.js),
 * and in device_ids the devices ticked one by one. `home` is { zones, groups, floors }. */
const crypto = require("crypto");
const S = require("./shared");
const members = require("../../features/alarms/ow-alarm-members");

const LISTS = ["floor_ids", "group_ids", "zone_ids"];
const list = v => (Array.isArray(v) ? v.filter(Boolean) : []);
const uniq = ids => [...new Set(ids.filter(Boolean))];
const scopeOf = step => Object.fromEntries(LISTS.map(k => [k, list(step?.[k])]));
const slug = x => S.nameSlug(x.name) || x.id;

const hasScope = step => LISTS.some(k => list(step?.[k]).length);
// Whether anything at all was ticked: a step whose zones have all been deleted must do nothing, not count as "any zone".
const hasSelection = step => hasScope(step) || list(step?.device_ids).length > 0;

function zonesOf(step, home) {
  return [...members.covered(scopeOf(step), home)].map(id => home.zones.find(z => z.id === id)).filter(Boolean);
}
const zoneSwitches = (step, home) => zonesOf(step, home).map(z => `switch.overwatch_zone_${slug(z)}`);
const zoneSensors  = (step, home) => zonesOf(step, home).map(z => `binary_sensor.overwatch_zone_${slug(z)}_triggered`);

// What to switch to arm or disarm what was ticked. The floor and group switches are for show and for a zone made a moment
// ago: only those ticked as a whole, because a switch acts on every zone it has at that time.
function armSwitches(step, home) {
  const whole = { ...scopeOf(step), zone_ids: [] };
  const groups = home.groups.filter(g => members.state(whole, home, "group", g.id) === "on");
  return uniq([
    ...home.floors.filter(f => whole.floor_ids.includes(f.id)).map(f => `switch.overwatch_zone_floor_${f.id}`),
    ...groups.map(g => `switch.overwatch_zone_group_${slug(g)}`),
    ...zoneSwitches(step, home),
  ]);
}

const _doorSensor = pin => String(pin?.sensor_entity || pin?.sensor_entity_id || pin?.entity_id || "").trim();
// The sensors that trigger a zone, its doors' included, and the doors' alone. zonesForAutomations works them out up front.
function _sourcesOf(zone, pins = S.loadPins?.("door_pins") || [], ghosted = S.ghostedEntityIds?.(S.loadZones()) || new Set()) {
  if (!S.zoneTriggerSourceIds) return { trigger_ids: list(zone.sensors), door_ids: [] };
  const linked = pins.filter(p => S.doorPinLinkedZoneIds(p).includes(String(zone.id)));
  return {
    trigger_ids: S.zoneTriggerSourceIds(zone, pins, ghosted),
    door_ids: uniq(linked.map(_doorSensor)).filter(id => !ghosted.has(id)),
  };
}
function sourcesOf(zone) { return zone.trigger_ids ? zone : _sourcesOf(zone); }

// The devices a Sensor or Door / Window trigger watches.
function sensorIds(t, home) {
  const own = z => (t.type === "sensor" ? sourcesOf(z).trigger_ids.filter(id => list(z.sensors).includes(id)) : sourcesOf(z).door_ids);
  return uniq([...list(t.entity_ids), ...zonesOf(t, home).flatMap(own), ...list(t.device_ids)]);
}

// Everything about the home that decides what an automation contains; what the sync compares.
function homeForAutomations() {
  const zones = S.loadZones(), pins = S.loadPins("door_pins"), ghosted = S.ghostedEntityIds(zones);
  return {
    zones: zones.map(z => ({
      id: z.id, name: z.name || "", floor_id: z.floor_id || null,
      sensors: list(z.sensors), lights: list(z.lights), sirens: list(z.sirens), cameras: list(z.cameras),
      ha_excluded_entities: list(z.ha_excluded_entities), ..._sourcesOf(z, pins, ghosted),
    })),
    groups: S.loadGroups().map(g => ({ id: g.id, name: g.name || "", zone_ids: list(g.zone_ids) })),
    floors: S.loadFloors().map(f => ({ id: f.id, name: f.name || "" })),
  };
}

/* ── Was it changed in Home Assistant? ── */
const _sorted = v => (Array.isArray(v) ? v.map(_sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, _sorted(v[k])])) : v);
function fingerprint(auto) {
  const { alias, mode, triggers, conditions, actions } = JSON.parse(JSON.stringify(auto));
  return crypto.createHash("sha1").update(JSON.stringify(_sorted({ alias, mode, triggers, conditions, actions }))).digest("hex").slice(0, 12);
}
// Kept in what Overwatch sends, so an edit made in Home Assistant itself shows later.
function stamp(auto) { auto.variables.ow_built = fingerprint(auto); return auto; }

// The steps without the entities they work on, to compare with an automation from before stamps existed.
function _shape(v, ids) {
  if (Array.isArray(v)) return v.map(x => _shape(x, ids));
  if (typeof v === "string") return v.includes("{{") ? "{{}}" : v;
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.keys(v).sort().map(k => {
    if (k !== "entity_id") return [k, _shape(v[k], ids)];
    [].concat(v[k]).forEach(id => ids.add(id));
    return [k, null];
  }));
}
// `made` is what Overwatch would have sent for it. Entities HA has that `made` lacks were added by hand, except the zone
// group sensors and cameras that older versions sent.
function editedInHA(auto, made) {
  if (auto.variables?.ow_built) return auto.variables.ow_built !== fingerprint(auto);
  const steps = a => ({ mode: a.mode, triggers: a.triggers, conditions: a.conditions, actions: a.actions });
  const has = new Set(), wants = new Set();
  const same = JSON.stringify(_shape(steps(auto), has)) === JSON.stringify(_shape(JSON.parse(JSON.stringify(steps(made))), wants));
  return !same || [...has].some(id => !wants.has(id) && !/^(camera\.|(binary_sensor|switch)\.overwatch_zone_)/.test(String(id)));
}

module.exports = { hasScope, hasSelection, zonesOf, zoneSwitches, zoneSensors, armSwitches, sourcesOf, sensorIds, homeForAutomations, stamp, editedInHA };
