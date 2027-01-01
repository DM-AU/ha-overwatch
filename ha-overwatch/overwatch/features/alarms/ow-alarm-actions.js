/* HA Overwatch: an alarm's actions as one list for the alarm editor (D-126). Each has `scopes`: the situations it runs in. Stored,
 * an action for one situation stays in the list of that situation, as before, so that what Home Assistant runs for existing
 * alarms does not change; one for several is in `shared`. Pure; tests: scripts/test-alarm-editor-parts.js. */
const OW_AlarmActions = (() => {
  const SITUATIONS = [["triggered_armed", "Armed, zone on"], ["triggered_disarmed", "Disarmed, zone on"], ["zone_off", "Zone off"]];
  const ALL = SITUATIONS.map(([id]) => id);
  const known = scopes => ALL.filter(id => scopes.includes(id));

  // All in `shared`, in the order of the situations. An action of an older alarm in `shared` without scopes runs in all of them.
  function join(responses) {
    const used = new Set(), actions = [];
    const add = (a, scopes) => {
      let id = a.id;
      for (let n = 2; used.has(id); n++) id = `${a.id}_${n}`;
      used.add(id);
      actions.push({ ...a, id, scopes: known(scopes) });
    };
    for (const scope of ALL) for (const a of responses[scope]?.actions || []) add(a, [scope]);
    for (const a of responses.shared?.actions || []) add(a, Array.isArray(a.scopes) ? a.scopes : ALL);
    return { shared: { actions }, ...Object.fromEntries(ALL.map(id => [id, { actions: [] }])) };
  }

  function split(responses) {
    const out = { shared: { actions: [] }, ...Object.fromEntries(ALL.map(id => [id, { actions: [] }])) };
    for (const a of responses.shared.actions) {
      if (a.scopes.length !== 1) { out.shared.actions.push(a); continue; }
      const { scopes, ...own } = a;
      out[scopes[0]].actions.push(own);
    }
    return out;
  }

  // "the alarm is triggered", for the sentence about an action.
  function when(scopes) {
    const armed = scopes.includes("triggered_armed"), disarmed = scopes.includes("triggered_disarmed"), off = scopes.includes("zone_off");
    if (disarmed && off) return armed ? "something is detected, whether the alarm is Armed or not" : "something is detected while the alarm is Disarmed or the zone is off";
    const rest = disarmed ? "something is detected while the alarm is Disarmed" : off ? "something is detected in a zone that is off" : "";
    return [armed && "the alarm is triggered", rest].filter(Boolean).join(", or ");
  }
  const over = scopes => {
    const armed = scopes.includes("triggered_armed");
    return !armed ? "nothing is detected any more" : scopes.length === 1 ? "the alarm is no longer triggered" : "the alarm is no longer triggered and nothing is detected any more";
  };

  return { SITUATIONS, ALL, join, split, when, over };
})();
if (typeof module !== "undefined") module.exports = OW_AlarmActions;
