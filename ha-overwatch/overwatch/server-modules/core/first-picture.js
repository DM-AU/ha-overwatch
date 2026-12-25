/* HA Overwatch server: the picture of a detection for the incident report. No I/O of its own, tested by
 * scripts/test-alarm-incidents.js. */

/* The first picture of a detection matters most, so it is asked for again when it fails at once, and from the live video too when
 * it is slow or small. One that fails late is not asked for again: the camera is too busy, and that makes it worse (D-097).
 * Every one that arrives is kept. Resolves to those.
 * low: asks for a small picture when nothing has come after lowMs, null when there is none. It is only used when nothing better
 * comes, else drop() gets it. lowHere(): it has come. */
async function firstPicture({ now, sharp, low = null, drop = () => {}, lowHere = () => {}, add, log: say, slowMs = 2000, againMs = 500, lowMs = 2500, lateMs = 3000 }) {
  const got = [];
  let live = null, spare = null;
  const asked = Date.now();
  const keep = p => { got.push(add(p)); };
  const video = () => (live ||= sharp().then(keep, e => say(`No picture from the live video: ${e.message}`)));
  const slow = setTimeout(video, slowMs);
  const askLow = () => (spare ||= low().then(p => { if (p) lowHere(); return p; }, e => { say(`No small picture either: ${e.message}`); return null; }));
  const waiting = low && setTimeout(() => { if (!got.length) askLow(); }, lowMs);
  await now().catch(async e => {
    if (Date.now() - asked >= lateMs) throw e;
    say(`The picture failed, trying again: ${e.message}`);
    await new Promise(r => setTimeout(r, againMs));
    return now();
  }).then(keep, e => say(`No picture: ${e.message}`));
  clearTimeout(slow);
  if (!got.some(p => !p.small)) await video();
  await live;
  clearTimeout(waiting);
  if (low && (spare || !got.length)) {
    const p = await askLow();
    if (p && got.length) drop(p); else if (p) keep(p);
  }
  return got;
}

module.exports = { firstPicture };
