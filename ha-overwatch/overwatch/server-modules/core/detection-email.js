/* HA Overwatch server: a report of detections that were not an alarm (D-076), as a phone message, an email and the PDF with it. No I/O,
 * tested by scripts/test-detection-reports.js. The look is that of the daily report: tables with inline styles, because mail
 * programs ignore style sheets, and blue, because red means an alarm. Names come from Home Assistant: esc() for all. */

const { Z, PATH_NOTE, PATHS_NOTE, TONES, rich, plain, alarmTitle, linkButton } = require("./incident-email");
const { KINDS, zoneWord, stateOf, labelOf, labelHtml, shortWhen } = require("./report-words");
const { pathStops } = require("./event-path");
const { detectionReason, reasonText, reasonHtml } = require("./report-reason");

const FONT = "font-family:Arial,Helvetica,sans-serif;";
const BLUE = "#0b3d78";
const MAX_PICTURES = 10, MAX_PDF_PICTURES = 20, MAX_ROWS = 80;
const TOO_BIG = "The full report is too big to email.";
const WHAT = { person: "Person", animal: "Animal", motion: "Motion", door: "Door open", window: "Window open", vehicle: "Vehicle", smoke: "Smoke", gas: "Gas", sound: "Sound" };
const EVENT = { person: "Person detected", animal: "Animal detected", motion: "Motion detected", door: "Door opened", window: "Window opened", vehicle: "Vehicle detected", smoke: "Smoke detected", gas: "Gas detected", sound: "Sound detected" };
const LIVING = ["person", "animal", "vehicle"];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const list = names => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const some = (names, max) => names.length > max ? `${names.slice(0, max).join(", ")} and ${names.length - max} more` : list(names);
const unique = xs => [...new Set(xs)];

// "Animal in Back Yard", "Animal and Vehicle in Back Yard, Side Path and 2 more"
const kindOf = e => WHAT[e.type] || "Detection";
// ... and of someone who went from zone to zone: "Person: Carport, Driveway, Street Gate and back"
function headline(events, path = null) {
  const what = es => list(unique(es.map(kindOf))), living = events.filter(e => LIVING.includes(e.type)), track = path?.tracks?.length === 1 && path.tracks[0].length > 1 ? path.tracks[0].map(s => s.zone) : null;
  if (!track) return `${what(events)} in ${some(unique(events.map(e => e.zone)), 3)}`;
  const zones = unique(track), back = track.length > 2 && track[0] === track.at(-1);
  return `${what(living.length ? living : events)}: ${back ? `${zones.length > 4 ? `${zones.slice(0, 3).join(", ")} and ${zones.length - 3} more` : zones.join(", ")} and back` : some(zones, zones.length > 4 ? 3 : 4)}`;
}

// events: the newest first. The message is about the newest one.
function detectionText(events, time) {
  return { title: headline(events), message: `${WHAT[events[0].type] || "Seen"} in ${events[0].zone} (${zoneWord(events[0].armed)}) at ${time}. ${events[0].name}. This is not an alarm.` };
}

// What the report is called: "Person - Multiple Zones". What came with someone, such as a door, is in the timeline.
function nameOf(events) {
  const living = events.filter(e => LIVING.includes(e.type)), zones = unique(events.map(e => e.zone)), kinds = unique((living.length ? living : events).map(kindOf));
  return `${kinds.length > 3 ? "Several Detections" : list(kinds)} - ${zones.length > 1 ? "Multiple Zones" : zones[0]}`;
}
const alarmNames = report => (report.alarms?.some(a => a.name) ? report.alarms.map(a => a.name).join(", ") : report.name);

// What the email and the PDF both say at the top, and how they write a time.
function heading(report, { timeZone, locale, test }) {
  const format = opts => { const f = new Intl.DateTimeFormat(locale, { timeZone, ...opts }); return ms => f.format(ms).replace(/\u202f/g, " "); };
  const time = format({ hour: "numeric", minute: "2-digit", second: "2-digit" }), short = format({ hour: "numeric", minute: "2-digit" });
  const day = format({ weekday: "long", day: "numeric", month: "long", year: "numeric" })(report.started);
  const title = `${test ? "Test: " : ""}Detection Report: ${nameOf(report.events)}`;
  const status = `Reported by: ${alarmNames(report)}. ${test ? "This is only a test" : `This was not an alarm${report.part ? ". Still going on, so another report follows" : ""}`}`;
  return { time, short, day, title, status, span: `${time(report.started)} to ${report.part ? "now" : time(report.ended)}`, subject: `${title}, ${shortWhen(report.started, report.part ? null : report.ended, { timeZone, locale })}${report.part ? " (still going on)" : ""}` };
}

/* The alarms of the report: [{ name, state, note: how it changed meanwhile, zones: where they saw something }], and in a sentence the
 * others that cover these zones. states: [{ at, state }], the first is how it was when the report began. */
function alarmsOf(report, short) {
  const rows = (report.alarms || []).filter(a => a.name).map(a => ({
    name: a.name, state: stateOf(a.states?.[0]?.state), note: (a.states || []).slice(1, 5).map(x => `${stateOf(x.state).word} at ${short(x.at)}`).join(", then "),
    zones: list(unique(report.events.filter(e => e.alarms?.includes(a.id)).map(e => e.zone))),
  }));
  const others = (report.others || []).map(a => `${a.name} (${stateOf(a.states?.[0]?.state).word})`);
  return { rows, others: others.length ? `Also cover these zones, but did not report this: ${list(others)}.` : "" };
}
const byWhom = (report, events) => unique(events.flatMap(e => e.alarms || [])).map(id => report.alarms?.find(a => a.id === id)?.name).filter(Boolean);

const BURST_MS = 10000;      // pictures of one camera this close together show the same
const FIRST_MS = 30000;      // the first picture of a detection stands below it when it came this soon
const MAX_LATER = 1;         // further pictures of a detection, for each camera
const during = (e, at) => at >= e.at - 1000 && (!e.until || at <= e.until + 1000);

/* The timeline: { lines, files, total, bytes }. A line is a detection, or { event: null } for a picture taken later, after other
 * lines. Each picture stands below the last detection in its zone that it can belong to, so times never go back. One camera's
 * pictures of the same moment are one, and of a longer detection one more is shown, best while someone was there. When not all
 * fit, the first of each detection goes before the others. */
function timeline(report, maxBytes, max = Infinity) {
  const lines = [...report.events].sort((a, b) => a.at - b.at).map(event => ({ at: event.at, event, zone: event.zone, pictures: [] }));
  const own = e => (report.pictures?.[e.key] || []).filter(p => !p.around);
  const homes = new Map(), had = new Set(), around = [];
  for (const line of lines) for (const p of report.pictures?.[line.event.key] || []) {
    if (p.around) { around.push({ p, line }); continue; }
    if (had.has(p.media_id)) continue;
    had.add(p.media_id);
    const fits = lines.filter(l => l.event.zoneId === line.event.zoneId && l.at <= p.at + 500 && (l === line || own(l.event).some(x => x.name === p.name)));
    const home = fits.findLast(l => during(l.event, p.at)) || fits.at(-1) || line, key = `${lines.indexOf(home)} ${p.name}`;
    homes.set(key, { home, all: [...(homes.get(key)?.all || []), p] });
  }

  const picked = [];   // { p, line, rank, first }
  for (const { home, all } of homes.values()) {
    const bursts = [];
    for (const p of all.sort((a, b) => a.at - b.at)) {
      if (bursts.length && p.at - bursts.at(-1)[0].at <= BURST_MS) bursts.at(-1).push(p); else bursts.push([p]);
    }
    const [first, ...later] = bursts.map(b => b.find(p => !p.small) || b[0]);
    const alive = p => report.events.some(e => e.zoneId === home.event.zoneId && LIVING.includes(e.type) && during(e, p.at));
    picked.push({ p: first, line: home, rank: picked.some(x => x.line === home) ? 2 : LIVING.includes(home.event.type) ? 0 : 1, first: true });
    for (const p of later.sort((a, b) => alive(b) - alive(a) || a.at - b.at).slice(0, MAX_LATER)) picked.push({ p, line: home, rank: alive(p) ? 2 : 4 });
  }
  // Another camera nearby: not when it has a picture of its own, or was shown already, about then.
  for (const { p, line } of around) {
    if (!had.has(p.media_id) && had.add(p.media_id) && !picked.some(x => x.p.name === p.name && Math.abs(x.p.at - p.at) < 60000)) picked.push({ p, line, rank: 3 });
  }

  const files = [];
  let bytes = 0;
  for (const { p, line, first } of picked.sort((a, b) => a.rank - b.rank || a.p.at - b.p.at)) {
    if (files.length >= max || bytes + p.bytes > maxBytes) continue;
    bytes += p.bytes;
    const cid = `picture${files.length + 1}@overwatch`;
    files.push({ media_id: p.media_id, content_type: p.content_type, cid });
    const between = p.at - line.at > (first ? FIRST_MS : BURST_MS) && lines.some(l => l.event && l.at > line.at && l.at <= p.at);
    if (between) lines.push({ at: p.at, event: null, zone: line.zone, pictures: [{ ...p, cid }] });
    else line.pictures.push({ ...p, cid });
  }
  for (const l of lines) l.pictures.sort((a, b) => !!a.around - !!b.around || a.at - b.at);
  lines.sort((a, b) => a.at - b.at || !a.event - !b.event);
  return { lines, files, total: picked.length, bytes };
}

/* The stops of the path, each with its best picture: [{ ...stop, time, by: the alarms that reported it, picture }]. */
function stopsOf(report, lines, time) {
  const stops = pathStops(report.path).map(s => {
    const own = lines.filter(l => l.event && s.keys.includes(l.event.key)).flatMap(l => l.pictures.filter(p => !p.around).map(p => ({ l, p })));
    const best = own.sort((a, b) => LIVING.includes(b.l.event.type) - LIVING.includes(a.l.event.type) || !!a.p.small - !!b.p.small || a.p.at - b.p.at)[0];
    return { ...s, time: time(s.at), by: byWhom(report, report.events.filter(e => s.keys.includes(e.key))).join(", "), picture: best ? { ...best.p, caption: `${s.n}. ${s.zone}, ${time(best.p.at)}` } : null };
  });
  // One picture is no path: then it is only in the timeline, and large.
  return isStrip(stops) ? stops : stops.map(s => ({ ...s, picture: null }));
}
const isStrip = stops => stops.filter(s => s.picture).length > 1;
// "Carport, Driveway and Carport", for two people one after the other.
function pathWords(report, stops) {
  if (!stops.length) return "";
  const ways = report.path.tracks.map((_, i) => list(stops.filter(s => s.track === i).map(s => s.zone))).filter(Boolean);
  return report.path.two && ways.length > 1 ? `Probably ${ways.length > 2 ? "several" : "two"} people. ${ways.map((w, i) => `${["One", "Another"][i] || "Another"}: ${w}`).join(". ")}` : ways.join(". Also: ");
}

const AGAIN_MS = 3000;   // a sensor (not a door) that was off for less than this: "detected again", without a line for the gap
const isDoor = e => ["door", "window"].includes(e.type);
const word = e => KINDS[e.type]?.word || "Something";
/* What the timeline says: one row for each thing that happened, with its own time (D-098), also for a sensor that cleared:
 * [{ at, time, kind, tone, head, devices, pictures }]. */
function rowsOf(report, lines, time) {
  const again = new Set(), gap = new Set();
  for (const e of report.events) {
    const next = !isDoor(e) && e.until && report.events.find(x => x !== e && x.entity === e.entity && x.type === e.type && x.name === e.name && x.at >= e.until && x.at - e.until < AGAIN_MS);
    if (next) { gap.add(e); again.add(next); }
  }
  const rows = lines.map(l => {
    const e = l.event, pictures = l.pictures.map(p => ({ ...p, caption: `${time(p.at)}, ${p.name}${p.around ? " (nearby)" : ""}` }));
    if (!e) return { at: l.at, tone: "", head: `Camera picture of ${Z(l.zone)}`, devices: "", pictures };
    return { at: l.at, kind: e.type, tone: "bad", head: `${EVENT[e.type] || "Something detected"}${again.has(e) ? " again" : ""} in ${Z(l.zone)} (${zoneWord(e.armed)})`, devices: details(report, l, lines, time).join("\n"), pictures };
  });
  for (const e of report.events) if (e.until && !gap.has(e)) rows.push({ at: e.until, kind: e.type, tone: "good", off: true, head: `${word(e)} ${isDoor(e) ? "closed" : "cleared"} in ${Z(e.zone)}`, devices: device(e), pictures: [] });
  // Where someone came from or went to, fainter, and what happened to the alarms.
  for (const e of report.beside || []) {
    const row = { kind: e.type, devices: `${device(e)}\nShown because it is next to ${e.beside}`, pictures: [] };
    if (!e.ended) rows.push({ ...row, at: e.at, tone: "bad_soft", head: `${EVENT[e.type]} in ${Z(e.zone)} (${zoneWord(e.armed)})` });
    if (e.until) rows.push({ ...row, at: e.until, tone: "good_soft", off: true, head: `${word(e)} ${isDoor(e) ? "closed" : "cleared"} in ${Z(e.zone)}`, devices: e.ended ? row.devices : device(e) });
  }
  for (const c of report.changes || []) rows.push({ at: c.at, tone: "seen", state: c.on ? "armed" : "disarmed", rest: `${alarmTitle([c.name])} ${c.by}`, head: `${alarmTitle([c.name])} ${c.on ? "armed" : "disarmed"} ${c.by}`, devices: "", pictures: [] });
  return rows.sort((a, b) => a.at - b.at || !!b.off - !!a.off).map(r => ({ ...r, time: time(r.at) }));
}
const device = e => String(e.name || "").replace(/(\S)\s+detected$/i, "$1");

// What stands below the head of a line: the sensor, which alarm it concerns, what else was detected, and why there is no picture.
function details(report, l, lines, time) {
  const e = l.event, by = byWhom(report, [e]);
  const also = (e.also || []).map(x => `${word(x)} at ${time(x.at)} (${x.name})`);
  return [device(e), by.length && `${by.length > 1 ? "Alarms" : "Alarm"}: ${by.join(", ")}`, also.length && `Also detected here, but not set to be reported: ${list(also)}`, pictureNote(report, l, lines, time)].filter(Boolean);
}

const OTHER_CAMERA = " The picture is from another camera in the zone.";   // from detection-pictures.js
function pictureNote(report, l, lines, time) {
  if (!report.notes) return "";
  const all = (report.pictures?.[l.event.key] || []).filter(p => !p.around), note = report.notes[l.event.key];
  const other = !l.pictures.some(p => !p.around) && lines.find(x => x !== l && x.pictures.some(p => all.some(a => a.media_id === p.media_id || (a.name === p.name && Math.abs(a.at - p.at) <= BURST_MS))));
  const where = other ? `${other.event ? "with the detection" : "below,"} at ${time(other.at)}` : "";
  if (note) return note.endsWith(OTHER_CAMERA.trim()) && all.length ? `${note.slice(0, -OTHER_CAMERA.length)} The picture is from ${all[0].name}${where ? ` and is ${where}` : ""}.` : note;
  if (!all.length) return "No picture was received.";
  return where ? `The picture is ${where}.` : "";
}

const table = inner => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${inner}</table>`;
const picture = (p, large) => `<td valign="top"${large ? ' colspan="2"' : ' width="50%"'} style="${FONT}padding:4px;font-size:13px;line-height:18px;color:#454a50"><img src="cid:${p.cid}" alt="${esc(p.name)}" width="${large ? 584 : 290}" style="display:block;width:100%;height:auto;border:0">${esc(p.caption)}</td>`;
// large: the first one as wide as the email. The others are two beside each other below it.
function pictureRows(all, large) {
  const pairs = (large ? all.slice(1) : all).reduce((rows, p, i) => (i % 2 ? rows.at(-1).push(p) : rows.push([p]), rows), []);
  return `${large ? `<tr>${picture(all[0], true)}</tr>` : ""}${pairs.map(r => `<tr>${r.map(p => picture(p, false)).join("")}${r.length < 2 ? '<td width="50%"></td>' : ""}</tr>`).join("")}`;
}
// A line of the timeline, also of the Alarm Summary.
function rowHtml(r, large) {
  const { back = "#ffffff", bar = "#ffffff" } = TONES[r.tone] || {}, label = labelOf(r), cell = `border-top:1px solid #ffffff;background:${back};`;
  return `<tr><td valign="top" bgcolor="${back}" style="${FONT}${cell}width:84px;padding:10px 0 10px 8px;border-left:4px solid ${bar};font-size:14px;line-height:22px;color:#454a50;white-space:nowrap">${esc(r.time)}</td><td valign="top" bgcolor="${back}" style="${FONT}${cell}padding:10px 10px 10px 12px;font-size:16px;line-height:22px;color:#17191c">${label ? `${labelHtml(label)} ${rich(label.rest)}` : r.tone === "alarm" ? `<b>${rich(r.head)}</b>` : rich(r.head)}${r.devices ? `<div style="font-size:14px;line-height:20px;color:#454a50">${esc(r.devices).replace(/\n/g, "<br>")}</div>` : ""}</td></tr>${
    r.pictures.length ? `<tr><td colspan="2" style="padding:4px 0 10px">${table(pictureRows(r.pictures, large))}</td></tr>` : ""}`;
}

/* report: { name: the alarm's, events: the oldest first, started, ended, part, pictures: { event key: [{ name, at, bytes, media_id, file, content_type, small, around: from another camera nearby }] },
 *           notes: { event key: why it has no picture of its own, or "" } }
 * pdf: { pictures: how many it has } when a PDF goes with it, { link, text } for a link to it instead (shared-reports.js), "failed" when it could not be made
 * Returns { subject, text, html, pictures: [{ media_id, content_type, cid }], bytes: of the pictures }. */
function buildDetectionEmail(report, { timeZone = "UTC", locale = "en", test = false, maxBytes = Infinity, pdf = null } = {}) {
  const { time, short, day, title, status, span, subject } = heading(report, { timeZone, locale, test });
  const { lines, files, total, bytes } = timeline(report, maxBytes, MAX_PICTURES), stops = stopsOf(report, lines, time), words = pathWords(report, stops), alarms = alarmsOf(report, short), rows = rowsOf(report, lines, time);

  const shown = rows.slice(0, MAX_ROWS), left = rows.slice(MAX_ROWS).filter(r => r.kind && !r.off).length;
  const more = total - files.length, reason = detectionReason(report, { test, again: report.again });
  const notes = [
    left && `${left} more detection${left === 1 ? "" : "s"} not shown.`,
    more && `${more} more picture${more === 1 ? "" : "s"} not shown, to keep this email short.`,
    (left || more) && pdf && (pdf.pictures >= total ? "The attached PDF has everything." : (left || pdf.pictures > files.length) && "The attached PDF has more."),
    stops.length && (report.path.two ? PATHS_NOTE : PATH_NOTE),
    pdf === "failed" && "The PDF copy of this report could not be attached. The reason is in the add-on's log.",
  ].filter(Boolean).join(" ");
  const pairs = xs => xs.reduce((rows, x, i) => (i % 2 ? rows.at(-1).push(x) : rows.push([x]), rows), []);
  const atStop = s => `<td valign="top" width="50%" style="${FONT}padding:4px;font-size:14px;line-height:20px;color:#17191c"><img src="cid:${s.picture.cid}" alt="${esc(s.zone)}" width="290" style="display:block;width:100%;height:auto;border:0"><b>${s.n}. ${esc(s.zone)}</b><br><span style="font-size:13px;color:#454a50">${esc(time(s.picture.at))}, ${esc(s.picture.name)}</span>${s.by ? `<br><span style="font-size:13px;color:#454a50">Alarm: ${esc(s.by)}</span>` : ""}</td>`;
  const h2 = text => `<h2 style="${FONT}margin:0 0 10px;font-size:20px;line-height:26px;color:#17191c">${text}</h2>`;
  const alarmRow = a => `<tr><td valign="top" style="${FONT}border-top:1px solid #e3e5e8;padding:8px 8px 8px 0;font-size:16px;line-height:22px;color:#17191c"><b>${esc(a.name)}</b></td><td valign="top" style="${FONT}border-top:1px solid #e3e5e8;padding:8px 8px 8px 0;font-size:14px;line-height:22px;color:#454a50">${labelHtml(a.state)}${a.note ? `<br>Then ${esc(a.note)}` : ""}</td><td valign="top" style="${FONT}border-top:1px solid #e3e5e8;padding:8px 0;font-size:14px;line-height:22px;color:#454a50">${esc(a.zones)}</td></tr>`;
  const alarmTable = alarms.rows.length ? `<tr><td style="padding:0 24px 16px">${h2("Alarms")}${table(`<tr>${["Alarm", "Status", "Detected in"].map(x => `<td style="${FONT}padding:0 8px 6px 0;font-size:13px;line-height:18px;color:#555b61">${x}</td>`).join("")}</tr>${alarms.rows.map(alarmRow).join("")}`)}${alarms.others ? `<p style="${FONT}margin:8px 0 0;font-size:14px;line-height:20px;color:#454a50">${esc(alarms.others)}</p>` : ""}</td></tr>` : "";
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="margin:0;padding:0;background:#e4e6e9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-collapse:collapse">
<tr><td bgcolor="${BLUE}" style="${FONT}background:${BLUE};color:#ffffff;padding:26px 24px"><h1 style="margin:0;font-size:26px;line-height:32px;color:#ffffff">${esc(title)}</h1><p style="margin:8px 0 0;font-size:16px;line-height:23px;color:#ffffff">${esc(status)}.</p></td></tr>
${reasonHtml(reason)}
<tr><td style="${FONT}padding:18px 24px 14px;font-size:16px;line-height:23px;color:#17191c">${esc(day)}, ${esc(span)}${words ? `<br><b>Path:</b> ${esc(words)}` : ""}</td></tr>
${pdf?.link ? `<tr><td style="${FONT}padding:0 24px 16px;font-size:14px;line-height:21px;color:#454a50">${linkButton(pdf.link, BLUE)}${esc(TOO_BIG)} ${esc(pdf.text)}</td></tr>` : ""}
${alarmTable}
${stops.some(s => s.picture) ? `<tr><td style="padding:0 20px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${pairs(stops.filter(s => s.picture)).map(r => `<tr>${r.map(atStop).join("")}${r.length < 2 ? '<td width="50%"></td>' : ""}</tr>`).join("")}</table></td></tr>` : ""}
<tr><td style="padding:0 24px 12px">${h2("Timeline")}${table(shown.map(r => rowHtml(r, !isStrip(stops))).join("\n"))}</td></tr>
${notes ? `<tr><td style="${FONT}padding:4px 24px 10px;font-size:14px;line-height:21px;color:#454a50">${esc(notes)}</td></tr>` : ""}
<tr><td style="${FONT}border-top:1px solid #e3e5e8;padding:16px 24px 26px;font-size:13px;line-height:19px;color:#555b61">Sent by HA Overwatch.</td></tr>
</table></body></html>`;
  const text = [title, `${status}.`, `${day}, ${span}`, words && `Path: ${words}`, ...(pdf?.link ? ["", `${TOO_BIG} ${pdf.text}`, pdf.link] : []), "", ...alarms.rows.map(a => `${a.name} alarm: ${a.state.word}${a.note ? `, then ${a.note}` : ""}${a.zones ? `. Detected in ${a.zones}` : ""}.`), alarms.others, alarms.rows.length ? "" : null,
    ...shown.map(r => `${[`${r.time} ${plain(r.head)}`, ...r.devices.split("\n")].filter(Boolean).map(x => x.replace(/\.$/, "")).join(". ")}.`), notes, "", reasonText(reason)].filter(x => x !== null && x !== false).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { subject, text, html, pictures: files, bytes };
}

/* The same report for incident-pdf.js, with every detection and more pictures, as far as they are not more than maxBytes together.
 * reason: why it is sent, from report-reason.js. `count`: how many pictures it has. */
function detectionPdfReport(report, { timeZone = "UTC", locale = "en", test = false, maxBytes = Infinity, max = MAX_PDF_PICTURES, reason = null } = {}) {
  const { time, short, day, title, status, span } = heading(report, { timeZone, locale, test });
  const { lines, files, total } = timeline(report, maxBytes, max), stops = stopsOf(report, lines, time), words = pathWords(report, stops), alarms = alarmsOf(report, short);
  return {
    title, summary: `${status}.`, colour: BLUE, count: files.length, reason,
    name: nameOf(report.events), alarms,
    facts: [...(alarms.rows.length ? [] : [["Alarm", report.name]]), ["Date", day], ["Time", span], ...(words ? [["Path", words]] : []), ...(total > files.length ? [["Pictures", `${files.length} of ${total}, to keep this report short`]] : [])],
    ...(stops.length && { stops, plan: report.plan || [], two: report.path.two, note: report.path.two ? PATHS_NOTE : PATH_NOTE }),
    // large: its first picture. The path has those that matter most.
    rows: rowsOf(report, lines, time).map(r => ({ ...r, large: !isStrip(stops), half: isStrip(stops), pictures: r.pictures.map(p => ({ file: p.file, caption: p.caption })) })),
  };
}

/* The lines of one event for the Alarm Summary (D-108), as in its own report, with all pictures and without cids. report: as for
 * buildDetectionEmail(), without states. The first line also says the path. */
function eventRows(report, time) {
  const { lines } = timeline(report, Infinity), stops = stopsOf(report, lines, time), rows = rowsOf(report, lines, time), way = stops.length > 1 && pathWords(report, stops), first = rows.find(r => r.kind);
  if (way && first) first.devices += `${first.devices ? "\n" : ""}Path: ${way}`;
  return rows;
}

module.exports = { eventRows, rowHtml, headline, detectionText, buildDetectionEmail, detectionPdfReport };
