/* HA Overwatch server: how much a detection matters, and why (D-115): "alarm" (smoke and gas), "check" (someone has to look: by
 * default a person, vehicle, door or window while everyone is out, at night or in a zone that is on), or "ordinary". No I/O,
 * tested by scripts/test-severity.js. An alarm that is triggered is always "alarm"; incident-email.js says so itself. */
const { KINDS } = require("./report-words");

const ALWAYS = ["smoke", "gas"];
const CHOICES = ["person", "vehicle", "door", "window", "animal", "motion", "sound"];
const DEFAULTS = { kinds: ["person", "vehicle", "door", "window"], out: true, on: true, night: true, from: "22:00", to: "06:00" };
const LEVELS = { alarm: { word: "Alarm", colour: "#b3141d" }, check: { word: "Check", colour: "#b45309" }, ordinary: { word: "Ordinary", colour: "#555a60" } };
const list = xs => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

// What was saved, or a change to it, made safe to use. before: what is not in the change.
function cleanCheck(input, before = DEFAULTS) {
  const s = { ...before }, i = input || {};
  if (Array.isArray(i.kinds)) s.kinds = CHOICES.filter(k => i.kinds.includes(k));
  for (const key of ["out", "on", "night"]) if (typeof i[key] === "boolean") s[key] = i[key];
  for (const key of ["from", "to"]) if (CLOCK.test(i[key])) s[key] = i[key];
  return s;
}

// time, from, to: "HH:MM". The night may go past midnight.
const isNight = (time, from, to) => (from <= to ? time >= from && time < to : time >= from || time < to);

/* e: { type, name, armed: its zone is on }
 * now: { out: true when everyone is out, false when someone is home, null when it is not known; time: "HH:MM" at home, "" when not
 *   known; night: how the night is written, such as "10 pm to 6 am" }
 * Returns { level, why }. What is not known never makes it more than ordinary. */
function severityOf(e, check, { out = null, time = "", night = "" } = {}) {
  const word = (KINDS[e.type]?.word || "This").toLowerCase();
  if (ALWAYS.includes(e.type)) return { level: "alarm", why: `${word} always counts as an alarm` };
  if (e.type === "sound" && /glass/i.test(e.name || "")) return { level: "check", why: "breaking glass always needs checking" };
  const dark = !!time && isNight(time, check.from, check.to);
  const why = [check.out && out === true && "everyone was out", check.on && e.armed === true && "the zone was on", check.night && dark && `it was night${night ? ` (${night})` : ""}`].filter(Boolean);
  if (why.length && check.kinds.includes(e.type)) return { level: "check", why: list(why) };
  if (why.length) return { level: "ordinary", why: `${word} is not among the kinds that need checking` };
  return { level: "ordinary", why: list([out === false && "someone was home", e.armed === false && "the zone was off", time && !dark && "it was not night"].filter(Boolean)) || "nothing said that it needs checking" };
}

// The highest one of several, and its reasons: { level, why }. Detections from before this was kept have no level: "check", so that nothing is missed.
const RANK = ["ordinary", "check", "alarm"];
const levelOf = e => (RANK.includes(e.level) ? e.level : "check");
function highest(events) {
  const level = RANK[Math.max(0, ...events.map(e => RANK.indexOf(levelOf(e))))];
  return { level, why: [...new Set(events.filter(e => levelOf(e) === level).map(e => e.why).filter(Boolean))].join("; ") };
}

/* Who still gets an email about these events. alarms: [{ id, emails }]. everything(id): that alarm emails all that it reports.
 * keep(target): one that always gets them. Returns the alarms with the addresses that are left. */
function whoIsTold(alarms, events, everything, keep) {
  return alarms.map(a => (everything(a.id) || events.some(e => e.alarms.includes(a.id) && levelOf(e) !== "ordinary") ? a : { ...a, emails: a.emails.filter(keep) }));
}

module.exports = { DEFAULTS, CHOICES, LEVELS, cleanCheck, isNight, severityOf, levelOf, highest, whoIsTold };
