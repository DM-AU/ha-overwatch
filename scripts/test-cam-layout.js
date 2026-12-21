// Tests for the fit-to-shape camera grid layout (features/cameras/ow-cam-core.js computeFitLayout).
// Run: node scripts/test-cam-layout.js
"use strict";
const path = require("path");
const assert = require("assert");
const store = {};
global.window = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "features", "cameras", "ow-cam-core.js"));
const CW = global.window.OW_CamInternal;
const fit = CW.computeFitLayout;

const inside = (boxes, W, H) => boxes.forEach(b => {
  assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= W + 1 && b.y + b.h <= H + 1, "tile inside: " + JSON.stringify(b));
});
const overlap = (a, b) => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
const noOverlap = boxes => boxes.forEach((a, i) => boxes.forEach((b, j) => { if (i < j) assert.ok(!overlap(a, b), "no overlap"); }));

// Tiles keep each camera's shape.
for (const [aspects, W, H] of [
  [[16 / 9], 800, 600],
  [[16 / 9, 9 / 16, 32 / 9], 1000, 700],
  [[16 / 9, 16 / 9, 16 / 9, 16 / 9, 4 / 3, 9 / 16, 1, 32 / 9], 1200, 800],
  [Array(20).fill(16 / 9), 1280, 720],
]) {
  const boxes = fit(aspects, W, H, 4);
  assert.strictEqual(boxes.length, aspects.length);
  inside(boxes, W, H); noOverlap(boxes);
  boxes.forEach((b, i) => assert.ok(Math.abs(b.w / b.h - aspects[i]) / aspects[i] < 0.05, "shape kept"));
}

// On a 16:9 screen a 180-degree camera gets the full width and two normal
// cameras share the row below; the screen is almost fully used.
const pano = fit([32 / 9, 16 / 9, 16 / 9], 1280, 720, 4);
assert.ok(pano[0].w >= 1270 && pano[1].y > pano[0].y && pano[1].y === pano[2].y, "panoramic camera on its own full-width row");
// Four 16:9 cameras on a 16:9 screen still make a 2 x 2 grid.
const four = fit(Array(4).fill(16 / 9), 1280, 720, 4);
assert.ok(four[0].y === four[1].y && four[2].y === four[3].y && four[2].y > four[0].y, "2 x 2");

// A portrait camera sits beside the others rather than taking a whole row.
const tall = fit([16 / 9, 9 / 16], 1000, 400, 4);
assert.strictEqual(tall[0].y, tall[1].y, "portrait camera shares the row");

// Shapes are learned and remembered.
assert.strictEqual(CW.camAspect("camera.x"), 16 / 9);
assert.strictEqual(CW.noteCamAspect("camera.x", 1080, 1920), true);
assert.ok(Math.abs(CW.camAspect("camera.x") - 0.5625) < 0.001);
assert.strictEqual(CW.noteCamAspect("camera.x", 1080, 1921), false, "tiny change does not relayout");
assert.strictEqual(CW.noteCamAspect("camera.x", 1, 1), false, "placeholder images ignored");
assert.ok(JSON.parse(store.ow_cam_aspects)["camera.x"] > 0);

console.log("camera layout tests passed");

// Camera names lose the stream suffix integrations add.
const clean = CW.cleanCameraName;
for (const [a, b] of [
  ["Front Entry High resolution channel", "Front Entry"],
  ["Entryway Low resolution channel", "Entryway"],
  ["Garage Medium Resolution Channel", "Garage"],
  ["Driveway (High)", "Driveway"],
  ["Back yard main stream", "Back yard"],
  ["Back Yard", "Back Yard"],
  ["High", "High"],
  ["Highway cam", "Highway cam"],
]) assert.strictEqual(clean(a), b, a);
console.log("camera name tests passed");
