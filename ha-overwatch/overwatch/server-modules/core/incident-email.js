/* HA Overwatch server: turns an incident (alarm-incidents.js) into an email: subject, plain text and HTML (D-054).
 * Pure, tested by scripts/test-alarm-incidents.js. Mail programs ignore style sheets and most layout, so the HTML is
 * tables with inline styles. Names come from Home Assistant and people, so everything goes through esc(). */

const DETECTED = {
  person: "Person detected", animal: "Animal detected", vehicle: "Vehicle detected", motion: "Motion detected",
  door: "opened", window: "opened", smoke: "Smoke detected", gas: "Gas detected",
};
const TOGETHER_MS = 10000, MAX_TOGETHER_MS = 60000;   // detections in one area that follow each other are one entry, for a minute at most
const MAX_ROWS = 40;                          // in the email; the PDF has them all
const MAX_PICTURES = 16;                      // in the email, so that it stays readable
const MAX_LINES = 8, MAX_ASIDE_ROWS = 10;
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

  // Each picture is shown once: the one from when it went off on top, the others beside what was detected.
  const pictures = incident.pictures.map((p, i) => ({ ...p, cid: `picture${i + 1}@ha-overwatch` }));
  const trigger = events.find(e => e.kind === "triggered")?.id;
  const asides = [...(incident.aside || [])].sort((a, b) => a.at - b.at);
  const ofOther = p => asides.some(o => o.id === p.event);
  const main = pictures.find(p => p.event === trigger) || pictures.find(p => !ofOther(p)) || pictures[0];

  const simple = e => {
    if (e.kind === "armed" || e.kind === "disarmed") return [`${e.name} ${e.kind}`, e.by && e.by[0].toUpperCase() + e.by.slice(1)];
    if (e.kind === "cleared") return [`${e.name} cleared`, e.why === "zone_disarmed" ? zoneDisarmed(e) : e.why === "nothing_detected" ? "Nothing was detected any more" : ""];
    if (e.kind === "triggered") return [`${alarmTitle([e.name])} triggered`, e.after_delay ? "The entry delay ended" : ""];
    if (e.kind === "siren_on") return [`${e.name} on`];
    if (e.kind === "siren_off") return [`${e.name} off`];
    const thing = (DETECTED[e.type] || "Something detected").replace(/ detected$/, "");   // still, stopped
    if (e.kind === "still") return [isDoor(e) ? `${e.name} still open` : `${thing} still detected`, where(e)];
    return [isDoor(e) ? `${e.name} closed` : `${thing} no longer detected`, where(e)];
  };
  const where = e => isDoor(e) ? e.zone : `${e.zone}, ${e.name}`;

  /* One row for each detection, from start to end, or for several that began shortly after each other in one area, such as
   * five cameras that see the same person: the pictures taken while they went on, and the alarms they set off or let clear
   * at the same moment. A door has its own row. A row is { at, head, detail (may have line breaks), red, soft, ids: its events }. */
  const together = (e, at) => Math.abs(e.at - at) <= 1000;
  const endOf = d => events.findLast(e => e.of === d.id && e.kind === "stopped");
  const bursts = [];
  for (const d of detections) {
    const area = d.area || d.zone;
    const last = isDoor(d) ? null : bursts.findLast(b => b.area === area);
    if (last && d.at - last.latest <= TOGETHER_MS && d.at - last.found[0].at <= MAX_TOGETHER_MS) {
      last.found.push(d);
      last.latest = Math.max(last.latest, d.at, endOf(d)?.at || 0);
    } else bursts.push({ area: isDoor(d) ? null : area, found: [d], latest: Math.max(d.at, endOf(d)?.at || 0) });
  }
  const span = (from, to) => to ? `${clock(from)} to ${clock(to)}` : clock(from);
  const nameOf = (e, says) => isDoor(e) ? says : e.name.toLowerCase().includes(says.toLowerCase()) ? e.name : `${says}, ${e.name}`;
  const limited = lines => lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `${lines.length - MAX_LINES} more not shown`] : lines;
  const taken = new Set();
  const detectionRow = found => {
    const d = found[0], ids = found.map(e => e.id);
    const more = events.filter(e => ids.includes(e.of));
    const ends = found.map(endOf), end = ends.every(Boolean) ? ends.reduce((a, b) => (b.at > a.at ? b : a)) : null;
    const triggers = events.filter(e => e.kind === "triggered" && !e.after_delay && !taken.has(e) && found.some(f => together(e, f.at)));
    const clears = end ? events.filter(e => e.kind === "cleared" && e.why === "nothing_detected" && !taken.has(e) && together(e, end.at)) : [];
    // It cleared and went off again in between: not worth a line of its own.
    const between = found.length > 1 && end ? events.filter(e => e.kind === "cleared" && e.why === "nothing_detected" && !taken.has(e) && !clears.includes(e) && e.at > d.at && e.at < end.at) : [];
    const joined = [...more, ...triggers, ...clears, ...between];
    for (const e of joined) taken.add(e);
    const sensors = unique(found.map(e => e.entity || e.name));
    const types = unique(found.map(what)).map((t, i) => (i ? t[0].toLowerCase() + t.slice(1) : t).replace(/ detected$/, ""));
    const head = types.length > 1 ? `${list(types)} detected` : what(d);
    const until = end ? `${isDoor(d) ? "Closed at" : "Until"} ${clock(end.at)} (${duration(end.at - d.at)})${clears.length ? `, then ${list(unique(clears.map(e => e.name)))} cleared` : ""}` : "";
    return {
      at: d.at, red: triggers.length > 0, ids: [...ids, ...joined.map(e => e.id)],
      head: triggers.length ? `${head}, ${alarmTitle(unique(triggers.map(e => e.name)))} triggered` : head,
      detail: [
        ...(sensors.length === 1 ? [where(d) + (found.length > 1 ? `, ${found.length} times` : "")] : [
          list(unique(found.map(e => e.zone))),
          ...limited(sensors.map(id => {
            const mine = found.filter(e => (e.entity || e.name) === id);
            return `${clock(mine[0].at)}: ${nameOf(mine[0], what(mine[0]))}${mine.length > 1 ? `, ${mine.length} times` : ""}`;
          })),
        ]),
        d.delay_s ? `Entry delay started, ${d.delay_s} seconds` : "",
        until,
      ].filter(Boolean).join("\n"),
    };
  };
  // What the alarm's other zones in one area detected: one row for all of it, one line for each sensor.
  const asideRow = found => {
    const { disarmed } = found[0], zones = unique(found.map(o => o.zone));
    const lines = unique(found.map(o => o.entity)).map(entity => {
      const mine = found.filter(o => o.entity === entity), o = mine[0], last = mine.at(-1);
      const times = mine.reduce((n, x) => n + x.times, 0), old = o.at < incident.started - 3600000;
      return `${old ? `Until ${clock(last.until)}` : span(o.at, !last.became && last.until)}: ${nameOf(o, what(o))}${times > 1 ? `, ${times} times` : ""}`;
    });
    return {
      at: found[0].at < incident.started - 3600000 ? found[0].until : found[0].at, soft: true, ids: found.map(o => o.id), detail: limited(lines).join("\n"),
      head: `Also in ${list(zones)}${disarmed ? `, which ${zones.length > 1 ? "were" : "was"} disarmed` : ""}`,
    };
  };
  const mainRows = [
    ...bursts.map(b => detectionRow(b.found)),
    ...events.filter(e => !taken.has(e) && e.kind !== "detected").map(e => {
      const [head, detail = ""] = simple(e);
      return { at: e.at, head, detail, red: e.kind === "triggered", ids: [e.id] };
    }),
  ];
  // Rows of other zones stand between the main rows, in order of time. When that gives too many, each area gets one row,
  // or two: before it began and after.
  const groups = key => Object.values(asides.reduce((all, o) => { (all[key(o)] ||= []).push(o); return all; }, {}));
  const zoneOf = o => `${o.area || o.zone}/${o.disarmed}`;
  let asideGroups = groups(o => `${zoneOf(o)}/${o.at < started}/${mainRows.filter(r => r.at <= o.at).length}`);
  if (asideGroups.length > MAX_ASIDE_ROWS) asideGroups = groups(o => `${zoneOf(o)}/${o.at < started}`);
  const all = [...mainRows, ...asideGroups.map(asideRow)];
  const place = r => (r.ids.length ? Math.min(...r.ids.map(id => events.findIndex(e => e.id === id))) : events.length);
  all.sort((a, b) => a.at - b.at || place(a) - place(b));

  const dropped = n => ({ head: `${n} more not shown`, detail: "", ids: [] });
  if (incident.dropped) all.push(dropped(incident.dropped));
  const oneCamera = unique(pictures.map(p => p.name)).length < 2;
  const caption = p => `${p.name}, ${clock(p.at)}`;
  for (const r of all) {
    r.time = r.at ? clock(r.at) : "";
    r.pictures = pictures.filter(p => p !== main && r.ids.includes(p.event)).sort((a, b) => a.at - b.at)
      .map(p => ({ ...p, caption: oneCamera ? clock(p.at) : caption(p) }));
  }

  // The email shows the start and end of a long timeline, and a selection of the pictures: the main one, then one from each
  // camera when it went off, then the first of each row, then the rest.
  const rows = all.length > MAX_ROWS ? [...all.slice(0, MAX_ROWS - 10), dropped(all.length - MAX_ROWS), ...all.slice(-10)] : all;
  const rank = (r, i) => (r.red && i < unique(r.pictures.map(p => p.name)).length ? 0 : i + 1) + (r.soft ? 0.5 : 0);
  const chosen = new Set();
  let bytes = 0;
  for (const p of [main, ...rows.flatMap(r => (r.pictures || []).map((p, i) => [rank(r, i), p])).sort((a, b) => a[0] - b[0]).map(x => x[1])]) {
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
    ...rows.map(r => `${r.time || "..."}  ${r.head}${r.detail ? ` (${r.detail.replace(/\n/g, "; ")})` : ""}`),
    "", notes, link, "", "Sent by HA Overwatch.",
  ].join("\n").replace(/\n{3,}/g, "\n\n");

  const picture = p => `<img src="cid:${p.cid}" width="100%" alt="${esc(p.name)} at ${esc(clock(p.at))}" style="display:block;width:100%;height:auto;border-radius:6px"><p style="${FONT}margin:6px 0 0;font-size:13px;line-height:18px;color:#555b61">${esc(p.caption || caption(p))}</p>`;
  // Two beside each other, one alone as wide as the timeline, unless it is of another zone.
  const grid = (pics, soft) => {
    const half = soft || pics.length > 1;
    const cells = pics.map(p => `<td valign="top" width="${half ? "50%" : "100%"}" style="padding:0 6px 12px 0">${picture(p)}</td>`);
    if (half && cells.length % 2) cells.push(`<td width="50%"></td>`);
    const lines = [];
    for (let i = 0; i < cells.length; i += 2) lines.push(`<tr>${cells.slice(i, i + 2).join("")}</tr>`);
    return `<tr><td colspan="2">${table(lines.join(""))}</td></tr>`;
  };
  const selected = r => (r.pictures || []).filter(p => chosen.has(p.cid));
  const lineOf = r => `<tr><td valign="top" style="${FONT}width:78px;padding:14px 0;font-size:14px;line-height:21px;color:#555b61;border-top:1px solid #e3e5e8;white-space:nowrap">${esc(r.time)}</td><td valign="top" style="${FONT}padding:14px 0 14px 12px;font-size:16px;line-height:22px;color:#17191c;border-top:1px solid #e3e5e8"><b style="color:${r.red ? "#b3141d" : r.soft ? "#555b61" : "#17191c"}">${esc(r.head)}</b>${r.detail ? `<br><span style="font-size:14px;line-height:20px;color:#454a50">${r.detail.split("\n").map(esc).join("<br>")}</span>` : ""}</td></tr>${selected(r).length ? grid(selected(r), r.soft) : ""}`;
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
