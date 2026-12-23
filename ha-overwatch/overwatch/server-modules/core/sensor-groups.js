/* HA Overwatch server: a Home Assistant sensor group is on for as long as any sensor in it is, and does not say which.
 * These look inside it. No I/O, so scripts/test-sensor-groups.js can run it without HA.
 * states: entity id -> HA state, isOn(state) -> true while it detects something, typeOf(id, state) -> "door", "motion"... */
function createSensorGroups({ states, isOn, typeOf }) {
  // The sensors in a group that are on, or the entity itself when it is not a group or none in it is known to be on.
  function activeIn(id) {
    const ids = states()[id]?.attributes?.entity_id;
    const on = (Array.isArray(ids) ? ids : []).filter(m => states()[m] && isOn(states()[m].state));
    return on.length ? on : [id];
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

  return { activeIn, withMembers };
}

module.exports = { createSensorGroups };
