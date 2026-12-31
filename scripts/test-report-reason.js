// Tests for "Why you got this" in every report (server-modules/core/report-reason.js, D-110).
// Run: node scripts/test-report-reason.js
const assert = require("assert"), path = require("path");
const { incidentReason, detectionReason, summaryReason, dailyReason, reasonHtml, reasonText } = require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core", "report-reason"));

assert.deepStrictEqual(incidentReason(["Night"]), { why: "The Night alarm was triggered.", change: "To change who gets this, open that alarm in Settings, Alarm." });
assert.strictEqual(incidentReason(["Night", "Yard"], { part: true }).why, "The Night and Yard alarms were triggered, and this is a first report while it goes on.");
assert.strictEqual(incidentReason(["Night"], { again: true }).why, "Someone sent this again by hand, from the History. The Night alarm was triggered.");
assert.match(incidentReason(["Night"], { test: true }).why, /^Someone pressed "Send a test report"/);

const ev = (type, alarms, armed, at = 10) => ({ type, alarms, armed, at }), yard = { id: "y", name: "Yard", states: [{ at: 0, state: "disarmed" }, { at: 50, state: "armed" }] }, home = { id: "h", name: "Home", states: [{ at: 0, state: "disarmed" }] };
const why = (events, alarms = [yard], more) => detectionReason({ alarms, events }, more).why;
assert.strictEqual(why([ev("person", ["y"], true)]), "The Yard alarm is set to report people when it is Disarmed with the zone on.");
assert.strictEqual(why([ev("person", ["y"], false), ev("animal", ["y"], false)]), "The Yard alarm is set to report people and animals when the zone is off.");
assert.strictEqual(why([ev("vehicle", ["y"], true, 60)]), "The Yard alarm is set to report vehicles when it is Armed with the zone on.");
assert.strictEqual(why([ev("person", ["y", "h"], true), ev("motion", [], true)], [yard, home]), "The Yard and Home alarms are set to report people when it is Disarmed with the zone on.".replace("it is", "they are"));
assert.strictEqual(why([ev("person", ["y"], undefined)]), "The Yard alarm is set to report people.", "what is not known is left out");
assert.strictEqual(why([ev("person", [], true)], []), "An alarm is set to report this.");
assert.match(detectionReason({ alarms: [yard], events: [ev("person", ["y"], true)] }).change, /open that alarm in Settings, Alarm\. .*"Only what needs checking" there, or untick your address: the Alarm Summary has the rest\.$/);

assert.strictEqual(summaryReason({ at: "7:00 am" }).why, "The Alarm Summary is sent every day at 7:00 am.");
assert.strictEqual(summaryReason({ at: "7:00 am", test: true }).why, 'Someone pressed "Send one now" on the Reports page. The normal one is sent every day at 7:00 am.');
assert.match(summaryReason({ at: "7:00 am", test: true, on: false }).why, /It is not sent every day\.$/);
assert.match(summaryReason({ at: "7:00 am", again: true, night: true }).why, /^Someone sent this again by hand, from the History\. .*at 7:00 am, about the night\.$/);
assert.match(dailyReason({ at: "8:00 am" }).why, /^The Daily Report is sent every day at 8:00 am/);
assert.ok(!reasonHtml(incidentReason(["<b>"])).includes("<b> alarm") && reasonHtml(null) === "" && reasonText(null) === "");
console.log("Report reason tests passed");
