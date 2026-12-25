/* HA Overwatch server: who or what turned an alarm or zone switch on or off, for the incident report (D-065).
 * HA gives every change a context: a user, or the automation or script behind it. When Overwatch itself writes a switch, the
 * reason is the change it is acting on, so during() carries that along.
 * createWhoChanged() has no I/O of its own, so scripts/test-who-changed.js can run it without HA.
 *
 * A source is { by, sure }. sure: false means that a button pressed on a dashboard at that moment is a better answer,
 * because HA sees every dashboard, and every other add-on, as one and the same user.
 * entity: the sensor whose change led to it, when that is known: it started the automation, or it paused the alarm (D-104). */

const KEEP_RUNS = 500;       // automations and scripts that ran lately
const ZONES_MS = 10000;      // an alarm follows its zones within this time

/* deps: personOf(user id) -> name of the person entity or null, now() */
function createWhoChanged(deps) {
  const now = deps.now || Date.now;
  const runs = new Map();    // context id -> { text: 'the automation "Name"', entity: what started it }
  const causes = new Map();  // context id -> the sensor that changed, for what HA starts because of it
  const zones = new Map();   // zone switch -> { on, at, source }
  let users = new Map(), ownId = null, current = null;

  // Automations and scripts tell HA that they start, just before they do anything.
  function onRun(kind, name, context) {
    if (!context?.id || runs.has(context.id)) return;   // a script called by an automation: the automation says more
    runs.set(context.id, { text: `the ${kind} "${name}"`, entity: causes.get(context.parent_id) });
    if (runs.size > KEEP_RUNS) runs.delete(runs.keys().next().value);
  }

  function noteSensor(entity, context) {
    if (!context?.id) return;
    causes.set(context.id, entity);
    if (causes.size > KEEP_RUNS) causes.delete(causes.keys().next().value);
  }

  function setUsers(list, own) {
    users = new Map((list || []).map(u => [u.id, u]));
    ownId = own || null;
  }

  function sourceOf(context) {
    const id = context?.user_id;
    if (!id) {
      const run = runs.get(context?.id) || runs.get(context?.parent_id);
      return run ? { by: `by ${run.text}`, sure: true, ...(run.entity && { entity: run.entity }) } : { by: "by an unidentified source in Home Assistant", sure: false };
    }
    const user = users.get(id);
    if (id === ownId || (user?.system_generated && user.name === "Supervisor")) return { by: "by another add-on in Home Assistant", sure: false };
    if (user?.system_generated) return { by: `through ${user.name}`, sure: true };   // such as Home Assistant Cloud
    const name = deps.personOf(id) || user?.name;
    return name ? { by: `by ${name} in Home Assistant`, sure: true } : { by: "by an unnamed user in Home Assistant", sure: false };
  }

  // Everything Overwatch turns while fn runs is because of source.
  function during(source, fn) {
    const before = current;
    current = source;
    try { return fn(); } finally { current = before; }
  }

  // An alarm switch without a source of its own is following its zones: the last one that changed decided it.
  function followed(zoneSwitches, on) {
    const last = zoneSwitches.map(z => zones.get(z)).filter(z => z && z.on === on && now() - z.at <= ZONES_MS).sort((a, b) => b.at - a.at)[0];
    return last ? last.source : { by: `because all its zones were turned ${on ? "on" : "off"}`, sure: false };
  }

  return { onRun, noteSensor, setUsers, sourceOf, during, followed, current: () => current, noteZone: (entity, on, source) => zones.set(entity, { on, at: now(), source }) };
}

module.exports = { createWhoChanged };
