// Tests for reports of detections that are not an alarm (server-modules/core/detection-visits.js, detection-email.js, D-076).
// Run: node scripts/test-detection-reports.js
const assert = require("assert");
const path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { cleanDetectionReports, isReported, alarmTellsAll, limitsHold, createDetectionVisits, PART_MS } = require(path.join(core, "detection-visits"));
const { withChoices } = require(path.join(core, "alarm-choices"));
const { detectionText, buildDetectionEmail, detectionPdfReport } = require(path.join(core, "detection-email"));
const { plain } = require(path.join(core, "incident-email"));
const { incidentPdf, reportFileName } = require(path.join(core, "incident-pdf"));
const { shortWhen } = require(path.join(core, "report-words"));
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

// An alarm saved before there were three choices (D-099) reports exactly what it did (D-096).
const before = withChoices({ trigger_filters: { person: true, vehicle: true, animal: false, door: false }, detection_reports: { armed: ["animal"], disarmed: ["person", "door"], phones: ["notify.p"], emails: ["notify.e"] } });
const choices = cleanDetectionReports(before);
const told = (type, zoneArmed, alarmOn, alarmed) => isReported(choices, type, zoneArmed, alarmOn, () => alarmed);
assert.deepStrictEqual([told("person", true, false), told("person", true, true), told("person", true, null), told("person", false, false), told("person", false, true)], [true, false, null, true, true]);
assert.deepStrictEqual([told("vehicle", true, false), told("animal", true, false), told("animal", true, true), told("animal", false, false), told("door", true, false)], [false, true, true, false, false]);
assert.deepStrictEqual(before.detection_actions, { armed: ["person", "motion", "window", "vehicle", "smoke", "gas"], disarmed: ["person", "motion", "window", "vehicle", "smoke", "gas"], off: ["person", "motion", "window", "vehicle", "smoke", "gas"] });
assert.deepStrictEqual(withChoices(before), before, "once");
const three = cleanDetectionReports({ trigger_filters: { person: true, animal: false }, detection_reports: { armed: ["animal"], disarmed: ["person"], off: ["animal"] } });
assert.deepStrictEqual(["person", "animal"].map(t => [[true, true], [true, false], [false, true], [false, false], [true, null]].map(([zone, alarm]) => isReported(three, t, zone, alarm))), [[false, true, false, false, null], [true, false, true, true, null]]);
assert.ok(!told("person", true, false, true) && told("person", false, false, true), "another alarm has told them");
const other = (alarm, extra) => alarmTellsAll([{ alarm, on: true, phase: "triggered", hits: [{ matches: [{ entity_id: "x" }] }], ...extra }], "x", choices);
const tellsBoth = { alert: { targets: ["notify.p"] }, report: { enabled: true, targets: ["notify.e"] } };
assert.ok(other(tellsBoth) && other(tellsBoth, { phase: "pending" }));
assert.ok(!other(tellsBoth, { phase: null }) && !other(tellsBoth, { hits: [] }) && !other({ alert: tellsBoth.alert }) && !other({ ...tellsBoth, report: { enabled: false, targets: ["notify.e"] } }));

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
const next = { near: () => true, gapMs: MIN };   // yard and path are next to each other
const run = (...alarms) => { const r = visits.update(alarms.length ? alarms : [alarm("a")], next); return { alerts: r.alerts.map(a => [a.targets.join(), a.quiet, a.events.map(e => e.entity).join()]), emails: r.emails.map(e => [e.targets.join(), e.part, e.events.map(x => x.entity).join()]), pictures: r.pictures.map(p => p.entity).join(), raw: r }; };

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

// A detection has to last 10 seconds for one alarm and not for the other (D-127): one visit, each told when it counts.
{
  const was = clock, late = (since, extra = {}) => { const a = alarm("b", { phones: ["notify.q"], emails: ["notify.f"], ...extra }); a.active = since === null ? [] : a.active.map(d => ({ ...d, counted: since })); return a; };
  reset(); turn("dog", true); const began = clock;
  assert.deepStrictEqual(run(alarm("a"), late(null)).alerts, [["notify.p", false, "dog"]]);
  clock += 10000; r = run(alarm("a"), late(clock));
  assert.deepStrictEqual([r.alerts, visits.open().length], [[["notify.q", false, "dog"]], 1]);
  assert.deepStrictEqual([run(alarm("a"), late(clock)).alerts, r.raw.alerts[0].events[0].at], [[], began], "once, with the time it began");
  clock += 1000; turn("dog", false); run(alarm("a"), late(null)); clock += 5 * MIN;
  assert.deepStrictEqual(run(alarm("a"), late(null)).emails.map(e => e[0]).sort().join(), "notify.e,notify.f");
  reset(); turn("dog", true); run(alarm("a"), late(null)); clock += 10000;
  assert.deepStrictEqual(run(alarm("a"), late(clock, { phones: ["notify.p"] })).alerts, [], "nobody is told twice");
  clock = was;
}

// Going on for long: what there is after 15 minutes, everything at the end, a picture a minute at most.
reset(); turn("dog", true); run(); let shots = 0, parts = [];
const start = clock;
for (let i = 0; i < 40; i++) { clock += 30000; r = run(); shots += r.raw.pictures.length; parts.push(...r.raw.emails.map(e => [e.part, clock - start])); }
assert.deepStrictEqual([shots, parts], [2, [[true, PART_MS]]]);
turn("dog", false); run(); clock += 5 * MIN; assert.deepStrictEqual(run().emails, [["notify.e", false, "dog"]]);

// What is over already, and only waits out its quiet time, gives one email (D-136). Something that is detected then gives what there is so far.
{
  const at = (min, ...who) => { clock = began + min * MIN; return run(...who.map(f => f())).raw.emails.map(e => [e.targets.join(), e.part]); };
  const ten = (extra = {}) => alarm("a", { gapMs: 10 * MIN, ...extra }), was = clock;
  let began;
  const walk = (...who) => { reset(); began = clock; turn("dog", true); at(0, ...who); turn("dog", false); at(1, ...who); clock = began + 7 * MIN; turn("dog", true); at(7, ...who); clock += 1000; turn("dog", false); run(...who.map(f => f())); };
  walk(ten); assert.deepStrictEqual([at(15, ten), at(16, ten), at(17.1, ten)], [[], [], [["notify.e", false]]]);
  walk(ten); clock = began + 15 * MIN; turn("dog", true);
  assert.deepStrictEqual([at(15, ten), at(15.2, ten), at(15.4, ten)], [[], [["notify.e", true]], []]);
  const quiet = () => ten({ soFar: false }), other = () => alarm("b", { phones: [], emails: ["notify.f"], gapMs: 10 * MIN });
  reset(); began = clock; turn("dog", true); at(0, quiet, other);
  assert.deepStrictEqual([at(15, quiet, other), at(40, quiet, other)], [[["notify.f", true]], []], "only for the alarm that wants it");
  turn("dog", false); at(40.1, quiet, other); assert.deepStrictEqual(at(51, quiet, other), [["notify.e,notify.f", false]]);
  assert.deepStrictEqual([{}, { nearby: false }].map(r => cleanDetectionReports({ detection_reports: r }).nearby), [true, false]);
  assert.deepStrictEqual([{}, { so_far: false }].map(r => cleanDetectionReports({ detection_reports: r }).so_far), [true, false]);
  clock = was;
}

// The report's times are those of the detections, not of when they were noticed. A door that stays open is not photographed again.
reset(); turn("dog", true); const seenAt = clock; clock += 8000; r = run();
assert.deepStrictEqual([r.raw.pictures[0].first, r.raw.pictures[0].at, r.raw.pictures[0].alarms], [true, seenAt, ["a"]]);
clock += 1000; turn("dog", false); const goneAt = clock; clock += 5000; run(); clock += 5 * MIN; r = run();
assert.deepStrictEqual([r.raw.emails[0].started, r.raw.emails[0].ended], [seenAt, goneAt]);
const withDoor = () => { const a = alarm("a"); a.active.forEach(d => { d.report = true; }); return a; };
reset(); turn("door", true); assert.strictEqual(run(withDoor()).pictures, "door"); clock += 3 * MIN; assert.strictEqual(run(withDoor()).pictures, "");

// A camera that reports an animal and a person at once: the person is noted, also when only animals are reported.
const both = () => { const a = alarm("a"); a.active.forEach(d => { if (d.entity === "car") Object.assign(d, { type: "person", report: false }); }); return a; };
reset(); turn("car", true); clock += 5000; turn("dog", true); r = run(both());
assert.deepStrictEqual(r.raw.alerts[0].events[0].also, [{ type: "person", name: "car", at: clock - 5000 }]);
assert.strictEqual(detectionText(r.raw.alerts[0].events, "x").title, "Animal in yard");

// Two alarms for one zone tell each person once; someone only one of them tells is still told.
reset(); turn("dog", true);
r = run(alarm("a"), alarm("b", { phones: ["notify.p", "notify.q"], emails: [] }));
assert.deepStrictEqual(r.alerts, [["notify.p", false, "dog"], ["notify.q", false, "dog"]]);
assert.deepStrictEqual([new Set(r.raw.alerts.map(a => a.tag)).size, r.raw.alerts.map(a => a.name)], [1, ["a and b", "b"]], "one event, and each phone hears of its own alarms");
reset(); turn("dog", true); assert.deepStrictEqual(run(alarm("a", { phones: ["notify.p", "notify.q"] })).alerts, [["notify.p,notify.q", false, "dog"]], "one message for two people");
assert.deepStrictEqual(run(alarm("a", { phones: [], emails: [] })).emails, []); assert.strictEqual(visits.open().length, 0, "turned off: no more reports");

// One report for everything an alarm sees, wherever it is (D-135).
assert.deepStrictEqual([{}, { join: "all" }, { join: "x" }].map(r => cleanDetectionReports({ detection_reports: r }).join), ["place", "all", "place"]);
{
  const was = [next.near, clock], all = (extra = {}) => alarm("a", { all: true, everything: true, ...extra });
  const seen = (id, ...who) => { const go = () => run(...who.map(f => f())); turn(id, true); const x = go(); clock += 1000; turn(id, false); go(); return x; };
  next.near = () => false;
  reset(); assert.deepStrictEqual(seen("dog", () => all()).alerts, [["notify.p", false, "dog"]]);
  clock += 4 * MIN; assert.deepStrictEqual(seen("cat", () => all()).alerts, [["notify.p", false, "cat,dog"]], "a zone that is not near: the phone sounds again");
  clock += MIN; assert.deepStrictEqual(seen("cat", () => all()).alerts, [], "the same place soon after does not");
  clock += 5 * MIN; r = run(all());
  assert.deepStrictEqual([r.emails, r.raw.emails[0].all, visits.open().length], [[["notify.e", false, "dog,cat,cat"]], "a", 0], "one email");
  reset(); seen("dog", () => alarm("a")); clock += 4 * MIN; seen("cat", () => alarm("a")); assert.strictEqual(visits.open().length, 2, "without it: a report for each place");
  assert.ok(!visits.open().some(v => "all" in v));

  // Another alarm that reports the same, by place, keeps its own reports. What it tells the same people is not sent twice.
  const b = (extra = {}) => alarm("b", { everything: true, ...extra });
  reset(); r = seen("dog", () => all(), () => b()); assert.deepStrictEqual([r.alerts, visits.open().map(v => Object.keys(v.alarms).join())], [[["notify.p", false, "dog"]], ["b"]]);
  reset(); r = seen("dog", () => all(), () => b({ everything: false })); assert.deepStrictEqual([r.alerts.length, visits.open().map(v => Object.keys(v.alarms).join()).sort()], [1, ["a", "b"]], "it may not email this: both have it, the phone hears it once");
  assert.deepStrictEqual(r.raw.pictures.map(p => p.alarms.sort()), [["a", "b"]], "one picture for both");
  reset(); r = seen("dog", () => all(), () => b({ emails: ["notify.f"] })); clock += 5 * MIN; assert.deepStrictEqual(run(all(), b({ emails: ["notify.f"] })).emails.map(e => e[0]).sort(), ["notify.e", "notify.f"], "nobody misses it");
  reset(); seen("dog", () => all(), () => b({ allowed: false })); assert.deepStrictEqual(visits.open().map(v => v.all), ["a"]);
  reset(); seen("dog", () => all(), () => b({ all: true })); assert.deepStrictEqual(visits.open().map(v => v.all), ["a"], "two of them: the first has it");

  // All night long, now and then: the next report after an hour. Nothing so far, because nothing is going on then.
  reset(); const sent = [], first = clock;
  for (let i = 0; i < 30; i++) { sent.push(...seen(i % 2 ? "cat" : "dog", () => all()).raw.emails.map(e => [e.part, Math.round((clock - first) / MIN)])); clock += 4 * MIN; if (i === 15) visits = make(); sent.push(...run(all()).raw.emails.map(e => [e.part, Math.round((clock - first) / MIN)])); }
  clock += 5 * MIN; sent.push(...run(all()).raw.emails.map(e => [e.part, e.events.length]));
  assert.ok(sent.filter(s => s[0]).length === 0 && sent.filter(s => !s[0]).length >= 2 && visits.open().length === 0, JSON.stringify(sent));
  assert.ok(sent.find(s => !s[0])[1] <= 70, JSON.stringify(sent));
  [next.near, clock] = was;
}

// The words. Names are never HTML.
const events = [{ key: "1", type: "animal", name: "Yard <cam>", zoneId: "y", zone: "Back & Yard", armed: false, at: clock, until: clock + 40000 }, { key: "2", type: "animal", name: "Path", zoneId: "p", zone: "Path", armed: true, at: clock + 50000, until: null }];
assert.deepStrictEqual(detectionText([events[1], events[0]], "9:14 PM"), { title: "Animal in Path and Back & Yard", message: "Animal in Path (zone on) at 9:14 PM. Path. This is not an alarm." });
const pic = (n, bytes) => ({ name: `c${n}`, at: clock + n * 15000, bytes, media_id: `m${n}`, content_type: "image/jpeg" });
const report = { name: "Night", events, started: clock, ended: clock + 60000, part: false, pictures: { 1: [pic(1, 10), pic(2, 10)], 2: [pic(4, 10)] } };
const mail = buildDetectionEmail(report, { maxBytes: 20 });
assert.strictEqual(mail.subject, "Detection Report: Animal - Multiple Zones, 2:44-2:45am Sep 9");
assert.deepStrictEqual(mail.pictures.map(p => p.media_id), ["m1", "m4"], "the first of each detection when not all fit");
assert.ok(mail.html.includes("Yard &#60;cam&#62;") && !mail.html.includes("<cam>") && mail.html.includes("No alarm was triggered.") && mail.html.includes("1 more picture not shown") && mail.text.includes("Alarms: Night"), mail.text);
assert.ok(mail.pictures.every(p => mail.html.includes(`cid:${p.cid}`)) && mail.text.includes("Why no alarm: The Back & Yard zone was off") && !/undefined|NaN/.test(mail.html + mail.text));
assert.ok(buildDetectionEmail({ ...report, part: true, ended: null }).text.includes("Still going on"));

// The best picture on top, then up to three of each visit: the sharp one of those of the same moment, and one later one of each camera.
const cam = (p, name, at) => ({ ...p, name, at: clock + at });
const mixed = { ...report, pictures: { 1: [{ ...cam(pic(1, 10), "c1", 1000), small: true }, cam(pic(3, 10), "c1", 30000), cam(pic(2, 10), "c1", 4000), cam(pic(5, 10), "c1", 45000)], 2: [{ ...cam(pic(4, 10), "c4", 51000), small: true }] } };
const widths = [...buildDetectionEmail(mixed).html.matchAll(/width="(\d+)" alt="[^"]*, (c\d)"/g)].map(m => `${m[2]}:${m[1]}`);
assert.deepStrictEqual(widths, ["c1:592", "c1:280", "c1:280", "c4:280"]);
assert.deepStrictEqual(buildDetectionEmail(mixed, { maxBytes: 20 }).pictures.map(p => p.media_id), ["m2", "m4"], "the large one of each detection when not all fit");
assert.ok(detectionPdfReport(mixed).rows.every(r => r.large) && /, c1$/.test(detectionPdfReport(mixed).rows[0].pictures[0].caption));

// Lines and pictures in the order of time: a door that stays open, someone who leaves and comes back, another camera nearby.
const S1 = 1000, ev = (key, type, zoneId, at, until, more) => ({ key, type, name: `${zoneId} ${type}`, zoneId, zone: zoneId, armed: false, at: clock + at * S1, until: clock + until * S1, ...more });
const shot = (id, name, at, more) => ({ media_id: id, name, at: clock + at * S1, bytes: 10, content_type: "image/jpeg", ...more });
const trip = { name: "House", started: clock, ended: clock + 153 * S1, part: false, notes: {},
  events: [ev("d", "door", "Garage", 0, 150), ev("p1", "person", "Garage", 5, 24), ev("a", "animal", "Drive", 14, 19, { also: [{ type: "person", name: "Drive person", at: clock + 9 * S1 }] }), ev("p2", "person", "Garage", 123, 153)],
  pictures: { d: [shot("1", "G", 1, { small: true }), shot("2", "G", 3), shot("3", "G", 62), shot("4", "G", 121)], p1: [shot("2", "G", 3), shot("5", "G", 20)], a: [shot("6", "D", 15), shot("7", "F", 15, { around: true }), shot("8", "G", 16, { around: true })], p2: [shot("4", "G", 121), shot("9", "G", 130)] } };
const lines = detectionPdfReport(trip).rows.map(r => [r.head.replace(/[\u0001\u0002]/g, ""), r.pictures.length]);
assert.deepStrictEqual(lines, [["Door opened in Garage (zone off)", 1], ["Person detected in Garage (zone off)", 1], ["Animal detected in Drive (zone off)", 2], ["Animal cleared in Drive", 0], ["Person cleared in Garage", 0], ["Camera picture of Garage", 1], ["Person detected in Garage (zone off)", 1], ["Door closed in Garage", 0], ["Person cleared in Garage", 0]]);
// A sensor that is off for a moment has no line for that.
const flicker = detectionPdfReport({ ...trip, pictures: {}, events: [ev("a", "person", "Garage", 0, 10), ev("b", "person", "Garage", 12, 20)] }).rows.map(r => [plain(r.head), r.tone, r.kind]);
assert.deepStrictEqual(flicker, [["Person detected in Garage (zone off)", "bad", "person"], ["Person detected again in Garage (zone off)", "bad", "person"], ["Person cleared in Garage", "good", "person"]]);
// How each alarm was, and which alarm a line concerns.
const alarmed = { ...trip, alarms: [{ id: "x", name: "Yard & Gate", states: [{ at: 0, state: "disarmed" }, { at: clock + 60 * S1, state: "armed" }] }, { id: "y", name: "Night", states: [] }], others: [{ name: "Away", states: [{ at: 0, state: "partial" }] }], events: trip.events.map((e, i) => ({ ...e, alarms: i ? ["x"] : ["x", "y"] })) };
const toldOf = buildDetectionEmail(alarmed);
assert.ok(/Yard & Gate was Disarmed, then Armed at .*\. Night was Not known\./.test(toldOf.text) && toldOf.text.includes("did not report this: Away (Partial)"), toldOf.text);
assert.ok(toldOf.text.includes("Alarms: Yard & Gate, Night") && toldOf.text.includes("Alarm: Yard & Gate") && toldOf.html.includes("Yard &#38; Gate") && detectionPdfReport(alarmed).alarms.rows[0].state.word === "Disarmed", toldOf.text);
assert.strictEqual(toldOf.subject.split(",")[0], "Detection Report: Person and Animal - Multiple Zones");
const tripMail = buildDetectionEmail(trip);
assert.deepStrictEqual(tripMail.pictures.map(p => p.media_id).sort(), ["2", "3", "5", "6", "7", "9"], "a camera that has its own picture is not shown as nearby");
assert.ok(/Also detected here, but not set to be reported: Person \(Drive person\)/.test(tripMail.text));
const many = { ...trip, events: Array.from({ length: 30 }, (_, i) => ev(`m${i}`, "animal", `z${i}`, i * 60, i * 60 + 5)), pictures: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`m${i}`, [shot(`m${i}`, `c${i}`, i * 60 + 1)]])) };
assert.deepStrictEqual([buildDetectionEmail(many).pictures.length, detectionPdfReport(many).count, detectionPdfReport(many).rows.length], [16, 20, 60]);

// File names.
const at = Date.UTC(2026, 0, 5, 9, 30);
assert.strictEqual(reportFileName("Detection Report", "Person - Garden: Path/Gate?", at, at + 5 * 60000, { timeZone: "Europe/Paris", locale: "en-AU" }), "Detection Report - Person - Garden Path Gate - 10.30-10.35am 5 Jan.pdf");
assert.strictEqual(reportFileName("Detection Report", "", at, null, { timeZone: "UTC", locale: "en-AU", part: true }), "Detection Report - 9.30am 5 Jan - so far.pdf");
const when = (from, minutes, locale) => shortWhen(from, from + minutes * MIN, { timeZone: "UTC", locale });
assert.deepStrictEqual([when(at, 0, "en-AU"), when(at, 200, "en-AU"), when(at, 900, "en-AU"), when(at, 5, "de")], ["9:30am 5 Jan", "9:30am-12:50pm 5 Jan", "9:30am 5 Jan - 12:30am 6 Jan", "9:30-9:35 5. Jan."]);

// Why a detection has no picture of its own.
const noted = { ...report, pictures: { 1: [pic(1, 10)], 2: [pic(1, 10)] }, notes: { 1: "", 2: "" } };
assert.ok(buildDetectionEmail(noted).pictures.length === 1 && /The picture is with the detection at/.test(buildDetectionEmail(noted).text), "once in the blocks");
const without = { ...noted, pictures: {}, notes: { 1: "Yard <gave> no picture.", 2: "" } };
assert.ok(buildDetectionEmail(without).html.includes("Yard &#60;gave&#62; no picture.") && buildDetectionEmail(without).text.includes("No picture was received."));
assert.ok(buildDetectionEmail({ ...noted, notes: { 1: "Yard gave no picture: it did not answer in time. The picture is from another camera in the zone.", 2: "" } }).text.includes("in time. The picture is from c1."), "says which camera");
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

  // The other cameras nearby take one each, when it starts; one that has just taken a picture is not asked again.
  const near = {}, asked = [];
  const shooter = createDetectionPictures({ gapMs: 30, videoMs: 5, log() {}, camerasOf: (z, s) => [s], backupsOf: () => [], aroundOf: (z, seen) => ["a", "b", "c"].filter(c => !seen.includes(c)), detecting: () => true,
    still: async c => { asked.push(c); return { n: c }; }, video: fail("x", 404), offline: () => false, nameOf: c => c, remove() {}, note() {}, add: (k, p, backup, around) => { (near[k] ||= []).push(`${p.n}${around ? "+" : ""}`); } });
  await shooter.take({ key: "1", entity: "a", zoneId: "z", at: Date.now(), first: true });
  await shooter.take({ key: "2", entity: "b", zoneId: "z", at: Date.now(), first: true });
  await new Promise(r => setTimeout(r, 5));
  assert.deepStrictEqual([near[1].sort(), near[2].sort(), asked.sort().join("")], [["a", "b+", "c+"], ["a+", "b", "c+"], "abbc"]);
  await shooter.take({ key: "3", entity: "b", zoneId: "z", at: Date.now() + 2000, first: true });
  await new Promise(r => setTimeout(r, 120));
  assert.strictEqual(near[3].filter(x => x === "b").length, 2, "a shared picture from before it started: another one follows");
  {   // a small picture of the camera itself comes before another camera is asked
    const got = [], asked = [], sh = createDetectionPictures({ backupMs: 30, lowMs: 5, videoMs: 5, againMs: 2, log() {}, camerasOf: () => ["own"], backupsOf: () => { asked.push("backup"); return []; }, offline: () => false, nameOf: x => x, remove() {}, note: (k, t) => asked.push(t),
      still: () => new Promise((_, no) => setTimeout(() => no(new Error("snapshot timeout")), 60)), video: fail("x", 404), low: async () => ({ n: "tiny", low: true }), add: (k, p) => got.push(p.n) });
    await sh.take({ key: "a", entity: "s", zoneId: "z" });
    assert.deepStrictEqual([got, asked], [["tiny"], []]);
  }
  assert.ok(/no camera/.test((await run({}, ["a"], { cameras: [] })).notes.a));
}

// The PDF has every detection, and every picture that fits. The email says what it has more.
const forPdf = detectionPdfReport(report);
assert.deepStrictEqual(forPdf.rows.map(r => r.pictures.length), [2, 0, 1]);
assert.ok(forPdf.count === 3 && forPdf.rows[0].head.includes("(zone off)") && !forPdf.facts.some(f => f[0] === "Pictures"));
const lessPdf = detectionPdfReport(report, { maxBytes: 20 });
assert.deepStrictEqual([lessPdf.count, lessPdf.rows.map(r => r.pictures.length), lessPdf.facts.at(-1)[1].startsWith("2 of 3")], [2, [1, 0, 1], true]);
assert.ok(buildDetectionEmail(report, { maxBytes: 20, pdf: { pictures: 3 } }).text.includes("Every single detection and all pictures are in the attached PDF."));
assert.ok(buildDetectionEmail(report, { maxBytes: 20, pdf: { pictures: 2 } }).html.includes("in the attached PDF, with 2 of 3 pictures."));
assert.ok(/PDF copy .* could not/.test(buildDetectionEmail(report, { pdf: "failed" }).text));
pictureTests().then(() => incidentPdf(forPdf)).then(pdf => {
  assert.strictEqual(pdf.subarray(0, 5).toString(), "%PDF-", "pictures that cannot be read are left out");
  console.log("Detection report tests passed");
}).catch(e => { console.error(e); process.exit(1); });
