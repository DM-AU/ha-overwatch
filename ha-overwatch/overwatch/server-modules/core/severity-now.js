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

// The names of who is home, or null when nobody's place is known. People without a tracker do not count.
S.whoIsHome = () => {
  const known = Object.entries(S.serverHaStates).filter(([id, s]) => id.startsWith("person.") && s?.attributes?.device_trackers?.length !== 0 && !["unknown", "unavailable", undefined].includes(s?.state));
  return known.length ? known.filter(([, s]) => s.state === "home").map(([id, s]) => s.attributes?.friendly_name || id.slice(7)) : null;
};
// { level, why } of a detection that begins now. It is kept with the detection, so that a later report says how it was then.
S.severityNow = e => {
  if (!home) S.mailOptions?.().then(o => { home = o; }).catch(() => {});   // asked again at the next one
  const at = S.whoIsHome();
  return severity(e, at && !at.length);
};
// The same for a detection from before its severity was kept. Whether everyone was out is not known then.
S.severityThen = e => severity(e, null);
function severity(e, out) {
  const time = home ? new Intl.DateTimeFormat("en-GB", { timeZone: home.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(e.at) : "";
  return severityOf(e, check, { out, time, night: home ? `${clockText(check.from, home.locale)} to ${clockText(check.to, home.locale)}` : "" });
}
setTimeout(() => S.mailOptions?.().then(o => { home = o; }).catch(() => {}), 20000).unref?.();
