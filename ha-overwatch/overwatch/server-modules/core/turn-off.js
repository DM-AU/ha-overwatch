/* HA Overwatch server: an alarm or automation turns off only the lights and switches it turned on itself (D-084).
 * Just before turning them on, it notes which ones were not on (noteLit). That list goes along with the event that starts the
 * turn-off automation, which works only on what is in it. Each run keeps its own list and several can wait at once, so when it is
 * triggered again meanwhile, the light is on already, the new run has nothing to do and the first one waits on.
 * Sirens are not in this: they always stop. */
const LIT = "trigger.event.data.lit";
const VERSION = 2;   // raise it to have automations that turn something off sent again once (automation-sync.js)

const list = v => [].concat(v || []);
const jinja = ids => `[${ids.map(id => `'${String(id).replace(/'/g, "\\'")}'`).join(", ")}]`;
const targets = call => list(call?.target?.entity_id);
const owns = call => ["light", "switch"].includes(String(call?.action || "").split(".")[0]);

// held: [{ ids, by }], devices that count as lit here too while the expression `by` holds (action sets that share a device).
function noteLit(ids, held = []) {
  const lit = `(${jinja(ids)} | reject('is_state', 'on') | list)`;
  const more = held.map(h => ` + (${jinja(h.ids)} if ${h.by} else [])`).join("");
  return { variables: { ow_lit: `{{ (${lit}${more}) | unique | list }}` } };
}
const eventLit = { lit: "{{ ow_lit }}" };
// The call for only those of its devices that are in the list.
const offCall = (call, lit = LIT) => ({ ...call, target: { entity_id: `{{ ${lit} | select('in', ${jinja(targets(call))}) | list }}` } });
const allOff = `${LIT} | reject('is_state', 'off') | list | count == 0`;
// How the turn-off automation runs.
const runs = {
  mode: "parallel", max: 50, max_exceeded: "silent",
  conditions: [{ condition: "template", value_template: `{{ ${LIT} | default([]) | count > 0 }}` }],
};
// A fixed time, started over by every new start.
const fixedTime = (started, time) => ({ repeat: {
  sequence: [{ wait_for_trigger: [started], timeout: time, continue_on_timeout: true }],
  until: [{ condition: "template", value_template: "{{ wait.trigger is none }}" }],
} });
// Turns them on again, for "keep forcing on". One that was off by then is from now on to be turned off as well.
function turnOnAgain(call, event) {
  return [
    { variables: { ow_off: `{{ ${jinja(targets(call))} | select('is_state', 'off') | list }}` } },
    call,
    { if: [{ condition: "template", value_template: "{{ ow_off | count > 0 }}" }], then: [
      { wait_template: "{{ ow_off | reject('is_state', 'on') | list | count == 0 }}", timeout: "00:00:10", continue_on_timeout: true },
      { event: event.event_type, event_data: { ...event.event_data, lit: "{{ ow_off | select('is_state', 'on') | list }}" } },
    ] },
  ];
}

module.exports = { VERSION, owns, targets, noteLit, eventLit, offCall, allOff, runs, fixedTime, turnOnAgain };
