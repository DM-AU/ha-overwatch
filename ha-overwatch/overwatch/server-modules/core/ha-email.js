/* HA Overwatch server: sends messages through Home Assistant's notify entities and actions (D-055).
 * Part of the server, loaded by server.js. Names shared with other parts are on S (see README.md in this folder).
 *
 * Home Assistant is replacing its notify.<name> actions with notify entities. Its SMTP integration already has: an entity
 * for each recipient, and smtp.send_message for HTML and pictures; its old actions stop working in HA 2027.3. So:
 *   - an SMTP entity gets the HTML and pictures,
 *   - any other notify entity, and any other notify action, gets the plain text,
 *   - an old SMTP action (chosen in the settings before) is sent through the entities that replaced it. */
const crypto = require("crypto");
const S = require("./shared");

S.sendHaMessage = sendHaMessage;
S.messageTargets = messageTargets;
S.isPlainMessageTarget = isPlainMessageTarget;
S.isEmailTarget = isEmailTarget;

const registry = () => (S.haRegistry?.entities || []).filter(e => e.entity_id.startsWith("notify.") && !e.disabled_by);
const label = e => S.serverHaStates[e.entity_id]?.attributes?.friendly_name || e.name || e.original_name || e.entity_id;

// The entities of the SMTP account that an old action belongs to. HA names both after the account.
function smtpEntitiesFor(action) {
  const name = action.replace(/^notify\./, "");
  const devices = new Map((S.haRegistry?.devices || []).map(d => [d.id, d.name || ""]));
  const slug = text => String(text).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const seen = new Set();
  // The same account may have been added twice: one message for each recipient.
  return registry().filter(e => e.platform === "smtp" && slug(devices.get(e.device_id)) === name && S.serverHaStates[e.entity_id]?.state !== "unavailable")
    .filter(e => !seen.has(label(e)) && seen.add(label(e))).map(e => e.entity_id);
}

// Whether a target takes no options, only words: a notify entity, or an old SMTP action.
function isPlainMessageTarget(target) {
  return !!S.serverHaStates[target] || registry().some(e => e.entity_id === target) || smtpEntitiesFor(target).length > 0;
}

// Whether a target gets the HTML, pictures and files.
function isEmailTarget(target) {
  const entity = registry().find(e => e.entity_id === target);
  return entity ? entity.platform === "smtp" : smtpEntitiesFor(target).length > 0;
}

// message: { subject, text, html, pictures: [{ media_id, content_type, cid }], files: [{ media_id, content_type, filename }] }
// Pictures are shown in the HTML where it uses their cid; files are attached. Only an email gets them.
// Each email gives its pictures names of their own (D-134): with the same names in every email, a mail program can show a
// picture that it kept from an older one.
async function sendHaMessage(target, { subject, text, html, pictures = [], files = [] }) {
  if (!/^notify\.[a-z0-9_]+$/.test(target)) throw new Error(`${target} is not a notify entity or action`);
  const entity = registry().find(e => e.entity_id === target);
  const smtp = entity ? (entity.platform === "smtp" ? [target] : []) : smtpEntitiesFor(target);
  if (smtp.length) {
    const mark = crypto.randomBytes(8).toString("hex"), cids = new Set(pictures.map(p => p.cid)), own = cid => `${mark}-${cid}`;
    await call("smtp", "send_message", {
      entity_id: smtp, title: subject, message: text,
      ...(html ? {
        html: html.replace(/cid:([^"]+)/g, (all, cid) => (cids.has(cid) ? `cid:${own(cid)}` : all)),
        attachments: [
          ...pictures.map((p, i) => ({ ...p, cid: own(p.cid), filename: `picture-${i + 1}-${mark}.${p.media_id.split(".").pop()}` })), ...files,
        ].map(f => ({
          media_source: { media_content_id: f.media_id, media_content_type: f.content_type },
          filename: f.filename,
          ...(f.cid ? { content_id: f.cid } : {}),
        })),
      } : {}),
    });
  } else if (entity || S.serverHaStates[target]) {
    await call("notify", "send_message", { entity_id: target, title: subject, message: text });
  } else {
    await call("notify", target.slice("notify.".length), { title: subject, message: text });
  }
}

async function call(domain, service, data) {
  const r = await S._haApiRequest("POST", `/api/services/${domain}/${service}`, data);
  if (r.status < 200 || r.status >= 300) throw new Error(`Home Assistant answered ${r.status}: ${String(r.body || "").slice(0, 200)}`);
}

// What a message can be sent to: email first, then other entities, then actions that have no entity.
async function messageTargets() {
  // The same email account added twice gives each address twice: offer it once.
  const entities = registry().map(e => ({ id: e.entity_id, name: label(e), email: e.platform === "smtp" }))
    .filter((e, i, all) => !e.email || all.findIndex(x => x.email && x.name === e.name) === i);
  let actions = [];
  try {
    const r = await S._haApiRequest("GET", "/api/services");
    const names = Object.keys(JSON.parse(r.body).find(d => d.domain === "notify")?.services || {});
    actions = names.map(n => `notify.${n}`).filter(id => !["notify.send_message", "notify.persistent_notification"].includes(id) && !entities.some(e => e.id === id) && !smtpEntitiesFor(id).length)
      .map(id => ({ id, name: id, email: false }));
  } catch (e) { console.warn("[HA-Overwatch] Could not list notify actions:", e.message); }
  const byName = (a, b) => b.email - a.email || a.name.localeCompare(b.name);
  return [...entities.sort(byName), ...actions.sort(byName)];
}
