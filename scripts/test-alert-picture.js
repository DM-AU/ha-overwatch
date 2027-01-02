// Tests for which camera's picture goes with a phone alert (alert-picture.js and notify-send.js, D-140).
// Run: node scripts/test-alert-picture.js
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const { alertPicture } = require(path.join(core, "alert-picture"));

const wait = ms => new Promise(r => setTimeout(r, ms));
// { still: [ms, picture or Error], ... } for each camera; asked: what was asked, in order.
function rig(cameras) {
  const asked = [], dropped = [];
  const way = name => async camera => {
    asked.push(`${camera} ${name}`);
    const [ms, answer] = cameras[camera]?.[name] || [0, new Error("no")];
    await wait(ms);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { asked, dropped, still: way("still"), video: way("video"), low: way("low"), drop: p => dropped.push(p), videoMs: 20, lowMs: 50, giveUpMs: 200 };
}
const bad = new Error("snapshot upstream 500");

(async () => {
  let r = rig({ wide: { still: [5, "S"] }, gate: { still: [0, "G"] } });
  assert.deepStrictEqual(await alertPicture({ ...r, own: ["wide"], others: ["gate"] }), { camera: "wide", picture: "S", other: false });
  await wait(80);
  assert.deepStrictEqual(r.asked, ["wide still"], "a quick still picture needs nothing else");

  r = rig({ wide: { still: [100, bad], video: [30, "V"] }, gate: { still: [0, "G"] } });
  assert.deepStrictEqual(await alertPicture({ ...r, own: ["wide"], others: ["gate"] }), { camera: "wide", picture: "V", other: false }, "the still fails late: the live video has it by then");
  await wait(80);
  assert(!r.asked.includes("gate still"), "no other camera is asked");

  r = rig({ wide: { still: [0, bad], low: [0, "L"], video: [30, "V"] } });
  assert.strictEqual((await alertPicture({ ...r, own: ["wide"], others: [], videoMs: 5000, lowMs: 5000 })).picture, "L", "the still fails at once: the others are asked at once");
  await wait(50);
  assert.deepStrictEqual(r.dropped, ["V"], "one that comes too late is deleted");

  r = rig({ wide: { still: [0, bad], low: [0, null], video: [0, bad] }, gate: { still: [0, "G"] } });
  assert.deepStrictEqual(await alertPicture({ ...r, own: ["wide"], others: ["gate"] }), { camera: "gate", picture: "G", other: true }, "only then another camera");
  r = rig({ wide: { still: [900, "S"], low: [900, "L"], video: [900, "V"] }, gate: { still: [0, "G"] } });
  assert.strictEqual((await alertPicture({ ...r, own: ["wide"], others: ["gate"] })).camera, "gate", "it does not wait for ever");
  await assert.rejects(alertPicture({ ...rig({}), own: ["wide"], others: ["gate"] }));
  assert.strictEqual(await alertPicture({ ...rig({}), own: [], others: [] }), null);

  /* ── The whole way to the phone ── */
  const S = require(path.join(core, "shared"));
  S.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ow-alert-"));
  fs.mkdirSync(path.join(S.DATA_DIR, "config"));
  process.env.OW_NO_TIMERS = "1";
  const sent = [], entity = (entity_id, device_id) => ({ entity_id, device_id });
  const state = (id, st, friendly_name) => { S.serverHaStates[id] = { entity_id: id, state: st, attributes: { friendly_name } }; };
  Object.assign(S, {
    alarmWatchers: [], serverHaStates: {}, haRegistry: { devices: [], entities: [entity("camera.gate", "d1"), entity("camera.wide", "d2"), entity("binary_sensor.wide_animal", "d2"), entity("binary_sensor.door", "d3")] },
    loadZones: () => [{ id: "yard", name: "Yard", cameras: ["camera.gate", "camera.wide"] }],
    haTimeZone: async () => "UTC", buttonsNeedingPin: async () => new Set(), messageTargets: async () => [], isPlainMessageTarget: () => false,
    haWsRequest: async () => {},
    _haApiRequest: async (method, url, body) => { if (url.includes("/notify/")) sent.push(body); return { status: url.includes("/notify/") ? 200 : 404, body: "{}" }; },
  });
  state("camera.gate", "idle", "Gate"); state("camera.wide", "idle", "Wide");
  require(path.join(core, "alarm-pictures"));
  require(path.join(core, "live-camera"));
  require(path.join(core, "notify-send"));
  let works = new Set();
  const give = way => async camera => { if (!works.has(`${camera} ${way}`)) throw bad; return { media_id: `media-source://media_source/local/${camera}-${way}.jpg`, file: "/none" }; };
  Object.assign(S, { saveCameraPicture: give("still"), saveStreamPicture: give("video"), saveLowPicture: give("low"), deleteCameraPicture() {}, deleteAlarmPictures() {} });
  const alert = async (ways, sensor = "binary_sensor.wide_animal") => {
    works = new Set(ways); sent.length = 0;
    const zones = [{ zone_raw_id: "yard", zone_name: "Yard", matches: [{ entity_id: sensor, type: "animal", name: "Wide Animal" }] }];
    await S.sendPhoneMessage({ alarms: [], zones, fresh: zones, text: { title: "Animal in Yard", message: "Wide Animal." }, options: { targets: ["notify.mobile_app_p"], picture: true, buttons: [] } });
    return [sent.at(-1).data.image, sent.at(-1).data.entity_id, sent.at(-1).message];
  };
  const gate = "/media/local/camera.gate-still.jpg";
  assert.deepStrictEqual(await alert(["camera.gate still", "camera.wide still"]), ["/media/local/camera.wide-still.jpg", "camera.wide", "Wide Animal."]);
  assert.deepStrictEqual(await alert(["camera.gate still", "camera.wide video"]), ["/media/local/camera.wide-video.jpg", "camera.wide", "Wide Animal."], "the camera that the alert names, not the next one in the zone");
  const note = "Wide Animal.\nThe picture is from Gate, because Wide gave none.";
  assert.deepStrictEqual(await alert(["camera.gate still"]), [gate, "camera.gate", note], "another camera only with a note");
  state("camera.wide", "unavailable", "Wide");
  assert.deepStrictEqual(await alert(["camera.gate still"]), [gate, "camera.gate", note], "also when it is offline");
  assert.deepStrictEqual(await alert(["camera.gate still"], "binary_sensor.door"), [gate, "camera.gate", "Wide Animal."], "a door has no camera of its own: no note");
  console.log("alert picture ok");
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
