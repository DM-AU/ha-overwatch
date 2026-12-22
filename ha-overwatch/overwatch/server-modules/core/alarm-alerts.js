/* HA Overwatch server: when an alarm that goes off is worth an instant alert, and to whom (D-053).
 * No I/O of its own, so scripts/test-notifications.js can run it without HA. notify-send.js feeds it and sends. */

const { cleanOptions } = require("./notify-message");

const QUIET_MS = 5 * 60 * 1000;   // a sensor that keeps clearing and detecting again is one alert, not dozens

/* deps: load() -> saved, save(data), now()
 * update(rows): rows as S.alarmWatchers gets them. Returns the alerts to send now:
 *   [{ alarms: [alarm], zones, options }], options as cleanOptions() gives them, one per set of recipients.
 * An alarm alerts when it goes off, and again for each further zone. The same zones going off again within QUIET_MS of the
 * last alert are not repeated, unless the alarm was disarmed in between. */
function createAlarmAlerts(deps) {
  const now = deps.now || Date.now;
  // alarm id -> { at, since, zones: [ids alerted for] }
  const records = new Map(Object.entries(deps.load() || {}));

  function update(rows) {
    const t = now(), due = [];
    let changed = false;
    for (const id of [...records.keys()]) if (!rows.some(r => r.alarm.id === id && r.on !== false)) { records.delete(id); changed = true; }

    for (const { alarm, on, phase, since, zones } of rows) {
      const options = cleanOptions(alarm.alert);
      if (!on || phase !== "triggered" || !zones.length || !options.targets.length) continue;
      const old = records.get(alarm.id);
      const again = !old || (old.since !== since && t - old.at >= QUIET_MS);
      const fresh = again ? zones : zones.filter(z => !old.zones.includes(z.zone_raw_id));
      if (!fresh.length) continue;
      records.set(alarm.id, { at: t, since, zones: [...(again ? [] : old.zones), ...fresh.map(z => z.zone_raw_id)] });
      changed = true;
      due.push({ alarm, options, zones: fresh });
    }
    if (changed) deps.save(Object.fromEntries(records));
    return merge(due);
  }

  return { update };
}

// Two alarms set off by the same thing are one message for each person, not two.
function merge(due) {
  const byTarget = new Map();
  for (const { alarm, options, zones } of due) for (const target of options.targets) {
    const m = byTarget.get(target) || { alarms: [], zones: new Map(), options: { critical: false, picture: false, buttons: [], minutes: options.minutes } };
    m.alarms.push(alarm);
    zones.forEach(z => m.zones.set(z.zone_raw_id, z));
    m.options.critical ||= options.critical;
    m.options.picture ||= options.picture;
    m.options.buttons = [...new Set([...m.options.buttons, ...options.buttons])];
    byTarget.set(target, m);
  }
  const out = new Map();
  for (const [target, m] of byTarget) {
    const key = JSON.stringify([m.alarms.map(a => a.id), m.options]);
    if (!out.has(key)) out.set(key, { alarms: m.alarms, zones: [...m.zones.values()], options: { ...m.options, targets: [] } });
    out.get(key).options.targets.push(target);
  }
  return [...out.values()];
}

module.exports = { createAlarmAlerts, QUIET_MS };
