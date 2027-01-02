/* HA Overwatch server: joins detections in zones next to each other into one event with its path (D-094).
 * Part of the server, loaded by server.js after alarm-pictures.js. Names shared with other parts are on S (see README.md).
 *
 * zone-links.js says which zones are next to each other and event-path.js works out the path; both only calculate. This file
 * keeps what a person chose, and remembers for an hour what every zone detected, for the way to an alarm. It never touches an
 * alarm: no state, sirens or actions. */
const S = require("./shared");
const { jsonFile } = require("./json-file");
const { zoneLinks, touching, pairKey, floorOf, drawn } = require("./zone-links");
const { eventPaths, ON_THE_WAY } = require("./event-path");

const FOLDER = "walks";
const REMEMBER_MS = 60 * 60000;
const BEFORE_MS = 10 * 60000, STOPS_BEFORE = 5;      // how much of the way to an alarm is shown
const FRESH_MS = 120000;                             // a sensor that changed longer ago was on before the server started
const SHOWS = ["person", "animal", "vehicle"];
const GAP_MS = 8000;                                 // UniFi Protect refuses quicker requests
const SAME_CAMERA_MS = 30000;
const UNUSED_MS = 30 * 60000;
const PICTURE_SIZE = { width: 1920, height: 1080 };
const NO_END = ["door", "window"];                   // a door that stays open does not mean that someone is there
const MAX_FOLDER_BYTES = 512 * 1024 ** 2;
const STAIRS_MS = 20000, STAIRS_TIMES = 5, STAIRS_DAYS = 3, STAIRS_FOR_MS = 7 * 86400000;   // when stairs are suggested
const ONE_WALK_MS = 10 * 60000;                      // several sensors going on within this time are one walk
const log = text => console.log(`[HA-Overwatch] ${text}`);

const file = jsonFile("joined_events.json");
/* joined, apart, declined: pairs of zone ids (pairKey) that a person linked, unlinked, or said are not stairs
 * gap_s: the longest time between two zones; skip_one: a zone in between may have missed someone
 * own_part: who gets only what their own alarms report, not the whole event
 * ask_stairs: whether stairs may be suggested
 * stairs: pair -> when someone was seen in one and then the other, on different floors */
const settings = { joined: [], apart: [], declined: [], gap_s: 60, skip_one: true, own_part: [], ask_stairs: true, stairs: {}, ...(file.load() || {}) };
const save = () => { known = null; file.save(settings); };

let known = null;   // the links, until a zone or a choice changes
function links() {
  if (!known || known.version !== S.dataVersion) known = { version: S.dataVersion, ...zoneLinks(S.loadZones(), S.loadFloors(), settings) };
  return known;
}
const reach = () => (settings.skip_one ? 2 : 1);

S.eventJoin = () => ({ near: (a, b) => links().steps(a, b) <= reach(), gapMs: settings.gap_s * 1000 });
S.eventPath = (events, now = Date.now()) => withPlan(eventPaths(events, { steps: links().steps, gapMs: settings.gap_s * 1000, reach: reach(), now }));
S.getsOwnPart = target => settings.own_part.includes(target);
S.walkTo = walkTo;
S.recentDetections = () => all();
S.walkPicture = addPicture;
S.recentWalkShot = recentShot;
S.zoneLinkSettings = zoneLinkSettings;
S.saveZoneLinks = saveZoneLinks;

// The path with the floor plans it goes over, as { path: { tracks, two }, plan: [{ name, zones: [{ id, name, points }] }] }.
function withPlan(path) {
  const visited = new Set(path.tracks.flat().map(s => s.zoneId)), zones = S.loadZones(), floors = S.loadFloors();
  const plan = path.tracks.some(t => t.length > 1) ? floors.map(f => ({ name: floors.length > 1 ? f.name : "", zones: drawn(zones).filter(z => floorOf(z, floors) === f.id).map(({ id, name, points }) => ({ id, name: name || id, points })) }))
    .filter(f => f.zones.some(z => visited.has(z.id))) : [];
  return { path, plan };
}

/* ── What every zone detected lately ── */
const seen = new Map();   // "zone entity" -> { key, entity, type, name, zoneId, zone, armed, at, until, pictures, used }, the present or last one
let past = [];            // the ones before those
const all = () => [...past, ...seen.values()];
const shots = new Map();  // camera -> { at, picture: promise, kept: a report has it }
const own = new Map();    // file -> its shot, of the pictures taken here

S.alarmWatchers.push((rows, zoneOn) => {
  const t = Date.now(), now = new Set();
  const wants = rows.filter(r => r.on && r.alarm.report?.enabled === true && r.alarm.report.disarmed_zones !== false && r.alarm.report.nearby !== false);
  let armed;   // the cameras of armed zones: they are kept free for the alarm
  for (const zone of S.loadZones()) for (const m of S.zoneDetections(zone)) {
    if (!ON_THE_WAY.includes(m.type)) continue;
    const id = `${zone.id} ${m.entity_id}`, had = seen.get(id);
    now.add(id);
    if (had && !had.until) continue;
    const changed = Date.parse(m.last_changed) || t, at = Math.min(changed, t), e = { key: `${m.entity_id}@${at}`, entity: m.entity_id, type: m.type, name: m.name || m.entity_id, zoneId: zone.id, zone: zone.name || zone.id, armed: zoneOn(zone.id) !== false, at, until: null, pictures: [], used: false };
    if (had) past.push(had);
    seen.set(id, Object.assign(e, S.severityNow?.(e)));
    if (t - at > FRESH_MS) continue;
    noteStairs(e);
    S.summaryEvent?.(e);
    if (!SHOWS.includes(e.type)) continue;
    const wanted = S.summaryWants?.(e.zoneId);
    if (!wanted && (!wants.length || e.armed)) continue;
    armed ||= new Set(S.zoneCameraIds(S.loadZones().filter(z => zoneOn(z.id) !== false).map(z => z.id)));
    // After the reports, which may take a picture of it themselves. In an Armed zone it did not set off an alarm that reports then.
    setImmediate(() => { if (!S.reportsDetection?.(e.key) && !S.recordsDetection?.(e.entity)) S.detectingCameraIds(e.zoneId, e.entity).filter(c => e.armed || !armed.has(c)).slice(0, 2).forEach(c => shoot(c, e)); });
  }
  for (const [id, e] of seen) {
    if (e.until || now.has(id) || S.isDetecting(e.entity) === null) continue;   // null: unavailable for a moment
    const changed = S.detectionChangedAt(e.entity);
    e.until = changed >= e.at && changed <= t ? changed : t;
  }
  forget(t);
});

function forget(t) {
  const old = e => (e.until || e.at) < t - REMEMBER_MS;
  for (const e of all()) if (!e.used && (e.until || t) < t - UNUSED_MS) {
    for (const p of e.pictures) if (own.has(p.file) && !own.get(p.file).kept) S.deleteCameraPicture(p);
    e.pictures = [];
  }
  if (past.some(old)) past = past.filter(e => !old(e));
  for (const [id, e] of seen) if (e.until && old(e)) seen.delete(id);
  const files = new Set(all().flatMap(e => e.pictures.map(p => p.file)));
  for (const f of own.keys()) if (!files.has(f)) own.delete(f);
}

/* Where someone probably came from and went to, when no alarm reports that (D-104). events: those of a report, the oldest first.
 * At most two zones: the one next to the first event that detected something last before it, and the one next to the last event
 * that detected something first after it. Returns one entry for each time something was seen there, however many sensors saw it:
 * [{ key, type, name, zoneId, zone, beside, armed, at, until, ended: it began long before, so only its end belongs here }]. */
S.zonesBeside = zonesBeside;
function zonesBeside(events, now = Date.now()) {
  if (!events.length) return [];
  const gap = settings.gap_s * 1000, mine = new Set(events.map(e => e.zoneId)), endOf = e => (NO_END.includes(e.type) ? e.at : e.until || now);
  const first = events[0], last = events.reduce((a, b) => (endOf(b) >= endOf(a) ? b : a)), found = new Map();
  const near = x => all().filter(e => ON_THE_WAY.includes(e.type) && !mine.has(e.zoneId) && links().steps(x.zoneId, e.zoneId) === 1);
  // When it was last seen there before the event: a sensor that is on all day says nothing.
  const before = e => [e.at, e.until].filter(at => at && at <= first.at + 1000 && at >= first.at - gap).at(-1);
  const from = near(first).filter(before).sort((a, b) => before(b) - before(a))[0];
  const to = near(last).filter(e => e.at > last.at && e.at <= endOf(last) + gap).sort((a, b) => a.at - b.at)[0];
  for (const [e, x] of [[to, last], [from, first]]) if (e) found.set(e.zoneId, x.zone);
  const out = [], start = first.at - gap, end = endOf(last) + gap;
  for (const e of all().filter(e => found.has(e.zoneId) && ON_THE_WAY.includes(e.type) && e.at <= end && (e.at >= start || (e.until && e.until >= start && e.until <= end))).sort((a, b) => a.at - b.at)) {
    const same = out.findLast(o => o.zoneId === e.zoneId && o.type === e.type && !NO_END.includes(e.type) && (!o.until || e.at - o.until <= gap));
    if (!same) out.push({ key: `beside ${e.key}`, type: e.type, name: e.name, zoneId: e.zoneId, zone: e.zone, beside: found.get(e.zoneId), armed: e.armed, at: e.at, until: e.until });
    else same.until = same.until && e.until ? Math.max(same.until, e.until) : null;
  }
  return out.map(o => ({ ...o, ended: o.at < start }));
}

function shoot(camera, e) {
  const last = shots.get(camera);
  if (!last || Date.now() - last.at >= SAME_CAMERA_MS) {
    const picture = S.saveCameraPicture(camera, `${FOLDER}/${new Date().toISOString().slice(0, 10)}`, PICTURE_SIZE, true);
    const shot = { at: Date.now(), picture };
    shots.set(camera, shot);
    picture.then(p => { own.set(p.file, shot); addPicture(e.key, p); }, error => { shots.delete(camera); log(`No picture from ${camera}, on the way to an alarm that is on: ${error.message}`); });
  }
}
// A picture of what a sensor detected, taken for an alarm's report.
S.walkPictureOf = (entity, at, picture) => { for (const e of all()) if (e.entity === entity && Math.abs(e.at - at) < 5000) addPicture(e.key, picture); };
// A picture a camera took a moment ago, instead of asking it again too soon.
function recentShot(camera) {
  const last = shots.get(camera);
  if (!last || Date.now() - last.at >= GAP_MS) return null;
  last.kept = true;
  return last.picture;
}
function addPicture(key, picture) { for (const e of all()) if (e.key === key && !e.pictures.some(p => p.file === picture.file)) e.pictures.push(picture); }

/* The way to an alarm, and on from there: entity detected something at `at`, which set it off. null when nothing was seen
 * before it. Otherwise { before: what was detected on the way, the oldest first, path, plan, alarm: which stop it went off at }. */
function walkTo(entity, at) {
  const start = all().find(e => e.entity === entity && Math.abs(e.at - at) < 5000);
  if (!start) return null;
  const events = all().filter(e => (e.until || Date.now()) >= start.at - BEFORE_MS).sort((a, b) => a.at - b.at);
  const { path } = S.eventPath(events), track = path.tracks.find(t => t.some(s => s.zoneId === start.zoneId && s.keys.includes(start.key)));
  const here = track?.findIndex(s => s.zoneId === start.zoneId && s.keys.includes(start.key));
  if (!(here > 0)) return null;
  const from = Math.max(0, here - STOPS_BEFORE), stops = track.slice(from, here + STOPS_BEFORE);
  const before = events.filter(e => e.at < start.at && stops.slice(0, here - from).some(s => s.zoneId === e.zoneId && s.keys.includes(e.key)));
  for (const e of before) e.used = true;
  return { before, alarm: here - from, ...withPlan({ tracks: [stops], two: false }) };
}

/* ── Stairs: zones on different floors where someone is seen in one and then in the other ── */
// Which floors a person already joined: one way between two floors is enough, so nobody is asked about those again.
function joinedFloors() {
  const floors = S.loadFloors(), zones = new Map(S.loadZones().map(z => [z.id, z]));
  const between = key => { const ends = key.split("|").map(id => zones.get(id)); return ends.every(Boolean) ? pairKey(...ends.map(z => floorOf(z, floors))) : ""; };
  const known = new Set(settings.joined.map(between));
  return key => known.has(between(key));
}
// How many walks these times are, and on how many days.
function walks(times) {
  const apart = [];
  for (const at of [...times].sort((a, b) => a - b)) if (at > Date.now() - STAIRS_FOR_MS && !(at - apart.at(-1) < ONE_WALK_MS)) apart.push(at);
  return { times: apart.length, days: new Set(apart.map(at => new Date(at).toDateString())).size };
}
function noteStairs(e) {
  if (!settings.ask_stairs || !["person", "motion", "door"].includes(e.type)) return;
  const floors = S.loadFloors();
  if (floors.length < 2) return;
  const zones = S.loadZones(), floor = id => floorOf(zones.find(z => z.id === id) || {}, floors);
  const last = all().filter(o => o.zoneId !== e.zoneId && ["person", "motion", "door"].includes(o.type) && o.at < e.at && e.at - (o.until || e.at) < STAIRS_MS)
    .sort((a, b) => b.at - a.at)[0];   // only the newest: the others were passed earlier
  if (!last || e.at - last.at > 5 * 60000 || floor(last.zoneId) === floor(e.zoneId) || links().steps(last.zoneId, e.zoneId) <= 2) return;
  const key = pairKey(last.zoneId, e.zoneId);
  if (settings.declined.includes(key) || joinedFloors()(key) || e.at - (settings.stairs[key] || []).at(-1) < ONE_WALK_MS) return;
  settings.stairs[key] = [...(settings.stairs[key] || []), e.at].filter(at => at > Date.now() - STAIRS_FOR_MS).slice(-20);
  for (const [k, times] of Object.entries(settings.stairs)) if (!times.some(at => at > Date.now() - STAIRS_FOR_MS)) delete settings.stairs[k];
  save();
}

/* ── Settings ── */
function zoneLinkSettings() {
  const { pairs } = links(), known = joinedFloors(), key = pairs.map(p => pairKey(...p)), ids = new Set(S.loadZones().map(z => z.id));
  const people = new Map();
  for (const a of S.loadAlarms()) for (const target of a.detection_reports?.emails || []) people.set(target, [...(people.get(target) || []), a.name || a.id]);
  const nameOf = target => S.serverHaStates[target]?.attributes?.friendly_name || target.replace(/^notify\./, "").replace(/_/g, " ");
  return {
    pairs, touching: [...touching(S.loadZones(), S.loadFloors())].map(k => k.split("|")), gap_s: settings.gap_s, skip_one: settings.skip_one, ask_stairs: settings.ask_stairs,
    stairs: !settings.ask_stairs ? [] : Object.entries(settings.stairs).filter(([k]) => !key.includes(k) && !known(k) && !settings.declined.includes(k) && k.split("|").every(id => ids.has(id)))
      .map(([k, at]) => ({ zones: k.split("|"), ...walks(at) })).filter(s => s.times >= STAIRS_TIMES && s.days >= STAIRS_DAYS).sort((a, b) => b.times - a.times),
    people: [...people].map(([target, alarms]) => ({ target, name: nameOf(target), alarms, own_part: settings.own_part.includes(target) })),
  };
}
// input: any of { zones: [id, id], linked: true | false }, { gap_s }, { skip_one }, { ask_stairs }, { target, own_part }
function saveZoneLinks(input = {}) {
  const bad = text => { throw Object.assign(new Error(text), { status: 400 }); };
  if (input.zones !== undefined) {
    const zones = S.loadZones(), ids = Array.isArray(input.zones) ? input.zones.map(String) : [];
    if (ids.length !== 2 || ids[0] === ids[1] || !ids.every(id => zones.some(z => z.id === id)) || typeof input.linked !== "boolean") bad("Choose two zones");
    const key = pairKey(...ids), touches = touching(zones, S.loadFloors()).has(key), without = list => list.filter(k => k !== key);
    settings.joined = without(settings.joined);
    settings.apart = without(settings.apart);
    settings.declined = without(settings.declined);
    if (input.linked && !touches) settings.joined.push(key);
    if (!input.linked && touches) settings.apart.push(key);
    if (!input.linked) settings.declined.push(key);
    delete settings.stairs[key];
  }
  if (input.gap_s !== undefined) {
    const s = Math.round(Number(input.gap_s));
    if (!(s >= 10 && s <= 600)) bad("Choose between 10 seconds and 10 minutes");
    settings.gap_s = s;
  }
  if (input.skip_one !== undefined) settings.skip_one = input.skip_one === true;
  if (input.ask_stairs !== undefined) {
    settings.ask_stairs = input.ask_stairs === true;
    if (!settings.ask_stairs) settings.stairs = {};
  }
  if (input.target !== undefined) {
    const target = String(input.target);
    settings.own_part = settings.own_part.filter(t => t !== target);
    if (input.own_part === true) settings.own_part.push(target);
  }
  save();
  return zoneLinkSettings();
}

if (!process.env.OW_NO_TIMERS) {
  setInterval(() => {
    const keep = S.incidentSettings().keep_days * 86400000;
    S.deleteAlarmPictures(FOLDER, (name, modified) => Date.now() - modified > keep);
    S.trimMediaFolder(FOLDER, MAX_FOLDER_BYTES, name => name === new Date().toISOString().slice(0, 10));
    forget(Date.now());
  }, 30 * 60000).unref?.();
}
