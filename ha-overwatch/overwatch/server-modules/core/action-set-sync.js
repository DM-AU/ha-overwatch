/* HA Overwatch server: where action sets are used, and carrying a saved or deleted set over to every alarm and automation
 * that uses it (D-082). An automation that was changed in Home Assistant itself is left as it is there and reported. */
const S = require("./shared");
const sets = require("./action-sets");
const { homeForAutomations, editedInHA } = require("./automation-scopes");

const NO_FILE = "Overwatch cannot read Home Assistant's automations now, so it cannot tell where the set is used. Nothing was changed.";
const ownDraft = ([id, auto]) => (auto.variables?.ow_draft && String(auto.variables.ow_draft.id) === id ? auto.variables.ow_draft : null);
const alarmActions = alarm => Object.values(alarm.responses || {}).flatMap(r => r?.actions || []);

// { set id: [{ kind, id, name }] }, and whether the automations could be read.
function usesOfSets() {
  const uses = {}, current = S.haAutomationsById();
  const add = (kind, id, name, actions) => new Set((actions || []).filter(a => sets.isUse(a) && !a.own).map(a => a.set_id)).forEach(s => (uses[s] ||= []).push({ kind, id, name }));
  S.loadAlarms().forEach(a => add("alarm", a.id, a.name || a.id, alarmActions(a)));
  for (const entry of current || []) { const d = ownDraft(entry); if (d) add("automation", entry[0], d.name || entry[0], d.actions); }
  return { uses, complete: !!current };
}

function build(draft, home) {
  const main = S.buildHAAutomation(draft, home.zones, home.groups, home.floors);
  return [main, ...S.buildHAAutomationTurnOffSet(draft, home.zones, home.groups, main, home.floors)];
}
const built = auto => auto?.variables?.ow_built;

/* Sends Home Assistant the automations that use a set and come out differently. change(draft) gives a new draft, or null to
 * leave it as it is. */
async function updateAutomations(change = () => null) {
  const current = S.haAutomationsById(), home = homeForAutomations(), known = sets.loadActionSets();
  const updated = [], left = [], errors = [];
  let sent = false;
  for (const entry of current || []) {
    const [id, auto] = entry, old = ownDraft(entry);
    if (!old || !(old.actions || []).some(sets.isUse) || old.actions.some(a => sets.isLost(a, known))) continue;
    const next = change(old), draft = next || old;
    try {
      const made = build(draft, home);
      if (editedInHA(auto, made[0])) {
        left.push(old.name || id);
        if (next) { await S.pushHAAutomation({ ...auto, variables: { ...auto.variables, ow_draft: next } }); sent = true; }
        continue;
      }
      const stale = [...current.values()].filter(a => a.variables?.ow_parent_automation_id === id && !made.some(m => m.id === String(a.id)));
      const send = made.filter((m, i) => (i === 0 && next) || built(m) !== built(current.get(m.id)));
      for (const m of send) await S.pushHAAutomation(m);
      for (const a of stale) await S.deleteHAAutomation(String(a.id));
      if (send.length || stale.length) { sent = true; updated.push(old.name || id); }
    } catch (e) { errors.push(`${old.name || id}: ${e.message}`); console.warn(`[OW-Auto] ${id} could not be updated for an action set: ${e.message}`); }
  }
  if (sent) await S._reloadHAAutomations();
  return { updated, left, errors };
}

async function updateAlarms() {
  if (!S.loadAlarms().some(a => alarmActions(a).some(sets.isUse))) return [];
  const { errors } = await S.syncAlarmResponseAutomations();
  return errors.map(e => `${e.id}: ${e.error}`);
}

async function saveSet(raw) {
  const set = sets.cleanSet(raw), all = sets.loadActionSets(), at = all.findIndex(s => s.id === set.id);
  if (all.some(s => s.id !== set.id && s.name.toLowerCase() === set.name.toLowerCase())) throw new Error(`There is already an action set called ${set.name}`);
  sets.saveActionSets(at < 0 ? [...all, set] : all.map(s => (s.id === set.id ? set : s)));
  const alarms = await updateAlarms(), autos = await updateAutomations();
  return { set, updated: autos.updated, left: autos.left, errors: [...alarms, ...autos.errors] };
}

// mode "copy": every place gets its own copy of the actions; "remove": the actions go from every place.
async function deleteSet(id, mode) {
  const all = sets.loadActionSets(), set = all.find(s => s.id === id);
  if (!set) throw new Error("This action set no longer exists");
  const mine = a => sets.isUse(a) && !a.own && a.set_id === id;
  const swap = actions => (mode === "remove" ? actions.filter(a => !mine(a))
    : actions.map(a => (mine(a) ? { ...a, set_id: "", own: { name: set.name, actions: JSON.parse(JSON.stringify(set.actions)) } } : a)));
  if (!S.haAutomationsById()) throw new Error(NO_FILE);

  const autos = await updateAutomations(draft => (draft.actions.some(mine) ? { ...draft, actions: swap(draft.actions) } : null));
  if (autos.errors.length) return { deleted: false, ...autos };
  const alarms = S.loadAlarms();
  if (alarms.some(a => alarmActions(a).some(mine))) {
    S.saveAlarms(alarms.map(a => ({ ...a, responses: Object.fromEntries(Object.entries(a.responses || {}).map(([k, r]) => [k, r?.actions ? { ...r, actions: swap(r.actions) } : r])) })));
    const { errors } = await S.syncAlarmResponseAutomations();
    if (errors.length) return { deleted: false, updated: autos.updated, left: autos.left, errors: errors.map(e => `${e.id}: ${e.error}`) };
  }
  sets.saveActionSets(all.filter(s => s.id !== id));
  // The other sets no longer have to share devices with this one.
  const rest = await updateAutomations();
  return { deleted: true, updated: autos.updated, left: autos.left, errors: [...await updateAlarms(), ...rest.errors] };
}

// Changes text in the sets, for a zone, group or alarm that was renamed. True when something changed.
function rewriteSets(rewrite) {
  const now = sets.loadActionSets(), next = rewrite(now);
  if (JSON.stringify(next) === JSON.stringify(now)) return false;
  sets.saveActionSets(next);
  return true;
}

module.exports = { usesOfSets, saveSet, deleteSet, rewriteSets };
