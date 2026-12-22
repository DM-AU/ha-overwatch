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

const MEDIA_DIR = process.env.OW_MEDIA_DIR || "/media";
const FOLDER = "ha-overwatch";
// HA makes a JPEG smaller in steps, down to the last one that is still at least this wide and high. Some cameras, such as
// UniFi Protect's, choose the size themselves.
const SIZE = { width: 960, height: 960 };
const EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

S.zoneCameraIds = zoneCameraIds;
S.detectingCameraIds = detectingCameraIds;
S.saveCameraPicture = saveCameraPicture;
S.saveMediaFile = saveMediaFile;
S.mediaFile = mediaFile;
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
  const device = deviceOf(sensorId);
  const own = device && cameras.find(id => deviceOf(id) === device);   // one: the others are streams of the same picture
  return own ? [own] : cameras;
}

// Takes a picture now and saves it in `folder`, such as "incidents/abc". Resolves to
// { entity_id, name, at, file, media_id, content_type, bytes }. Rejects when the camera or the media folder fails.
async function saveCameraPicture(entity, folder, size = SIZE) {
  if (!fs.existsSync(MEDIA_DIR)) throw new Error("Home Assistant's media folder is not available");
  const at = Date.now();
  const { buf, contentType } = await S.fetchSnapshotFromHA(entity, size);
  const type = String(contentType).split(";")[0].trim().toLowerCase();
  if (!EXTENSIONS[type]) throw new Error(`${entity} sent ${type}, not a picture`);
  const { file, media_id } = await saveMediaFile(`${folder}/${at}-${crypto.randomBytes(4).toString("hex")}.${EXTENSIONS[type]}`, buf);
  return { entity_id: entity, name: S.serverHaStates[entity]?.attributes?.friendly_name || entity, at, file, media_id, content_type: type, bytes: buf.length };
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
