/* HA Overwatch server: an alarm pauses when someone goes out (D-047).
 * Someone goes out when a chosen door opens while, or just after, a chosen inside sensor saw them. The pause is an
 * ordinary "disarm for" timer (alarm-timers.js), so it shows, stops and survives a restart like any other.
 * createAlarmPause() has no I/O, so scripts/test-alarm-pause.js can run it without HA. */

const SEEN_WITHIN_MS = 60000; // how long after the inside sensor clears a door still counts as opened from inside
const MAX_MINUTES = 24 * 60;

/* deps: listAlarms() -> [{ id, on, pause: { minutes, doors, motion, not_while: [alarm id] } }]
 *       isActive(state) -> bool: open for a door, motion for a sensor
 *       isBusy(id) -> bool: the alarm is Arming, Pending or Triggered
 *       pauseFor(id, minutes, doorEntityId), getState(entityId) -> state or undefined, now()
 *       movementIn(entityId) -> [entityId]: the movement sensors in a sensor group, or the sensor itself
 *       doorOpened(id, doorEntityId): a chosen door opened, whoever did it: an alarm disarmed for a door waits for this one too
 *       notPaused(id, doorEntityId): a chosen door opened on an alarm that is on, but nobody was seen inside */
function createAlarmPause(deps) {
  const now = deps.now || Date.now;
  const movementIn = deps.movementIn || (id => [id]);
  const lastSeen = new Map(); // inside sensor -> when its detection ended
  const known = state => !!state && !["unavailable", "unknown"].includes(state);

  // Only a change that was really seen counts: HA restarting or a device coming back online is not someone moving.
  // flicker: this opening is not one (door-flicker.js).
  function onState(entityId, from, to, flicker) {
    if (!known(from) || from === to) return;
    const was = deps.isActive(from), is = known(to) && deps.isActive(to);
    if (was && !is && known(to)) lastSeen.set(entityId, now());
    if (was || !is || flicker) return;
    for (const alarm of deps.listAlarms()) {
      const p = alarm.pause;
      const minutes = Math.min(Number(p?.minutes) || 0, MAX_MINUTES);
      if (!(minutes > 0) || !(p.doors || []).includes(entityId)) continue;
      deps.doorOpened?.(alarm.id, entityId);
      if (!seenInside(p.motion || [])) { if (alarm.on) deps.notPaused?.(alarm.id, entityId); continue; }
      if (deps.isBusy(alarm.id)) continue;
      const others = p.not_while || [];
      if (others.length && deps.listAlarms().some(a => a.id !== alarm.id && others.includes(a.id) && a.on)) continue;
      deps.pauseFor(alarm.id, minutes, entityId);
    }
  }

  const seenInside = sensors => sensors.flatMap(movementIn).some(id => {
    const state = deps.getState(id);
    return (known(state) && deps.isActive(state)) || now() - (lastSeen.get(id) ?? -Infinity) <= SEEN_WITHIN_MS;
  });

  return { onState };
}

module.exports = { createAlarmPause, SEEN_WITHIN_MS };
