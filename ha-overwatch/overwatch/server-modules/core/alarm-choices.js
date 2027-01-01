/* HA Overwatch server: what an alarm does with each kind of detection (D-099). There are three cases:
 *   armed      the alarm is Armed and the zone is on: trigger the alarm (`trigger_filters`) or report it, and run the alarm's
 *              actions or not (D-129): those for "Alarm triggered" when it triggers, else those for "Armed, not triggered"
 *   disarmed   the alarm is Disarmed and the zone is on: report it, run the alarm's actions, both or neither
 *   off        the zone is off, whatever the alarm: likewise
 * An alarm keeps them as detection_reports: { armed, disarmed, off } and detection_actions: { armed, disarmed, off }, lists of kinds.
 * withChoices adds what an alarm from an older version lacks, so that it does exactly what it did. No I/O. */
const KINDS = ["person", "animal", "motion", "door", "window", "vehicle", "smoke", "gas", "sound"];
const strings = x => (Array.isArray(x) ? x : []).map(String);

const triggers = (alarm, kind) => {
  const f = alarm.trigger_filters || alarm.filters || {};
  return kind === "sound" ? f.sound === true : !["false", "0", "off", "no"].includes(String(f[kind]).toLowerCase());
};

function withChoices(alarm) {
  const out = { ...alarm }, r = alarm.detection_reports;
  // `disarmed` was the zone's, whatever the alarm. With the zone on and the alarm Disarmed it counted only for kinds that
  // trigger the alarm; the others went by `armed` (D-096).
  if (r && !Array.isArray(r.off)) {
    const armed = strings(r.armed), off = strings(r.disarmed);
    out.detection_reports = { ...r, disarmed: KINDS.filter(k => (triggers(alarm, k) ? off : armed).includes(k)), off };
  }
  // The actions for Disarmed ran for the kinds that trigger the alarm.
  const own = KINDS.filter(k => triggers(alarm, k));
  if (!alarm.detection_actions) out.detection_actions = { disarmed: own, off: [...own] };
  // While Armed, whatever triggered the alarm ran its actions, and nothing else did (before 0.9.0).
  if (!Array.isArray(out.detection_actions.armed)) out.detection_actions = { ...out.detection_actions, armed: [...own] };
  return out;
}

// Whether everything that triggers the alarm also runs its actions. Then they run exactly while it is Triggered.
function triggersAct(alarm) {
  const armed = alarm.detection_actions?.armed;
  return !Array.isArray(armed) || KINDS.every(k => !triggers(alarm, k) || armed.includes(k));
}

module.exports = { KINDS, triggers, withChoices, triggersAct, strings };
