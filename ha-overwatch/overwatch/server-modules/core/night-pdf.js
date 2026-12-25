/* HA Overwatch server: draws the overnight summary below the heading of incident-pdf.js (D-095). page: what that file draws with. */
const INK = "#17191c", SOFT = "#555b61", DARK = "#454a50", BLUE = "#0b3d78", RED = "#b3141d";
const ACROSS = 4, GAP = 8, BAR = 70;

function drawNight(doc, night, page) {
  const { left, width, room, write, height, open } = page;
  const title = text => { page.y += 12; room(60); write(text, "bold", 14, INK, left, width); page.y += 6; };
  write(night.summary, "text", 12, INK, left, width);

  if (night.look.length) title("Needs a look");
  for (const l of night.look) {
    const w = width - 24, head = `${l.time}  ${l.head}`, h = height(head, "bold", 10.5, w) + height(l.text, "text", 9.5, w) + 16;
    room(h + 4);
    doc.rect(left, page.y, width, h).fill("#fff3d1");
    doc.rect(left, page.y, 4, h).fill("#d9a21b");
    const top = page.y;
    page.y += 6;
    write(head, "bold", 10.5, INK, left + 14, w);
    page.y += 2;
    write(l.text, "text", 9.5, DARK, left + 14, w);
    page.y = top + h + 4;
  }

  if (night.hours.some(h => h.count)) {
    room(BAR + 90);
    title("When it happened");
    write("Events that began in each hour", "text", 9, SOFT, left, width);
    const slot = width / night.hours.length, bar = Math.min(26, slot - 4), most = Math.max(...night.hours.map(h => h.count)), base = page.y + 16 + BAR;
    doc.moveTo(left, base).lineTo(left + width, base).lineWidth(0.8).strokeColor("#b4bcc5").stroke();
    night.hours.forEach((h, i) => {
      const x = left + slot * i, tall = BAR * h.count / most;
      if (h.count) {
        doc.rect(x + (slot - bar) / 2, base - tall, bar, tall).fill(BLUE);
        doc.font("bold").fontSize(8.5).fillColor(INK).text(String(h.count), x, base - tall - 12, { width: slot, align: "center", lineBreak: false });
      }
      doc.font("text").fontSize(7.5).fillColor(SOFT).text(h.label, x, base + 4, { width: slot, align: "center", lineBreak: false });
    });
    page.y = base + 18;
  }
  if (night.quiet.length) {
    title("Zones with nothing seen");
    write(night.quiet.join(", "), "text", 10.5, INK, left, width);
  }

  if (night.paths.length) title("Paths");
  for (const p of night.paths) {
    const pictures = p.stops.map(s => s.picture && open(s.picture)).filter(Boolean), cw = (width - GAP * (ACROSS - 1)) / ACROSS;
    const lines = [];
    for (let i = 0; i < pictures.length; i += ACROSS) lines.push(pictures.slice(i, i + ACROSS));
    // Upright pictures are no taller than a wide one is wide.
    const size = image => { const scale = Math.min(cw / image.width, cw / image.height); return [image.width * scale, image.height * scale]; };
    const tall = some => Math.max(...some.map(x => size(x.image)[1])) + 15;
    const w = width - 24, head = `${p.time}  ${p.title}`, h = height(head, "bold", 10.5, w) + (p.note ? height(p.note, "text", 9, w) + 2 : 0) + 11;
    room(h + (lines.length ? tall(lines[0]) + 5 : 0));
    const top = page.y;
    doc.rect(left, top, width, h).fill(p.alarm ? "#f7cfd1" : "#eaf1f8");
    doc.rect(left, top, 4, h).fill(p.alarm ? RED : BLUE);
    page.y += 5;
    write(head, "bold", 10.5, INK, left + 14, w);
    if (p.note) { page.y += 2; write(p.note, "text", 9, DARK, left + 14, w); }
    page.y = top + h + 5;
    for (const some of lines) {
      room(tall(some));
      some.forEach(({ p: picture, image }, i) => {
        const x = left + i * (cw + GAP), [pw, ph] = size(image);
        doc.image(image, x, page.y, { width: pw, height: ph });
        doc.font("text").fontSize(7.5).fillColor(SOFT).text(picture.caption, x, page.y + ph + 3, { width: cw, height: 10, ellipsis: true, lineBreak: false });
      });
      page.y += tall(some);
    }
    page.y += 5;
  }
  if (night.more) { room(16); write(`${night.more} more events are not shown.`, "text", 9.5, INK, left, width); }
  if (night.paths.length) { page.y += 4; room(28); write(night.note, "text", 8.5, SOFT, left, width); }
}

module.exports = { drawNight };
