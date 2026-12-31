/* HA Overwatch server: an incident report as a PDF, with the same content as the email (incident-email.js, D-054). A report of
 * detections without an alarm (detection-email.js, D-076) is drawn the same way, with a heading in its own colour.
 * Drawn with pdfkit, loaded only when a report is made. The DejaVu fonts cover the letters of most languages, which the
 * fonts built into PDF do not. */
const fs   = require("fs");
const path = require("path");
const { ensureTextDecoder } = require("./text-decoder");
const { pathDrawing } = require("./pdf-path");
const { perLine, TONES } = require("./incident-email");
const { plain, ZONE, BACK, allRows } = require("./report-blocks");
const { LEVELS } = require("./severity");
const { reasonFacts } = require("./report-reason");
const { labelOf, shortWhen } = require("./report-words");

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

  // A word on its colour, such as what was detected. Returns how wide it is.
  function label({ word, colour }, x, top) {
    const w = doc.font("bold").fontSize(8.5).widthOfString(word) + 12;
    doc.roundedRect(x, top, w, 14, 3).fill(colour);
    doc.fillColor("#ffffff").text(word, x + 6, top + 2.5, { lineBreak: false });
    return w;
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

  if (report.every && report.facts.length) { write("Why you got this", "bold", 14, INK, MARGIN, width); y += 8; }
  for (const [name, value, word] of [...(report.every ? [] : reasonFacts(report.reason)), ...report.facts, ...(report.every ? reasonFacts(report.reason) : [])]) {
    const beside = word ? doc.font("bold").fontSize(8.5).widthOfString(word.word) + 18 : 0, h = richHeight(value, 11, width - 110 - beside);
    room(h + 6);
    doc.font("text").fontSize(9.5).fillColor(SOFT).text(name, MARGIN, y + 1, { width: 105, height: 14 });
    if (word) label(word, MARGIN + 110, y);
    writeRich(value, "text", 11, INK, MARGIN + 110 + beside, width - 110 - beside);
    y += 6;
  }
  if (report.look?.length) {   // the Alarm Summary: what to look at first
    y += 8;
    room(60);
    write("Look at these first", "bold", 14, INK, MARGIN, width);
    y += 6;
    for (const l of report.look) {
      const w = width - TIME_WIDTH - 8, head = plain(l.head), h = height(head, "bold", 10.5, w) + (l.text ? height(l.text, "text", 9, w) + 2 : 0) + 10;
      room(h);
      doc.rect(MARGIN, y, width, h).fill(TONES.look.back);
      doc.rect(MARGIN, y, 3, h).fill(TONES.look.bar);
      const top = y;
      doc.font("text").fontSize(9.5).fillColor(DARK).text(l.time, MARGIN + 9, top + 5, { width: TIME_WIDTH - 10, lineBreak: false });
      y = top + 5; write(head, "bold", 10.5, l.id ? "#0b3d78" : INK, MARGIN + TIME_WIDTH, w);
      if (l.id) doc.goTo(MARGIN, top, width, h, l.id);
      if (l.text) { y += 2; write(l.text, "text", 9, DARK, MARGIN + TIME_WIDTH, w); }
      y = top + h + 1;
    }
    y += 8;
  }
  if (report.alarms?.rows.length) {
    const cols = [[0, width * 0.38], [width * 0.4, width * 0.22], [width * 0.64, width * 0.36]];
    y += 8;
    room(60);
    write("Alarms", "bold", 14, INK, MARGIN, width);
    y += 6;
    ["Alarm", "Status", "Detected in"].forEach((t, i) => doc.font("text").fontSize(8.5).fillColor(SOFT).text(t, MARGIN + cols[i][0], y, { width: cols[i][1], lineBreak: false }));
    y += 14;
    for (const a of report.alarms.rows) {
      const h = Math.max(height(a.name, "bold", 10.5, cols[0][1]), 15 + (a.note ? height(`Then ${a.note}`, "text", 8.5, cols[1][1]) + 2 : 0), height(a.zones || " ", "text", 10, cols[2][1])) + 10, top = y;
      room(h);
      const at = y === top ? top : y;
      doc.moveTo(MARGIN, at).lineTo(MARGIN + width, at).lineWidth(0.7).strokeColor(LINE).stroke();
      y = at + 5; write(a.name, "bold", 10.5, INK, MARGIN, cols[0][1]);
      label(a.state, MARGIN + cols[1][0], at + 5);
      if (a.note) { y = at + 22; write(`Then ${a.note}`, "text", 8.5, SOFT, MARGIN + cols[1][0], cols[1][1]); }
      y = at + 5; write(a.zones, "text", 10, INK, MARGIN + cols[2][0], cols[2][1]);
      y = at + h;
    }
    if (report.alarms.others) { room(26); y += 2; write(report.alarms.others, "text", 9, DARK, MARGIN, width); }
    y += 4;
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

  // What happened, one block for each visit (D-119). Their pictures are with the single detections below.
  if (report.blocks?.length) {
    y += 14;
    room(90);
    write("What happened, old to new", "bold", 14, INK, MARGIN, width);
    y += 8;
    for (const b of report.blocks) {
      const w = width - 24, sub = b.sub.map(plain).join("\n"), h = 17 + richHeight(b.head, 11, w) + (sub ? height(sub, "text", 9, w) + 2 : 0) + 16;
      room(h + 6);
      const at = y;
      doc.roundedRect(MARGIN, at, width, h, 4).lineWidth(0.8).fillAndStroke(BACK[b.level], b.level === "ordinary" ? LINE : LEVELS[b.level].colour);
      const beside = b.mark ? label(b.mark, MARGIN + 12, at + 8) + 8 : 0;
      doc.font("text").fontSize(9.5).fillColor(DARK).text(b.time, MARGIN + 12 + beside, at + 10, { lineBreak: false });
      y = at + 26;
      writeRich(b.head, "bold", 11, INK, MARGIN + 12, w);
      if (sub) { y += 2; write(sub, "text", 9, DARK, MARGIN + 12, w); }
      y = at + h + 6;
    }
  }

  y += 14;
  const rows = report.every ? allRows(report.rows) : report.rows;
  if (rows.length && !rows[0].section) { room(90); write(report.every ? "Every detection" : "Timeline", "bold", 14, INK, MARGIN, width); }
  y += 8;
  const many = rows.reduce((n, r) => n + r.pictures.length, 0) > 30;
  for (const row of rows) {
    const x = MARGIN + TIME_WIDTH, w = width - TIME_WIDTH - 8;
    if (row.section) { y += 10; room(90); write(row.section, "bold", 14, INK, MARGIN, width); y += 8; }
    const pictures = row.pictures.map(open).filter(Boolean);
    // Those that stand beside each other. With row.large the first is as wide as the page, and the others are small, as all are with row.half.
    const across = row.large || row.half ? 2 : perLine(many ? 3 : pictures.length, row.small), lines = row.large && pictures.length ? [pictures.splice(0, 1)] : [];
    for (let i = 0; i < pictures.length; i += across) lines.push(pictures.slice(i, i + across));
    const wide = i => (row.large && !i ? width : (width - GAP * (across - 1)) / across);
    const captions = row.small ? CAPTION + 11 : CAPTION;   // a name may need two lines there
    const tallest = i => Math.max(...lines[i].map(p => pictureSize(p.image, wide(i))[1]));
    const tone = TONES[row.tone] || {}, font = row.tone === "alarm" || (row.tone === "good" && !row.devices) ? "bold" : "text";
    const kind = labelOf(row), text = kind ? kind.rest : row.head, beside = kind ? doc.font("bold").fontSize(8.5).widthOfString(kind.word) + 18 : 0;   // the label is part of the line
    const words = richHeight(text, 10.5, w - beside) + (row.devices ? height(row.devices, "text", 9, w) + 2 : 0) + 14;
    const first = lines.length ? tallest(0) : 0;
    room(words + (first ? 6 + first * shrink(first, words + 6) + captions - 1 : 0));   // keep words and first picture together
    if (row.id) doc.addNamedDestination(row.id, "XYZ", 0, y - 8, null);
    if (tone.back) doc.rect(MARGIN, y, width, words).fill(tone.back);
    if (tone.bar) doc.rect(MARGIN, y, 4, words).fill(tone.bar);
    doc.moveTo(MARGIN, y).lineTo(MARGIN + width, y).lineWidth(0.7).strokeColor(LINE).stroke();
    y += 7;
    doc.font("text").fontSize(9.5).fillColor(DARK).text(row.time, MARGIN + 10, y + 1, { width: TIME_WIDTH - 10, height: 14, lineBreak: false });
    if (kind) label(kind, x, y - 0.5);
    writeRich(text, font, 10.5, INK, x + beside, w - beside);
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

/* "Detection Report - Person - Multiple Zones - 6.56-6.57pm 25 Dec.pdf". what: what it is about, `to`: when it ended, or
 * null. The times keep the names of two reports apart. */
function reportFileName(kind, what, from, to, { timeZone, locale = "en", part = false } = {}) {
  const clean = (text, max) => String(text || "").replace(/[^\p{L}\p{N} _.()-]+/gu, " ").replace(/ +/g, " ").trim().slice(0, max).trim();
  return `${[kind, clean(what, 60), clean(shortWhen(from, part ? null : to, { timeZone, locale }).replace(/:/g, "."), 80), part && "so far"].filter(Boolean).join(" - ")}.pdf`;
}

module.exports = { incidentPdf, paperFor, reportFileName };
