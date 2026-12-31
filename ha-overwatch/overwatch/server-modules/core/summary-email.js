/* HA Overwatch server: the Alarm Summary (D-105) as an email and as the content of its PDF. No I/O, tested by
 * scripts/test-alarm-summary.js. The look is that of the detection report. Names come from Home Assistant: esc() for all. */
const { summaryReason, reasonText, reasonHtml } = require("./report-reason");
const { eventRows, rowHtml } = require("./detection-email");
const { alarmTitle, plain, linkButton, TONES } = require("./incident-email");
const { stateOf, labelHtml, shortWhen, clockText } = require("./report-words");

const FONT = "font-family:Arial,Helvetica,sans-serif;", BLUE = "#0b3d78", INK = "#17191c", DARK = "#454a50";
const LOOK = TONES.look;
const MAX_LOOK = 12, MAX_ROWS = 400, MAX_EMAIL_PICTURES = 60, MAX_PICTURES = 400;
const SAME_ZONE_MS = 5 * 60000, LONGEST_MS = 30 * 60000, SAME_MOMENT_MS = 2000;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const list = names => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const unique = xs => [...new Set(xs)];
const first = (text, change) => text.charAt(0)[change]() + text.slice(1);

/* What belongs together: seen soon after each other in zones next to each other, or again in the same zone within five minutes.
 * near, gapMs: as for detection-visits.js. Returns [[events]], the oldest first. */
function joinEvents(events, { near, gapMs }) {
  let groups = [];
  for (const e of [...events].sort((a, b) => a.at - b.at)) {
    const fits = g => e.at - g[0].at < LONGEST_MS && g.some(x => near(x.zoneId, e.zoneId) && e.at - (x.until || x.at) <= (x.zoneId === e.zoneId ? Math.max(SAME_ZONE_MS, gapMs) : gapMs));
    const mine = groups.filter(fits);
    groups = groups.filter(g => !mine.includes(g));
    groups.push([...mine.flat(), e].sort((a, b) => a.at - b.at));
  }
  return groups.sort((a, b) => a[0].at - b[0].at);
}

/* summary: { from, to, test, alarms: [{ name, state, triggered, seen: how often }],
 *   triggered: [{ at, ended: ms or null while it goes on, title, what, way: [zones before it], disarmed: ms or null, by, reported, pictures }],
 *   groups: [{ alarms: [{ id, name }], path: from event-path.js, events: [{ key, type, name, zoneId, zone, armed, alarms: [ids], also, note, at, until, pictures }] }],
 *     what belongs together: a detection report, or detections that no alarm reported (alarms: [])
 *   changes: [{ name, on, at, by }], offline: [{ name, zones, from, to }], off: [{ from, to }]: when Overwatch itself was not running }
 * A picture is { name, at, bytes, file, media_id, content_type, small, around }.
 * Returns what both show: { title, when, short, line, at, alarms, rows }. The rows are one timeline, the oldest first, as those of the
 * other reports (detection-email.js), with `section` on the first one of each day. */
function summaryContent(summary, { timeZone = "UTC", locale = "en" } = {}) {
  const format = opts => { const f = new Intl.DateTimeFormat(locale, { timeZone, ...opts }); return ms => f.format(ms).replace(/\u202f/g, " "); };
  const short = format({ hour: "numeric", minute: "2-digit" }), time = format({ hour: "numeric", minute: "2-digit", second: "2-digit" }), day = format({ weekday: "long", day: "numeric", month: "long" });
  const lasted = ms => { const min = Math.round(ms / 60000); return min < 1 ? "less than a minute" : min < 120 ? `${min} min` : `${Math.round(min / 60)} hours`; };
  const captioned = p => ({ ...p, caption: `${time(p.at)}, ${p.name}${p.around ? " (nearby)" : ""}` });

  const triggered = summary.triggered.map(a => ({
    at: a.at, tone: "alarm", head: `${a.title} triggered`, pictures: (a.pictures || (a.picture ? [a.picture] : [])).map(captioned),
    devices: [a.what, a.way.length && `Someone came through ${list(a.way)}.`, `${a.ended ? `Lasted ${lasted(a.ended - a.at)}.` : "Still triggered."} ${a.disarmed ? `Disarmed at ${short(a.disarmed)}${a.by ? ` ${a.by}` : ""}.` : "It was not disarmed."}`, a.reported && "The full report was sent then."].filter(Boolean).join("\n"),
  }));

  const seen = summary.groups.flatMap(({ events, path, alarms = [] }, group) => {
    const report = { events, path, alarms, pictures: Object.fromEntries(events.map(e => [e.key, e.pictures])), notes: events.some(e => typeof e.note === "string") ? Object.fromEntries(events.map(e => [e.key, e.note || ""])) : null };
    return eventRows(report, time).map(r => {
      const own = r.pictures.filter(p => !p.around);   // another camera nearby only where there is nothing better
      return { ...r, group, devices: `${r.devices}${!alarms.length && r.tone === "bad" ? "\nNo alarm reports this." : ""}`.trim(), pictures: own.length ? own : r.pictures.slice(0, 1) };
    });
  });

  // A camera that comes and goes is one line.
  const offline = new Map();
  for (const o of summary.offline) offline.set(o.name, [...(offline.get(o.name) || []), o]);
  const look = [
    ...[...offline].map(([name, times]) => {
      const total = times.reduce((ms, o) => ms + o.to - o.from, 0), whole = total >= (summary.to - summary.from) * 0.99;
      return { at: times[0].from, head: `${name} was offline ${whole ? "all the time" : `for ${lasted(total)}${times.length > 1 ? ` in all, ${times.length} times` : ""}`}`,
        devices: `Anyone in ${list(unique(times.flatMap(o => o.zones)))} may not have been seen then.` };
    }),
    ...summary.off.map(o => ({ at: o.from, head: `Overwatch was not running for ${lasted(o.to - o.from)}`, devices: "What happened then is not in this summary." })),
  ].map(l => ({ ...l, tone: "look", pictures: [] }));

  const changes = [];   // alarms that changed at the same moment for the same reason are one line
  for (const c of summary.changes) {
    const same = changes.findLast(x => x.on === c.on && x.by === c.by && c.at - x.at <= SAME_MOMENT_MS);
    if (same) same.names.push(c.name); else changes.push({ ...c, names: [c.name] });
  }
  const armed = changes.map(c => {
    const state = c.on ? "armed" : "disarmed", by = c.names.length > 1 ? c.by.replace("all its zones", "all their zones") : c.by;
    return { at: c.at, tone: "seen", state, rest: `${alarmTitle(c.names)} ${by}`, head: `${alarmTitle(c.names)} ${state} ${by}`, devices: "", pictures: [] };
  });

  const rows = [...seen, ...triggered, ...look, ...armed].sort((a, b) => a.at - b.at || !!b.off - !!a.off).map(r => ({ ...r, time: time(r.at), short: short(r.at) }));
  let last = "";
  for (const r of rows) { const d = day(r.at); r.day = d; if (d !== last) r.section = last = d; }
  const total = summary.groups.reduce((sum, g) => sum + g.events.length, 0), n = summary.triggered.length;
  return {
    title: `${summary.test ? "Test: " : ""}Alarm Summary`, short: shortWhen(summary.from, summary.to, { timeZone, locale }), when: `${day(summary.from)}, ${short(summary.from)} to ${day(summary.to)}, ${short(summary.to)}`,
    line: first([n ? `${n} alarm${n === 1 ? "" : "s"} triggered` : "no alarm was triggered", total ? `${total}${n ? " other" : ""} detection${total === 1 ? "" : "s"}` : `no ${n ? "other " : ""}detections`].join(", "), "toUpperCase"),
    reason: summaryReason({ ...summary.sent, test: summary.test, again: summary.again, at: clockText(summary.sent?.at, locale) || short(summary.to) }),
    look: needsLook(triggered, look), at: short(summary.to), alarms: summary.alarms.map(a => ({ ...a, state: stateOf(a.state) })), rows,
  };
}

// What to look at first, the oldest first, without pictures: those are in the timeline.
const needsLook = (triggered, look) => [...triggered.map(r => ({ at: r.at, head: r.head, text: r.devices.split("\n")[0] })), ...look.map(r => ({ at: r.at, head: r.head, text: r.devices }))].sort((a, b) => a.at - b.at);

// The pictures that fit in maxBytes: those of triggered alarms, then one of each event, a second one of each and so on, so that a
// busy hour cannot take the room of the rest of the day. In an event the first picture of every line goes first.
function choose(rows, maxBytes, max) {
  const cids = new Map(), left = new Set(), chosen = [];   // media id -> cid
  let bytes = 0;
  const ranked = [], events = new Map();
  for (const r of rows) for (const [i, p] of r.pictures.entries()) {
    if (r.tone === "alarm") { ranked.push({ rank: -1, p }); continue; }
    if (!events.has(r.group)) events.set(r.group, []);
    events.get(r.group).push({ i, p });
  }
  for (const all of events.values()) for (const [rank, { p }] of all.sort((a, b) => a.i - b.i).entries()) ranked.push({ rank, p });
  ranked.sort((a, b) => a.rank - b.rank);
  for (const { p } of ranked) {
    if (cids.has(p.media_id) || left.has(p.media_id)) continue;
    if (cids.size >= max || bytes + p.bytes > maxBytes) { left.add(p.media_id); continue; }
    bytes += p.bytes;
    cids.set(p.media_id, `summary${cids.size + 1}@overwatch`);
    chosen.push({ media_id: p.media_id, content_type: p.content_type, cid: cids.get(p.media_id) });
  }
  const rowsWith = rows.map(r => ({ ...r, pictures: r.pictures.filter(p => cids.has(p.media_id)).map(p => ({ ...p, cid: cids.get(p.media_id) })) }));
  return { rows: rowsWith, total: cids.size + left.size, count: cids.size, bytes, chosen };
}
// The lines that an email has room for: without what cleared, then without those that have no picture, the last ones first.
function fitRows(rows, max) {
  let left = rows.length - max;
  const drop = new Set();
  for (const fits of [r => r.off, r => r.kind && !r.pictures.length]) for (const r of rows.toReversed()) if (left > 0 && !drop.has(r) && fits(r)) { drop.add(r); left--; }
  let last = "";
  return rows.filter(r => !drop.has(r)).slice(0, max).map(r => { const section = r.day !== last ? r.day : undefined; last = r.day; return { ...r, section }; });
}
const lookLines = ({ look, rows }) => {
  const lines = look.slice(0, MAX_LOOK).map(l => ({ ...l, time: rows.find(r => r.at === l.at)?.short || "" }));
  return look.length > MAX_LOOK ? [...lines, { time: "", head: `${look.length - MAX_LOOK} more in the timeline`, text: "" }] : lines;
};
const NOT_SHOWN = (left, where) => `${left} more picture${left === 1 ? "" : "s"} did not fit in ${where}. ${left === 1 ? "It is" : "They are"} in the History.`;

/* pdf: { pictures: how many it has } when a PDF goes with it, { link, text } for a link to it instead (shared-reports.js),
 * "failed" when it could not be made, null for neither
 * Returns { subject, text, html, pictures, bytes }. */
function buildSummaryEmail(summary, { maxBytes = Infinity, pdf = null, ...options } = {}) {
  const c = summaryContent(summary, options), pics = choose(c.rows, maxBytes, MAX_EMAIL_PICTURES), rows = fitRows(pics.rows, MAX_ROWS), lookAt = lookLines(c), left = pics.rows.length - rows.length, less = pics.count < pics.total;
  const notes = [left && `${left} more lines are not shown.`, less && `This email shows ${pics.count} of ${pics.total} pictures.`, pdf?.link && `The full report is too big to email. ${pdf.text}`,
    (left || less) && pdf?.pictures > 0 && (pdf.pictures >= pics.total ? "The attached PDF has everything." : "The attached PDF has more."),
    pdf === "failed" && "The PDF copy of this summary could not be attached. The reason is in the add-on's log."].filter(Boolean).join(" ");
  const table = inner => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${inner}</table>`, words = (size, colour, more = "") => `style="${FONT}font-size:${size}px;line-height:${Math.round(size * 1.4)}px;color:${colour};${more}"`;
  const h2 = text => `<h2 style="${FONT}margin:0 0 10px;font-size:20px;line-height:26px;color:${INK}">${esc(text)}</h2>`, section = (title, inner) => `<tr><td style="padding:18px 24px 4px">${h2(title)}${inner}</td></tr>`;
  const cell = (inner, more = "") => `<td valign="top" ${words(15, INK, `border-top:1px solid #e1e5e9;padding:8px 10px 8px 0;${more}`)}>${inner}</td>`, top = t => `<td ${words(14, DARK, "padding:0 10px 6px 0")}>${t}</td>`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.title)}</title></head><body style="margin:0;padding:0;background:#e4e6e9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-collapse:collapse">
<tr><td bgcolor="${BLUE}" style="${FONT}background:${BLUE};color:#ffffff;padding:26px 24px"><h1 style="margin:0;font-size:26px;line-height:32px;color:#ffffff">${esc(c.title)}</h1><p style="margin:8px 0 0;font-size:16px;line-height:23px;color:#ffffff">${esc(c.line)}<br>${esc(c.when)}</p></td></tr>
${reasonHtml(c.reason)}
${notes ? `<tr><td ${words(14, DARK, "padding:14px 24px 0")}>${pdf?.link ? linkButton(pdf.link, BLUE) : ""}${esc(notes)}</td></tr>` : ""}
${lookAt.length ? section("Needs a look", table(lookAt.map(l => `<tr><td bgcolor="${LOOK.back}" ${words(15, INK, `border-left:4px solid ${LOOK.bar};border-top:1px solid #ffffff;background:${LOOK.back};padding:8px 12px`)}><b>${esc(l.time)}</b> ${esc(plain(l.head))}${l.text ? `<br><span ${words(14, DARK)}>${esc(l.text)}</span>` : ""}</td></tr>`).join(""))) : ""}
${c.alarms.length ? section("Alarms", table(`<tr>${["Alarm", `At ${esc(c.at)}`, "Triggered", "Detections"].map(top).join("")}</tr>${c.alarms.map(a => `<tr>${cell(`<b>${esc(a.name)}</b>`)}${cell(labelHtml(a.state))}${cell(a.triggered)}${cell(a.seen)}</tr>`).join("")}`)) : ""}
${rows.length ? `<tr><td style="padding:18px 24px 12px">${table(rows.map((r, i) => `${r.section ? `<tr><td colspan="2" style="padding:${i ? 18 : 0}px 0 0">${h2(r.section)}</td></tr>` : ""}${rowHtml(r, false)}`).join("\n"))}</td></tr>` : ""}
<tr><td style="${FONT}border-top:1px solid #e3e5e8;padding:16px 24px 26px;font-size:13px;line-height:19px;color:#555b61">Sent by HA Overwatch.</td></tr>
</table></body></html>`;
  const text = [c.title, c.line, c.when, reasonText(c.reason), notes, pdf?.link,
    ...(lookAt.length ? ["", "Needs a look:", ...lookAt.map(l => `${l.time} ${plain(l.head)}. ${l.text}`)] : []),
    ...(c.alarms.length ? ["", `Alarms at ${c.at}:`, ...c.alarms.map(a => `${a.name}: ${a.state.word}. Triggered: ${a.triggered}. Detections: ${a.seen}`)] : []),
    ...rows.flatMap(r => [...(r.section ? ["", `${r.section}:`] : []), `${[`${r.time} ${plain(r.head)}`, ...r.devices.split("\n")].filter(Boolean).map(x => x.replace(/\.$/, "")).join(". ")}.`])].filter((x, i, all) => x || all[i - 1]).join("\n").trim();
  return { subject: `${c.title}: ${c.line}, ${c.short}`, text, html, pictures: pics.chosen, bytes: pics.bytes };
}

// For incident-pdf.js. count: its pictures.
function summaryPdfReport(summary, { maxBytes = Infinity, max = MAX_PICTURES, ...options } = {}) {
  const c = summaryContent(summary, options), pics = choose(c.rows, maxBytes, max);
  return {
    title: c.title, summary: `${c.line}\n${c.when}`, colour: BLUE, count: pics.count, reason: c.reason, facts: pics.count < pics.total ? [["Note", NOT_SHOWN(pics.total - pics.count, "this PDF")]] : [], look: lookLines(c),
    alarms: { heads: ["Alarm", `At ${c.at}`, "Triggered and detections"], rows: c.alarms.map(a => ({ name: a.name, state: a.state, zones: `${a.triggered ? `Triggered ${a.triggered === 1 ? "once" : `${a.triggered} times`}` : "Not triggered"}, ${a.seen || "no"} detection${a.seen === 1 ? "" : "s"}` })) },
    rows: pics.rows.map(r => ({ ...r, half: true, pictures: r.pictures.map(p => ({ file: p.file, caption: p.caption })) })),
  };
}

module.exports = { joinEvents, summaryContent, buildSummaryEmail, summaryPdfReport };
