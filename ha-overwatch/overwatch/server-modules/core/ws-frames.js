/* HA Overwatch server: WebSocket frames for the dashboard's proxy to Home Assistant (#220).
 * The proxy reads only the few frames of the sign-in exchange and passes everything else on unchanged.
 * Network chunks do not line up with frames: one chunk can hold part of a frame or several frames, so frames are
 * cut from a buffer and the rest is kept for the next chunk. No I/O here, so scripts/test-ws-frames.js can run it. */

const crypto = require("crypto");

// Cut every whole frame from buf. Returns { frames: [{ raw, opcode, fin, text }], rest }.
// text: the payload of a whole text frame, unmasked; null for any other frame.
function splitFrames(buf) {
  const frames = [];
  let at = 0;
  while (buf.length - at >= 2) {
    const b0 = buf[at], b1 = buf[at + 1];
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f, head = 2;
    if (len === 126) {
      if (buf.length - at < 4) break;
      len = buf.readUInt16BE(at + 2); head = 4;
    } else if (len === 127) {
      if (buf.length - at < 10) break;
      len = buf.readUInt32BE(at + 2) * 2 ** 32 + buf.readUInt32BE(at + 6); head = 10;
    }
    const start = at + head + (masked ? 4 : 0);
    if (buf.length < start + len) break;
    const opcode = b0 & 0x0f, fin = (b0 & 0x80) !== 0;
    let text = null;
    if (opcode === 1 && fin) {
      const payload = Buffer.from(buf.subarray(start, start + len));
      if (masked) {
        const mask = buf.subarray(start - 4, start);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      }
      text = payload.toString("utf8");
    }
    frames.push({ raw: buf.subarray(at, start + len), opcode, fin, text });
    at = start + len;
  }
  return { frames, rest: at ? Buffer.from(buf.subarray(at)) : buf };
}

// One text frame. A client (the proxy talking to Home Assistant) must mask what it sends: a strict server closes
// the connection on an unmasked frame ("MASK must be set").
function textFrame(text, { mask = false } = {}) {
  const payload = Buffer.from(text, "utf8");
  const len = payload.length;
  const head = len < 126 ? Buffer.from([0x81, len])
    : len < 65536 ? Buffer.from([0x81, 126, len >> 8, len & 0xff])
    : Buffer.concat([Buffer.from([0x81, 127]), (() => { const b = Buffer.alloc(8); b.writeUInt32BE(Math.floor(len / 2 ** 32), 0); b.writeUInt32BE(len >>> 0, 4); return b; })()]);
  if (!mask) return Buffer.concat([head, payload]);
  head[1] |= 0x80;
  const key = crypto.randomBytes(4);
  for (let i = 0; i < payload.length; i++) payload[i] ^= key[i % 4];
  return Buffer.concat([head, key, payload]);
}

// The JSON message type of a frame from splitFrames, or null.
function messageType(frame) {
  if (frame.text === null) return null;
  try { return JSON.parse(frame.text)?.type ?? null; } catch { return null; }
}

module.exports = { splitFrames, textFrame, messageType };
