/* HA Overwatch server: keeps the folders of report pictures, one for each day, within the room they may take, for as many days as
 * possible (D-113). A full folder used to lose whole days at once, although the pictures are what a report is about. Tested by
 * scripts/test-picture-room.js. */
const fs = require("fs");
const path = require("path");
const { smallerInPlace } = require("./small-pictures");

const GB = 1024 ** 3, LEAST = GB, MOST = 5 * GB, SHARE = 0.1;   // a tenth of what is free, within these
const SMALL = "small.txt";   // in a folder whose pictures were made smaller, so that they are not made worse again

const sizeOf = file => { try { return fs.statSync(file).size; } catch { return 0; } };
const filesIn = dir => { try { return fs.readdirSync(dir).map(name => ({ name, file: path.join(dir, name), bytes: sizeOf(path.join(dir, name)) })); } catch { return []; } };
const daysIn = root => { try { return fs.readdirSync(root).filter(n => fs.statSync(path.join(root, n)).isDirectory()).sort(); } catch { return []; } };

// How many bytes the folder may take on this disk.
function roomFor(root) {
  try {
    const { bavail, bsize } = fs.statfsSync(root), used = daysIn(root).reduce((n, d) => n + filesIn(path.join(root, d)).reduce((m, f) => m + f.bytes, 0), 0);
    return Math.min(MOST, Math.max(LEAST, (bavail * bsize + used) * SHARE));
  } catch { return LEAST; }
}

/* root: a folder with one folder for each day, named by its date. keep: the name of the one that is not touched, today's. Until all
 * fits, the oldest first: the PDFs go, which have the same pictures again; then the pictures are made smaller; then whole days go. */
async function makeRoom(root, { maxBytes = roomFor(root), keep = "", shrink = smallerInPlace, log = () => {} } = {}) {
  const names = daysIn(root), all = new Map(names.map(n => [n, filesIn(path.join(root, n))]));
  let total = [...all.values()].flat().reduce((n, f) => n + f.bytes, 0);
  const old = names.filter(n => n !== keep);
  // The age of a folder is its date of change, by which old ones are deleted: it stays what it was.
  const sameAge = async (dir, change) => { const { atime, mtime } = await fs.promises.stat(dir); await change(); await fs.promises.utimes(dir, atime, mtime); };
  for (const n of old) {
    if (total <= maxBytes) return;
    await sameAge(path.join(root, n), async () => { for (const f of all.get(n).filter(f => f.name.endsWith(".pdf"))) { await fs.promises.rm(f.file, { force: true }); total -= f.bytes; } });
  }
  for (const n of old) {
    if (total <= maxBytes) return;
    if (all.get(n).some(f => f.name === SMALL)) continue;
    const dir = path.join(root, n);
    await sameAge(dir, async () => {
      for (const f of all.get(n).filter(f => /\.jpe?g$/i.test(f.name) && !/-s\.jpe?g$/i.test(f.name))) { await shrink(f.file, f.bytes); }
      await fs.promises.writeFile(path.join(dir, SMALL), "The pictures in this folder were made smaller to keep them longer.\n");
    });
    total += filesIn(dir).reduce((m, f) => m + f.bytes, 0) - all.get(n).filter(f => !f.name.endsWith(".pdf")).reduce((m, f) => m + f.bytes, 0);
  }
  for (const n of old) {
    if (total <= maxBytes) return;
    const dir = path.join(root, n);
    total -= filesIn(dir).reduce((m, f) => m + f.bytes, 0);
    await fs.promises.rm(dir, { recursive: true, force: true });
    log(`The report pictures of ${n} were deleted to make room`);
  }
}

module.exports = { makeRoom, roomFor };
