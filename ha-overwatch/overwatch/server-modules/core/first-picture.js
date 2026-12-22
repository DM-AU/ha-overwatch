/* HA Overwatch server: the picture of a detection for the incident report. No I/O of its own, tested by
 * scripts/test-alarm-incidents.js. */

/* The first picture of a detection matters most, so it is asked for again when it fails, and from the live video too when it
 * is slow or small. Every one that arrives is kept. Resolves to those. */
async function firstPicture({ now, sharp, add, log: say, slowMs = 2000, againMs = 500 }) {
  const got = [];
  let live = null;
  const keep = p => { got.push(add(p)); };
  const video = () => (live ||= sharp().then(keep, e => say(`No picture from the live video: ${e.message}`)));
  const slow = setTimeout(video, slowMs);
  await now().catch(async e => {
    say(`The picture failed, trying again: ${e.message}`);
    await new Promise(r => setTimeout(r, againMs));
    return now();
  }).then(keep, e => say(`No picture: ${e.message}`));
  clearTimeout(slow);
  if (!got.some(p => !p.small)) await video();
  await live;
  return got;
}

module.exports = { firstPicture };
