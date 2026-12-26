// Tests for links to reports without a sign-in (server-modules/core/shared-reports.js, D-109), and for the emails that have one.
// Run: node scripts/test-shared-reports.js
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "ow-shared-")), DAY = 86400000;
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));
const S = require(path.join(core, "shared"));
let settings = { public_links: false, keep_days: 30, max_email_mb: 5 }, ready = { status: 200, body: '{"ready":true,"shared":true}' }, address = { base: "https://home.example.com", outside: true };
Object.assign(S, { DATA_DIR: root, incidentSettings: () => settings, _haApiRequest: async () => ready, haWebAddress: async () => address, mediaPath: name => path.join(root, "media", name) });
require(path.join(core, "shared-reports"));
const { buildSummaryEmail } = require(path.join(core, "summary-email")), { buildDetectionEmail } = require(path.join(core, "detection-email")), { buildIncidentEmail } = require(path.join(core, "incident-email"));
const shared = () => { try { return fs.readdirSync(S.mediaPath("shared")); } catch { return []; } }, opts = { timeZone: "Australia/Adelaide", locale: "en-AU" };

(async () => {
  const report = name => { const file = path.join(root, name); fs.writeFileSync(file, `%PDF-${name}`); return file; }, one = report("one.pdf"), two = report("two.pdf");
  assert.strictEqual(await S.shareReport(one, opts), null, "off until someone turns it on");
  settings = { ...settings, public_links: true };
  // Never a link that does not work, or that others can read on the way.
  for (const [r, a, why] of [[{ status: 404, body: "" }, address, /Restart Home Assistant/], [{ status: 200, body: '{"ready":true}' }, address, /Restart Home Assistant/], [ready, { base: "http://192.0.2.1", outside: false }, /no address for use away/], [ready, { base: "http://home.example.com", outside: true }, /https/]]) {
    const was = [ready, address]; [ready, address] = [r, a];
    assert.match(await S.sharingProblem(), why); assert.strictEqual(await S.shareReport(one, opts), null);
    [ready, address] = was;
  }
  assert.deepStrictEqual(shared(), []);
  const a = await S.shareReport(one, opts), b = await S.shareReport(two, opts), token = a.link.split("/").at(-1), file = S.mediaPath(`shared/${token}.pdf`);
  assert.match(a.link, /^https:\/\/home\.example\.com\/api\/ha_overwatch\/shared\/[A-Za-z0-9_-]{43}$/);
  assert.notStrictEqual(a.link, b.link);
  assert.match(a.text, /^Anyone who has the link can open the report without signing in, until \d+ \w+\.$/);
  assert.strictEqual(fs.readFileSync(file, "utf8"), "%PDF-one.pdf");
  const left = () => (fs.statSync(file).mtimeMs - Date.now()) / DAY;
  assert.ok(Math.abs(left() - 30) < 0.01, "the file says when it ends");
  assert.strictEqual((await S.shareReport(one, opts)).link, a.link, "the same report keeps its link");
  settings = { ...settings, keep_days: 7 }; fs.writeFileSync(S.mediaPath("shared/unknown.pdf"), "x"); S.tidySharedReports();
  assert.ok(Math.abs(left() - 7) < 0.01 && shared().length === 2, "a shorter time counts for it too, and a file that is not known goes");
  fs.rmSync(two); S.tidySharedReports(); assert.deepStrictEqual(shared(), [`${token}.pdf`], "deleted with its report");
  const real = Date.now, later = real() + 8 * DAY; Date.now = () => later; S.tidySharedReports(); Date.now = real; assert.deepStrictEqual(shared(), [], "and after keep_days");
  await S.shareReport(one, opts); assert.strictEqual(shared().length, 1);
  settings = { ...settings, public_links: false }; S.tidySharedReports(); assert.deepStrictEqual(shared(), [], "turned off: all gone at once");

  // In the emails.
  const at = Date.UTC(2026, 4, 12), pdf = { link: a.link, text: a.text }, event = { key: "k", type: "person", name: "Cam", zoneId: "z", zone: "Yard", armed: true, alarms: [], also: [], at, until: at + 9000, pictures: [] };
  const mails = [
    buildSummaryEmail({ from: at - DAY, to: at, triggered: [], groups: [], offline: [], off: [], alarms: [], changes: [] }, { ...opts, pdf }),
    buildDetectionEmail({ name: "Yard", events: [event], started: at, ended: at + 9000, path: { tracks: [[]], two: false }, pictures: {}, notes: null }, { ...opts, pdf }),
    buildIncidentEmail({ id: "1", started: at, triggeredAt: at, endedAt: at + 9000, alarms: { x: { name: "Yard", triggered: true, on: false } }, events: [{ id: 1, kind: "triggered", at, name: "Yard" }], pictures: [], open: [] }, { ...opts, pdf: "shared", link: a.link, linkNote: a.text }),
  ];
  for (const m of mails) {
    assert.ok(m.html.includes(`href="${a.link}"`) && m.text.includes(a.link), m.subject);
    assert.ok(m.text.includes("too big to email. Anyone who has the link can open the report without signing in") && !/asks you to sign in/.test(m.text), m.text);
  }
  console.log("Shared report tests passed");
})().catch(e => { console.error(e); process.exit(1); });
