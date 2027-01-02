// Tests for the problems in the Daily Report (server-modules/core/report-problems.js and app-health.js, D-103).
// Run: node scripts/test-report-problems.js
"use strict";
const path = require("path");
const assert = require("assert");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { createAppHealth } = require(path.join(core, "app-health"));
const { collectProblems } = require(path.join(core, "report-problems"));

const MIN = 60000, DAY = 86400000, T0 = Date.parse("2026-12-25T00:00:00Z");
let t = T0, saved = null;
const make = () => createAppHealth({ load: () => saved && JSON.parse(saved), save: d => { saved = JSON.stringify(d); }, now: () => t });
const base = { alarms: [], missed: [], automations: [], unloaded: [], health: { off: [], away: [], notes: [], cameras: {} },
  time: ms => new Date(ms).toISOString().slice(11, 16), nameOf: id => id, nameOfTarget: x => x, known: () => true, broken: () => false, cameraName: id => id };
const collect = o => collectProblems({ ...base, ...o });
const titles = o => collect(o).map(p => p.title);

assert.deepStrictEqual(collect({}), [], "nothing wrong, nothing to tell");

/* Overwatch itself */
let h = make();
h.started();
h.disconnected(); t += 20000; h.connected();                                  // one short loss
h.disconnected(); h.haStarting(); t += 4 * MIN; h.connected();                // Home Assistant restarted
h.tick(); t += 6 * MIN; h = make(); h.started();                              // an update of Overwatch
for (let i = 0; i < 100; i++) h.camera("camera.good", i < 5 ? "timeout" : "");
assert.deepStrictEqual(titles({ health: h.since(t - DAY) }), [], "what is normal is not a problem");

h.disconnected(); h.disconnected(); t += 2 * MIN; h.connected();
h.disconnected(); h.haStarting(); t += 30 * MIN; h.connected();
h.tick(); t += 50 * MIN; h = make(); h.started();
h.note("crash", "server", { error: "boom" });
for (let i = 0; i < 40; i++) h.camera("camera.bad", i % 2 ? "timeout" : "");
h.camera("camera.report", "", true); h.camera("camera.report", "timeout", true); h.camera("camera.report", "timeout", true);
h.camera("camera.down", "x", true); h.camera("camera.down", "x", true);
const app = collect({ health: h.since(t - DAY), cameraName: id => (id === "camera.down" ? null : id) });
assert.deepStrictEqual(app.map(p => [p.area, p.title, p.count]), [
  ["app", "Overwatch stopped with an error", 1],
  ["app", "Overwatch did not run for 50 minutes", 1],
  ["app", "Overwatch lost its connection to Home Assistant", 2],
  ["app", "Home Assistant did not run for 30 minutes", 1],
  ["app", "camera.report often gives no picture", 1],
  ["app", "camera.bad often gives no picture", 1],
]);
assert.ok(app[4].text.includes("2 of 3 pictures for reports and alerts") && app[0].text.includes("boom"));
t += 3 * DAY; h.tick();
assert.deepStrictEqual(titles({ health: h.since(t - DAY) }), [], "gone after a day");
h.note("automation", "a1", { name: "Lights", error: "HTTP 500" }); h.note("automation", "a1", { name: "Lights", error: "HTTP 500" });
let one = collect({ health: h.since(t - DAY) });
assert.ok(one.length === 1 && one[0].count === 2 && one[0].area === "automations", "one problem with a count");
h.clear("automation", "a1");
assert.deepStrictEqual(titles({ health: h.since(t - DAY) }), [], "it worked since");

/* What could not be sent */
const miss = (target, channel, at, state = "failed") => ({ target, name: target, phone: channel === "alert", channel, state, error: "answered 500", at, title: "Yard" });
const sent = collect({ missed: [miss("notify.a", "alert", 5), miss("notify.a", "alert", 9), miss("notify.b", "report", 7, "trying")] });
assert.deepStrictEqual(sent.map(p => [p.title, p.count]), [["An alert to notify.a was not sent", 2], ["A report to notify.b was not sent", 1]]);
assert.ok(sent[1].fix.includes("keeps trying"));

/* Settings that cannot work */
const alarm = (id, more) => ({ id, name: id, trigger_filters: {}, ...more });
assert.deepStrictEqual(titles({ alarms: [alarm("Yard", { report: { enabled: true, targets: [] } }), alarm("Off", { report: { enabled: false, targets: [] }, pause: { minutes: 0, doors: [], motion: [] } })] }), ["Yard alarm: nobody gets its report"]);
const two = [alarm("Yard", { alert: { targets: ["notify.gone"] } }), alarm("Home alarm", { alert: { targets: ["notify.gone", "notify.there"] } }), alarm("Unused", { detection_reports: { phones: ["notify.gone"], armed: [], disarmed: [], off: [] } })];
one = collect({ alarms: two, known: x => x !== "notify.gone" });
assert.ok(one.length === 1 && one[0].text.includes("Yard alarm and Home alarm send to it"), JSON.stringify(one));
assert.deepStrictEqual(collect({ alarms: two, known: () => null }), [], "not known is not gone");
const let_in = { gates: ["g"], minutes: 15 };
assert.deepStrictEqual(titles({ alarms: [alarm("Yard", { let_in }), alarm("Off", { let_in: { gates: [], who: "listed", people: [], ha: false } })] }), []);
assert.deepStrictEqual(titles({ alarms: [alarm("Yard", { let_in })], broken: id => id === "g" }), ["Yard alarm: it may not be disarmed when someone is let in"]);
assert.deepStrictEqual(titles({ alarms: [alarm("Yard", { let_in: { ...let_in, who: "listed", people: [], ha: false } })] }), ["Yard alarm: it is never disarmed when someone is let in"]);
const pause = { minutes: 5, doors: ["d"], motion: ["m"] };
assert.deepStrictEqual(titles({ alarms: [alarm("Yard", { pause: { ...pause, motion: [] } })] }), ["Yard alarm: it is never disarmed when someone goes out"]);
assert.deepStrictEqual(titles({ alarms: [alarm("Yard", { pause })] }), []);
assert.deepStrictEqual(titles({ alarms: [alarm("Yard", { pause })], broken: id => id === "m" }), ["Yard alarm: it may not be disarmed when someone goes out"]);
assert.deepStrictEqual(titles({ alarms: [alarm("Yard", { pause })], pauseProblems: () => [{ text: "x" }] }), ["Yard alarm: a wrong movement sensor for going out"]);

/* Automations: an alarm's own actions belong to the alarm */
const p = (ow_id, name, more) => ({ ow_id, name, title: "Lamp did not turn on", why: "It did not answer Home Assistant.", fix: "Check the power.", note: "", often: "", count: 3, first_at: new Date(T0).toISOString(), last_at: new Date(T0 + MIN).toISOString(), ...more });
const autos = collect({ automations: [p("x1", "Hall lights", { worked_since: true }), p("ow_alarm_yard_triggered_armed_response", "Yard alarm")], unloaded: [{ name: "Night", alarm: false }] });
assert.deepStrictEqual(autos.map(x => [x.area, x.title, x.tone]), [
  ["alarms", "Yard alarm: Lamp did not turn on", "bad"], ["automations", "Night: Home Assistant can't use it", "bad"], ["automations", "Hall lights: Lamp did not turn on", "warn"]]);
assert.ok(autos[2].text.includes("It has worked since."));
console.log("report problems tests passed");
