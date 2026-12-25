/* HA Overwatch server: what the floors, groups, zones and single devices ticked in an automation's step stand for (D-078).
 * A step stores what was ticked, in floor_ids, group_ids and zone_ids as in an alarm (features/alarms/ow-alarm-members.js),
 * and in device_ids the devices ticked one by one. `home` is { zones, groups, floors }. */
const crypto = require("crypto");
const S = require("./shared");
const members = require("../../features/alarms/ow-alarm-members");
require("./camera-merges");

const LISTS = ["floor_ids", "group_ids", "zone_ids"];
const list = v => (Array.isArray(v) ? v.filter(Boolean) : []);
// Without the copies of a merged camera whose detections were not chosen (D-091). Never by what is offline now: an
// automation in Home Assistant is only made again when the home changes.
const chosenOnly = ids => ids.filter(id => !S.cameraMerges.quiet(id, false));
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
    trigger_ids: chosenOnly(S.zoneTriggerSourceIds(zone, pins, ghosted)),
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
    ...(copiesNow().length && { copies: copiesNow() }),
  };
}

/* ── Away (D-079) ──
 * Away is anywhere but home: Home Assistant names the place when someone is in one of its other zones, such as "Work".
 * Not knowing where someone is, is not away. */
const NOT_AWAY = ["home", "unknown", "unavailable"];
const _notAway = NOT_AWAY.map(s => `'${s}'`).join(", ");
const _awayWho = /^(person|device_tracker)\./;
const isAway = (id, state) => state === "not_home" && _awayWho.test(String(id));
const awayExpr = id => `states('${id}') not in [${_notAway}]`;
const hereExpr = id => `states('${id}') in [${_notAway}]`;
// One each: a template is a trigger only when it becomes true, so going from one place to another is not leaving again.
const awayTriggers = (ids, forDur) => ids.map(id => ({ trigger: "template", value_template: `{{ ${awayExpr(id)} }}`, ...(forDur ? { for: forDur } : {}) }));
const awayCondition = id => ({ condition: "not", conditions: [{ condition: "state", entity_id: id, state: [...NOT_AWAY] }] });
const awayTriggerWho = t => ((t.trigger || t.platform) === "template" && /^\{\{ states\('([^']+)'\) not in \['home', /.exec(t.value_template || "")?.[1]) || null;

/* ── The copies of a merged camera (D-091) ──
 * One trigger for the same detection from each copy, or the automation would run once for each: "on" when the first is on,
 * "off" when none is on any more. */
let _copiesWere = null;
const copiesNow = () => S.cameraMerges.all.flatMap(m => m.sensors.map(g => g.ids).filter(ids => ids.length > 1));
function withCopies(groups, fn) { _copiesWere = groups || []; try { return fn(); } finally { _copiesWere = null; } }
function stateTriggers(entityIds, to, forDur) {
  const dur = forDur ? { for: forDur } : {}, ids = uniq(entityIds);
  const several = ["on", "off"].includes(to) ? (_copiesWere || copiesNow()).map(g => g.filter(id => ids.includes(id))).filter(g => g.length > 1) : [];
  const rest = several.length ? ids.filter(id => !several.flat().includes(id)) : entityIds;
  return [
    ...(rest.length ? [{ trigger: "state", entity_id: rest, to, ...dur }] : []),
    ...several.map(g => ({ trigger: "template", value_template: to === "on" ? `{{ ${g.map(id => `is_state('${id}', 'on')`).join(" or ")} }}`
      : `{{ ${g.map(id => `not is_state('${id}', 'on')`).join(" and ")} and (${g.map(id => `is_state('${id}', 'off')`).join(" or ")}) }}`, ...dur })),
  ];
}
// { entity_id, to } of a trigger made for copies, else null.
function copiesTriggerOf(t) {
  const m = (t.trigger || t.platform) === "template" && /^\{\{ (not )?is_state\('[^']+', 'on'\) (or|and) /.exec(t.value_template || "");
  return m && !!m[1] === (m[2] === "and") ? { entity_id: uniq([...t.value_template.matchAll(/is_state\('([^']+)'/g)].map(x => x[1])), to: m[1] ? "off" : "on" } : null;
}

// Automations sent before D-079 look for not_home. Returns one with Away as it is now, or null when it has none.
function withAway(auto) {
  let found = false;
  const old = (x, state) => { const ids = [].concat(x.entity_id || []); return ids.length && ids.every(id => isAway(id, state)) ? (found = true, ids) : null; };
  const triggers = [].concat(auto.triggers || []).flatMap(t => {
    const ids = (t.trigger || t.platform) === "state" && old(t, t.to);
    return ids ? awayTriggers(ids, t.for) : [t];
  });
  const conditions = [].concat(auto.conditions || []).flatMap(c => {
    const ids = c.condition === "state" && old(c, c.state);
    return ids ? ids.map(awayCondition) : [c];
  });
  return found ? { ...auto, triggers, conditions } : null;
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
  if (typeof v === "string") {
    if (!v.includes("{{")) return v;
    (v.match(/\b(person|device_tracker)\.\w+/g) || []).forEach(id => ids.add(id));
    return "{{}}";
  }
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
  auto = withAway(auto) || auto;
  const has = new Set(), wants = new Set();
  const same = JSON.stringify(_shape(steps(auto), has)) === JSON.stringify(_shape(JSON.parse(JSON.stringify(steps(made))), wants));
  return !same || [...has].some(id => !wants.has(id) && !/^(camera\.|(binary_sensor|switch)\.overwatch_zone_)/.test(String(id)));
}

module.exports = { stateTriggers, copiesTriggerOf, withCopies, hasScope, hasSelection, zonesOf, zoneSwitches, zoneSensors, armSwitches, sourcesOf, sensorIds, homeForAutomations, stamp, editedInHA,
  isAway, awayExpr, hereExpr, awayTriggers, awayCondition, awayTriggerWho, withAway };
