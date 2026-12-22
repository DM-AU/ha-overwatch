/* HA Overwatch: a group whose zones are on more than one floor (D-059). Every selector lists such a group under each of its
 * floors, and ticking it there means only its zones on that floor. That part is stored among `group_ids` as
 * "<group id>@<floor id>"; a plain group id is the whole group, whatever floors it is on.
 * Pure functions, used by the browser and the server: `home` is { zones, groups, floors }. Tests: scripts/test-group-floors.js. */
const OW_GroupFloors = (() => {
  // A zone with no floor belongs to the first one, as on the map.
  const floorOf = (home, zone) => zone.floor_id || home.floors[0]?.id;

  function split(home, ref) {
    const text = String(ref), at = text.lastIndexOf("@");
    if (at < 0 || home.groups.some(g => g.id === text)) return { group: text, floor: null };
    return { group: text.slice(0, at), floor: text.slice(at + 1) };
  }

  // The ids of the zones a group, or its part on one floor, has now.
  function zones(home, ref) {
    const { group, floor } = split(home, ref);
    const own = (home.groups.find(g => g.id === group)?.zone_ids || []).map(id => home.zones.find(z => z.id === id)).filter(Boolean);
    return own.filter(z => floor === null || floorOf(home, z) === floor).map(z => z.id);
  }

  const floors = (home, groupId) => [...new Set(zones(home, groupId).map(id => floorOf(home, home.zones.find(z => z.id === id))))];

  // What to store when a group is ticked under a floor: the group itself while all its zones are on that floor.
  const ref = (home, groupId, floorId) => (floorId && floors(home, groupId).length > 1 ? `${groupId}@${floorId}` : groupId);

  const isPart = (home, id) => split(home, id).floor !== null;

  // Whether a row is ticked: itself, or the whole group it is part of. A part saved before the group's other zones went
  // counts for the whole group.
  function chosen(home, ids, id) {
    if (ids.includes(id) || ids.includes(split(home, id).group)) return true;
    const own = zones(home, id), parts = ids.filter(x => split(home, x).group === split(home, id).group).flatMap(x => zones(home, x));
    return own.length > 0 && own.every(z => parts.includes(z));
  }

  function name(home, id) {
    const { group, floor } = split(home, id);
    const g = home.groups.find(x => x.id === group);
    if (!g) return null;
    const f = floor !== null && home.floors.find(x => x.id === floor);
    return f ? `${g.name || g.id} (${f.name || f.id})` : g.name || g.id;
  }

  return { split, zones, floors, ref, isPart, chosen, name };
})();
if (typeof module !== "undefined") module.exports = OW_GroupFloors;
