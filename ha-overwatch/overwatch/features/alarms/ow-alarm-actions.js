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
  // place: where nothing is detected any more, as of where(). alone: that is enough, also while the alarm is triggered (D-132).
  const over = (scopes, place = "", alone = false) => {
    const armed = scopes.includes("triggered_armed") && !alone, clear = `nothing is detected ${place && `${place} `}any more`;
    return !armed ? clear : scopes.length === 1 ? "the alarm is no longer triggered" : `the alarm is no longer triggered and ${clear}`;
  };

  const isPerZone = a => !!a.auto_zones && a.only_detected === true;
  // "Only for these zones" (D-133).
  const isLimited = a => a.type === "light" && !!a.zone_ids?.length;
  const where = a => (isPerZone(a) ? "in that zone" : isLimited(a) ? "in these zones" : "");
  // A choice only where it makes a difference: lights that go by certain zones, while the alarm is triggered.
  const canEndAlone = a => a.type === "light" && (isPerZone(a) || isLimited(a)) && a.scopes.includes("triggered_armed") && ["when_alarm_clears", "when_alarm_clears_or_disarmed"].includes(a.clear_mode);
  const endsAlone = a => canEndAlone(a) && a.off_per_zone === true;

  /* When the lights go off or the sirens stop, said outright for what is chosen: a list of sentences.
   * a: with clear_mode filled in; wait: "2 minutes", or "" for at once. */
  function off(a, wait) {
    const siren = a.type === "siren", many = siren ? "sirens" : "lights", go = siren ? "stop" : "go off", mode = a.clear_mode || "none";
    const T = wait ? `${wait} after` : "as soon as", clears = mode.startsWith("when_alarm_clears");
    if (!a.scopes.length) return [];
    if (mode === "none") return [siren ? "They sound until the alarm is disarmed, or until they stop by themselves." : "The alarm never turns these lights off."];
    const triggered = a.scopes.includes("triggered_armed"), quiet = a.scopes.includes(QUIET), whileDisarmed = a.scopes.includes("triggered_disarmed"), whileOff = a.scopes.includes("zone_off");
    if (!clears) return [siren ? "They sound until the alarm is disarmed." : `All of these lights go off together, ${T} the alarm is disarmed, and not before.`];
    const out = [], rest = a.scopes.length > 1, anywhere = `nothing is detected in any of ${isLimited(a) ? "these" : "the alarm's"} zones any more`, alone = isLimited(a) && endsAlone(a);
    const whole = alone ? `${anywhere}, also while the alarm is still triggered` : !triggered ? anywhere : rest ? `the alarm is no longer triggered and ${anywhere}` : "the alarm is no longer triggered";
    if (!isPerZone(a)) out.push(`All of these ${many} ${go} together, ${T} ${whole}.`);
    else {
      const each = `${many} ${go} ${T} nothing is detected in that zone any more`;
      if (!triggered) out.push(`Each zone's ${each}.`);
      else if (endsAlone(a)) out.push(`Each zone's ${each}, also while the alarm is still triggered.`);
      else {
        out.push(`While the alarm is triggered: the ${many} of every zone where something was detected stay on. They ${go} ${T} the alarm is no longer triggered.`);
        if (rest) out.push(`While it is not triggered: each zone's ${each}.`);
      }
      if (a.entities.length) out.push(`The ${many} you tick yourself ${go} together, ${T} ${whole}.`);
    }
    if (wait) out.push("If something is detected again in that time, the time starts again.");
    if (!siren) {
      if (mode === "when_alarm_clears_or_disarmed") out.push(`Disarming the alarm also turns them off${wait ? `, ${wait} later` : ""}, even while something is still detected.`);
      else if (whileDisarmed && whileOff) out.push("Disarming the alarm does not turn them off while something is still detected.");
      else if (triggered || quiet) out.push('Disarming the alarm also ends this, unless something is detected then in a situation that is ticked under "Runs when".');
    }
    return out;
  }

  return { SITUATIONS, ALL, QUIET, join, split, when, over, off, canEndAlone, endsAlone, isPerZone, isLimited, where };
})();
if (typeof module !== "undefined") module.exports = OW_AlarmActions;
