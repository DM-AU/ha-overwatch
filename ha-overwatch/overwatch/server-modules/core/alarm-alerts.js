/* HA Overwatch server: when an alarm that goes off is worth an instant alert, and to whom (D-053).
 * No I/O of its own, so scripts/test-notifications.js can run it without HA. notify-send.js feeds it and sends. */

const { cleanOptions } = require("./notify-message");

const QUIET_MS = 5 * 60 * 1000;   // an animal walking through the zones, or a sensor that comes and goes, is one event

const hasPerson = zone => zone.matches.some(m => m.type === "person");
const idOf = zone => zone.zone_raw_id;
const brief = z => ({ zone_raw_id: z.zone_raw_id, zone_name: z.zone_name, matches: z.matches.map(({ entity_id, type, name }) => ({ entity_id, type, name })) });

/* deps: load() -> saved, save(data), now()
 * update(rows): rows as S.alarmWatchers gets them. Returns the alerts to send now, one per set of recipients:
 *   [{ alarms: [alarm], zones, fresh, options, tag, quiet }]. zones: all of this event, the newest first; fresh: what is new
 *   in it; options as cleanOptions() gives them; tag: the same for every alert of one event; quiet: only update the
 *   notification that is there.
 * An alarm sounds when it goes off. Within QUIET_MS of that, further zones are quiet and the same zones are nothing new,
 * unless the alarm was disarmed in between (D-072). A person in a zone where none was reported yet always sounds. */
function createAlarmAlerts(deps) {
  const now = deps.now || Date.now;
  // alarm id -> { at: last sounded, since, zones: [ids told], people: [ids told with a person], seen: this event's zones, tag }
  const records = new Map(Object.entries(deps.load() || {}));

  function update(rows) {
    const t = now(), due = [];
    let changed = false;
    for (const id of [...records.keys()]) if (!rows.some(r => r.alarm.id === id && r.on !== false)) { records.delete(id); changed = true; }

    for (const { alarm, on, phase, since, zones } of rows) {
      const options = cleanOptions(alarm.alert);
      if (!on || phase !== "triggered" || !zones.length || !options.targets.length) continue;
      const old = records.get(alarm.id), sameEvent = !!old && t - old.at < QUIET_MS;
      const known = sameEvent || old?.since === since ? old : null;
      const told = known?.zones || [], people = known?.people || told;
      const persons = zones.filter(z => hasPerson(z) && !people.includes(idOf(z)));
      const fresh = zones.filter(z => !told.includes(idOf(z)) || persons.includes(z));
      if (!fresh.length) continue;
      const quiet = sameEvent && !persons.length;
      const earlier = (sameEvent && old.seen || []).filter(z => !fresh.some(x => idOf(x) === idOf(z)));
      const seen = [...fresh.map(brief), ...earlier];
      const tag = sameEvent && old.tag || t;
      records.set(alarm.id, {
        at: quiet ? old.at : t, since, seen, tag,
        zones: [...new Set([...told, ...fresh.map(idOf)])],
        people: [...new Set([...people, ...persons.map(idOf)])],
      });
      changed = true;
      due.push({ alarm, options, zones: seen, fresh, tag, quiet });
    }
    if (changed) deps.save(Object.fromEntries(records));
    return merge(due);
  }

  return { update };
}

// Two alarms set off by the same thing are one message for each person, not two.
function merge(due) {
  const messages = [];
  for (const { alarm, options, zones, fresh, tag, quiet } of [...due].sort((a, b) => a.quiet - b.quiet)) for (const target of options.targets) {
    let m = messages.find(x => x.target === target && (!x.quiet || x.tag === tag));
    if (!m) messages.push(m = { target, tag, quiet, alarms: [], zones: new Map(), fresh: new Map(), options: { critical: false, picture: false, buttons: [], minutes: options.minutes } });
    m.alarms.push(alarm);
    zones.forEach(z => m.zones.set(idOf(z), z));
    fresh.forEach(z => m.fresh.set(idOf(z), z));
    m.options.critical ||= options.critical;
    m.options.picture ||= options.picture;
    m.options.buttons = [...new Set([...m.options.buttons, ...options.buttons])];
  }
  const out = new Map();
  for (const { target, tag, quiet, alarms, zones, fresh, options } of messages) {
    const key = JSON.stringify([tag, quiet, alarms.map(a => a.id), options]);
    if (!out.has(key)) out.set(key, { alarms, zones: [...zones.values()], fresh: [...fresh.values()], tag, quiet, options: { ...options, targets: [] } });
    out.get(key).options.targets.push(target);
  }
  return [...out.values()];
}

module.exports = { createAlarmAlerts, QUIET_MS };
