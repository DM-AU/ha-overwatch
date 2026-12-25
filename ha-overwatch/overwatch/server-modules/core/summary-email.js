/* HA Overwatch server: the Alarm Summary (D-105) as an email and as the content of its PDF. No I/O, tested by
 * scripts/test-alarm-summary.js. The look is that of the detection report. Names come from Home Assistant: esc() for all. */
const { headline } = require("./detection-email");
const { alarmTitle, TONES } = require("./incident-email");
const { stateOf, shortWhen } = require("./report-words");

const FONT = "font-family:Arial,Helvetica,sans-serif;", BLUE = "#0b3d78", INK = "#17191c", DARK = "#454a50";
const LIVING = ["person", "animal", "vehicle"];
const MAX_ROWS = 40, MAX_CHANGES = 60, MAX_EMAIL_PICTURES = 24, MAX_PICTURES = 80, ROW_PICTURES = 4;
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
 *   triggered: [{ at, ended: ms or null while it goes on, title, what, way: [zones before it], disarmed: ms or null, by, reported, picture }],
 *   groups: [{ events: [{ key, type, name, zone, at, until, pictures }], path: from event-path.js, by: [alarm names], or none when no alarm reported it }],
 *   changes: [{ name, on, at, by }], offline: [{ name, zones, from, to }], off: [{ from, to }]: when Overwatch itself was not running }
 * A picture is { name, at, bytes, file, media_id, content_type, small }.
 * Returns what both show: { title, when, short, line, alarms, sections: [{ title, rows: [{ at, time, tone, head, text, pictures }] }], changes, more } */
function summaryContent(summary, { timeZone = "UTC", locale = "en" } = {}) {
  const format = opts => { const f = new Intl.DateTimeFormat(locale, { timeZone, ...opts }); return ms => f.format(ms).replace(/\u202f/g, " "); };
  const time = format({ hour: "numeric", minute: "2-digit" }), day = format({ weekday: "long", day: "numeric", month: "long" });
  const span = (from, to) => (time(from) === time(to) ? time(from) : `${time(from)} to ${time(to)}`);
  const lasted = ms => { const min = Math.round(ms / 60000); return min < 1 ? "less than a minute" : min < 120 ? `${min} min` : `${Math.round(min / 60)} hours`; };
  const caption = p => `${p.name}, ${time(p.at)}`;

  const triggered = summary.triggered.map(a => ({
    at: a.at, time: `${time(a.at)}${a.ended ? `, for ${lasted(a.ended - a.at)}` : ", still triggered"}`, tone: "alarm", head: `${a.title}: ${first(a.what, "toLowerCase")}`,
    text: [a.way.length && `Someone came through ${list(a.way)}.`, a.disarmed ? `It was disarmed at ${time(a.disarmed)}${a.by ? ` ${a.by}` : ""}.` : "It was not disarmed.", a.reported && "The full report was sent then."].filter(Boolean).join(" "),
    pictures: a.picture ? [{ ...a.picture, caption: caption(a.picture) }] : [],
  }));

  // The same thing more than once is one line, with the pictures of the time that has the most.
  const seen = new Map();
  for (const g of summary.groups) {
    const title = headline(g.events, g.path), key = g.path.two ? g.events[0].key : `${title}/${g.by}`, count = g.events.filter(e => e.pictures.length).length, had = seen.get(key) || { title, by: g.by, times: [], most: -1 };
    had.times.push([g.events[0].at, Math.max(...g.events.map(e => e.until || e.at))]);
    if (count > had.most) { had.best = g; had.most = count; }
    seen.set(key, had);
  }
  // One picture of each zone on the way, or of the zone where it stayed.
  const picturesOf = ({ events, path }) => {
    const stops = path.tracks.length ? path.tracks.flat() : [{ keys: events.map(e => e.key) }];
    const best = s => events.filter(e => s.keys.includes(e.key)).flatMap(e => e.pictures.map(picture => ({ e, picture })))
      .sort((a, b) => LIVING.includes(b.e.type) - LIVING.includes(a.e.type) || !!a.picture.around - !!b.picture.around || !!a.picture.small - !!b.picture.small || a.picture.at - b.picture.at)[0]?.picture;
    return unique(stops.map(best).filter(Boolean)).slice(0, ROW_PICTURES).map(p => ({ ...p, caption: caption(p) }));
  };
  const all = [...seen.values()].map(s => {
    const n = s.times.length, times = s.times.map(([at]) => time(at)), two = s.best.path.two && s.best.path.tracks.length > 1, pictures = picturesOf(s.best);
    return {
      at: s.times[0][0], time: n > 1 ? `${n} times` : span(...s.times[0]), tone: "seen", head: s.title, times: n, pictures,
      text: [s.by.length ? `${alarmTitle(s.by)}.` : "No alarm reports this.", two && `Probably two people. ${s.best.path.tracks.map((t, i) => `${i ? "Another" : "One"}: ${list(t.map(x => x.zone))}`).join(". ")}.`,
        n > 1 && `At ${n > 12 ? `${times.slice(0, 12).join(", ")} and ${n - 12} more` : list(times)}.${pictures.length ? " The pictures are of one of them." : ""}`].filter(Boolean).join(" "),
    };
  }).sort((a, b) => a.at - b.at);

  // A camera that comes and goes is one line.
  const offline = new Map();
  for (const o of summary.offline) offline.set(o.name, [...(offline.get(o.name) || []), o]);
  const look = [
    ...[...offline].map(([name, times]) => {
      const total = times.reduce((ms, o) => ms + o.to - o.from, 0), whole = total >= (summary.to - summary.from) * 0.99;
      return { at: times[0].from, time: whole ? "All the time" : times.length > 1 ? `${times.length} times` : span(times[0].from, times[0].to), head: `${name} was offline${whole ? "" : ` for ${lasted(total)}${times.length > 1 ? " in all" : ""}`}`,
        text: `Anyone in ${list(unique(times.flatMap(o => o.zones)))} may not have been seen then.` };
    }),
    ...summary.off.map(o => ({ at: o.from, time: span(o.from, o.to), head: "Overwatch was not running", text: "What happened then is not in this summary." })),
  ].sort((a, b) => a.at - b.at).map(l => ({ ...l, tone: "look", pictures: [] }));

  const changes = [];   // alarms that changed at the same moment for the same reason are one line
  for (const c of summary.changes) {
    const same = changes.findLast(x => x.on === c.on && x.by === c.by && c.at - x.at <= SAME_MOMENT_MS);
    if (same) same.names.push(c.name); else changes.push({ ...c, names: [c.name] });
  }
  const total = summary.groups.length, n = summary.triggered.length;
  return {
    title: `${summary.test ? "Test: " : ""}Alarm Summary`, short: shortWhen(summary.from, summary.to, { timeZone, locale }), when: `${day(summary.from)}, ${time(summary.from)} to ${day(summary.to)}, ${time(summary.to)}`,
    line: first([n ? `${n} alarm${n === 1 ? "" : "s"} triggered` : "no alarm was triggered", total ? `${total}${n ? " other" : ""} detection${total === 1 ? "" : "s"}` : `no ${n ? "other " : ""}detections`].join(", "), "toUpperCase"),
    at: time(summary.to), alarms: summary.alarms.map(a => ({ ...a, state: stateOf(a.state) })),
    sections: [{ title: "Triggered", rows: triggered }, { title: n ? "Other detections" : "Detections", rows: all.slice(0, MAX_ROWS) }, { title: "Needs a look", rows: look }].filter(s => s.rows.length),
    changes: changes.slice(0, MAX_CHANGES).map(c => ({ at: c.at, time: time(c.at), text: `${list(c.names)} ${c.on ? "armed" : "disarmed"} ${c.names.length > 1 ? c.by.replace("all its zones", "all their zones") : c.by}` })),
    more: all.length > MAX_ROWS ? `${all.length - MAX_ROWS} more kinds of detection are not shown.` : "",
  };
}

// The pictures that fit in maxBytes: the first of every line before the second of any, and those of triggered alarms first.
function choose(sections, maxBytes, max) {
  const cids = new Map(), left = new Set(), chosen = [];   // media id -> cid
  let bytes = 0;
  const ranked = sections.flatMap(s => s.rows.flatMap(r => r.pictures.map((p, i) => ({ rank: r.tone === "alarm" ? -1 : i, p })))).sort((a, b) => a.rank - b.rank);
  for (const { p } of ranked) {
    if (cids.has(p.media_id) || left.has(p.media_id)) continue;
    if (cids.size >= max || bytes + p.bytes > maxBytes) { left.add(p.media_id); continue; }
    bytes += p.bytes;
    cids.set(p.media_id, `summary${cids.size + 1}@overwatch`);
    chosen.push({ media_id: p.media_id, content_type: p.content_type, cid: cids.get(p.media_id) });
  }
  return { cidOf: p => cids.get(p.media_id), total: cids.size + left.size, count: cids.size, bytes, chosen };
}

/* pdf: { pictures: how many it has } when a PDF goes with it, "failed" when it could not be made, null for neither
 * Returns { subject, text, html, pictures, bytes }. */
function buildSummaryEmail(summary, { maxBytes = Infinity, pdf = null, ...options } = {}) {
  const c = summaryContent(summary, options), pics = choose(c.sections, maxBytes, MAX_EMAIL_PICTURES);
  const notes = [c.more, pics.count < pics.total && `This email shows ${pics.count} of ${pics.total} pictures.${pdf?.pictures > pics.count ? " The attached PDF has more." : ""}`,
    pdf === "failed" && "The PDF copy of this summary could not be attached. The reason is in the add-on's log."].filter(Boolean).join(" ");
  const table = inner => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${inner}</table>`, words = (size, colour, more = "") => `style="${FONT}font-size:${size}px;line-height:${Math.round(size * 1.4)}px;color:${colour};${more}"`;
  const section = (title, inner) => `<tr><td style="padding:18px 24px 4px"><h2 style="${FONT}margin:0 0 10px;font-size:20px;line-height:26px;color:${INK}">${title}</h2>${inner}</td></tr>`;
  const image = (p, width) => `<img src="cid:${pics.cidOf(p)}" alt="${esc(p.name)}" width="${width}" style="display:block;width:100%;height:auto;border:0">${esc(p.caption)}`;
  // One picture stands beside the words, more than one below them.
  const row = r => {
    const some = r.pictures.filter(pics.cidOf), tone = TONES[r.tone], back = `bgcolor="${tone.back}"`, pairs = [];
    for (let i = 0; i < some.length; i += 2) pairs.push(some.slice(i, i + 2));
    const text = `<td valign="top" ${back} ${words(16, INK, `border-left:4px solid ${tone.bar};background:${tone.back};padding:10px 12px`)}><span ${words(14, DARK)}>${esc(r.time)}</span><br><b>${esc(r.head)}</b><br><span ${words(14, DARK)}>${esc(r.text)}</span></td>`;
    const beside = some.length === 1 ? `<td valign="top" width="210" ${back} ${words(12, DARK, `background:${tone.back};padding:10px 12px 8px 0`)}>${image(some[0], 198)}</td>` : "";
    return `<tr><td>${table(`<tr>${text}${beside}</tr>`)}${some.length > 1 ? table(pairs.map(p => `<tr>${[0, 1].map(i => `<td valign="top" width="50%" ${words(12, DARK, "padding:6px 6px 4px 0")}>${p[i] ? image(p[i], 290) : ""}</td>`).join("")}</tr>`).join("")) : ""}</td></tr><tr><td style="height:6px;font-size:0;line-height:0"></td></tr>`;
  };
  const cell = (inner, more = "") => `<td valign="top" ${words(15, INK, `border-top:1px solid #e1e5e9;padding:8px 10px 8px 0;${more}`)}>${inner}</td>`, top = t => `<td ${words(14, DARK, "padding:0 10px 6px 0")}>${t}</td>`;
  const badge = s => `<span style="display:inline-block;padding:2px 8px;border-radius:4px;background:${s.colour};color:#ffffff;font-size:13px;line-height:18px;font-weight:bold">${esc(s.word)}</span>`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.title)}</title></head><body style="margin:0;padding:0;background:#e4e6e9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-collapse:collapse">
<tr><td bgcolor="${BLUE}" style="${FONT}background:${BLUE};color:#ffffff;padding:26px 24px"><h1 style="margin:0;font-size:26px;line-height:32px;color:#ffffff">${esc(c.title)}</h1><p style="margin:8px 0 0;font-size:16px;line-height:23px;color:#ffffff">${esc(c.line)}<br>${esc(c.when)}</p></td></tr>
${c.sections.map(s => section(s.title, table(s.rows.map(row).join("\n")))).join("\n")}
${c.alarms.length ? section("Alarms", table(`<tr>${["Alarm", `At ${esc(c.at)}`, "Triggered", "Detections"].map(top).join("")}</tr>${c.alarms.map(a => `<tr>${cell(`<b>${esc(a.name)}</b>`)}${cell(badge(a.state))}${cell(a.triggered)}${cell(a.seen)}</tr>`).join("")}`)) : ""}
${c.changes.length ? section("Armed and disarmed", table(c.changes.map(x => `<tr><td valign="top" width="84" ${words(15, DARK, "padding:2px 10px 2px 0")}>${esc(x.time)}</td><td ${words(15, INK, "padding:2px 0")}>${esc(x.text)}</td></tr>`).join(""))) : ""}
${notes ? `<tr><td ${words(14, DARK, "padding:10px 24px")}>${esc(notes)}</td></tr>` : ""}
<tr><td style="${FONT}border-top:1px solid #e3e5e8;padding:16px 24px 26px;font-size:13px;line-height:19px;color:#555b61">Sent by HA Overwatch. When it is sent, which alarms are in it and who gets it are under Settings, Reports.</td></tr>
</table></body></html>`;
  const text = [c.title, c.line, c.when, ...c.sections.flatMap(s => ["", `${s.title}:`, ...s.rows.map(r => `${r.time}  ${r.head}. ${r.text}`)]),
    ...(c.alarms.length ? ["", `Alarms at ${c.at}:`, ...c.alarms.map(a => `${a.name}: ${a.state.word}. Triggered: ${a.triggered}. Detections: ${a.seen}`)] : []),
    ...(c.changes.length ? ["", "Armed and disarmed:", ...c.changes.map(x => `${x.time}  ${x.text}`)] : []), "", notes].join("\n").trim();
  return { subject: `${c.title}: ${c.line}, ${c.short}`, text, html, pictures: pics.chosen, bytes: pics.bytes };
}

// For incident-pdf.js. count: its pictures.
function summaryPdfReport(summary, { maxBytes = Infinity, ...options } = {}) {
  const c = summaryContent(summary, options), pics = choose(c.sections, maxBytes, MAX_PICTURES);
  const rows = c.sections.flatMap(s => s.rows.map((r, i) => ({ time: "", tone: r.tone, head: `${r.time}: ${r.head}`, devices: r.text, section: i ? "" : s.title, wide: true, half: true, pictures: r.pictures.filter(pics.cidOf).map(p => ({ file: p.file, caption: p.caption })) })));
  return {
    title: c.title, summary: `${c.line}\n${c.when}`, colour: BLUE, count: pics.count, facts: c.more ? [["Note", c.more]] : [],
    alarms: { heads: ["Alarm", `At ${c.at}`, "Triggered and detections"], rows: c.alarms.map(a => ({ name: a.name, state: a.state, zones: `${a.triggered ? `Triggered ${a.triggered === 1 ? "once" : `${a.triggered} times`}` : "Not triggered"}, ${a.seen || "no"} detection${a.seen === 1 ? "" : "s"}` })) },
    rows: [...rows, ...c.changes.map((x, i) => ({ time: x.time, tone: "", head: x.text, devices: "", section: i ? "" : "Armed and disarmed", pictures: [] }))],
  };
}

module.exports = { joinEvents, summaryContent, buildSummaryEmail, summaryPdfReport };
