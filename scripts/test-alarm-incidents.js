// Tests for incident reports: recording (alarm-incidents.js) and the email (incident-email.js).
// Run: node scripts/test-alarm-incidents.js
"use strict";
const assert = require("assert");
const path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { createAlarmIncidents, QUIET_MS, DISARMED_MS, PART_MS, MAX_PICTURES } = require(path.join(core, "alarm-incidents"));
const { buildIncidentEmail } = require(path.join(core, "incident-email"));

const T0 = Date.parse("2026-03-14T02:14:00Z");
function setup(saved = null) {
  const h = { t: T0, finished: [], discarded: [], asked: [], saved };
  h.inc = createAlarmIncidents({
    load: () => h.saved, save: d => { h.saved = JSON.parse(JSON.stringify(d)); }, log() {}, now: () => h.t,
    takePictures: (id, event, cams) => h.asked.push({ id, event, cams, at: h.t }),
    isDetecting: id => h.detecting?.[id] ?? null,
    finish: (i, part) => h.finished.push({ i, part }), discard: id => h.discarded.push(id),
  });
  return h;
}
const hit = (zone, entity, type, at) => ({ zone_raw_id: zone, zone_name: zone, matches: [{ entity_id: entity, type, name: entity, last_changed: new Date(at).toISOString() }] });
const alarm = (o = {}) => ({ id: "n", name: "Night", on: true, phase: null, since: null, ends_at: null, armedAt: T0 - 3600000, hits: [], zones: [], camerasOf: z => [`camera.${z}`], sirens: [], ...o });
const kinds = i => i.events.map(e => e.kind);

// Entry delay, trigger, siren, disarm: one full report.
{
  const h = setup(), door = hit("Garage", "door", "door", T0), siren = on => [{ id: "s", name: "Siren", on }];
  h.inc.update([alarm({ phase: "pending", since: T0, ends_at: T0 + 30000, hits: [door], zones: [door], sirens: siren(false) })]);
  h.t += 30000;
  h.inc.update([alarm({ phase: "triggered", since: h.t, zones: [door], sirens: siren(false) })]);
  h.t += 2000;
  h.inc.update([alarm({ phase: "triggered", since: h.t, zones: [door], sirens: siren(true) })]);
  assert.strictEqual(h.asked.length, 2, "a picture at the detection and at the trigger");
  h.inc.addPicture(h.asked[1].id, h.asked[1].event, { name: "Garage camera", at: h.t, media_id: "media-source://x/a.jpg" });
  h.t += 60000;
  h.inc.update([alarm({ on: false, sirens: siren(false) })]);
  assert.strictEqual(h.finished.length, 0);
  h.t += DISARMED_MS;
  h.inc.update([alarm({ on: false })]);
  assert.strictEqual(h.finished.length, 1);
  assert.strictEqual(h.inc.current(), null);
  const { i, part } = h.finished[0];
  assert.strictEqual(part, false);
  assert.deepStrictEqual(kinds(i), ["armed", "detected", "triggered", "siren_on", "disarmed", "siren_off"]);
  assert.strictEqual(i.events[1].delay_s, 30);
  i.events.find(e => e.kind === "disarmed").by = "by <Sam> on Tablet";
  i.open = ["Side <door>"];
  const m = buildIncidentEmail(i, { timeZone: "UTC", locale: "en-AU" });
  assert(/^Night alarm went off: door, 2:14\sam$/i.test(m.subject), m.subject);
  assert(m.html.includes("Side &#60;door&#62;") && m.html.includes("By &#60;Sam&#62;") && !m.html.includes("<Sam>"), "names are escaped");
  assert(m.text.includes("Still open: Side <door>") && m.text.includes("Siren sounded") && m.text.includes("1 min 2 s"));
  assert.strictEqual(m.pictures.length, 1);
  assert(m.html.includes(`cid:${m.pictures[0].cid}`));
}

// Disarmed during the entry delay: no report, pictures deleted.
{
  const h = setup(), door = hit("Garage", "door", "door", T0);
  h.inc.update([alarm({ phase: "pending", since: T0, ends_at: T0 + 30000, hits: [door], zones: [door] })]);
  h.t += 5000;
  h.inc.update([alarm({ on: false })]);
  assert.strictEqual(h.finished.length, 0);
  assert.strictEqual(h.discarded.length, 1);
  assert.strictEqual(h.inc.current(), null);
}

// Clears and goes off again within the quiet time: one incident. A flapping sensor is one detection. Two alarms share it.
{
  const h = setup(), m = hit("Path", "pir", "motion", T0), go = x => ({ phase: "triggered", since: T0, hits: [x], zones: [x] });
  h.inc.update([alarm(go(m)), alarm({ id: "a", name: "Away", ...go(m) })]);
  h.t += 5000; h.inc.update([alarm(), alarm({ id: "a", name: "Away" })]);
  h.t += 5000; h.inc.update([alarm(go(m)), alarm({ id: "a", name: "Away", ...go(m) })]);
  h.t += 5000; h.inc.update([alarm(), alarm({ id: "a", name: "Away" })]);
  assert.strictEqual(h.inc.current().events.filter(e => e.kind === "detected").length, 1);
  h.t += QUIET_MS - 1000; h.inc.update([alarm()]);
  assert.strictEqual(h.finished.length, 0);
  h.t += 1000; h.inc.update([alarm()]);
  assert.strictEqual(h.finished.length, 1);
  const mail = buildIncidentEmail(h.finished[0].i, { locale: "en" });
  assert(mail.subject.startsWith("Night and Away alarms went off"), mail.subject);
  assert(mail.text.includes("was not disarmed"));
}

// Still going after 15 minutes: a part report once, then the full one. Survives a restart. Pictures are limited.
{
  let h = setup();
  const m = hit("Path", "pir", "motion", T0), going = x => alarm({ phase: "triggered", since: T0, hits: [x], zones: [x] });
  h.inc.update([going(m)]);
  h = Object.assign(setup(h.saved), { t: T0 + PART_MS });
  h.inc.update([going(m)]);
  h.t += 5000;
  h.inc.update([going(m)]);
  assert.deepStrictEqual(h.finished.map(f => f.part), [true]);
  assert(buildIncidentEmail({ ...h.finished[0].i, asOf: h.t }, { part: true, locale: "en" }).subject.includes("still going"));
  for (let k = 0; k < 40; k++) { h.t += 40000; h.inc.update([going(hit("Path", `pir${k}`, "motion", h.t))]); }
  assert(h.inc.current().asked <= MAX_PICTURES);
  h.inc.update([alarm({ on: false })]);
  h.t += DISARMED_MS;
  h.inc.update([alarm({ on: false })]);
  assert.deepStrictEqual(h.finished.map(f => f.part), [true, false]);
  assert(/\d+ more not shown/.test(buildIncidentEmail(h.finished[1].i, { locale: "en" }).html));
}

// Turning the report off for the alarm while it is going ends it.
{
  const h = setup(), m = hit("Path", "pir", "motion", T0);
  h.inc.update([alarm({ phase: "triggered", since: T0, hits: [m], zones: [m] })]);
  h.inc.update([]);
  h.t += QUIET_MS;
  h.inc.update([]);
  assert.strictEqual(h.finished.length, 1);
}

// Someone stays, then leaves: more pictures while they do, and one as they go. In and out twice is two detections.
{
  const h = setup(), pics = {};
  const person = hit("Room", "cam", "person", T0), go = (since = T0) => alarm({ phase: "triggered", since, hits: [person], zones: [person], zoneOn: () => true });
  h.detecting = { cam: true };
  for (let s = 0; s <= 150; s += 5) { h.t = T0 + s * 1000; h.inc.update([go()]); }
  h.detecting.cam = false; h.t = T0 + 172000;
  h.inc.update([alarm({ zoneOn: () => true })]);
  h.asked.forEach((a, i) => { pics[i] = a; if (i !== 2) h.inc.addPicture(a.id, a.event, { name: "Room camera", at: h.t, media_id: `m${i}` }); else h.inc.addPicture(a.id, a.event, null); });
  h.t += 30000; h.inc.update([go(h.t)]);
  h.t += 5000; h.inc.update([alarm({ zoneOn: () => false })]);
  h.t += QUIET_MS; h.inc.update([alarm()]);
  const i = h.finished[0].i;
  assert.deepStrictEqual(kinds(i).filter(k => ["detected", "still", "stopped"].includes(k)), ["detected", "still", "still", "stopped", "detected", "stopped"]);
  assert.deepStrictEqual(h.asked.map(a => (a.at - T0) / 1000), [0, 60, 120, 172, 202], "start, one a minute, end; and nothing at once when it leaves again");
  const mail = buildIncidentEmail(i, { locale: "en" });
  assert.deepStrictEqual(mail.report.rows.map(r => [r.head, r.pictures.length]), [
    ["Night armed", 0], ["Person detected, Night alarm triggered", 2], ["Person detected, Night alarm triggered", 0], ["Night cleared", 0],
  ], "one row for each detection, with its pictures; the first picture is on top");
  assert(/Until .* \(2 min 52 s\), then Night cleared/.test(mail.report.rows[1].detail), mail.report.rows[1].detail);
  assert(mail.text.includes("Room was disarmed") && /It ended at .*, when Room was disarmed\./.test(mail.text), mail.text);
  assert(!mail.html.includes("alarm editor"));
}

// Sirens: only those that were due to sound are said to be set to sound.
{
  const h = setup(), m = hit("Room", "cam", "person", T0);
  const use = (delayMs, runs, why = "") => ({ delayMs, runs, why });
  const s = (id, ...uses) => ({ id, name: id, on: false, uses });
  const sirens = [s("Now", use(0, true)), s("Later", use(60000, true)), s("Hours", use(0, false, "outside the set hours")), s("Either", use(0, false, "x"), use(3000, true)), s("Hours2", use(0, false, "outside the set hours"))];
  for (const sec of [0, 5]) { h.t = T0 + sec * 1000; h.inc.update([alarm({ phase: "triggered", since: T0, hits: [m], zones: [m], sirens })]); }
  h.inc.update([alarm({ on: false, sirens })]);
  h.t += DISARMED_MS; h.inc.update([alarm({ on: false })]);
  const fact = buildIncidentEmail(h.finished[0].i).report.facts.find(f => f[0] === "Sirens")[1];
  assert.strictEqual(fact, "Now and Either set to sound, but did not report it. Later not sounded: the alarm ended before the set delay. Hours and Hours2 not sounded: outside the set hours");
}

// A partly armed alarm: its disarmed zones are named, and what they detect, before and during, is shown but never the cause.
{
  const h = setup(), person = hit("Room", "cam", "person", T0), off = (...hits) => hits.map(z => ({ ...z, disarmed: true }));
  const a = o => alarm({ leadMs: 5 * 60000, disarmedZones: ["Garage", "Shed"], zoneOn: z => z === "Room", ...o });
  const go = (...others) => a({ phase: "triggered", since: T0, hits: [person], zones: [person], others: off(...others) });
  const old = hit("Shed", "shed", "door", T0 - 7200000), walk = hit("Garage", "pir", "motion", T0 - 600000);
  const at = (s, row) => { h.t = T0 + s * 1000; h.inc.update([row]); };
  at(-600, a({ others: off(old, walk) }));                   // ten minutes before: too early
  at(-590, a({ others: off(old) }));
  const pir = s => hit("Garage", "pir", "motion", T0 + s * 1000), screen = s => hit("Garage", "screen", "door", T0 + s * 1000);
  at(-120, a({ others: off(old, pir(-120)) }));
  at(-110, a({ others: off(old) }));
  at(-90, a({ others: off(old, pir(-90)) }));                // the same sensor again within a minute: one line
  at(-80, a({ others: off(old) }));
  at(-10, a({ others: off(old, screen(-10)) }));
  h.detecting = { cam: true };
  at(1, go(old, screen(-10)));
  at(20, go(old));
  at(30, go(old, hit("Garage", "car", "vehicle", T0 + 30000)));
  h.detecting.cam = false;
  at(40, a({ others: off(old) }));
  h.asked.forEach((x, i) => h.inc.addPicture(x.id, x.event, { name: x.cams[0], at: T0 + i, media_id: `m${i}` }));
  at(41 + QUIET_MS / 1000, a({ others: off(old) }));
  const mail = buildIncidentEmail(h.finished[0].i, { locale: "en" });
  assert(mail.subject.includes("cam") && !mail.subject.includes("screen"), mail.subject);
  assert.deepStrictEqual(mail.report.facts.slice(0, 3), [["Set off by", "cam"], ["Partly armed", "Garage and Shed were disarmed"], ["Zone", "Room"]]);
  const rows = mail.report.rows.filter(r => r.soft);
  assert.deepStrictEqual(rows.map(r => [r.head, r.detail.split("\n").length, r.pictures.length]), [["Also in Garage, which was disarmed", 2, 1], ["Also in Garage, which was disarmed", 1, 1]]);
  assert(/^2:12:00.AM to 2:12:40.AM: Motion detected, pir, 2 times\n2:13:50.AM to 2:14:20.AM: screen opened$/.test(rows[0].detail), rows[0].detail);
  assert(!mail.text.includes("shed"), "a door left open is not news");
  assert(mail.report.main.name === "camera.Room" && h.asked[0].cams[0] === "camera.Room", "the armed zone comes first");
  const failed = buildIncidentEmail(h.finished[0].i, { pdf: "failed" });
  assert(!mail.html.includes("could not be attached") && failed.html.includes("could not be attached") && failed.text.includes("could not be attached"));
}

// How long before the alarm its other zones count: one minute unless set, and 0 for nothing that ended before it.
for (const [leadMs, seen] of [[undefined, ["b", "c"]], [0, ["c"]], [120000, ["a", "b", "c"]]]) {
  const h = setup(), cam = hit("Room", "cam", "person", T0), off = (id, s) => ({ ...hit("Yard", id, "motion", T0 + s * 1000), disarmed: true });
  const at = (s, others, o = {}) => { h.t = T0 + s * 1000; h.inc.update([alarm({ leadMs, others, ...o })]); }, on = { phase: "triggered", since: T0, hits: [cam], zones: [cam] };
  at(-100, [off("a", -100)]); at(-90, []);
  at(-40, [off("b", -40)]); at(-30, []);
  at(0, [], on); at(10, [off("c", 10)], on); at(20, [], { on: false }); at(20 + DISARMED_MS / 1000, [], { on: false });
  assert.deepStrictEqual(h.finished[0].i.aside.map(o => o.entity), seen);
}

// Five cameras in one area firing on and off for five minutes: few entries, every camera in the first one, no flood of pictures.
{
  const h = setup(), detected = {}, cams = [1, 2, 3, 4, 5].map(n => `cam${n}`);
  h.detecting = detected;
  const row = (s, o = {}) => {
    const on = cams.filter((c, i) => (detected[c] = s < 300 && (s + i * 2) % 26 < 12));   // 12 s on, 14 s off, each a little later
    const hits = on.map(c => hit(`Zone ${c}`, c, "person", h.t));
    return alarm({ phase: on.length ? "triggered" : null, since: h.t, hits, zones: hits, camerasOf: (z, sensor) => [`camera.${sensor}`], areaOf: () => "Asphalt", zoneOn: () => true, ...o });
  };
  for (let s = 0; s <= 300 + QUIET_MS / 1000; s++) { h.t = T0 + s * 1000; h.inc.update([row(s)]); }
  const i = h.finished[0].i, first = h.asked.filter(a => a.at < T0 + 20000).flatMap(a => a.cams);
  assert.strictEqual(new Set(first).size, 5, "a picture from each camera");
  assert(h.asked.length <= 5 * 2 * 6, `${h.asked.length} pictures`);
  h.asked.forEach((a, k) => i.pictures.push({ event: a.event, name: a.cams[0], at: a.at, media_id: `m${k}.jpg`, bytes: 400000 }));
  const mail = buildIncidentEmail(i, { locale: "en", maxBytes: 5e6 }), rows = mail.report.rows.filter(r => /detected/.test(r.head));
  assert(rows.length <= 7, `${rows.length} entries`);
  assert.strictEqual(rows[0].detail.split("\n").filter(l => /cam\d/.test(l)).length, 6, rows[0].detail);   // the zones, then one line each
  assert.strictEqual(mail.pictures.length, 12);
  assert.strictEqual(new Set(mail.pictures.slice(0, 5).map(p => p.name)).size, 5);
  assert.strictEqual(mail.report.rows.flatMap(r => r.pictures).length + 1, i.pictures.length, "the PDF has them all");
  assert(mail.text.includes(`This email shows 12 of ${i.pictures.length} pictures. The attached PDF has them all.`));
  const linked = buildIncidentEmail(i, { pdf: "link", link: "https://ha.example/overwatch-report/1/report" });
  const none = buildIncidentEmail(i, { test: true, pdf: "test_no_link", linkNote: "There is no link, because." });
  assert(none.html.includes("There is no link, because.") && none.text.includes("The attached PDF has them all. There is no link, because.") && !none.html.includes("Open the full report"));
  assert(linked.html.includes('href="https://ha.example/overwatch-report/1/report"') && linked.text.includes("https://ha.example/") && linked.text.includes("sign in"));
}

// A sensor stuck on for six hours, and one that never stops flapping: both stay limited.
for (const stuck of [true, false]) {
  const h = setup();
  for (let s = 0; s < 21600; s += 15) {
    h.t = T0 + s * 1000;
    const on = stuck || s % 30 === 0, m = hit("Path", "pir", "motion", h.t);
    h.detecting = { pir: on };
    h.inc.update([alarm({ phase: on ? "triggered" : null, since: h.t, hits: on ? [m] : [], zones: on ? [m] : [], zoneOn: () => true })]);
  }
  assert(h.asked.length <= MAX_PICTURES && h.inc.current().events.length <= 1000, `${h.asked.length}`);
}

// Disarmed while the door is still open: the door is the cause, not also something from a disarmed zone.
{
  const h = setup(), door = hit("Garage", "door", "door", T0);
  h.inc.update([alarm({ phase: "triggered", since: T0, hits: [door], zones: [door] })]);
  h.t += 5000; h.inc.update([alarm({ on: false, others: [door] })]);
  h.t += 1000; h.inc.update([alarm({ on: false, others: [{ ...door, disarmed: true }] })]);
  h.t += DISARMED_MS; h.inc.update([alarm({ on: false, others: [{ ...door, disarmed: true }] })]);
  assert.deepStrictEqual(h.finished[0].i.aside, []);
}

// The PDF: many rows, letters beyond Latin, a picture and one that cannot be read.
(async () => {
  const fs = require("fs"), os = require("os");
  const { incidentPdf } = require(path.join(core, "incident-pdf"));
  const icon = path.join(__dirname, "..", "ha-overwatch", "icon.png");
  const bad = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ow-pdf-")), "bad.jpg");
  fs.writeFileSync(bad, "not a picture");
  const events = Array.from({ length: 60 }, (_, k) => ({ id: k + 1, kind: k === 1 ? "triggered" : "detected", at: T0 + k * 61000, type: "motion", name: k === 1 ? "Noc" : "Čidlo Ω Датчик", zone: "Zahrada", alarm: "n" }));
  const picture = (event, file) => ({ event, file, name: "Kamera", at: T0, media_id: "media-source://x/a.png", bytes: 10 });
  const mail = buildIncidentEmail({ id: "1", started: T0, triggeredAt: T0, endedAt: T0, alarms: { n: { name: "Noc", triggered: true, on: false } }, events, pictures: [picture(1, icon), picture(2, bad), picture(3, icon)], open: ["Vrata"] }, { locale: "cs" });
  // The add-on image's Node knows only Unicode text: "ascii" and the like throw.
  const Full = globalThis.TextDecoder;
  globalThis.TextDecoder = class extends Full {
    constructor(label = "utf-8", o) {
      if (!/^utf-?(8|16)/i.test(label)) throw new RangeError(`The "${label}" encoding is not supported`);
      super(label, o);
    }
  };
  const pdf = await incidentPdf(mail.report);
  globalThis.TextDecoder = Full;
  assert(pdf.subarray(0, 5).toString() === "%PDF-" && pdf.length > 10000);
  assert((pdf.toString("latin1").match(/\/Type \/Page\b/g) || []).length > 1, "runs on to more pages");
  if (process.env.OW_PDF_OUT) fs.writeFileSync(process.env.OW_PDF_OUT, pdf);
  console.log("Incident report tests passed");
})().catch(e => { console.error(e); process.exit(1); });
