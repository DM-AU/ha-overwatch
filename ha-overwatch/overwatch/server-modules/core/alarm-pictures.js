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
const SIZE = 960;   // HA halves a JPEG until just above this, so a picture stays small enough to send
const EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

S.zoneCameraIds = zoneCameraIds;
S.saveCameraPicture = saveCameraPicture;
S.saveMediaFile = saveMediaFile;
S.deleteAlarmPictures = deleteAlarmPictures;

// The cameras of these zones, without hidden ones, each once.
function zoneCameraIds(zoneIds) {
  const zones = S.loadZones().filter(z => zoneIds.includes(z.id));
  return [...new Set(zones.flatMap(z => {
    const hidden = new Set((z.ha_excluded_entities || []).map(String));
    return (z.cameras || []).map(String).filter(id => id.startsWith("camera.") && !hidden.has(id));
  }))];
}

// Takes a picture now and saves it in `folder`, such as "incidents/abc". Resolves to
// { entity_id, name, at, file, media_id, content_type, bytes }. Rejects when the camera or the media folder fails.
async function saveCameraPicture(entity, folder) {
  if (!fs.existsSync(MEDIA_DIR)) throw new Error("Home Assistant's media folder is not available");
  const at = Date.now();
  const { buf, contentType } = await S.fetchSnapshotFromHA(entity, { width: SIZE, height: SIZE });
  const type = String(contentType).split(";")[0].trim().toLowerCase();
  if (!EXTENSIONS[type]) throw new Error(`${entity} sent ${type}, not a picture`);
  const { file, media_id } = await saveMediaFile(`${folder}/${at}-${crypto.randomBytes(4).toString("hex")}.${EXTENSIONS[type]}`, buf);
  return { entity_id: entity, name: S.serverHaStates[entity]?.attributes?.friendly_name || entity, at, file, media_id, content_type: type, bytes: buf.length };
}

// name: such as "incidents/abc/report.pdf"
async function saveMediaFile(name, data) {
  const file = path.join(MEDIA_DIR, FOLDER, name);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file, data);
  return { file, media_id: `media-source://media_source/local/${FOLDER}/${name}` };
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
