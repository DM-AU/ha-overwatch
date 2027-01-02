/* HA Overwatch server: a door sensor that flickers (D-152).
 * A magnet sensor can report closed and open again within a fraction of a second while the door moves. A door that is open again
 * this soon after it closed never closed, so nobody opened it. The first opening of a closed door always counts, at once.
 * createDoorFlicker() has no I/O, so scripts/test-door-flicker.js can run it without HA. */

const SETTLE_MS = 2000;

/* deps: isActive(state) -> bool, settled(entity): a sensor has stayed closed for SETTLE_MS, now(), later(fn, ms) */
function createDoorFlicker(deps) {
  const now = deps.now || Date.now, later = deps.later || setTimeout;
  const closedAt = new Map();   // sensor -> when it last went from open to closed
  const known = state => !!state && !["unavailable", "unknown"].includes(state);
  const justClosed = entity => now() - (closedAt.get(entity) ?? -Infinity) < SETTLE_MS;

  // Returns true for an opening that is only a flicker. Locks and covers don't flicker: their state is what they were told to do.
  function onState(entity, from, to) {
    if (!entity.startsWith("binary_sensor.") || !known(from) || !known(to)) return false;
    const was = deps.isActive(from), is = deps.isActive(to);
    if (was && !is) {
      const at = now();
      closedAt.set(entity, at);
      later(() => { if (closedAt.get(entity) === at) deps.settled?.(entity); }, SETTLE_MS);
    }
    const flicker = !was && is && justClosed(entity);
    if (is) closedAt.delete(entity);
    return flicker;
  }

  return { onState, justClosed };
}

module.exports = { createDoorFlicker, SETTLE_MS };
