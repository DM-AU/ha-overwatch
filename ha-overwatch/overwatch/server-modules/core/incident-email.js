/* HA Overwatch server: turns an incident (alarm-incidents.js) into an email: subject, plain text and HTML (D-054).
 * Pure, tested by scripts/test-alarm-incidents.js. Mail programs ignore style sheets and most layout, so the HTML is
 * tables with inline styles. Names come from Home Assistant and people, so everything goes through esc(). */

const DETECTED = {
  person: "Person detected", animal: "Animal detected", vehicle: "Vehicle detected", motion: "Motion detected",
  door: "opened", window: "opened", smoke: "Smoke detected", gas: "Gas detected",
};
const OWN_MS = 10000;        // a picture taken this soon after something stands below its line
const TOGETHER_MS = 3000, ALL_MS = 10000;    // cameras in one area that detect the same thing this soon after each other are one line
const AGAIN_MS = 3000;       // a sensor (not a door) that was off for less than this: "detected again", without a line for the gap
const MAX_ROWS = 60;                          // in the email; the PDF has them all
const MAX_PICTURES = 16;                      // in the email, so that it stays readable
const MAX_ZONES = 8;
const NOTES = {
  failed: "The PDF copy of this report could not be attached. The reason is in the add-on's log.",
  no_link: "The PDF copy of this report is too big to email.",
  test_no_link: "",
  plain: "The full report, with its pictures, is in Home Assistant, which asks you to sign in.",
  test: "A report that is too big to email has a link like this one instead of the PDF. It opens Home Assistant, which asks you to sign in.",
  link: "The full report, with every picture, is too big to email. The link opens Home Assistant, which asks you to sign in.",
};
const FONT = "font-family:Arial,Helvetica,sans-serif;";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const list = names => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const unique = xs => [...new Set(xs)];

function duration(ms) {
  const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return h ? `${h} h ${m} min` : m ? `${m} min ${s % 60} s` : `${s} s`;
}

// "Night" -> "Night alarm"; "House Alarm" stays; several -> "Night and Away alarms"
function alarmTitle(names) {
  if (names.length === 1) return /\balarm$/i.test(names[0]) ? names[0] : `${names[0]} alarm`;
  return `${list(names)} alarms`;
}

/* incident: as recorded, with `by` text on armed and disarmed events, and open: [names of doors still open]
 * options: { part, test, timeZone, locale }
 * pdf: "attached", "link" (with `link`, its address), "no_link" (too big, and no address for it yet), "test_no_link" (attached, but there is no link to try), "failed", "test" (attached,
 *      and a link to try) or "plain" (a message without pictures, with a link if there is one)
 * linkNote: why there is no link, or where it does not work
 * maxBytes: how much the pictures in the email may be together
 * Returns { subject, text, html, pictures: [{ ...picture, cid }], report }. report holds everything for the PDF; the
 * email shows a selection of the pictures. */
function buildIncidentEmail(incident, { part = false, test = false, pdf = "attached", link = "", linkNote = "", maxBytes = Infinity, timeZone = "UTC", locale = "en" } = {}) {
  const format = opts => { const f = new Intl.DateTimeFormat(locale, { timeZone, ...opts }); return ms => f.format(new Date(ms)).replace(/\u202f/g, " "); };
  const clock = format({ hour: "numeric", minute: "2-digit", second: "2-digit" });
  const short = format({ hour: "numeric", minute: "2-digit" });
  const day = format({ weekday: "long", day: "numeric", month: "long" });

  const recs = Object.values(incident.alarms);
  const wentOff = recs.filter(r => r.triggered).map(r => r.name);
  const title = `${alarmTitle(wentOff.length ? wentOff : recs.map(r => r.name))} went off`;
  // Two cameras may detect at the same second: keep the order in which they were noted.
  const events = incident.events.filter(e => e.of || e.kind !== "still" || incident.pictures.some(p => p.event === e.id)).map((e, i) => [e, i]).sort((a, b) => a[0].at - b[0].at || a[1] - b[1]).map(([e]) => e);
  const detections = events.filter(e => e.kind === "detected");
  const first = detections[0];
  const what = e => ["door", "window"].includes(e.type) ? `${e.name} opened` : DETECTED[e.type] || "Something detected";
  const cause = first ? (["door", "window"].includes(first.type) ? what(first) : first.name.toLowerCase().includes(what(first).toLowerCase()) ? first.name : `${what(first)} by ${first.name}`) : "";
  const isDoor = e => ["door", "window"].includes(e.type);
  const lastClear = events.filter(e => e.kind === "cleared").at(-1);
  const zoneDisarmed = e => `${list(e.zones)} ${e.zones.length > 1 ? "were" : "was"} disarmed`;
  const disarms = events.filter(e => e.kind === "disarmed");
  const lastDisarm = disarms.at(-1);
  const started = first?.at || incident.triggeredAt || incident.started;

  const summary = [
    test ? "This is a test. Nothing was detected." : cause ? `${cause} at ${short(started)}, ${day(started)}.` : `${day(started)}, ${short(started)}.`,
    test ? "" : part ? "The alarm is still going. The full report follows when it is over."
      : lastDisarm ? `Disarmed at ${short(lastDisarm.at)}${lastDisarm.by ? ` ${lastDisarm.by}` : ""}.`
      : lastClear?.why === "zone_disarmed" ? `It ended at ${short(lastClear.at)}, when ${zoneDisarmed(lastClear)}.`
      : `It cleared by itself${lastClear ? ` at ${short(lastClear.at)}` : ""} and was not disarmed.`,
  ].filter(Boolean).join(" ");

  const sirensSeen = unique(events.filter(e => e.kind === "siren_on").map(e => e.name));
  // A siren of several alarms counts as set to sound when any of them did so.
  const planned = recs.flatMap(r => Array.isArray(r.sirens) ? r.sirens.map(name => ({ name, result: "set" })) : Object.values(r.sirens || {})).filter(s => !sirensSeen.includes(s.name));
  const sirensSet = unique(planned.filter(s => s.result === "set").map(s => s.name));
  const quiet = {};   // why -> names
  for (const s of planned) {
    if (sirensSet.includes(s.name) || (s.result === "waiting" && part) || Object.values(quiet).some(names => names.includes(s.name))) continue;
    (quiet[s.result === "waiting" ? "the alarm ended before the set delay" : s.why] ||= []).push(s.name);
  }
  const facts = [
    ["Set off by", first && !test ? first.name : ""],
    ["Partly armed", unique(recs.filter(r => r.triggered && r.disarmedZones?.length).map(r => {
      const names = r.disarmedZones, shown = names.length > MAX_ZONES ? [...names.slice(0, MAX_ZONES), `${names.length - MAX_ZONES} more`] : names;
      return `${wentOff.length > 1 ? `${r.name}: ` : ""}${list(shown)} ${names.length > 1 ? "were" : "was"} disarmed`;
    })).join(". ")],
    ["Zone", list(unique(detections.map(e => e.zone)))],
    [part ? "Going for" : "Lasted", incident.triggeredAt && !test ? duration((incident.endedAt || incident.asOf || incident.triggeredAt) - incident.triggeredAt) : ""],
    ["Sirens", [sirensSeen.length ? `${list(sirensSeen)} sounded` : "", sirensSet.length ? `${list(sirensSet)} set to sound, but did not report it` : "",
      ...Object.entries(quiet).map(([why, names]) => `${list(names)} not sounded: ${why}`)].filter(Boolean).join(". ")],
  ].filter(([, v]) => v);

  /* The timeline: one line for each thing that happened, with its own time (the owner, D-058). A line is
   * { at, head, red, soft: another zone, ids: its events }. */
  const word = e => (DETECTED[e.type] || "Something detected").replace(/ detected$/, "");
  const TAIL = { on: "detected", again: "detected again", off: "no longer detected" };
  const base = e => (/\sdetected$/i.test(e.name) ? e.name.replace(/\s+detected$/i, "") : "");   // "Garage Person"
  const place = e => (base(e).toLowerCase().endsWith(` ${word(e).toLowerCase()}`) ? base(e).slice(0, -word(e).length).trim() : e.name);
  const says = (how, of) => {
    const e = of[0];
    if (isDoor(e)) return `${e.name} ${{ on: "opened", off: "closed" }[how]}`;
    if (of.length > 1) return `${word(e)} ${TAIL[how]}: ${list(unique(of.map(place)))}`;
    return base(e) ? `${base(e)} ${TAIL[how]}` : `${word(e)} ${TAIL[how]}, ${e.name}`;
  };
  const lead = Math.max(0, ...recs.map(r => r.leadMs ?? 60000));
  const seen = [];   // { at, how, e, soft, ids }
  const became = (incident.aside || []).filter(o => o.became);
  for (const e of detections) if (!became.some(o => o.entity === e.entity && Math.abs(o.at - e.at) < 1000)) seen.push({ at: e.at, how: "on", e, ids: [e.id] });
  for (const e of events) if (e.kind === "stopped") seen.push({ at: e.at, how: "off", e, ids: [e.id] });
  for (const o of incident.aside || []) {
    if (o.at >= incident.started - lead) seen.push({ at: o.at, how: "on", e: o, soft: !o.became, ids: [o.id] });   // one that began long before only ends here
    if (o.until && !o.became) seen.push({ at: o.until, how: "off", e: o, soft: true, ids: [o.id] });
  }
  seen.sort((a, b) => a.at - b.at);
  const lastOff = {}, gone = new Set();
  for (const x of seen) {
    const id = x.e.entity || x.e.name;
    if (x.how === "off") lastOff[id] = x;
    else if (!isDoor(x.e) && x.at - lastOff[id]?.at < AGAIN_MS) { gone.add(lastOff[id]); x.how = "again"; }
  }
  // An alarm that clears says what is no longer detected, so that needs no line of its own.
  const clears = events.filter(e => e.kind === "cleared" && e.why === "nothing_detected"), noLonger = new Map();
  for (const c of clears) {
    const stops = seen.filter(x => x.how === "off" && !x.soft && !isDoor(x.e) && Math.abs(x.at - c.at) <= 1500);
    for (const x of stops) gone.add(x);
    const words = unique(stops.map(x => word(x.e).toLowerCase()));
    noLonger.set(c, words.length && !words.includes("something") ? `no ${words.join(" or ")} detected` : "nothing detected");
  }
  const lines = [];
  for (const x of seen.filter(x => !gone.has(x))) {
    const key = isDoor(x.e) ? null : [x.how, x.e.type, x.e.area || x.e.zone, !!x.soft, !!x.e.disarmed].join("/");
    const same = key && lines.findLast(l => l.key === key && x.at - l.last <= TOGETHER_MS && x.at - l.at <= ALL_MS && !l.of.some(e => (e.entity || e.name) === (x.e.entity || x.e.name)));
    if (same) { same.last = x.at; same.of.push(x.e); same.ids.push(...x.ids); }
    else lines.push({ at: x.at, last: x.at, key, how: x.how, of: [x.e], soft: x.soft, ids: [...x.ids] });
  }
  const ALARM = {
    armed: names => `${names} armed`, disarmed: names => `${names} disarmed`, siren_on: names => `${names} on`, siren_off: names => `${names} off`,
    cleared: names => `${names} cleared`,
  };
  for (const e of events) {
    if (e.kind !== "triggered" && !ALARM[e.kind]) continue;
    const why = { armed: e.by, disarmed: e.by, triggered: e.after_delay ? "entry delay ended" : "", cleared: e.why === "zone_disarmed" ? zoneDisarmed(e) : noLonger.get(e) }[e.kind] || "";
    const same = lines.findLast(l => l.kind === e.kind && l.why === why && e.at - l.at <= 1000);
    if (same) { same.names.push(e.name); same.ids.push(e.id); }
    else lines.push({ at: e.at, kind: e.kind, why, names: [e.name], red: e.kind === "triggered", ids: [e.id] });
  }
  for (const d of detections) if (d.delay_s) lines.push({ at: d.at, head: `Entry delay started, ${d.delay_s} seconds`, ids: [] });
  const ORDER = l => (l.of ? 0 : l.kind === "triggered" ? 2 : 1);
  const all = lines.sort((a, b) => a.at - b.at || ORDER(a) - ORDER(b)).map(l => ({
    at: l.at, red: l.red, soft: l.soft, ids: l.ids,
    head: l.head || (l.of ? says(l.how, l.of) + (l.soft && l.of[0].disarmed ? " (disarmed)" : "")
      : (l.kind === "triggered" ? `${alarmTitle(unique(l.names))} triggered` : ALARM[l.kind](list(unique(l.names)))) + (l.why ? ` - ${l.why}` : "")),
  }));

  // Each picture is shown once. On top: whoever set it off, rather a person than a door, and rather a sharp picture.
  const pictures = incident.pictures.map((p, i) => ({ ...p, cid: `picture${i + 1}@ha-overwatch` })).sort((a, b) => a.at - b.at);
  const BEST = ["person", "animal", "vehicle", "motion"];
  const score = p => {
    const e = detections.find(d => d.id === p.event), i = e ? BEST.indexOf(e.type) : -1;
    return (e ? (i < 0 ? 5 : i) : events.some(x => x.id === p.event) ? 4 : 10) + (p.small ? 0.5 : 0);
  };
  const main = pictures.reduce((best, p) => (!best || score(p) < score(best) ? p : best), null);

  const dropped = n => ({ head: `${n} more not shown`, ids: [] });
  if (incident.dropped) all.push(dropped(incident.dropped));
  const caption = p => `${p.name}, ${clock(p.at)}`;
  // A picture stands below what it is of, or, when it was taken before or long after that, below the last thing that had happened by then.
  const lineOfPicture = p => all.find(r => r.ids.includes(p.event) && p.at >= r.at - 500 && p.at - r.at <= OWN_MS) || all.findLast(r => r.at && r.at <= p.at + 500) || all[0];
  for (const r of all) {
    r.time = r.at ? clock(r.at) : "";
    r.pictures = pictures.filter(p => p !== main && lineOfPicture(p) === r).map(p => ({ ...p, caption: Math.abs(p.at - r.at) < 2000 ? p.name : caption(p) }));
  }

  // The email shows the start and end of a long timeline, and a selection of the pictures: the main one, then the first from
  // each camera, then each camera's second, and so on. Disarmed zones come after the others.
  const rows = all.length > MAX_ROWS ? [...all.slice(0, MAX_ROWS - 10), dropped(all.length - MAX_ROWS), ...all.slice(-10)] : all;
  const had = new Map(main ? [[main.name, 1]] : []);
  const ranked = rows.flatMap(r => (r.pictures || []).map(p => {
    const nth = had.get(p.name) || 0;
    had.set(p.name, nth + 1);
    return [nth + (r.soft ? 0.5 : 0), p];
  })).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const chosen = new Set();
  let bytes = 0;
  for (const p of [main, ...ranked]) {
    if (!p || chosen.size >= MAX_PICTURES || bytes + (p.bytes || 0) > maxBytes) continue;
    bytes += p.bytes || 0;
    chosen.add(p.cid);
  }
  const shown = pictures.filter(p => chosen.has(p.cid));
  const some = pdf !== "plain" && shown.length < pictures.length ? `This email shows ${shown.length} of ${pictures.length} pictures.` : "";
  const notes = [
    some && `${some}${["attached", "test", "test_no_link"].includes(pdf) ? " The attached PDF has them all." : ""}`,
    pdf === "plain" && !link ? "" : NOTES[pdf],
    linkNote,
  ].filter(Boolean).join(" ");

  const text = [
    title, "", summary, incident.open?.length ? `\nStill open: ${list(incident.open)}` : "", "",
    ...facts.map(([k, v]) => `${k}: ${v}`), "", "What happened:",
    ...rows.map(r => `${r.time || "..."}  ${r.head}`),
    "", notes, link, "", "Sent by HA Overwatch.",
  ].join("\n").replace(/\n{3,}/g, "\n\n");

  const picture = p => `<img src="cid:${p.cid}" width="100%" alt="${esc(p.name)} at ${esc(clock(p.at))}" style="display:block;width:100%;height:auto;border-radius:6px"><p style="${FONT}margin:6px 0 0;font-size:13px;line-height:18px;color:#555b61">${esc(p.caption || caption(p))}</p>`;
  // As wide as the email, or two beside each other when there are more than two.
  const grid = pics => {
    const half = pics.length > 2;
    const cells = pics.map(p => `<td valign="top" width="${half ? "50%" : "100%"}" style="padding:0 ${half ? "6px" : "0"} 14px 0">${picture(p)}</td>`);
    if (half && cells.length % 2) cells.push(`<td width="50%"></td>`);
    const lines = [];
    for (let i = 0; i < cells.length; i += half ? 2 : 1) lines.push(`<tr>${cells.slice(i, i + (half ? 2 : 1)).join("")}</tr>`);
    return `<tr><td colspan="2">${table(lines.join(""))}</td></tr>`;
  };
  const selected = r => (r.pictures || []).filter(p => chosen.has(p.cid));
  const lineOf = r => `<tr><td valign="top" style="${FONT}width:84px;padding:11px 0;font-size:14px;line-height:22px;color:#555b61;border-top:1px solid #e3e5e8;white-space:nowrap">${esc(r.time)}</td><td valign="top" style="${FONT}padding:11px 0 11px 12px;font-size:16px;line-height:22px;border-top:1px solid #e3e5e8;color:${r.red ? "#b3141d" : r.soft ? "#555b61" : "#17191c"};font-weight:${r.soft ? "normal" : "bold"}">${esc(r.head)}</td></tr>${selected(r).length ? grid(selected(r)) : ""}`;
  const table = inner => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${inner}</table>`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="margin:0;padding:0;background:#e4e6e9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-collapse:collapse">
<tr><td style="${FONT}background:#b3141d;color:#ffffff;padding:26px 24px"><h1 style="margin:0;font-size:28px;line-height:34px;color:#ffffff">${esc(test ? `Test: ${title}` : title)}</h1><p style="margin:8px 0 0;font-size:16px;line-height:23px;color:#ffffff">${esc(summary)}</p></td></tr>
${incident.open?.length ? `<tr><td style="${FONT}background:#fff3d1;padding:14px 24px;font-size:16px;line-height:23px;color:#3d2c00"><b>Still open when this was sent:</b> ${esc(list(incident.open))}</td></tr>` : ""}
${facts.length ? `<tr><td style="padding:18px 24px 10px">${table(facts.map(([k, v]) => `<tr><td valign="top" style="${FONT}width:104px;padding:5px 0;font-size:14px;line-height:22px;color:#555b61">${esc(k)}</td><td style="${FONT}padding:5px 0;font-size:16px;line-height:22px;color:#17191c">${esc(v)}</td></tr>`).join(""))}</td></tr>` : ""}
${notes ? `<tr><td style="${FONT}padding:6px 24px 14px;font-size:14px;line-height:21px;color:#454a50">${link ? `<a href="${esc(link)}" style="display:inline-block;margin:0 0 10px;padding:13px 22px;border-radius:6px;background:#b3141d;color:#ffffff;font-size:16px;line-height:22px;font-weight:bold;text-decoration:none">Open the full report</a><br>` : ""}${esc(notes)}</td></tr>` : ""}
${main && chosen.has(main.cid) ? `<tr><td style="padding:8px 24px 6px">${picture(main)}</td></tr>` : ""}
<tr><td style="padding:20px 24px 24px"><h2 style="${FONT}margin:0 0 10px;font-size:20px;line-height:26px;color:#17191c">What happened</h2>${table(rows.map(lineOf).join("\n"))}</td></tr>
<tr><td style="${FONT}border-top:1px solid #e3e5e8;padding:16px 24px 26px;font-size:13px;line-height:19px;color:#555b61">Sent by HA Overwatch</td></tr>
</table></body></html>`;

  const subject = `${test ? "[Test] " : ""}${title}${part ? ", still going" : ""}${test ? "" : `: ${first ? `${first.name}, ` : ""}${short(started)}`}`;
  const report = {
    title: test ? `Test: ${title}` : title, summary, facts,
    open: incident.open?.length ? `Still open when this was sent: ${list(incident.open)}` : "",
    main: main && { ...main, caption: caption(main) },
    rows: all,
  };
  return { subject, text, html, pictures: shown, report };
}

module.exports = { buildIncidentEmail };
