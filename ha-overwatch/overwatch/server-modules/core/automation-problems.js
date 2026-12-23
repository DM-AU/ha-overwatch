/* HA Overwatch server: what went wrong in an automation, in plain English (D-077).
 *
 * Reads Home Assistant's own record of each run (its traces) over the WebSocket, as they happen.
 * A run that stopped because a condition was not met, or that was still busy, is normal and never a problem.
 * One problem is one step failing for one reason: it is counted, not listed again for every run.
 * No file or network access of its own: everything comes in through the options, so it can be tested. */
"use strict";

const DAY = 24 * 60 * 60 * 1000;
const KEEP_MS = 7 * DAY;    // a problem not seen for this long is gone
const WORKING_MS = DAY;     // as is one whose step has worked again for this long
const MAX_PROBLEMS = 200;

/* ─── Why a step failed ───────────────────────────────────── */
// First match wins. `one` and `many` follow the name of the device.
const REASONS = [
  { kind: "no_answer", test: /did not respond|failed to send request|delivery.?(failed|error)|no response|timed? ?out|timeout/i,
    one: "It did not answer Home Assistant.", many: "They did not answer Home Assistant.",
    fix: "Check the power first, including any wall switch. If the power is on, the wireless signal there is probably weak." },
  { kind: "offline", test: /not connected|disconnected|cannot connect|failed to connect|connection|error communicating|unreachable|offline|unavailable/i,
    one: "Home Assistant could not reach it.", many: "Home Assistant could not reach them.",
    fix: "Check that it has power and is on the network, then look at its page in Home Assistant." },
  { kind: "no_action", test: /(action|service) \S+ (not found|does not exist)|(unable to find|unknown) (action|service)/i,
    one: "Home Assistant no longer has the action this step uses.",
    fix: "The app or device that provided it was probably removed or renamed. Choose the action again and save." },
  { kind: "not_found", test: /unknown .*entity|unknown device|(entity|device).*(not found|does not exist)|not a valid entity/i,
    one: "It uses a device or entity that Home Assistant does not have.",
    fix: "It was probably removed or renamed. Choose it again and save." },
  { kind: "not_allowed", test: /unauthori[sz]ed|permission|forbidden|not allowed|invalid (code|pin)/i,
    one: "The request was refused.", fix: "Check the sign-in or code for this device in Home Assistant." },
  { kind: "template", test: /template|undefinederror/i,
    one: "A value it needs could not be worked out.", fix: "Open the automation, check the step and save it again." },
  { kind: "settings", test: /expected |invalid|not a valid|required key|extra keys|does not support|not supported/i,
    one: "Home Assistant did not accept the step's settings.", fix: "Check the step's settings, for example something the device cannot do, and save again." },
];
const OTHER = { kind: "other", one: "Home Assistant gave an error it does not explain further.", fix: "The exact message is under Technical details." };
const reasonFor = raw => REASONS.find(r => r.test.test(raw)) || OTHER;

/* ─── Reading one trace ───────────────────────────────────── */
// What a device should be after an action, and how to say that it is not.
const EXPECT = {
  turn_on: ["on", "turn on"], turn_off: ["off", "turn off"], lock: ["locked", "lock"], unlock: ["unlocked", "unlock"],
  open_cover: ["open", "open"], close_cover: ["closed", "close"],
};
const list = v => Array.isArray(v) ? v.filter(Boolean).map(String) : v ? [String(v)] : [];
const message = e => typeof e === "string" ? e : e ? String(e.message || JSON.stringify(e)) : "";

// The steps that failed. An error is noted on every step around the one that failed: only the innermost counts.
function failedSteps(run) {
  const failed = [];
  for (const [path, elements] of Object.entries(run.trace || {})) {
    const el = [...(elements || [])].reverse().find(e => e && e.error);
    if (el) failed.push({ path, at: el.timestamp, raw: message(el.error), params: el.result?.params || null });
  }
  const inner = failed.filter(f => !failed.some(o => o.path.startsWith(f.path + "/")));
  if (!inner.length && (run.error || ["error", "aborted"].includes(run.script_execution))) {
    inner.push({ path: "run", at: run.timestamp?.finish || run.timestamp?.start, raw: message(run.error) || "The run stopped with an error.", params: null });
  }
  return inner;
}

// The devices a failed step was sent to. Home Assistant ignores ones of another kind (a camera in a switch action).
function askedDevices(params) {
  const ids = list(params?.target?.entity_id).concat(list(params?.service_data?.entity_id));
  const same = ids.filter(id => params.domain === "homeassistant" || id.startsWith(params.domain + "."));
  return [...new Set(same)];
}

// The condition that stopped a run: { entity, state, wanted }, or null when it is not a plain state check.
function unmetCondition(run) {
  for (const [path, elements] of Object.entries(run.trace || {})) {
    const m = /^condition\/(.+)\/entity_id\/(\d+)$/.exec(path);
    const r = m && elements?.[0]?.result;
    if (!r || r.state === undefined) continue;
    let node = run.config?.conditions || run.config?.condition;
    if (!Array.isArray(node)) node = [node];
    let not = false;
    for (const part of m[1].split("/")) { if (node?.condition === "not") not = !not; node = node?.[part]; }
    if (r.result !== not) continue;
    const entity = list(node?.entity_id)[Number(m[2])];
    if (entity) return { entity, state: String(r.state), wanted: !not ? list(r.wanted_state).join(" or ") : list(node.state).includes("home") ? "not_home" : "" };
  }
  return null;
}

/* ─── Words ───────────────────────────────────────────────── */
function names(all) {
  const shown = all.length > 6 ? all.slice(0, 5).concat(`${all.length - 5} more`) : all;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}
const KINDS = { light: "lights", switch: "switches", siren: "sirens", lock: "locks", cover: "covers", camera: "cameras" };
const STATES = { not_home: "away", unavailable: "offline", unknown: "unknown" };
const sayState = s => String(s).split(" or ").map(x => STATES[x] || x).join(" or ");

function describe(p, nameOf) {
  const [domain, service] = String(p.action || "").split(".");
  const reason = [...REASONS, OTHER].find(r => r.kind === p.reason) || OTHER;
  const verb = EXPECT[service]?.[1];
  const failing = p.failing || [], asked = p.asked || [];
  const who = failing.length ? failing : asked.length === 1 ? asked : [];
  const say = who.map(nameOf);
  const kind = KINDS[domain] || "devices";
  let title;
  if (/(^|\/)conditions?(\/|$)/.test(p.path)) title = "A condition could not be checked";
  else if (p.path === "run") title = "The automation stopped with an error";
  else if (domain === "notify") title = "A notification was not sent";
  else if (who.length) title = verb ? `${names(say)} did not ${verb}` : `A step failed for ${names(say)}`;
  else if (asked.length) title = verb ? `One or more of ${asked.length} ${kind} did not ${verb}` : `A step failed for one or more of ${asked.length} ${kind}`;
  else title = "A step failed";
  const seen = Object.entries(p.devices || {}).sort((a, b) => b[1] - a[1]).slice(0, 5);
  return {
    id: p.id, ow_id: p.owner, name: p.name, title,
    why: (who.length > 1 && reason.many) || reason.one,
    fix: reason.fix,
    note: !failing.length && asked.length > 1 ? `Home Assistant did not say which one. It was sent to: ${asked.map(nameOf).join(", ")}.` : "",
    often: p.count > 1 && asked.length > 1 && seen.length ? seen.map(([id, n]) => `${nameOf(id)} (${n})`).join(", ") : "",
    carried_on: p.carried_on === true,
    count: p.count, first_at: p.first_at, last_at: p.last_at,
    worked_since: !!(p.ok_at && p.ok_at > p.last_at),
    detail: [p.action && `Action: ${p.action}`, `Step: ${p.path}`, `Home Assistant said: ${p.raw}`].filter(Boolean).join("\n"),
  };
}

function describeRun(r, nameOf) {
  if (r.outcome === "ok") return "It worked.";
  if (r.outcome === "problem") return "Something went wrong.";
  if (r.outcome === "busy") return "It was still busy with the run before, so it did nothing. That is normal.";
  const c = r.unmet;
  const why = c ? ` ${nameOf(c.entity)} was ${sayState(c.state)}${c.wanted ? `, not ${sayState(c.wanted)}` : ""}.` : "";
  return `A condition was not met, so it did nothing. That is normal.${why}`;
}

/* ─── The monitor ─────────────────────────────────────────── */
// request(payload): a Home Assistant WebSocket command. managed(): Map of HA automation id -> { owner, name, child }.
function createAutomationProblems({ request, managed, nameOf = id => id, load = () => null, save = () => {}, now = Date.now, onChange = () => {} }) {
  const stored = load();
  const state = { problems: [], last_runs: {}, seen: [], last_scan: null, ...(stored && !Array.isArray(stored) ? stored : {}) };
  let busy = null, stillRunning = true;   // true: always look once after starting

  function tidy() {
    const t = now();
    state.problems = state.problems.filter(p => {
      const last = Date.parse(p.last_at);
      return t - last < KEEP_MS && !(p.ok_at && Date.parse(p.ok_at) - last > WORKING_MS);
    }).sort((a, b) => b.last_at.localeCompare(a.last_at)).slice(0, MAX_PROBLEMS);
  }

  // Home Assistant says that a device failed, not which: the ones that were not as asked afterwards.
  async function notAsAsked(step, asked, finish) {
    const want = EXPECT[String(step.params?.service)]?.[0];
    if (!want || !asked.length) return [];
    const from = Date.parse(step.at);
    const to = Math.min((Date.parse(finish) || from) + 1000, from + 30000);
    try {
      const past = await request({ type: "history/history_during_period", start_time: new Date(from).toISOString(), end_time: new Date(to).toISOString(),
        entity_ids: asked, include_start_time_state: true, significant_changes_only: false, minimal_response: true, no_attributes: true });
      return asked.filter(id => { const rows = past?.[id]; return rows?.length && rows[rows.length - 1].s !== want; });
    } catch { return []; }
  }

  async function take(item, run) {
    const at = new Date(run.timestamp?.start || now()).toISOString();
    const steps = failedSteps(run);
    const failedKeys = new Set();
    for (const step of steps) {
      const action = step.params?.domain ? `${step.params.domain}.${step.params.service}` : "";
      const asked = step.params ? askedDevices(step.params) : [];
      const failing = await notAsAsked(step, asked, run.timestamp?.finish);
      const reason = reasonFor(step.raw).kind;
      const id = [item.id, step.path, reason].join("|");
      failedKeys.add(id);
      let p = state.problems.find(x => x.id === id);
      if (!p) { p = { id, item: item.id, path: step.path, reason, first_at: at, last_at: at, count: 0, devices: {} }; state.problems.push(p); }
      p.count++;
      failing.forEach(d => { p.devices[d] = (p.devices[d] || 0) + 1; });
      if (at >= p.last_at) Object.assign(p, { last_at: at, owner: item.owner, name: item.name, action, asked, failing, raw: step.raw.slice(0, 500), carried_on: run.script_execution === "finished" });
    }
    // Only a run that got to the step and passed it shows that it works again.
    state.problems.forEach(p => {
      if (p.item === item.id && !failedKeys.has(p.id) && (run.trace?.[p.path] || (p.path === "run" && run.script_execution === "finished")) && at > (p.ok_at || "")) p.ok_at = at;
    });
    const last = state.last_runs[item.owner];
    if (item.child || (last && last.at > at)) return;
    const exec = String(run.script_execution || "");
    const outcome = steps.length ? "problem" : exec === "failed_conditions" ? "conditions" : /^failed_/.test(exec) ? "busy" : "ok";
    state.last_runs[item.owner] = { at, outcome, ...(outcome === "conditions" ? { unmet: unmetCondition(run) } : {}) };
  }

  async function doScan() {
    const items = await managed();
    const rows = (await request({ type: "trace/list", domain: "automation" }) || []).filter(r => items.has(String(r.item_id)));
    const seen = new Set(state.seen);
    const before = JSON.stringify([state.problems, state.last_runs]);
    const fresh = rows.filter(r => r.state === "stopped" && !seen.has(r.run_id))
      .sort((a, b) => String(a.timestamp?.start).localeCompare(String(b.timestamp?.start)));
    for (const r of fresh) {
      let run;
      try { run = await request({ type: "trace/get", domain: "automation", item_id: r.item_id, run_id: r.run_id }); }
      catch (e) { if (e.code !== "not_found") throw e; }   // not_found: pushed out by newer runs
      if (run) await take({ id: String(r.item_id), ...items.get(String(r.item_id)) }, run);
      seen.add(r.run_id);
    }
    stillRunning = rows.some(r => r.state !== "stopped");
    const kept = new Set(rows.map(r => r.run_id));
    state.seen = [...seen].filter(id => kept.has(id));   // Home Assistant keeps a few runs of each automation
    const owners = new Set([...items.values()].map(i => i.owner));
    state.problems = state.problems.filter(p => items.has(p.item));   // the automation was deleted
    Object.keys(state.last_runs).forEach(id => { if (!owners.has(id)) delete state.last_runs[id]; });
    tidy();
    state.last_scan = new Date(now()).toISOString();
    const changed = before !== JSON.stringify([state.problems, state.last_runs]);
    if (changed || fresh.length) save(state);
    if (changed) onChange();
    return { ok: true, runs: fresh.length, problems: state.problems.length };
  }

  return {
    scan() { return busy || (busy = doScan().finally(() => { busy = null; })); },
    needsScan: () => stillRunning,
    list() { tidy(); return state.problems.map(p => describe(p, nameOf)); },
    lastRuns() { return Object.fromEntries(Object.entries(state.last_runs).map(([id, r]) => [id, { at: r.at, outcome: r.outcome, text: describeRun(r, nameOf) }])); },
    // Clearing forgets a problem; it comes back if it happens again.
    clear({ ids = [], ow_id = "", all = false } = {}) {
      const gone = new Set(ids.map(String)), n = state.problems.length;
      state.problems = state.problems.filter(p => !(all || gone.has(p.id) || (ow_id && p.owner === String(ow_id))));
      save(state);
      return n - state.problems.length;
    },
    status: () => ({ last_scan: state.last_scan, problems: state.problems.length }),
  };
}

module.exports = { createAutomationProblems, failedSteps, unmetCondition, reasonFor, describe };
