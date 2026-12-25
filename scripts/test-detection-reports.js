// Tests for reports of detections that are not an alarm (server-modules/core/detection-visits.js, detection-email.js, D-076).
// Run: node scripts/test-detection-reports.js
const assert = require("assert");
const path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { cleanDetectionReports, limitsHold, createDetectionVisits, PART_MS } = require(path.join(core, "detection-visits"));
const { detectionText, buildDetectionEmail, detectionPdfReport } = require(path.join(core, "detection-email"));
const { incidentPdf } = require(path.join(core, "incident-pdf"));
const { createDetectionPictures } = require(path.join(core, "detection-pictures"));
const MIN = 60000;

// Settings: nothing for alarms from before; what sets the alarm off is not reported too.
const none = cleanDetectionReports({ trigger_filters: { animal: false } });
assert.deepStrictEqual([none.armed, none.disarmed, none.phones, none.emails, none.gap_min], [[], [], [], [], 5]);
const set = cleanDetectionReports({ trigger_filters: { animal: false, person: true }, detection_reports: { armed: ["animal", "person", "door", "x"], disarmed: ["animal", "person"], phones: ["notify.a", "notify.a", "switch.b"], gap_min: 900, people: ["person.a", "light.b"] } });
assert.deepStrictEqual([set.armed, set.disarmed, set.phones, set.gap_min, set.people], [["animal"], ["person", "animal"], ["notify.a"], 5, ["person.a"]]);

// Sounds set an alarm off only when chosen (D-086), so an alarm from before can report them as it is.
const sounds = trigger_filters => cleanDetectionReports({ trigger_filters, detection_reports: { armed: ["sound"] } }).armed;
assert.deepStrictEqual([sounds({}), sounds({ sound: false }), sounds({ sound: true })], [["sound"], ["sound"], []]);

// Limits: all that are set must hold, and one that is not known does not.
const holds = (settings, states) => limitsHold(cleanDetectionReports({ detection_reports: settings }), Object.fromEntries(Object.entries(states).map(([id, state]) => [id, { state }])));
assert.ok(holds({}, {}));
assert.ok(holds({ night: true }, { "sun.sun": "below_horizon" }));
assert.ok(!holds({ night: true }, { "sun.sun": "above_horizon" }) && !holds({ night: true }, {}));
assert.ok(holds({ entity: "input_boolean.x", entity_state: "off" }, { "input_boolean.x": "off" }));
assert.ok(!holds({ entity: "input_boolean.x" }, { "input_boolean.x": "off" }) && !holds({ entity: "input_boolean.x", entity_state: "off" }, { "input_boolean.x": "unavailable" }));
const people = { "person.a": "home", "person.b": "Work", "person.c": "unknown" };
const who = (ids, people_state, people_match) => holds({ people: ids.map(x => `person.${x}`), people_state, people_match }, people);
assert.deepStrictEqual([who(["a", "b"], "away", "any"), who(["a", "b"], "away", "all"), who(["a", "b"], "home", "any"), who(["a", "b"], "home", "all")], [true, false, true, false]);
assert.ok(who(["b"], "away", "all") && !who(["c"], "away", "any") && !who(["c"], "home", "any"));
assert.ok(!holds({ night: true, people: ["person.a"], people_state: "home" }, { ...people, "sun.sun": "above_horizon" }), "all limits");

// Visits.
let clock = 1e12, saved = {};
const sensors = {};   // entity -> { on: true | false | null, at }
const turn = (id, on) => { sensors[id] = { on, at: clock }; };
const make = () => createDetectionVisits({ load: () => JSON.parse(JSON.stringify(saved)), save: d => { saved = JSON.parse(JSON.stringify(d)); }, now: () => clock, isDetecting: id => sensors[id]?.on ?? null, changedAt: id => sensors[id]?.at });
let visits;
const reset = () => { saved = {}; for (const id of Object.keys(sensors)) delete sensors[id]; visits = make(); };
const zoneOf = { dog: "yard", cat: "path", car: "yard", door: "yard" }, typeOf = { dog: "animal", cat: "animal", car: "vehicle", door: "door" };
const alarm = (id, extra = {}) => ({
  id, name: id, phones: ["notify.p"], emails: ["notify.e"], gapMs: 5 * MIN, allowed: true,
  active: Object.keys(sensors).filter(e => sensors[e].on).map(e => ({ entity: e, type: typeOf[e], name: e, zoneId: zoneOf[e], zone: zoneOf[e], armed: false, at: sensors[e].at, report: typeOf[e] !== "door" })), ...extra,
});
const run = (...alarms) => { const r = visits.update(alarms.length ? alarms : [alarm("a")]); return { alerts: r.alerts.map(a => [a.targets.join(), a.quiet, a.events.map(e => e.entity).join()]), emails: r.emails.map(e => [e.targets.join(), e.part, e.events.map(x => x.entity).join()]), pictures: r.pictures.map(p => p.entity).join(), raw: r }; };

reset(); run(); turn("dog", true);
let r = run();
assert.deepStrictEqual([r.alerts, r.emails, r.pictures], [[["notify.p", false, "dog"]], [], "dog"]);
const tag = r.raw.alerts[0].tag;
assert.deepStrictEqual(run().alerts, [], "told once");
visits = make(); assert.deepStrictEqual(run().alerts, [], "not again after a restart");
clock += MIN; turn("dog", false); run();
clock += MIN; turn("cat", true); r = run();
assert.deepStrictEqual([r.alerts, r.raw.alerts[0].tag], [[["notify.p", true, "cat,dog"]], tag], "another zone, quietly");
clock += 1000; turn("car", true); assert.deepStrictEqual(run().alerts, [["notify.p", false, "car,cat,dog"]], "another kind sounds");
clock += MIN; turn("cat", false); turn("car", false); run();
clock += MIN; turn("dog", true); assert.deepStrictEqual(run().alerts, [], "the same kind in the same zone is nothing new");
clock += 1000; turn("dog", false); run(); const ended = clock;
clock += 5 * MIN - 1; assert.deepStrictEqual(run().emails, []);
clock += 1; r = run();
assert.deepStrictEqual([r.emails, r.raw.emails[0].ended], [[["notify.e", false, "dog,cat,car,dog"]], ended]);
assert.strictEqual(visits.open().length, 0);
turn("dog", true); assert.deepStrictEqual(run().alerts, [["notify.p", false, "dog"]], "a new visit");

// Not reported: on before it was set up, a kind that is not chosen, a limit that does not hold, Home Assistant away.
reset(); turn("dog", true); clock += 10 * MIN; assert.deepStrictEqual(run().alerts, []);
reset(); turn("door", true); assert.deepStrictEqual(run().alerts, []);
reset(); turn("dog", true); assert.deepStrictEqual(run(alarm("a", { allowed: false })).alerts, []); assert.deepStrictEqual(run().alerts, [], "judged when it begins");
reset(); turn("dog", true); run(); sensors.dog.on = null; clock += 1000; run(); turn("dog", true); assert.deepStrictEqual(run().alerts, []);
sensors.dog.on = null; clock += 5 * MIN; assert.strictEqual(run().emails.length, 1, "a sensor that is gone does not keep a visit open");

// Going on for long: what there is after 15 minutes, everything at the end, a picture a minute at most.
reset(); turn("dog", true); run(); let shots = 0, parts = [];
const start = clock;
for (let i = 0; i < 40; i++) { clock += 30000; r = run(); shots += r.raw.pictures.length; parts.push(...r.raw.emails.map(e => [e.part, clock - start])); }
assert.deepStrictEqual([shots, parts], [5, [[true, PART_MS]]]);
turn("dog", false); run(); clock += 5 * MIN; assert.deepStrictEqual(run().emails, [["notify.e", false, "dog"]]);

// Two alarms for one zone tell each person once; someone only one of them tells is still told.
reset(); turn("dog", true);
r = run(alarm("a"), alarm("b", { phones: ["notify.p", "notify.q"], emails: [] }));
assert.deepStrictEqual(r.alerts, [["notify.p", false, "dog"], ["notify.q", false, "dog"]]);
assert.strictEqual(new Set(r.raw.alerts.map(a => a.tag)).size, 2, "one alarm's message never replaces another's");
reset(); turn("dog", true); assert.deepStrictEqual(run(alarm("a", { phones: ["notify.p", "notify.q"] })).alerts, [["notify.p,notify.q", false, "dog"]], "one message for two people");
assert.deepStrictEqual(run(alarm("a", { phones: [], emails: [] })).emails, []); assert.strictEqual(visits.open().length, 0, "turned off: no more reports");

// The words. Names are never HTML.
const events = [{ key: "1", type: "animal", name: "Yard <cam>", zone: "Back & Yard", armed: false, at: clock, until: clock + 40000 }, { key: "2", type: "animal", name: "Path", zone: "Path", armed: true, at: clock + 50000, until: null }];
assert.deepStrictEqual(detectionText([events[1], events[0]], "9:14 PM"), { title: "Animal in Path and Back & Yard", message: "Animal in Path (Armed) at 9:14 PM. Path. This is not an alarm." });
const pic = (n, bytes) => ({ name: `c${n}`, at: clock + n, bytes, media_id: `m${n}`, content_type: "image/jpeg" });
const report = { name: "Night", events, started: clock, ended: clock + 60000, part: false, pictures: { 1: [pic(1, 10), pic(2, 10)], 2: [pic(3, 10)] } };
const mail = buildDetectionEmail(report, { maxBytes: 20 });
assert.strictEqual(mail.subject, "Detection Report: Animal in Back & Yard and Path");
assert.deepStrictEqual(mail.pictures.map(p => p.media_id), ["m1", "m3"], "the first of each detection when not all fit");
assert.ok(mail.html.includes("Yard &#60;cam&#62;") && !mail.html.includes("<cam>") && mail.html.includes("No alarm was triggered.") && mail.html.includes("1 more picture not shown"));
assert.ok(mail.pictures.every(p => mail.html.includes(`cid:${p.cid}`)) && mail.text.includes("(Disarmed)") && !/undefined|NaN/.test(mail.html + mail.text));
assert.ok(buildDetectionEmail({ ...report, part: true, ended: null }).text.includes("Still going on"));

// One large picture for each detection: the first sharp one. The others are small, in order.
const mixed = { ...report, pictures: { 1: [{ ...pic(1, 10), small: true }, pic(3, 10), pic(2, 10)], 2: [{ ...pic(4, 10), small: true }] } };
const widths = [...buildDetectionEmail(mixed).html.matchAll(/alt="(c\d)" width="(\d+)"/g)].map(m => `${m[1]}:${m[2]}`);
assert.deepStrictEqual(widths, ["c2:584", "c1:290", "c3:290", "c4:584"]);
assert.deepStrictEqual(buildDetectionEmail(mixed, { maxBytes: 20 }).pictures.map(p => p.media_id), ["m2", "m4"], "the large one of each detection when not all fit");
assert.ok(detectionPdfReport(mixed).rows.every(r => r.large) && /, c2$/.test(detectionPdfReport(mixed).rows[0].pictures[0].caption));

// Why a detection has no picture of its own.
const noted = { ...report, pictures: { 1: [pic(1, 10)], 2: [pic(1, 10)] }, notes: { 1: "", 2: "" } };
assert.ok(buildDetectionEmail(noted).pictures.length === 1 && /The picture is with the detection at/.test(buildDetectionEmail(noted).text), "shown once");
const without = { ...noted, pictures: {}, notes: { 1: "Yard <gave> no picture.", 2: "" } };
assert.ok(buildDetectionEmail(without).html.includes("Yard &#60;gave&#62; no picture.") && buildDetectionEmail(without).text.includes("No picture was received."));
assert.ok(detectionPdfReport(without).rows[0].devices.endsWith("no picture.") && !/picture/i.test(buildDetectionEmail({ ...without, notes: null }).text));

// Pictures: every detection gets one, or a note.
async function pictureTests() {
  const fail = (message, statusCode) => () => Promise.reject(Object.assign(new Error(message), { statusCode }));
  const run = async (cams, wants, { backups = [], cameras = ["own"], offline = [] } = {}) => {
    const got = {}, notes = {}, removed = [], asked = [];
    const ask = kind => id => { asked.push(`${kind}:${id}`); return (cams[id]?.[kind] || fail("snapshot upstream 404", 404))(); };
    const shooter = createDetectionPictures({ backupMs: 15, giveUpMs: 200, videoMs: 5, againMs: 2, log() {}, camerasOf: () => cameras, backupsOf: () => backups, still: ask("still"), video: ask("video"),
      offline: id => offline.includes(id), nameOf: id => id, remove: p => removed.push(p.n), add: (k, p) => { (got[k] ||= []).push(p.n); }, note: (k, t) => { notes[k] = t; } });
    await Promise.all(wants.map(key => shooter.take({ key, entity: "s", zoneId: "z" })));
    return { got, notes, removed, asked };
  };
  const good = n => async () => ({ n }), slow = n => () => new Promise(r => setTimeout(() => r({ n }), 40));
  const other = [{ id: "sub", same: true }, { id: "far", same: false }];
  let r = await run({ own: { still: good(1) } }, ["a", "b"], { backups: other });
  assert.deepStrictEqual([r.got, r.notes, r.asked], [{ a: [1], b: [1] }, {}, ["still:own"]], "two at once share one picture");
  r = await run({ own: { still: fail("snapshot timeout"), video: fail("x", 502) }, sub: { still: good(2) }, far: { still: good(3) } }, ["a"], { backups: other });
  assert.deepStrictEqual([r.got, r.notes, r.removed], [{ a: [2] }, {}, [3]], "another stream of the same camera first");
  r = await run({ own: { still: fail("snapshot timeout") }, far: { still: good(3) } }, ["a"], { backups: other });
  assert.deepStrictEqual([r.got, r.notes], [{ a: [3] }, { a: "own gave no picture: it did not answer in time. The picture is from another camera in the zone." }]);
  r = await run({ own: { still: fail("x"), video: fail("x", 502) } }, ["a"]);
  assert.deepStrictEqual([r.got, r.notes], [{}, { a: "own gave no picture: its video was damaged." }]);
  assert.strictEqual((await run({}, ["a"], { offline: ["own"] })).notes.a, "own gave no picture: it is offline.");
  r = await run({ own: { still: slow(1), video: slow(4) }, far: { still: good(3) } }, ["a"], { backups: [other[1]] });
  assert.deepStrictEqual([r.got.a, r.notes, r.removed], [[1, 4], {}, [3]], "its own picture came after all");
  assert.strictEqual((await run({ own: { still: fail("snapshot timeout"), video: () => new Promise(() => {}) } }, ["a"])).notes.a, "own gave no picture: it did not answer in time.");
  assert.ok(/no camera/.test((await run({}, ["a"], { cameras: [] })).notes.a));
}

// The PDF has every detection, and every picture that fits. The email says what it has more.
const forPdf = detectionPdfReport(report);
assert.deepStrictEqual(forPdf.rows.map(r => r.pictures.length), [2, 1]);
assert.ok(forPdf.count === 3 && forPdf.rows[0].head.includes("(Disarmed)") && !forPdf.facts.some(f => f[0] === "Pictures"));
const lessPdf = detectionPdfReport(report, { maxBytes: 20 });
assert.deepStrictEqual([lessPdf.count, lessPdf.rows.map(r => r.pictures.length), lessPdf.facts.at(-1)[1].startsWith("2 of 3")], [2, [1, 1], true]);
assert.ok(buildDetectionEmail(report, { maxBytes: 20, pdf: { pictures: 3 } }).text.includes("The attached PDF has everything."));
assert.ok(!/PDF/.test(buildDetectionEmail(report, { maxBytes: 20, pdf: { pictures: 2 } }).html), "no more in the PDF: nothing to say");
assert.ok(!/PDF/.test(buildDetectionEmail(report, { pdf: { pictures: 3 } }).html) && /PDF copy .* could not/.test(buildDetectionEmail(report, { pdf: "failed" }).text));
pictureTests().then(() => incidentPdf(forPdf)).then(pdf => {
  assert.strictEqual(pdf.subarray(0, 5).toString(), "%PDF-", "pictures that cannot be read are left out");
  console.log("Detection report tests passed");
}).catch(e => { console.error(e); process.exit(1); });
