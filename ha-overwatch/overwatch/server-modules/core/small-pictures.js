/* HA Overwatch server: smaller copies of camera pictures, for a report with hundreds of them (D-108). Uses djpeg and cjpeg from
 * libjpeg-turbo, which the add-on's image has. Where they are missing, or a picture cannot be read, the original is used. */
const fs = require("fs");
const { spawn } = require("child_process");

const WIDTH = 800, QUALITY = 72, SMALL_BYTES = 70000, TIMEOUT_MS = 15000, AT_ONCE = 3;

// How wide a JPEG is, from its header. 0: it cannot be told.
function jpegWidth(buf) {
  if (buf.length < 4 || buf.readUInt16BE(0) !== 0xffd8) return 0;
  for (let i = 2; i + 9 < buf.length && buf[i] === 0xff;) {
    const mark = buf[i + 1];
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return buf.readUInt16BE(i + 7);
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return 0;
}

// djpeg reads the picture at n/8 of its size, which is fast also for a very large one, and cjpeg writes it.
function convert(from, to, eighths) {
  return new Promise((resolve, reject) => {
    const read = spawn("djpeg", ["-scale", `${eighths}/8`, from], { stdio: ["ignore", "pipe", "ignore"] });
    const write = spawn("cjpeg", ["-quality", String(QUALITY), "-optimize", "-outfile", to], { stdio: ["pipe", "ignore", "ignore"] });
    const codes = [], stop = e => { clearTimeout(timer); read.kill(); write.kill(); reject(e); };
    const timer = setTimeout(() => stop(new Error("it took too long")), TIMEOUT_MS);
    for (const p of [read, write]) {
      p.on("error", stop);
      p.on("close", code => { codes.push(code); if (codes.length === 2) { if (codes.some(c => c)) stop(new Error("it cannot be read")); else { clearTimeout(timer); resolve(); } } });
    }
    read.stdout.on("error", () => {});
    write.stdin.on("error", () => {});
    read.stdout.pipe(write.stdin);
  });
}

let missing = false;   // the tools are not there: that does not change while this runs
// The copy stands beside the original, so it is deleted with it. Returns the picture, with the copy's file, media_id and bytes.
async function smaller(p) {
  if (missing || p.bytes <= SMALL_BYTES || !/\.jpe?g$/i.test(p.file || "") || !/\.jpe?g$/i.test(p.media_id || "")) return p;
  const named = name => name.replace(/\.jpe?g$/i, "-s.jpg"), file = named(p.file), copy = async () => ({ ...p, file, media_id: named(p.media_id), bytes: (await fs.promises.stat(file)).size });
  try { return await copy(); } catch { /* not made yet */ }
  const part = `${file}.${process.pid}.tmp`;
  try {
    const handle = await fs.promises.open(p.file), head = Buffer.alloc(65536);
    try { await handle.read(head, 0, head.length, 0); } finally { await handle.close(); }
    await convert(p.file, part, Math.min(8, Math.max(1, Math.ceil((8 * WIDTH) / (jpegWidth(head) || WIDTH)))));
    if ((await fs.promises.stat(part)).size >= p.bytes) throw new Error("it would not be smaller");
    await fs.promises.rename(part, file);
    return await copy();
  } catch (e) {
    if (e.code === "ENOENT" && /spawn/.test(e.syscall || "")) { missing = true; console.warn("[HA-Overwatch] Report pictures cannot be made smaller: djpeg and cjpeg are missing"); }
    fs.promises.rm(part, { force: true }).catch(() => {});
    return p;
  }
}

// pictures: from one or more reports. Returns a Map of each one's file to its smaller copy, or to itself.
async function smallerPictures(pictures) {
  const left = [...new Map(pictures.map(p => [p.file, p])).values()], made = new Map();
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let p; (p = left.shift());) made.set(p.file, await smaller(p)); }));
  return made;
}

// The copy takes the place of the original, which is then gone.
async function smallerInPlace(file, bytes) {
  const made = await smaller({ file, media_id: file, bytes });
  if (made.file !== file) await fs.promises.rename(made.file, file).catch(() => {});
}

module.exports = { smallerPictures, smallerInPlace, jpegWidth };
