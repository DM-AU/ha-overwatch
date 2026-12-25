/* HA Overwatch: what happens if a person is detected in a zone now, in words, for the zone pop-up (D-099).
 * Works from the alarms as the server gives them, by the same three cases as server-modules/core/alarm-choices.js.
 * Classic script; pure, tested by scripts/test-zone-outlook.js. */

// covering: [{ alarm, armed }] for each alarm the zone is in, armed also when Partial.
function zoneOutlook(zoneId, zoneOn, covering) {
  if (!covering.length) return "No alarm covers this zone.";
  const and = items => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  const names = list => and(list.map(c => c.alarm.name || c.alarm.id));
  const one = (list, single, several) => (list.length === 1 ? single : several);
  const person = list => (list || []).includes("person");
  const caseOf = c => (!zoneOn ? "off" : c.armed ? "armed" : "disarmed");
  const triggers = c => !["false", "0", "off", "no"].includes(String((c.alarm.trigger_filters || {}).person).toLowerCase());

  const armed = covering.filter(c => c.armed);
  const triggered = zoneOn ? armed.filter(triggers) : [];
  const waits = triggered.filter(c => c.alarm.entry_delay_s > 0 && !(c.alarm.instant_zone_ids || []).includes(zoneId));
  const reports = covering.filter(c => {
    const r = c.alarm.detection_reports || {};
    return !triggered.includes(c) && person(r[caseOf(c)]) && (r.phones?.length || r.emails?.length);
  });
  const runs = covering.filter(c => {
    const which = caseOf(c), responses = c.alarm.responses || {};
    if (which === "armed" || !person((c.alarm.detection_actions || {})[which])) return false;
    // An alarm last saved before D-099 has one list for both cases.
    const own = which === "off" && responses.zone_off ? responses.zone_off : responses.triggered_disarmed;
    return [own, responses.shared].some(list => (list?.actions || []).some(a => a.enabled !== false));
  });

  const says = [];
  if (triggered.length) says.push(`${names(triggered)} ${one(triggered, "is", "are")} triggered${waits.length === triggered.length ? " after the entry delay" : ""}.`);
  else if (!zoneOn) says.push("No alarm is triggered, because this zone is off.");
  else if (armed.length) says.push("No alarm is triggered.");
  else says.push(`No alarm is triggered, because ${one(covering, `${names(covering)} is`, "they are all")} Disarmed.`);
  // Limits, such as only at night, are checked when it happens.
  if (reports.length) says.push(`${names(reports)} can send a report.`);
  if (runs.length) says.push(`${names(runs)} ${one(runs, "runs its", "run their")} actions for ${zoneOn ? "Disarmed" : "Zone off"}.`);
  return says.join(" ");
}

if (typeof module !== "undefined") module.exports = { zoneOutlook };
