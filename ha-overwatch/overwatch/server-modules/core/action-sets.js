/* HA Overwatch server: action sets, named lists of actions that alarms and automations share (D-082).
 * An alarm or automation keeps an action { type: "set", set_id } with when it starts, under what condition, and what ends it.
 * Before anything is generated, that action is replaced by the set's steps (stepActions), so Home Assistant only ever gets
 * finished automations. A use with `own: { name, actions }` has its own copy instead, from a set that was deleted.
 * What a step turned on is turned off by a small automation of its own (turnOffAutomation), which leaves alone what another
 * use still needs. Saving and deleting sets: action-set-sync.js. */
const S = require("./shared");
const { jsonFile } = require("./json-file");
const own = require("./turn-off");

const file = jsonFile("action_sets.json");
const TYPES = ["siren", "light", "camera", "notify", "arm", "camera_view", "entity"];
const UNDO_DOMAINS = ["light", "siren", "switch"];
let cache = null;

function loadActionSets() { return cache ||= (file.load()?.sets || []); }
function saveActionSets(sets) { cache = sets; file.save({ sets }); }

// Runs fn, which must not wait for anything, as if these were the sets.
function withSets(sets, fn) {
  const now = loadActionSets();
  cache = sets;
  try { return fn(); } finally { cache = now; }
}

const list = v => (Array.isArray(v) ? v : []);
const isUse = a => a?.type === "set";
// A use whose set is gone from the file, for whatever reason: what Home Assistant has for it must then stay as it is.
const isLost = (a, sets) => isUse(a) && !a.own && !sets.some(s => s.id === a.set_id);
const stepsOf = (use, sets) => list(use.own ? use.own.actions : sets.find(s => s.id === use.set_id)?.actions);

function canUndo(step) {
  if ((step.service || "turn_on") !== "turn_on") return false;
  return ["light", "siren", "camera_view"].includes(step.type) || (step.type === "entity" && UNDO_DOMAINS.includes(String(step.entity_id).split(".")[0]));
}
const seconds = v => { const m = /^(\d{1,2}):(\d{1,2}):(\d{1,2})$/.exec(String(v || "").trim()); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0; };
const clock = s => [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, "0")).join(":");

// The steps a use stands for, with the use's own start and condition. set_step.wait: how long after the end a step is undone.
function stepActions(use, sets) {
  const { trigger_for, condition_mode, time_after, time_before, condition_entity, condition_state, trigger_filters } = use;
  const over = use.clear_mode || "none";
  return stepsOf(use, sets).map(step => ({
    ...step, trigger_for, condition_mode, time_after, time_before, condition_entity, condition_state, trigger_filters,
    id: `${use.id}_${step.id}`, clear_mode: "none", maintain_state: false,
    set_step: {
      id: step.id, over, undo: over !== "none" && step.undo !== false && canUndo(step),
      wait: clock(seconds(step.undo_for) + (over === "after_delay" ? seconds(use.clear_for) : 0)),
    },
  }));
}
const expand = (actions, sets) => list(actions).flatMap(a => (isUse(a) ? stepActions(a, sets) : [a]));

const entitiesOf = call => [].concat(call?.target?.entity_id || []);
// Which steps of all sets turn an entity on and off again: entity id -> [step ids].
function holders(sets, home) {
  const out = new Map();
  for (const step of sets.flatMap(s => list(s.actions))) {
    if (step.undo === false || !canUndo(step)) continue;
    for (const id of entitiesOf(S._automationActionCall(step, home))) out.set(id, [...(out.get(id) || []), step.id]);
  }
  return out;
}

/* Starts when the step has run, waits for the end and then for the step's time. It runs all that while, which is how others
 * see that it still needs its devices: whoever is last turns them off. Of two that end together each would leave it to the
 * other, so one waits for those with a lower id and the lower ones leave it to the higher.
 * turnOff(ids) gives the calls; `over` is an expression, or null when only the time counts. When what started it is back
 * before the time is up, staysOver waits on (D-081). */
function byHolders(step, entities, heldBy) {
  const groups = new Map();
  for (const entity of entities) {
    const key = [...new Set([step.id, ...(heldBy.get(entity) || [])])].sort().join("|");
    groups.set(key, [...(groups.get(key) || []), entity]);
  }
  return [...groups];
}
const runningExpr = (id, key, test) => "states.automation | selectattr('attributes.id', 'defined') | selectattr('attributes.current', 'defined')"
    + ` | selectattr('attributes.current', 'gt', 0) | selectattr('attributes.id', 'search', '_turn_off_.+_(${key})$')`
  + ` | selectattr('attributes.id', '${test}', '${id}') | list | count`;
// For turn-off.js: devices that another use turned on and has yet to turn off.
const heldElsewhere = (id, step, entities, heldBy) => byHolders(step, entities, heldBy).map(([key, ids]) => ({ ids, by: `${runningExpr(id, key, "ne")} > 0` }));
function turnOffAutomation({ id, alias, variables, started, over, step, entities, heldBy, staysOver, turnOff }) {
  const timed = step.wait !== "00:00:00", trigger = { trigger: "event", event_type: "ha_overwatch_action_started", event_data: started };
  const running = (key, test) => `{{ ${runningExpr(id, key, test)} == 0 }}`;
  const owned = turnOff(entities).every(own.owns);
  const allOff = owned ? own.allOff : entities.map(e => `is_state('${e}', 'off')`).join(" and ");
  const parts = byHolders(step, entities, heldBy).map(([key, ids]) => [
    { wait_template: running(key, "lt") },
    { if: [{ condition: "template", value_template: running(key, "ne") }], then: turnOff(ids).map(c => ({ ...(owned ? own.offCall(c) : c), continue_on_error: true })) },
  ]);
  return {
    id, alias, description: "Created by HA-Overwatch", variables, mode: "restart", conditions: [], ...(owned ? own.runs : {}), triggers: [trigger],
    actions: [
      ...(over ? [{ wait_template: `{{ ${over} }}` }] : []),
      ...(!timed ? [] : !over ? [owned ? own.fixedTime(trigger, step.wait) : { delay: step.wait }]
        : [{ wait_template: `{{ not (${over}) }}`, timeout: step.wait, continue_on_timeout: true }, staysOver(over, allOff, step.wait)]),
      ...(parts.length === 1 ? parts[0] : [{ parallel: parts.map(sequence => ({ sequence })) }]),
    ],
  };
}

const ID = /^[A-Za-z0-9_]{1,40}$/;
// What the editor sends, checked. Throws when it cannot be used.
function cleanSet(raw) {
  const name = String(raw?.name || "").trim().slice(0, 80);
  if (!name) throw new Error("Give the action set a name");
  if (!ID.test(raw.id)) throw new Error("The action set has no valid id");
  const actions = list(raw.actions).map(a => {
    if (!TYPES.includes(a?.type) || !ID.test(a.id)) throw new Error("The action set has an action that cannot be used");
    return a;
  });
  return { id: raw.id, name, actions };
}

S.loadActionSets = loadActionSets;
S.saveActionSets = saveActionSets;

module.exports = { loadActionSets, saveActionSets, withSets, cleanSet, isUse, isLost, stepActions, expand, holders, heldElsewhere, turnOffAutomation, entitiesOf };
