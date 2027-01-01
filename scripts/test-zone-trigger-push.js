// Tests for the zone triggers sent to HA at once (server-modules/core/zone-trigger-push.js, D-049).
// First on its own, then the real server against a fake HA. Run: node scripts/test-zone-trigger-push.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const addonDir = path.join(__dirname, "..", "ha-overwatch");
const app = path.join(addonDir, "overwatch");
const WebSocket = require(require.resolve("ws", { paths: [addonDir] }));
const { createZoneTriggerPush, createAlarmTriggerPush } = require(path.join(app, "server-modules/core/zone-trigger-push.js"));

function unit() {
  const zones = { hall: ["pir", "mmwave"], bath: ["door"] };
  const states = {}, sent = [];
  let connected = true;
  const push = createZoneTriggerPush({
    isActive: s => s === "on",
    sourceIds: () => new Set(Object.values(zones).flat()),
    snapshot: () => Object.fromEntries(Object.entries(zones).map(([z, ids]) => [z, ids.some(i => states[i] === "on")])),
    send: z => { if (connected) sent.push(z); return connected; },
  });
  const set = (id, s) => { const old = states[id]; states[id] = s; push.onState(id, old, s); return sent.splice(0); };
  push.refreshSources();

  assert.deepStrictEqual(set("pir", "on"), [], "nothing before HA's states have been read");
  set("pir", "off");
  push.start();
  assert.deepStrictEqual(set("pir", "on"), [{ hall: true, bath: false }], "the first change sends every zone");
  assert.deepStrictEqual(set("mmwave", "on"), [], "a second sensor in a triggered zone sends nothing");
  assert.deepStrictEqual(set("pir", "off"), [], "still triggered by the other sensor");
  assert.deepStrictEqual(set("mmwave", "off"), [{ hall: false }], "cleared: only the zone that changed");
  assert.deepStrictEqual(set("lamp", "on"), [], "not a zone sensor");
  assert.deepStrictEqual(set("door", "unavailable"), [], "going offline is not a detection");
  connected = false;
  assert.deepStrictEqual(set("door", "on"), []);
  connected = true;
  assert.deepStrictEqual(set("pir", "on"), [{ hall: true, bath: true }], "what could not be sent goes with the next change");
  push.stop();
  push.start();
  assert.deepStrictEqual(set("pir", "off"), [{ hall: false, bath: true }], "after a reconnect every zone is sent");
  console.log("ok   sends only zones that changed");
}

// Alarms (D-132): only those that changed, and a sensor that only reports again is no change.
function alarmUnit() {
  const sent = []; let connected = true;
  const push = createAlarmTriggerPush({ send: a => { if (connected) sent.push(a.map(x => x.raw_id).join()); return connected; } });
  const look = (a, b, at = 1) => { push.onAlarms([{ raw_id: "a", state: a, triggered_zones: [{ matches: [{ last_updated: at }] }] }, { raw_id: "b", state: b }]); return sent.splice(0).join(" "); };
  assert.strictEqual(look("clear", "clear"), "", "nothing before HA's states have been read");
  push.start();
  assert.deepStrictEqual([look("clear", "clear"), look("clear", "clear", 2), look("triggered_armed", "clear")], ["a,b", "", "a"]);
  connected = false; assert.strictEqual(look("triggered_armed", "pending"), ""); connected = true;
  assert.strictEqual(look("clear", "pending"), "a,b", "what could not be sent goes with the next change");
  push.stop(); assert.strictEqual(look("clear", "clear"), "");
  console.log("ok   sends only alarms that changed");
}

async function endToEnd() {
  const sensor = (state) => ({ entity_id: "binary_sensor.bath_mmwave", state, attributes: { device_class: "motion" } });
  const wss = new WebSocket.Server({ port: 0, host: "127.0.0.1" });
  let ha, stateSub, onFired;
  const ready = new Promise(resolve => wss.on("connection", ws => {
    ha = ws;
    ws.send(JSON.stringify({ type: "auth_required" }));
    ws.on("message", raw => {
      const m = JSON.parse(raw);
      if (m.type === "auth") return ws.send(JSON.stringify({ type: "auth_ok" }));
      if (m.type === "ping") return ws.send(JSON.stringify({ id: m.id, type: "pong" }));
      if (m.type === "subscribe_events" && m.event_type === "state_changed") stateSub = m.id;
      if (m.type === "fire_event" && m.event_type === "ha_overwatch_zones_triggered") onFired(m.event_data);
      const result = m.type === "get_states" ? [sensor("off")] : /registry\/list$/.test(m.type) ? [] : null;
      ws.send(JSON.stringify({ id: m.id, type: "result", success: true, result }));
      if (m.type === "get_states") setTimeout(resolve, 300);
    });
  }));
  await new Promise(r => wss.on("listening", r));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-push-"));
  fs.mkdirSync(path.join(dir, "config/zones"), { recursive: true });
  fs.copyFileSync(path.join(app, "config/ui.yaml"), path.join(dir, "config/ui.yaml"));
  fs.writeFileSync(path.join(dir, "config/zones/index.json"), JSON.stringify(["bath.yaml"]));
  fs.writeFileSync(path.join(dir, "config/zones/bath.yaml"),
    "id: bath\nname: Main Bathroom\npoints: []\nsensors:\n  - binary_sensor.bath_mmwave\n");
  const server = spawn(process.execPath, [path.join(app, "server.js"), String(18300 + process.pid % 500), dir], {
    env: { ...process.env, SUPERVISOR_TOKEN: "t", OW_HA_WS_URL: `ws://127.0.0.1:${wss.address().port}/` },
  });
  let log = "";
  server.stdout.on("data", d => { log += d; });
  server.stderr.on("data", d => { log += d; });
  const within = (p, ms, what) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`${what}: nothing after ${ms} ms\n${log}`)), ms).unref())]);
  try {
    await within(ready, 10000, "server connecting to HA");
    const change = (from, to) => {
      const fired = new Promise(r => { onFired = data => r({ data, ms: Date.now() - at }); });
      const at = Date.now();
      ha.send(JSON.stringify({ id: stateSub, type: "event", event: { event_type: "state_changed", data: { entity_id: "binary_sensor.bath_mmwave", old_state: sensor(from), new_state: sensor(to) } } }));
      return within(fired, 1000, `sensor ${to}`);
    };
    for (const [from, to, on] of [["off", "on", true], ["on", "off", false]]) {
      const { data, ms } = await change(from, to);
      assert.deepStrictEqual(data, { zones: { main_bathroom: on } });
      console.log(`ok   sensor ${to} reaches HA in ${ms} ms`);
    }
  } finally {
    server.kill();
    wss.clients.forEach(c => c.terminate());
    wss.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

unit();
alarmUnit();
endToEnd().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
