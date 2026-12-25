"use strict";
/*
 * HA Overwatch: server-side Home Assistant WebSocket connection.
 *
 * Keeps one authenticated connection to the Home Assistant WebSocket API and
 * never gives up on it. Built on the `ws` package (a standard, maintained
 * WebSocket client) instead of hand-parsing frames.
 *
 * What it guarantees:
 *   - Every failure path ends in a reconnect: refused connection, a non-101
 *     reply while HA is still starting (e.g. 502 from the Supervisor proxy),
 *     a handshake that hangs, a rejected login, a closed or errored socket.
 *   - Heartbeat: once logged in, it sends HA's own `{"type":"ping"}` every
 *     `pingIntervalMs`. HA answers `pong` from its event loop, so a missing
 *     pong means HA (or the path to it) is dead even if TCP still looks open.
 *     No pong within `pongTimeoutMs` drops the socket and reconnects.
 *   - Backoff: 1 s, 2 s, 4 s ... capped at `maxBackoffMs`, with jitter, and
 *     reset after a successful login. While HA is starting (the proxy answers 502 to 504)
 *     at most `startingBackoffMs`, because nothing is detected until it is back.
 *   - `onReady(send)` runs after EVERY successful login, so the caller can
 *     resubscribe and refetch everything (HA forgets subscriptions on
 *     reconnect).
 *
 * The caller sees only parsed HA messages (pongs are handled here).
 */

const WebSocket = require("ws");

function createHAConnection(opts) {
  const {
    url,
    token,
    headers = {},
    nextId,                       // () => number, must increase per connection
    onReady = () => {},           // (send) => void, after each auth_ok
    onMessage = () => {},         // (msg) => void, every non-pong message
    onDisconnect = () => {},      // (reason) => void
    onStarting = () => {},        // Home Assistant itself is not running
    log = console,
    pingIntervalMs = 30000,
    pongTimeoutMs = 10000,
    handshakeTimeoutMs = 10000,
    authTimeoutMs = 15000,
    minBackoffMs = 1000,
    maxBackoffMs = 30000,
    startingBackoffMs = 3000,
  } = opts;

  let ws = null;
  let authenticated = false;
  let stopped = false;
  let backoffMs = minBackoffMs;
  let reconnectTimer = null;
  let authTimer = null;
  let pingTimer = null;
  let pongTimer = null;
  let pendingPingId = null;
  let localId = 1;

  const stats = {
    connected: false,
    authenticated: false,
    connectCount: 0,       // successful logins
    lastMessageAt: 0,
    lastPongAt: 0,
    lastError: "",
  };

  const takeId = () => (typeof nextId === "function" ? nextId() : localId++);

  function clearTimers() {
    clearTimeout(authTimer); authTimer = null;
    clearInterval(pingTimer); pingTimer = null;
    clearTimeout(pongTimer); pongTimer = null;
    pendingPingId = null;
  }

  function rawSend(obj) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try { ws.send(JSON.stringify(obj)); return true; } catch { return false; }
  }

  // Public send: only once logged in. Returns the message id, or null.
  function send(obj) {
    if (!authenticated) return null;
    const id = takeId();
    return rawSend({ ...obj, id }) ? id : null;
  }

  function drop(reason) {
    // Tear down the current socket; the "close" handler schedules a reconnect.
    stats.lastError = reason;
    log.warn(`[HA-Overwatch] HA connection lost: ${reason}`);
    if (ws) { try { ws.terminate(); } catch {} }
  }

  function startHeartbeat() {
    clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (pendingPingId !== null) return; // still waiting, pongTimer will fire
      const id = takeId();
      if (!rawSend({ type: "ping", id })) { drop("could not send heartbeat"); return; }
      pendingPingId = id;
      pongTimer = setTimeout(() => {
        drop(`no heartbeat reply from Home Assistant within ${pongTimeoutMs} ms`);
      }, pongTimeoutMs);
    }, pingIntervalMs);
  }

  function handleMessage(msg) {
    stats.lastMessageAt = Date.now();
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "auth_required") {
      rawSend({ type: "auth", access_token: token });
      return;
    }
    if (msg.type === "auth_ok") {
      clearTimeout(authTimer); authTimer = null;
      authenticated = true;
      stats.authenticated = true;
      stats.connectCount++;
      backoffMs = minBackoffMs;
      log.log(`[HA-Overwatch] HA connection ready (HA ${msg.ha_version || "unknown"})`);
      startHeartbeat();
      try { onReady(send); } catch (e) { log.error(`[HA-Overwatch] HA onReady failed: ${e.message}`); }
      return;
    }
    if (msg.type === "auth_invalid") {
      backoffMs = maxBackoffMs; // do not hammer HA with a bad token
      drop(`Home Assistant rejected the login: ${msg.message || "auth_invalid"}`);
      return;
    }
    if (msg.type === "pong") {
      if (msg.id === pendingPingId) {
        pendingPingId = null;
        clearTimeout(pongTimer); pongTimer = null;
        stats.lastPongAt = Date.now();
      }
      return;
    }
    try { onMessage(msg); } catch (e) { log.error(`[HA-Overwatch] HA message handler failed: ${e.message}`); }
  }

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return;
    const delay = Math.round(backoffMs * (0.8 + Math.random() * 0.4));
    backoffMs = Math.min(backoffMs * 2, maxBackoffMs);
    log.log(`[HA-Overwatch] HA reconnect in ${delay} ms`);
    reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, delay);
  }

  function connect() {
    if (stopped) return;
    clearTimers();
    authenticated = false;
    stats.authenticated = false;

    let sock;
    try {
      sock = new WebSocket(url, {
        headers: token ? { Authorization: `Bearer ${token}`, ...headers } : headers,
        handshakeTimeout: handshakeTimeoutMs,
        perMessageDeflate: false,
        maxPayload: 256 * 1024 * 1024, // get_states / registries can be large
      });
    } catch (e) {
      stats.lastError = e.message;
      log.error(`[HA-Overwatch] HA connect failed: ${e.message}`);
      scheduleReconnect();
      return;
    }
    ws = sock;

    sock.on("open", () => {
      stats.connected = true;
      authTimer = setTimeout(() => drop(`no login reply within ${authTimeoutMs} ms`), authTimeoutMs);
    });

    sock.on("unexpected-response", (req, res) => {
      // Typical while HA restarts: the Supervisor proxy answers 502/503.
      stats.lastError = `HTTP ${res.statusCode} on WebSocket upgrade`;
      log.warn(`[HA-Overwatch] HA connection refused: ${stats.lastError}`);
      res.resume();
      if ([502, 503, 504].includes(res.statusCode)) { backoffMs = Math.min(backoffMs, startingBackoffMs); try { onStarting(); } catch {} }
      try { req.destroy(); } catch {}
      // ws does not always emit "close" here, so reconnect from this path.
      if (ws === sock) { ws = null; stats.connected = false; scheduleReconnect(); }
    });

    sock.on("message", data => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      // HA may batch several messages into one JSON array.
      if (Array.isArray(msg)) msg.forEach(handleMessage); else handleMessage(msg);
    });

    sock.on("error", e => {
      stats.lastError = e && e.message ? e.message : "socket error";
      log.warn(`[HA-Overwatch] HA socket error: ${stats.lastError}`);
    });

    sock.on("close", (code) => {
      if (ws !== sock) return; // stale socket already replaced
      ws = null;
      const wasReady = authenticated;
      clearTimers();
      authenticated = false;
      stats.connected = false;
      stats.authenticated = false;
      if (wasReady) { try { onDisconnect(stats.lastError || `closed (${code})`); } catch {} }
      scheduleReconnect();
    });
  }

  function stop() {
    stopped = true;
    clearTimeout(reconnectTimer); reconnectTimer = null;
    clearTimers();
    if (ws) { try { ws.terminate(); } catch {} ws = null; }
  }

  return {
    start: connect,
    stop,
    send,
    isReady: () => authenticated,
    stats: () => ({ ...stats }),
    // For tests: force the current socket down as if the network failed.
    _drop: drop,
  };
}

module.exports = { createHAConnection };
