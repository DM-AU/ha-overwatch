/* HA Overwatch server: an incident report as a PDF, with the same content as the email (incident-email.js, D-054). A report of
 * detections without an alarm (detection-email.js, D-076) is drawn the same way, with a heading in its own colour.
 * Drawn with pdfkit, loaded only when a report is made. The DejaVu fonts cover the letters of most languages, which the
 * fonts built into PDF do not. */
const fs   = require("fs");
const path = require("path");
const { ensureTextDecoder } = require("./text-decoder");
const { pathDrawing } = require("./pdf-path");
const { drawNight } = require("./night-pdf");
const { plain, perLine, TONES, ZONE } = require("./incident-email");

const INK = "#17191c", SOFT = "#555b61", DARK = "#454a50", RED = "#b3141d", LINE = "#d5d8dc";
const MARGIN = 48, TIME_WIDTH = 84, FOOTER = 40, GAP = 10;

/* report: from buildIncidentEmail().report or detectionPdfReport(); its pictures need `file`. paper: "A4" or "LETTER".
 * Resolves to a Buffer, or with `file` writes it there: a long report with every picture need not fit in memory. */
async function incidentPdf(report, { paper = "A4", file = null } = {}) {
  ensureTextDecoder();
  const PDFDocument = require("pdfkit");
  const fonts = path.join(path.dirname(require.resolve("dejavu-fonts-ttf/package.json")), "ttf");
  const doc = new PDFDocument({ size: paper, margin: 0, bufferPages: true, info: { Title: report.title, Creator: "HA Overwatch" } });
  const chunks = [];
  const finished = new Promise((resolve, reject) => {
    doc.on("error", reject);
    if (file) doc.pipe(fs.createWriteStream(file)).on("finish", resolve).on("error", reject);
    else doc.on("data", c => chunks.push(c)).on("end", () => resolve(Buffer.concat(chunks)));
  });
  doc.registerFont("text", path.join(fonts, "DejaVuSans.ttf")).registerFont("bold", path.join(fonts, "DejaVuSans-Bold.ttf"));

  const width = doc.page.width - MARGIN * 2, bottom = doc.page.height - MARGIN - FOOTER;
  let y = 0;
  const room = height => { if (y + height > bottom && y > MARGIN) { doc.addPage(); y = MARGIN; } };
  const height = (text, font, size, w) => doc.font(font).fontSize(size).heightOfString(text, { width: w, lineGap: 2 });
  const write = (text, font, size, colour, x, w) => {
    const h = height(text, font, size, w);
    doc.fillColor(colour).text(text, x, y, { width: w, height: h + 1, lineGap: 2 });
    y += h;
  };

  // A text with zone names in it (marked by incident-email.js), which stand out. pdfkit wraps a text of several fonts itself,
  // but measures only one: bold is the widest, so that never gives too little room.
  const richHeight = (text, size, w) => height(plain(text), "bold", size, w);
  function writeRich(text, font, size, colour, x, w, zoneColour = ZONE) {
    const parts = String(text).split(/(\u0001[^\u0002]*\u0002)/).filter(Boolean), top = y;
    parts.forEach((part, i) => {
      const zone = part[0] === "\u0001";
      doc.font(zone ? "bold" : font).fontSize(size).fillColor(zone ? zoneColour : colour);
      const opts = { width: w, lineGap: 2, continued: i < parts.length - 1 };
      if (i) doc.text(plain(part), opts); else doc.text(plain(part), x, top, opts);
    });
    y = top + richHeight(text, size, w);
  }

  // One that cannot be read is left out. The same picture may be shown twice, but is in the file once.
  const opened = new Map();
  function open(p) {
    if (!opened.has(p.file)) { try { opened.set(p.file, doc.openImage(fs.readFileSync(p.file))); } catch { opened.set(p.file, null); } }
    const image = opened.get(p.file);
    return image && { p, image };
  }
  // As wide as it is allowed, never taller than about half the page.
  const pictureSize = (image, w) => { const scale = Math.min(w / image.width, bottom * 0.5 / image.height); return [image.width * scale, image.height * scale]; };
  const CAPTION = 24;
  // How much smaller it has to be for the rest of this page: 1 when it fits, or when the next page is better.
  const shrink = (h, above = 0) => { const left = bottom - y - above - CAPTION; return h > left && left > h * 0.85 ? left / h : 1; };
  function picture({ p, image }, x, w, scale = 1) {
    const [pw, ph] = pictureSize(image, w).map(v => v * scale);
    room(ph + CAPTION - 1);
    doc.image(image, x, y, { width: pw, height: ph });
    y += ph + 5;
    write(p.caption, "text", 8, SOFT, x, w);
    y += 8;
  }

  // Heading
  const titleHeight = height(report.title, "bold", 21, width), summaryHeight = richHeight(report.summary, 11, width);
  doc.rect(0, 0, doc.page.width, titleHeight + summaryHeight + 62).fill(report.colour || RED);
  y = 28;
  write(report.title, "bold", 21, "#ffffff", MARGIN, width);
  y += 6;
  writeRich(report.summary, "text", 11, "#ffffff", MARGIN, width, "#ffffff");
  y += 28;
  if (report.open) {
    doc.rect(0, y, doc.page.width, height(report.open, "bold", 11, width) + 20).fill("#fff3d1");
    y += 10;
    write(report.open, "bold", 11, "#3d2c00", MARGIN, width);
    y += 10;
  }
  y += 18;

  for (const [name, value] of report.facts) {
    const h = richHeight(value, 11, width - 110);
    room(h + 6);
    doc.font("text").fontSize(9.5).fillColor(SOFT).text(name, MARGIN, y + 1, { width: 105, height: 14 });
    writeRich(value, "text", 11, INK, MARGIN + 110, width - 110);
    y += 6;
  }
  const main = report.main && open(report.main);
  if (main) { y += 10; picture(main, MARGIN, report.stops?.length ? width * 0.65 : width); }   // so that the path fits below it

  // The path: on the floor plan, and a picture of each stop, two beside each other.
  if (report.stops?.length) {
    const path = pathDrawing(doc, report, width), some = report.stops.map(s => s.picture && open(s.picture)).filter(Boolean), cw = (width - GAP) / 2;
    y += 10;
    if (report.plan?.length) {
      room(path.height + 24);
      write(report.two ? "Path of probably two people" : "Path", "bold", 14, INK, MARGIN, width);
      y += 8;
      path.draw(MARGIN, y);
      y += path.height + 8;
    }
    for (let i = 0; i < some.length; i += 2) {
      const two = some.slice(i, i + 2), h = Math.max(...two.map(p => pictureSize(p.image, cw)[1])), title = !i && report.stops.some(s => s.alarm);
      room(h + CAPTION + (title ? 24 : 0));
      if (title) { write("Before the alarm", "bold", 14, INK, MARGIN, width); y += 8; }
      const top = y, ends = two.map((p, k) => { y = top; picture(p, MARGIN + k * (cw + GAP), cw); return y; });
      y = Math.max(...ends);
    }
    if (report.note) { room(30); write(report.note, "text", 8.5, SOFT, MARGIN, width); }
  }

  if (report.night) drawNight(doc, report.night, { left: MARGIN, width, room, write, height, open, get y() { return y; }, set y(to) { y = to; } });
  y += 14;
  if (report.rows.length) { room(90); write("Timeline", "bold", 14, INK, MARGIN, width); }
  y += 8;
  const x = MARGIN + TIME_WIDTH, w = width - TIME_WIDTH - 8;
  const many = report.rows.reduce((n, r) => n + r.pictures.length, 0) > 30;
  for (const row of report.rows) {
    const pictures = row.pictures.map(open).filter(Boolean);
    // Those that stand beside each other. With row.large the first is as wide as the page, and the others are small, as all are with row.half.
    const across = row.large || row.half ? 2 : perLine(many ? 3 : pictures.length, row.small), lines = row.large && pictures.length ? [pictures.splice(0, 1)] : [];
    for (let i = 0; i < pictures.length; i += across) lines.push(pictures.slice(i, i + across));
    const wide = i => (row.large && !i ? width : (width - GAP * (across - 1)) / across);
    const captions = row.small ? CAPTION + 11 : CAPTION;   // a name may need two lines there
    const tallest = i => Math.max(...lines[i].map(p => pictureSize(p.image, wide(i))[1]));
    const tone = TONES[row.tone] || {}, font = row.tone === "alarm" || (row.tone === "good" && !row.devices) ? "bold" : "text";
    const words = richHeight(row.head, 10.5, w) + (row.devices ? height(row.devices, "text", 9, w) + 2 : 0) + 14;
    const first = lines.length ? tallest(0) : 0;
    room(words + (first ? 6 + first * shrink(first, words + 6) + captions - 1 : 0));   // keep words and first picture together
    if (tone.back) doc.rect(MARGIN, y, width, words).fill(tone.back);
    if (tone.bar) doc.rect(MARGIN, y, 4, words).fill(tone.bar);
    doc.moveTo(MARGIN, y).lineTo(MARGIN + width, y).lineWidth(0.7).strokeColor(LINE).stroke();
    y += 7;
    doc.font("text").fontSize(9.5).fillColor(DARK).text(row.time, MARGIN + 10, y + 1, { width: TIME_WIDTH - 10, height: 14, lineBreak: false });
    writeRich(row.head, font, 10.5, INK, x, w);
    if (row.devices) { y += 2; write(row.devices, "text", 9, DARK, x, w); }
    y += 7;
    if (lines.length) y += 6;
    for (const [i, some] of lines.entries()) {
      const h = tallest(i), cw = wide(i), scale = shrink(h);
      room(h * scale + captions - 1);
      const top = y, ends = some.map((p, k) => { y = top; picture(p, MARGIN + k * (cw + GAP), cw, scale); return y; });
      y = Math.max(...ends);
    }
  }

  const { start, count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(start + i);
    doc.font("text").fontSize(8).fillColor(SOFT);
    doc.text("HA Overwatch", MARGIN, doc.page.height - MARGIN, { lineBreak: false });
    const number = `${i + 1} / ${count}`;
    doc.text(number, doc.page.width - MARGIN - doc.widthOfString(number), doc.page.height - MARGIN, { lineBreak: false });
  }
  doc.end();
  return finished;
}

// The paper people have there.
const paperFor = locale => (/-(US|CA|MX|PH)$/.test(locale) ? "LETTER" : "A4");

// "Detection report 2026-01-05 10-30 Night.pdf": sorts by time, and is not the same for two alarms.
function reportFileName(kind, at, timeZone, name, part) {
  const when = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = type => when.find(p => p.type === type).value;
  const words = String(name || "").replace(/[^\p{L}\p{N} _-]+/gu, " ").replace(/ +/g, " ").trim().slice(0, 60).trim();
  return `${[kind, `${get("year")}-${get("month")}-${get("day")}`, `${get("hour")}-${get("minute")}`, words, part && "so far"].filter(Boolean).join(" ")}.pdf`;
}

module.exports = { incidentPdf, paperFor, reportFileName };
