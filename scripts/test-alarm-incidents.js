// Tests for incident reports: recording (alarm-incidents.js) and the email (incident-email.js).
// Run: node scripts/test-alarm-incidents.js
"use strict";
const assert = require("assert");
const path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { createAlarmIncidents, QUIET_MS, DISARMED_MS, PART_MS, MAX_PICTURES } = require(path.join(core, "alarm-incidents"));
const { buildIncidentEmail, plain } = require(path.join(core, "incident-email"));
const { firstPicture } = require(path.join(core, "first-picture"));

const T0 = Date.parse("2026-03-14T02:14:00Z");
function setup(saved = null) {
  const h = { t: T0, finished: [], discarded: [], asked: [], saved };
  h.inc = createAlarmIncidents({
    load: () => h.saved, save: d => { h.saved = JSON.parse(JSON.stringify(d)); }, log() {}, now: () => h.t,
    takePictures: (id, event, cams, { at, cause }) => h.asked.push({ id, event, cams, at: h.t, since: at, cause }),
    isDetecting: id => h.detecting?.[id] ?? null,
    changedAt: id => h.changed?.[id] ?? null, deletePicture: p => (h.deleted ||= []).push(p),
    finish: (i, part) => h.finished.push({ i, part }), discard: id => h.discarded.push(id),
  });
  return h;
}
const hit = (zone, entity, type, at) => ({ zone_raw_id: zone, zone_name: zone, matches: [{ entity_id: entity, type, name: entity, last_changed: new Date(at).toISOString() }] });
const alarm = (o = {}) => ({ id: "n", name: "Night", on: true, phase: null, since: null, ends_at: null, armedAt: T0 - 3600000, hits: [], zones: [], camerasOf: z => [`camera.${z}`], sirens: [], ...o });
// A line of the timeline: "2:14:00 Motion detected in Path (zone on) | pir".
const line = r => [`${r.time} ${plain(r.head)}`, ...(r.devices ? [r.devices.replace(/\n/g, ", ")] : [])].join(" | ");
const kinds = i => i.events.map(e => e.kind);

// Entry delay, trigger, siren, disarm: one full report.
{
  const h = setup(), door = hit("Garage", "door", "door", T0), siren = on => [{ id: "s", name: "Siren", on }];
  h.inc.update([alarm({ phase: "pending", since: T0, ends_at: T0 + 30000, hits: [door], zones: [door], sirens: siren(false) })]);
  h.t += 30000;
  h.inc.update([alarm({ phase: "triggered", since: h.t, zones: [door], sirens: siren(false) })]);
  h.t += 2000;
  h.inc.update([alarm({ phase: "triggered", since: h.t, zones: [door], sirens: siren(true) })]);
  assert.deepStrictEqual(h.asked.map(a => (a.at - T0) / 1000), [30], "the door's picture, a little after it opened");
  h.inc.addPicture(h.asked[0].id, h.asked[0].event, { name: "Garage camera", at: h.t, media_id: "media-source://x/a.jpg" });
  h.t += 60000;
  h.inc.update([alarm({ on: false, sirens: siren(false) })]);
  assert.strictEqual(h.finished.length, 0);
  h.t += DISARMED_MS;
  h.inc.update([alarm({ on: false })]);
  assert.strictEqual(h.finished.length, 1);
  assert.strictEqual(h.inc.open().length, 0);
  const { i, part } = h.finished[0];
  assert.strictEqual(part, false);
  assert.deepStrictEqual(kinds(i), ["armed", "detected", "triggered", "siren_on", "disarmed", "siren_off"]);
  assert.strictEqual(i.events[1].delay_s, 30);
  i.events.find(e => e.kind === "disarmed").by = "by <Sam> on Tablet";
  i.open = ["Side <door>"];
  const m = buildIncidentEmail(i, { timeZone: "UTC", locale: "en-AU" });
  assert(/^Alarm Report: Night, 2:14am 14 Mar$/.test(m.subject), m.subject);
  assert(!/went off|set off/i.test(m.text), m.text);
  assert.deepStrictEqual(m.report.facts.map(f => f[0]), ["Severity", "Triggered by", "Why it counts", "Alarm status", "Now", "Triggered for", "Sirens"]);
  assert(m.html.includes("Side &#60;door&#62;") && m.html.includes("by &#60;Sam&#62;") && !m.html.includes("<Sam>"), "names are escaped");
  assert(m.text.includes("Still open when this was sent: Side <door>") && m.text.includes("Why it counts: The Garage zone was on, and Door is set to Trigger this alarm. The entry delay of 30 seconds ended") && m.text.includes("Siren sounded") && m.text.includes("1 min 2 s"));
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
  assert.strictEqual(h.inc.open().length, 0);
}

// Clears and goes off again within the quiet time: one incident, and every detection has its line. Two alarms share it.
{
  const h = setup(), m = s => hit("Path", "pir", "motion", T0 + s * 1000), go = x => ({ phase: "triggered", since: h.t, hits: [x], zones: [x], zoneOn: () => true });
  const both = o => [alarm(o), alarm({ id: "a", name: "Away", ...o })], off = { zoneOn: () => true };
  h.detecting = { pir: true };
  h.inc.update(both(go(m(0))));
  h.t += 5000; h.detecting.pir = false; h.inc.update(both(off));
  h.t += 2000; h.detecting.pir = true; h.inc.update(both(go(m(7))));
  h.t += 8000; h.detecting.pir = false; h.changed = { pir: h.t - 300 }; h.inc.update(both(off));
  h.t += QUIET_MS - 1000; h.inc.update([alarm()]);
  assert.strictEqual(h.finished.length, 0);
  h.t += 1000; h.inc.update([alarm()]);
  assert.strictEqual(h.finished.length, 1);
  assert.strictEqual(h.finished[0].i.events.findLast(e => e.kind === "stopped").at, T0 + 14700, "the time the sensor gave");
  const mail = buildIncidentEmail(h.finished[0].i, { locale: "en-GB" });
  assert(mail.subject.startsWith("Alarm Report: Night and Away, "), mail.subject);
  assert(mail.text.includes("Not disarmed") && /Triggered the alarm: Motion in Path\n.*\n.*Triggered the Night and Away alarms\n.*Triggered 1 more time: 2:14:07/.test(mail.text), mail.text);
  assert.deepStrictEqual(mail.report.rows.slice(1).map(line), [
    "2:14:00 Motion detected in Path (zone on) | pir", "2:14:00 Night and Away alarms triggered", "2:14:05 Night and Away alarms cleared - no motion detected",
    "2:14:07 Motion detected again in Path (zone on) | pir", "2:14:07 Night and Away alarms triggered", "2:14:15 Night and Away alarms cleared - no motion detected",
  ]);
}

// An alarm that stays triggered does not hold back one that goes off later, also when it goes off again after a restart.
{
  let h = setup();
  const at = min => T0 + min * 60000, inside = hit("Cellar", "presence", "motion", T0);
  const stuck = () => alarm({ id: "c", name: "Cellar", phase: "triggered", since: T0, hits: [inside], zones: [inside], get sirens() { return []; } });
  const later = min => { const x = hit("Path", "pir", "motion", at(min)); return alarm({ phase: "triggered", since: at(min), hits: [x], zones: [x] }); };
  h.detecting = { pir: false, presence: true };
  h.inc.update([alarm(), stuck()]);
  for (const min of [6, 48]) {
    h.t = at(min); h.inc.update([later(min), stuck()]);
    assert.strictEqual(h.inc.open().length, 2);
    h.inc.addPicture(h.asked.at(-1).id, h.asked.at(-1).event, { name: "Path camera", at: h.t, media_id: "media-source://x/p.jpg" });
    h = Object.assign(setup(h.saved), { t: h.t + 10000, finished: h.finished, detecting: h.detecting, asked: h.asked });
    h.inc.update([alarm(), stuck()]);
    h.t += QUIET_MS; h.inc.update([alarm(), stuck()]);
  }
  assert.deepStrictEqual(h.finished.map(f => [Object.values(f.i.alarms).map(a => a.name).join(), f.part]), [["Night", false], ["Cellar", true], ["Night", false]]);
  for (const f of [h.finished[0], h.finished[2]]) {
    assert.deepStrictEqual(kinds(f.i), ["armed", "detected", "triggered", "stopped", "cleared"]);
    assert.strictEqual(f.i.pictures.length, 1);
  }
  h.inc.update([alarm(), alarm({ id: "c", name: "Cellar", on: false })]);
  h.t += DISARMED_MS; h.inc.update([alarm(), alarm({ id: "c", name: "Cellar", on: false })]);
  assert(!h.finished.at(-1).part && h.finished.at(-1).i.alarms.c && h.inc.open().length === 0);
}

// The same when they went off together at first: the one that cleared starts an incident of its own the next time.
// An incident saved by an older version goes on.
{
  let h = setup(), x = hit("Path", "pir", "motion", T0), y = hit("Cellar", "presence", "motion", T0);
  const on = { phase: "triggered", since: T0 }, stuck = alarm({ id: "c", name: "Cellar", ...on, hits: [y], zones: [y] });
  h.inc.update([alarm({ ...on, hits: [x], zones: [x] }), stuck]);
  assert.strictEqual(h.inc.open().length, 1);
  h = Object.assign(setup({ current: h.saved.incidents[0] }), { t: T0 + 5000 });
  h.inc.update([alarm(), stuck]);
  h.t += QUIET_MS; h.inc.update([alarm(), stuck]);
  x = hit("Path", "pir", "motion", h.t);
  h.inc.update([alarm({ phase: "triggered", since: h.t, hits: [x], zones: [x] }), stuck]);
  assert.strictEqual(h.inc.open().length, 2);
  assert.strictEqual(h.inc.open()[0].events.filter(e => e.kind === "triggered").length, 2);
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
  assert(buildIncidentEmail({ ...h.finished[0].i, asOf: h.t }, { part: true, locale: "en" }).subject.includes("(still active)"));
  for (let k = 0; k < 80; k++) { h.t += 40000; h.inc.update([going(hit("Path", `pir${k}`, "motion", h.t))]); }
  assert(h.inc.open()[0].asked <= MAX_PICTURES);
  h.inc.update([alarm({ on: false })]);
  h.t += DISARMED_MS;
  h.inc.update([alarm({ on: false })]);
  assert.deepStrictEqual(h.finished.map(f => f.part), [true, false]);
  const long = buildIncidentEmail(h.finished[1].i, { locale: "en" }).report;
  assert(long.rows.length > 60 && long.blocks.length === 2, `${long.rows.length} ${long.blocks.length} ${long.blocks.map(b => b.time)}`);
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

// Someone stays, then leaves: a picture at the start, one a minute, and one from before the sensor said they had left. The
// others are only held for a moment. A door gets its picture a little later, unless someone was seen by then.
{
  const h = setup();
  const person = hit("Room", "Room Person detected", "person", T0), go = (...more) => alarm({ phase: "triggered", since: T0, hits: [person, ...more], zones: [person], zoneOn: () => true });
  const answer = () => { for (; h.next < h.asked.length; h.next++) { const a = h.asked[h.next]; h.inc.addPicture(a.id, a.event, { entity_id: a.cams[0], name: "Room", at: a.at, media_id: `m${h.next}.jpg`, bytes: 1 }); } };
  h.next = 0;
  h.detecting = { "Room Person detected": true, door: true };
  for (let s = 0; s <= 170; s += 2) { h.t = T0 + s * 1000; h.inc.update([go(...(s >= 90 ? [hit("Room", "door", "door", T0 + 90000)] : []))]); answer(); }
  h.detecting["Room Person detected"] = h.detecting.door = false; h.t = T0 + 172000;
  h.inc.update([alarm({ zoneOn: () => true })]);
  h.t += QUIET_MS; h.inc.update([alarm()]);
  const i = h.finished[0].i, at = i.pictures.map(p => (p.at - T0) / 1000).sort((a, b) => a - b);
  assert(at.length === 4 && at[0] === 0 && at[1] >= 52 && at[1] <= 60 && at[2] === 94 && at[3] >= 140 && at[3] <= 164, `${at}`);   // the second minute has the door's
  assert.strictEqual(h.deleted.length + i.pictures.length, h.asked.length, "the held ones are deleted");
  const mail = buildIncidentEmail(i, { locale: "en-GB" });
  assert.deepStrictEqual(mail.report.rows.map(line), [
    "1:14:00 Night alarm armed", "2:14:00 Person detected in Room (zone on) | Room Person", "2:14:00 Night alarm triggered", "2:14:54 Camera picture of Room",
    "2:15:30 Door opened in Room (zone on) | door", "2:16:38 Camera picture of Room", "2:16:52 Door closed in Room (zone on) | door", "2:16:52 Night alarm cleared - no person detected",
  ]);
  assert.strictEqual(mail.report.main.at, T0);
  assert.strictEqual(mail.report.rows.flatMap(r => r.pictures).length, 4);
  assert.strictEqual(mail.report.rows[1].pictures[0].at, T0, "the main picture is in the timeline too, where it belongs");
}

// The other cameras nearby: one picture each when the alarm goes off, in a row of their own, and never again. One that
// detects something a moment later still takes its own.
{
  const h = setup(), yard = hit("Yard", "Yard Animal", "animal", T0), side = hit("Side", "Side Person", "person", T0 + 3000), asked = [];
  const go = (hits, o = {}) => h.inc.update([alarm({ phase: hits.length ? "triggered" : null, since: h.t, hits, zones: hits, around: (zones, seen) => { asked.push([zones, seen]); return ["camera.Side", "camera.Gate"]; }, ...o })]);
  go([yard]);
  assert.deepStrictEqual(asked, [[["Yard"], ["camera.Yard"]]]);
  assert.deepStrictEqual(h.asked.map(a => a.cams), [["camera.Yard"], ["camera.Side", "camera.Gate"]], "what set it off comes first");
  h.t += 3000; go([yard, side]);
  assert.deepStrictEqual(h.asked.at(-1).cams, ["camera.Side"], "its own detection is not held back");
  const around = h.asked[1];
  h.inc.addPicture(h.asked[0].id, h.asked[0].event, { entity_id: "camera.Yard", name: "Yard", at: T0 + 300 });
  h.inc.addPicture(around.id, around.event, { entity_id: "camera.Side", name: "Side", at: T0 + 200, small: true });
  h.inc.addPicture(around.id, around.event, { entity_id: "camera.Side", name: "Side", at: T0 + 400 });
  h.inc.addPicture(around.id, around.event, { entity_id: "camera.Gate", name: "Gate", at: T0 + 9000 });
  h.t += 20000; h.inc.update([alarm()]); h.t += 20000; go([yard]);
  assert.strictEqual(asked.length, 1, "not when it goes off again");
  h.t += 1000; h.inc.update([alarm({ on: false })]); h.t += DISARMED_MS; h.inc.update([alarm({ on: false })]);
  const { report, html } = buildIncidentEmail(h.finished[0].i, { locale: "en-GB" });
  const at = report.rows.findIndex(r => r.small), row = report.rows[at];
  assert.strictEqual(line(row), "2:14:00 Other cameras at the time");
  assert.strictEqual(line(report.rows[at - 1]), "2:14:00 Night alarm triggered");
  assert.deepStrictEqual(row.pictures.map(p => p.caption), ["Side", "Gate, 2:14:09"], "a late one says so");
  assert.strictEqual(report.main.name, "Yard");
  assert.strictEqual((html.match(/width="25%"/g) || []).length, 4);
  assert(html.includes(">Nearby<"));

  // None wanted, or none answered: no line.
  const none = setup();
  none.inc.update([alarm({ phase: "triggered", since: T0, hits: [yard], zones: [yard], around: () => ["camera.Gate"] })]);
  none.inc.addPicture(none.asked[1].id, none.asked[1].event, null, "camera.Gate");
  none.inc.update([alarm({ on: false })]); none.t += DISARMED_MS; none.inc.update([alarm({ on: false })]);
  assert(!buildIncidentEmail(none.finished[0].i).report.rows.some(r => r.small));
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
  assert.strictEqual(fact, "Now and Either activated, not confirmed. Later not sounded: the alarm ended before the set delay. Hours and Hours2 not sounded: outside the set hours");
}

// A partly armed alarm: everything its disarmed zones detect has its own line and time, also between and after what set it
// off, and never counts as the cause.
{
  const h = setup(), off = (...hits) => hits.map(z => ({ ...z, disarmed: true })), H = {
    "Garage door": ["Garage", "door", [[-10, 18], [20, 54]]], "Garage Person detected": ["Garage", "person", [[-6, 8], [9, 25], [26, 61], [90, 100]]],
    "Shed door": ["Shed", "door", [[-7200, 9999]]], "Garage Motion": ["Garage", "motion", [[-600, -590]]], "Room Person detected": ["Room", "person", [[0, 22], [42, 62]]],
  };
  h.detecting = {}; h.changed = {};
  const now = { };
  for (let s = -601; s <= 62 + QUIET_MS / 1000 + 1; s++) {
    h.t = T0 + s * 1000;
    const hits = [];
    for (const [id, [zone, type, times]] of Object.entries(H)) {
      const on = times.find(([a, b]) => s >= a && s < b);
      if (!!on !== now[id]) h.changed[id] = h.t;
      now[id] = h.detecting[id] = !!on;
      if (on) hits.push(hit(zone, id, type, T0 + on[0] * 1000));
    }
    const room = hits.filter(z => z.zone_name === "Room"), rest = hits.filter(z => z.zone_name !== "Room");
    h.inc.update([alarm({ disarmedZones: ["Garage", "Shed"], zoneOn: z => z === "Room", phase: room.length ? "triggered" : null, since: h.t, hits: room, zones: room, others: off(...rest) })]);
  }
  const mail = buildIncidentEmail(h.finished[0].i, { locale: "en-GB" });
  assert.deepStrictEqual(mail.report.facts.slice(0, 4).map(f => [f[0], plain(f[1])]), [
    ["Severity", "A Partial alarm was triggered"], ["Triggered by", "Person in Room at 2:14:00, seen by Room Person"], ["Why it counts", "The Room zone was on, and Person is set to Trigger this alarm"], ["Alarm status", "Partial, with Garage and Shed off. Armed since 1:14"]]);
  assert.deepStrictEqual(mail.report.blocks.map(b => [b.mark.word, b.time, plain(b.head)]), [
    ["Led up to it", "2:13:50, closed 2:14:54", "Door opened in Garage"], ["Led up to it", "2:13:54 to 2:15:40", "Person in Garage"], ["Triggered the alarm", "2:14:00 to 2:15:02", "Person in Room"]], "one block for each visit, without lines for what cleared");
  assert.deepStrictEqual(mail.report.rows.map(line), [
    "1:14:00 Night alarm armed",
    "2:13:50 Door opened in Garage (zone off) | Garage door", "2:13:54 Person detected in Garage (zone off) | Garage Person",
    "2:14:00 Person detected in Room (zone on) | Room Person", "2:14:00 Night alarm triggered",
    "2:14:09 Person detected again in Garage (zone off) | Garage Person", "2:14:18 Door closed in Garage (zone off) | Garage door", "2:14:20 Door opened in Garage (zone off) | Garage door",
    "2:14:22 Night alarm cleared - no person detected", "2:14:26 Person detected again in Garage (zone off) | Garage Person",
    "2:14:42 Person detected in Room (zone on) | Room Person", "2:14:42 Night alarm triggered", "2:14:54 Door closed in Garage (zone off) | Garage door",
    "2:15:01 Person cleared in Garage (zone off) | Garage Person", "2:15:02 Night alarm cleared - no person detected",
    "2:15:30 Person detected in Garage (zone off) | Garage Person", "2:15:40 Person cleared in Garage (zone off) | Garage Person",
  ]);
  assert.deepStrictEqual([1, 3, 4, 6, 8].map(k => mail.report.rows[k].tone), ["bad_soft", "bad", "alarm", "good_soft", "good"]);
  assert(h.asked[0].cause && h.asked[0].since === T0 && !h.asked.find(a => a.cams[0] === "camera.Garage").cause);
  assert.strictEqual(h.asked[0].cams[0], "camera.Room", "the armed zone comes first");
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
  const kept = h.asked.filter(a => a.event !== "held");
  assert(kept.length <= 5 * 12, `${kept.length} pictures`);
  kept.forEach((a, k) => i.pictures.push({ event: a.event, name: a.cams[0], at: a.at, media_id: `m${k}.jpg`, bytes: 400000 }));
  const mail = buildIncidentEmail(i, { locale: "en", maxBytes: 5e6 }), rows = mail.report.rows.filter(r => /detected/.test(r.head));
  assert(rows.length <= 45, `${rows.length} lines`);
  assert(rows.some(r => r.devices.split("\n").length === 5 && /^Person detected in Zone cam\d(, Zone cam\d){3} and Zone cam\d \(zone on\)$/.test(plain(r.head))), line(rows[0]));
  assert(mail.pictures.length >= 3 && mail.pictures.length <= 4, `${mail.pictures.length}`);
  assert.strictEqual(mail.report.rows.flatMap(r => r.pictures).length, i.pictures.length, "the PDF has them all");
  assert.strictEqual(mail.report.blocks.length, 1);
  assert(mail.text.includes("Every single detection and all pictures are in the attached PDF."));
  const linked = buildIncidentEmail(i, { pdf: "link", link: "https://ha.example/overwatch-report/1/report" });
  const none = buildIncidentEmail(i, { test: true, pdf: "test_no_link", linkNote: "There is no link, because." });
  assert(none.html.includes("There is no link, because.") && none.text.includes("There is no link, because.") && !none.html.includes("Open the full report"));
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
  assert(h.asked.filter(a => a.event !== "held").length <= MAX_PICTURES && h.asked.length < 1500 && h.inc.open()[0].events.length <= 1000, `${h.asked.length}`);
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

// Motion in a disarmed zone that goes on and off all the time: one picture a minute at most, and none held.
{
  const h = setup(), cam = hit("Room", "cam", "person", T0);
  h.detecting = { cam: true };
  for (let s = 0; s < 180; s += 2) {
    h.t = T0 + s * 1000;
    h.detecting.radar = s % 8 < 4;
    const others = h.detecting.radar ? [{ ...hit("Yard", "radar", "motion", h.t), disarmed: true }] : [];
    h.inc.update([alarm({ phase: "triggered", since: T0, hits: [cam], zones: [cam], others })]);
  }
  assert.strictEqual(h.asked.filter(a => a.cams[0] === "camera.Yard").length, 3);
}

// The first picture: asked for again when it fails, from the live video too when it is slow or small, and all of them kept.
async function testFirstPicture() {
  const after = (ms, p) => () => new Promise((ok, no) => setTimeout(() => (p instanceof Error ? no(p) : ok(p)), ms));
  const run = async (tries, video) => { const calls = []; let n = 0; const got = await firstPicture({ slowMs: 30, againMs: 5, log() {}, add: p => { calls.push(p.n); return p; }, now: () => tries[n++](), sharp: video }); return [calls, got.length, n]; };
  const small = { n: "small", small: true }, full = { n: "full" }, live = { n: "live" }, bad = new Error("429");
  assert.deepStrictEqual(await run([after(1, full)], after(1, live)), [["full"], 1, 1]);
  assert.deepStrictEqual(await run([after(1, small)], after(1, live)), [["small", "live"], 2, 1]);
  assert.deepStrictEqual(await run([after(1, bad), after(1, full)], after(1, live)), [["full"], 1, 2]);
  assert.deepStrictEqual(await run([after(80, full)], after(1, live)), [["live", "full"], 2, 1], "a slow one does not hold up the other");
  assert.deepStrictEqual(await run([after(1, bad), after(1, bad)], after(1, bad)), [[], 0, 2]);
  // A small picture when nothing comes: used only when nothing better does. A camera that fails late is not asked again.
  const low = async (now, video, tiny) => { const dropped = []; let n = 0; const got = await firstPicture({ slowMs: 30, againMs: 5, lowMs: 60, lateMs: 100, log() {}, add: p => p, drop: p => dropped.push(p.n), now: () => { n++; return now(); }, sharp: video, low: tiny }); return [got.map(p => p.n), dropped, n]; };
  const tiny = { n: "tiny" };
  assert.deepStrictEqual(await low(after(1, full), after(1, live), after(1, tiny)), [["full"], [], 1], "not asked for when there is a picture");
  assert.deepStrictEqual(await low(after(160, full), after(1, bad), after(1, tiny)), [["full"], ["tiny"], 1]);
  assert.deepStrictEqual(await low(after(160, bad), after(1, bad), after(1, tiny)), [["tiny"], [], 1], "too late to ask again");
  assert.deepStrictEqual(await low(after(1, bad), after(1, bad), after(1, tiny)), [["tiny"], [], 2]);
  assert.deepStrictEqual(await low(after(1, bad), after(1, bad), after(1, null)), [[], [], 2], "it has no small stream");
}

// The PDF: many rows, letters beyond Latin, a picture and one that cannot be read.
(async () => {
  await testFirstPicture();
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
