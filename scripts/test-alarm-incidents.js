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
    takePictures: (id, event, cams) => h.asked.push({ id, event, cams }),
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
// The PDF: many rows, letters beyond Latin, a picture and one that cannot be read.
(async () => {
  const fs = require("fs"), os = require("os");
  const { incidentPdf } = require(path.join(core, "incident-pdf"));
  const icon = path.join(__dirname, "..", "ha-overwatch", "icon.png");
  const bad = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ow-pdf-")), "bad.jpg");
  fs.writeFileSync(bad, "not a picture");
  const events = Array.from({ length: 60 }, (_, k) => ({ id: k + 1, kind: k === 1 ? "triggered" : "detected", at: T0 + k * 1000, type: "motion", name: k === 1 ? "Noc" : "Čidlo Ω Датчик", zone: "Zahrada", alarm: "n" }));
  const picture = (event, file) => ({ event, file, name: "Kamera", at: T0, media_id: "media-source://x/a.png", bytes: 10 });
  const mail = buildIncidentEmail({ id: "1", started: T0, triggeredAt: T0, endedAt: T0, alarms: { n: { name: "Noc", triggered: true, on: false } }, events, pictures: [picture(1, icon), picture(2, bad), picture(3, icon)], open: ["Vrata"] }, { locale: "cs" });
  const pdf = await incidentPdf(mail.report);
  assert(pdf.subarray(0, 5).toString() === "%PDF-" && pdf.length > 10000);
  assert((pdf.toString("latin1").match(/\/Type \/Page\b/g) || []).length > 1, "runs on to more pages");
  if (process.env.OW_PDF_OUT) fs.writeFileSync(process.env.OW_PDF_OUT, pdf);
  console.log("Incident report tests passed");
})().catch(e => { console.error(e); process.exit(1); });
