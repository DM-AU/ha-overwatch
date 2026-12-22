/* HA Overwatch server: what is not watched yet just after arming (D-045).
 * - Leaving delay: zones a person armed with an alarm that has one are not watched until it ends (the alarm is Arming).
 * - A door or window that is open when its zone is armed is not watched until it closes.
 * createAlarmArming() has no I/O of its own, so scripts/test-alarm-arming.js can run it without HA. */

/* deps: load() -> saved, save(data), log(text), now() */
function createAlarmArming(deps) {
  const now = deps.now || Date.now;
  const saved = deps.load() || {};
  const leaving = new Map(Object.entries(saved.leaving || {})); // alarm id -> { ends_at, zones: [zone id] }
  const open = new Map(Object.entries(saved.open || {}));       // zone id -> [entity id]

  const save = () => deps.save({ leaving: Object.fromEntries(leaving), open: Object.fromEntries(open) });

  // The newest instruction for a zone counts, so it leaves any delay it was in. except: this alarm's own delay stays.
  function release(zoneIds, except) {
    let changed = false;
    for (const [id, l] of leaving) {
      if (id === except) continue;
      const rest = l.zones.filter(z => !zoneIds.has(z));
      if (rest.length === l.zones.length) continue;
      changed = true;
      if (rest.length) l.zones = rest; else leaving.delete(id);
    }
    return changed;
  }

  /* Someone or something armed or disarmed an alarm. zones: [{ id, on }] as they were just before.
   * An automation arms at once: nobody is there to leave. */
  function onCommand({ id, on, person, delayMs, zones }) {
    const ids = new Set(zones.map(z => z.id));
    const delay = on && person && delayMs > 0;
    let changed = release(ids, delay ? id : null);
    if (delay && !leaving.has(id)) {
      const fresh = zones.filter(z => z.on === false).map(z => z.id);
      if (fresh.length) {
        leaving.set(id, { ends_at: now() + delayMs, zones: fresh });
        deps.log(`Alarm ${id} arming, leaving delay ${delayMs / 1000} s`);
        changed = true;
      }
    }
    if (changed) save();
  }

  // A zone's switch changed. openIds: its doors and windows that are open now.
  function onZoneFlip(zoneId, on, openIds) {
    let changed = open.delete(zoneId);
    if (!on && release(new Set([zoneId]))) changed = true;
    if (on && openIds.length) {
      open.set(zoneId, openIds);
      deps.log(`Zone ${zoneId} armed with something open, watched once closed: ${openIds.join(", ")}`);
      changed = true;
    }
    if (changed) save();
  }

  // isOpen(entity id) -> true | false | null (null: not reported, so nothing is decided)
  function refresh(isOpen) {
    let changed = false;
    for (const [id, l] of leaving) if (now() >= l.ends_at) { leaving.delete(id); changed = true; deps.log(`Alarm ${id} leaving delay over`); }
    for (const [zone, ids] of open) {
      const rest = ids.filter(e => isOpen(e) !== false);
      if (rest.length === ids.length) continue;
      changed = true;
      if (rest.length) open.set(zone, rest); else open.delete(zone);
    }
    if (changed) save();
  }

  const isLeaving = zoneId => [...leaving.values()].some(l => l.zones.includes(zoneId) && now() < l.ends_at);

  return {
    onCommand, onZoneFlip, refresh, isLeaving,
    openIn: zoneId => open.get(zoneId) || [],
    endsAt: id => { const l = leaving.get(id); return l && now() < l.ends_at ? l.ends_at : null; },
    nextDeadline: () => (leaving.size ? Math.min(...[...leaving.values()].map(l => l.ends_at)) : null),
  };
}

module.exports = { createAlarmArming };
