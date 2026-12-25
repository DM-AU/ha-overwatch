/* HA Overwatch server: the pictures of detections that are reported without an alarm (D-090). No I/O of its own, tested by
 * scripts/test-detection-reports.js. Every detection gets a picture, or a note that says why it has none. */
const { firstPicture } = require("./first-picture");

const GAP_MS = 8000;        // UniFi Protect refuses quicker requests
const GIVE_UP_MS = 40000;   // a camera that never answers must not keep the note away
const BACKUP_MS = 4000;     // no picture by then: also ask another camera, before what was detected is gone

/* deps: camerasOf(zone id, sensor id) -> [camera ids], backupsOf(zone id, [camera ids]) -> [{ id, same: another stream of one of these cameras }],
 *       still(camera), video(camera) -> promise of a picture, offline(camera) -> true | false, nameOf(camera), log(text),
 *       remove(picture), note(key, text), add(key, picture, backup: it is from another camera and a note says so) */
function createDetectionPictures(deps) {
  const { gapMs = GAP_MS, backupMs = BACKUP_MS, giveUpMs = GIVE_UP_MS, videoMs = 1000, againMs = 500, now = Date.now } = deps;
  const shots = new Map(), small = new Set();   // small: cameras that only give small stills

  // One round of pictures from a camera, for every detection that wants one within the gap.
  function shoot(camera, key) {
    const last = shots.get(camera);
    if (last && now() - last.at < gapMs) {
      if (!last.keys.includes(key)) { last.keys.push(key); for (const p of last.got) deps.add(key, p); }
      return last;
    }
    const shot = { at: now(), camera, keys: [key], got: [], late: false, damaged: false };
    shots.set(camera, shot);
    const watch = (ask, video) => () => ask(camera).catch(e => {
      if (video && e.statusCode === 502) shot.damaged = true;
      else if (!video && (/timeout/.test(e.message) || [500, 504].includes(e.statusCode))) shot.late = true;   // Home Assistant answers 500 when a camera gives it nothing in time
      throw e;
    });
    const add = p => {
      if (p.small) small.add(camera);
      shot.got.push(p);
      for (const k of shot.keys) deps.add(k, p);
      return p;
    };
    shot.done = firstPicture({ now: watch(deps.still), sharp: watch(deps.video, true), add, log: text => deps.log(`${text} (${camera})`), slowMs: small.has(camera) ? 0 : videoMs, againMs });
    return shot;
  }

  const why = s => deps.offline(s.camera) ? "it is offline" : s.late ? "it did not answer in time" : s.damaged ? "its video was damaged" : "it could not be reached";

  async function take({ key, entity, zoneId }) {
    const cameras = deps.camerasOf(zoneId, entity).slice(0, 3);
    if (!cameras.length) return deps.note(key, "No picture: this zone has no camera that is turned on.");
    const mine = cameras.map(c => shoot(c, key)), has = () => mine.some(s => s.got.length);
    let backups = null;
    const askBackups = () => (backups ||= Promise.all(deps.backupsOf(zoneId, cameras).slice(0, 2).map(b => deps.still(b.id).then(p => ({ ...b, p }), e => deps.log(`No picture from ${b.id} either: ${e.message}`)))).then(x => x.filter(Boolean)));
    const timer = setTimeout(() => { if (!has()) askBackups(); }, backupMs);
    let giveUp;
    await Promise.race([Promise.all(mine.map(s => s.done)), new Promise(r => { giveUp = setTimeout(r, giveUpMs); })]);
    clearTimeout(giveUp);
    clearTimeout(timer);
    if (has()) { for (const b of await backups || []) deps.remove(b.p); return; }
    const reason = `${mine.map(s => `${deps.nameOf(s.camera)} gave no picture: ${why(s)}`).join(". ")}.`;
    const got = await askBackups(), same = got.filter(b => b.same), use = same.length ? same : got;
    if (!same.length) deps.note(key, got.length ? `${reason} The picture is from another camera in the zone.` : reason);
    for (const b of got) if (use.includes(b)) deps.add(key, b.p, !b.same); else deps.remove(b.p);
  }

  return { take };
}

module.exports = { createDetectionPictures };
