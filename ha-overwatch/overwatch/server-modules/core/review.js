/* HA Overwatch server: "To check" in the History (D-123): what someone has to look at, and who has reviewed it. Used by history.js,
 * tested by scripts/test-history.js.
 *
 * An item is one line of "Look at these first" in the Alarm Summary, made by the same code (summary-email.js), so that they always
 * say the same. Its id is that of its history entry; what only the summary knows (zones that no alarm reports, cameras that were
 * offline) has the id of the summary, a dot and more. Each entry of the history keeps its own items (`look`) and ticks
 * (`reviewed`), so they are forgotten together with it. */
const path = require("path");
const { summaryContent } = require("./summary-email");
const { plain } = require("./report-blocks");

const DAY = 86400000;
const LIST_MS = 30 * DAY, MAX_ITEMS = 500;
const CATCH_UP_MS = 2 * DAY;   // of entries from before this was there
const MINE = { alarm: "triggered", seen: "groups" };

/* store: history-store.js. detail(entry): everything about it. alarmOf, groupOf(entry): as summaryContent() wants them.
 * there(file): whether a picture is still kept. isGoing(entry). */
function createReview({ store, detail, alarmOf, groupOf, there, isGoing }) {
  // The part of a summary that an entry is, drawn.
  function drawn(e, options) {
    const none = { from: e.at, to: e.ended || e.at, triggered: [], groups: [], changes: [], offline: [], off: [] };
    const one = { alarm: alarmOf, seen: groupOf }[e.kind]?.(e), summary = e.kind === "night" && detail(e)?.summary;
    if (one) return summaryContent({ ...none, [MINE[e.kind]]: [one] }, options);
    if (!summary) return null;
    const left = file => there(file.file), groups = summary.groups.filter(g => !g.alarms?.length);   // the others have an entry of their own
    return summaryContent({ ...none, ...summary, triggered: [], changes: [], groups: groups.map(g => ({ ...g, events: g.events.map(x => ({ ...x, pictures: x.pictures.filter(left) })) })) }, options);
  }

  // Keeps the items of an entry with it. Called when it is over, and again when its report is ready.
  function note(id) {
    const e = store.get(id), c = e && !isGoing(e) && drawn(e);
    if (!c) return;
    const events = e.kind === "seen" ? groupOf(e).events : [];
    const look = c.look.length || e.kind !== "seen" ? c.look.map(l => ({ id: l.item, at: l.at, level: l.level, what: l.what, title: plain(l.head), types: l.types, zones: l.zones }))
      : [{ id, at: e.at, level: "ordinary", what: "seen", title: e.title, types: [...new Set(events.map(x => x.type))], zones: [...new Set(events.map(x => x.zone))] }];
    if (JSON.stringify(look) !== JSON.stringify(e.look)) store.put(id, { look });
  }
  function catchUp() {
    for (const e of store.find({ after: Date.now() - CATCH_UP_MS, limit: 1000, fits: x => !x.look && x.kind !== "short" }).entries) note(e.id);
  }

  const matters = l => l.level !== "ordinary";
  const itemsOf = e => (e.look || []).map(l => ({ ...l, entry: e.id, reviewed: e.reviewed?.[l.id] || null }));
  // ordinary: also what needs no checking. The oldest first. left: how many are not reviewed, of all; more: older ones are not in it.
  function list({ ordinary = false } = {}) {
    const all = store.find({ after: Date.now() - LIST_MS, limit: Infinity, fits: e => e.look?.length }).entries.flatMap(itemsOf).sort((a, b) => a.at - b.at);
    const items = all.filter(l => ordinary || matters(l));
    return { items: items.slice(-MAX_ITEMS), more: items.length > MAX_ITEMS, left: all.filter(l => matters(l) && !l.reviewed).length };
  }

  const entryOf = id => store.get(String(id).split(".")[0]);
  // One item with its reasons and pictures, or null.
  function item(id, options) {
    const e = entryOf(id), mine = e && itemsOf(e).find(l => l.id === id), c = mine && drawn(e, options);
    if (!c) return mine || null;
    const block = c.blocks.find(b => b.item === id), rows = block ? [] : c.rows;
    const pictures = block ? block.pictures : rows.flatMap(r => r.pictures);
    const why = e.kind === "seen" && !matters(mine) && groupOf(e).events.find(x => x.why)?.why;
    return {
      ...mine, lines: [...(why ? [`Ordinary: ${why}`] : []), ...(block ? block.sub : rows.flatMap(r => r.devices.split("\n")))].filter(Boolean).map(plain),
      pictures: pictures.map(p => ({ file: path.basename(p.file), caption: p.caption })),
    };
  }

  // by: the name of who did it, "" when it is not known. What was reviewed already keeps its name.
  function mark(ids, done, by = "") {
    const changes = new Map();
    for (const id of new Set(ids)) {
      const e = entryOf(id), l = e?.look?.find(x => x.id === id);
      if (!l || !matters(l)) continue;
      const reviewed = changes.get(e.id)?.reviewed || { ...e.reviewed };
      if (!done) delete reviewed[id]; else if (!reviewed[id]) reviewed[id] = { by, at: Date.now() };
      changes.set(e.id, { reviewed });
    }
    store.change(changes);
  }

  return { note, catchUp, list, item, mark };
}

module.exports = { createReview };
