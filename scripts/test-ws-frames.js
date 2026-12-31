// Tests for the WebSocket proxy's frames (server-modules/core/ws-frames.js, #220). Run: node scripts/test-ws-frames.js
const assert = require("assert");
const path = require("path");
const R = path.join(__dirname, "..", "ha-overwatch");
const { splitFrames, textFrame, messageType } = require(path.join(R, "overwatch", "server-modules", "core", "ws-frames"));
// ws's own reader, as a strict Home Assistant would read the proxy's frames.
const Receiver = require(path.join(R, "node_modules", "ws", "lib", "receiver.js"));

function serverReads(buf) {
  const r = new Receiver({ isServer: true }), got = { messages: [], error: null };
  r.on("message", m => got.messages.push(String(m)));
  r.on("error", e => { got.error = e.message; });
  return new Promise(done => r.write(buf, () => setImmediate(() => done(got))));
}

(async () => {

// The proxy's sign-in to HA is masked: unmasked, a strict server refuses it with "MASK must be set".
const auth = JSON.stringify({ type: "auth", access_token: "t".repeat(200) });
assert.match((await serverReads(textFrame(auth))).error || "", /MASK must be set/);
assert.deepStrictEqual(await serverReads(textFrame(auth, { mask: true })), { messages: [auth], error: null });
const big = JSON.stringify({ type: "x", d: "y".repeat(70000) });
assert.deepStrictEqual((await serverReads(textFrame(big, { mask: true }))).messages, [big], "64 KB and more");

// Frames are cut whole from a buffer, whatever the chunks.
const a = textFrame(JSON.stringify({ type: "auth", access_token: "b" }), { mask: true });
const b = textFrame(JSON.stringify({ id: 1, type: "subscribe_events" }), { mask: true });
const both = Buffer.concat([a, b]);
let out = splitFrames(both);
assert.deepStrictEqual(out.frames.map(messageType), ["auth", "subscribe_events"], "two frames in one chunk");
assert.strictEqual(out.rest.length, 0);
for (let cut = 1; cut < both.length; cut++) {
  const first = splitFrames(both.subarray(0, cut));
  const second = splitFrames(Buffer.concat([first.rest, both.subarray(cut)]));
  assert.deepStrictEqual([...first.frames, ...second.frames].map(messageType), ["auth", "subscribe_events"], `cut at ${cut}`);
  assert.ok(Buffer.concat([...first.frames, ...second.frames].map(f => f.raw)).equals(both), "raw bytes unchanged");
}
// Unmasked frames from HA, a 16-bit length, and frames that are not text.
const fromHA = Buffer.concat([textFrame(JSON.stringify({ type: "auth_required" })), textFrame(JSON.stringify({ type: "auth_ok", pad: "p".repeat(300) })), Buffer.from([0x89, 0])]);
out = splitFrames(fromHA);
assert.deepStrictEqual(out.frames.map(messageType), ["auth_required", "auth_ok", null]);
assert.strictEqual(out.frames[2].opcode, 9);
assert.strictEqual(messageType({ text: "not json" }), null);
console.log("ws frames ok");
})().catch(e => { console.error(e); process.exit(1); });
