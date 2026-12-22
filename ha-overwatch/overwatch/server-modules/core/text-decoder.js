/* HA Overwatch server: single-byte text for Node builds that cannot decode it.
 * Alpine's Node, which the add-on image has, comes with little language data. `new TextDecoder("ascii")`, which the web
 * standard calls windows-1252, then throws, and pdfkit's font reader needs it as soon as it loads (D-054). */
const SINGLE_BYTE = new Set(["ascii", "us-ascii", "latin1", "iso-8859-1", "windows-1252", "cp1252"]);

// Puts a stand-in in place, only when it is needed. Bytes 0x80 to 0x9f come out as Latin-1; font tables have none.
function ensureTextDecoder() {
  try { new TextDecoder("ascii"); return; } catch {}
  const Native = globalThis.TextDecoder;
  globalThis.TextDecoder = class TextDecoder {
    constructor(label = "utf-8", options) {
      if (!SINGLE_BYTE.has(String(label).trim().toLowerCase())) return new Native(label, options);
      this.encoding = "windows-1252";
    }
    decode(data = new Uint8Array()) {
      const bytes = ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : Buffer.from(data);
      return bytes.toString("latin1");
    }
  };
}

module.exports = { ensureTextDecoder };
