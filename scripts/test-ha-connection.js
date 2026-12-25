// Tests for ha-overwatch/overwatch/server-modules/ha-connection.js against a
// fake Home Assistant WebSocket server. Run: node scripts/test-ha-connection.js
"use strict";
const http = require("http");
const path = require("path");
const assert = require("assert");
const addonDir = path.join(__dirname, "..", "ha-overwatch");
const WebSocket = require(require.resolve("ws", { paths: [addonDir] }));
const { createHAConnection } = require(path.join(addonDir, "overwatch", "server-modules", "ha-connection.js"));

const quiet = { log() {}, warn() {}, error() {} };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 3000) {
  const t0 = Date.now();
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error("timed out"); await wait(10); }
}

// Fake HA. behaviour flags can be changed while running.
function fakeHA() {
  const b = { reject502: 0, answerPings: true, authOk: true, subscribes: 0 };
  const server = http.createServer();
  const wss = new WebSocket.Server({ noServer: true });
  server.on("upgrade", (req, sock, head) => {
    if (b.reject502 > 0) { b.reject502--; sock.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n"); return; }
    wss.handleUpgrade(req, sock, head, ws => {
      ws.send(JSON.stringify({ type: "auth_required" }));
      ws.on("message", d => {
        const m = JSON.parse(d.toString());
        if (m.type === "auth") ws.send(JSON.stringify(b.authOk && m.access_token === "tok" ? { type: "auth_ok", ha_version: "test" } : { type: "auth_invalid", message: "bad" }));
        else if (m.type === "ping" && b.answerPings) ws.send(JSON.stringify({ id: m.id, type: "pong" }));
        else if (m.type === "subscribe_events") { b.subscribes++; ws.send(JSON.stringify({ id: m.id, type: "result", success: true, result: null })); }
      });
    });
  });
  return new Promise(r => server.listen(0, "127.0.0.1", () => r({ b, wss, server, url: `ws://127.0.0.1:${server.address().port}/` })));
}

function client(url, extra = {}) {
  let ready = 0;
  const msgs = [];
  const c = createHAConnection({
    url, token: "tok", log: quiet,
    pingIntervalMs: 50, pongTimeoutMs: 50, minBackoffMs: 20, maxBackoffMs: 60,
    onReady: send => { ready++; send({ type: "subscribe_events", event_type: "state_changed" }); },
    onMessage: m => msgs.push(m),
    ...extra,
  });
  return { c, msgs, get ready() { return ready; } };
}

(async () => {
  const ha = await fakeHA();

  // 1. HA still starting: two 502 replies, then it connects.
  ha.b.reject502 = 2;
  let t = client(ha.url);
  t.c.start();
  await until(() => t.ready === 1);
  assert.strictEqual(ha.b.reject502, 0);
  console.log("ok   reconnects after 502 on upgrade");

  // 1b. A long restart does not make it wait long: while HA answers 502 it keeps trying.
  ha.b.reject502 = 6;
  const slow = client(ha.url, { maxBackoffMs: 60000, minBackoffMs: 20, startingBackoffMs: 40 }), t0 = Date.now();
  slow.c.start();
  await until(() => slow.ready === 1);
  assert.ok(Date.now() - t0 < 700, `took ${Date.now() - t0} ms`);
  slow.c.stop();
  console.log("ok   short waits while HA is starting");

  // 2. Pongs answered: stays connected, no extra logins.
  await wait(300);
  assert.strictEqual(t.ready, 1);
  assert.ok(t.c.stats().lastPongAt > 0);
  assert.ok(!t.msgs.some(m => m.type === "pong"), "pongs must not reach the caller");
  console.log("ok   heartbeat keeps a healthy connection");

  // 3. HA stops answering (dead loop / half-open TCP): drop and resubscribe.
  ha.b.answerPings = false;
  await wait(250);
  ha.b.answerPings = true;
  await until(() => t.ready >= 2);
  assert.ok(ha.b.subscribes >= 2, "must resubscribe after reconnect");
  console.log("ok   missing heartbeat reply forces reconnect and resubscribe");

  // 4. HA closes the socket (HA restart): reconnects.
  const before = t.ready;
  ha.wss.clients.forEach(ws => ws.close(1001));
  await until(() => t.ready > before);
  console.log("ok   reconnects after HA closes the socket");

  // 5. send() before login returns null; after login returns an id.
  assert.ok(typeof t.c.send({ type: "get_states" }) === "number");
  t.c.stop();

  // 6. Rejected login keeps retrying, then succeeds once accepted.
  ha.b.authOk = false;
  t = client(ha.url);
  assert.strictEqual(t.c.send({ type: "get_states" }), null);
  t.c.start();
  await wait(200);
  assert.strictEqual(t.ready, 0);
  ha.b.authOk = true;
  await until(() => t.ready === 1);
  console.log("ok   retries after auth_invalid");
  t.c.stop();

  // 7. Nothing listening: keeps retrying without throwing.
  const port = ha.server.address().port;
  ha.wss.clients.forEach(ws => ws.terminate());
  await new Promise(r => ha.server.close(r));
  t = client(`ws://127.0.0.1:${port}/`);
  t.c.start();
  await wait(200);
  assert.strictEqual(t.ready, 0);
  const ha2 = await fakeHA();
  t.c.stop();
  t = client(ha2.url);
  t.c.start();
  await until(() => t.ready === 1);
  console.log("ok   survives connection refused");
  t.c.stop();

  // 8. Upgrade request that never gets a reply: handshake timeout, retry.
  const net = require("net");
  let attempts = 0;
  const hang = net.createServer(s => { attempts++; s.on("error", () => {}); });
  await new Promise(r => hang.listen(0, "127.0.0.1", r));
  t = client(`ws://127.0.0.1:${hang.address().port}/`, { handshakeTimeoutMs: 50 });
  t.c.start();
  await until(() => attempts >= 2);
  t.c.stop();
  hang.close();
  console.log("ok   retries after a hung handshake");
  ha2.wss.clients.forEach(ws => ws.terminate());
  ha2.server.close();
  console.log("== HA connection tests passed");
  process.exit(0);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
