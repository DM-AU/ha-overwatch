/* HA Overwatch server: camera pictures of the zones that set an alarm off.
 * Part of the server, loaded by server.js after camera-snapshots.js. Names shared with other parts are on S (see
 * README.md in this folder).
 *
 * Pictures are saved in Home Assistant's own media folder, which the add-on maps. Home Assistant can then attach them to
 * a message by media id, and nobody can open them without signing in to it (unlike /config/www). */
const fs     = require("fs");
const path   = require("path");
const crypto = require("crypto");
const S = require("./shared");
require("./camera-merges");

const MEDIA_DIR = process.env.OW_MEDIA_DIR || "/media";
const FOLDER = "ha-overwatch";
// HA makes a JPEG smaller in steps, down to the last one that is still at least this wide and high. Some cameras, such as
// UniFi Protect's, choose the size themselves.
const SIZE = { width: 960, height: 960 };
const SMALL = 1000;   // narrower pictures do not show who someone is
const EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

S.zoneCameraIds = zoneCameraIds;
S.detectingCameraIds = detectingCameraIds;
S.otherCameraIds = otherCameraIds;
S.backupCameraIds = backupCameraIds;
S.cameraName = cameraName;
S.saveCameraPicture = saveCameraPicture;
S.saveStreamPicture = saveStreamPicture;
S.saveLowPicture = saveLowPicture;
S.deleteCameraPicture = p => fs.promises.unlink(p.file).catch(() => {});
S.saveMediaFile = saveMediaFile;
S.mediaFile = mediaFile;
S.mediaPath = name => path.join(MEDIA_DIR, FOLDER, name);
S.trimMediaFolder = trimMediaFolder;
S.deleteAlarmPictures = deleteAlarmPictures;

// The cameras of these zones, without hidden ones, each once.
function zoneCameraIds(zoneIds) {
  const zones = S.loadZones().filter(z => zoneIds.includes(z.id));
  return [...new Set(zones.flatMap(z => {
    const hidden = new Set((z.ha_excluded_entities || []).map(String));
    return (z.cameras || []).map(String).filter(id => id.startsWith("camera.") && !hidden.has(id));
  }))];
}

// Who can show what a sensor detected: its own camera when it is part of one, else the cameras of its zone.
function detectingCameraIds(zoneId, sensorId) {
  const cameras = zoneCameraIds([zoneId]), entities = S.haRegistry.entities || [];
  const deviceOf = id => entities.find(e => e.entity_id === id)?.device_id;
  const device = deviceOf(sensorId), merge = device && S.cameraMerges.ofDevice(device);
  if (merge) {   // a merged camera: the picture chosen for it, whichever copy saw something. All of them for one with two lenses
    const shown = merge.views.map(v => v.camera).filter(id => cameras.includes(id));
    if (shown.length) return shown;
  }
  const own = device && cameras.find(id => deviceOf(id) === device);   // one: the others are streams of the same picture
  return own ? [own] : cameras;
}

// The cameras of these zones apart from `seen`, one for each device: the others are streams of the same picture.
function otherCameraIds(zoneIds, seen) {
  const entities = S.haRegistry.entities || [];
  const deviceOf = id => S.cameraMerges.ofCamera(id)?.view.camera || entities.find(e => e.entity_id === id)?.device_id || id;
  const had = new Set(seen.map(deviceOf));
  return zoneCameraIds(zoneIds).filter(id => !had.has(deviceOf(id)) && had.add(deviceOf(id)));
}

// Where else a picture can come from when these cameras of a zone give none, best first: { id, same: another stream of one of them }.
function backupCameraIds(zoneId, cameras) {
  const deviceOf = id => (S.haRegistry.entities || []).find(e => e.entity_id === id)?.device_id || id;
  const mine = new Set(cameras.map(deviceOf));
  const same = zoneCameraIds([zoneId]).filter(id => !cameras.includes(id) && mine.has(deviceOf(id))).slice(0, 1);
  // The other copy of a merged camera shows the same, also when no zone lists it.
  const copies = cameras.flatMap(id => { const m = S.cameraMerges.ofCamera(id); return m ? [m.view.backup, m.view.camera].filter(c => c && c !== S.cameraMerges.working(id)) : []; });
  return [...new Set([...copies, ...same])].map(id => ({ id, same: true })).concat( ...otherCameraIds([zoneId], cameras).map(id => ({ id, same: false })));
}

// Takes a picture now and saves it in `folder`, such as "incidents/abc". Resolves to
// { entity_id, name, at, file, media_id, content_type, bytes }. Rejects when the camera or the media folder fails.
async function saveCameraPicture(entity, folder, size = SIZE) {
  if (!fs.existsSync(MEDIA_DIR)) throw new Error("Home Assistant's media folder is not available");
  const { buf, contentType, askedAt } = await S.fetchReportStill(S.cameraMerges.working(entity), size);
  return savePicture(entity, folder, askedAt, buf, contentType);
}

// The small stream of a camera, or of another copy of it, for a still picture that comes sooner. UniFi Protect gives the same
// still for every stream, so its small ones are no help.
function lowCameraId(entity) {
  const merge = S.cameraMerges.ofCamera(entity), protect = id => (S.haRegistry.entities || []).find(e => e.entity_id === id)?.platform === "unifiprotect";
  for (const id of new Set([S.cameraMerges.working(entity), entity, merge?.view.camera, merge?.view.backup].filter(Boolean))) {
    const low = S.smallStreamOf(id);
    if (low && low !== id && !protect(low)) return low;
  }
  return null;
}
// Resolves to null when there is none.
async function saveLowPicture(entity, folder) {
  const low = lowCameraId(entity);
  if (!low) return null;
  const { buf, contentType, askedAt } = await S.fetchReportStill(low, SIZE);
  return { ...await savePicture(entity, folder, askedAt, buf, contentType), low: true };
}

/* A sharp picture from the camera's live video, for cameras that only give small pictures. The integration takes it
 * (integration/ha_overwatch/still.py) and refuses when it cannot be sure that it is undamaged (D-084). It is from a few seconds
 * later, and longer when the video still has to start. */
async function saveStreamPicture(entity, folder) {
  const { buf, contentType, ageMs } = await S.fetchSnapshotFromHA(S.cameraMerges.working(entity), null, { path: `/api/ha_overwatch/still/${S.cameraMerges.working(entity)}`, timeoutMs: 25000 });
  return savePicture(entity, folder, Date.now() - ageMs, buf, contentType);
}

async function savePicture(entity, folder, at, buf, contentType) {
  const type = String(contentType).split(";")[0].trim().toLowerCase();
  if (!EXTENSIONS[type]) throw new Error(`${entity} sent ${type}, not a picture`);
  const { file, media_id } = await saveMediaFile(`${folder}/${at}-${crypto.randomBytes(4).toString("hex")}.${EXTENSIONS[type]}`, buf);
  const width = type === "image/jpeg" ? jpegWidth(buf) : 0;
  return { entity_id: entity, name: cameraName(entity), at, file, media_id, content_type: type, bytes: buf.length, ...(width && width < SMALL && { small: true }) };
}

// The camera's own name, without the stream's: "Porch", not "Porch High resolution channel".
function cameraName(entity) {
  const merged = S.cameraMerges.nameOf(entity);
  if (merged) return merged;
  const friendly = S.serverHaStates[entity]?.attributes?.friendly_name || entity;
  const id = (S.haRegistry.entities || []).find(e => e.entity_id === entity)?.device_id;
  const device = id && (S.haRegistry.devices || []).find(d => d.id === id), name = device && (device.name_by_user || device.name);
  return name && friendly.toLowerCase().startsWith(name.toLowerCase()) ? name : friendly;
}

function jpegWidth(buf) {
  for (let i = 2; i + 9 < buf.length && buf[i] === 0xff;) {
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return buf.readUInt16BE(i + 7);
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return 0;
}

// Where a file goes, such as "incidents/abc/report.pdf". Its folder is made.
async function mediaFile(name) {
  const file = path.join(MEDIA_DIR, FOLDER, name);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  return { file, media_id: `media-source://media_source/local/${FOLDER}/${name}` };
}
async function saveMediaFile(name, data) {
  const saved = await mediaFile(name);
  await fs.promises.writeFile(saved.file, data);
  return saved;
}

// Deletes the oldest folders directly under `folder` until the rest take no more than maxBytes. keep(name): not that one.
function trimMediaFolder(folder, maxBytes, keep) {
  const root = path.join(MEDIA_DIR, FOLDER, folder);
  let dirs;
  try {
    dirs = fs.readdirSync(root).map(name => {
      const dir = path.join(root, name);
      return { name, modified: fs.statSync(dir).mtimeMs, bytes: fs.readdirSync(dir).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0) };
    }).sort((a, b) => b.modified - a.modified);
  } catch { return; }
  let total = 0;
  const old = new Set(dirs.filter(d => (total += d.bytes) > maxBytes && !keep(d.name)).map(d => d.name));
  if (old.size) deleteAlarmPictures(folder, name => old.has(name));
}

// Deletes the folders directly under `folder` for which old(name, modified ms) is true.
function deleteAlarmPictures(folder, old) {
  const root = path.join(MEDIA_DIR, FOLDER, folder);
  let names;
  try { names = fs.readdirSync(root); } catch { return; }
  for (const name of names) {
    const dir = path.join(root, name);
    try { if (old(name, fs.statSync(dir).mtimeMs)) fs.rmSync(dir, { recursive: true, force: true }); }
    catch (e) { console.warn(`[HA-Overwatch] Could not delete ${dir}: ${e.message}`); }
  }
}
