/* Checks how emails go to Home Assistant (core/ha-email.js): each names its pictures for itself (D-134). */
const assert = require("assert");
const S = require("../ha-overwatch/overwatch/server-modules/core/shared");
const sent = [];
S.haRegistry = { entities: [{ entity_id: "notify.me", platform: "smtp" }], devices: [] };
S.serverHaStates = {};
S._haApiRequest = async (method, path, data) => { sent.push(data); return { status: 200 }; };
require("../ha-overwatch/overwatch/server-modules/core/ha-email");

(async () => {
  const message = {
    subject: "s", text: "t", html: '<img src="cid:picture1@overwatch"><img src="cid:picture10@overwatch"><img src="cid:picture1@overwatch"><p>cid:other</p>',
    pictures: [1, 10].map(n => ({ media_id: `media/${n}.jpg`, content_type: "image/jpeg", cid: `picture${n}@overwatch` })),
    files: [{ media_id: "media/r.pdf", content_type: "application/pdf", filename: "Report.pdf" }],
  };
  await S.sendHaMessage("notify.me", message);
  await S.sendHaMessage("notify.me", message);
  const ids = sent.map(m => m.attachments.filter(a => a.content_id).map(a => a.content_id));
  for (const [i, m] of sent.entries()) {
    const used = [...m.html.matchAll(/src="cid:([^"]+)"/g)].map(x => x[1]);
    assert.deepStrictEqual(used, [ids[i][0], ids[i][1], ids[i][0]], "the HTML uses the names of its own pictures");
    assert.ok(m.html.includes("<p>cid:other</p>"));
    assert.deepStrictEqual([m.attachments[2].filename, m.attachments[2].content_id], ["Report.pdf", undefined]);
  }
  assert.ok(!ids[0].some(id => ids[1].includes(id)), "two emails never share a picture's name");
  const names = sent.map(m => m.attachments.slice(0, 2).map(a => a.filename));
  assert.ok(!names[0].some(n => names[1].includes(n)) && names.flat().every(n => /^[\w-]+\.jpg$/.test(n)));
  console.log("ha-email: all good");
})().catch(e => { console.error(e); process.exit(1); });
