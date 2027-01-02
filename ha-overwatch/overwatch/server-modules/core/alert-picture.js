/* HA Overwatch server: which camera's picture goes with a phone alert (D-140). No I/O of its own, tested by
 * scripts/test-alert-picture.js. The camera that detected something is asked in every way there is before another camera of
 * the zone is used, because an alert about one place with a picture of another misleads. */

const wait = (ms, value) => new Promise(r => { setTimeout(r, ms, value).unref?.(); });

/* own: cameras that detected something, best first; others: what else shows the zone. still, video and low(camera) give a
 * promise of a picture; low's is null when there is no small stream. drop(picture): one that came too late.
 * Resolves to { camera, picture, other: not one of own }, or null without cameras. Rejects when none gives a picture. */
async function alertPicture({ own, others, still, video, low, drop = () => {}, log = () => {}, videoMs = 1000, lowMs = 2500, giveUpMs = 20000 }) {
  let failed = null;
  for (const camera of own) {
    try { return { camera, picture: await soonest(camera), other: false }; }
    catch (e) { failed = e; log(`No alert picture from ${camera}: ${e.message}`); }
  }
  for (const camera of others) {
    try { return { camera, picture: await still(camera), other: true }; }
    catch (e) { failed = e; log(`No alert picture from ${camera}: ${e.message}`); }
  }
  if (failed) throw failed;
  return null;

  // The first picture of the camera's still, its live video and its small stream. The last two only when the still is slow or fails.
  async function soonest(camera) {
    let done = false, first = null;
    const reasons = [], stillFailed = {};
    const gone = new Promise(r => { stillFailed.tell = r; });
    const ask = (way, name) => way(camera).then(p => {
      if (!p) throw new Error("there is none");
      if (done) drop(p); else { done = true; first = p; }
    }).catch(e => { reasons.push(`${name}: ${e.message}`); });
    const later = (ms, way, name) => Promise.race([wait(ms), gone]).then(() => done ? null : ask(way, name));
    const now = ask(still, "picture").then(() => { if (!first) stillFailed.tell(); });
    const all = [now, later(videoMs, video, "live video"), later(lowMs, low, "small stream")];
    await Promise.race([new Promise(r => { all.forEach(a => a.then(() => { if (done) r(); })); }), Promise.all(all), wait(giveUpMs)]);
    done = true;
    if (!first) throw new Error(reasons.join(", ") || "no answer in time");
    return first;
  }
}

module.exports = { alertPicture };
