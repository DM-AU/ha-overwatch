/* HA Overwatch server: an incident report as a PDF, with the same content as the email (incident-email.js, D-054).
 * Drawn with pdfkit, loaded only when a report is made. The DejaVu fonts cover the letters of most languages, which the
 * fonts built into PDF do not. */
const fs   = require("fs");
const path = require("path");
const { ensureTextDecoder } = require("./text-decoder");

const INK = "#17191c", SOFT = "#555b61", RED = "#b3141d", LINE = "#d5d8dc";
const MARGIN = 48, TIME_WIDTH = 84, FOOTER = 40, GAP = 10;

/* report: from buildIncidentEmail().report; its pictures need `file`. paper: "A4" or "LETTER".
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

  // One that cannot be read is left out.
  function open(p) {
    try { return { p, image: doc.openImage(fs.readFileSync(p.file)) }; } catch { return null; }
  }
  // As wide as it is allowed, never taller than about half the page.
  const pictureSize = (image, w) => { const scale = Math.min(w / image.width, bottom * 0.5 / image.height); return [image.width * scale, image.height * scale]; };
  const CAPTION = 24;
  // How much smaller it has to be for the rest of this page: 1 when it fits, or when the next page is better.
  const shrink = (h, above = 0) => { const left = bottom - y - above - CAPTION; return h > left && left > h * 0.7 ? left / h : 1; };
  function picture({ p, image }, x, w, scale = 1) {
    const [pw, ph] = pictureSize(image, w).map(v => v * scale);
    room(ph + CAPTION - 1);
    doc.image(image, x, y, { width: pw, height: ph });
    y += ph + 5;
    write(p.caption, "text", 8, SOFT, x, w);
    y += 8;
  }

  // Heading
  const titleHeight = height(report.title, "bold", 21, width), summaryHeight = height(report.summary, "text", 11, width);
  doc.rect(0, 0, doc.page.width, titleHeight + summaryHeight + 62).fill(RED);
  y = 28;
  write(report.title, "bold", 21, "#ffffff", MARGIN, width);
  y += 6;
  write(report.summary, "text", 11, "#ffffff", MARGIN, width);
  y += 28;
  if (report.open) {
    doc.rect(0, y, doc.page.width, height(report.open, "bold", 11, width) + 20).fill("#fff3d1");
    y += 10;
    write(report.open, "bold", 11, "#3d2c00", MARGIN, width);
    y += 10;
  }
  y += 18;

  for (const [name, value] of report.facts) {
    const h = height(value, "text", 11, width - 110);
    room(h + 6);
    doc.font("text").fontSize(9.5).fillColor(SOFT).text(name, MARGIN, y + 1, { width: 105, height: 14 });
    write(value, "text", 11, INK, MARGIN + 110, width - 110);
    y += 6;
  }
  const main = report.main && open(report.main);
  if (main) { y += 10; picture(main, MARGIN, width); }

  y += 14;
  room(90);
  write("What happened", "bold", 14, INK, MARGIN, width);
  y += 8;
  const x = MARGIN + TIME_WIDTH, w = width - TIME_WIDTH;
  const many = report.rows.reduce((n, r) => n + r.pictures.length, 0) > 30;
  for (const row of report.rows) {
    const pictures = row.pictures.map(open).filter(Boolean);
    const perLine = many || pictures.length > 2 ? 2 : 1, cw = (width - GAP * (perLine - 1)) / perLine;
    const tallest = some => Math.max(...some.map(p => pictureSize(p.image, cw)[1]));
    const font = row.soft ? "text" : "bold", words = height(row.head, font, 10.5, w) + 14;
    const first = pictures.length ? tallest(pictures.slice(0, perLine)) : 0;
    room(words + (first ? first * shrink(first, words) + CAPTION - 1 : 0));   // keep words and first picture together
    doc.moveTo(MARGIN, y).lineTo(MARGIN + width, y).lineWidth(0.7).strokeColor(LINE).stroke();
    y += 7;
    doc.font("text").fontSize(9.5).fillColor(SOFT).text(row.time, MARGIN, y + 1, { width: TIME_WIDTH, height: 14, lineBreak: false });
    write(row.head, font, 10.5, row.red ? RED : row.soft ? SOFT : INK, x, w);
    y += 7;
    for (let i = 0; i < pictures.length; i += perLine) {
      const some = pictures.slice(i, i + perLine), h = tallest(some), scale = shrink(h);
      room(h * scale + CAPTION - 1);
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

module.exports = { incidentPdf };
