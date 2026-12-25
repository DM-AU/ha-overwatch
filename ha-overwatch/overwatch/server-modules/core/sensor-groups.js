/* HA Overwatch server: a Home Assistant sensor group is on for as long as any sensor in it is, and does not say which.
 * These look inside it. No I/O, so scripts/test-sensor-groups.js can run it without HA.
 * states: entity id -> HA state, isOn(state) -> true while it detects something, typeOf(id, state) -> "door", "motion"... */
const MOVES = ["person", "animal", "vehicle", "motion"];

function createSensorGroups({ states, isOn, typeOf }) {
  // The sensors in a group that are on, or the entity itself when it is not a group or none in it is known to be on.
  function activeIn(id) {
    const ids = states()[id]?.attributes?.entity_id;
    const on = (Array.isArray(ids) ? ids : []).filter(m => states()[m] && isOn(states()[m].state));
    return on.length ? on : [id];
  }

  function leavesOf(id, seen = []) {
    const ids = states()[id]?.attributes?.entity_id;
    if (!Array.isArray(ids)) return [id];
    return seen.includes(id) ? [] : ids.flatMap(m => leavesOf(m, [...seen, id]));
  }

  // The movement sensors in a group, also in a group inside it: a group can hold doors too, and an opening door is not
  // someone moving. The entity itself when it is not a group, or when nothing in it can be told apart.
  function movementIn(id) {
    const inside = leavesOf(id), types = inside.map(m => typeOf(m, states()[m]));
    const moving = inside.filter((m, i) => MOVES.includes(types[i]));
    if (!inside.length || inside[0] === id) return [id];
    return moving.length || types.some(t => t === "door" || t === "window") ? moving : [id];
  }

  // A zone's matches with each group replaced by what in it is on, such as the door in a group of doors and motion.
  // unwatched: sensors to leave out, such as a door that was open when the zone was armed.
  function withMembers(zone, unwatched = []) {
    const found = new Map();
    for (const m of zone.matches) {
      const inside = activeIn(m.entity_id).filter(id => id !== m.entity_id && !unwatched.includes(id)).map(id => {
        const st = states()[id];
        return { entity_id: id, type: typeOf(id, st), state: st.state, name: st.attributes?.friendly_name || null, last_changed: st.last_changed || null, last_updated: st.last_updated || null };
      }).filter(x => x.type);
      for (const x of inside.length ? inside : [m]) found.set(x.entity_id, x);
    }
    return { ...zone, matches: [...found.values()] };
  }

  return { activeIn, movementIn, withMembers };
}

module.exports = { createSensorGroups };
