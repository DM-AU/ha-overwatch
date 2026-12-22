/* HA Overwatch: which zones an alarm covers, chosen as everything, a floor, a group or single zones (D-018).
 * What is ticked is what is stored, so a zone added to a chosen floor or group later is covered too.
 * Pure functions: `home` is { zones, groups, floors }. Tests: scripts/test-alarm-members.js. */
const OW_AlarmMembers = (() => {
  const ALL = "*";
  const lists = mem => [mem.floor_ids, mem.group_ids, mem.zone_ids];
  const isAll = mem => lists(mem).some(l => l.includes(ALL));
  // A zone with no floor belongs to the first one, as on the map.
  const onFloor = (home, floorId) => home.zones.filter(z => (z.floor_id || home.floors[0]?.id) === floorId).map(z => z.id);
  const inGroup = (home, groupId) => {
    const known = new Set(home.zones.map(z => z.id));
    return (home.groups.find(g => g.id === groupId)?.zone_ids || []).filter(id => known.has(id));
  };

  function zonesOf(home, type, id) {
    if (type === "all") return home.zones.map(z => z.id);
    if (type === "floor") return onFloor(home, id);
    if (type === "group") return inGroup(home, id);
    return [id];
  }

  function covered(mem, home) {
    if (isAll(mem)) return new Set(home.zones.map(z => z.id));
    const known = new Set(home.zones.map(z => z.id));
    return new Set([
      ...mem.floor_ids.flatMap(id => onFloor(home, id)),
      ...mem.group_ids.flatMap(id => inGroup(home, id)),
      ...mem.zone_ids.filter(id => known.has(id)),
    ]);
  }

  // "on": chosen, so later additions count too. "some": part of it, or all of it zone by zone.
  function state(mem, home, type, id) {
    const zones = zonesOf(home, type, id);
    if (isAll(mem)) return "on";
    const own = covered(mem, home);
    if (type === "zone") return own.has(id) ? "on" : "off";
    if (type === "floor" && mem.floor_ids.includes(id)) return "on";
    if (type === "group") {
      if (mem.group_ids.includes(id)) return "on";
      const byFloor = new Set(mem.floor_ids.flatMap(f => onFloor(home, f)));
      if (zones.length && zones.every(z => byFloor.has(z))) return "on";
    }
    return zones.some(z => own.has(z)) ? "some" : "off";
  }

  function store(mem, floors, groups, zones) {
    mem.floor_ids = [...floors];
    mem.group_ids = [...groups];
    mem.zone_ids = [...zones];
  }

  function add(mem, home, type, id) {
    if (isAll(mem)) return;
    if (type === "all") { store(mem, [], [], [ALL]); return; }
    const floors = new Set(mem.floor_ids), groups = new Set(mem.group_ids), zones = new Set(mem.zone_ids);
    if (type === "zone") { if (!covered(mem, home).has(id)) zones.add(id); }
    else {
      const inside = new Set(zonesOf(home, type, id));
      (type === "floor" ? floors : groups).add(id);
      inside.forEach(z => zones.delete(z));
      if (type === "floor") for (const g of groups) if (inGroup(home, g).every(z => inside.has(z))) groups.delete(g);
    }
    store(mem, floors, groups, zones);
  }

  // Taking something out splits any floor or group it is part of into the parts that stay.
  function remove(mem, home, type, id) {
    const out = new Set(zonesOf(home, type, id));
    let floors = new Set(mem.floor_ids), groups = new Set(mem.group_ids), zones = new Set(mem.zone_ids);
    const split = ids => {
      const left = new Set(ids);
      for (const g of home.groups) {
        const own = inGroup(home, g.id);
        if (own.length && own.every(z => ids.includes(z) && !out.has(z))) { groups.add(g.id); own.forEach(z => left.delete(z)); }
      }
      left.forEach(z => zones.add(z));
    };
    if (isAll(mem)) {
      floors = new Set(home.floors.map(f => f.id));
      groups = new Set();
      zones = new Set();
      const onAFloor = new Set([...floors].flatMap(f => onFloor(home, f)));
      split(home.zones.map(z => z.id).filter(z => !onAFloor.has(z)));
    }
    for (const f of [...floors]) {
      const own = onFloor(home, f);
      if ((type === "floor" && f === id) || own.some(z => out.has(z))) { floors.delete(f); split(own); }
    }
    for (const g of [...groups]) {
      const own = inGroup(home, g);
      if ((type === "group" && g === id) || own.some(z => out.has(z))) { groups.delete(g); own.forEach(z => zones.add(z)); }
    }
    out.forEach(z => zones.delete(z));
    store(mem, floors, groups, type === "all" ? [] : zones);
  }

  return { covered, state, isAll, set: (mem, home, type, id, on) => (on ? add : remove)(mem, home, type, id) };
})();
if (typeof module !== "undefined") module.exports = OW_AlarmMembers;
