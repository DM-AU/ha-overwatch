/* HA Overwatch server: which camera a phone plays live when a notification is opened (D-053). The main camera can be 4K or
 * more, which takes long to start on a phone. Names shared with other parts are on S (see README.md in this folder). */
const fs = require("fs");
const S = require("./shared");
const { jsonFile } = require("./json-file");
require("./camera-merges");

S.liveCamera = liveCamera;
S.smallStreamOf = smallStreamOf;
S.startLiveCamera = startLiveCamera;
S.alertCamera = alertCamera;

const STREAMS = 2;   // Home Assistant's camera feature flag for live video
const lowResMap = jsonFile("cam_low_res.json");   // chosen in the Zone Editor: { main camera: low-res camera }
const NAMES = [["high_resolution", "low_resolution"], ["clear", "fluent"], ["mainstream", "substream"], ["main_stream", "sub_stream"]];

const attrs = id => S.serverHaStates[id]?.attributes || {};
const usable = id => !!S.serverHaStates[id] && S.serverHaStates[id].state !== "unavailable";
const streams = id => (Number(attrs(id).supported_features) & STREAMS) !== 0;

/* { entity, slow }: slow is null, "large" when only the full-size camera is there, or "no video" when it has no live video, so
 * the phone gets one picture after another. The camera chosen in the Zone Editor, else the smaller one of the same device. */
function liveCamera(main) {
  main = S.cameraMerges.working(main);
  const low = smallStreamOf(main);
  if (low) return { entity: low, slow: streams(low) ? null : "no video" };
  return { entity: main, slow: !streams(main) ? "no video" : attrs(main).width > 1920 || attrs(main).height > 1920 ? "large" : null };
}

// The camera chosen as low-res in the Zone Editor, else the smaller stream of the same device, or undefined. For this very copy of a merged camera.
function smallStreamOf(id) { return [(lowResMap.load() || {})[id], smallerSibling(id)].find(x => x && usable(x)); }

function smallerSibling(main) {
  const all = S.haRegistry.entities || [];
  const device = all.find(e => e.entity_id === main)?.device_id;
  if (!device) return null;
  const others = all.filter(e => e.device_id === device && e.entity_id !== main && e.entity_id.startsWith("camera.") && usable(e.entity_id) && streams(e.entity_id)).map(e => e.entity_id);
  // The same view: a device can have several lenses, so the shape must match, or else the name but for "high" or "low".
  const { width, height } = attrs(main);
  if (width && height) {
    const same = others.filter(id => attrs(id).width < width && Math.abs(attrs(id).width / attrs(id).height - width / height) < 0.05);
    if (same.length) return same.sort((a, b) => attrs(a).width - attrs(b).width)[0];
  }
  return NAMES.filter(([high]) => main.includes(high)).map(([high, low]) => main.replace(high, low)).find(id => others.includes(id)) || null;
}

// Home Assistant takes seconds to start live video. Asked for as the notification goes out, it is running when that is opened;
// Home Assistant stops it again by itself after about half a minute without viewers.
function startLiveCamera(entity) {
  if (streams(entity)) S.haWsRequest({ type: "camera/stream", entity_id: entity, format: "hls" }, 15000).catch(e => console.warn(`[HA-Overwatch] Live video of ${entity} did not start: ${e.message}`));
}

/* The camera a notification names, so that an iPhone shows this picture at once and then live pictures instead of waiting for
 * live video (D-064, integration/ha_overwatch/camera.py). null when the integration cannot, such as before Home Assistant was
 * restarted after an update; the notification then names the live camera itself. */
async function alertCamera(camera, live, file) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("no answer from Home Assistant")), 3000); });
  try {
    const picture = (await fs.promises.readFile(file)).toString("base64");
    const r = await Promise.race([S._haApiRequest("POST", "/api/ha_overwatch/alert-camera", { camera, live, picture }), late]);
    if (r.status !== 200) throw new Error(`Home Assistant answered ${r.status}`);
    return JSON.parse(r.body).entity_id || null;
  } catch (e) { console.warn(`[HA-Overwatch] The alert shows live video of ${live}, not its picture first: ${e.message}`); return null; }
  finally { clearTimeout(timer); }
}
