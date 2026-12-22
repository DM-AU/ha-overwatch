/* HA Overwatch server: tells the HA integration at once when a zone starts or stops detecting (D-049).
 * The integration also reads /ow/triggered every 5 s; waiting for that made automations up to 5 s late, and
 * they missed detections shorter than that.
 * createZoneTriggerPush() has no I/O of its own, so scripts/test-zone-trigger-push.js can run it without HA. */

/* deps: isActive(state) -> whether a sensor in that state is detecting something
 *       sourceIds() -> Set of every entity that can trigger a zone
 *       snapshot() -> { zone slug: true | false }, the same as /ow/triggered
 *       send({ zone slug: true | false }) -> falsy when HA is not connected; gets only the zones that changed */
function createZoneTriggerPush(deps) {
  let sources = new Set();
  let sent = null; // zone slug -> what HA was last told; null until HA's states have been read

  const refreshSources = () => { sources = deps.sourceIds(); };

  // Call after the new state is stored. Most state changes in HA end at the first line.
  function onState(entityId, oldState, newState) {
    if (!sent || !sources.has(entityId) || deps.isActive(oldState) === deps.isActive(newState)) return;
    const now = deps.snapshot();
    const changed = Object.fromEntries(Object.entries(now).filter(([zone, on]) => sent[zone] !== on));
    if (Object.keys(changed).length && deps.send(changed)) sent = now;
  }

  // Around a (re)connect: with half the states read, zones would look clear that are not. HA may also have
  // restarted and missed something, so the first change after start() sends every zone.
  const stop = () => { sent = null; };
  const start = () => { sent = {}; };

  return { refreshSources, onState, stop, start };
}

module.exports = { createZoneTriggerPush };
