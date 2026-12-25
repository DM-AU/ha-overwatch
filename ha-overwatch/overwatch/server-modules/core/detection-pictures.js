/* HA Overwatch server: the pictures of detections that are reported without an alarm (D-090). No I/O of its own, tested by
 * scripts/test-detection-reports.js. Every detection gets a picture, or a note that says why it has none. When it starts, the
 * other cameras nearby take one too (D-093). */
const { firstPicture } = require("./first-picture");

const GAP_MS = 8000;        // UniFi Protect refuses quicker requests
const GIVE_UP_MS = 40000;   // a camera that never answers must not keep the note away
const AROUND_GAP_MS = 30000;   // the other cameras nearby: not again this soon
const BACKUP_MS = 5000;     // no picture by then, not even a small one: also ask another camera, before what was detected is gone

/* deps: camerasOf(zone id, sensor id) -> [camera ids], aroundOf(zone id, [camera ids], alarms) -> [other camera ids nearby], detecting(sensor id) -> true | false | null, backupsOf(zone id, [camera ids]) -> [{ id, same: another stream of one of these cameras }],
 *       still(camera), video(camera) -> promise of a picture, low(camera) -> promise of a small one or null, offline(camera) -> true | false, nameOf(camera), log(text),
 *       remove(picture), note(key, text), add(key, picture, backup: it is from another camera and a note says so, around: from another camera nearby) */
function createDetectionPictures(deps) {
  const { gapMs = GAP_MS, backupMs = BACKUP_MS, giveUpMs = GIVE_UP_MS, videoMs = 1000, againMs = 500, lowMs, now = Date.now } = deps;
  const shots = new Map(), small = new Set();   // small: cameras that only give small stills

  // One round of pictures from a camera, for every detection that wants one within the gap.
  function shoot(camera, key) {
    const last = shots.get(camera);
    if (last && !last.around && now() - last.at < gapMs) {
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
      if (p.small && !p.low) small.add(camera);
      shot.got.push(p);
      for (const k of shot.keys) deps.add(k, p);
      return p;
    };
    shot.done = firstPicture({ low: deps.low && (() => deps.low(camera)), drop: deps.remove, lowHere: () => { shot.low = true; }, lowMs, now: watch(deps.still), sharp: watch(deps.video, true), add, log: text => deps.log(`${text} (${camera})`), slowMs: small.has(camera) ? 0 : videoMs, againMs });
    return shot;
  }

  // One picture from another camera nearby. One it took lately does as well.
  async function shootAround(camera, key) {
    const last = shots.get(camera);
    if (last && now() - last.at < (last.around ? AROUND_GAP_MS : gapMs)) {
      await last.done;
      if (last.got.length) deps.add(key, last.got.find(p => !p.small) || last.got[0], false, true);
      return;
    }
    const shot = { at: now(), camera, keys: [], got: [], around: true };
    shots.set(camera, shot);
    shot.done = deps.still(camera).then(p => { shot.got.push(p); }, e => deps.log(`No picture from ${camera}, which is nearby: ${e.message}`));
    await shot.done;
    if (shot.got.length) deps.add(key, shot.got[0], false, true);
  }

  const why = s => deps.offline(s.camera) ? "it is offline" : s.late ? "it did not answer in time" : s.damaged ? "its video was damaged" : "it could not be reached";

  async function take({ key, entity, zoneId, at, first, alarms }) {
    const cameras = deps.camerasOf(zoneId, entity).slice(0, 3);
    if (first) for (const c of deps.aroundOf?.(zoneId, cameras, alarms) || []) shootAround(c, key).catch(e => deps.log(e.message));
    if (!cameras.length) return deps.note(key, "No picture: this zone has no camera that is turned on.");
    const mine = cameras.map(c => shoot(c, key)), has = () => mine.some(s => s.got.length);
    // A picture shared with an earlier detection, such as the door opening, may be from before this one: take another.
    for (const s of mine) if (first && s.at < at - 1000) setTimeout(() => { if (deps.detecting?.(entity) !== false) shoot(s.camera, key); }, Math.max(0, s.at + gapMs - now()) + 50);
    let backups = null;
    const askBackups = () => (backups ||= Promise.all(deps.backupsOf(zoneId, cameras).slice(0, 2).map(b => deps.still(b.id).then(p => ({ ...b, p }), e => deps.log(`No picture from ${b.id} either: ${e.message}`)))).then(x => x.filter(Boolean)));
    const timer = setTimeout(() => { if (!has() && !mine.some(s => s.low)) askBackups(); }, backupMs);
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
