/* HA Overwatch server: turns an incident (alarm-incidents.js) into an email: subject, plain text and HTML (D-054).
 * Pure, tested by scripts/test-alarm-incidents.js. Mail programs ignore style sheets and most layout, so the HTML is
 * tables with inline styles. Names come from Home Assistant and people, so everything goes through esc(). */

const { pathStops } = require("./event-path");
const { incidentReason, reasonText, reasonHtml } = require("./report-reason");
const { KINDS, zoneWord, labelOf, labelHtml, shortWhen } = require("./report-words");

const DETECTED = {
  person: "Person detected", animal: "Animal detected", vehicle: "Vehicle detected", motion: "Motion detected",
  door: "Door opened", window: "Window opened", smoke: "Smoke detected", gas: "Gas detected", sound: "Sound detected",
};
const OWN_MS = 5000;         // a picture taken this soon after something stands below its line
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
  shared: "The full report, with every picture, is too big to email.",
};
const PATH_NOTE = "The path is worked out from the times and from which zones are next to each other. That suggests one person, but does not prove it.";
const PATHS_NOTE = "The paths are worked out from the times and from which zones are next to each other. Two people is a guess, because someone was seen in two places at once.";
const FONT = "font-family:Arial,Helvetica,sans-serif;";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const list = names => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const linkButton = (link, colour = "#b3141d") => `<a href="${esc(link)}" style="display:inline-block;margin:0 0 10px;padding:13px 22px;border-radius:6px;background:${colour};color:#ffffff;font-size:16px;line-height:22px;font-weight:bold;text-decoration:none">Open the full report</a><br>`;
const perLine = (count, small) => (small ? 4 : count > 2 ? 2 : 1);   // pictures beside each other
const unique = xs => [...new Set(xs)];

// Zone names stand out everywhere. Z() marks one in a text, plain() takes the marks out again, and the PDF reads them too.
const Z = name => `\u0001${String(name ?? "").replace(/[\u0001\u0002]/g, "")}\u0002`;
const plain = s => String(s ?? "").replace(/[\u0001\u0002]/g, "");
const ZONE = "#0b3d78";
const rich = (s, colour = ZONE) => esc(s).replace(/\u0001/g, `<b style="color:${colour}">`).replace(/\u0002/g, "</b>");

/* What a line is, as a colour behind it and a bar in front of it. The words say it too, for a print without colours.
 * "alarm": triggered; "bad" and "good" in an armed zone; "bad_soft" and "good_soft" in another; "seen": no alarm (detection-email.js); "look": something to check (summary-email.js). */
const TONES = {
  alarm: { back: "#f7cfd1", bar: "#b3141d" }, bad: { back: "#fbe3e4", bar: "#d9666c" }, bad_soft: { back: "#fef6f6", bar: "#eeb4b7" },
  good: { back: "#dff2e4", bar: "#2e7d46" }, good_soft: { back: "#f4fbf6", bar: "#a5d3b2" },
  seen: { back: "#eaf1f8", bar: ZONE }, look: { back: "#fff3d1", bar: "#d9a21b" },
};

function duration(ms) {
  const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return h ? `${h} h ${m} min` : m ? `${m} min ${s % 60} s` : `${s} s`;
}

// "Night" -> "Night alarm"; "House Alarm" stays; several -> "Night and Away alarms"
function alarmTitle(names) {
  if (names.length === 1) return /\balarm$/i.test(names[0]) ? names[0] : `${names[0]} alarm`;
  return `${list(names)} alarms`;
}

// For a list: { title: "Night alarm", what: "Person detected in Back Yard" }.
function incidentHeadline(incident) {
  const first = incident.events.filter(e => e.kind === "detected").sort((a, b) => a.at - b.at)[0];
  return {
    title: alarmTitle(Object.values(incident.alarms).filter(r => r.triggered).map(r => r.name)),
    what: first ? `${DETECTED[first.type] || "Something detected"}${first.zone ? ` in ${first.zone}` : ""}` : "",
  };
}

/* incident: as recorded, with `by` text on armed and disarmed events, and open: [names of doors still open]
 * options: { part, test, timeZone, locale }
 * pdf: "attached", "link" (with `link`, its address), "no_link" (too big, and no address for it yet), "test_no_link" (attached, but there is no link to try), "failed", "test" (attached,
 *      and a link to try), "shared" (too big, with a link that needs no sign-in) or "plain" (a message without pictures, with a link if there is one)
 * linkNote: why there is no link, or where it does not work
 * maxBytes: how much the pictures in the email may be together
 * Returns { subject, text, html, pictures: [{ ...picture, cid }], report }. report holds everything for the PDF; the
 * email shows a selection of the pictures. */
function buildIncidentEmail(incident, { part = false, test = false, pdf = "attached", link = "", linkNote = "", maxBytes = Infinity, timeZone = "UTC", locale = "en" } = {}) {
  const format = opts => { const f = new Intl.DateTimeFormat(locale, { timeZone, ...opts }); return ms => f.format(new Date(ms)).replace(/\u202f/g, " "); };
  const clock = format({ hour: "numeric", minute: "2-digit", second: "2-digit" });
  const short = format({ hour: "numeric", minute: "2-digit" });
  const day = format({ weekday: "long", day: "numeric", month: "long" });

  const date = format({ weekday: "long", day: "numeric", month: "long", year: "numeric" });

  const recs = Object.values(incident.alarms);
  const wentOff = recs.filter(r => r.triggered).map(r => r.name);
  const title = `Alarm Report: ${list(wentOff.length ? wentOff : recs.map(r => r.name))}`;
  // Two cameras may detect at the same second: keep the order in which they were noted.
  const reason = pdf === "plain" ? null : incidentReason(wentOff.length ? wentOff : recs.map(r => r.name), { test, part, again: incident.again });
  const events = incident.events.filter(e => e.of || !["still", "around"].includes(e.kind) || incident.pictures.some(p => p.event === e.id)).map((e, i) => [e, i]).sort((a, b) => a[0].at - b[0].at || a[1] - b[1]).map(([e]) => e);
  const detections = events.filter(e => e.kind === "detected");
  const first = detections[0];
  const where = e => list(String(e.zone || "").split(", ").filter(Boolean).map(Z));
  const what = e => `${DETECTED[e.type] || "Something detected"}${e.zone ? ` in ${where(e)}` : ""}`;
  const isDoor = e => ["door", "window"].includes(e.type);
  const lastClear = events.filter(e => e.kind === "cleared").at(-1);
  const zoneDisarmed = e => `${list(e.zones.map(Z))} ${e.zones.length > 1 ? "were" : "was"} turned off`;
  const disarms = events.filter(e => e.kind === "disarmed");
  const lastDisarm = disarms.at(-1);
  const started = first?.at || incident.triggeredAt || incident.started;

  const summary = [
    test ? "This is a test. Nothing was detected." : `${first ? what(first) : "Alarm triggered"} at ${short(started)}, ${day(started)}.`,
    test ? "" : part ? "The alarm is still Triggered. A full report follows when it ends."
      : lastDisarm ? `The alarm was disarmed at ${short(lastDisarm.at)}${lastDisarm.by ? ` ${lastDisarm.by}` : ""}.`
      : lastClear?.why === "zone_disarmed" ? `The alarm ended at ${short(lastClear.at)}, when ${zoneDisarmed(lastClear)}.`
      : `The alarm cleared${lastClear ? ` at ${short(lastClear.at)}` : ""} and was not disarmed.`,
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
  const triggered = recs.filter(r => r.triggered);
  const facts = [
    ["Zone", list(unique(detections.flatMap(e => String(e.zone || "").split(", "))).filter(Boolean).map(Z))],
    ["Triggered by", first && !test ? first.name : ""],
    ["Time", test ? "" : `${clock(started)}, ${date(started)}`],
    ["Alarm status", test ? "" : unique(triggered.map(r => {
      const names = (r.disarmedZones || []).map(Z), shown = names.length > MAX_ZONES ? [...names.slice(0, MAX_ZONES), `${names.length - MAX_ZONES} more`] : names;
      return `${triggered.length > 1 ? `${r.name}: ` : ""}${names.length ? `Partial, with ${list(shown)} off` : "Armed"}`;
    })).join(". ")],
    [part ? "Triggered for" : "Duration", incident.triggeredAt && !test ? duration((incident.endedAt || incident.asOf || incident.triggeredAt) - incident.triggeredAt) : ""],
    ["Sirens", [sirensSeen.length ? `${list(sirensSeen)} sounded` : "", sirensSet.length ? `${list(sirensSet)} activated, not confirmed` : "",
      ...Object.entries(quiet).map(([why, names]) => `${list(names)} not sounded: ${why}`)].filter(Boolean).join(". ")],
  ].filter(([, v]) => v);

  /* The timeline: one line for each thing that happened, with its own time (the owner, D-058). A line is
   * { at, head, devices, tone, soft: another zone, ids: its events }. */
  const word = e => (DETECTED[e.type] || "Something detected").replace(/ detected$/, "");
  const device = e => String(e.name || "").replace(/(\S)\s+detected$/i, "$1");
  const says = (l, status) => {
    const e = l.of[0], zones = ` in ${list(l.zones.map(Z))} (${status})`;
    if (isDoor(e)) return `${e.type === "window" ? "Window" : "Door"} ${{ on: "opened", off: "closed" }[l.how]}${zones}`;
    return `${word(e)} ${{ on: "detected", again: "detected again", off: "cleared" }[l.how]}${zones}`;
  };
  const lead = Math.max(0, ...recs.map(r => r.leadMs ?? 60000));
  const seen = [];   // { at, how, e, soft, ids }
  const became = (incident.aside || []).filter(o => o.became);
  for (const e of detections) if (!became.some(o => o.entity === e.entity && Math.abs(o.at - e.at) < 1000)) seen.push({ at: e.at, how: "on", e, ids: [e.id] });
  for (const e of events) if (e.kind === "stopped") seen.push({ at: e.at, how: "off", e, ids: [e.id] });
  for (const o of incident.aside || []) {
    if (o.walk || o.at >= incident.started - lead) seen.push({ at: o.at, how: "on", e: o, soft: !o.became, ids: [o.id] });   // one that began long before only ends here, unless it was on the way to the alarm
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
    armed: names => `${alarmTitle(names)} armed`, disarmed: names => `${alarmTitle(names)} disarmed`, triggered: names => `${alarmTitle(names)} triggered`,
    cleared: names => `${alarmTitle(names)} cleared`, siren_on: names => `${list(names)} sounding`, siren_off: names => `${list(names)} silent`,
  };
  const ALARM_TONE = { triggered: "alarm", cleared: "good", siren_on: "bad", siren_off: "good" };
  for (const e of events) {
    if (!ALARM[e.kind]) continue;
    const why = { armed: e.by, disarmed: e.by, triggered: e.after_delay ? "entry delay ended" : "", cleared: e.why === "zone_disarmed" ? zoneDisarmed(e) : noLonger.get(e) }[e.kind] || "";
    const same = lines.findLast(l => l.kind === e.kind && l.why === why && e.at - l.at <= 1000);
    if (same) { same.names.push(e.name); same.ids.push(e.id); }
    else lines.push({ at: e.at, kind: e.kind, why, names: [e.name], ids: [e.id] });
  }
  for (const c of incident.changes || []) {   // other alarms, because of something in this incident
    const kind = c.on ? "armed" : "disarmed", same = lines.findLast(l => l.kind === kind && l.why === c.by && Math.abs(c.at - l.at) <= 1000);
    if (same) same.names.push(c.name); else lines.push({ at: c.at, kind, why: c.by, names: [c.name], ids: [] });
  }
  for (const d of detections) if (d.delay_s) lines.push({ at: d.at, head: `Entry delay started, ${d.delay_s} seconds`, ids: [] });
  for (const e of events) if (e.kind === "around") lines.push({ at: e.at, kind: e.kind, head: "Other cameras at the time", around: true, ids: [e.id] });
  const ORDER = l => (l.of ? 0 : l.kind === "triggered" ? 2 : l.around ? 3 : 1);
  const zonesIn = of => unique(of.flatMap(e => String(e.zone || "").split(", ")).filter(Boolean));
  const all = lines.sort((a, b) => a.at - b.at || ORDER(a) - ORDER(b)).map(l => {
    if (l.of) l.zones = zonesIn(l.of);
    return {
      at: l.at, kind: l.of && KINDS[l.of[0].type] ? l.of[0].type : "", soft: l.soft, ids: l.ids, small: !!l.around,
      tone: l.of ? `${l.how === "off" ? "good" : "bad"}${l.soft ? "_soft" : ""}` : ALARM_TONE[l.kind] || "",
      head: l.head || (l.of ? says(l, zoneWord(!(l.soft && l.of[0].disarmed))) : ALARM[l.kind](unique(l.names)) + (l.why ? ` - ${l.why}` : "")),
      ...(["armed", "disarmed"].includes(l.kind) ? { state: l.kind, rest: `${alarmTitle(unique(l.names))}${l.why ? ` ${l.why}` : ""}` } : {}),
      devices: l.of ? unique(l.of.map(device)).join("\n") : "",
    };
  });

  // On top, and in the timeline as well: whoever set it off, rather a person than a door, and rather a sharp picture.
  // Another camera's small picture is left out when it gave a sharp one too.
  const ofOthers = new Set(events.filter(e => e.kind === "around").map(e => e.id));
  const pictures = incident.pictures.filter(p => !(p.small && ofOthers.has(p.event) && incident.pictures.some(x => x.event === p.event && x.entity_id === p.entity_id && !x.small))).map((p, i) => ({ ...p, cid: `picture${i + 1}@ha-overwatch` })).sort((a, b) => a.at - b.at);
  const BEST = ["person", "animal", "vehicle", "motion"];
  const score = p => {
    const e = detections.find(d => d.id === p.event), i = e ? BEST.indexOf(e.type) : -1;
    if (ofOthers.has(p.event)) return 9;
    return (e ? (i < 0 ? 5 : i) : events.some(x => x.id === p.event) ? 4 : 10) + (p.small ? 0.5 : 0);
  };
  const main = pictures.reduce((best, p) => (!best || score(p) < score(best) ? p : best), null);

  // The way to the alarm: a picture of each stop before it, which the timeline has as well.
  const stops = pathStops(incident.walk?.path).map((s, i) => {
    const ids = (incident.aside || []).filter(o => s.keys.includes(o.walk)).map(o => o.id), own = pictures.filter(p => p !== main && ids.includes(p.event));
    const picture = i < incident.walk.alarm && (own.find(p => !p.small) || own[0]);
    return { ...s, time: clock(s.at), alarm: i === incident.walk.alarm, before: i < incident.walk.alarm, picture: picture ? { ...picture, caption: `${s.n}. ${s.zone}, ${clock(picture.at)}` } : null };
  });
  if (stops.length) facts.push(["Path", `${list(stops.filter(s => s.before).map(s => Z(s.zone)))}, then ${Z(stops[incident.walk.alarm].zone)}, where it was triggered`]);

  const dropped = n => ({ tone: "", devices: "", head: `${n} more not shown`, ids: [] });
  if (incident.dropped) all.push(dropped(incident.dropped));
  const caption = p => `${p.name}, ${clock(p.at)}`;
  // A picture stands below what it is of. One from before that, or from long after it, has a line of its own, so that the
  // times stay in order and it is never taken for another zone's.
  const zoneOfEvent = id => String([...events, ...(incident.aside || [])].find(e => e.id === id)?.zone || "").split(", ")[0];
  const shownAt = new Map();
  for (const p of pictures) {
    if (test && p === main) continue;
    let r = all.find(r => r.ids.includes(p.event) && (r.small || (p.at >= r.at - 500 && p.at - r.at <= OWN_MS)));
    if (!r) {
      const zone = zoneOfEvent(p.event);
      r = all.find(r => r.only === zone && p.at - r.at <= TOGETHER_MS);
      if (!r) {
        r = { at: p.at, only: zone, soft: String(p.event).startsWith("a"), ids: [], tone: "", devices: "", head: zone ? `Camera picture of ${Z(zone)}` : "Camera picture" };
        const next = all.findIndex(x => !x.at || x.at > p.at);
        all.splice(next < 0 ? all.length : next, 0, r);
      }
    }
    shownAt.set(p, r);
  }
  for (const r of all) {
    r.time = r.at ? clock(r.at) : "";
    r.pictures = pictures.filter(p => shownAt.get(p) === r).map(p => ({ ...p, caption: Math.abs(p.at - r.at) < 2000 ? p.name : caption(p) }));
  }

  // The email shows the start and end of a long timeline, and a selection of the pictures: the main one, then the first from
  // each camera, then each camera's second, and so on. Disarmed zones come after the others.
  const rows = all.length > MAX_ROWS ? [...all.slice(0, MAX_ROWS - 10), dropped(all.length - MAX_ROWS), ...all.slice(-10)] : all;
  const had = new Map(main ? [[main.name, 1]] : []);
  const ranked = rows.flatMap(r => (r.pictures || []).filter(p => p.cid !== main?.cid).map(p => {
    const nth = had.get(p.name) || 0;
    had.set(p.name, nth + 1);
    return [nth + (r.soft || r.small ? 0.5 : 0), p];
  })).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const chosen = new Set();
  let bytes = 0;
  for (const p of [main, ...stops.map(s => s.picture), ...ranked]) {
    if (!p || chosen.size >= MAX_PICTURES || bytes + (p.bytes || 0) > maxBytes) continue;
    bytes += p.bytes || 0;
    chosen.add(p.cid);
  }
  const shown = pictures.filter(p => chosen.has(p.cid));
  const some = pdf !== "plain" && shown.length < pictures.length ? `This email shows ${shown.length} of ${pictures.length} pictures.` : "";
  const notes = [
    stops.length && PATH_NOTE,
    some && `${some}${["attached", "test", "test_no_link"].includes(pdf) ? " The attached PDF has them all." : ""}`,
    pdf === "plain" && !link ? "" : NOTES[pdf],
    linkNote,
  ].filter(Boolean).join(" ");

  const text = [
    title, "", plain(summary), incident.open?.length ? `\nStill open: ${list(incident.open)}` : "", "",
    ...facts.map(([k, v]) => `${k}: ${plain(v)}`), "", "Timeline:",
    ...rows.map(r => `${r.time || "..."}  ${plain(r.head)}${r.devices ? `\n    ${r.devices.replace(/\n/g, "\n    ")}` : ""}`),
    "", notes, link, "", reasonText(reason), "", "Sent by HA Overwatch.",
  ].join("\n").replace(/\n{3,}/g, "\n\n");

  const picture = p => `<img src="cid:${p.cid}" width="100%" alt="${esc(p.name)} at ${esc(clock(p.at))}" style="display:block;width:100%;height:auto;border-radius:6px"><p style="${FONT}margin:6px 0 0;font-size:13px;line-height:18px;color:#555b61">${esc(p.caption || caption(p))}</p>`;
  // As wide as the email, or two beside each other when there are more than two. Those of other cameras are small.
  const grid = (pics, small, across = perLine(pics.length, small)) => {
    const cells = pics.map(p => `<td valign="top" width="${100 / across}%" style="padding:0 ${across > 1 ? "6px" : "0"} 14px 0">${picture(p)}</td>`);
    while (cells.length % across) cells.push(`<td width="${100 / across}%"></td>`);
    const lines = [];
    for (let i = 0; i < cells.length; i += across) lines.push(`<tr>${cells.slice(i, i + across).join("")}</tr>`);
    return `<tr><td colspan="2">${table(lines.join(""))}</td></tr>`;
  };
  const before = stops.filter(s => s.picture && chosen.has(s.picture.cid)).map(s => s.picture);
  const selected = r => (r.pictures || []).filter(p => chosen.has(p.cid));
  // Colours are attributes too: some mail programs drop a background that is only a style.
  const lineOf = r => {
    const { back = "#ffffff", bar = "#ffffff" } = TONES[r.tone] || {}, label = labelOf(r), bold = r.tone === "alarm" || (r.tone === "good" && !r.devices);
    const cell = `border-top:1px solid #e3e5e8;background:${back};`;
    return `<tr><td valign="top" bgcolor="${back}" style="${FONT}${cell}width:84px;padding:10px 0 10px 8px;border-left:4px solid ${bar === "#ffffff" ? back : bar};font-size:14px;line-height:22px;color:#454a50;white-space:nowrap">${esc(r.time)}</td><td valign="top" bgcolor="${back}" style="${FONT}${cell}padding:10px 10px 10px 12px;font-size:16px;line-height:22px;color:#17191c">${bold ? `<b>${rich(r.head)}</b>` : label ? `${labelHtml(label)} ${rich(label.rest)}` : rich(r.head)}${r.devices ? `<div style="font-size:14px;line-height:20px;color:#454a50">${esc(r.devices).replace(/\n/g, "<br>")}</div>` : ""}</td></tr>${selected(r).length ? `<tr><td colspan="2" style="padding:10px 0 0"></td></tr>${grid(selected(r), r.small)}` : ""}`;
  };
  const table = inner => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${inner}</table>`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="margin:0;padding:0;background:#e4e6e9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-collapse:collapse">
<tr><td style="${FONT}background:#b3141d;color:#ffffff;padding:26px 24px"><h1 style="margin:0;font-size:28px;line-height:34px;color:#ffffff">${esc(test ? `Test: ${title}` : title)}</h1><p style="margin:8px 0 0;font-size:16px;line-height:23px;color:#ffffff">${rich(summary, "#ffffff")}</p></td></tr>
${reasonHtml(reason)}
${incident.open?.length ? `<tr><td style="${FONT}background:#fff3d1;padding:14px 24px;font-size:16px;line-height:23px;color:#3d2c00"><b>Still open when this was sent:</b> ${esc(list(incident.open))}</td></tr>` : ""}
${facts.length ? `<tr><td style="padding:18px 24px 10px">${table(facts.map(([k, v]) => `<tr><td valign="top" style="${FONT}width:104px;padding:5px 0;font-size:14px;line-height:22px;color:#555b61">${esc(k)}</td><td style="${FONT}padding:5px 0;font-size:16px;line-height:22px;color:#17191c">${rich(v)}</td></tr>`).join(""))}</td></tr>` : ""}
${notes ? `<tr><td style="${FONT}padding:6px 24px 14px;font-size:14px;line-height:21px;color:#454a50">${link ? linkButton(link) : ""}${esc(notes)}</td></tr>` : ""}
${main && chosen.has(main.cid) ? `<tr><td style="padding:8px 24px 6px">${picture(main)}</td></tr>` : ""}
${before.length ? `<tr><td style="padding:20px 24px 0"><h2 style="${FONT}margin:0 0 10px;font-size:20px;line-height:26px;color:#17191c">Before the alarm</h2>${table(grid(before, false, 2))}</td></tr>` : ""}
<tr><td style="padding:20px 24px 24px"><h2 style="${FONT}margin:0 0 10px;font-size:20px;line-height:26px;color:#17191c">Timeline</h2>${table(rows.map(lineOf).join("\n"))}</td></tr>
<tr><td style="${FONT}border-top:1px solid #e3e5e8;padding:16px 24px 26px;font-size:13px;line-height:19px;color:#555b61">Sent by HA Overwatch</td></tr>
</table></body></html>`;

  const subject = `${test ? "[Test] " : ""}${title}${test ? "" : `, ${shortWhen(started, null, { timeZone, locale })}${part ? " (still active)" : ""}`}`;
  const report = {
    title: test ? `Test: ${title}` : title, summary, facts, reason,
    open: incident.open?.length ? `Still open when this was sent: ${list(incident.open)}` : "",
    main: main && { ...main, caption: caption(main) },
    ...(stops.length && { stops, plan: incident.walk.plan, note: PATH_NOTE }),
    rows: all,
  };
  return { subject, text, html, pictures: shown, report };
}

module.exports = { alarmTitle, linkButton, PATH_NOTE, PATHS_NOTE, Z, buildIncidentEmail, incidentHeadline, plain, rich, perLine, TONES, ZONE };
