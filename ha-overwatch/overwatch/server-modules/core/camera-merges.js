/* HA Overwatch server: finds cameras that Home Assistant has more than once, and merges them into one (D-091).
 * Part of the server, used by the parts that count detections or show cameras. Names shared with other parts are on S (see README.md).
 *
 * Two copies are suggested as one camera when their hardware has the same serial number or network address, or when they
 * keep starting the same detection at the same moment. Nothing is merged until an admin says so.
 * A merge changes Overwatch only: the zone files get the chosen camera and the detections of every used copy, and what
 * they had is kept in the merge, so that separating puts it back. core/ow-camera-merges.js has what a merge looks like. */
const S = require("./shared");
const { jsonFile } = require("./json-file");
const { detectionKind } = require("./detection-kind");
const { cameraHardware, cameraSource } = require("../../core/ow-camera-source");
const createMerges = require("../../core/ow-camera-merges");
const { HA_AREA_FILTERS } = require("../../core/ow-ha-filters")(id => (S.serverHaStates || {})[id]);

const mergesFile = jsonFile("camera_merges.json");
let _merges = null;
const load = () => createMerges((mergesFile.load() || []).filter(m => m && Array.isArray(m.views) && m.views.length), id => (S.serverHaStates || {})[id]);
Object.defineProperty(S, "cameraMerges", { get: () => _merges || (_merges = load()), configurable: true });
S.saveCameraMerges = list => { mergesFile.save(list); _merges = load(); };
S.cameraSuggestions = cameraSuggestions;
S.changeCameraMerges = changeCameraMerges;
S.noteDetectionStart = noteDetectionStart;
S.coveredByMerges = coveredByMerges;
S.repairCameraMerges = repairCameraMerges;

const LISTS = ["sensors", "cameras", "lights", "sirens"];
const seenFile = jsonFile("camera_twins.json");       // how often two cameras detected something together
const lowResFile = jsonFile("cam_low_res.json");
// The copy with the recordings usually has the best picture, and does not ask the camera for a second stream.
const RECORDERS = ["unifiprotect", "frigate", "synology_dsm", "blueiris", "zoneminder", "motioneye"];
const MAIN_KINDS = ["person", "vehicle", "animal"];
const KIND_NAMES = { person: "Person", vehicle: "Vehicle", animal: "Animal", motion: "Motion" };

const state = id => (S.serverHaStates || {})[id];
const works = id => !!state(id) && state(id).state !== "unavailable";
const streams = id => { const f = state(id)?.attributes?.supported_features; return f === undefined || (Number(f) & 2) !== 0; };   // live video, not only still pictures
const nameOf = d => d.name_by_user || d.name || d.id;
const words = id => `${id.split(".")[1].replace(/_/g, " ")} ${state(id)?.attributes?.friendly_name || ""}`.toLowerCase();
const uniq = a => [...new Set(a)];

/* ── The cameras in Home Assistant ── */
let _cameras = { key: null, map: new Map() };
// device id -> { id, device, name, platform, area, cameras: [entity ids, best first], entries }
function cameraDevices() {
  const reg = S.haRegistry || {};
  if (_cameras.key === reg.entities) return _cameras.map;
  const devices = new Map((reg.devices || []).map(d => [d.id, d])), map = new Map(), entries = new Map();
  for (const e of reg.entities || []) if (e.device_id && !e.disabled_by && !/^(camera|binary_sensor)\.overwatch_/.test(e.entity_id)) entries.set(e.device_id, [...(entries.get(e.device_id) || []), e]);
  for (const [id, own] of entries) {
    const device = devices.get(id), cams = own.filter(e => e.entity_id.startsWith("camera."));
    if (!device || !cams.length || !cams[0].platform) continue;
    map.set(id, { id, device, name: nameOf(device), platform: cams[0].platform, area: device.area_id || cams[0].area_id || null, cameras: cams.map(e => e.entity_id), entries: own });
  }
  _cameras = { key: reg.entities, map };
  return map;
}
const isLow = id => /\b(low|sub|fluent|substream|medium|balanced)\b/.test(words(id));
const rank = id => (works(id) ? 0 : 10) + (/\bsnapshots?\b/.test(words(id)) ? 5 : 0) + (isLow(id) ? 3 : /\b(high|clear|main|mainstream)\b/.test(words(id)) ? 0 : 1);
const best = ids => [...ids].sort((a, b) => rank(a) - rank(b))[0];
const alive = cam => cam.cameras.some(works);
const lens = text => /\b(zoom|tele|telephoto|autotrack|lens 1)\b/.test(text) ? "zoom" : "wide";

/* ── Which are the same ── */
const pairKey = (a, b) => [a, b].sort().join("|");
let _seen = null, _seenDirty = false, _seenSaved = 0;
const seen = () => _seen || (_seen = { pairs: {}, apart: [], ...(seenFile.load() || {}) });
function saveSeen() { seenFile.save(seen()); _seenDirty = false; _seenSaved = Date.now(); }

const QUIET_MS = 20000;      // a detection starts when there was none for this long
const TOGETHER_MS = 1500;
const ENOUGH = 6, SHARE = 0.75;
const lastOn = new Map(), lastOff = new Map();    // "device|kind" -> ms

/* A camera's sensor turned on or off. Told by ha-listener.js; costs nothing for other sensors. Two copies of one camera start
 * within about a second of each other, again and again. One copy may see more than the other, so the share is that of the
 * copy that detects less. */
function noteDetectionStart(entityId, was, now) {
  if (!entityId.startsWith("binary_sensor.") || !now || (now.state !== "on" && now.state !== "off")) return;
  const entry = S.registryEntry?.(entityId), cam = entry?.device_id && cameraDevices().get(entry.device_id);
  if (!cam) return;
  const kind = detectionKind(entityId, now, entry);
  if (!MAIN_KINDS.includes(kind)) return;
  const key = `${cam.id}|${kind}`, at = Date.parse(now.last_changed) || Date.now();
  if (now.state === "off") { lastOff.set(key, at); return; }
  if (was !== "off") return;
  const quiet = at - Math.max(lastOff.get(key) || 0, lastOn.get(key)?.at || 0);
  const mine = { at, start: quiet > QUIET_MS };
  lastOn.set(key, mine);
  for (const other of cameraDevices().values()) {
    if (other.id === cam.id || other.platform === cam.platform || other.area !== cam.area || !alive(other) || S.cameraMerges.ofDevice(cam.id) && S.cameraMerges.ofDevice(cam.id) === S.cameraMerges.ofDevice(other.id)) continue;
    const theirs = lastOn.get(`${other.id}|${kind}`), together = theirs && Math.abs(at - theirs.at) <= TOGETHER_MS;
    const name = pairKey(cam.id, other.id);
    if (!mine.start && !(together && theirs.start)) continue;
    const pair = seen().pairs[name] || (seen().pairs[name] = {});
    const count = pair[kind] || (pair[kind] = { a: 0, b: 0, both: 0 });
    if (mine.start) count[cam.id < other.id ? "a" : "b"]++;
    if (together && (mine.start || theirs.start) && theirs.pairedWith !== cam.id) { count.both++; theirs.pairedWith = cam.id; mine.pairedWith = other.id; }
    _seenDirty = true;
  }
  if (_seenDirty && Date.now() - _seenSaved > 300000) saveSeen();
}
function detectTogether(a, b) {
  const pair = Object.values(seen().pairs[pairKey(a.id, b.id)] || {});
  const both = pair.reduce((n, c) => n + c.both, 0), least = pair.reduce((n, c) => n + Math.min(c.a, c.b), 0);
  return both >= ENOUGH && both >= least * SHARE;
}
// Why two are the same camera: "number", "moments" or "".
function sameCamera(a, b) {
  if (a.platform === b.platform || seen().apart.includes(pairKey(a.id, b.id))) return "";
  const numbers = cameraHardware(b.device);
  return cameraHardware(a.device).some(n => numbers.includes(n)) ? "number" : detectTogether(a, b) ? "moments" : "";
}

// Groups of cameras that belong together, with the zones that have them and what the review page starts with.
function cameraSuggestions(zones = S.loadZones()) {
  if (!S.haRegistry?.loaded) return [];
  const cams = [...cameraDevices().values()], groups = [], done = new Set();
  const merged = cam => S.cameraMerges.ofDevice(cam.id);
  for (const first of cams) {
    if (done.has(first.id) || merged(first)) continue;
    const group = [first], why = new Set();
    done.add(first.id);
    for (let i = 0; i < group.length; i++) {
      for (const other of cams) {
        const reason = !group.includes(other) && sameCamera(group[i], other);
        if (!reason) continue;
        why.add(reason);
        const merge = merged(other);
        for (const c of merge ? merge.copies.map(x => cameraDevices().get(x.device)).filter(Boolean) : [other]) { if (!group.includes(c)) group.push(c); done.add(c.id); }
      }
    }
    if (group.length < 2 || group.length > 5 || group.filter(alive).length < 2) continue;   // five: rather a shared number of a recorder
    const merges = uniq(group.map(merged).filter(Boolean));
    if (merges.length > 1) continue;
    const at = zonesOf(group, zones);
    if (!at.length) continue;
    groups.push({
      key: group.map(c => c.id).sort().join("|"), merge: merges[0]?.id || "", zone_ids: at.map(z => z.id),
      why: why.has("moments") ? "They report the same things at the same moments, within a second or so of each other." : "They have the same serial number or network address.",
      plan: draft(group, zones, merges[0]),
    });
  }
  return groups;
}

/* ── Making one of them ── */
function zonesOf(group, zones) {
  const cams = new Set(group.flatMap(c => c.cameras)), all = new Set(group.flatMap(c => c.entries.map(e => e.entity_id)));
  const has = (z, ids, lists) => lists.some(k => (z[k] || []).some(id => ids.has(id))) || (z.ha_excluded_entities || []).some(id => ids.has(id));
  const areas = new Set(group.map(c => c.area).filter(Boolean));
  return [zones.filter(z => has(z, cams, ["cameras"])), zones.filter(z => has(z, all, LISTS)), zones.filter(z => areas.has(z.ha_area_id))].find(l => l.length) || [];
}

// A detection without the camera's name in it, for one that is not of the usual kinds: "Baby cry", "Speaking".
function ownName(entry, cam) {
  let name = String(entry.original_name || state(entry.entity_id)?.attributes?.friendly_name || entry.entity_id.split(".")[1].replace(/_/g, " "));
  if (name.toLowerCase().startsWith(cam.name.toLowerCase())) name = name.slice(cam.name.length);
  name = name.replace(/\b(detected|detection)\b/gi, "").trim() || "Detection";
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/* What a merge of these cameras would be. `zones` are as loadZones gives them: what a zone ignores is not in its lists.
 * choice: { name, video, low, source, off: [keys of detections to ignore], unused: [devices] }, each left out for the best one. */
function draft(group, zones, merge, choice = {}) {
  const used = new Set(zones.flatMap(z => LISTS.flatMap(k => z[k] || []))), ignored = S.ghostedEntityIds(zones);
  // An entry that is offline while the same integration has another one that works is a leftover.
  const leftover = c => !alive(c) && group.some(o => o !== c && o.platform === c.platform && alive(o));
  const unused = choice.unused || group.filter(leftover).map(c => c.id);
  const copies = group.filter(c => !unused.includes(c.id));
  const platforms = uniq(copies.map(c => c.platform));
  const live = platforms.filter(p => copies.some(c => c.platform === p && alive(c)));
  const inUse = p => copies.some(c => c.platform === p && c.cameras.some(id => used.has(id)));
  const plays = live.filter(p => copies.some(c => c.platform === p && c.cameras.some(id => works(id) && streams(id)))), good = plays.length ? plays : live;
  const video = platforms.includes(choice.video) ? choice.video : RECORDERS.find(p => good.includes(p)) || good.find(inUse) || good[0] || platforms[0];

  // What each integration can show: one picture for each of its devices, or for each lens.
  const wideFirst = (a, b) => a.lens.localeCompare(b.lens);   // "wide", "zoom"
  const shows = p => {
    const own = copies.filter(c => c.platform === p);
    if (own.length > 1) return own.map(c => ({ camera: best(c.cameras), lens: lens(c.name.toLowerCase()), device: c })).sort(wideFirst);
    return uniq(own[0].cameras.map(id => lens(words(id)))).map(l => ({ camera: best(own[0].cameras.filter(id => lens(words(id)) === l)), lens: l, device: own[0] })).sort(wideFirst);
  };
  // A lens that was left out, because it stays a camera of its own, is not a view here either.
  const without = (choice.without || []).filter(id => !group.some(c => c.id === id)), out = without.map(id => cameraDevices().get(id)).filter(Boolean);
  const lensOf = c => lens(c.name.toLowerCase()), gone = new Set(out.filter(x => !copies.some(c => c.platform === x.platform && lensOf(c) === lensOf(x))).map(lensOf));
  const kept = list => list.some(v => !gone.has(v.lens)) ? list.filter(v => !gone.has(v.lens)) : list;
  const views = kept(shows(video)), others = platforms.filter(p => p !== video).flatMap(p => kept(shows(p)));
  const common = group => { let n = 0; const all = group.map(v => v.device.name.split(/\s+/)); while (all.every(w => w.length > n && w[n] === all[0][n])) n++; return n; };
  const trim = text => text.replace(/[\s,:–-]+$/, "");   // "Yard - Main" and "Yard - Zoom" are "Yard"
  const shared = views.length > 1 && new Set(views.map(v => v.device)).size > 1 ? common(views) : 0;
  const label = v => views.length < 2 ? "" : shared && v.device.name.split(/\s+/).slice(shared).join(" ") || (v.lens === "zoom" ? "Zoom" : "Main");
  const cameras = {};
  const viewFor = l => Math.max(0, views.findIndex(v => v.lens === l));
  const leftOut = new Set(platforms.flatMap(p => { const all = shows(p), some = kept(all); return all.filter(v => !some.includes(v)).flatMap(v => v.device.cameras.filter(id => lens(words(id)) === v.lens)); }));
  for (const c of group) for (const id of c.cameras) {
    if (leftOut.has(id)) continue;
    const own = views.findIndex(v => v.camera === id), byDevice = views.length > 1 ? views.findIndex(v => v.device === c) : -1;
    cameras[id] = own >= 0 ? own : views.length < 2 ? 0 : byDevice >= 0 && shared ? byDevice : viewFor(lens(`${words(id)} ${shared ? c.name.toLowerCase() : ""}`));
  }
  const made = views.map((v, i) => ({ camera: v.camera, label: label(v), backup: best(others.filter(o => o.lens === v.lens).map(o => o.camera)) || best(others.map(o => o.camera)) || "" }));

  const lows = copies.flatMap(c => c.cameras).filter(id => !made.some(v => v.camera === id) && !leftOut.has(id) && works(id));
  const lowNow = lowResFile.load() || {};
  const bestLow = i => { const mine = lows.filter(id => cameras[id] === i && isLow(id)); return mine.includes(lowNow[made[i].camera]) ? lowNow[made[i].camera] : mine.find(id => views[i].device.cameras.includes(id)) || mine[0] || ""; };
  const low = made.map((_, i) => i === 0 && choice.low !== undefined ? choice.low : bestLow(i));

  const sensors = new Map();
  for (const c of [...copies].sort((a, b) => (b.platform === video) - (a.platform === video))) for (const e of c.entries) {
    const id = e.entity_id, kind = detectionKind(id, state(id), e, true);
    if (!id.startsWith("binary_sensor.") || !HA_AREA_FILTERS.sensors(e)) continue;
    const known = used.has(id) || ignored.has(id);
    if (e.hidden_by && !known) continue;
    const text = KIND_NAMES[kind] || ownName(e, c), key = KIND_NAMES[kind] ? kind : text.toLowerCase();
    if (!sensors.has(key)) sensors.set(key, { key, label: text, ids: [], from: {} });
    sensors.get(key).ids.push(id);
    sensors.get(key).from[id] = c.platform;
  }
  // A detection that no zone was ever asked about keeps waiting to be added, unless it is of the usual kinds.
  const groups = [...sensors.values()].filter(g => MAIN_KINDS.includes(g.key) || g.ids.some(id => used.has(id) || ignored.has(id)))
    .map(g => ({ ...g, on: choice.off ? !choice.off.includes(g.key) : g.ids.some(id => used.has(id) && !ignored.has(id)) || !g.ids.some(id => ignored.has(id)) }));

  const controls = copies.flatMap(c => c.entries.filter(e => /^(light|siren)\./.test(e.entity_id) && !e.hidden_by && used.has(e.entity_id)).map(e => ({ name: ownName(e, c), source: cameraSource(c.platform) })));
  const from = platforms.includes(choice.source) ? choice.source : "both";
  return {
    name: String(choice.name || "").trim().slice(0, 80) || merge?.name || (shared && trim(views[0].device.name.split(/\s+/).slice(0, shared).join(" ")) || views[0].device.name),
    views: made, cameras, video, source: from, without, low, sensors: groups, controls,
    platforms: platforms.map(p => ({ id: p, name: cameraSource(p) })),
    lows: lows.map(id => { const c = copies.find(x => x.cameras.includes(id)); return { id, name: `${cameraSource(c.platform)}, ${ownName({ entity_id: id, original_name: c.entries.find(e => e.entity_id === id).original_name }, c)}` }; }),
    copies: group.map(c => ({ device: c.id, name: c.name, platform: c.platform, source: cameraSource(c.platform), camera: best(c.cameras), used: !unused.includes(c.id), offline: !alive(c) })),
  };
}

const touchedBy = (plan, group) => new Set([
  ...group.flatMap(c => c.cameras), ...plan.sensors.flatMap(g => g.ids),
  // All of a leftover: its detections, lights and sirens would only be in fault.
  ...plan.copies.filter(c => !c.used).flatMap(c => group.find(x => x.id === c.device).entries.map(e => e.entity_id)),
]);

// The zones' files as they are, ignored entities included, which loadZones leaves out.
function rawZone(zone, touched) {
  const file = S.readZoneFile(zone.id), lists = S.zoneFileLists(file), line = key => (file.match(new RegExp(`^${key}:.*$`, "m")) || [""])[0];
  return { ...Object.fromEntries(Object.entries(lists).map(([k, ids]) => [k, ids.filter(id => touched.has(id))]).filter(([, ids]) => ids.length)),
    lines: Object.fromEntries(["camera_order", "cameras_off"].map(k => [k, line(k)]).filter(([, l]) => l)) };
}

function merge(devices, choice, old) {
  const group = devices.map(id => cameraDevices().get(id));
  if (group.length < 2 || group.length > 8 || group.some(c => !c)) throw new Error("Those cameras are no longer in Home Assistant");
  if (group.some(c => { const m = S.cameraMerges.ofDevice(c.id); return m && m.id !== old?.id; })) throw new Error("One of them is already part of another merged camera");
  const zones = S.loadZones(), plan = draft(group, zones, old, choice), at = zonesOf(group, zones);
  if (!plan.copies.some(c => c.used)) throw new Error("At least one of them has to be used");
  if (!at.length) throw new Error("None of them is in a zone yet. Add one to a zone first");

  const touched = touchedBy(plan, group);
  // What the old merge no longer covers goes back too.
  const before = { ...(old?.before || {}) }, wasCovered = new Set(old ? old.touched : []);
  const raw = new Map(zones.map(z => [z.id, rawZone(z, touched)]));
  for (const z of zones) {
    const now = raw.get(z.id), fresh = Object.fromEntries(Object.entries(now).filter(([k]) => k !== "lines").map(([k, ids]) => [k, ids.filter(id => !wasCovered.has(id))]).filter(([, ids]) => ids.length));
    if (!Object.keys(fresh).length && !before[z.id] && !at.includes(z)) continue;
    const was = before[z.id] || { lines: now.lines };
    before[z.id] = { ...was, ...Object.fromEntries(Object.entries(fresh).map(([k, ids]) => [k, uniq([...(was[k] || []), ...ids])])) };
  }
  // A camera that every zone ignored stays ignored.
  const camsListed = at.flatMap(z => raw.get(z.id).cameras || []), ghosts = S.ghostedEntityIds(zones);
  const cameraOn = !camsListed.length || camsListed.some(id => !ghosts.has(id));
  const all = uniq([...touched, ...wasCovered]);
  for (const zone of zones) {
    const now = raw.get(zone.id), add = {}, put = (list, ids, on) => { add[list] = [...(add[list] || []), ...ids]; if (!on) add.ha_excluded_entities = [...(add.ha_excluded_entities || []), ...ids]; };
    if (at.includes(zone)) put("cameras", plan.views.map(v => v.camera), cameraOn);
    for (const g of plan.sensors) {
      const listed = z => (raw.get(z.id).sensors || []).some(id => g.ids.includes(id));
      if (zones.some(listed) ? listed(zone) : at.includes(zone)) put("sensors", g.ids, g.on);
    }
    if (!Object.keys(add).length && !Object.keys(now).some(k => k !== "lines") && !before[zone.id]) continue;
    S.editZoneFile(zone.id, { remove: Object.fromEntries([...LISTS, "ha_excluded_entities"].map(k => [k, all])), add, text: text => moveCameraLines(text, plan) });
  }
  const lows = lowResFile.load() || {}, lowBefore = old?.lowBefore || {};
  plan.views.forEach((v, i) => {
    if (old?.views.some(o => o.camera === v.camera) && !(i === 0 && choice.low !== undefined)) return;   // chosen before, or left at none
    if (!(v.camera in lowBefore)) lowBefore[v.camera] = lows[v.camera] || "";
    if (plan.low[i] && plan.low[i] !== v.camera) lows[v.camera] = plan.low[i]; else delete lows[v.camera];
  });
  lowResFile.save(lows);

  const { low, lows: _, controls, platforms, sensors, ...rest } = plan;
  const saved = { id: old?.id || `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, ...rest, sensors: sensors.map(({ on, ...g }) => g), touched: [...touched], before, lowBefore, checked: true };
  S.saveCameraMerges([...S.cameraMerges.all.filter(m => m.id !== saved.id), saved]);
  const pairs = group.flatMap((a, i) => group.slice(i + 1).map(b => pairKey(a.id, b.id)));
  const left = plan.without.flatMap(x => group.map(c => pairKey(x, c.id)));   // or it would be suggested to join
  seen().apart = uniq([...seen().apart.filter(p => !pairs.includes(p)), ...left]);
  saveSeen();
  console.log(`[HA-Overwatch] Merged ${group.length} cameras into ${saved.name}`);
}

// A camera's order number, and being off in one zone, follow to the camera that is shown now.
function moveCameraLines(text, plan) {
  const view = id => plan.views[plan.cameras[id]]?.camera || id;
  return text.replace(/^camera_order:\s*"?([^"\n]*)"?$/m, (_, v) => {
    const out = new Map();
    for (const part of v.split(",")) { const i = part.lastIndexOf("="), id = view(part.slice(0, i).trim()); if (i > 0 && (!out.has(id) || id === part.slice(0, i).trim())) out.set(id, part.slice(i + 1)); }
    return `camera_order: "${[...out].map(([id, n]) => `${id}=${n}`).join(",")}"`;
  }).replace(/^cameras_off:\s*"?([^"\n]*)"?$/m, (_, v) => `cameras_off: "${uniq(v.split(",").map(x => view(x.trim()))).join(",")}"`);
}

// Puts the zones back as they were before the merge. A zone that was deleted since is left out.
function separate(old) {
  for (const zone of S.loadZones()) {
    const was = old.before[zone.id];
    const { lines = {}, ...lists } = was || {};
    S.editZoneFile(zone.id, {
      remove: Object.fromEntries([...LISTS, "ha_excluded_entities"].map(k => [k, old.touched])), add: lists,
      text: text => !was ? text : ["camera_order", "cameras_off"].reduce((t, key) => {
        const re = new RegExp(`^${key}:.*\\n?`, "m");
        return lines[key] ? (re.test(t) ? t.replace(re, () => `${lines[key]}\n`) : t.replace(/^points:/m, m => `${lines[key]}\n${m}`)) : t.replace(re, "");
      }, text),
    });
  }
  const lows = lowResFile.load() || {};
  for (const [camera, low] of Object.entries(old.lowBefore || {})) if (low) lows[camera] = low; else delete lows[camera];
  lowResFile.save(lows);
  S.saveCameraMerges(S.cameraMerges.all.filter(m => m.id !== old.id));
  keepApart(old.copies.map(c => c.device));    // or it would be suggested again at once
  console.log(`[HA-Overwatch] Separated ${old.name} into its cameras`);
}
function keepApart(devices) {
  const pairs = devices.flatMap((a, i) => devices.slice(i + 1).map(b => pairKey(a, b)));
  seen().apart = uniq([...seen().apart, ...pairs]);
  saveSeen();
}

/* { action, ... }
 *   plan      devices, merge?: what the review page starts with, for cameras linked by hand
 *   merge     devices, choice
 *   change    merge, choice; devices to add another copy
 *   separate  merge
 *   apart     devices: not the same camera, do not suggest it again */
function changeCameraMerges({ action, devices, merge: id, choice } = {}) {
  if (!S.haRegistry?.loaded || !Object.keys(S.serverHaStates || {}).length) throw new Error("Home Assistant's device list is not loaded yet. Try again in a minute");
  const old = id ? S.cameraMerges.all.find(m => m.id === id) : null;
  if (id && !old) throw new Error("That merged camera no longer exists");
  const list = uniq((Array.isArray(devices) ? devices : []).map(String)), all = uniq([...(old?.copies || []).map(c => c.device), ...list]);
  const clean = c => { const { name, video, low, source, off, unused, without } = c && typeof c === "object" ? c : {}; const strings = v => Array.isArray(v) ? v.map(String) : undefined;
    return { name, video, low: low === undefined || low === "" || /^camera\.[a-z0-9_]+$/.test(low) ? low : undefined, source, off: strings(off), unused: strings(unused), without: strings(without) }; };
  // With another copy, which one is a leftover is worked out again: it may be the new one, or one it replaces.
  const chosen = old && asChosen(old);
  if (chosen && all.length > old.copies.length) delete chosen.unused;
  const set = c => Object.fromEntries(Object.entries(clean(c)).filter(([, v]) => v !== undefined));
  if (action === "plan") {
    const group = all.map(d => cameraDevices().get(d));
    if (group.length < 2 || group.some(c => !c)) throw new Error("Choose a camera to merge with");
    return { plan: draft(group, S.loadZones(), old, { ...chosen, ...set(choice) }) };
  }
  if (action === "merge") merge(list, set(choice), null);
  else if (action === "change" && old) merge(all.filter(d => list.includes(d) || cameraDevices().has(d)), { ...chosen, ...set(choice) }, old);
  else if (action === "separate" && old) separate(old);
  else if (action === "apart" && list.length > 1) keepApart(list);
  else throw new Error("Unknown action");
  S.bumpDataVersion();
  return { merges: S.cameraMerges.all };
}
const asChosen = old => ({ name: old.name, video: old.video, source: old.source, without: old.without || [], unused: old.copies.filter(c => !c.used).map(c => c.device) });

/* Versions 0.05.37.15 to .20 could take a leftover that joined later for a second view, which then showed the picture of the
 * first. Merges from then are looked at once. A lens of its own has a backup of its own, and one that went offline a moment
 * ago may only be starting. */
function repairCameraMerges() {
  if (!S.haRegistry?.loaded || !Object.keys(S.serverHaStates || {}).length) return;
  for (const m of S.cameraMerges.all.filter(x => !x.checked)) {
    const dead = m.copies.filter(c => c.used && state(c.camera)?.state === "unavailable");
    if (dead.some(c => Date.now() - Date.parse(state(c.camera).last_changed) < 600000)) continue;
    const viewOf = c => m.views.find(v => v.camera === c.camera);
    const leftovers = dead.filter(c => viewOf(c)?.backup && m.copies.some(o => o.used && o.platform === c.platform && works(o.camera) && viewOf(o)?.backup === viewOf(c).backup));
    try {
      if (leftovers.length) changeCameraMerges({ action: "change", merge: m.id, choice: { unused: [...asChosen(m).unused, ...leftovers.map(c => c.device)] } });
    } catch (e) { console.warn(`[HA-Overwatch] Could not put ${m.name} right: ${e.message}`); }
    S.saveCameraMerges(S.cameraMerges.all.map(x => x.id === m.id ? { ...x, checked: true } : x));
  }
}

// The entities that a merge has dealt with, so that none of them waits to be sorted out: what it took out of the zones, and
// the spare cameras.
function coveredByMerges() { return S.cameraMerges.all.flatMap(m => m.touched || []); }

if (!process.env.OW_NO_TIMERS) setInterval(repairCameraMerges, 30000).unref?.();
if (!process.env.OW_NO_TIMERS) setInterval(() => { if (_seenDirty) saveSeen(); }, 600000).unref?.();
