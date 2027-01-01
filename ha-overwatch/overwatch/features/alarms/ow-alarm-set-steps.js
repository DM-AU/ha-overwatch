/* HA Overwatch: turns an alarm's own actions into the steps of an action set (D-082), for "Make a set from this alarm's own
 * actions". An alarm keeps its actions in another form than the Automation Editor, whose form sets have. "HA Automation"
 * has no such step and stays in the alarm, like a light that is kept on, one for only the zone that detects something (D-130) or for some zones (D-133) and a siren that sounds again (D-128). Pure; tests: scripts/test-alarm-set-steps.js. */
const OW_AlarmSetSteps = (() => {
  const canMove = a => a.type !== "set" && a.type !== "automation" && !a.maintain_state && !a.repeat_s && !(a.auto_zones && a.only_detected) && !a.zone_ids?.length && !a.skip_entities?.length;

  // home: { zones, groups, floors }. scope: what starts the actions, for the words an alarm sends when none were written.
  function steps(alarm, scope, actions, home, uid) {
    const members = alarm.members || {}, everywhere = alarm.role === "away" || (members.zone_ids || []).includes("*");
    const area = everywhere ? { floor_ids: home.floors.map(f => f.id), group_ids: [], zone_ids: home.floors.length ? [] : home.zones.map(z => z.id) }
      : { floor_ids: members.floor_ids || [], group_ids: members.group_ids || [], zone_ids: members.zone_ids || [] };
    const words = text => text.replace(/\{\{\s*alarm_name\s*\}\}/g, alarm.name).replace(/\{\{\s*trigger_scope\s*\}\}/g, scope);
    const devices = (a, key, other) => {
      const inZones = new Set(home.zones.flatMap(z => z[key] || []));
      return { service: "turn_on", ...(a.auto_zones ? area : { floor_ids: [], group_ids: [], zone_ids: [] }),
        device_ids: a.entities.filter(id => inZones.has(id)), [other]: a.entities.filter(id => !inZones.has(id)),
        undo: (a.clear_mode || "none") !== "none", undo_for: a.clear_for || "00:00:00" };
    };
    return actions.filter(canMove).flatMap(a => {
      if (a.type === "light") return [{ id: uid(), type: "light", ...devices(a, "lights", "entity_ids_other") }];
      if (a.type === "siren") return [{ id: uid(), type: "siren", ...devices(a, "sirens", "entity_ids_extra") }];
      if (a.type === "script") return a.entities.map(entity_id => ({ id: uid(), type: "entity", picker: "script", entity_id, service: "turn_on" }));
      return [{ id: uid(), type: "notify", target: a.targets[0] || "", phone: { targets: a.targets, critical: false, picture: false, buttons: [], minutes: 30 },
        title: words(a.title || `HA-Overwatch - Alarm - ${alarm.name}`), message: words(a.message || ({ armed_not_triggered: `Detection in ${alarm.name} while Armed, without triggering it.`, triggered_disarmed: `Detection in ${alarm.name} while Disarmed.`, zone_off: `Detection in ${alarm.name} in a zone that is off.`, shared: `Detection in ${alarm.name}.` }[scope] || `Alarm ${alarm.name} triggered.`)) }];
    });
  }

  return { canMove, steps };
})();
if (typeof module !== "undefined") module.exports = OW_AlarmSetSteps;
