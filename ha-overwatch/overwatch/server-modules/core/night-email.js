/* HA Overwatch server: the overnight summary (D-095) as an email and as the content of its PDF. No I/O, tested by
 * scripts/test-night-summary.js. The look is that of the detection report. Names come from Home Assistant: esc() for all. */
const { headline } = require("./detection-email");
const { shortWhen } = require("./report-words");

const FONT = "font-family:Arial,Helvetica,sans-serif;", BLUE = "#0b3d78";
const LIVING = ["person", "animal", "vehicle"];
const MAX_PATHS = 40, MAX_STOPS = 8, MAX_EMAIL_PICTURES = 24, MAX_PICTURES = 80;
const SAME_ZONE_MS = 5 * 60000, LONGEST_MS = 30 * 60000;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const list = names => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const unique = xs => [...new Set(xs)];
const number = n => ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"][n] || String(n);

/* What belongs together: seen soon after each other in zones next to each other, or again in the same zone within five minutes.
 * near, gapMs: as for detection-visits.js. Returns [[events]], the oldest first. */
function nightEvents(events, { near, gapMs }) {
  let groups = [];
  for (const e of [...events].sort((a, b) => a.at - b.at)) {
    const fits = g => e.at - g[0].at < LONGEST_MS && g.some(x => near(x.zoneId, e.zoneId) && e.at - (x.until || x.at) <= (x.zoneId === e.zoneId ? Math.max(SAME_ZONE_MS, gapMs) : gapMs));
    const mine = groups.filter(fits);
    groups = groups.filter(g => !mine.includes(g));
    groups.push([...mine.flat(), e].sort((a, b) => a.at - b.at));
  }
  return groups.sort((a, b) => a[0].at - b[0].at);
}

/* night: { from, to, test, zones: [names of those it is about],
 *   groups: [{ events: [{ key, type, name, zoneId, zone, at, until, pictures: [{ name, at, bytes, file, media_id, content_type, small }] }], path: from event-path.js }],
 *   alarms: [{ at, title, what, way: [zones before it], disarmed: ms or null, by, reported, entity, seen: when that detected something }],
 *   offline: [{ name, zones, from, to }], off: [{ from, to }]: when Overwatch itself was not running }
 * Returns everything both show: { title, when, summary, look: [{ time, head, text }], hours: [{ label, count }], quiet: [zones],
 *   paths: [{ times, title, note, alarm, stops: [{ n, zone, time, picture }] }], more } */
function nightContent(night, { timeZone = "UTC", locale = "en" } = {}) {
  const format = opts => { const f = new Intl.DateTimeFormat(locale, { timeZone, ...opts }); return ms => f.format(ms).replace(/\u202f/g, " "); };
  const time = format({ hour: "numeric", minute: "2-digit" }), day = format({ weekday: "long", day: "numeric", month: "long" }), whole = format({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const span = (from, to) => (time(from) === time(to) ? time(from) : `${time(from)} to ${time(to)}`);
  const alarmOf = g => night.alarms.find(a => g.events.some(e => e.entity === a.entity && Math.abs(e.at - a.seen) < 5000));

  const look = [
    ...night.alarms.map(a => ({ at: a.at, time: time(a.at), head: `${a.title} was triggered`, text: [
      `${a.what}.`, a.way.length && `Someone came through ${list(a.way)}.`, a.disarmed ? `It was disarmed at ${time(a.disarmed)}${a.by ? ` ${a.by}` : ""}.` : "It was not disarmed.", a.reported && "The full alarm report was sent then.",
    ].filter(Boolean).join(" ") })),
    ...night.offline.map(o => {
      const min = Math.max(1, Math.round((o.to - o.from) / 60000)), all = o.from <= night.from + 60000 && o.to >= night.to - 60000;
      return { at: o.from, time: all ? "All night" : span(o.from, o.to), head: `${o.name} was offline`, text: `Anyone in ${list(o.zones)} may not have been seen ${all ? "all night" : `in ${min === 1 ? "that minute" : min < 120 ? `those ${min} minutes` : `those ${Math.round(min / 60)} hours`}`}.` };
    }),
    ...night.off.map(o => ({ at: o.from, time: span(o.from, o.to), head: "Overwatch was not running", text: "What happened then is not in this summary." })),
  ].sort((a, b) => a.at - b.at);

  // By the hour, on the clock of the house.
  const minutes = Number(new Intl.DateTimeFormat("en", { timeZone, minute: "numeric" }).format(night.from)), hours = [], label = format({ hour: "numeric" });
  for (let t = night.from - minutes * 60000 - night.from % 60000; t < night.to; t += 3600000) hours.push({ label: label(t), count: night.groups.filter(g => g.events[0].at >= t && g.events[0].at < t + 3600000).length });

  // The same way more than once is shown once.
  const paths = new Map();
  for (const g of night.groups) {
    const alarm = alarmOf(g), title = headline(g.events, g.path), key = alarm || g.path.two ? g.events[0].key : title, had = paths.get(key), start = g.events[0].at, count = g.events.filter(e => e.pictures.length).length;
    const one = had || { at: start, times: [], alarm: !!alarm, title, best: null, most: -1 };
    one.times.push(time(start));
    if (count > one.most) { one.best = g; one.most = count; }
    paths.set(key, one);
  }
  const all = [...paths.values()], shown = all.slice(0, MAX_PATHS).map(p => {
    const { path, events } = p.best, tracks = path.tracks.length ? path.tracks : [[{ zoneId: events[0].zoneId, zone: events[0].zone, at: events[0].at, keys: events.map(e => e.key) }]];
    const stops = tracks.flat().slice(0, MAX_STOPS).map((s, i) => {
      const own = events.filter(e => s.keys.includes(e.key)).flatMap(e => e.pictures.map(picture => ({ e, picture })));
      const best = own.sort((a, b) => LIVING.includes(b.e.type) - LIVING.includes(a.e.type) || !!a.picture.small - !!b.picture.small || a.picture.at - b.picture.at)[0];
      return { n: i + 1, zone: s.zone, time: time(s.at), picture: best?.picture || null };
    });
    const two = path.two && path.tracks.length > 1;
    const note = [p.alarm && "This triggered an alarm.", two && `Probably two people. ${path.tracks.map((t, i) => `${i ? "Another" : "One"}: ${list(t.map(s => s.zone))}`).join(". ")}.`,
      p.times.length > 1 && `At ${p.times.length > 12 ? `${p.times.slice(0, 12).join(", ")} and ${p.times.length - 12} more` : list(p.times)}.${stops.some(s => s.picture) ? " The pictures are of one of them." : ""}`].filter(Boolean).join(" ");
    return { time: p.times.length > 1 ? `${p.times.length} times` : p.times[0], title: p.title, note, alarm: p.alarm, stops };
  });

  const n = night.groups.length, set = night.groups.filter(alarmOf).length, kinds = unique(night.groups.flatMap(g => g.events.map(e => e.type))).filter(t => LIVING.includes(t)).map(t => ({ person: "people", animal: "animals", vehicle: "vehicles" })[t]);
  const summary = [
    night.test ? "This is a test with the last hour." : "",
    !n ? "Nothing was seen." : `There ${n === 1 ? "was one event" : `were ${n} events`}${kinds.length ? `, with ${list(kinds)}` : ""}.${set ? ` ${number(set)} of them triggered an alarm.` : " None of them triggered an alarm."}`,
    look.length ? `${number(look.length)} ${look.length === 1 ? "thing needs" : "things need"} a look.` : "",
  ].filter(Boolean).join(" ");
  const seen = new Set(night.groups.flatMap(g => g.events.map(e => e.zone)));
  return {
    title: `${night.test ? "Test: " : ""}Overnight Summary`, when: `${day(night.from)}, ${time(night.from)} to ${whole(night.to)}, ${time(night.to)}`, short: shortWhen(night.from, night.to, { timeZone, locale }),
    summary, look, hours, quiet: night.zones.filter(z => !seen.has(z)), paths: shown, more: all.length - shown.length,
    note: "What belongs together was worked out from the times and from which zones are next to each other. That does not prove it was one person.",
  };
}

// The pictures that fit in maxBytes: the first of every path before the second of any.
function choose(paths, maxBytes, max) {
  const chosen = new Map();   // picture -> cid
  let bytes = 0, total = 0;
  const ranked = paths.flatMap(p => p.stops.filter(s => s.picture).map((s, i) => ({ rank: p.alarm ? -1 : i, picture: s.picture }))).sort((a, b) => a.rank - b.rank);
  const files = new Set();
  for (const { picture } of ranked) {
    if (files.has(picture.media_id)) { chosen.set(picture, null); continue; }
    total++;
    if (files.size >= max || bytes + picture.bytes > maxBytes) continue;
    bytes += picture.bytes;
    files.add(picture.media_id);
    chosen.set(picture, `night${files.size}@overwatch`);
  }
  const cidOf = p => chosen.get(p) || [...chosen].find(([q, cid]) => cid && q.media_id === p.media_id)?.[1];
  return { cidOf, total, count: files.size, bytes, list: [...chosen].filter(([, cid]) => cid).map(([p, cid]) => ({ media_id: p.media_id, content_type: p.content_type, cid })) };
}

/* pdf: { pictures: how many it has } when a PDF goes with it, "failed" when it could not be made, null for neither
 * Returns { subject, text, html, pictures, bytes }. */
function buildNightEmail(night, { maxBytes = Infinity, pdf = null, ...options } = {}) {
  const c = nightContent(night, options), pics = choose(c.paths, maxBytes, MAX_EMAIL_PICTURES);
  const notes = [c.more && `${c.more} more events are not shown.`, c.paths.length && c.note, pics.count < pics.total && `This email shows ${pics.count} of ${pics.total} pictures.${pdf?.pictures > pics.count ? " The attached PDF has more." : ""}`,
    pdf === "failed" && "The PDF copy of this summary could not be attached. The reason is in the add-on's log."].filter(Boolean).join(" ");
  const table = inner => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${inner}</table>`, words = (size, colour, more = "") => `style="${FONT}font-size:${size}px;line-height:${Math.round(size * 1.4)}px;color:${colour};${more}"`;
  const section = (title, inner) => `<tr><td style="padding:18px 24px 4px"><h2 style="${FONT}margin:0 0 10px;font-size:20px;line-height:26px;color:#17191c">${title}</h2>${inner}</td></tr>`;
  const most = Math.max(1, ...c.hours.map(h => h.count));
  const bars = `<tr>${c.hours.map(h => `<td valign="bottom" align="center" height="92" ${words(12, "#17191c", "padding:0 2px")}>${h.count || ""}<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td bgcolor="${h.count ? BLUE : "#d5d8dc"}" height="${h.count ? Math.round(70 * h.count / most) : 2}" style="height:${h.count ? Math.round(70 * h.count / most) : 2}px;font-size:0;line-height:0">&nbsp;</td></tr></table></td>`).join("")}</tr><tr>${c.hours.map(h => `<td align="center" ${words(11, "#555b61", "padding:4px 0")}>${esc(h.label)}</td>`).join("")}</tr>`;
  const strip = p => {
    const some = p.stops.filter(s => s.picture && pics.cidOf(s.picture)), rows = [];
    for (let i = 0; i < some.length; i += 3) rows.push(some.slice(i, i + 3));
    return rows.map(r => `<tr>${[0, 1, 2].map(i => (r[i] ? `<td valign="top" width="33%" ${words(12, "#454a50", "padding:0 6px 10px 0")}><img src="cid:${pics.cidOf(r[i].picture)}" alt="${esc(r[i].zone)}" width="190" style="display:block;width:100%;height:auto;border:0">${esc(r[i].time)}, ${esc(r[i].zone)}</td>` : '<td width="33%"></td>')).join("")}</tr>`).join("");
  };
  const path = p => `<tr><td ${words(16, "#17191c", `border-left:4px solid ${p.alarm ? "#b3141d" : BLUE};background:${p.alarm ? "#f7cfd1" : "#eaf1f8"};padding:9px 12px`)} bgcolor="${p.alarm ? "#f7cfd1" : "#eaf1f8"}"><b>${esc(p.time)}</b> ${esc(p.title)}${p.note ? `<br><span ${words(14, "#454a50")}>${esc(p.note)}</span>` : ""}</td></tr><tr><td style="padding:6px 0 6px">${strip(p) ? table(strip(p)) : ""}</td></tr>`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.title)}</title></head><body style="margin:0;padding:0;background:#e4e6e9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-collapse:collapse">
<tr><td bgcolor="${BLUE}" style="${FONT}background:${BLUE};color:#ffffff;padding:26px 24px"><h1 style="margin:0;font-size:26px;line-height:32px;color:#ffffff">${esc(c.title)}</h1><p style="margin:8px 0 0;font-size:16px;line-height:23px;color:#ffffff">${esc(c.when)}</p></td></tr>
<tr><td ${words(18, "#17191c", "padding:18px 24px 4px")}>${esc(c.summary)}</td></tr>
${c.look.length ? section("Needs a look", table(c.look.map(l => `<tr><td bgcolor="#fff3d1" ${words(16, "#17191c", "border-left:4px solid #d9a21b;background:#fff3d1;padding:9px 12px")}><b>${esc(l.time)}</b> ${esc(l.head)}<br><span ${words(14, "#454a50")}>${esc(l.text)}</span></td></tr><tr><td style="height:4px;font-size:0;line-height:0"></td></tr>`).join(""))) : ""}
${night.groups.length ? section("When it happened", `<p ${words(14, "#454a50", "margin:0 0 8px")}>Events that began in each hour</p>${table(bars)}`) : ""}
${c.quiet.length ? section("Zones with nothing seen", `<p ${words(16, "#17191c", "margin:0")}>${esc(list(c.quiet))}</p>`) : ""}
${c.paths.length ? section("Paths", table(c.paths.map(path).join("\n"))) : ""}
${notes ? `<tr><td ${words(14, "#454a50", "padding:4px 24px 10px")}>${esc(notes)}</td></tr>` : ""}
<tr><td style="${FONT}border-top:1px solid #e3e5e8;padding:16px 24px 26px;font-size:13px;line-height:19px;color:#555b61">Sent by HA Overwatch. The times, the zones and who gets it are under Joined reports, in the alarm editor.</td></tr>
</table></body></html>`;
  const text = [c.title, c.when, "", c.summary, ...(c.look.length ? ["", "Needs a look:", ...c.look.map(l => `${l.time}  ${l.head}. ${l.text}`)] : []), ...(c.quiet.length ? ["", `Zones with nothing seen: ${list(c.quiet)}`] : []),
    ...(c.paths.length ? ["", "Paths:", ...c.paths.map(p => `${p.time}  ${p.title}.${p.note ? ` ${p.note}` : ""}`)] : []), "", notes].join("\n").trim();
  return { subject: `${c.title}, ${c.short}`, text, html, pictures: pics.list, bytes: pics.bytes };
}

// For incident-pdf.js, which draws `night` with night-pdf.js. count: its pictures.
function nightPdfReport(night, { maxBytes = Infinity, ...options } = {}) {
  const c = nightContent(night, options), pics = choose(c.paths, maxBytes, MAX_PICTURES);
  const paths = c.paths.map(p => ({ ...p, stops: p.stops.map(s => ({ ...s, picture: s.picture && pics.cidOf(s.picture) ? { ...s.picture, caption: `${s.time}, ${s.zone}` } : null })) }));
  return { title: c.title, summary: c.when, colour: BLUE, facts: [], rows: [], count: pics.count, night: { ...c, paths } };
}

module.exports = { nightEvents, nightContent, buildNightEmail, nightPdfReport };
