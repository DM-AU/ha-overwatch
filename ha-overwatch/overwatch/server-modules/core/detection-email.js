/* HA Overwatch server: a report of detections that were not an alarm (D-076), as a phone message, an email and the PDF with it. No I/O,
 * tested by scripts/test-detection-reports.js. The look is that of the daily report: tables with inline styles, because mail
 * programs ignore style sheets, and blue, because red means an alarm. Names come from Home Assistant: esc() for all. */

const { Z } = require("./incident-email");

const FONT = "font-family:Arial,Helvetica,sans-serif;";
const BLUE = "#0b3d78";
const MAX_PICTURES = 16, MAX_ROWS = 60;
const WHAT = { person: "Person", animal: "Animal", motion: "Motion", door: "Door open", window: "Window open", vehicle: "Vehicle", smoke: "Smoke", gas: "Gas", sound: "Sound" };
const EVENT = { person: "Person detected", animal: "Animal detected", motion: "Motion detected", door: "Door opened", window: "Window opened", vehicle: "Vehicle detected", smoke: "Smoke detected", gas: "Gas detected", sound: "Sound detected" };
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const list = names => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const some = (names, max) => names.length > max ? `${names.slice(0, max).join(", ")} and ${names.length - max} more` : list(names);
const unique = xs => [...new Set(xs)];
const stateWord = e => (e.armed ? "Armed" : "Disarmed");

// "Animal in Back Yard", "Animal and Vehicle in Back Yard, Side Path and 2 more"
const headline = events => `${list(unique(events.map(e => WHAT[e.type] || "Detection")))} in ${some(unique(events.map(e => e.zone)), 3)}`;

// events: the newest first. The message is about the newest one.
function detectionText(events, time) {
  return { title: headline(events), message: `${WHAT[events[0].type] || "Seen"} in ${events[0].zone} (${stateWord(events[0])}) at ${time}. ${events[0].name}. This is not an alarm.` };
}

// What the email and the PDF both say at the top, and how they write a time.
function heading(report, { timeZone, locale, test }) {
  const time = ms => new Intl.DateTimeFormat(locale, { timeZone, hour: "numeric", minute: "2-digit", second: "2-digit" }).format(ms).replace(/\u202f/g, " ");
  const day = new Intl.DateTimeFormat(locale, { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(report.started);
  const title = `${test ? "Test: " : ""}Detection Report: ${headline(report.events)}`;
  const status = test ? "This is only a test" : report.part ? "No alarm was triggered. Still going on, so another report follows" : "No alarm was triggered";
  return { time, day, title, status, span: `${time(report.started)} to ${report.part ? "now" : time(report.ended)}` };
}

// The large picture of a detection first: the earliest sharp one, nearest to the moment it was detected. Then the others in order.
function largeFirst(pictures) {
  const inOrder = [...pictures].sort((a, b) => a.at - b.at), large = inOrder.find(p => !p.small) || inOrder[0];
  return large ? [large, ...inOrder.filter(p => p !== large)] : [];
}

// What stands below a detection without a picture of its own.
function pictureNote(report, e, chosen, time) {
  if (!report.notes) return "";
  const all = report.pictures?.[e.key] || [], shown = chosen.get(e.key) || [];
  if (report.notes[e.key]) return report.notes[e.key];
  if (!all.length) return "No picture was received.";
  const other = !shown.length && report.events.find(x => (chosen.get(x.key) || []).some(p => all.some(a => a.media_id === p.media_id)));
  return other ? `The picture is with the detection at ${time(other.at)}.` : "";
}

// The pictures that fit: { files, chosen: event key -> its pictures, the large one first, total, bytes }. The large picture of
// every detection comes before the others, when they do not all fit. One that belongs to several detections is shown once.
function choosePictures(report, maxBytes, max = Infinity) {
  const had = new Set(), all = report.events.flatMap(e => largeFirst(report.pictures?.[e.key] || []).filter(p => !had.has(p.media_id) && had.add(p.media_id)).map((p, i) => ({ p, i, key: e.key })));
  const chosen = new Map(), files = [];
  let bytes = 0;
  for (const { p, key } of all.sort((a, b) => a.i - b.i)) {
    if (files.length >= max || bytes + p.bytes > maxBytes) continue;
    bytes += p.bytes;
    const cid = `picture${files.length + 1}@overwatch`;
    files.push({ media_id: p.media_id, content_type: p.content_type, cid });
    chosen.set(key, [...(chosen.get(key) || []), { ...p, cid }]);
  }
  return { files, chosen, total: all.length, bytes };
}

/* report: { name: the alarm's, events: the oldest first, started, ended, part, pictures: { event key: [{ name, at, bytes, media_id, file, content_type, small }] },
 *           notes: { event key: why it has no picture of its own, or "" } }
 * pdf: { pictures: how many it has } when a PDF goes with it, "failed" when it could not be made
 * Returns { subject, text, html, pictures: [{ media_id, content_type, cid }], bytes: of the pictures }. */
function buildDetectionEmail(report, { timeZone = "UTC", locale = "en", test = false, maxBytes = Infinity, pdf = null } = {}) {
  const { time, day, title, status, span } = heading(report, { timeZone, locale, test });
  const { files, chosen, total, bytes } = choosePictures(report, maxBytes, MAX_PICTURES);

  const shown = report.events.slice(0, MAX_ROWS), left = report.events.length - shown.length;
  const more = total - files.length;
  const notes = [
    left && `${left} more detection${left === 1 ? "" : "s"} not shown.`,
    more && `${more} more picture${more === 1 ? "" : "s"} not shown, to keep this email small.`,
    (left || more) && pdf && (pdf.pictures >= total ? "The attached PDF has everything." : (left || pdf.pictures > files.length) && "The attached PDF has more."),
    pdf === "failed" && "The PDF copy of this report could not be attached. The reason is in the add-on's log.",
  ].filter(Boolean).join(" ");
  const picture = (p, large) => `<td valign="top"${large ? ' colspan="2"' : ' width="50%"'} style="${FONT}padding:4px;font-size:13px;line-height:18px;color:#454a50"><img src="cid:${p.cid}" alt="${esc(p.name)}" width="${large ? 584 : 290}" style="display:block;width:100%;height:auto;border:0">${esc(time(p.at))}, ${esc(p.name)}</td>`;
  // One as wide as the email, the others two beside each other below it.
  const pictureRows = ([large, ...rest]) => `<tr>${picture(large, true)}</tr>${rest.reduce((rows, p, i) => (i % 2 ? rows.at(-1).push(p) : rows.push([p]), rows), [])
    .map(r => `<tr>${r.map(p => picture(p, false)).join("")}${r.length < 2 ? '<td width="50%"></td>' : ""}</tr>`).join("")}`;
  const row = e => {
    const until = e.until ? `, until ${time(e.until)}` : "", ps = chosen.get(e.key) || [], note = pictureNote(report, e, chosen, time);
    return `<tr><td bgcolor="#eaf1f8" style="${FONT}border-left:4px solid ${BLUE};background:#eaf1f8;padding:10px 12px;font-size:16px;line-height:22px;color:#17191c"><b>${esc(time(e.at))}</b> ${EVENT[e.type] || "Detection"} in <b style="color:${BLUE}">${esc(e.zone)}</b> (${stateWord(e)})<br><span style="font-size:14px;line-height:20px;color:#454a50">${esc(e.name)}${esc(until)}${note ? `<br>${esc(note)}` : ""}</span></td></tr>${
      ps.length ? `<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${pictureRows(ps)}</table></td></tr>` : ""}<tr><td style="height:8px;line-height:8px">&nbsp;</td></tr>`;
  };
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="margin:0;padding:0;background:#e4e6e9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-collapse:collapse">
<tr><td bgcolor="${BLUE}" style="${FONT}background:${BLUE};color:#ffffff;padding:26px 24px"><h1 style="margin:0;font-size:26px;line-height:32px;color:#ffffff">${esc(title)}</h1><p style="margin:8px 0 0;font-size:16px;line-height:23px;color:#ffffff">${esc(status)}.</p></td></tr>
<tr><td style="${FONT}padding:18px 24px 14px;font-size:16px;line-height:23px;color:#17191c">${esc(day)}, ${esc(span)}</td></tr>
<tr><td style="padding:0 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${shown.map(row).join("\n")}</table></td></tr>
${notes ? `<tr><td style="${FONT}padding:4px 24px 10px;font-size:14px;line-height:21px;color:#454a50">${esc(notes)}</td></tr>` : ""}
<tr><td style="${FONT}border-top:1px solid #e3e5e8;padding:16px 24px 26px;font-size:13px;line-height:19px;color:#555b61">Sent by HA Overwatch.</td></tr>
</table></body></html>`;
  const text = [title, `${status}.`, `${day}, ${span}`, "", ...shown.map(e => `${time(e.at)} ${EVENT[e.type] || "Detection"} in ${e.zone} (${stateWord(e)}). ${e.name}${e.until ? `, until ${time(e.until)}` : ""}${pictureNote(report, e, chosen, time) ? `. ${pictureNote(report, e, chosen, time)}` : ""}`), notes].join("\n").trim();
  return { subject: title, text, html, pictures: files, bytes };
}

/* The same report for incident-pdf.js, with every detection, and with every picture unless they are more than maxBytes.
 * `count`: how many pictures it has. */
function detectionPdfReport(report, { timeZone = "UTC", locale = "en", test = false, maxBytes = Infinity } = {}) {
  const { time, day, title, status, span } = heading(report, { timeZone, locale, test });
  const { files, chosen, total } = choosePictures(report, maxBytes);
  return {
    title, summary: `${status}.`, colour: BLUE, count: files.length,
    facts: [["Date", day], ["Time", span], ...(total > files.length ? [["Pictures", `${files.length} of ${total}, to keep this file small enough to email`]] : [])],
    rows: report.events.map(e => ({
      time: time(e.at), tone: "seen", head: `${EVENT[e.type] || "Detection"} in ${Z(e.zone)} (${stateWord(e)})`,
      devices: [`${e.name}${e.until ? `, until ${time(e.until)}` : ""}`, pictureNote(report, e, chosen, time)].filter(Boolean).join("\n"),
      large: true,   // its first picture
      pictures: (chosen.get(e.key) || []).map(p => ({ file: p.file, caption: `${time(p.at)}, ${p.name}` })),
    })),
  };
}

module.exports = { headline, detectionText, buildDetectionEmail, detectionPdfReport };
