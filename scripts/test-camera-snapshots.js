// Tests for the still pictures of reports beside those of dashboards (server-modules/core/camera-snapshots.js, D-097).
// Run: node scripts/test-camera-snapshots.js
const assert = require("assert");
const http = require("http");
const path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const S = require(path.join(core, "shared"));

let open = 0, most = 0, hold = [];
const asked = [];
const ha = http.createServer((q, r) => {
  asked.push(q.url);
  most = Math.max(most, ++open);
  hold.push(() => { open--; r.setHeader("content-type", "image/jpeg"); r.end("picture"); });
});
const wait = ms => new Promise(r => setTimeout(r, ms));
const release = () => { const now = hold; hold = []; now.forEach(f => f()); };

ha.listen(0, "127.0.0.1", async () => {
  const cfg = { ha_url: `http://127.0.0.1:${ha.address().port}`, ha_token: "t" };
  Object.assign(S, { serverHaStates: {}, loadConfig: () => cfg, getHAConfig: () => cfg });
  require(path.join(core, "camera-snapshots"));
  const size = { width: 960, height: 960 };

  const big = [S.fetchReportStill("camera.z", { width: 1920, height: 1080 }), S.fetchReportStill("camera.z", size), S.fetchReportStill("camera.z", { width: 900, height: 1200 })];
  await wait(50);
  assert.strictEqual(asked.length, 2, "one that is at least as large does as well, another does not");
  release(); await Promise.all(big); asked.length = 0; most = 0;

  const both = [S.fetchReportStill("camera.a", size), S.fetchReportStill("camera.a", size)];
  await wait(50);
  assert.strictEqual(asked.length, 1, "two reports share one request");
  const walls = ["b", "c", "d", "e"].map(x => S.fetchSnapshotFromHA(`camera.${x}`));
  await wait(50);
  assert.strictEqual(asked.length, 3, "dashboards get two at once meanwhile");
  assert.ok((await (release(), both[0])).askedAt > 0);
  await both[1];
  await wait(50); release();
  await wait(50); release();
  await Promise.all(walls);
  assert.deepStrictEqual([asked.length, S.snapshotQueue.length, S.snapshotReportFetches, S.snapshotActiveFetches], [5, 0, 0, 0], "and then the rest");

  most = open = 0;
  const free = ["b", "c", "d", "e"].map(x => S.fetchSnapshotFromHA(`camera.${x}`));
  await wait(50);
  assert.strictEqual(most, 4, "all at once otherwise");
  release();
  await Promise.all(free);
  console.log("Camera snapshot tests passed");
  process.exit(0);
});
