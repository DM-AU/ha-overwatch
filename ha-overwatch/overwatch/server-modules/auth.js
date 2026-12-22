/* ============================================================
 * HA-Overwatch: server-side access control (Phase 1)
 *
 * Every request is given one role:
 *   admin        came through Home Assistant ingress (HA has already logged
 *                the user in), or from loopback when running standalone
 *   panel        a wall tablet or browser paired once with a pairing code
 *   integration  the ha_overwatch custom integration, by its stored key
 *   none         anything else: may only see the pairing page
 *
 * State lives in <data>/config/auth.json, which is never served as a file.
 * Device tokens and pairing codes are stored only as SHA-256 hashes.
 * See docs/ARCHITECTURE.md "Access control" and docs/DECISIONS.md D-026.
 * ============================================================ */

const fs     = require("fs");
const path   = require("path");
const crypto = require("crypto");

const INGRESS_IP      = "172.30.32.2";   // Supervisor ingress proxy (documented by HA)
const HA_CORE_IPS     = new Set(["172.30.32.1", "127.0.0.1", "::1"]);
const COOKIE_NAME     = "ow_device";
const COOKIE_MAX_AGE  = 10 * 365 * 24 * 3600;
const CODE_TTL_MS     = 10 * 60 * 1000;
const CODE_MAX_TRIES  = 5;
const SEEN_WRITE_MS   = 10 * 60 * 1000;   // throttle last-seen writes
const PAIR_WINDOW_MS  = 60 * 1000;
const PAIR_MAX_PER_IP = 10;

function sha256(s) { return crypto.createHash("sha256").update(String(s)).digest("hex"); }
function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function normIp(ip) { return String(ip || "").trim().replace(/^::ffff:/, ""); }

function createAuth({ dataDir, isAddon, loopbackAdmin }) {
  const file = path.join(dataDir, "config", "auth.json");
  let cache = null, cacheMtime = 0;
  const pairAttempts = new Map();   // ip -> [timestamps]

  function load() {
    let mtime = 0;
    try { mtime = fs.statSync(file).mtimeMs; } catch {}
    if (cache && mtime === cacheMtime) return cache;
    let data = {};
    try { data = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch {}
    if (!Array.isArray(data.devices)) data.devices = [];
    cache = data; cacheMtime = mtime;
    if (!data.integration_key) { data.integration_key = crypto.randomBytes(32).toString("hex"); save(data); }
    return cache;
  }
  function save(data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, file);
    cache = data;
    try { cacheMtime = fs.statSync(file).mtimeMs; } catch { cacheMtime = 0; }
  }

  function cookieValue(req) {
    const raw = req.headers.cookie || "";
    for (const part of raw.split(";")) {
      const i = part.indexOf("=");
      if (i > 0 && part.slice(0, i).trim() === COOKIE_NAME) return decodeURIComponent(part.slice(i + 1).trim());
    }
    return "";
  }

  // The address of the device itself. Forwarded headers are trusted only from
  // the ingress proxy; a direct client could otherwise claim any address.
  function clientIp(req) {
    const sock = normIp(req.socket?.remoteAddress);
    if (isAddon && sock === INGRESS_IP) {
      const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0];
      if (fwd.trim()) return normIp(fwd);
    }
    return sock;
  }

  // The name of who is signed in to HA, which the ingress proxy adds. Only for showing. Node reads headers as latin1.
  const ingressUser = req => Buffer.from(String(req.headers["x-remote-user-display-name"] || req.headers["x-remote-user-name"] || ""), "latin1").toString("utf8").trim().slice(0, 80) || null;

  function identify(req) {
    const sock = normIp(req.socket?.remoteAddress);
    const ip = clientIp(req);
    if (isAddon && sock === INGRESS_IP) return { role: "admin", via: "ingress", ip, user: ingressUser(req) };
    if (!isAddon && loopbackAdmin && (sock === "127.0.0.1" || sock === "::1")) return { role: "admin", via: "local", ip };
    const data = load();
    const key = req.headers["x-overwatch-key"];
    if (key && safeEqual(key, data.integration_key)) {
      if (!data.integration_key_seen) { data.integration_key_seen = new Date().toISOString(); save(data); }
      return { role: "integration", via: "key", ip };
    }
    const tok = cookieValue(req);
    if (tok) {
      const h = sha256(tok);
      const dev = data.devices.find(d => d.token_hash && safeEqual(d.token_hash, h));
      if (dev) {
        const now = Date.now();
        if (!dev.last_seen_at || now - Date.parse(dev.last_seen_at) > SEEN_WRITE_MS || dev.last_ip !== ip) {
          dev.last_seen_at = new Date(now).toISOString(); dev.last_ip = ip; save(data);
        }
        return { role: "panel", via: "device", ip, device: { id: dev.id, name: dev.name } };
      }
    }
    // Upgrade grace: an integration written by an older add-on version sends no
    // key until Home Assistant restarts. Until the key has been seen once, let
    // requests from the HA host read the integration's own endpoints.
    if (isAddon && !data.integration_key_seen && HA_CORE_IPS.has(normIp(req.socket?.remoteAddress))) {
      return { role: "integration", via: "grace", ip };
    }
    return { role: "none", via: "", ip };
  }

  function integrationKey() { return load().integration_key; }

  /* ── Pairing ─────────────────────────────────────────────── */
  function createPairingCode() {
    const data = load();
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    data.pairing = { code_hash: sha256(code), expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(), tries: 0 };
    save(data);
    return { code, expires_at: data.pairing.expires_at };
  }

  function cancelPairingCode() { const data = load(); delete data.pairing; save(data); }

  function rateLimited(ip) {
    const now = Date.now();
    const list = (pairAttempts.get(ip) || []).filter(t => now - t < PAIR_WINDOW_MS);
    list.push(now);
    pairAttempts.set(ip, list);
    return list.length > PAIR_MAX_PER_IP;
  }

  // Returns { ok, token, device } or { ok:false, status, error }
  function pair(code, name, ip) {
    if (rateLimited(ip)) return { ok: false, status: 429, error: "Too many attempts. Wait a minute and try again." };
    const data = load();
    const p = data.pairing;
    if (!p || Date.parse(p.expires_at) < Date.now()) {
      if (p) { delete data.pairing; save(data); }
      return { ok: false, status: 403, error: "No pairing code is active. Create one in Settings on an admin screen." };
    }
    if (!safeEqual(sha256(String(code || "").trim()), p.code_hash)) {
      p.tries = (p.tries || 0) + 1;
      if (p.tries >= CODE_MAX_TRIES) delete data.pairing;
      save(data);
      return { ok: false, status: 403, error: p.tries >= CODE_MAX_TRIES ? "Too many wrong codes. Create a new code." : "Wrong code." };
    }
    const token = crypto.randomBytes(32).toString("hex");
    const device = {
      id: "dev_" + crypto.randomBytes(6).toString("hex"),
      name: String(name || "").trim().slice(0, 60) || ("Device " + ip),
      token_hash: sha256(token),
      paired_at: new Date().toISOString(),
      paired_ip: ip,
      last_seen_at: new Date().toISOString(),
      last_ip: ip,
    };
    data.devices.push(device);
    delete data.pairing;
    save(data);
    return { ok: true, token, device: { id: device.id, name: device.name } };
  }

  function deviceCookie(token) {
    return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; SameSite=Strict`;
  }
  function clearCookie() { return `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict`; }

  function listDevices() {
    const data = load();
    return {
      devices: data.devices.map(d => ({ id: d.id, name: d.name, paired_at: d.paired_at, last_seen_at: d.last_seen_at, last_ip: d.last_ip })),
      pairing_active: !!(data.pairing && Date.parse(data.pairing.expires_at) > Date.now()),
      pairing_expires_at: data.pairing?.expires_at || null,
    };
  }

  function revokeDevice(id) {
    const data = load();
    const before = data.devices.length;
    data.devices = data.devices.filter(d => d.id !== id);
    if (data.devices.length !== before) save(data);
    return before !== data.devices.length;
  }

  function renameDevice(id, name) {
    const data = load();
    const dev = data.devices.find(d => d.id === id);
    if (!dev) return false;
    dev.name = String(name || "").trim().slice(0, 60) || dev.name;
    save(data);
    return true;
  }

  return { identify, clientIp, integrationKey, createPairingCode, cancelPairingCode, pair, deviceCookie, clearCookie, listDevices, revokeDevice, renameDevice, file };
}

/* ── Arm/disarm allow-list ───────────────────────────────────
 * Entries: an exact address (192.168.1.20), a CIDR range (192.168.1.0/24),
 * or a partial address meaning "starts with" (192.168.1 or 192.168.1.).
 * A full address matches only itself: before 0.05.36 the browser matched
 * "192.168.1.1" against 192.168.1.10 to .19 too, which was a bug.
 */
function ipv4ToInt(ip) {
  const p = String(ip).split(".");
  if (p.length !== 4 || p.some(x => !/^\d{1,3}$/.test(x) || +x > 255)) return null;
  return ((+p[0] << 24) >>> 0) + (+p[1] << 16) + (+p[2] << 8) + (+p[3]);
}

function ipMatchesEntry(ip, entry) {
  ip = normIp(ip); entry = String(entry || "").trim();
  if (!ip || !entry) return false;
  if (entry.includes("/")) {
    const [base, bitsStr] = entry.split("/");
    const bits = parseInt(bitsStr, 10), a = ipv4ToInt(ip), b = ipv4ToInt(base);
    if (a === null || b === null || !(bits >= 0 && bits <= 32)) return false;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return ((a & mask) >>> 0) === ((b & mask) >>> 0);
  }
  if (entry.endsWith("*")) entry = entry.slice(0, -1);
  if (ipv4ToInt(entry) !== null) return ip === entry;
  if (/^[\d.]+$/.test(entry)) {
    const prefix = entry.endsWith(".") ? entry : entry + ".";
    return ip.startsWith(prefix);
  }
  return ip.toLowerCase() === entry.toLowerCase();   // IPv6 or other: exact only
}

function ipAllowed(ip, list) {
  return Array.isArray(list) && list.some(e => ipMatchesEntry(ip, e));
}

module.exports = { createAuth, ipAllowed, ipMatchesEntry, COOKIE_NAME };
