/* HA Overwatch server: which zones someone can walk between (D-094). No I/O, tested by scripts/test-joined-events.js.
 * Zones that touch on the floor plan are linked, unless a person said it is a wall. A plan says nothing about stairs, so zones on
 * different floors are only linked when a person says so. */

const GAP = 0.025;        // zones this close together touch, as a part of the size of everything drawn on their floor
const pairKey = (a, b) => [a, b].sort().join("|");

// How far apart two line pieces are. Corners are enough, once it is known that they do not cross.
function pieceDistance(a, b, c, d) {
  const side = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return 0;
  const toPiece = (p, q, r) => {
    const dx = r.x - q.x, dy = r.y - q.y, long = dx * dx + dy * dy;
    const at = long ? Math.max(0, Math.min(1, ((p.x - q.x) * dx + (p.y - q.y) * dy) / long)) : 0;
    return Math.hypot(p.x - q.x - at * dx, p.y - q.y - at * dy);
  };
  return Math.min(toPiece(a, c, d), toPiece(b, c, d), toPiece(c, a, b), toPiece(d, a, b));
}
function inside(p, points) {
  let is = false;
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) is = !is;
  });
  return is;
}
function boxOf(points) {
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}
function distance(a, b) {
  if (inside(a[0], b) || inside(b[0], a)) return 0;
  let least = Infinity;
  a.forEach((p, i) => b.forEach((q, j) => { least = Math.min(least, pieceDistance(p, a[(i + 1) % a.length], q, b[(j + 1) % b.length])); }));
  return least;
}

// A zone without a floor is on the first one, as everywhere in Overwatch.
const floorOf = (zone, floors) => zone.floor_id || floors[0]?.id || "";
const drawn = zones => zones.filter(z => !z.hidden && z.points?.length > 2);

// The keys of the zones that touch on the plan: worked out again only when a zone was drawn differently.
let last = { made: "", keys: new Set() };
function touching(zones, floors) {
  const shapes = drawn(zones).map(z => ({ id: z.id, floor: floorOf(z, floors), points: z.points })), made = JSON.stringify(shapes);
  if (made === last.made) return last.keys;
  const keys = new Set();
  for (const floor of new Set(shapes.map(s => s.floor))) {
    const here = shapes.filter(s => s.floor === floor).map(s => ({ ...s, box: boxOf(s.points) })), all = boxOf(here.flatMap(s => s.points));
    const gap = Math.hypot(all.right - all.x, all.bottom - all.y) * GAP;
    here.forEach((a, i) => here.slice(i + 1).forEach(b => {
      if (a.box.x - b.box.right > gap || b.box.x - a.box.right > gap || a.box.y - b.box.bottom > gap || b.box.y - a.box.bottom > gap) return;
      if (distance(a.points, b.points) <= gap) keys.add(pairKey(a.id, b.id));
    }));
  }
  last = { made, keys };
  return keys;
}

/* chosen: { joined: [keys a person added], apart: [keys a person took away] }
 * Returns { pairs: [[id, id]], steps(a, b): how many zones further b is, 0 for the same zone, Infinity when there is no way }. */
function zoneLinks(zones, floors, { joined = [], apart = [] } = {}) {
  const known = new Set(zones.map(z => z.id)), keys = new Set([...touching(zones, floors), ...joined]);
  for (const key of apart) keys.delete(key);
  const pairs = [...keys].map(k => k.split("|")).filter(p => p.every(id => known.has(id)));
  const next = new Map();
  for (const [a, b] of pairs) { for (const [x, y] of [[a, b], [b, a]]) next.set(x, [...(next.get(x) || []), y]); }
  const far = new Map();   // zone -> Map(zone -> steps), as they are asked for
  function steps(a, b) {
    if (a === b) return 0;
    if (!far.has(a)) {
      const seen = new Map([[a, 0]]), queue = [a];
      for (const z of queue) for (const n of next.get(z) || []) if (!seen.has(n)) { seen.set(n, seen.get(z) + 1); queue.push(n); }
      far.set(a, seen);
    }
    return far.get(a).get(b) ?? Infinity;
  }
  return { pairs, steps };
}

module.exports = { zoneLinks, touching, pairKey, floorOf, drawn, boxOf, inside };
