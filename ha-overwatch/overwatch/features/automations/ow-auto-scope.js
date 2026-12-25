/* HA Overwatch: what is ticked in an automation step's tree of floors, groups, zones and devices (D-078). What is ticked is
 * what is stored, as in an alarm (OW_AlarmMembers), so a zone or device added to it later is covered too: floors, groups and
 * zones in floor_ids, group_ids and zone_ids, and devices ticked one by one in device_ids. Steps saved before that listed
 * every device or switch; they are read as they were and stored the new way when something in the tree is changed.
 * OW_StepScope is pure (tests: scripts/test-step-scope.js); below it is the wiring for the Automation Editor. */
const OW_StepScope = (() => {
  const members = typeof OW_AlarmMembers !== "undefined" ? OW_AlarmMembers : require("../alarms/ow-alarm-members.js");
  const arr = v => (Array.isArray(v) ? v.filter(Boolean) : []);
  // Where a step kept its devices before device_ids.
  const OLD_LIST = { light: "entity_ids_zone", siren: "entity_ids", camera: "entity_ids", sensor: "entity_ids", door: "entity_ids" };

  // `devicesOf(zone)`: the ids of the zone's devices that this step can use. `slug(name)`: as in HA's entity ids.
  function view(step, home, devicesOf, slug) {
    const v = { floor_ids: arr(step.floor_ids), group_ids: arr(step.group_ids), zone_ids: arr(step.zone_ids), device_ids: arr(step.device_ids), other: [] };
    if (step.type === "arm") {
      const is = (list, start, name) => id => list.find(x => id === start + name(x))?.id;
      const byName = x => slug(x.name) || x.id;
      const kinds = [["floor", is(home.floors, "switch.overwatch_zone_floor_", f => f.id)], ["group", is(home.groups, "switch.overwatch_zone_group_", byName)], ["zone", is(home.zones, "switch.overwatch_zone_", byName)]];
      const left = new Set(arr(step.entity_ids));
      for (const [type, find] of kinds) for (const id of left) { const hit = find(id); if (hit) { members.set(v, home, type, hit, true); left.delete(id); } }
      v.other = [...left];
    } else {
      const inside = covered(v, home, devicesOf);
      arr(step[OLD_LIST[step.type]]).forEach(id => { if (!inside.has(id) && !v.device_ids.includes(id)) v.device_ids.push(id); });
    }
    return v;
  }

  const zonesIn = (v, home) => { const ids = members.covered(v, home); return home.zones.filter(z => ids.has(z.id)); };
  const covered = (v, home, devicesOf) => new Set(zonesIn(v, home).flatMap(devicesOf));
  const devices = (v, home, devicesOf) => [...new Set([...covered(v, home, devicesOf), ...v.device_ids])];
  const under = (home, type, id) => { const ids = members.zonesOf(home, type, id); return home.zones.filter(z => ids.includes(z.id)); };

  // "on": ticked, so what is added later counts too. "some": part of it, or all of it one by one.
  function state(v, home, devicesOf, type, id) {
    if (type === "device") return v.device_ids.includes(id) || covered(v, home, devicesOf).has(id) ? "on" : "off";
    const own = members.state(v, home, type, id);
    return own === "off" && under(home, type, id).some(z => devicesOf(z).some(d => v.device_ids.includes(d))) ? "some" : own;
  }

  function set(v, home, devicesOf, type, id, on) {
    if (type !== "device") {
      const inside = new Set(under(home, type, id).flatMap(devicesOf));
      members.set(v, home, type, id, on);
      v.device_ids = v.device_ids.filter(d => !inside.has(d));
    } else if (on) {
      if (state(v, home, devicesOf, type, id) !== "on") v.device_ids.push(id);
    } else {
      // Its zone is not ticked as a whole any more: the zone's other devices stay, one by one.
      const split = zonesIn(v, home).filter(z => devicesOf(z).includes(id));
      split.forEach(z => members.set(v, home, "zone", z.id, false));
      v.device_ids = [...new Set([...v.device_ids, ...split.flatMap(devicesOf)])].filter(d => d !== id);
    }
  }

  function store(step, v) {
    for (const k of ["floor_ids", "group_ids", "zone_ids", "device_ids"]) step[k] = v[k];
    if (step.type === "arm") step.entity_ids = v.other;
    else if (OLD_LIST[step.type]) step[OLD_LIST[step.type]] = [];
  }

  return { view, zonesIn, devices, state, set, store };
})();
if (typeof module !== "undefined") module.exports = OW_StepScope;

if (typeof window !== "undefined") (function () {
'use strict';
const AU = window.OW_AutoInternal || (window.OW_AutoInternal = {});

AU.stepView = stepView;
AU.stepState = (step, type, id) => OW_StepScope.state(stepView(step), AU.home(), devicesOf(step), type, id);
AU.stepZones = step => OW_StepScope.zonesIn(stepView(step), AU.home());
AU.stepDevices = step => OW_StepScope.devices(stepView(step), AU.home(), devicesOf(step));
AU.wireStepScope = wireStepScope;

const shown = (z, ids) => (ids || []).filter(id => id && !AU.isEntityGhostedInZone(z, id) && !AU.isEntityGhostedAnywhere(id));
// A zone does not start anything by a sensor about the device itself (D-089). Ticked by itself, such a sensor does.
const detecting = ids => ids.filter(id => !owStatusWords(AU.haStates()[id]));
const DEVICES = {
  light: z => shown(z, z.lights), siren: z => shown(z, z.sirens), camera: z => shown(z, z.cameras),
  sensor: z => detecting(shown(z, z.sensors)), door: z => AU.doorSensorsForZone(z.id), zone: z => detecting(AU.zoneTriggerSensorIds(z, true)),
};
function devicesOf(step) { return DEVICES[step.type] || (() => []); }
function stepView(step) { return OW_StepScope.view(step, AU.home(), devicesOf(step), AU.nameSlug); }

// `attrs`: the data attribute that holds the id on each kind of box, { floor, group, zone, device }.
function wireStepScope(root, step, attrs, changed) {
  if (!root) return;
  const boxes = Object.entries(attrs).flatMap(([type, attr]) => [...root.querySelectorAll(`[${attr}]`)].map(cb => ({ cb, type, id: cb.getAttribute(attr) })));
  function paint() {
    const v = stepView(step), home = AU.home(), known = new Map();
    boxes.forEach(({ cb, type, id }) => {
      const key = `${type} ${id}`;
      if (!known.has(key)) known.set(key, OW_StepScope.state(v, home, devicesOf(step), type, id));
      cb.checked = known.get(key) === 'on';
      cb.indeterminate = known.get(key) === 'some';
    });
  }
  boxes.forEach(({ cb, type, id }) => cb.onchange = () => {
    const v = stepView(step);
    OW_StepScope.set(v, AU.home(), devicesOf(step), type, id, cb.checked);
    OW_StepScope.store(step, v);
    paint();
    changed?.();
  });
  paint();
}
})();
