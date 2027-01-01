/* HA Overwatch server: when an alarm counts as Triggered (D-044).
 * An alarm may have an entry delay (Pending first, unless the zone is instant) and a time to stay Triggered after the
 * last detection. With neither, it is Triggered exactly while an armed zone detects something.
 * createAlarmTriggers() has no I/O of its own, so scripts/test-alarm-triggers.js can run it without HA. */

const MIN_TRIGGERED_MS = 10000;   // after an entry delay, or a detection that had to last: long enough for HA's 5 s poll to see it
const MAX_REASONS = 5;

/* deps: load() -> saved, save(data), log(text), now()
 * update(alarm): alarm = { id, on: true | false | null, entryMs, holdMs, instant: Set of zone ids,
 *                          waited: detections have to last first (D-127), so one may be over just after it counts,
 *                          acts: one of the hits runs the alarm's actions, not only triggers it (D-129),
 *                          acting: ids of the zones with such a hit (D-130),
 *                          hits: zones detecting something now, [{ zone_raw_id, matches: [{ entity_id }] }] }
 *                zoneOn(id) -> true | false | null. null: HA has not reported it, so nothing is decided. */
function createAlarmTriggers(deps) {
  const now = deps.now || Date.now;
  const saved = deps.load() || {};
  // alarm id -> { phase: "pending" | "triggered", since, ends_at, active, last_at, until, zones: { zone id: hit },
  //               acts: something that runs the alarm's actions was seen since it began (D-129),
  //               acted: ids of the zones where that was (D-130) }
  const entries = new Map(Object.entries(saved.entries || {}));
  // alarm id -> { at, count, reasons }: what set it off last, until someone dismisses it
  const notices = new Map(Object.entries(saved.notices || {}));
  // Sensors that were on when the add-on stopped may have cleared since: count the time from now.
  for (const e of entries.values()) if (e.active) e.last_at = now();

  const save = () => deps.save({ entries: Object.fromEntries(entries), notices: Object.fromEntries(notices) });

  const reasonsOf = zones => zones
    .flatMap(z => z.matches.map(m => ({ zone: z.zone_name, type: m.type, name: m.name || m.entity_id, since: m.last_changed })))
    .slice(0, MAX_REASONS);

  function mergeZones(zones, hits) {
    for (const hit of hits) {
      const old = zones[hit.zone_raw_id];
      const seen = new Set(hit.matches.map(m => m.entity_id));
      zones[hit.zone_raw_id] = { ...hit, matches: [...hit.matches, ...(old ? old.matches.filter(m => !seen.has(m.entity_id)) : [])] };
    }
  }

  function trigger(id, e, at) {
    e.phase = "triggered";
    e.since = at;
    delete e.ends_at;
    notices.set(id, { at, count: (notices.get(id)?.count || 0) + 1, reasons: reasonsOf(Object.values(e.zones)) });
    deps.log(`Alarm ${id} triggered: ${Object.values(e.zones).map(z => z.zone_name).join(", ")}`);
  }

  function view(e) {
    return e ? { state: e.phase, since: e.since, ends_at: e.ends_at || null, acts: !!e.acts, acted: e.acted || [], zones: Object.values(e.zones) } : null;
  }

  function update(alarm, zoneOn) {
    const { id, on, hits } = alarm;
    const t = now();
    let e = entries.get(id);
    if (on === null) return view(e);
    if (!e && !(on && hits.length)) return null;
    let changed = false;

    if (e) {
      // Disarming the alarm, or every zone that set it off, ends it.
      const states = Object.keys(e.zones).map(z => [z, on ? zoneOn(z) : false]);
      if (states.some(([, s]) => s === null)) return view(e);
      for (const [z, s] of states) if (!s) { delete e.zones[z]; changed = true; }
      // A zone that was turned off is no longer part of it.
      if (e.acted?.some(z => zoneOn(z) === false)) { e.acted = e.acted.filter(z => zoneOn(z) !== false); changed = true; }
      if (!Object.keys(e.zones).length) {
        if (!hits.length || !on) deps.log(`Alarm ${id} no longer ${e.phase}: disarmed`);
        entries.delete(id);
        e = null;
      }
    }

    if (on && hits.length) {
      const instant = !alarm.entryMs || hits.some(h => alarm.instant.has(h.zone_raw_id));
      if (!e) {
        e = { phase: "pending", since: t, zones: {} };
        entries.set(id, e);
        mergeZones(e.zones, hits);
        changed = true;
        if (instant) { trigger(id, e, t); if (alarm.waited) e.until = t + MIN_TRIGGERED_MS; }
        else { e.ends_at = t + alarm.entryMs; deps.log(`Alarm ${id} pending, entry delay ${alarm.entryMs / 1000} s`); }
      } else {
        const before = Object.values(e.zones).reduce((n, z) => n + z.matches.length, 0);
        if (e.phase === "triggered" && !alarm.holdMs && !(e.until > t)) e.zones = {}; // only what is on now
        mergeZones(e.zones, hits);
        if (e.phase === "pending" && instant) { trigger(id, e, t); if (alarm.waited) e.until = t + MIN_TRIGGERED_MS; changed = true; }
        if (Object.values(e.zones).reduce((n, z) => n + z.matches.length, 0) !== before) changed = true;
      }
      if (alarm.acts && !e.acts) e.acts = changed = true;
      const joined = (alarm.acting || []).filter(z => !e.acted?.includes(z));
      if (joined.length) { e.acted = [...(e.acted || []), ...joined]; changed = true; }
      if (!e.active) changed = true;
      e.active = true;
      e.last_at = t;
    } else if (e?.active) {
      e.active = false;
      e.last_at = t;
      changed = true;
    }

    if (e?.phase === "pending" && t >= e.ends_at) {
      trigger(id, e, t);
      e.until = t + MIN_TRIGGERED_MS;
      changed = true;
    }
    if (e?.phase === "triggered" && !e.active && t >= Math.max(e.last_at + alarm.holdMs, e.until || 0)) {
      entries.delete(id);
      e = null;
      changed = true;
    }
    if (changed) save();
    return view(e);
  }

  // Forget alarms that were deleted.
  function keepOnly(ids) {
    let changed = false;
    for (const map of [entries, notices]) for (const id of [...map.keys()]) if (!ids.has(id)) { map.delete(id); changed = true; }
    if (changed) save();
  }

  // at: the trigger that was on screen, if known, so that a newer one nobody has seen stays.
  function dismiss(id, at) {
    if (at !== undefined && notices.get(id)?.at !== at) return;
    if (notices.delete(id)) save();
  }

  // When something will next change without a sensor or a switch changing, or null.
  function nextDeadline() {
    const times = [...entries.values()].filter(e => e.phase === "pending").map(e => e.ends_at);
    return times.length ? Math.min(...times) : null;
  }

  return { update, keepOnly, dismiss, nextDeadline, notice: id => notices.get(id) || null };
}

module.exports = { createAlarmTriggers, MIN_TRIGGERED_MS };
