/* HA Overwatch server: sends phone notifications through HA's notify services (D-053): an alarm's instant alerts, and the
 * picture and buttons of an Automation Editor notification. What they say is in notify-message.js, when an alarm alerts in
 * alarm-alerts.js, and what a button does in notify-buttons.js. Names shared with other parts are on S (see README.md).
 *
 * The words always go out at once. A phone then gets the same notification again with a picture, silently and only once the
 * picture is saved, so a slow or offline camera never delays an alert. */
const http = require("http");
const S = require("./shared");
const { createAlarmAlerts } = require("./alarm-alerts");
const { cleanOptions, alarmText, fromOverwatch, makeButtons, phoneData, BUTTON_MS } = require("./notify-message");
const { jsonFile } = require("./json-file");
const { alertPicture } = require("./alert-picture");

const RETRY_MS = [3000, 15000];
const TIMEOUT_MS = 20000;
const PICTURE_SOON_MS = 1500;              // an automation's buttons wait this long for the picture, to arrive together
const KEEP_PICTURES_MS = 7 * 86400000;

S.NOTIFY_REQUEST_EVENT = "ha_overwatch_notify";   // fired by generated automations (automation-builder.js)
S.onNotifyRequest = data => { answerRequest(data).catch(e => console.error("[HA-Overwatch] Notification failed:", e)); };
S.testNotification = testNotification;
S.notifyTargets = notifyTargets;
S.overwatchPage = overwatchPage;
S.replyToNotification = replyToNotification;
S.sendPhoneMessage = sendAlert;

const log = text => console.log(`[HA-Overwatch] ${text}`);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const isPhone = target => target.startsWith("notify.mobile_app_");
// Home Assistant names a phone's notify action after the name that the phone gave itself. Unknown: not an Apple device.
const slug = text => String(text || "").normalize("NFKD").toLowerCase().replace(/['\u2019\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
const isApple = target => isPhone(target) && (S.haRegistry?.devices || []).some(d => d.manufacturer === "Apple" && slug(d.name) === target.slice("notify.mobile_app_".length));
// own: Overwatch's own alert, and not one that an automation of the owner sends under its own title.
const dressed = (target, payload, own) => (own && isApple(target) ? fromOverwatch(payload) : payload);
const tagOf = at => `overwatch-${at}`;

// Who got which notification, to tell the same phones what a button did.
const recent = new Map();
// What a phone shows under a tag: at: the newest alert, waiting: not on the phone yet, answered: a button was used.
const shown = new Map();
const shownOn = (tag, phone) => shown.get(`${tag} ${phone}`);
function remember(at, title, targets, buttons, tag = tagOf(at), own = false) {
  for (const old of recent.keys()) if (Date.now() - old > BUTTON_MS) recent.delete(old);
  for (const [key, s] of shown) if (Date.now() - s.at > BUTTON_MS) shown.delete(key);
  const phones = targets.filter(isPhone);
  recent.set(at, { title, phones, buttons, tag, own });
  for (const phone of phones) shown.set(`${tag} ${phone}`, { at, waiting: shownOn(tag, phone)?.waiting });
}

const alerts = createAlarmAlerts(jsonFile("alarm_alerts.json"));
S.alarmWatchers.push(rows => {
  for (const alert of alerts.update(rows)) sendAlert(alert).then(r => S.historyAlarmAlert(alert.alarms.map(a => a.id), r.results)).catch(e => console.error("[HA-Overwatch] Alarm alert failed:", e));
});

let _lastAt = 0;
const newStamp = () => (_lastAt = Math.max(Date.now(), _lastAt + 1));   // also the tag, so never the same twice

async function inTime(work) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("no answer from Home Assistant"), { late: true })), TIMEOUT_MS); });
  try { return await Promise.race([work, late]); }
  finally { clearTimeout(timer); }
}
async function post(target, payload) {
  const r = await inTime(S._haApiRequest("POST", `/api/services/notify/${target.slice("notify.".length)}`, payload));
  if (r.status >= 300) throw Object.assign(new Error(`Home Assistant answered ${r.status}`), { status: r.status });
}

// A notify service that refuses the phone options still gets the words. One that never answered may have sent it, so it is not
// asked again.
async function deliver(target, payload, retries, wanted = () => true) {
  let body = payload;
  for (let i = 0; ;) {
    try {
      if (!isPhone(target) && S.isPlainMessageTarget(target)) await inTime(S.sendHaMessage(target, { subject: body.title, text: body.message }));
      else await post(target, body);
      return;
    }
    catch (e) {
      if (e.status && body.data && !isPhone(target)) { body = { title: body.title, message: body.message }; continue; }
      if (e.late || e.status === 400 || i >= retries.length) throw e;
      await wait(retries[i++]);
      if (!wanted()) throw e;   // a newer alert has taken its place
    }
  }
}

async function sendAlert(alert, { test = false, camera } = {}) {
  const { alarms, zones, options, quiet, own = true } = alert;
  const at = newStamp(), tag = tagOf(alert.tag || at);
  const [time, url, blocked] = await Promise.all([clockTime(), overwatchPage(), test ? new Set() : S.buttonsNeedingPin(zones.map(z => z.zone_raw_id), alarms.map(a => a.id))]);
  const text = typeof alert.text === "function" ? alert.text(time) : alert.text || alarmText(alert, time);
  if (test) text.title = `Test: ${text.title}`;
  const buttons = makeButtons({ options, zones: zones.map(z => ({ id: z.zone_raw_id, name: z.zone_name })), alarms, at, blocked, test });
  const look = { at, tag, url, critical: options.critical, buttons, own };
  remember(at, text.title, options.targets, buttons, tag, own);
  // Taken meanwhile, and added phone by phone: one that cannot be reached holds up nobody else.
  let live = null;      // for the test: a camera that is not shown at once on an iPhone, and why
  let picture = null;   // for the test: what became of the picture, or null when not wanted or nobody can get one
  const shot = options.picture && options.targets.some(isPhone)
    ? takePicture(chosenCamera(camera) || zoneCameras(alert.fresh || [], zones)).then(s => { picture = s ? "sent" : "no camera"; if (s?.slow) live = { camera: S.serverHaStates[s.from]?.attributes?.friendly_name || s.from, slow: s.slow }; return s; }, e => { console.warn(`[HA-Overwatch] Alert picture not sent: ${e.message}`); picture = e.message; return null; })
    : Promise.resolve(null);
  // A quiet update is for phones that show this event already: an email cannot be updated.
  const results = await Promise.all(options.targets.filter(target => !quiet || isPhone(target)).map(async target => {
    const mine = shownOn(tag, target);
    if (quiet && !mine.waiting) { await addPicture([target], text, look, shot); return { target, ok: true }; }
    if (mine) mine.waiting = true;
    try {
      await deliver(target, dressed(target, { ...text, data: phoneData(look) }, own), test ? [] : RETRY_MS, () => !mine || shownOn(tag, target) === mine);
      if (mine && shownOn(tag, target)) shownOn(tag, target).waiting = false;
    }
    catch (e) { console.error(`[HA-Overwatch] Alert to ${target} failed: ${e.message}`); return { target, ok: false, error: e.message }; }
    const s = isPhone(target) && await shot;
    if (s) await update([target], text, { ...look, ...s });
    return { target, ok: true };
  }));
  if (results.length) log(`${quiet ? "Alert updated for" : "Alert sent to"} ${results.filter(r => r.ok).length} of ${results.length}: ${text.title}`);
  return { results, live, picture: results.some(r => r.ok && isPhone(r.target)) ? picture : null };
}

// The same notification again, silently, unless a button on it has been used or a newer alert has replaced it meanwhile.
async function update(phones, text, { note, ...look }) {
  if (note) text = { ...text, message: [text.message, note].filter(Boolean).join("\n") };
  const current = phones.filter(p => { const s = shownOn(look.tag, p); return !s || (s.at === look.at && !s.answered); });
  await Promise.all(current.map(target => post(target, dressed(target, { ...text, data: phoneData({ ...look, quiet: true }) }, look.own)).catch(e => console.warn(`[HA-Overwatch] ${target}: ${e.message}`))));
}

/* A generated automation has sent the words itself and asks for the rest: { at, title, message, options, source, camera }.
 * source is the entity that started it, which gives the zone and the alarms; camera is one chosen in the editor. */
async function answerRequest({ at, title, message, options: raw, source, camera }) {
  const options = cleanOptions(raw), phones = options.targets.filter(isPhone);
  at = Number(at);
  if (!phones.length || !(Math.abs(Date.now() - at) < 60000)) return;
  const { zones, alarms } = S.zonesAndAlarmsOf(String(source || ""));
  const blocked = await S.buttonsNeedingPin(zones.map(z => z.id), alarms.map(a => a.id));
  const buttons = makeButtons({ options, zones, alarms, at, blocked });
  const text = { title: String(title || ""), message: String(message || "") };
  const look = { at, tag: tagOf(at), url: await overwatchPage(), critical: options.critical, buttons };
  remember(at, text.title, phones, buttons);

  const cameras = chosenCamera(camera) || zoneCameras(zones.map(z => ({ zone_raw_id: z.id, matches: [{ entity_id: source }] })));
  const shot = options.picture ? takePicture(cameras).catch(e => { console.warn(`[HA-Overwatch] Notification picture not sent: ${e.message}`); return null; }) : Promise.resolve(null);
  await addPicture(phones, text, look, shot);
}

// Quietly updates a notification: once, with its picture, unless that takes long.
async function addPicture(phones, text, look, shot) {
  const soon = await Promise.race([shot, wait(PICTURE_SOON_MS).then(() => "later")]);
  if (soon === "later" || !soon) await update(phones, text, look);
  const late = soon === "later" ? await shot : soon;
  if (late) await update(phones, text, { ...look, ...late });
}

// Says on the same phones what a button did, in place of the notification it was on. keep(button id): buttons that stay.
async function replyToNotification(at, message, { failed = false, keep = () => false } = {}) {
  const sent = recent.get(at);
  log(`Notification button: ${message}`);
  if (!sent) return;   // the add-on restarted since
  for (const phone of sent.phones) if (!failed && shownOn(sent.tag, phone)) shownOn(sent.tag, phone).answered = true;
  const data = phoneData({ tag: sent.tag, url: await overwatchPage(), quiet: !failed, buttons: sent.buttons.filter(b => keep(b.action)) });
  await Promise.all(sent.phones.map(target => post(target, dressed(target, { title: sent.title, message, data }, sent.own)).catch(e => console.warn(`[HA-Overwatch] ${target}: ${e.message}`))));
}

const chosenCamera = id => (/^camera\.[a-z0-9_]+$/.test(id || "") ? { own: [id], others: [], wanted: id } : null);

/* Cameras of these zones, the newest zones' first. own: part of the device that detected something, others: what else there is,
 * wanted: the one that the picture should be of, also when it is offline. */
function zoneCameras(...sets) {
  const found = sets.map(camerasOf), lead = found.find(f => f.wanted || f.others.length) || { own: [], others: [] };
  const others = [...new Set([...lead.others, ...found.flatMap(f => [...f.own, ...f.others])])].filter(id => !lead.own.includes(id));
  return { own: lead.own.slice(0, 3), others: others.slice(0, 2), wanted: lead.wanted };
}
function camerasOf(zones) {
  const entities = S.haRegistry.entities || [];
  const deviceOf = id => S.cameraMerges.ofCamera(id)?.view.camera || entities.find(e => e.entity_id === id)?.device_id;
  const merged = id => S.cameraMerges.ofDevice(entities.find(e => e.entity_id === id)?.device_id)?.views.map(v => v.camera);
  const seenBy = new Set(zones.flatMap(z => z.matches.flatMap(m => merged(m.entity_id) || deviceOf(m.entity_id))).filter(Boolean));
  const all = S.zoneCameraIds(zones.map(z => z.zone_raw_id)), saw = all.filter(id => seenBy.has(deviceOf(id)));
  const usable = id => S.serverHaStates[S.cameraMerges.working(id)]?.state !== "unavailable";
  return { own: saw.filter(usable), others: all.filter(id => !saw.includes(id) && usable(id)), wanted: saw[0] };
}

// The picture for an alert, or null when there is no camera. Rejects when all of them fail. note: says that it is of another camera.
async function takePicture({ own, others, wanted }) {
  if (!own.length && !others.length) return null;
  S.deleteAlarmPictures("alerts", (name, modified) => Date.now() - modified > KEEP_PICTURES_MS);
  const folder = `alerts/${Date.now()}`;
  const { camera, picture, other } = await alertPicture({
    own, others, log, drop: S.deleteCameraPicture,
    still: c => S.saveCameraPicture(c, folder), video: c => S.saveStreamPicture(c, folder), low: c => S.saveLowPicture(c, folder),
  });
  // Needs a sign-in to Home Assistant, which its phone app has.
  const live = S.liveCamera(camera);
  S.startLiveCamera(live.entity);
  const shown = await S.alertCamera(camera, live.entity, picture.file);
  return {
    camera: shown || live.entity, slow: shown ? null : live.slow || "restart", from: camera, image: picture.media_id.replace("media-source://media_source/", "/media/"),
    ...(other && wanted && { note: `The picture is from ${S.cameraName(camera)}, because ${S.cameraName(wanted)} gave none.` }),
  };
}

async function clockTime() {
  return new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: await S.haTimeZone() });
}

// Where Overwatch opens inside Home Assistant, for a tap on a notification. Asked once.
let _page = null;
async function overwatchPage() {
  if (_page !== null || !process.env.SUPERVISOR_TOKEN) return _page || "";
  try {
    const { slug, ingress_panel } = (await supervisorSelf()).data;
    const [year, month] = (JSON.parse((await S._haApiRequest("GET", "/api/config")).body).version || "").split(".").map(Number);
    _page = ingress_panel ? `/${slug}` : year > 2026 || (year === 2026 && month >= 2) ? `/app/${slug}` : `/hassio/ingress/${slug}`;
  } catch (e) { console.warn("[HA-Overwatch] Notifications will not open Overwatch when tapped:", e.message); }
  return _page || "";
}
function supervisorSelf() {
  return new Promise((resolve, reject) => {
    const req = http.get({ hostname: "supervisor", path: "/addons/self/info", timeout: 3000, headers: { Authorization: `Bearer ${process.env.SUPERVISOR_TOKEN}` } }, res => {
      let body = "";
      res.on("data", c => body += c).on("end", () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    });
    req.on("timeout", () => req.destroy(new Error("no answer from the Supervisor"))).on("error", reject);
  });
}

// Who can be notified: phones (their notify action takes a picture and buttons), then everything that gets the words only.
async function notifyTargets() {
  const isApp = id => (S.haRegistry.entities || []).some(e => e.entity_id === id && e.platform === "mobile_app");
  return (await S.messageTargets()).filter(t => t.id !== "notify.notify" && !isApp(t.id)).map(t => ({ id: t.id, name: t.name === t.id ? null : t.name }));
}

// The "Send test" button: the settings as they are on screen, saved or not. Its buttons do nothing.
async function testNotification({ name, automation, zone_ids, camera, options: raw }) {
  const options = cleanOptions(raw);
  if (!options.targets.length) throw Object.assign(new Error("Choose who to notify first"), { status: 400 });
  const ids = (Array.isArray(zone_ids) ? zone_ids : []).map(String);
  const own = S.loadZones().filter(z => ids.includes(z.id));
  const zone = own.find(z => S.zoneCameraIds([z.id]).length) || own[0] || { id: "none", name: "a zone" };
  const zones = [{ zone_raw_id: zone.id, zone_name: zone.name || zone.id, matches: [{ type: "person", name: "This is only a test" }] }];
  const text = automation ? { title: String(automation), message: "This is only a test." } : null;
  return sendAlert({ alarms: [{ id: "test", name: String(name || "Alarm") }], zones, options, text, own: !automation }, { test: true, camera });
}
