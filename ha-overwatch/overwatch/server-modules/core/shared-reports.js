/* HA Overwatch server: a link that opens one report without a Home Assistant sign-in, for a report that is too big to email (D-109).
 * Part of the server, loaded by server.js before the reports. Names shared with other parts are on S (see README.md).
 *
 * Off until someone turns it on, on the Reports page. A copy of the PDF gets a long random name in the media folder, and the integration's
 * SharedReportView (report.py) serves it at Home Assistant's own address to anyone who knows that name. Only people who are signed in to
 * Home Assistant can list the names, and this add-on answers nobody. A copy is deleted with its report, after keep_days, and all of them when the setting is turned off. The time
 * of its file is when it ends, so that Home Assistant stops serving it then also when this add-on is not running. */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const S = require("./shared");
const { jsonFile } = require("./json-file");

const FOLDER = "shared", DAY = 86400000, MAX_BYTES = 2 * 1024 ** 3;
const index = jsonFile("shared_reports.json", 0o600);
let links = index.load() || [];   // [{ token, source: the report's own file, at, bytes }], the oldest first
const fileOf = token => S.mediaPath(path.join(FOLDER, `${token}.pdf`));
const endOf = link => link.at + S.incidentSettings().keep_days * DAY;
const log = text => console.log(`[HA-Overwatch] ${text}`);

S.shareReport = shareReport;
S.sharingProblem = sharingProblem;
S.tidySharedReports = tidy;

// Why a link would not work now, or "".
async function sharingProblem() {
  try {
    const answer = await S._haApiRequest("GET", "/api/ha_overwatch/reports");
    if (answer.status !== 200 || JSON.parse(answer.body).shared !== true) return "Restart Home Assistant once. Until then there are no links, because it has not loaded this version of Overwatch.";
    const { base, outside } = await S.haWebAddress();
    if (!outside) return "Home Assistant has no address for use away from home, so there are no links. Enter it in Home Assistant under Settings, System, Network.";
    return base.startsWith("https://") ? "" : "The address of Home Assistant for use away from home does not start with https, so there are no links.";
  } catch (e) { return `Home Assistant could not be asked: ${e.message}`; }
}

/* source: the PDF, a file. Returns { link, text: who can open it and until when }, or null when there are no links. The same
 * report keeps its link. */
async function shareReport(source, { timeZone = "UTC", locale = "en" } = {}) {
  if (!S.incidentSettings().public_links) return null;
  const problem = await sharingProblem();
  if (problem) { log(`No link for a report: ${problem}`); return null; }
  try {
    let link = links.find(l => l.source === source);
    if (!link || endOf(link) <= Date.now()) link = { token: crypto.randomBytes(32).toString("base64url"), source, at: Date.now() };
    const file = fileOf(link.token), end = new Date(endOf(link));
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.copyFile(source, file);
    await fs.promises.utimes(file, end, end);
    link.bytes = fs.statSync(file).size;
    links = [...links.filter(l => l !== link), link];
    tidy();
    if (!S.incidentSettings().public_links || !links.includes(link)) return null;   // turned off meanwhile
    const until = new Intl.DateTimeFormat(locale, { timeZone, day: "numeric", month: "long" }).format(end);
    return { link: `${(await S.haWebAddress()).base}/api/ha_overwatch/shared/${link.token}`, text: `Anyone who has the link can open the report without signing in, until ${until}.` };
  } catch (e) { console.error("[HA-Overwatch] A link for the report could not be made:", e); return null; }
}

// Deletes what is over, too much, or not known, and gives the others the right time when keep_days has changed.
function tidy() {
  const on = S.incidentSettings().public_links === true, now = Date.now();
  let bytes = 0;
  links = links.toReversed().filter(l => on && endOf(l) > now && fs.existsSync(l.source) && fs.existsSync(fileOf(l.token)) && (bytes += l.bytes || 0) <= MAX_BYTES).toReversed();
  index.save(links);
  const ends = new Map(links.map(l => [`${l.token}.pdf`, new Date(endOf(l))]));
  let names;
  try { names = fs.readdirSync(S.mediaPath(FOLDER)); } catch { return; }
  for (const name of names) {
    const file = S.mediaPath(path.join(FOLDER, name));
    try { if (ends.has(name)) fs.utimesSync(file, ends.get(name), ends.get(name)); else fs.rmSync(file, { force: true, recursive: true }); }
    catch (e) { console.error(`[HA-Overwatch] ${file} could not be deleted: ${e.message}`); }
  }
}
