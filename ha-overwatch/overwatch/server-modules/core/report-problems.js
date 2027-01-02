/* HA Overwatch server: the problems in the Daily Report: with alarms, with automations, and with Overwatch itself (D-103).
 * Each problem once, with how often, and what to do about it. Only what is worth someone's time: a restart, a short loss of
 * the connection or a camera that missed a picture now and then is left out. No I/O: device-changes.js collects what it needs.
 * Tested by scripts/test-report-problems.js. */

const { cleanDetectionReports } = require("./detection-visits");

const MIN = 60000;
const LOST_TIMES = 3, LOST_MS = MIN, HA_AWAY_MS = 10 * MIN;
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = names => { const u = [...new Set(names)]; return u.length < 2 ? u.join("") : `${u.slice(0, -1).join(", ")} and ${u.at(-1)}`; };
const alarmName = name => (/\balarm$/i.test(name) ? name : `${name} alarm`);
const minutes = ms => (ms < MIN ? "less than a minute" : ms < 120 * MIN ? count(Math.round(ms / MIN), "minute") : count(Math.round(ms / 60 / MIN), "hour"));
const strings = v => (Array.isArray(v) ? v.map(String) : []);
// When something noted by app-health.js happened, and the last error.
const lastTime = (n, time) => `${n.times.length > 1 ? "Last" : "It was"} ${time(n.times.at(-1))}.${n.error ? ` The error was: ${n.error.replace(/\.$/, "")}.` : ""}`;
const sum = spans => spans.reduce((n, x) => n + x.to - x.from, 0);

/* What each alarm is set to do that cannot work.
 * known(target): whether Home Assistant can send to it, null when that is not known now. broken(entity): in fault or gone.
 * pauseProblems(alarm): [{ text }], from the check that the alarm editor uses. */
function alarmSettingProblems(alarms, { known, broken, nameOf, nameOfTarget, pauseProblems = () => [] }) {
  const out = [], gone = new Map();
  for (const a of alarms) {
    const name = alarmName(a.name || a.id), found = cleanDetectionReports(a), edit = `Edit the ${name}`;
    if (a.report?.enabled === true && !strings(a.report.targets).length) out.push({ title: `${name}: nobody gets its report`, text: "Its report is on, but nobody is chosen to get it.", fix: `${edit} and choose who gets the report, or turn the report off.` });
    const reports = [...found.armed, ...found.disarmed, ...found.off].length > 0;
    const targets = [...strings(a.alert?.targets), ...(a.report?.enabled === true ? strings(a.report.targets) : []), ...(reports ? [...found.phones, ...found.emails] : [])];
    for (const t of new Set(targets)) if (known(t) === false) gone.set(t, [...(gone.get(t) || []), name]);

    const gates = strings(a.let_in?.gates), downGates = gates.filter(broken);
    if (gates.length && a.let_in.who === "listed" && !strings(a.let_in.people).length && a.let_in.ha === false) out.push({ title: `${name}: it is never disarmed when someone is let in`, text: "It is set to only the people chosen there, and nobody is chosen.", fix: `${edit} and choose people under "Disarm when someone is let in".` });
    else if (downGates.length) out.push({ title: `${name}: it may not be disarmed when someone is let in`, text: `${list(downGates.map(nameOf))} ${downGates.length === 1 ? "is" : "are"} in fault, and "Disarm when someone is let in" needs ${downGates.length === 1 ? "it" : "them"}.`, fix: "Check the access system and its integration in Home Assistant, or choose another gate or door in the alarm's settings." });

    const p = a.pause;
    if (!(Number(p?.minutes) > 0)) continue;
    const doors = strings(p.doors), motion = strings(p.motion);
    if (!doors.length || !motion.length) {
      out.push({ title: `${name}: it is never disarmed when someone goes out`, text: `No ${list([!doors.length && "door", !motion.length && "movement sensor"].filter(Boolean))} is chosen for that.`, fix: `${edit} and choose one under "Disarm when someone goes out".` });
      continue;
    }
    out.push(...pauseProblems(a).map(x => ({ title: `${name}: a wrong movement sensor for going out`, text: x.text, fix: `${edit}, under "Disarm when someone goes out".` })));
    const down = [...doors, ...motion].filter(broken);
    if (down.length) out.push({ title: `${name}: it may not be disarmed when someone goes out`, text: `${list(down.map(nameOf))} ${new Set(down).size === 1 ? "is" : "are"} in fault, and "Disarm when someone goes out" needs ${new Set(down).size === 1 ? "it" : "them"}.`, fix: "Check the power, battery and connection, or choose another in the alarm's settings." });
  }
  for (const [t, names] of gone) out.push({ title: `${nameOfTarget(t)} can't get messages`, text: `Home Assistant no longer has it, but the ${list(names)} ${names.length === 1 ? "sends" : "send"} to it.`, fix: "Edit the alarm and choose who gets its alerts and reports again." });
  return out;
}

/* missed: [{ target, name, phone, channel, state, error, at, title }], what could not be sent, from the history.
 * One row for each person and way of sending. */
function sendingProblems(missed, time) {
  const groups = new Map();
  for (const m of missed) { const key = `${m.channel}|${m.target}`; groups.set(key, [...(groups.get(key) || []), m]); }
  return [...groups.values()].map(all => {
    all.sort((a, b) => a.at - b.at);
    const last = all.at(-1), what = last.channel === "alert" ? "An alert" : "A report";
    return {
      title: `${what} to ${last.name} was not sent`, count: all.length,
      text: `${all.length > 1 ? "The last was" : "It was"} "${last.title}", ${time(last.at)}.${last.error ? ` The error was: ${last.error.replace(/\.$/, "").slice(0, 160)}.` : ""}`,
      fix: `${last.phone ? "Check that the phone still has the Home Assistant app and is signed in." : "Check the email account in Home Assistant under Settings, Devices & services."}${last.state === "trying" ? " Overwatch keeps trying for now." : last.channel === "report" ? " You can send it again from History." : ""}`,
    };
  });
}

// problems: from automation-problems.js. An alarm's own actions are automations too, but to a person they are the alarm's.
const isAlarmActions = p => String(p.ow_id).startsWith("ow_alarm_");
function automationProblem(p, time) {
  const first = Date.parse(p.first_at), last = Date.parse(p.last_at);
  return {
    title: `${p.name}: ${p.title}`, count: p.count, tone: p.worked_since ? "warn" : "bad",
    text: [p.why, p.note, p.often && `Which ones: ${p.often}.`, p.count > 1 ? `First ${time(first)}, last ${time(last)}.` : `It was ${time(last)}.`, p.worked_since && "It has worked since."].filter(Boolean).join(" "),
    fix: p.fix.replace("The exact message is under Technical details.", "The exact message is in the Automation Editor, under Technical details."),
  };
}

/* health: from app-health.js. cameraName(entity): null for a camera that is in fault, which the report already lists. */
function appProblems(health, { time, cameraName, cameraPath = () => "" }) {
  const out = [];
  const row = (n, title, text, fix) => out.push({ title, count: n, text, fix });
  const note = (n, title, text, fix) => row(n.times.length, title, `${text} ${lastTime(n, time)}`, fix);
  const LOGS = "Look in the add-on's log in Home Assistant under Settings, Apps, HA Overwatch, Log.";
  for (const n of health.notes) {
    if (n.kind === "crash") note(n, "Overwatch stopped with an error", "Nothing is watched until it runs again.", LOGS);
    if (n.kind === "check") note(n, "Overwatch could not check the alarms", "An alarm may have been missed.", LOGS);
    if (n.kind === "save") note(n, "Overwatch could not save", "Settings or history may be lost at the next restart.", "Check the free space in Home Assistant under Settings, System, Storage.");
  }
  if (health.off.length) row(health.off.length, `Overwatch did not run for ${minutes(sum(health.off))}`, `${health.off.length > 1 ? "The last time was from" : "From"} ${time(health.off.at(-1).from)} to ${time(health.off.at(-1).to)}. Nothing was watched then.`, "If you did not stop it, turn on Watchdog for HA Overwatch in Home Assistant under Settings, Apps.");
  const drops = health.away.filter(x => !x.ha), restarts = health.away.filter(x => x.ha && x.to - x.from >= HA_AWAY_MS);
  if (drops.length >= LOST_TIMES || sum(drops) >= LOST_MS) row(drops.length, "Overwatch lost its connection to Home Assistant", `For ${minutes(sum(drops))} in all, ${drops.length > 1 ? "last " : ""}${time(drops.at(-1).from)}. Detections in between may have been missed.`, "It connects again by itself. If this keeps happening, Home Assistant is probably too busy: look in Settings, System, Logs.");
  if (restarts.length) row(restarts.length, `Home Assistant did not run for ${minutes(sum(restarts))}`, `${restarts.length > 1 ? "The last time was" : "It stopped"} ${time(restarts.at(-1).from)}. Nothing was watched then.`, "A restart normally takes a few minutes. If you did not restart it, look in Settings, System, Logs.");

  const often = (failed, asked, least, part) => failed >= least && failed / asked >= part;
  const cameras = Object.entries(health.cameras).filter(([, c]) => often(c.report_failed, c.report_asked, 2, 0.25) || often(c.failed, c.asked, 10, 0.1));
  for (const [entity, c] of cameras.sort((a, b) => b[1].report_failed - a[1].report_failed || b[1].failed - a[1].failed)) {
    const name = cameraName(entity);
    if (!name) continue;
    const parts = [c.report_failed && `${c.report_failed} of ${c.report_asked} pictures for reports and alerts`, c.failed && `${c.failed} of ${c.asked} for dashboards`].filter(Boolean);
    out.push({ title: `${name} often gives no picture`, count: 1, tone: "warn", path: cameraPath(entity), text: `Missing in the last day: ${list(parts)}.`, fix: "Check its connection. If it is on Wi-Fi, the signal may be weak. Live video of many cameras at once also makes it slower." });
  }
  return out;
}

/* Everything, as [{ area: "alarms" | "automations" | "app", title, text, fix, count, tone, path }], in the order to show it. */
function collectProblems({ alarms, missed, automations, unloaded, health, time, ...ask }) {
  const notes = kind => health.notes.filter(n => n.kind === kind);
  const own = automations.filter(isAlarmActions), made = automations.filter(p => !isAlarmActions(p));
  const loading = u => ({ title: `${u.name}: Home Assistant can't use it`, text: "It does not run at all.", fix: u.alarm ? "Edit the alarm and save it again." : "Open it in the Automation Editor, check it and save it again." });
  const area = (name, rows) => rows.map(r => ({ area: name, count: 1, tone: "bad", path: "", ...r }));
  return [
    ...area("alarms", [
      ...sendingProblems(missed, time),
      ...unloaded.filter(u => u.alarm).map(loading),
      ...own.map(p => automationProblem(p, time)),
      ...notes("siren").map(n => ({ title: `${n.name || n.key} could not be silenced`, count: n.times.length, text: lastTime(n, time), fix: "Check the siren in Home Assistant, and that it can be turned off there." })),
      ...notes("actions").map(n => ({ title: `${alarmName(n.name)}: its actions were not saved in Home Assistant`, count: n.times.length, text: lastTime(n, time), fix: "Edit the alarm and save it again." })),
      ...alarmSettingProblems(alarms, ask).map(p => ({ tone: "warn", ...p })),
    ]),
    ...area("automations", [
      ...unloaded.filter(u => !u.alarm).map(loading),
      ...made.map(p => automationProblem(p, time)),
      ...notes("automation").map(n => ({ title: `${n.name}: it was not updated after a zone, device or alarm changed`, count: n.times.length, text: lastTime(n, time), fix: "Open it in the Automation Editor and save it again." })),
    ]),
    ...area("app", appProblems(health, { time, ...ask })),
  ];
}

const AREAS = { alarms: "Alarms", automations: "Automations", app: "Overwatch" };
module.exports = { collectProblems, AREAS };
