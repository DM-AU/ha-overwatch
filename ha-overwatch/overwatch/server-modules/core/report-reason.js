/* HA Overwatch server: why someone got a report, in the same place in every one of them (D-110): what sent it (its schedule, an alarm, a
 * detection, or someone who pressed a button) and where to change that. No I/O, tested by scripts/test-report-reason.js. Every
 * function returns { why, change }. Names come from people: reasonHtml() escapes them. */
const { stateOf } = require("./report-words");

const PEOPLE = { person: "people", animal: "animals", vehicle: "vehicles", motion: "motion", door: "doors", window: "windows", smoke: "smoke", gas: "gas", sound: "sounds" };
const list = names => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const unique = xs => [...new Set(xs)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const named = names => (names.length === 1 ? `the ${names[0].replace(/ alarm$/i, "")} alarm` : `the ${list(names)} alarms`);
const settingsOf = names => `${names.length === 1 ? "that alarm" : "those alarms"} in Settings, Alarm`;
const AGAIN = "Someone sent this again by hand, from the History. ";

// names: of the alarms that were triggered. part: while it goes on.
function incidentReason(names, { test = false, part = false, again = false } = {}) {
  if (test) return { why: "Someone pressed \"Send a test report\" in the settings of an alarm.", change: "" };
  return {
    why: `${again ? AGAIN : ""}${named(names).replace("the", "The")} ${names.length === 1 ? "was" : "were"} triggered${part ? ", and this is a first report while it goes on" : ""}.`,
    change: `To change who gets this, open ${settingsOf(names)}.`,
  };
}

/* report: as for buildDetectionEmail(). Which choice of an alarm counted: Armed with the zone on, Disarmed with the zone on, or
 * the zone off (D-099). What is not known is left out. */
function detectionReason(report, { test = false, again = false } = {}) {
  if (test) return { why: "Someone pressed \"Send a test report\" in the settings of an alarm.", change: "" };
  const alarms = (report.alarms || []).filter(a => a.name), parts = [];
  for (const a of alarms) {
    const mine = report.events.filter(e => e.alarms?.includes(a.id));
    if (!mine.length) continue;
    const when = e => {
      if (e.armed === false) return "when the zone is off";
      const state = (a.states || []).filter((s, i) => !i || s.at <= e.at).at(-1)?.state;
      return state && e.armed ? `when IT ${state === "disarmed" ? "Disarmed" : stateOf(state).word} with the zone on` : "";
    };
    parts.push({ name: a.name, what: `report ${list(unique(mine.map(e => PEOPLE[e.type] || e.type)))} ${list(unique(mine.map(when).filter(Boolean)))}`.trim() });
  }
  const same = new Map();
  for (const p of parts) same.set(p.what, [...(same.get(p.what) || []), p.name]);
  const names = parts.map(p => p.name);
  return {
    why: `${again ? AGAIN : ""}${[...same].map(([what, of]) => `${named(of).replace("the", "The")} ${of.length === 1 ? "is" : "are"} set to ${what.replace(/when IT/g, of.length === 1 ? "when it is" : "when they are")}.`).join(" ") || "An alarm is set to report this."}`,
    change: `To change this, open ${settingsOf(names.length ? names : [""])}. For fewer emails, choose "Only what needs checking" there, or untick your address: the Alarm Summary has the rest.`,
  };
}

// at: when it is sent every day, as text. on: whether it is sent every day.
function summaryReason({ test = false, again = false, night = false, at = "", on = true } = {}) {
  const daily = `sent every day at ${at}${night ? ", about the night" : ""}`;
  return {
    why: test ? `Someone pressed "Send one now" on the Reports page. ${on ? `The normal one is ${daily}.` : "It is not sent every day."}` : `${again ? AGAIN : ""}The Alarm Summary is ${daily}.`,
    change: "To change this, open Settings, Alarm, Reports.",
  };
}
function dailyReason({ test = false, at = "" } = {}) {
  return { why: `${test ? "Someone pressed \"Send a test\" for the Daily Report. The normal one" : "The Daily Report"} is sent every day at ${at}, when there is something to tell.`, change: "To change this, open Settings, Alarm, Reports." };
}

const reasonWords = r => (r ? [r.why, r.change].filter(Boolean).join(" ") : "");
const reasonText = r => (r ? [`Why you got this: ${r.why}`, r.change].filter(Boolean).join(" ") : "");
// A row of the email's outer table.
const reasonHtml = r => (r ? `<tr><td bgcolor="#eef1f4" style="font-family:Arial,Helvetica,sans-serif;background:#eef1f4;padding:12px 24px;font-size:14px;line-height:21px;color:#454a50"><b>Why you got this:</b> ${esc(r.why)}${r.change ? `<br>${esc(r.change)}` : ""}</td></tr>` : "");
const reasonFacts = r => (r ? [["Why sent", r.why]] : []);   // in the PDF

module.exports = { incidentReason, detectionReason, summaryReason, dailyReason, reasonText, reasonWords, reasonHtml, reasonFacts };
