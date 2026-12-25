/* HA Overwatch server: the words and colours that every report uses for what was detected and for the state of alarms and zones,
 * and the short time in its name.
 * In one place, so that they are the same everywhere and easy to change. No I/O. */

// What was detected. Red and green are not used: they say detected and cleared, or that an alarm was triggered.
const KINDS = {
  person: { word: "Person", colour: "#6a2c91" }, animal: { word: "Animal", colour: "#8a4b08" }, vehicle: { word: "Vehicle", colour: "#0b5c8a" },
  motion: { word: "Motion", colour: "#4d5760" }, door: { word: "Door", colour: "#33475b" }, window: { word: "Window", colour: "#33475b" },
  smoke: { word: "Smoke", colour: "#17191c" }, gas: { word: "Gas", colour: "#17191c" }, sound: { word: "Sound", colour: "#0f6b6b" },
};
const zoneWord = armed => (armed ? "zone on" : "zone off");
const ALARM_STATES = {
  armed: { word: "Armed", colour: "#0b3d78" }, partial: { word: "Partial", colour: "#8a4b08" }, arming: { word: "Arming", colour: "#8a4b08" },
  pending: { word: "Pending", colour: "#8a4b08" }, triggered: { word: "Triggered", colour: "#b3141d" }, disarmed: { word: "Disarmed", colour: "#555b61" },
};
const stateOf = state => ALARM_STATES[state] || { word: "Not known", colour: "#555b61" };

// The start of a line as a label: { word, colour, rest }, or null for a line that does not begin with what was detected.
function labelOf(row) {
  const kind = KINDS[row.kind];
  return kind && row.head.startsWith(`${kind.word} `) ? { ...kind, rest: row.head.slice(kind.word.length + 1) } : null;
}
const labelHtml = ({ word, colour }) => `<span style="display:inline-block;background:${colour};color:#ffffff;border-radius:4px;padding:0 7px;font-size:13px;line-height:20px;font-weight:bold">${word}</span>`;

/* When it was, as short as it can be read, for subjects and file names: "8:34-8:47pm 25 Dec". The year is in the report itself.
 * to: null when there is no end (yet). */
function shortWhen(from, to, { timeZone, locale = "en" } = {}) {
  const clock = new Intl.DateTimeFormat(locale, { timeZone, hour: "numeric", minute: "2-digit" }), date = new Intl.DateTimeFormat(locale, { timeZone, day: "numeric", month: "short" });
  const parts = ms => {
    const all = clock.formatToParts(ms), half = all.at(-1).type === "dayPeriod" ? all.pop().value.replace(/[\s.]/g, "").toLowerCase() : "";
    return { time: all.map(p => p.value).join("").trim(), half, day: date.format(ms) };
  };
  const a = parts(from), b = parts(to || from), end = `${b.time}${b.half} ${b.day}`, start = `${a.time}${a.half}`;
  if (a.day !== b.day) return `${start} ${a.day} - ${end}`;
  if (start === b.time + b.half) return end;
  return `${a.half === b.half ? a.time : start}-${end}`;
}

module.exports = { KINDS, zoneWord, stateOf, labelOf, labelHtml, shortWhen };
