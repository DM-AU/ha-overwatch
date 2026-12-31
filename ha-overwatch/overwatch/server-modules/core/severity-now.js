/* HA Overwatch server: what needs checking (severity.js, D-115) in the live home: the settings of the Reports page, whether everyone is
 * out, and the time. Part of the server, loaded by server.js after ha-connection. Names shared with other parts are on S. */
const S = require("./shared");
const { jsonFile } = require("./json-file");
const { cleanCheck, severityOf } = require("./severity");
const { clockText } = require("./report-words");

const file = jsonFile("report_check.json");
let check = cleanCheck(file.load()), home = null;   // home: the time zone and language, once Home Assistant told them

S.checkSettings = () => check;
S.saveCheckSettings = input => { check = cleanCheck(input, check); file.save(check); };

// true when everyone is out, false when someone is home, null when nobody's place is known. People without a tracker do not count.
function everyoneOut() {
  const known = Object.entries(S.serverHaStates).filter(([id, s]) => id.startsWith("person.") && s?.attributes?.device_trackers?.length !== 0 && !["unknown", "unavailable", undefined].includes(s?.state));
  return known.length ? known.every(([, s]) => s.state !== "home") : null;
}
// { level, why } of a detection that begins now. It is kept with the detection, so that a later report says how it was then.
S.severityNow = e => {
  if (!home) S.mailOptions?.().then(o => { home = o; }).catch(() => {});   // asked again at the next one
  const time = home ? new Intl.DateTimeFormat("en-GB", { timeZone: home.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(e.at) : "";
  return severityOf(e, check, { out: everyoneOut(), time, night: home ? `${clockText(check.from, home.locale)} to ${clockText(check.to, home.locale)}` : "" });
};
setTimeout(() => S.mailOptions?.().then(o => { home = o; }).catch(() => {}), 20000).unref?.();
