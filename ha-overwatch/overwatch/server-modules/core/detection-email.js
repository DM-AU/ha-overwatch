/* HA Overwatch server: a report of detections that were not an alarm (D-076), as a phone message, an email and the PDF with it. No I/O,
 * tested by scripts/test-detection-reports.js. The look is that of the daily report: tables with inline styles, because mail
 * programs ignore style sheets, and blue, because red means an alarm. Names come from Home Assistant: esc() for all. */

const { Z, PATH_NOTE, PATHS_NOTE } = require("./incident-email");
const { pathStops } = require("./event-path");

const FONT = "font-family:Arial,Helvetica,sans-serif;";
const BLUE = "#0b3d78";
const MAX_PICTURES = 10, MAX_PDF_PICTURES = 20, MAX_ROWS = 60;
const WHAT = { person: "Person", animal: "Animal", motion: "Motion", door: "Door open", window: "Window open", vehicle: "Vehicle", smoke: "Smoke", gas: "Gas", sound: "Sound" };
const EVENT = { person: "Person detected", animal: "Animal detected", motion: "Motion detected", door: "Door opened", window: "Window opened", vehicle: "Vehicle detected", smoke: "Smoke detected", gas: "Gas detected", sound: "Sound detected" };
const LIVING = ["person", "animal", "vehicle"];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const list = names => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const some = (names, max) => names.length > max ? `${names.slice(0, max).join(", ")} and ${names.length - max} more` : list(names);
const unique = xs => [...new Set(xs)];
const stateWord = e => (e.armed ? "Armed" : "Disarmed");

// "Animal in Back Yard", "Animal and Vehicle in Back Yard, Side Path and 2 more"
const maybePerson = e => e.type === "animal" && (e.also || []).some(x => x.type === "person");
const kindOf = (e, events) => (e.type === "animal" && events.some(maybePerson) ? "Animal (perhaps a person)" : WHAT[e.type] || "Detection");
// ... and of someone who went from zone to zone: "Person: Carport, Driveway, Street Gate and back"
function headline(events, path = null) {
  const what = es => list(unique(es.map(e => kindOf(e, events)))), living = events.filter(e => LIVING.includes(e.type)), track = path?.tracks?.length === 1 && path.tracks[0].length > 1 ? path.tracks[0].map(s => s.zone) : null;
  if (!track) return `${what(events)} in ${some(unique(events.map(e => e.zone)), 3)}`;
  const zones = unique(track), back = track.length > 2 && track[0] === track.at(-1);
  return `${what(living.length ? living : events)}: ${back ? `${zones.length > 4 ? `${zones.slice(0, 3).join(", ")} and ${zones.length - 3} more` : zones.join(", ")} and back` : some(zones, zones.length > 4 ? 3 : 4)}`;
}

// events: the newest first. The message is about the newest one.
function detectionText(events, time) {
  return { title: headline(events), message: `${WHAT[events[0].type] || "Seen"} in ${events[0].zone} (${stateWord(events[0])}) at ${time}. ${events[0].name}. This is not an alarm.` };
}

// What the email and the PDF both say at the top, and how they write a time.
function heading(report, { timeZone, locale, test }) {
  const time = ms => new Intl.DateTimeFormat(locale, { timeZone, hour: "numeric", minute: "2-digit", second: "2-digit" }).format(ms).replace(/\u202f/g, " ");
  const day = new Intl.DateTimeFormat(locale, { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(report.started);
  const title = `${test ? "Test: " : ""}Detection Report: ${headline(report.events, report.path)}`;
  const status = `Reported by ${report.name}, not an alarm. ${test ? "This is only a test" : report.part ? "Still going on, so another report follows" : ""}`.trim().replace(/\.$/, "");
  return { time, day, title, status, span: `${time(report.started)} to ${report.part ? "now" : time(report.ended)}` };
}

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

/* The stops of the path, each with its best picture, which is then not in the timeline as well: [{ ...stop, time, picture }]. */
function stopsOf(report, lines, time) {
  return pathStops(report.path).map(s => {
    const own = lines.filter(l => l.event && s.keys.includes(l.event.key)).flatMap(l => l.pictures.filter(p => !p.around).map(p => ({ l, p })));
    const best = own.sort((a, b) => LIVING.includes(b.l.event.type) - LIVING.includes(a.l.event.type) || !!a.p.small - !!b.p.small || a.p.at - b.p.at)[0];
    if (best) { best.l.pictures = best.l.pictures.filter(p => p !== best.p); best.l.stop = s.n; }
    return { ...s, time: time(s.at), picture: best ? { ...best.p, caption: `${s.n}. ${s.zone}, ${time(best.p.at)}` } : null };
  });
}
// "Carport, Driveway and Carport", for two people one after the other.
function pathWords(report, stops) {
  if (!stops.length) return "";
  const ways = report.path.tracks.map((_, i) => list(stops.filter(s => s.track === i).map(s => s.zone))).filter(Boolean);
  return report.path.two && ways.length > 1 ? `Probably ${ways.length > 2 ? "several" : "two"} people. ${ways.map((w, i) => `${["One", "Another"][i] || "Another"}: ${w}`).join(". ")}` : ways.join(". Also: ");
}

const headOf = (l, zone) => (l.event ? `${EVENT[l.event.type] || "Detection"} in ${zone} (${stateWord(l.event)})` : `Camera picture of ${zone}`);
// What stands below the head of a line: the sensor, what else was detected, and why there is no picture.
function details(report, l, lines, time) {
  const e = l.event;
  if (!e) return [];
  const also = (e.also || []).map(x => `${WHAT[x.type]} at ${time(x.at)} (${x.name})`);
  return [`${e.name}${e.until ? `, until ${time(e.until)}` : ""}`, also.length && `Also detected here, but not set to be reported: ${list(also)}`, pictureNote(report, l, lines, time)].filter(Boolean);
}

function pictureNote(report, l, lines, time) {
  if (l.stop) return `Its picture is number ${l.stop} above.`;
  if (!report.notes) return "";
  if (report.notes[l.event.key]) return report.notes[l.event.key];
  const all = (report.pictures?.[l.event.key] || []).filter(p => !p.around);
  if (!all.length) return "No picture was received.";
  const other = !l.pictures.some(p => !p.around) && lines.find(x => x !== l && x.pictures.some(p => all.some(a => a.media_id === p.media_id || (a.name === p.name && Math.abs(a.at - p.at) <= BURST_MS))));
  return other ? `The picture is ${other.event ? "with the detection" : "below,"} at ${time(other.at)}.` : "";
}

/* report: { name: the alarm's, events: the oldest first, started, ended, part, pictures: { event key: [{ name, at, bytes, media_id, file, content_type, small, around: from another camera nearby }] },
 *           notes: { event key: why it has no picture of its own, or "" } }
 * pdf: { pictures: how many it has } when a PDF goes with it, "failed" when it could not be made
 * Returns { subject, text, html, pictures: [{ media_id, content_type, cid }], bytes: of the pictures }. */
function buildDetectionEmail(report, { timeZone = "UTC", locale = "en", test = false, maxBytes = Infinity, pdf = null } = {}) {
  const { time, day, title, status, span } = heading(report, { timeZone, locale, test });
  const { lines, files, total, bytes } = timeline(report, maxBytes, MAX_PICTURES), stops = stopsOf(report, lines, time), words = pathWords(report, stops);

  const shown = lines.slice(0, MAX_ROWS), left = lines.slice(MAX_ROWS).filter(l => l.event).length;
  const more = total - files.length;
  const notes = [
    left && `${left} more detection${left === 1 ? "" : "s"} not shown.`,
    more && `${more} more picture${more === 1 ? "" : "s"} not shown, to keep this email short.`,
    (left || more) && pdf && (pdf.pictures >= total ? "The attached PDF has everything." : (left || pdf.pictures > files.length) && "The attached PDF has more."),
    stops.length && (report.path.two ? PATHS_NOTE : PATH_NOTE),
    pdf === "failed" && "The PDF copy of this report could not be attached. The reason is in the add-on's log.",
  ].filter(Boolean).join(" ");
  const picture = (p, large) => `<td valign="top"${large ? ' colspan="2"' : ' width="50%"'} style="${FONT}padding:4px;font-size:13px;line-height:18px;color:#454a50"><img src="cid:${p.cid}" alt="${esc(p.name)}" width="${large ? 584 : 290}" style="display:block;width:100%;height:auto;border:0">${esc(time(p.at))}, ${esc(p.name)}</td>`;
  // One as wide as the email, the others two beside each other below it.
  const pictureRows = ([large, ...rest]) => `${stops.length ? "" : `<tr>${picture(large, true)}</tr>`}${(stops.length ? [large, ...rest] : rest).reduce((rows, p, i) => (i % 2 ? rows.at(-1).push(p) : rows.push([p]), rows), [])
    .map(r => `<tr>${r.map(p => picture(p, false)).join("")}${r.length < 2 ? '<td width="50%"></td>' : ""}</tr>`).join("")}`;
  const pairs = xs => xs.reduce((rows, x, i) => (i % 2 ? rows.at(-1).push(x) : rows.push([x]), rows), []);
  const atStop = s => `<td valign="top" width="50%" style="${FONT}padding:4px;font-size:14px;line-height:20px;color:#17191c"><img src="cid:${s.picture.cid}" alt="${esc(s.zone)}" width="290" style="display:block;width:100%;height:auto;border:0"><b>${s.n}. ${esc(s.zone)}</b><br><span style="font-size:13px;color:#454a50">${esc(time(s.picture.at))}, ${esc(s.picture.name)}</span></td>`;
  const row = l => `<tr><td bgcolor="#eaf1f8" style="${FONT}border-left:4px solid ${BLUE};background:#eaf1f8;padding:10px 12px;font-size:16px;line-height:22px;color:#17191c"><b>${esc(time(l.at))}</b> ${headOf(l, `<b style="color:${BLUE}">${esc(l.zone)}</b>`)}<br><span style="font-size:14px;line-height:20px;color:#454a50">${details(report, l, lines, time).map(esc).join("<br>")}</span></td></tr>${
    l.pictures.length ? `<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${pictureRows(l.pictures)}</table></td></tr>` : ""}<tr><td style="height:8px;line-height:8px">&nbsp;</td></tr>`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="margin:0;padding:0;background:#e4e6e9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-collapse:collapse">
<tr><td bgcolor="${BLUE}" style="${FONT}background:${BLUE};color:#ffffff;padding:26px 24px"><h1 style="margin:0;font-size:26px;line-height:32px;color:#ffffff">${esc(title)}</h1><p style="margin:8px 0 0;font-size:16px;line-height:23px;color:#ffffff">${esc(status)}.</p></td></tr>
<tr><td style="${FONT}padding:18px 24px 14px;font-size:16px;line-height:23px;color:#17191c">${esc(day)}, ${esc(span)}${words ? `<br><b>Path:</b> ${esc(words)}` : ""}</td></tr>
${stops.some(s => s.picture) ? `<tr><td style="padding:0 20px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${pairs(stops.filter(s => s.picture)).map(r => `<tr>${r.map(atStop).join("")}${r.length < 2 ? '<td width="50%"></td>' : ""}</tr>`).join("")}</table></td></tr>
<tr><td style="padding:0 24px"><h2 style="${FONT}margin:0 0 10px;font-size:20px;line-height:26px;color:#17191c">Timeline</h2></td></tr>` : ""}
<tr><td style="padding:0 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${shown.map(row).join("\n")}</table></td></tr>
${notes ? `<tr><td style="${FONT}padding:4px 24px 10px;font-size:14px;line-height:21px;color:#454a50">${esc(notes)}</td></tr>` : ""}
<tr><td style="${FONT}border-top:1px solid #e3e5e8;padding:16px 24px 26px;font-size:13px;line-height:19px;color:#555b61">Sent by HA Overwatch.</td></tr>
</table></body></html>`;
  const text = [title, `${status}.`, `${day}, ${span}`, words && `Path: ${words}`, "", ...shown.map(l => `${[`${time(l.at)} ${headOf(l, l.zone)}`, ...details(report, l, lines, time)].map(x => x.replace(/\.$/, "")).join(". ")}.`), notes].join("\n").trim();
  return { subject: `${title} (${report.name})`, text, html, pictures: files, bytes };
}

/* The same report for incident-pdf.js, with every detection and more pictures, as far as they are not more than maxBytes together.
 * `count`: how many pictures it has. */
function detectionPdfReport(report, { timeZone = "UTC", locale = "en", test = false, maxBytes = Infinity } = {}) {
  const { time, day, title, status, span } = heading(report, { timeZone, locale, test });
  const { lines, files, total } = timeline(report, maxBytes, MAX_PDF_PICTURES), stops = stopsOf(report, lines, time), words = pathWords(report, stops);
  return {
    title, summary: `${status}.`, colour: BLUE, count: files.length,
    facts: [[report.alarms?.length > 1 ? "Alarms" : "Alarm", report.name], ["Date", day], ["Time", span], ...(words ? [["Path", words]] : []), ...(total > files.length ? [["Pictures", `${files.length} of ${total}, to keep this report short`]] : [])],
    ...(stops.length && { stops, plan: report.plan || [], two: report.path.two, note: report.path.two ? PATHS_NOTE : PATH_NOTE }),
    rows: lines.map(l => ({
      time: time(l.at), tone: "seen", head: headOf(l, Z(l.zone)), devices: details(report, l, lines, time).join("\n"),
      large: !stops.length, half: !!stops.length,   // large: its first picture. The path has those that matter most
      pictures: l.pictures.map(p => ({ file: p.file, caption: `${time(p.at)}, ${p.name}` })),
    })),
  };
}

module.exports = { headline, detectionText, buildDetectionEmail, detectionPdfReport };
