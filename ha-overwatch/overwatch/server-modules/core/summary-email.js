/* HA Overwatch server: the Alarm Summary (D-105, D-120) as an email and as the content of its PDF. No I/O, tested by
 * scripts/test-alarm-summary.js. It is made of the same visits and blocks as the detection report (report-blocks.js). What was
 * triggered or needs checking has a block of its own, and the ordinary visits between them are folded into one. */
const { summaryReason, reasonText } = require("./report-reason");
const { visitsIn } = require("./detection-email");
const { alarmTitle, linkButton } = require("./incident-email");
const { stateOf, labelHtml, shortWhen, clockText, KINDS } = require("./report-words");
const { LEVELS, highest } = require("./severity");
const B = require("./report-blocks");
const { esc, list, some, unique, Z, plain, rich } = B;

const FONT = "font-family:Arial,Helvetica,sans-serif;", BLUE = "#0b3d78", INK = "#17191c", DARK = "#454a50";
const MAX_LOOK = 100, MAX_BLOCKS = 120, MAX_EMAIL_PICTURES = 60, MAX_PICTURES = 400;
const MAX_ZONES = 12, MAX_TIMES = 8, FEW = 4;      // of the ordinary visits in one block
const SAME_ZONE_MS = 5 * 60000, LONGEST_MS = 30 * 60000, SAME_MOMENT_MS = 2000;
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/* What belongs together: seen soon after each other in zones next to each other, or again in the same zone within five minutes.
 * near, gapMs: as for detection-visits.js. Returns [[events]], the oldest first. */
function joinEvents(events, { near, gapMs }) {
  let groups = [];
  for (const e of [...events].sort((a, b) => a.at - b.at)) {
    const fits = g => e.at - g[0].at < LONGEST_MS && g.some(x => near(x.zoneId, e.zoneId) && e.at - (x.until || x.at) <= (x.zoneId === e.zoneId ? Math.max(SAME_ZONE_MS, gapMs) : gapMs));
    const mine = groups.filter(fits);
    groups = groups.filter(g => !mine.includes(g));
    groups.push([...mine.flat(), e].sort((a, b) => a.at - b.at));
  }
  return groups.sort((a, b) => a[0].at - b[0].at);
}

/* summary: { from, to, test,
 * item, of what is triggered and of groups: the id of its history entry, for "To check" (review.js)
 *   triggered: [{ item, at, ended: ms or null while it goes on, title, what, kind, zone, times: how often, way: [zones before it], disarmed: ms or null, by, reported, pictures }],
 *   groups: [{ item, alarms: [{ id, name }], path: from event-path.js, events: [{ key, type, name, zoneId, zone, armed, level, why, alarms: [ids], also, note, at, until, pictures }] }],
 *     what belongs together: a detection report, or detections that no alarm reported (alarms: [])
 *   changes: [{ name, on, at, by }], offline: [{ name, zones, from, to }], off: [{ from, to }]: when Overwatch itself was not running }
 * A picture is { name, at, bytes, file, media_id, content_type, small, around }.
 * Returns { title, when, short, line, more, look: what to look at first, each with the id of its block and of its row, and its item in "To check", blocks: for the email, rows: one for each visit, for the PDF
 * and the History, with `section` on the first one of each day }. */
function summaryContent(summary, { timeZone = "UTC", locale = "en" } = {}) {
  const format = opts => { const f = new Intl.DateTimeFormat(locale, { timeZone, ...opts }); return ms => f.format(ms).replace(/\u202f/g, " "); };
  const short = format({ hour: "numeric", minute: "2-digit" }), time = format({ hour: "numeric", minute: "2-digit", second: "2-digit" }), day = format({ weekday: "long", day: "numeric", month: "long" });
  const lasted = ms => { const min = Math.round(ms / 60000); return min < 1 ? "less than a minute" : min < 120 ? `${min} min` : `${Math.round(min / 60)} hours`; };
  const captioned = p => ({ ...p, caption: `${time(p.at)}, ${p.name}${p.around ? " (nearby)" : ""}` });
  const span = (from, to) => (to && short(to) !== short(from) ? `${short(from)} to ${short(to)}` : short(from));

  // Alarms that were triggered.
  let n = 0;
  const alarms = summary.triggered.map(a => {
    const kind = KINDS[a.kind]?.word, head = kind ? `${B.seenWord(a.kind)}${a.zone ? ` in ${Z(a.zone)}` : ""} triggered the ${a.title}` : `${a.title} triggered`;
    return {
      at: a.at, item: a.item, what: "alarm", types: a.kind ? [a.kind] : [], zones: a.zone ? [a.zone] : [], level: "alarm", mark: LEVELS.alarm, time: span(a.at, a.ended), head, pictures: (a.pictures || (a.picture ? [a.picture] : [])).map(p => ({ ...captioned(p), cid: `alarm${++n}@overwatch` })),
      sub: [
        kind ? `Why: the zone was on, and ${kind} is set to Trigger this alarm` : a.what, a.times > 1 && `Triggered ${a.times} times`, a.way.length && `Someone came through ${list(a.way)}`,
        `${a.ended ? `Lasted ${lasted(a.ended - a.at)}` : "Still triggered"}. ${a.disarmed ? `Disarmed at ${short(a.disarmed)}${a.by ? ` ${a.by}` : ""}` : "Not disarmed"}`, a.reported && "The full report was sent then",
      ].filter(Boolean),
    };
  });

  // Everything else, as visits. A detection from before its severity was kept counts as ordinary here: a day of those would hide the rest.
  const groupOf = new Map(summary.groups.flatMap((g, i) => g.events.map(e => [e.key, i]))), names = new Map(summary.groups.flatMap(g => (g.alarms || []).map(a => [a.id, a.name])));
  const events = summary.groups.flatMap(g => g.events).map(e => ({ ...e, level: e.level || "ordinary" }));
  const visits = events.length ? visitsIn({ events, pictures: Object.fromEntries(events.map(e => [e.key, e.pictures])), notes: events.some(e => typeof e.note === "string") ? Object.fromEntries(events.map(e => [e.key, e.note || ""])) : null }, time) : [];
  const all = visits.map(({ v, events, pictures, note }) => {
    const top = highest(events), by = unique(events.flatMap(e => e.alarms || [])).map(id => names.get(id)).filter(Boolean), own = pictures.filter(p => !p.around);
    // Another camera nearby only where there is nothing better.
    const block = B.visitBlock(v, { time: short, level: top.level, mark: LEVELS[top.level], pictures: [], sub: [by.length ? `${by.length > 1 ? "Alarms" : "Alarm"}: ${by.join(", ")}` : "No alarm reports this", note] });
    return { ...block, why: top.why, type: v.items[0].type, zone: events[0].zone, last: v.until || v.at, count: v.count, groups: new Set(events.map(e => groupOf.get(e.key))), all: (own.length ? own : pictures.slice(0, 1)).map(captioned) };
  });

  // What needs checking and belongs together is one block: "Door opened and person in Garage", "Person in Drive, then Road".
  const together = [], own = key => (summary.test ? "" : `night-${summary.to}.${key}`);   // a test is not in the History
  for (const v of all.filter(v => v.level !== "ordinary")) {
    const same = together.find(t => t.some(x => [...x.groups].some(g => v.groups.has(g))));
    if (same) same.push(v); else together.push([v]);
  }
  const checks = together.map(vs => {
    const level = vs.some(v => v.level === "alarm") ? "alarm" : "check", zones = unique(vs.map(v => v.zone)).map(Z);
    const kinds = unique(vs.map(v => B.seenWord(v.type))).map((w, i) => (i ? w.toLowerCase() : w)), whys = unique(vs.map(v => v.why).filter(Boolean));
    return {
      at: vs[0].at, item: vs.flatMap(v => [...v.groups]).map(i => summary.groups[i].item).find(Boolean) || own(`s${vs[0].at}`), what: "seen", types: unique(vs.map(v => v.type)), zones: unique(vs.map(v => v.zone)), level, mark: LEVELS[level], time: span(vs[0].at, Math.max(...vs.map(v => v.last))), first: vs[0], pictures: B.pick(vs.flatMap(v => v.all)),
      head: `${list(kinds)} in ${zones.length > 3 ? some(zones, 3) : zones.join(", then ")}`,
      sub: [whys.length && `Why: ${whys.join("; ")}`, ...unique(vs.flatMap(v => v.sub))].filter(Boolean),
    };
  });

  // A camera that comes and goes is one line.
  const offline = new Map();
  for (const o of summary.offline) offline.set(o.name, [...(offline.get(o.name) || []), o]);
  const gaps = [
    ...[...offline].map(([name, times]) => {
      const total = times.reduce((ms, o) => ms + o.to - o.from, 0), whole = total >= (summary.to - summary.from) * 0.99;
      return { at: times[0].from, zones: unique(times.flatMap(o => o.zones)), head: `${name} was offline ${whole ? "all the time" : `for ${lasted(total)}${times.length > 1 ? ` in all, ${times.length} times` : ""}`}`,
        sub: [`Anyone in ${list(unique(times.flatMap(o => o.zones)))} may not have been seen then`] };
    }),
    ...summary.off.map(o => ({ at: o.from, zones: [], head: `Overwatch was not running for ${lasted(o.to - o.from)}`, sub: ["What happened then is not in this summary"] })),
  ].map((g, i) => ({ ...g, item: own(`g${i}`), what: "gap", types: [], level: "check", mark: LEVELS.check, time: short(g.at), pictures: [] }));

  const changes = [];   // alarms that changed at the same moment for the same reason are one line
  for (const c of summary.changes) {
    const same = changes.findLast(x => x.on === c.on && x.by === c.by && c.at - x.at <= SAME_MOMENT_MS);
    if (same) same.names.push(c.name); else changes.push({ ...c, names: [c.name] });
  }
  const armed = changes.map(c => {
    const state = c.on ? "armed" : "disarmed", by = c.names.length > 1 ? c.by.replace("all its zones", "all their zones") : c.by;
    return { at: c.at, state, rest: `${alarmTitle(c.names)} ${by}`, head: `${alarmTitle(c.names)} ${state} ${by}` };
  });

  // The day, the oldest first. What needs no checking is folded, from one block that matters to the next.
  const ordinary = all.filter(v => v.level === "ordinary"), matters = [...alarms, ...checks, ...gaps].sort((a, b) => a.at - b.at), blocks = [];
  matters.forEach((b, i) => { b.id = `look${i + 1}`; if (b.first) b.first.id = b.id; });
  let fold = null;
  for (const x of [...matters.map(b => ({ at: b.at, b })), ...ordinary.map(v => ({ at: v.at, v })), ...armed.map(c => ({ at: c.at, c }))].sort((a, b) => a.at - b.at)) {
    if (x.b) { fold = null; blocks.push(x.b); continue; }
    if (!fold || day(fold.at) !== day(x.at)) blocks.push(fold = { at: x.at, visits: [], changes: [] });
    if (x.v) fold.visits.push(x.v); else fold.changes.push(x.c);
  }
  let last = "";
  const newDay = r => { const d = day(r.at), section = d === last ? undefined : d; last = d; return section; };
  const shown = blocks.map(b => (b.visits ? folded(b, { short, span }) : b)).map(b => ({ ...b, section: newDay(b) }));
  last = "";
  const rows = [
    ...alarms.map(b => ({ ...b, tone: "alarm", half: true })), ...gaps.map(b => ({ ...b, tone: "look" })), ...armed.map(c => ({ ...c, tone: "", sub: [], pictures: [], time: short(c.at) })),
    ...all.map(v => ({ at: v.at, id: v.id, level: v.level, kind: v.type, tone: v.level === "ordinary" ? "" : v.level === "alarm" ? "alarm" : "look", time: short(v.at), head: v.head, pictures: v.all, half: v.level !== "ordinary", small: v.level === "ordinary",
      sub: [v.time !== short(v.at) && v.time, v.level !== "ordinary" && v.why && `Why: ${v.why}`, ...v.sub].filter(Boolean) })),
  ].sort((a, b) => a.at - b.at).map(({ sub, mark, ...r }) => ({ ...r, time: short(r.at), devices: sub.map(plain).join("\n"), section: newDay(r) }));

  const t = summary.triggered.length, k = checks.length;
  return {
    title: `${summary.test ? "Test: " : ""}Alarm Summary`, short: shortWhen(summary.from, summary.to, { timeZone, locale }), when: `${day(summary.from)}, ${short(summary.from)} to ${day(summary.to)}, ${short(summary.to)}`,
    line: `${t ? `${count(t, "alarm")} triggered` : "No alarm was triggered"}, ${k ? `${k} to check` : "nothing to check"}`, more: ordinary.length ? count(ordinary.length, "ordinary visit") : "No ordinary visits",
    reason: summaryReason({ ...summary.sent, test: summary.test, again: summary.again, at: clockText(summary.sent?.at, locale) || short(summary.to) }),
    look: matters.map(b => ({ id: b.id, item: b.item, what: b.what, types: b.types, zones: b.zones, level: b.level, at: b.at, mark: b.mark, time: short(b.at), head: b.head, text: b.sub[0] || "" })), blocks: shown, rows,
  };
}

// The ordinary visits of a while as one block: how often what was seen in each zone, and a few small pictures from different zones.
function folded({ at, visits, changes }, { short, span }) {
  const zones = new Map();
  for (const v of visits) zones.set(v.zone, [...(zones.get(v.zone) || []), v]);
  const busiest = [...zones].sort((a, b) => b[1].length - a[1].length), left = busiest.slice(MAX_ZONES);
  // Of each zone those of visits spread over the time come first.
  const each = busiest.map(([, vs]) => unique([...B.pick(vs.flatMap(v => v.all.slice(0, 1)), FEW), ...vs.flatMap(v => v.all)])).filter(ps => ps.length), pictures = [];
  for (let i = 0; pictures.length < FEW && each.some(ps => ps.length > i); i++) for (const ps of each) if (ps[i] && pictures.length < FEW) pictures.push(ps[i]);
  return {
    at, level: "ordinary", mark: visits.length ? LEVELS.ordinary : stateOf(changes[0].state), small: true, pictures: pictures.sort((a, b) => a.at - b.at),
    time: span(at, Math.max(...visits.map(v => v.last), ...changes.map(c => c.at))),
    head: visits.length ? count(visits.length, "ordinary visit") : changes.length > 1 ? "Alarms armed and disarmed" : changes[0].head,
    sub: visits.length || changes.length > 1 ? changes.map(c => `${short(c.at)}: ${c.head}`) : [],
    grid: [...busiest.slice(0, MAX_ZONES).map(([zone, vs]) => [zone, unique(vs.map(v => KINDS[v.type]?.word || "Something")).join(", "), some(unique(vs.map(v => short(v.at))), MAX_TIMES)]),
      ...(left.length ? [[`${count(left.length, "more zone")}`, count(left.reduce((sum, [, vs]) => sum + vs.length, 0), "visit"), ""]] : [])],
  };
}

// The pictures of the PDF that fit in maxBytes: those of triggered alarms, then the first of each visit, a second one of each and so on, so that
// a busy hour cannot take the room of the rest of the day. What needs checking goes before what is ordinary.
function choose(rows, maxBytes, max) {
  const kept = new Set(), left = new Set();
  let bytes = 0;
  const ranked = rows.flatMap(r => r.pictures.map((p, i) => ({ rank: r.tone === "alarm" ? -1 : i + (r.tone === "look" ? 0 : 0.5), p }))).sort((a, b) => a.rank - b.rank);
  for (const { p } of ranked) {
    if (kept.has(p.media_id) || left.has(p.media_id)) continue;
    if (kept.size >= max || bytes + p.bytes > maxBytes) { left.add(p.media_id); continue; }
    bytes += p.bytes;
    kept.add(p.media_id);
  }
  return { rows: rows.map(r => ({ ...r, pictures: r.pictures.filter(p => kept.has(p.media_id)) })), total: kept.size + left.size, count: kept.size };
}
const lookLines = look => (look.length > MAX_LOOK ? [...look.slice(0, MAX_LOOK), { time: "", head: `${look.length - MAX_LOOK} more below`, text: "" }] : look);
const NOT_SHOWN = (left, where) => `${left} more picture${left === 1 ? "" : "s"} did not fit in ${where}. ${left === 1 ? "It is" : "They are"} in the History.`;

/* review: links to "To check" in the History, { to(item): its address, "" for the page; note }, or null for none
 * pdf: { pictures: how many it has } when a PDF goes with it, { link, text } for a link to it instead (shared-reports.js),
 * "failed" when it could not be made, null for neither
 * Returns { subject, text, html, pictures, bytes }. */
function buildSummaryEmail(summary, { maxBytes = Infinity, pdf = null, review = null, ...options } = {}) {
  const c = summaryContent(summary, options), lookAt = lookLines(c.look), total = new Set(c.rows.flatMap(r => r.pictures.map(p => p.media_id))).size;
  // Too many: what matters stays, then the oldest others.
  const blocks = c.blocks.length > MAX_BLOCKS ? [...c.blocks].sort((a, b) => (a.level === "ordinary") - (b.level === "ordinary") || a.at - b.at).slice(0, MAX_BLOCKS).sort((a, b) => a.at - b.at) : c.blocks;
  const { cids, bytes } = B.fitting(blocks, { max: MAX_EMAIL_PICTURES, maxBytes });
  const files = new Map(), shown = blocks.map(b => ({ ...b, pictures: b.pictures.filter(p => cids.has(p.cid)) }));
  for (const p of shown.flatMap(b => b.pictures)) files.set(p.cid, { media_id: p.media_id, content_type: p.content_type, cid: p.cid });
  const notes = [
    blocks.length < c.blocks.length && `${c.blocks.length - blocks.length} more parts of the day are not in this email.`,
    pdf?.link && `The full report is too big to email. ${pdf.text}`,
    c.rows.length > 0 && pdf?.pictures >= 0 && `Every visit has its own line in the attached PDF${total ? `, with ${pdf.pictures >= total ? "all its pictures" : `${pdf.pictures} of ${total} pictures`}` : ""}. The History has them too.`,
    review && lookAt.length > 0 && `A line under "Look at these first" opens in the History of HA Overwatch, after signing in to Home Assistant.${review.note ? ` ${review.note}` : ""}`,
    pdf === "failed" && "The PDF copy of this summary could not be attached. The reason is in the add-on's log.",
  ].filter(Boolean).join(" ");
  const cell = (inner, more = "") => `<td valign="top" style="${FONT}border-top:1px solid #dfe3e7;padding:7px 10px 7px 0;font-size:15px;line-height:21px;color:${INK};${more}">${inner}</td>`, hrefOf = l => (review && l.item ? review.to(l.item) : blocks.some(b => l.id && b.id === l.id) ? `#${l.id}` : "");
  const to = l => (hrefOf(l) ? `<a href="${esc(hrefOf(l))}" style="color:${BLUE};text-decoration:underline">${rich(l.head)}</a>` : rich(l.head));
  const section = (title, inner) => `<tr><td style="padding:22px 24px 4px">${B.heading(title)}${inner}</td></tr>`;
  const html = B.page(c.title, [
    B.headerHtml({ title: c.title, lines: [`${c.line}.`, `${c.when}. ${c.more}.`], colour: BLUE }),
    lookAt.length && section("Look at these first", B.table(lookAt.map(l => `<tr>${cell(l.mark ? labelHtml(l.mark) : "", "width:62px;")}${cell(esc(l.time), `width:72px;color:${DARK};white-space:nowrap;`)}${cell(to(l))}</tr>`).join("")) + (review ? `<div style="${FONT}padding:14px 0 0">${linkButton(review.to(""), BLUE, "Review these in HA Overwatch")}</div>` : "")),
    shown.length && B.blocksHtml(shown, "The whole day, old to new"),
    B.footHtml([notes, reasonText(c.reason)], pdf?.link ? linkButton(pdf.link, BLUE) : ""),
  ]);
  const text = [c.title, `${c.line}.`, `${c.when}. ${c.more}.`,
    ...(lookAt.length ? ["", "Look at these first", ...lookAt.map(l => `${[l.mark?.word, l.time].filter(Boolean).join(" ")}${l.time ? ": " : ""}${plain(l.head)}`), ...(review ? [`Review these in HA Overwatch: ${review.to("")}`] : [])] : []),
    ...(shown.length ? ["", "The whole day, old to new"] : []), ...shown.flatMap(b => [...(b.section ? ["", b.section] : []), B.blockText(b)]), "", notes, pdf?.link || "", "", reasonText(c.reason)].join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { subject: `${c.title}: ${c.line}, ${c.short}`, text, html, pictures: [...files.values()], bytes };
}

// For incident-pdf.js. count: its pictures.
function summaryPdfReport(summary, { maxBytes = Infinity, max = MAX_PICTURES, ...options } = {}) {
  const c = summaryContent(summary, options), pics = choose(c.rows, maxBytes, max);
  return {
    title: c.title, summary: `${c.line}. ${c.more}.\n${c.when}`, colour: BLUE, count: pics.count, reason: c.reason, facts: pics.count < pics.total ? [["Note", NOT_SHOWN(pics.total - pics.count, "this PDF")]] : [], look: lookLines(c.look),
    rows: pics.rows.map(r => ({ ...r, pictures: r.pictures.map(p => ({ file: p.file, caption: p.caption })) })),
  };
}

module.exports = { joinEvents, summaryContent, buildSummaryEmail, summaryPdfReport };
