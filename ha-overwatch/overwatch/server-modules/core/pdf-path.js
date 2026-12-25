/* HA Overwatch server: the path of a report on the floor plan, for the PDF (incident-pdf.js, D-094). Drawn from the outlines of the
 * zones, not from the floor plan picture, so it stays sharp and small. */
const { boxOf, inside } = require("./zone-links");

const TRACKS = ["#0b3d78", "#b35c00", "#5b3a8c"], ALARM = "#b3141d";
const VISITED = "#d3e2f2", ALARMED = "#f7cfd1", OTHER = "#f1f3f5", EDGE = "#b4bcc5", INK = "#17191c", SOFT = "#555b61";
const RADIUS = 9, ROW = 27, MAX_LIST = 14, MAX_FLOORS = 3;

// The point inside a zone that is furthest from its edges: the middle of an L shape is outside it.
function centreOf(points) {
  const box = boxOf(points), n = 16;
  let best = { x: (box.x + box.right) / 2, y: (box.y + box.bottom) / 2 }, most = -1;
  const toEdge = p => Math.min(...points.map((a, i) => {
    const b = points[(i + 1) % points.length], dx = b.x - a.x, dy = b.y - a.y, long = dx * dx + dy * dy;
    const at = long ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / long)) : 0;
    return Math.hypot(p.x - a.x - at * dx, p.y - a.y - at * dy);
  }));
  for (let i = 1; i < n; i++) for (let j = 1; j < n; j++) {
    const p = { x: box.x + (box.right - box.x) * i / n, y: box.y + (box.bottom - box.y) * j / n };
    if (!inside(p, points)) continue;
    const far = toEdge(p);
    if (far > most) { most = far; best = p; }
  }
  return best;
}

/* stops: [{ n, track, zoneId, zone, time, alarm, by: which alarms reported it }], plan: [{ name, zones: [{ id, name, points }] }], width: what there is
 * Returns { height, draw(x, y) }. */
function pathDrawing(doc, { stops, plan }, width) {
  const visited = new Set(stops.map(s => s.zoneId)), alarmed = new Set(stops.filter(s => s.alarm).map(s => s.zoneId));
  const listWidth = 170, planWidth = width - listWidth - 16;
  const floors = plan.slice(0, MAX_FLOORS).map(floor => {
    const box = boxOf(floor.zones.filter(z => visited.has(z.id)).flatMap(z => z.points)), all = boxOf(floor.zones.flatMap(z => z.points));
    // With some of what is around it, but no further than what is drawn.
    const pad = Math.max(box.right - box.x, box.bottom - box.y) * 0.25;
    const x = Math.max(all.x, box.x - pad), y = Math.max(all.y, box.y - pad), w = Math.min(all.right, box.right + pad) - x || 1, h = Math.min(all.bottom, box.bottom + pad) - y || 1;
    const scale = Math.min(planWidth / w, (plan.length > 1 ? 160 : 200) / h);
    return { ...floor, x, y, scale, w: w * scale, h: h * scale, top: plan.length > 1 ? 14 : 0 };
  });
  const listed = stops.slice(0, MAX_LIST), height = Math.max(floors.reduce((n, f) => n + f.h + f.top + 10, 0), (listed.length + (stops.length > MAX_LIST ? 1 : 0)) * ROW);
  const colour = s => (s.alarm ? ALARM : TRACKS[s.track % TRACKS.length]);
  const number = (s, x, y) => {
    doc.circle(x, y, RADIUS).lineWidth(1.5).fillAndStroke(colour(s), "#ffffff");
    doc.font("bold").fontSize(s.n > 9 ? 7.5 : 9).fillColor("#ffffff").text(String(s.n), x - 10, y - (s.n > 9 ? 4.5 : 5.5), { width: 20, align: "center", lineBreak: false });
  };

  function draw(left, top) {
    const at = new Map(), names = [];   // stop -> where its number stands; the names of the stops, written over the line
    let y = top;
    for (const f of floors) {
      if (f.top) { doc.font("bold").fontSize(9).fillColor(SOFT).text(f.name, left, y, { lineBreak: false }); y += f.top; }
      const px = p => left + (p.x - f.x) * f.scale, py = p => y + (p.y - f.y) * f.scale;
      doc.save().rect(left, y, f.w, f.h).clip();
      const shape = z => doc.polygon(...z.points.map(p => [px(p), py(p)]));
      const order = [...f.zones].sort((a, b) => visited.has(a.id) - visited.has(b.id));
      for (const z of order) shape(z).lineWidth(0.8).fillAndStroke(alarmed.has(z.id) ? ALARMED : visited.has(z.id) ? VISITED : OTHER, EDGE);
      for (const z of order) {
        const c = centreOf(z.points), here = stops.filter(s => s.zoneId === z.id), box = boxOf(z.points), wide = (box.right - box.x) * f.scale;
        here.forEach((s, i) => at.set(s, { x: px(c) + (i - (here.length - 1) / 2) * (RADIUS * 2 + 3), y: py(c) }));
        doc.font(here.length ? "bold" : "text").fontSize(here.length ? 8 : 7);
        const w = doc.widthOfString(z.name), x = Math.max(left + 2, Math.min(left + f.w - w - 2, px(c) - w / 2));
        if (here.length) names.push([z.name, x, py(c) + RADIUS + 3]);
        else if (w <= wide - 4 && (box.bottom - box.y) * f.scale >= 12) doc.fillColor(SOFT).text(z.name, x, py(c) - 4, { lineBreak: false });
      }
      doc.restore();
      y += f.h + 10;
    }
    // Between floors the numbers say how it goes on.
    const floorOf = s => floors.findIndex(f => f.zones.some(z => z.id === s.zoneId));
    stops.forEach((s, i) => {
      const next = stops[i + 1], a = at.get(s), b = at.get(next);
      if (!a || !b || next.track !== s.track || floorOf(s) !== floorOf(next)) return;
      doc.moveTo(a.x, a.y).lineTo(b.x, b.y).lineWidth(2.2).strokeColor(colour({ ...s, alarm: false }));
      if (s.track) doc.dash(5, { space: 3 });
      doc.stroke().undash();
    });
    for (const s of stops) if (at.has(s)) number(s, at.get(s).x, at.get(s).y);

    doc.font("bold").fontSize(8).lineJoin("round");
    for (const [name, nx, ny] of names) {
      doc.lineWidth(3).fillColor("#ffffff").strokeColor("#ffffff").text(name, nx, ny, { lineBreak: false, stroke: true, fill: true });
      doc.fillColor(INK).text(name, nx, ny, { lineBreak: false });
    }

    const x = left + Math.max(0, ...floors.map(f => f.w)) + 24;
    y = top;
    for (const s of listed) {
      number(s, x + RADIUS, y + RADIUS + 1);
      const w = left + width - x - RADIUS * 2 - 8, tx = x + RADIUS * 2 + 8;
      doc.font("bold").fontSize(9.5).fillColor(s.alarm ? ALARM : INK).text(s.zone, tx, y, { width: w, height: 12, ellipsis: true, lineBreak: false });
      doc.font("text").fontSize(8.5).fillColor(SOFT).text(`${s.time}${s.alarm ? ", alarm triggered" : ""}${s.by ? `, ${s.by}` : ""}`, tx, y + 12, { width: w, height: 11, ellipsis: true, lineBreak: false });
      y += ROW;
    }
    if (stops.length > MAX_LIST) doc.font("text").fontSize(8.5).fillColor(SOFT).text(`${stops.length - MAX_LIST} more, in the timeline`, x, y, { lineBreak: false });
  }
  return { height, draw };
}

module.exports = { pathDrawing, centreOf };
