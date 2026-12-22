/* HA Overwatch server: turns an incident (alarm-incidents.js) into an email: subject, plain text and HTML (D-054).
 * Pure, tested by scripts/test-alarm-incidents.js. Mail programs ignore style sheets and most layout, so the HTML is
 * tables with inline styles. Names come from Home Assistant and people, so everything goes through esc(). */

const DETECTED = {
  person: "Person detected", animal: "Animal detected", vehicle: "Vehicle detected", motion: "Motion detected",
  door: "opened", window: "opened", smoke: "Smoke detected", gas: "Gas detected",
};
const MAX_ROWS = 40;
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
 * Returns { subject, text, html, pictures: [{ ...picture, cid }], report }. report holds the same content for the PDF. */
function buildIncidentEmail(incident, { part = false, test = false, timeZone = "UTC", locale = "en" } = {}) {
  const format = opts => { const f = new Intl.DateTimeFormat(locale, { timeZone, ...opts }); return ms => f.format(new Date(ms)).replace(/\u202f/g, " "); };
  const clock = format({ hour: "numeric", minute: "2-digit", second: "2-digit" });
  const short = format({ hour: "numeric", minute: "2-digit" });
  const day = format({ weekday: "long", day: "numeric", month: "long" });

  const recs = Object.values(incident.alarms);
  const wentOff = recs.filter(r => r.triggered).map(r => r.name);
  const title = `${alarmTitle(wentOff.length ? wentOff : recs.map(r => r.name))} went off`;
  // Two cameras may detect at the same second: keep the order in which they were noted.
  const events = incident.events.filter(e => e.kind !== "still" || incident.pictures.some(p => p.event === e.id)).map((e, i) => [e, i]).sort((a, b) => a[0].at - b[0].at || a[1] - b[1]).map(([e]) => e);
  const detections = events.filter(e => e.kind === "detected");
  const first = detections[0];
  const what = e => ["door", "window"].includes(e.type) ? `${e.name} opened` : DETECTED[e.type] || "Something detected";
  const cause = first ? (["door", "window"].includes(first.type) ? what(first) : `${what(first)} by ${first.name}`) : "";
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
    ["Zone", list(unique(detections.map(e => e.zone)))],
    [part ? "Going for" : "Lasted", incident.triggeredAt && !test ? duration((incident.endedAt || incident.asOf || incident.triggeredAt) - incident.triggeredAt) : ""],
    ["Sirens", [sirensSeen.length ? `${list(sirensSeen)} sounded` : "", sirensSet.length ? `${list(sirensSet)} set to sound, but did not report it` : "",
      ...Object.entries(quiet).map(([why, names]) => `${list(names)} not sounded: ${why}`)].filter(Boolean).join(". ")],
  ].filter(([, v]) => v);

  // Each picture is shown once: the one from when it went off on top, the others beside what was detected.
  const pictures = incident.pictures.map((p, i) => ({ ...p, cid: `picture${i + 1}@ha-overwatch` }));
  const triggerIds = events.filter(e => e.kind === "triggered").map(e => e.id);
  const main = pictures.find(p => triggerIds.includes(p.event)) || pictures[0];

  const row = e => {
    if (e.kind === "armed" || e.kind === "disarmed") return [`${e.name} ${e.kind}`, e.by && e.by[0].toUpperCase() + e.by.slice(1)];
    if (e.kind === "cleared") return [`${e.name} cleared`, e.why === "zone_disarmed" ? zoneDisarmed(e) : e.why === "nothing_detected" ? "Nothing was detected any more" : ""];
    if (e.kind === "triggered") return [`${alarmTitle([e.name])} triggered`, e.after_delay ? "The entry delay ended" : "", true];
    if (e.kind === "siren_on") return [`${e.name} on`];
    if (e.kind === "siren_off") return [`${e.name} off`];
    const where = isDoor(e) ? e.zone : `${e.zone}, ${e.name}`;
    const thing = (DETECTED[e.type] || "Something detected").replace(/ detected$/, "");
    if (e.kind === "still") return [isDoor(e) ? `${e.name} still open` : `${thing} still detected`, where];
    if (e.kind === "stopped") return [isDoor(e) ? `${e.name} closed` : `${thing} no longer detected`, where];
    return [what(e), e.delay_s ? `${where}. Entry delay started, ${e.delay_s} seconds` : where];
  };
  const skipped = Math.max(0, events.length - MAX_ROWS) + (incident.dropped || 0);
  const rows = events.length > MAX_ROWS ? [...events.slice(0, MAX_ROWS - 10), ...events.slice(-10)] : events;
  const gapAfter = skipped ? rows[MAX_ROWS - 11] || rows.at(-1) : null;
  const more = `${skipped} more not shown`;
  const caption = p => `${p.name}, ${clock(p.at)}`;
  const picturesOf = e => pictures.filter(p => p.event === e.id && p !== main);
  const withCaption = p => ({ ...p, caption: caption(p) });

  const text = [
    title, "", summary, incident.open?.length ? `\nStill open: ${list(incident.open)}` : "", "",
    ...facts.map(([k, v]) => `${k}: ${v}`), "", "What happened:",
    ...rows.flatMap(e => { const [h, d] = row(e); return [`${clock(e.at)}  ${h}${d ? ` (${d})` : ""}`, ...(e === gapAfter ? [`  ... ${more}`] : [])]; }),
    "", "Sent by HA Overwatch.",
  ].join("\n").replace(/\n{3,}/g, "\n\n");

  const picture = p => `<img src="cid:${p.cid}" width="100%" alt="${esc(p.name)} at ${esc(clock(p.at))}" style="display:block;width:100%;height:auto;border-radius:6px"><p style="${FONT}margin:6px 0 0;font-size:13px;line-height:18px;color:#555b61">${esc(caption(p))}</p>`;
  const line = (time, head, detail, red, pics) => `<tr><td valign="top" style="${FONT}width:78px;padding:14px 0;font-size:14px;line-height:21px;color:#555b61;border-top:1px solid #e3e5e8;white-space:nowrap">${esc(time)}</td><td valign="top" style="${FONT}padding:14px 0 14px 12px;font-size:16px;line-height:22px;color:#17191c;border-top:1px solid #e3e5e8"><b style="color:${red ? "#b3141d" : "#17191c"}">${esc(head)}</b>${detail ? `<br><span style="font-size:14px;line-height:20px;color:#454a50">${esc(detail)}</span>` : ""}${pics.map(p => `<div style="margin-top:12px">${picture(p)}</div>`).join("")}</td></tr>`;
  const table = inner => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${inner}</table>`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="margin:0;padding:0;background:#e4e6e9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-collapse:collapse">
<tr><td style="${FONT}background:#b3141d;color:#ffffff;padding:26px 24px"><h1 style="margin:0;font-size:28px;line-height:34px;color:#ffffff">${esc(test ? `Test: ${title}` : title)}</h1><p style="margin:8px 0 0;font-size:16px;line-height:23px;color:#ffffff">${esc(summary)}</p></td></tr>
${incident.open?.length ? `<tr><td style="${FONT}background:#fff3d1;padding:14px 24px;font-size:16px;line-height:23px;color:#3d2c00"><b>Still open when this was sent:</b> ${esc(list(incident.open))}</td></tr>` : ""}
${facts.length ? `<tr><td style="padding:18px 24px 10px">${table(facts.map(([k, v]) => `<tr><td valign="top" style="${FONT}width:104px;padding:5px 0;font-size:14px;line-height:22px;color:#555b61">${esc(k)}</td><td style="${FONT}padding:5px 0;font-size:16px;line-height:22px;color:#17191c">${esc(v)}</td></tr>`).join(""))}</td></tr>` : ""}
${main ? `<tr><td style="padding:8px 24px 6px">${picture(main)}</td></tr>` : ""}
<tr><td style="padding:20px 24px 24px"><h2 style="${FONT}margin:0 0 10px;font-size:20px;line-height:26px;color:#17191c">What happened</h2>${table(rows.map(e => {
    const [head, detail, red] = row(e);
    return line(clock(e.at), head, detail, red, picturesOf(e)) + (e === gapAfter ? line("", more, "", false, []) : "");
  }).join("\n"))}</td></tr>
<tr><td style="${FONT}border-top:1px solid #e3e5e8;padding:16px 24px 26px;font-size:13px;line-height:19px;color:#555b61">Sent by HA Overwatch</td></tr>
</table></body></html>`;

  // Pictures of rows that were left out are not sent either.
  const shown = pictures.filter(p => p === main || rows.some(e => e.id === p.event));
  const subject = `${test ? "[Test] " : ""}${title}${part ? ", still going" : ""}${test ? "" : `: ${first ? `${first.name}, ` : ""}${short(started)}`}`;
  const report = {
    title: test ? `Test: ${title}` : title, summary, facts,
    open: incident.open?.length ? `Still open when this was sent: ${list(incident.open)}` : "",
    main: main && withCaption(main),
    rows: rows.flatMap(e => {
      const [head, detail = "", red = false] = row(e);
      return [{ time: clock(e.at), head, detail, red, pictures: picturesOf(e).map(withCaption) }, ...(e === gapAfter ? [{ time: "", head: more, detail: "", red: false, pictures: [] }] : [])];
    }),
  };
  return { subject, text, html, pictures: shown, report };
}

module.exports = { buildIncidentEmail };
