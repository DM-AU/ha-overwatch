// Tests for the camera grid order (features/cameras/ow-cam-core.js orderCameras, issue #109).
// Run: node scripts/test-cam-order.js
"use strict";
const path = require("path");
const assert = require("assert");
const store = {};
global.window = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "features", "cameras", "ow-cam-core.js"));
const CW = global.window.OW_CamInternal;

// Ground floor: group "Front" with zones Road (left, order 1) and Gate (right, order 2).
// Road has two cameras numbered 2 and 1; Gate has one. Backyard is ungrouped. Upstairs is floor 2.
const floors = [{ id: "g" }, { id: "u" }];
const zones = [
  { id: "gate", name: "Gate", floor_id: "g", grid_order: 2, cameras: ["camera.gate"] },
  { id: "road", name: "Road", floor_id: "g", grid_order: 1, cameras: ["camera.road_r", "camera.road_l"], camera_order: { "camera.road_l": 1, "camera.road_r": 2 } },
  { id: "back", name: "Back", floor_id: "g", grid_order: 5, cameras: ["camera.back"] },
  { id: "hall", name: "Hall", floor_id: "u", cameras: ["camera.hall"] },
];
const groups = [{ id: "front", name: "Front", grid_order: 1, zone_ids: ["road", "gate"] }];
const cam = (id, t, fromZone, pinned) => ({ id, lastTrigger: t, fromZone, pinned: !!pinned });
const ids = (list, mode, pinned = []) => CW.orderCameras(list, { mode, zones, groups, floors, pinned }).map(c => c.id.replace("camera.", ""));

// Gate (right) detected first, Road (left) second, Back third.
const list = [cam("camera.back", 300, "back"), cam("camera.road_r", 200, "road"), cam("camera.road_l", 200, "road"), cam("camera.gate", 100, "gate")];

// Detection time, earliest first; cameras triggered together line up by their numbers.
assert.deepStrictEqual(ids(list, "earliest_first"), ["gate", "road_l", "road_r", "back"]);
assert.deepStrictEqual(ids(list, "recent_first"), ["back", "road_l", "road_r", "gate"]);
// By zone, first detection first: the Front group detected first, and inside it Road (1) is left of Gate (2).
assert.deepStrictEqual(ids(list, "zone_detection"), ["road_l", "road_r", "gate", "back"]);
// Back detecting first moves the ungrouped Back ahead of the Front group...
const backFirst = list.map(c => c.id === "camera.back" ? { ...c, lastTrigger: 50 } : c);
assert.deepStrictEqual(ids(backFirst, "zone_detection"), ["back", "road_l", "road_r", "gate"]);
// ...but with numbers first, Front (group 1) stays left of Back (zone 5) whatever detected first.
assert.deepStrictEqual(ids(backFirst, "zone_preference"), ["road_l", "road_r", "gate", "back"]);

// Floors: with numbers first, the floor list order decides; by detection, the floor that detected first.
const withHall = [...list, cam("camera.hall", 10, "hall")];
assert.deepStrictEqual(ids(withHall, "zone_detection")[0], "hall");
assert.deepStrictEqual(ids(withHall, "zone_preference").slice(-1)[0], "hall");

// Pinned cameras always come first: in the order they were pinned, or by zone when arranged by zone.
const pinnedList = [...list, cam("camera.hall", 0, null, true), cam("camera.gate2", 0, null, true)];
assert.deepStrictEqual(ids(pinnedList, "earliest_first", ["camera.gate2", "camera.hall"]).slice(0, 2), ["gate2", "hall"]);
const pinZone = [cam("camera.gate", 0, null, true), cam("camera.road_l", 0, null, true), cam("camera.hall", 5, "hall")];
assert.deepStrictEqual(ids(pinZone, "zone_preference", ["camera.gate", "camera.road_l"]), ["road_l", "gate", "hall"]);

// Missing and repeated numbers: numbered first, then detection time, then name.
const z2 = [{ id: "z", floor_id: "g", cameras: ["camera.a", "camera.b", "camera.c", "camera.d"], camera_order: { "camera.c": 1, "camera.d": 1 } }];
const l2 = [cam("camera.a", 5, "z"), cam("camera.b", 5, "z"), cam("camera.d", 9, "z"), cam("camera.c", 9, "z")];
assert.deepStrictEqual(CW.orderCameras(l2, { mode: "zone_preference", zones: z2, groups: [], floors }).map(c => c.id), ["camera.c", "camera.d", "camera.a", "camera.b"]);

// A camera in several zones keeps one place whichever of its zones triggered it, in every mode:
// its home is the zone giving it the lowest Order number, else the first zone that lists it.
const z3 = [
  { id: "x", name: "X", floor_id: "g", grid_order: 1, cameras: ["camera.s", "camera.u"] },
  { id: "y", name: "Y", floor_id: "g", grid_order: 2, cameras: ["camera.s", "camera.t"], camera_order: { "camera.s": 2, "camera.t": 1 } },
  { id: "w", name: "W", floor_id: "u", grid_order: 0, cameras: ["camera.s", "camera.v"] },
];
const g3 = [{ id: "gy", name: "GY", zone_ids: ["y"] }];
for (const mode of CW.CAM_ORDER_MODES) {
  const seen = new Set();
  // Same detection times; only the zone that triggered (or holds the cooldown) differs.
  for (const from of ["x", "y", "w", null]) {
    const l = [cam("camera.s", 5, from), cam("camera.t", 5, "y"), cam("camera.u", 5, "x"), cam("camera.v", 5, "w")];
    seen.add(CW.orderCameras(l, { mode, zones: z3, groups: g3, floors }).map(c => c.id).join());
    seen.add(CW.orderCameras(l.slice().reverse(), { mode, zones: z3, groups: g3, floors }).map(c => c.id).join());
  }
  assert.strictEqual(seen.size, 1, mode + ": " + [...seen].join(" | "));
}
// Its home here is Y (the only zone numbering it): after T (1) there.
assert.deepStrictEqual(CW.orderCameras([cam("camera.s", 1, "x"), cam("camera.t", 1, "y")], { mode: "zone_preference", zones: z3, groups: [], floors }).map(c => c.id), ["camera.t", "camera.s"]);

// The mode setting: per device, else ui.yaml, where the old "recent_first" default no longer counts.
window.OW = { uiConfig: { cam_sort_order: "recent_first" } };
assert.strictEqual(CW.camOrderMode(), "earliest_first");
localStorage.setItem("ow_cam_order", "zone_preference");
assert.strictEqual(CW.camOrderMode(), "zone_preference");

console.log("Camera order tests passed");
