/* HA Overwatch server: what an alarm report and a detection report have in common (D-119): "Why you got this" as a list of facts, and
 * "What happened" as blocks, one for each visit, with a word that says what it had to do with the report. No I/O, tested by
 * scripts/test-report-blocks.js. Mail programs ignore style sheets and most layout, so the HTML is tables with inline styles.
 * Names come from Home Assistant and people: esc() for all. */
const { KINDS, stateOf, labelHtml } = require("./report-words");
const { LEVELS } = require("./severity");

const GAP_MS = 5 * 60000;    // a visit ends after this long without a detection of the same kind in the same zone
const AGAIN_MS = 3000;       // a sensor that was off for less than this never really stopped
const BURST_MS = 10000;      // pictures of one camera this close together show the same
const EACH = 3;              // pictures of a block
const FONT = "font-family:Arial,Helvetica,sans-serif;";
const INK = "#17191c", DARK = "#454a50";
const BACK = { alarm: "#fbe3e4", check: "#fff3d1", ordinary: "#f1f3f5" };   // behind a block; the word on it says the same
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const list = names => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const some = (names, max) => names.length > max ? `${names.slice(0, max).join(", ")} and ${names.length - max} more` : list(names);
const unique = xs => [...new Set(xs)];
const capital = s => s.charAt(0).toUpperCase() + s.slice(1);

// Zone names stand out everywhere. Z() marks one in a text, plain() takes the marks out again, and the PDF reads them too.
const Z = name => `\u0001${String(name ?? "").replace(/[\u0001\u0002]/g, "")}\u0002`;
const plain = s => String(s ?? "").replace(/[\u0001\u0002]/g, "");
const ZONE = "#0b3d78";
const rich = (s, colour = ZONE) => esc(s).replace(/\u0001/g, `<b style="color:${colour}">`).replace(/\u0002/g, "</b>");

const isDoor = type => ["door", "window"].includes(type);
// "Person", "Door opened"
const seenWord = type => `${KINDS[type]?.word || "Something"}${isDoor(type) ? " opened" : ""}`;
const sensorOf = name => String(name || "").replace(/(\S)\s+detected$/i, "$1");
// home: the names of who was home, null when it is not known.
const homeText = home => (!home ? "" : home.length ? list(home) : "Nobody");

/* items: detections [{ at, until: null while it goes on, type, zones: [names], sensor, group: what belongs together, ... }]
 * Returns visits, the oldest first: [{ at, until: null while it goes on, items, count: a sensor that was off for a moment counts once }]. */
function visitsOf(items, gap = GAP_MS) {
  const open = new Map(), all = [];
  for (const i of [...items].sort((a, b) => a.at - b.at)) {
    const key = `${i.type}/${i.group}`;
    let v = open.get(key);
    if (!v || (v.until !== null && i.at - v.until > gap)) { open.set(key, v = { at: i.at, until: i.at, items: [], count: 0, off: {} }); all.push(v); }
    if (!(i.at - v.off[i.sensor] < AGAIN_MS) || isDoor(i.type)) v.count += 1;
    v.items.push(i);
    v.off[i.sensor] = i.until;
    v.until = v.until === null || !i.until ? null : Math.max(v.until, i.until);
  }
  return all.map(({ off, ...v }) => v);
}

// The best few of a visit: the first, the last and between. Of the same moment a sharp one.
function pick(pictures, n = EACH) {
  const bursts = [];
  for (const p of [...pictures].sort((a, b) => a.at - b.at)) {
    const same = bursts.findLast(b => b[0].name === p.name && p.at - b[0].at <= BURST_MS);
    if (same) same.push(p); else bursts.push([p]);
  }
  const all = bursts.map(b => b.find(p => !p.small) || b[0]);
  return all.length <= n ? all : Array.from({ length: n }, (_, i) => all[Math.round(i * (all.length - 1) / (n - 1))]);
}

/* A block: { mark: { word, colour }, level, at, time, head, sub: [lines], pictures, small: pictures four beside each other, id: for a link to it }.
 * grid: a small table, rows of texts. time: how a time is written. */
function visitBlock(v, { mark, level, time, sub = [], pictures = [] }) {
  const type = v.items[0].type, zones = unique(v.items.flatMap(i => i.zones)), from = time(v.at), to = v.until ? time(v.until) : "";
  const sensors = some(unique(v.items.map(i => sensorOf(i.sensor))).filter(Boolean), 3);
  return {
    mark, level, at: v.at,
    time: isDoor(type) ? `${from}${to && v.until > v.at ? `, closed ${to}` : ""}` : to && to !== from ? `${from} to ${to}` : from,
    head: `${seenWord(type)}${zones.length ? ` in ${list(zones.map(Z))}` : ""}`,
    sub: [[sensors, v.count > 1 && (isDoor(type) ? `opened ${v.count} times` : `${v.count} detections`)].filter(Boolean).join(", "), ...sub].filter(Boolean),
    pictures: pick(pictures),
  };
}
// An alarm that was armed or disarmed meanwhile. The word has the colour of the chart.
const stateBlock = ({ at, on, name, by }, time) => ({ mark: stateOf(on ? "armed" : "disarmed"), level: "ordinary", at, time: time(at), head: `${name} ${on ? "armed" : "disarmed"}${by ? ` ${by}` : ""}`, sub: [], pictures: [] });

/* Which pictures of the blocks go in an email: first one of each block, those that matter most before the others, then a second one
 * of each, and so on. top: the one that goes before all others. Returns { cids: a Set, bytes }. */
function fitting(blocks, { top = null, max, maxBytes }) {
  const cids = new Set(), order = [...blocks].sort((a, b) => (a.level === "ordinary") - (b.level === "ordinary"));
  let bytes = 0;
  const add = p => {
    if (!p || cids.has(p.cid) || cids.size >= max || bytes + (p.bytes || 0) > maxBytes) return;
    bytes += p.bytes || 0;
    cids.add(p.cid);
  };
  add(top);
  for (let n = 1; order.some(b => b.pictures.length >= n); n++) for (const b of order) if (b.pictures.filter(p => cids.has(p.cid)).length < n) add(b.pictures.find(p => !cids.has(p.cid)));
  return { cids, bytes };
}

/* All lines of a report, for the PDF and the History: one for each detection with when it stopped, instead of another line for that. Only an
 * alarm that was triggered has a colour behind it, because colours say how much something matters. */
const allRows = rows => rows.filter(r => !r.off || r.pictures?.length).map(r => ({ ...r, tone: r.tone === "alarm" ? "alarm" : "", devices: [r.devices, r.until].filter(Boolean).join("\n") }));

/* ── HTML and text ── */
const table = inner => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${inner}</table>`;
const heading = text => `<h2 style="${FONT}margin:0 0 10px;font-size:20px;line-height:26px;color:${INK}">${text}</h2>`;
const image = (p, width) => `<img src="cid:${p.cid}" width="${width}" alt="${esc(p.caption)}" style="display:block;width:100%;height:auto;border:0;border-radius:4px"><p style="${FONT}margin:4px 0 0;font-size:13px;line-height:17px;color:${DARK}">${esc(p.caption)}</p>`;
const headerHtml = ({ title, lines, colour }) => `<tr><td bgcolor="${colour}" style="${FONT}background:${colour};color:#ffffff;padding:26px 24px"><h1 style="margin:0;font-size:26px;line-height:32px;color:#ffffff">${esc(title)}</h1>${lines.filter(Boolean).map((l, i) => `<p style="margin:${i ? 2 : 8}px 0 0;font-size:16px;line-height:23px;color:#ffffff">${i ? rich(l, "#ffffff") : `<b>${rich(l, "#ffffff")}</b>`}</p>`).join("")}</td></tr>`;
// facts: [[name, value, a word on a colour before it]]
function whyHtml(facts, main) {
  const row = ([name, value, label]) => `<tr><td valign="top" width="112" style="${FONT}width:112px;border-top:1px solid #dfe3e7;padding:7px 10px 7px 0;font-size:14px;line-height:22px;color:${DARK}">${esc(name)}</td><td valign="top" style="${FONT}border-top:1px solid #dfe3e7;padding:7px 0;font-size:16px;line-height:22px;color:${INK}">${label ? `${labelHtml(label)} ` : ""}${rich(value)}</td></tr>`;
  return `<tr><td style="padding:22px 24px 10px">${heading("Why you got this")}${main ? `${image(main, 592)}<p style="margin:0;font-size:10px;line-height:10px">&nbsp;</p>` : ""}${table(facts.map(row).join(""))}</td></tr>`;
}
function blockHtml(b) {
  const colour = LEVELS[b.level].colour, back = BACK[b.level], across = b.small ? 4 : Math.min(3, Math.max(2, b.pictures.length)), width = Math.floor(100 / across), rows = [];
  for (let i = 0; i < b.pictures.length; i += across) rows.push(`<tr>${Array.from({ length: across }, (_, k) => `<td valign="top" width="${width}%" style="padding:8px 8px 0 0">${b.pictures[i + k] ? image(b.pictures[i + k], Math.floor(560 / across)) : ""}</td>`).join("")}</tr>`);
  // Colours are attributes too: some mail programs drop a background that is only a style.
  return `<tr><td style="padding:0 0 10px">${b.id ? `<a id="${b.id}" name="${b.id}"></a>` : ""}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${back}" style="background:${back};border:1px solid ${b.level === "ordinary" ? "#c9ced3" : colour};border-radius:6px"><tr><td style="${FONT}padding:11px 14px 12px;font-size:14px;line-height:20px;color:${DARK}">${b.mark ? `${labelHtml(b.mark)}&nbsp; ` : ""}${esc(b.time)}<div style="padding-top:4px;font-size:17px;line-height:23px;font-weight:bold;color:${INK}">${rich(b.head)}</div>${b.sub.map(s => `<div>${rich(s)}</div>`).join("")}${b.grid ? table(b.grid.map(cells => `<tr>${cells.map((c, i) => `<td valign="top" width="${[28, 24, 48][i]}%" style="${FONT}padding:3px 10px 0 0;font-size:14px;line-height:20px;color:${i ? DARK : INK}">${i ? esc(c) : `<b>${esc(c)}</b>`}</td>`).join("")}</tr>`).join("")) : ""}${rows.length ? table(rows.join("")) : ""}</td></tr></table></td></tr>`;
}
// A block may start a new day: b.section.
const blocksHtml = (blocks, title = "What happened, old to new") => `<tr><td style="padding:16px 24px 8px">${title ? heading(title) : ""}${table(blocks.map(b => `${b.section ? `<tr><td style="${FONT}padding:8px 0;font-size:17px;line-height:23px;font-weight:bold;color:${INK}">${esc(b.section)}</td></tr>` : ""}${blockHtml(b)}`).join("\n"))}</td></tr>`;
const footHtml = (parts, link = "") => `<tr><td style="${FONT}border-top:1px solid #e3e5e8;padding:16px 24px 26px;font-size:14px;line-height:21px;color:${DARK}">${link}${parts.filter(Boolean).map(esc).join("<br>")}<br>Sent by HA Overwatch.</td></tr>`;
const page = (title, inner) => `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="margin:0;padding:0;background:#e4e6e9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-collapse:collapse">
${inner.filter(Boolean).join("\n")}
</table></body></html>`;

const factText = ([name, value, label]) => `${name}: ${label ? `${label.word}. ` : ""}${plain(value)}`;
const blockText = b => [`${b.time}${b.mark ? `  ${b.mark.word}` : ""}: ${plain(b.head)}`, ...b.sub.map(s => `    ${plain(s)}`), ...(b.grid || []).map(c => `    ${c.join(": ").replace(": ", ", ")}`)].join("\n");

module.exports = { esc, list, some, unique, capital, Z, plain, rich, ZONE, isDoor, seenWord, sensorOf, homeText, visitsOf, pick, visitBlock, stateBlock, fitting, allRows, BACK, table, heading, headerHtml, whyHtml, blocksHtml, footHtml, page, factText, blockText };
