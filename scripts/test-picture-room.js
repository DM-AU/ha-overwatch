// Tests core/picture-room.js: what goes first when the folder of report pictures is full.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { makeRoom, roomFor } = require("../ha-overwatch/overwatch/server-modules/core/picture-room");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ow-room-"));
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));
const days = ["2026-05-01", "2026-05-02", "2026-05-03"], age = new Date("2026-05-01T10:00:00Z");
for (const d of days) {
  fs.mkdirSync(path.join(root, d));
  fs.writeFileSync(path.join(root, d, "a.jpg"), Buffer.alloc(1000));
  fs.writeFileSync(path.join(root, d, "report-1.pdf"), Buffer.alloc(3000));
  fs.utimesSync(path.join(root, d), age, age);
}
const has = (d, f) => fs.existsSync(path.join(root, days[d], f)), keep = days[2];
let shrunk = [];
const shrink = async file => { shrunk.push(file); fs.writeFileSync(file, Buffer.alloc(100)); };

(async () => {
  await makeRoom(root, { maxBytes: 12000, keep, shrink });
  assert.ok(days.every((_, i) => has(i, "report-1.pdf")), "it fits: nothing goes");
  await makeRoom(root, { maxBytes: 9500, keep, shrink });
  assert.deepStrictEqual([has(0, "report-1.pdf"), has(1, "report-1.pdf"), has(0, "a.jpg"), shrunk.length], [false, true, true, 0], "the oldest PDF first");
  assert.strictEqual(fs.statSync(path.join(root, days[0])).mtimeMs, age.getTime(), "the folder keeps its age");
  await makeRoom(root, { maxBytes: 5500, keep, shrink });
  assert.deepStrictEqual([has(1, "report-1.pdf"), shrunk.length, has(0, "a.jpg"), has(2, "report-1.pdf")], [false, 1, true, true], "then the oldest pictures are made smaller");
  await makeRoom(root, { maxBytes: 5200, keep, shrink });
  await makeRoom(root, { maxBytes: 4320, keep, shrink });
  assert.deepStrictEqual([shrunk.length, fs.existsSync(path.join(root, days[0])), has(1, "a.jpg")], [2, false, true], "each picture once, then the oldest day");
  await makeRoom(root, { maxBytes: 1, keep, shrink });
  assert.deepStrictEqual([fs.readdirSync(root), has(2, "report-1.pdf")], [[keep], true], "never today");
  assert.ok(roomFor(root) >= 1024 ** 3 && roomFor("/nowhere/at/all") === 1024 ** 3);
  console.log("Picture room tests passed");
})().catch(e => { console.error(e); process.exit(1); });
