/* HA Overwatch server: keeps the automations made in the Automation Editor right when the home changes (D-078).
 * Home Assistant has a finished copy of each automation, with every entity written out. When a zone, group, floor or device
 * is added, removed, moved or renamed, the automations that this changes are generated again and sent, so what was ticked
 * as a whole keeps covering all of it. The rest are left alone, and so is one that was changed in Home Assistant itself.
 * config/automation_home.json has the home the automations were last made for. */
const { isDeepStrictEqual } = require("util");
const S = require("./shared");
const { jsonFile } = require("./json-file");
const turnOff = require("./turn-off");
const { homeForAutomations, editedInHA, withAway } = require("./automation-scopes");
const { isUse, isLost, withSets } = require("./action-sets");
const { rewriteSets } = require("./action-set-sync");

const file = jsonFile("automation_home.json");
const SETTLE_MS = 5000;    // several saves in a row are one change
const RETRY_MS = 60000;

// Entity ids that a new zone or group name changes: old -> new.
function renamedEntities(was, now) {
  const out = new Map(), slug = x => S.nameSlug(x.name) || x.id;
  const add = (before, after, kind) => after.forEach(x => {
    const old = before.find(o => o.id === x.id);
    if (!old || slug(old) === slug(x)) return;
    out.set(`switch.overwatch_zone_${kind}${slug(old)}`, `switch.overwatch_zone_${kind}${slug(x)}`);
    out.set(`switch.overwatch_camera_${kind || "zone_"}${slug(old)}`, `switch.overwatch_camera_${kind || "zone_"}${slug(x)}`);
    out.set(`binary_sensor.overwatch_zone_${kind}${slug(old)}_triggered`, `binary_sensor.overwatch_zone_${kind}${slug(x)}_triggered`);
  });
  add(was.zones, now.zones, "");
  add(was.groups, now.groups, "group_");
  return out;
}
const replaceIds = (v, ids) => (typeof v === "string" ? ids.get(v) ?? v
  : Array.isArray(v) ? v.map(x => replaceIds(x, ids))
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, replaceIds(x, ids)])) : v);

// Not buildHAAutomationSet: that drops entities HA does not have, and HA adds new and renamed ones a little later.
function build(draft, home) {
  const main = S.buildHAAutomation(draft, home.zones, home.groups, home.floors);
  return [main, ...S.buildHAAutomationTurnOffSet(draft, home.zones, home.groups, main, home.floors)];
}
const steps = set => JSON.parse(JSON.stringify(set.map(({ variables, ...rest }) => rest)));

// The first time only the home is noted: what is in Home Assistant stays as it is until something changes.
function noteHome() {
  if (file.load()) return true;
  const now = homeForAutomations();
  if (now.zones.length) file.save(now);
  return true;
}

// Returns false when it has to be tried again.
async function syncAutomations() {
  const now = homeForAutomations(), was = file.load();
  if (!was) return noteHome();
  const current = S.haAutomationsById();
  if (!current) return true;   // no access to HA's file: not running as an add-on
  // Sent before Away meant anywhere but home (D-079): these are sent again although the home is the same.
  const oldAway = auto => !!(auto.variables?.ow_draft && String(auto.variables.ow_draft.id) === String(auto.id) && withAway(auto));
  // The same for those that turn something off in an older way (D-081, D-084).
  const partsOf = id => [...current.values()].filter(a => a.variables?.ow_parent_automation_id === id && a.variables.ow_child_type === "turn_off");
  const oldOff = ({ ow_draft: draft, ow_turn_off: version } = {}) => version !== turnOff.VERSION && (draft?.actions || []).some(a => a.clear_mode && a.clear_mode !== "none");
  const outdated = auto => oldAway(auto) || (String(auto.variables?.ow_draft?.id) === String(auto.id) && oldOff(auto.variables));
  if (isDeepStrictEqual(was, now) && ![...current.values()].some(outdated)) return true;
  // Not on missing information: a failed read gives no zones or only the default floor, and without HA's devices some
  // would look gone.
  const lost = list => was[list].length && !now[list].some(x => was[list].some(o => o.id === x.id));
  if (lost("zones") || lost("floors") || !S.haListenerConnected || !S.haRegistry.entities?.length || !Object.keys(S.serverHaStates).length) return false;

  const ids = renamedEntities(was, now), updated = [], left = [];
  let failed = false;
  // Before is made with the action sets as they were, and a renamed zone or group is renamed in the sets too.
  const setsWere = S.loadActionSets();
  rewriteSets(all => replaceIds(all, ids));
  for (const [id, auto] of current) {
    const draft = auto.variables?.ow_draft;
    if (!draft || String(draft.id) !== id) continue;   // the owner's own, or a part of another
    if ((draft.actions || []).some(a => isLost(a, setsWere))) continue;   // its set cannot be read
    try {
      const before = withSets(setsWere, () => build(draft, was)), after = build(replaceIds(draft, ids), now);
      if (isDeepStrictEqual(steps(before), steps(after)) && !outdated(auto)) continue;
      // The main one last: it has the version that says all of them are done.
      const children = partsOf(id);
      if (editedInHA(auto, before[0]) || children.some(c => c.variables.ow_built && editedInHA(c))) { left.push(draft.name || id); continue; }
      for (const made of [...after].reverse()) await S.pushHAAutomation(made);
      const keep = new Set(after.map(a => a.id));
      for (const c of children) if (!keep.has(String(c.id))) await S.deleteHAAutomation(String(c.id));
      updated.push(draft.name || id);
    } catch (e) { failed = true; console.warn(`[OW-Auto] ${id} could not be updated for a changed home: ${e.message}`); }
  }
  if (updated.length) {
    await S._reloadHAAutomations();
    console.log(`[OW-Auto] Updated for a changed zone, group, floor or device, or for a newer version: ${updated.join(", ")}`);
  }
  if (left.length) console.log(`[OW-Auto] Left alone, changed in Home Assistant or saved by an older version: ${left.join(", ")}`);
  // "All lights / sirens in this alarm's zones" and the action sets in alarms are written out in the same way.
  const inAlarms = S.loadAlarms().some(a => JSON.stringify(a.responses || {}).includes('"auto_zones":true') || Object.values(a.responses || {}).some(r => (r?.actions || []).some(isUse)));
  if (inAlarms && (await S.syncAlarmResponseAutomations()).errors.length) failed = true;
  if (!failed) file.save(now);
  return !failed;
}

let timer = null, running = Promise.resolve();
function homeChanged(delay = SETTLE_MS) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    running = running.then(syncAutomations).catch(e => { console.warn(`[OW-Auto] could not update automations: ${e.message}`); return false; })
      .then(done => { if (!done) homeChanged(RETRY_MS); });
  }, delay);
  timer.unref?.();
}

S.homeChanged = homeChanged;
S.noteAutomationHome = noteHome;
S.syncAutomations = syncAutomations;
