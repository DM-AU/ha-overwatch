/* HA Overwatch server: the way someone took through the zones, worked out from times and from which zones are next to each other
 * (D-094). No I/O, tested by scripts/test-joined-events.js. It is a guess and says nothing about who it was. */

const MOVING = ["person", "animal", "vehicle", "motion"];        // seen for as long as it is there
const ON_THE_WAY = [...MOVING, "door", "window"];
const AT_ONCE_MS = 5000;        // two zones without a zone in common see someone at the same time for this long: two people
const LAGGING_MS = 30000;       // ... with one zone in between: longer, because a camera goes on for a while after someone left

/* events: [{ key, type, zoneId, zone, at, until: null while it goes on }], steps(zone, zone): from zone-links.js,
 * gapMs: the longest time between two zones, reach: 2 when a zone in between may have missed someone, else 1.
 * Returns { tracks: [[{ zoneId, zone, at, until, keys }]], two: probably two people }. A track is the stops of one way. */
function eventPaths(events, { steps, gapMs, reach = 2, now = Date.now() }) {
  const way = events.filter(e => ON_THE_WAY.includes(e.type)).sort((a, b) => a.at - b.at);
  const two = twoPeople(way, steps, now);
  const tracks = [];
  const inTime = (stop, e) => e.at - (stop.going ? now : stop.until) <= gapMs;
  for (const e of way) {
    let best = null;
    const consider = (track, stop, fork) => {
      const far = steps(stop.zoneId, e.zoneId);
      if (far > reach || apart(far, stop.at, stop.going ? now : stop.until, e, now) || (fork && !far) || (far && !inTime(stop, e)) || (best && (far > best.far || (far === best.far && (fork || stop.at < best.stop.at))))) return;
      best = { track, stop, fork, far };
    };
    for (const t of tracks) consider(t, t.at(-1), false);
    // Two people: this may be the one who was in an earlier zone when the other one went on.
    if (two && best?.far !== 0) for (const t of [...tracks]) for (const s of t.slice(0, -1)) consider(t, s, true);
    if (best?.far === 0 && !best.fork) add(best.stop, e);
    else {
      const stop = add({ zoneId: e.zoneId, zone: e.zone, at: e.at, until: e.at, going: false, keys: [] }, e);
      if (!best) tracks.push([stop]);
      else if (best.fork) tracks.push([best.stop, stop]);
      else best.track.push(stop);
    }
  }
  return { tracks: tracks.map(t => t.map(({ going, ...s }) => ({ ...s, until: going ? null : s.until }))), two };
}

function add(stop, e) {
  stop.keys.push(e.key);
  if (MOVING.includes(e.type)) { if (e.until) stop.until = Math.max(stop.until, e.until); else stop.going = true; }
  return stop;
}

// Whether nobody could be the one who was at a stop, `far` zones away, from `at` to `until`, and also this one.
const apart = (far, at, until, e, now) => Number.isFinite(far) && far > 1 && e.type === "person" && Math.min(until, e.until || now) - Math.max(at, e.at) >= (far > 2 ? AT_ONCE_MS : LAGGING_MS);

// Seen at the same time in zones that nobody could be in at once. Zones without any way between them prove nothing.
function twoPeople(events, steps, now) {
  const people = events.filter(e => e.type === "person");
  return people.some((a, i) => people.slice(i + 1).some(b => apart(steps(a.zoneId, b.zoneId), a.at, a.until || now, b, now)));
}

/* The stops of a path, numbered in the order they are shown: [{ n, track, zoneId, zone, at, until, keys }]. Empty when nobody went
 * from one zone to another. */
function pathStops(path) {
  if (!path?.tracks?.some(t => t.length > 1)) return [];
  return path.tracks.flatMap((t, track) => t.map(s => ({ ...s, track }))).map((s, i) => ({ ...s, n: i + 1 }));
}

module.exports = { pathStops, eventPaths, ON_THE_WAY };
