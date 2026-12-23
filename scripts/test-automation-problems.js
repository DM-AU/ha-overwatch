// Tests for what went wrong in automations (server-modules/core/automation-problems.js, D-077).
// The traces have the shape Home Assistant returns from trace/get.
// Run: node scripts/test-automation-problems.js
"use strict";
const path = require("path");
const assert = require("assert");
const { createAutomationProblems, failedSteps, reasonFor } = require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core", "automation-problems"));

const NO_ANSWER = "Failed to send request: device did not respond";
const iso = ms => new Date(ms).toISOString();
let t = Date.parse("2026-12-23T15:00:00Z"), nextRun = 1, saved = null, denied = false;
const runs = new Map(), history = {}, asks = [];
const items = new Map([
  ["auto_k", { owner: "auto_k", name: "Kitchen lights", child: false }],
  ["auto_k_turn_off_a", { owner: "auto_k", name: "Kitchen lights", child: true }],
  ["auto_away", { owner: "auto_away", name: "Arm when away", child: false }],
]);
const names = { "light.k1": "Kitchen 1", "light.k2": "Kitchen 2", "light.k3": "Kitchen 3", "person.sam": "Sam" };
const make = () => createAutomationProblems({
  now: () => t, managed: async () => items, nameOf: id => names[id] || id, load: () => saved, save: s => { saved = JSON.parse(JSON.stringify(s)); },
  request: async q => {
    asks.push(q.type);
    if (denied) throw new Error("HA WebSocket not connected");
    if (q.type === "trace/list") return [...runs.values()].map(({ trace, config, ...r }) => r);
    if (q.type === "trace/get") return runs.get(q.run_id);
    if (q.type === "history/history_during_period") return Object.fromEntries(q.entity_ids.filter(id => history[id]).map(id => [id, [{ s: "off", lu: 1 }, { s: history[id], lu: 2 }]]));
    throw new Error(q.type);
  },
});
const params = (service, ids, domain = "light") => ({ params: { domain, service, service_data: {}, target: { entity_id: ids } }, running_script: false });
function run(item_id, trace, exec = "finished", extra = {}) {
  const run_id = `r${nextRun++}`;
  const full = Object.fromEntries(Object.entries(trace).map(([p, el]) => [p, [{ path: p, timestamp: iso(t), ...el }]]));
  runs.set(run_id, { domain: "automation", item_id, run_id, state: "stopped", script_execution: exec, timestamp: { start: iso(t), finish: iso(t + 6000) }, trace: full, ...extra });
}
const later = ms => { t += ms; };
const HOUR = 3600000, lights = ["light.k1", "light.k2", "light.k3"];
const lightStep = el => ({ "action/0": {}, "action/0/sequence/0": el, "action/0/sequence/1": { result: { event: "x" } } });

(async () => {
  let m = make();

  // A condition that was not met is normal, and says what it was.
  run("auto_away", { "condition/0": { result: { result: false } }, "condition/0/entity_id/0": { result: { result: false, state: "home", wanted_state: "not_home" } } }, "failed_conditions",
    { config: { conditions: [{ condition: "state", entity_id: "person.sam", state: "not_home" }] } });
  await m.scan();
  assert.strictEqual(m.list().length, 0, "conditions not met is not a problem");
  assert.strictEqual(m.lastRuns().auto_away.text, "A condition was not met, so it did nothing. That is normal. Sam was home, not away.");
  run("auto_away", { "condition/0": { result: { result: false } }, "condition/0/conditions/0/entity_id/0": { result: { result: true, state: "home", wanted_state: "home" } } }, "failed_conditions",
    { config: { conditions: [{ condition: "not", conditions: [{ condition: "state", entity_id: "person.sam", state: ["home", "unknown", "unavailable"] }] }] } });
  await m.scan();
  assert.strictEqual(m.lastRuns().auto_away.text, "A condition was not met, so it did nothing. That is normal. Sam was home, not away.");
  later(1000); run("auto_away", {}, "failed_single"); await m.scan();
  assert.strictEqual(m.list().length, 0, "still busy is not a problem");
  assert.strictEqual(m.lastRuns().auto_away.outcome, "busy");

  // A light that does not answer, in a run that Home Assistant calls finished.
  Object.assign(history, { "light.k1": "on", "light.k2": "off", "light.k3": "off" });
  run("auto_k", lightStep({ error: NO_ANSWER, result: params("turn_on", [...lights, "camera.x"]) }));
  await m.scan();
  let [p] = m.list();
  assert.strictEqual(m.list().length, 1);
  assert.strictEqual(p.title, "Kitchen 2 and Kitchen 3 did not turn on");
  assert.strictEqual(p.why, "They did not answer Home Assistant.");
  assert.strictEqual(p.ow_id, "auto_k");
  assert(p.carried_on && !p.worked_since && p.detail.includes(NO_ANSWER));
  assert.strictEqual(m.lastRuns().auto_k.outcome, "problem");
  await m.scan(); assert.strictEqual(m.list()[0].count, 1, "a run counts once");
  m = make(); await m.scan(); assert.strictEqual(m.list()[0].count, 1, "also after the add-on restarts");

  // The same again is the same problem, counted per light.
  later(HOUR); history["light.k2"] = "on";
  run("auto_k", lightStep({ error: NO_ANSWER, result: params("turn_on", lights) })); await m.scan();
  [p] = m.list();
  assert.strictEqual(p.count, 2); assert.strictEqual(p.title, "Kitchen 3 did not turn on"); assert.strictEqual(p.why, "It did not answer Home Assistant.");
  assert.strictEqual(p.often, "Kitchen 3 (2), Kitchen 2 (1)");

  // Not known which one: say so, do not guess.
  later(HOUR); Object.keys(history).forEach(k => delete history[k]);
  run("auto_k", lightStep({ error: NO_ANSWER, result: params("turn_on", lights) })); await m.scan();
  [p] = m.list();
  assert.strictEqual(p.title, "One or more of 3 lights did not turn on");
  assert(p.note.includes("Kitchen 1, Kitchen 2, Kitchen 3"));

  // The paired Turn OFF automation counts for its parent, but is not the parent's last run.
  later(1000); run("auto_k_turn_off_a", { "action/3": { error: NO_ANSWER, result: params("turn_off", ["light.k1"]) } }, "error", { error: NO_ANSWER });
  await m.scan();
  assert(m.list().some(x => x.ow_id === "auto_k" && x.title === "Kitchen 1 did not turn off"));
  assert(m.lastRuns().auto_k.at < iso(t));

  // It works again: says so, and is gone after a day of working.
  later(HOUR); run("auto_k", lightStep({ result: params("turn_on", lights) })); await m.scan();
  assert.strictEqual(m.list().find(x => x.title.includes("turn on")).worked_since, true);
  assert.strictEqual(m.list().find(x => x.title.includes("turn off")).worked_since, false, "another automation working proves nothing");
  later(25 * HOUR); run("auto_k", lightStep({ result: params("turn_on", lights) })); await m.scan();
  assert(!m.list().some(x => x.title.includes("turn on")));
  // Never seen working: gone after 7 days.
  assert.strictEqual(m.list().length, 1); later(7 * 24 * HOUR); assert.strictEqual(m.list().length, 0);

  // Clearing: gone, back if it happens again.
  run("auto_k", lightStep({ error: NO_ANSWER, result: params("turn_on", ["light.k1"]) })); await m.scan();
  assert.strictEqual(m.clear({ ow_id: "auto_k" }), 1); await m.scan(); assert.strictEqual(m.list().length, 0);
  later(HOUR); run("auto_k", lightStep({ error: NO_ANSWER, result: params("turn_on", ["light.k1"]) })); await m.scan();
  assert.strictEqual(m.list()[0].count, 1);

  // Other people's automations are never looked at.
  const gets = () => asks.filter(a => a === "trace/get").length, n = gets();
  run("1690183717927", { "action/0": { error: "boom" } }, "error"); await m.scan();
  assert.strictEqual(gets(), n);

  // No connection: an error, nothing lost, and it works the next time.
  denied = true; await assert.rejects(m.scan()); denied = false; await m.scan(); assert.strictEqual(m.list().length, 1);

  // A deleted automation takes its problems with it.
  items.delete("auto_k"); await m.scan(); assert.strictEqual(m.list().length, 0);

  // Only the innermost step, and a run that failed without a step.
  const nested = { trace: { "action/0": [{ error: "x" }], "action/0/choose/1/sequence/0": [{ error: "x" }] } };
  assert.deepStrictEqual(failedSteps(nested).map(s => s.path), ["action/0/choose/1/sequence/0"]);
  assert.strictEqual(failedSteps({ trace: {}, script_execution: "error", error: "bad" })[0].path, "run");

  // Reasons.
  for (const [raw, kind] of [[NO_ANSWER, "no_answer"], ["Error communicating with the device x: Not connected to x @ 192.0.2.1!", "offline"],
    ["Action notify.mobile_app_old not found", "no_action"], ["In 'time' condition: unknown 'after' entity input_datetime.night", "not_found"],
    ["Error rendering data template: UndefinedError: 'x' is undefined", "template"], ["expected int for dictionary value @ data['brightness']", "settings"], ["Something else", "other"]]) {
    assert.strictEqual(reasonFor(raw).kind, kind, raw);
  }
  console.log("Automation problems: all tests passed");
})().catch(e => { console.error(e); process.exit(1); });
