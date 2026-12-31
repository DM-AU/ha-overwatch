// Tests for joining detections into one event with its path (server-modules/core/zone-links.js, event-path.js, detection-visits.js,
// joined-events.js and how both reports show it, D-094). Run: node scripts/test-joined-events.js
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { zoneLinks, pairKey } = require(path.join(core, "zone-links"));
const { eventPaths, pathStops } = require(path.join(core, "event-path"));
const { createDetectionVisits } = require(path.join(core, "detection-visits"));
const { buildDetectionEmail, detectionPdfReport } = require(path.join(core, "detection-email"));
const { buildIncidentEmail } = require(path.join(core, "incident-email"));
const { incidentPdf } = require(path.join(core, "incident-pdf"));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "ow-joined-"));
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));

// A row of zones: carport, drive, front and gate touch one after the other, the shed stands alone. The loft is on another floor.
const box = (x, y, w, h) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
const zone = (id, points, floor_id = "g", more) => ({ id, name: id[0].toUpperCase() + id.slice(1), floor_id, points, ...more });
const zones = [zone("carport", box(0, 0, 100, 100)), zone("drive", box(104, 0, 100, 100)), zone("front", box(204, 50, 100, 300)), zone("gate", box(300, 340, 100, 100)), zone("shed", box(0, 400, 80, 80)),
  zone("loft", box(0, 0, 100, 100), "u"), zone("old", box(0, 0, 400, 400), "g", { hidden: true }), zone("undrawn", undefined)];
const floors = [{ id: "g", name: "Ground" }, { id: "u", name: "Upstairs" }];

// Which zones are next to each other.
{
  const { steps, pairs } = zoneLinks(zones, floors);
  assert.deepStrictEqual(pairs.map(p => p.join("|")).sort(), ["carport|drive", "drive|front", "front|gate"]);
  assert.deepStrictEqual([steps("carport", "carport"), steps("gate", "carport"), steps("carport", "shed"), steps("carport", "loft"), steps("x", "carport")], [0, 3, Infinity, Infinity, Infinity]);
  const chosen = zoneLinks(zones, floors, { joined: [pairKey("loft", "carport"), "carport|gone"], apart: [pairKey("front", "drive")] });
  assert.deepStrictEqual([chosen.steps("drive", "loft"), chosen.steps("drive", "front")], [2, Infinity], "a person's choice goes first");
  assert.strictEqual(zoneLinks([zone("a", box(0, 0, 300, 300)), zone("b", box(100, 100, 20, 20))], floors).steps("a", "b"), 1, "one zone inside another");
}

// The path.
const { steps } = zoneLinks(zones, floors), S1 = 1000;
let n = 0;
const ev = (zoneId, at, until, type = "person", more) => ({ key: `k${++n}`, entity: `s.${zoneId}`, type, name: `${zoneId} camera`, zoneId, zone: zones.find(z => z.id === zoneId).name, armed: false, at: at * S1, until: until === null ? null : until * S1, alarms: ["a"], ...more });
const ways = (events, opts) => { const { tracks, two } = eventPaths(events, { steps, gapMs: 60000, now: 1000 * S1, ...opts }); return [tracks.map(t => t.map(s => s.zoneId).join(">")).join(" / "), two]; };
assert.deepStrictEqual(ways([ev("carport", 0, 20), ev("drive", 12, 30), ev("front", 28, 60), ev("gate", 70, 90), ev("front", 95, 110), ev("carport", 105, 130)]), ["carport>drive>front>gate>front>carport", false], "there and back, with one zone missed");
assert.deepStrictEqual(ways([ev("carport", 0, 20), ev("front", 30, 40)], { reach: 1 }), ["carport / front", false], "nothing may be missed");
assert.deepStrictEqual(ways([ev("carport", 0, 20), ev("drive", 90, 95)]), ["carport / drive", false], "too long in between");
assert.deepStrictEqual(ways([ev("carport", 0, 5, "door"), ev("carport", 2, 20), ev("drive", 25, 30, "animal")]), ["carport>drive", false]);
assert.deepStrictEqual(ways([ev("carport", 0, 20), ev("shed", 5, 30)]), ["carport / shed", false], "no way between them: that proves nothing");
assert.strictEqual(ways([ev("carport", 0, 60), ev("gate", 10, 40)])[1], true, "at both ends at once");
assert.strictEqual(ways([ev("carport", 0, 30), ev("front", 15, 60)])[1], false, "a camera that goes on for a while");
assert.deepStrictEqual(pathStops({ tracks: [[{ zoneId: "a" }]] }), [], "one zone is no path");

// One visit for a walk through the zones of two alarms.
{
  let clock = 0, r, saved = null;
  const on = {}, near = (a, b) => steps(a, b) <= 2, join = { near, gapMs: 60000 };
  const make = () => createDetectionVisits({ load: () => saved, save: d => { saved = JSON.parse(JSON.stringify(d)); }, now: () => clock, isDetecting: id => !!on[id], changedAt: id => (on[id] === undefined ? null : Math.abs(on[id])) });
  let visits = make();
  const alarm = (id, own, emails, phones = []) => ({ id, name: id, phones, emails, gapMs: 300000, allowed: true, active: own.filter(z => on[`s.${z}`] > 0).map(z => ({ entity: `s.${z}`, type: "person", name: z, zoneId: z, zone: z, armed: false, at: on[`s.${z}`], report: true })) });
  const run = (at, zoneId, seen) => {
    clock = at * S1;
    if (zoneId) on[`s.${zoneId}`] = seen ? clock : 0;
    const out = visits.update([alarm("yard", ["carport", "drive", "shed"], ["notify.sam"], ["notify.p1"]), alarm("street", ["front", "gate", "drive"], ["notify.sam", "notify.kim"], ["notify.p1", "notify.p2"])], join);
    return out;
  };
  r = run(10, "carport", true); assert.deepStrictEqual(r.alerts.map(a => [a.targets.join(), a.name]), [["notify.p1", "yard"]]);
  run(20, "carport", false);
  r = run(40, "front", true); assert.deepStrictEqual([visits.open().length, visits.open()[0].name, r.alerts.map(a => a.targets.join()).sort()], [1, "yard and street", ["notify.p1", "notify.p2"]]);
  assert.deepStrictEqual(r.alerts.find(a => a.targets[0] === "notify.p2").events.map(e => e.zoneId), ["front"], "a phone hears of its own alarms only");
  visits = make();   // a restart
  run(50, "front", false); assert.strictEqual(run(349).emails.length, 0);
  r = run(350);
  assert.deepStrictEqual(r.emails.map(e => [e.targets, e.name, e.events.map(x => [x.zoneId, x.alarms.join()]), e.started, e.ended]), [[["notify.sam", "notify.kim"], "yard and street", [["carport", "yard"], ["front", "street"]], 10000, 50000]], "one report");
  // Two that turn out to be one.
  run(1000, "carport", true); run(1005, "carport", false); r = run(1006, "gate", true); assert.strictEqual(visits.open().length, 2, "three zones away");
  const [first, second] = visits.open().map(v => v.id);
  r = run(1015, "drive", true); assert.deepStrictEqual([r.merged, visits.open().length], [[{ id: second, into: first }], 1]);
  // One alarm can cover zones that have nothing to do with each other: each place its own report (D-101).
  r = run(1100, "shed", true); assert.strictEqual(visits.open().length, 2, "a shed that is not next to anything");
  run(1101, "drive", false); run(1101, "gate", false); run(1102, "shed", false);
  run(1300, "drive", true); assert.strictEqual(visits.open().length, 2, "back in the same zone within the quiet time");
  run(1301, "drive", false);
  r = run(1402, "shed", false); assert.deepStrictEqual(r.emails.map(e => e.events.map(x => x.zoneId)), [["shed"]], "it does not wait for the others");
  run(1601, null); assert.strictEqual(visits.open().length, 0);
  // Backyard at 0:00, front door two minutes later, both by an alarm for the whole home.
  run(2000, "shed", true); run(2010, "shed", false); run(2120, "carport", true); run(2126, "carport", false);
  assert.deepStrictEqual(visits.open().map(v => v.events.map(e => e.zoneId).join()), ["shed", "carport"]);
}

// The server's own part of it, with what is around it replaced.
process.env.OW_NO_TIMERS = "1";
const S = require(path.join(core, "shared"));
let armed = new Set(["drive"]), active = {}, taken = [], removed = [];
Object.assign(S, {
  DATA_DIR: root, dataVersion: 1, alarmWatchers: [], serverHaStates: {}, loadZones: () => zones, loadFloors: () => floors,
  loadAlarms: () => [{ id: "a", name: "Yard", detection_reports: { emails: ["notify.sam_mail"] } }, { id: "b", name: "Street", detection_reports: { emails: ["notify.sam_mail"] } }],
  zoneDetections: z => (active[z.id] ? [{ entity_id: `s.${z.id}`, type: "person", name: z.id, last_changed: new Date(active[z.id]).toISOString() }] : []),
  isDetecting: id => !!active[id.slice(2)], detectionChangedAt: () => Date.now(), zoneCameraIds: ids => ids.map(id => `camera.${id}`), detectingCameraIds: id => [`camera.${id}`],
  saveCameraPicture: async (camera, folder) => { taken.push(camera); return { file: `/media/${folder}/${camera}`, name: camera, at: Date.now(), bytes: 5 }; }, deleteCameraPicture: p => removed.push(p.file),
});
require(path.join(core, "joined-events"));
const rows = [{ on: true, alarm: { id: "a", report: { enabled: true } } }], look = () => S.alarmWatchers.forEach(f => f(rows, id => armed.has(id)));
const tick = () => new Promise(r => setTimeout(r, 5)), realNow = Date.now;
let shift = 0;
Date.now = () => realNow() + shift;

(async () => {
  // Someone on the way to an alarm: gate, front, and then the drive, which is armed.
  shift = 0; active = { gate: Date.now() }; look(); await tick();
  shift = 20000; active = { front: Date.now() }; look(); await tick();
  assert.deepStrictEqual(taken, ["camera.gate", "camera.front"]);
  assert.ok(S.recentWalkShot("camera.front") && !S.recentWalkShot("camera.gate"), "not asked again within 8 seconds");
  shift = 32000; const wentOff = Date.now(); active = { drive: wentOff }; look(); await tick();
  assert.deepStrictEqual(taken.length, 2, "the camera of an armed zone is kept free");
  let walk = S.walkTo("s.drive", wentOff);
  assert.deepStrictEqual([walk.before.map(e => [e.zoneId, e.pictures.length]), walk.alarm, walk.path.tracks[0].map(s => s.zoneId), walk.plan.map(f => [f.name, f.zones.length])], [[["gate", 1], ["front", 1]], 2, ["gate", "front", "drive"], [["Ground", 5]]]);
  shift = 45000; active = { carport: Date.now() }; look();
  assert.strictEqual(S.walkTo("s.drive", wentOff).path.tracks[0].length, 4, "and on from there");
  assert.strictEqual(S.walkTo("s.gate", wentOff - 32000), null, "nothing before it");
  // Pictures that no report uses go after half an hour.
  shift = 46000; active = {}; look();
  shift = 200000; active = { shed: Date.now() }; look(); await tick(); active = {}; shift = 210000; look();
  shift = 40 * 60000; look(); assert.deepStrictEqual(removed.map(f => path.basename(f)), ["camera.carport", "camera.shed"]);

  // Links and choices.
  const has = pair => S.zoneLinkSettings().pairs.some(p => pairKey(...p) === pair);
  S.saveZoneLinks({ zones: ["front", "drive"], linked: false }); assert.ok(!has("drive|front"));
  S.saveZoneLinks({ zones: ["drive", "front"], linked: true }); S.saveZoneLinks({ zones: ["loft", "carport"], linked: true }); assert.ok(has("drive|front") && has("carport|loft"));
  const file = JSON.parse(fs.readFileSync(path.join(root, "config", "joined_events.json"), "utf8"));
  assert.deepStrictEqual([file.joined, file.apart], [["carport|loft"], []]);
  for (const bad of [{ zones: ["front", "nowhere"], linked: true }, { zones: ["front", "front"], linked: true }, { zones: ["front", "gate"] }, { gap_s: 5 }, { gap_s: "x" }]) assert.throws(() => S.saveZoneLinks(bad), e => e.status === 400);
  const set = S.saveZoneLinks({ gap_s: 90, skip_one: false, target: "notify.sam_mail", own_part: true });
  assert.deepStrictEqual([set.gap_s, set.skip_one, set.people, S.getsOwnPart("notify.sam_mail"), S.eventJoin().near("carport", "front")], [90, false, [{ target: "notify.sam_mail", name: "sam mail", alarms: ["Yard", "Street"], own_part: true }], true, false]);
  S.saveZoneLinks({ zones: ["loft", "carport"], linked: false, gap_s: 60, skip_one: true });
  // Stairs are suggested after five walks on three days, never linked, and not again after a no.
  S.saveZoneLinks({ zones: ["loft", "shed"], linked: true }); S.saveZoneLinks({ zones: ["loft", "shed"], linked: false });
  const HOUR = 3600000, climb = (from, to, times = 5, every = 14 * HOUR) => { for (let i = 0; i < times; i++) { shift += every; active = { [from]: Date.now() }; look(); shift += 10000; active = { [to]: Date.now() }; look(); shift += 5000; active = {}; look(); } };
  const asked = () => S.zoneLinkSettings().stairs.map(s => s.zones.join("|"));
  climb("drive", "loft", 8, 20000); assert.deepStrictEqual(asked(), [], "sensors that go on again and again are one walk");
  climb("drive", "loft", 6, HOUR); assert.deepStrictEqual(asked(), [], "one busy day proves nothing");
  climb("drive", "loft", 3, 24 * HOUR); assert.deepStrictEqual([asked(), has("drive|loft")], [["drive|loft"], false]);
  S.saveZoneLinks({ zones: ["drive", "loft"], linked: false }); climb("shed", "loft"); climb("drive", "loft"); assert.deepStrictEqual(asked(), [], "said no");
  climb("front", "loft"); climb("gate", "loft", 5, 12 * HOUR); assert.ok(asked().includes("gate|loft"));
  S.saveZoneLinks({ zones: ["carport", "loft"], linked: true }); climb("gate", "loft", 5, 12 * HOUR); assert.deepStrictEqual(asked(), [], "one way between two floors is enough");
  S.saveZoneLinks({ zones: ["carport", "loft"], linked: false }); climb("gate", "loft", 5, 12 * HOUR); assert.deepStrictEqual(asked(), ["gate|loft"], "and asked again when it is taken away");
  S.saveZoneLinks({ ask_stairs: false }); climb("gate", "loft", 5, 12 * HOUR); S.saveZoneLinks({ ask_stairs: true }); assert.deepStrictEqual(asked(), [], "nothing is collected while it may not ask");

  // Where someone came from and went to, when nothing reports that (D-104). The gap is 60 seconds.
  shift += 3 * HOUR; active = {}; look();
  const t0 = Date.now(), at = (s, on) => { shift += t0 + s * S1 - Date.now(); active = Object.fromEntries(Object.entries(on).map(([z, since]) => [z, t0 + since * S1])); look(); };
  at(1, { gate: 1 }); at(5, { gate: 1, carport: 5 }); at(12, { gate: 1, carport: 5, drive: 12 }); at(30, { gate: 1, drive: 12 }); at(33, { gate: 1, drive: 12, carport: 33 }); at(40, { gate: 1, carport: 33 }); at(45, { gate: 1, carport: 33, front: 45 }); at(50, { gate: 1 });
  const own = { key: "x", entity: "s.drive", type: "person", name: "drive", zoneId: "drive", zone: "Drive", at: t0 + 12 * S1, until: t0 + 40 * S1, alarms: ["a"] };
  const beside = S.zonesBeside([own]);
  assert.deepStrictEqual(beside.map(e => [e.zoneId, e.beside, Math.round((e.at - t0) / S1)]), [["carport", "Drive", 5]], "a sensor that goes on and off is one line, and it was there first");
  at(300, { gate: 1 }); at(305, { gate: 1, drive: 305 }); at(310, { gate: 1 }); at(340, { gate: 1, front: 340 }); at(350, { gate: 1 });
  assert.deepStrictEqual(S.zonesBeside([{ ...own, at: t0 + 305 * S1, until: t0 + 310 * S1 }]).map(e => [e.zoneId, Math.round((e.at - t0) / S1)]), [["front", 340]], "and where it went on to");
  assert.deepStrictEqual(S.zonesBeside([{ ...own, at: t0 + 200 * S1, until: t0 + 205 * S1 }]), [], "not a sensor that is on all day, nor anything a minute away");
  assert.deepStrictEqual(S.zonesBeside([{ ...own, zoneId: "shed" }]), []);
  Date.now = realNow;

  // The report: the path in words, and each visit with its own pictures. The PDF has the stops as well.
  const events = [ev("carport", 0, 20), ev("drive", 15, 30), ev("gate", 60, 80), ev("drive", 100, 110), ev("carport", 115, 130)], pic = (id, at, more) => ({ media_id: id, file: `/${id}`, name: "Cam", at: at * S1, bytes: 10, content_type: "image/jpeg", ...more });
  const { path: way, plan } = S.eventPath(events, 200 * S1);
  const report = { id: "1", name: "Yard and Street", alarms: [{ id: "a" }, { id: "b" }], events, started: 0, ended: 130 * S1, part: false, notes: {}, path: way, plan,
    pictures: { [events[0].key]: [pic("a1", 1, { small: true }), pic("a2", 3)], [events[1].key]: [pic("b1", 16)], [events[2].key]: [pic("c1", 61)], [events[4].key]: [pic("e1", 116), pic("e2", 128)] } };
  const mail = buildDetectionEmail(report);
  assert.strictEqual(mail.subject, "Detection Report: Person - Multiple Zones, 12:00-12:02am Jan 1");
  assert.ok(mail.text.includes("Path: Carport, Drive, Gate, Drive and Carport") && mail.text.includes("does not prove it"), mail.text);
  assert.ok(mail.pictures.length === 5 && mail.html.split(`cid:${mail.pictures[0].cid}`).length === 3 && (mail.html.match(/Reason for this report/g) || []).length === 3, "one block for each zone, the best picture on top too");
  const pdf = detectionPdfReport(report);
  assert.deepStrictEqual([pdf.stops.map(s => s.picture?.media_id || null), pdf.rows.flatMap(r => r.pictures.map(p => p.file)), pdf.facts[0][0]], [["a2", "b1", "c1", null, "e1"], ["/a2", "/b1", "/c1", "/e1", "/e2"], "Severity"]);
  const both = [ev("carport", 0, 60), ev("gate", 10, 40), ev("drive", 65, 70)], two = { ...report, events: both, ...S.eventPath(both, 200 * S1) };
  assert.ok(/Path: Probably two people\. One: .*\. Another: /.test(buildDetectionEmail(two).text), buildDetectionEmail(two).text);
  const one = { ...report, events: events.slice(0, 1), ...S.eventPath(events.slice(0, 1)) };
  assert.ok(!/Path|prove/.test(buildDetectionEmail(one).text) && !detectionPdfReport(one).stops, "one zone looks as before");

  // The zone next door and what happened to an alarm are lines in the timeline, and the title stays about what was reported.
  const next = { ...ev("carport", 0, 9), key: "beside k", beside: "Drive" }, around = { ...report, events: [events[1]], pictures: { [events[1].key]: [pic("b1", 16)] }, beside: [next], changes: [{ id: "f", name: "Front", on: false, at: 16 * S1, by: "for 15 minutes, because Drive door opened" }], ...S.eventPath([next, events[1]], 200 * S1) };
  const wide = buildDetectionEmail(around);
  assert.ok(wide.subject.startsWith("Detection Report: Person - Drive,"), wide.subject);
  for (const words of ["Next to it: Person in Carport", "Shown because it is next to Drive", "Front alarm disarmed for 15 minutes, because Drive door opened", "Path: Carport and Drive"]) assert.ok(wide.text.includes(words), `${words}\n${wide.text}`);
  assert.ok(detectionPdfReport(around).rows.every(r => r.large), "one picture is large, and only with its detection");
  assert.strictEqual((await incidentPdf(detectionPdfReport(around))).subarray(0, 5).toString(), "%PDF-");

  // An alarm: the way to it, with earlier detections in zones that are not its own.
  const incident = { id: "9", started: 60 * S1, triggeredAt: 60 * S1, endedAt: 120 * S1, alarms: { a: { name: "Night", triggered: true, leadMs: 0 } }, open: [],
    events: [{ id: 1, kind: "detected", at: 60 * S1, type: "person", name: "Gate person", zone: "Gate" }, { id: 2, kind: "triggered", at: 60 * S1, alarm: "a", name: "Night" }],
    aside: [{ ...events[0], id: "w1", walk: events[0].key, disarmed: true }, { ...events[1], id: "w2", walk: events[1].key, disarmed: true }], walk: { path: { tracks: [way.tracks[0].slice(0, 3)], two: false }, plan, alarm: 2 },
    pictures: [{ ...pic("m", 61), event: 1 }, { ...pic("w1", 1), event: "w1" }, { ...pic("w2", 16), event: "w2" }] };
  const alarm = buildIncidentEmail(incident);
  assert.ok((alarm.text.match(/Led up to it/g) || []).length === 2 && alarm.text.includes("Path: Carport and Drive, then Gate, where it was triggered") && alarm.text.includes("Led up to it: Person in Carport"), alarm.text);
  assert.ok(alarm.pictures.filter(p => p.media_id !== "m").every(p => alarm.html.split(`cid:${p.cid}`).length === 2) && !/undefined|NaN/.test(alarm.html));
  assert.ok(!/>Path<|Led up to it/.test(buildIncidentEmail({ ...incident, walk: null, aside: [] }).html));
  for (const r of [pdf, alarm.report, detectionPdfReport(two)]) assert.strictEqual((await incidentPdf(r)).subarray(0, 5).toString(), "%PDF-");
  console.log("Joined event tests passed");
})().catch(e => { console.error(e); process.exit(1); });
