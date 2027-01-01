/* HA Overwatch: an alarm's actions as one list for the alarm editor (D-127). Each has `scopes`: the situations it runs in. Stored,
 * an action for one situation stays in the list of that situation, as before, so that what Home Assistant runs for existing
 * alarms does not change; one for several is in `shared`. Pure; tests: scripts/test-alarm-editor-parts.js. */
const OW_AlarmActions = (() => {
  // Armed, with the zone on, is two of them (D-129): the alarm is triggered, or something runs actions without triggering it.
  const QUIET = "armed_not_triggered";
  const SITUATIONS = [["triggered_armed", "Alarm triggered"], [QUIET, "Armed, not triggered"], ["triggered_disarmed", "Disarmed, zone on"], ["zone_off", "Zone off"]];
  const ALL = SITUATIONS.map(([id]) => id), OLD = ALL.filter(id => id !== QUIET);
  const known = scopes => ALL.filter(id => scopes.includes(id));

  // All in `shared`, in the order of the situations. An action of an older alarm in `shared` without scopes runs in all but the new one.
  function join(responses) {
    const used = new Set(), actions = [];
    const add = (a, scopes) => {
      let id = a.id;
      for (let n = 2; used.has(id); n++) id = `${a.id}_${n}`;
      used.add(id);
      actions.push({ ...a, id, scopes: known(scopes) });
    };
    for (const scope of OLD) for (const a of responses[scope]?.actions || []) add(a, [scope]);
    for (const a of responses.shared?.actions || []) add(a, Array.isArray(a.scopes) ? a.scopes : OLD);
    return { shared: { actions }, ...Object.fromEntries(OLD.map(id => [id, { actions: [] }])) };
  }

  function split(responses) {
    const out = { shared: { actions: [] }, ...Object.fromEntries(OLD.map(id => [id, { actions: [] }])) };
    for (const a of responses.shared.actions) {
      if (a.scopes.length !== 1 || a.scopes[0] === QUIET) { out.shared.actions.push(a); continue; }
      const { scopes, ...own } = a;
      out[scopes[0]].actions.push(own);
    }
    return out;
  }

  // "the alarm is triggered", for the sentence about an action.
  function when(scopes) {
    const armed = scopes.includes("triggered_armed"), disarmed = scopes.includes("triggered_disarmed"), off = scopes.includes("zone_off"), quiet = scopes.includes(QUIET);
    if (armed && quiet && disarmed && off) return "something is detected, whether the alarm is Armed or not";
    const rest = disarmed && off ? "something is detected while the alarm is Disarmed or the zone is off" : disarmed ? "something is detected while the alarm is Disarmed" : off ? "something is detected in a zone that is off" : "";
    return [armed && "the alarm is triggered", quiet && "something is detected while the alarm is Armed, without triggering it", rest].filter(Boolean).join(", or ");
  }
  // perZone: only the zone with the detection (D-130), which ends by itself unless the alarm is triggered.
  const over = (scopes, perZone = false) => {
    const armed = scopes.includes("triggered_armed"), clear = `nothing is detected ${perZone ? "in that zone " : ""}any more`;
    return !armed ? clear : scopes.length === 1 ? "the alarm is no longer triggered" : `the alarm is no longer triggered and ${clear}`;
  };

  return { SITUATIONS, ALL, QUIET, join, split, when, over };
})();
if (typeof module !== "undefined") module.exports = OW_AlarmActions;
