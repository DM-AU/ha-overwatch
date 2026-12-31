/* HA Overwatch server: turns an incident (alarm-incidents.js) into an email: subject, plain text and HTML (D-054). It says why it was
 * sent and what happened, one block for each visit (report-blocks.js, D-116). `report` has every line, for the PDF and the History.
 * Pure, tested by scripts/test-alarm-incidents.js. */

const { pathStops } = require("./event-path");
const { incidentReason, reasonWords } = require("./report-reason");
const { KINDS, zoneWord, shortWhen } = require("./report-words");
const { LEVELS } = require("./severity");
const B = require("./report-blocks");
const { esc, list, unique, some, Z, plain, rich, ZONE } = B;

const DETECTED = {
  person: "Person detected", animal: "Animal detected", vehicle: "Vehicle detected", motion: "Motion detected",
  door: "Door opened", window: "Window opened", smoke: "Smoke detected", gas: "Gas detected", sound: "Sound detected",
};
const OWN_MS = 5000;         // a picture taken this soon after something stands below its line
const TOGETHER_MS = 3000, ALL_MS = 10000;    // cameras in one area that detect the same thing this soon after each other are one line
const AGAIN_MS = 3000;       // a sensor (not a door) that was off for less than this: "detected again", without a line for the gap
const MAX_BLOCKS = 30;                        // in the email; the PDF has everything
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
const linkButton = (link, colour = "#b3141d") => `<a href="${esc(link)}" style="display:inline-block;margin:0 0 10px;padding:13px 22px;border-radius:6px;background:${colour};color:#ffffff;font-size:16px;line-height:22px;font-weight:bold;text-decoration:none">Open the full report</a><br>`;
const perLine = (count, small) => (small ? 4 : count > 2 ? 2 : 1);   // pictures beside each other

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
  const day = format({ weekday: "long", day: "numeric", month: "long" }), dayShort = format({ weekday: "short", day: "numeric", month: "short" });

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
  const triggers = events.filter(e => e.kind === "triggered");
  // What made an alarm trigger: the detection that started the entry delay, or else the last one before it.
  const causeOf = t => (t.after_delay && detections.findLast(d => d.delay_s && d.at <= t.at)) || detections.findLast(d => d.at <= t.at + 1000) || first;
  const cause = triggers[0] ? causeOf(triggers[0]) : first, went = triggers[0]?.at || started;
  const sayWhen = ms => (Math.abs(went - ms) < 20 * 3600000 ? short(ms) : `${short(ms)} on ${dayShort(ms)}`);
  const triggered = Object.entries(incident.alarms).filter(([, r]) => r.triggered);
  const statusOf = ([id, r]) => {
    const armed = events.findLast(e => e.kind === "armed" && e.alarm === id && e.at <= (r.triggeredAt || went)), off = (r.disarmedZones || []).map(Z);
    return `${triggered.length > 1 ? `${r.name}: ` : ""}${off.length ? `Partial, with ${some(off, MAX_ZONES)} off` : "Armed"}${armed ? `${off.length ? ". Armed" : ""} since ${sayWhen(armed.at)}${armed.by ? `, ${armed.by}` : ""}` : ""}`;
  };
  const partial = triggered.length && triggered.every(([, r]) => r.disarmedZones?.length), word = e => KINDS[e.type]?.word || "Something";
  const facts = test ? [] : [
    ["Severity", `${partial ? "A Partial" : "An Armed"} alarm was triggered`, LEVELS.alarm],
    ["Triggered by", cause ? `${B.seenWord(cause.type)}${cause.zone ? ` in ${where(cause)}` : ""} at ${clock(cause.at)}, seen by ${B.sensorOf(cause.name)}` : ""],
    ["Why it counts", cause ? `${cause.zone ? `The ${where(cause)} ${/, /.test(cause.zone) ? "zones were" : "zone was"} on` : "The zone was on"}, and ${word(cause)} is set to Trigger ${triggered.length > 1 && triggers[0] ? `the ${alarmTitle(unique(triggers.filter(t => causeOf(t) === cause && t.at - triggers[0].at < 2000).map(t => t.name)))}` : "this alarm"}${cause.delay_s ? `. The entry delay of ${cause.delay_s} seconds ended before it was disarmed` : ""}` : ""],
    ["Alarm status", unique(triggered.map(statusOf)).join(". ")],
    ["Who was home", B.homeText(incident.home)],
    ["Now", part ? "Still Triggered" : lastDisarm ? `Disarmed at ${short(lastDisarm.at)}${lastDisarm.by ? ` ${lastDisarm.by}` : ""}` : lastClear?.why === "zone_disarmed" ? `Ended at ${short(lastClear.at)}, when ${zoneDisarmed(lastClear)}` : `Clear${lastClear ? ` since ${short(lastClear.at)}` : ""}. Not disarmed`],
    ["Triggered for", incident.triggeredAt ? duration((incident.endedAt || incident.asOf || incident.triggeredAt) - incident.triggeredAt) : ""],
    ["Sirens", [sirensSeen.length ? `${list(sirensSeen)} sounded` : "", sirensSet.length ? `${list(sirensSet)} activated, not confirmed` : "",
      ...Object.entries(quiet).map(([why, names]) => `${list(names)} not sounded: ${why}`)].filter(Boolean).join(". ")],
  ].filter(([, v]) => v);

  /* The timeline: one line for each thing that happened, with its own time (the owner, D-058). A line is
   * { at, head, devices, tone, soft: another zone, ids: its events }. */
  const device = e => B.sensorOf(e.name);
  const says = (l, status) => {
    const e = l.of[0], zones = ` in ${list(l.zones.map(Z))} (${status})`;
    if (isDoor(e)) return `${word(e)} ${{ on: "opened", off: "closed" }[l.how]}${zones}`;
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
  // When what a line says stopped: the last of its sensors, or nothing while one of them goes on.
  const endOf = new Map([...events.filter(e => e.kind === "stopped").map(e => [e.of, e.at]), ...(incident.aside || []).filter(o => o.until).map(o => [o.id, o.until])]);
  const endsOf = l => (l.ids.every(id => endOf.has(id)) ? `${isDoor(l.of[0]) ? "Closed" : "Until"} ${clock(Math.max(...l.ids.map(id => endOf.get(id))))}` : "");
  const ORDER = l => (l.of ? 0 : l.kind === "triggered" ? 2 : l.around ? 3 : 1);
  const zonesIn = of => unique(of.flatMap(e => String(e.zone || "").split(", ")).filter(Boolean));
  const all = lines.sort((a, b) => a.at - b.at || ORDER(a) - ORDER(b)).map(l => {
    if (l.of) l.zones = zonesIn(l.of);
    return {
      at: l.at, kind: l.of && KINDS[l.of[0].type] ? l.of[0].type : "", soft: l.soft, ids: l.ids, small: !!l.around,
      ...(l.of && (l.how === "off" ? { off: true } : { until: endsOf(l) })),
      tone: l.of ? `${l.how === "off" ? "good" : "bad"}${l.soft ? "_soft" : ""}` : ALARM_TONE[l.kind] || "",
      head: l.head || (l.of ? says(l, zoneWord(!(l.soft && l.of[0].disarmed))) : ALARM[l.kind](unique(l.names)) + (l.why ? ` - ${l.why}` : "")),
      ...(["armed", "disarmed"].includes(l.kind) ? { state: l.kind, rest: `${alarmTitle(unique(l.names))}${l.why ? ` ${l.why}` : ""}` } : {}),
      devices: l.of ? unique(l.of.map(device)).join("\n") : "",
    };
  });

  // On top, and in its block as well: what triggered it, rather a person than a door, and rather a sharp picture.
  // Another camera's small picture is left out when it gave a sharp one too.
  const ofOthers = new Set(events.filter(e => e.kind === "around").map(e => e.id));
  const pictures = incident.pictures.filter(p => !(p.small && ofOthers.has(p.event) && incident.pictures.some(x => x.event === p.event && x.entity_id === p.entity_id && !x.small))).map((p, i) => ({ ...p, cid: `picture${i + 1}@ha-overwatch` })).sort((a, b) => a.at - b.at);
  const BEST = ["person", "animal", "vehicle", "motion"];
  const score = p => {
    const e = detections.find(d => d.id === p.event), i = e ? BEST.indexOf(e.type) : -1;
    if (ofOthers.has(p.event)) return 9;
    if (e && e === cause && i >= 0) return p.small ? 3.5 : -1;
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

  /* The email: a block for each visit to a zone, with what it had to do with the alarm. `cause` counts for an alarm, the others were
   * detected on the way to it, or meanwhile. */
  const items = [
    ...detections.map(e => ({ at: e.at, until: endOf.get(e.id) || null, e, cause: true })),
    ...(incident.aside || []).filter(o => (o.walk || o.at >= incident.started - lead) && !(o.became && detections.some(e => e.entity === o.entity && Math.abs(o.at - e.at) < 1000))).map(o => ({ at: o.at, until: o.until || null, e: o })),
  ].map(i => ({ ...i, type: i.e.type, sensor: i.e.name, zones: zonesIn([i.e]), group: `${i.e.area || i.e.zone}/${!!i.cause}/${!!i.e.disarmed}` }));
  const RED = LEVELS.alarm.colour, GREY = LEVELS.ordinary.colour, had = new Set();   // had: the alarms whose first time was said
  const visits = B.visitsOf(items).map(v => ({ v, mine: triggers.filter(t => v.items.some(i => i.cause && i.e === causeOf(t))) }));
  const blocks = visits.map(({ v, mine }) => {
    const { e, cause: counts } = v.items[0], start = mine.includes(triggers[0]), news = unique(mine.filter(t => !had.has(t.alarm) && had.add(t.alarm)).map(t => t.name));
    const later = unique(mine.filter(t => t !== triggers[0] && !(news.includes(t.name) && t === mine.find(x => x.alarm === t.alarm))).map(t => clock(t.at)));
    const delayed = mine.find(t => t.after_delay);
    return B.visitBlock(v, {
      time: clock, level: counts ? "alarm" : "ordinary", pictures: pictures.filter(p => v.items.some(i => i.e.id === p.event)),
      mark: !counts ? { word: v.at < went ? "Led up to it" : "Also detected", colour: GREY } : { word: start ? "Triggered the alarm" : news.length ? "Another alarm" : mine.length ? "Triggered again" : "Also triggers it", colour: RED },
      sub: [
        !counts && e.disarmed && "The zone was off",
        news.length && (!start || triggered.length > 1) && `Triggered the ${alarmTitle(news)}`,
        delayed && `After an entry delay, at ${clock(delayed.at)}`,
        later.length && `Triggered ${start || news.length ? `${later.length} more time${later.length > 1 ? "s" : ""}` : later.length > 1 ? `${later.length} times` : "once"}: ${some(later, 6)}`,
      ],
    });
  });
  const nearby = pictures.filter(p => ofOthers.has(p.event));
  if (nearby.length) blocks.push({ mark: { word: "Nearby", colour: GREY }, level: "ordinary", at: nearby[0].at, time: clock(nearby[0].at), head: "Other cameras at the time", sub: [], small: true, pictures: nearby.slice(0, 8) });
  const states = [...events.filter(e => e.kind === "disarmed" || (e.kind === "armed" && e.at > went)).map(e => ({ at: e.at, on: e.kind === "armed", name: alarmTitle([e.name]), by: e.by })), ...(incident.changes || []).map(c => ({ ...c, name: alarmTitle([c.name]) }))];
  for (const c of states) blocks.push(B.stateBlock(c, clock));
  blocks.sort((a, b) => a.at - b.at);
  for (const b of blocks) b.pictures = b.pictures.map(p => ({ ...p, caption: `${clock(p.at)}, ${p.name}` }));
  const top = main && !test ? { ...main, caption: `${caption(main)}` } : null;
  // Too many: those that count for an alarm stay, then the oldest others.
  const shownBlocks = blocks.length > MAX_BLOCKS ? [...blocks].sort((a, b) => (a.level === "ordinary") - (b.level === "ordinary") || a.at - b.at).slice(0, MAX_BLOCKS).sort((a, b) => a.at - b.at) : blocks;
  if (test && pictures.length) shownBlocks.push({ mark: null, level: "ordinary", at: started, time: clock(started), head: "Pictures of this alarm's cameras", sub: [], pictures: pictures.map(p => ({ ...p, caption: caption(p) })) });
  const chosen = pdf === "plain" ? new Set() : B.fitting(shownBlocks, { top, max: MAX_PICTURES, maxBytes }).cids;
  for (const b of shownBlocks) b.pictures = b.pictures.filter(p => chosen.has(p.cid));
  const shown = pictures.filter(p => chosen.has(p.cid));
  const complete = ["attached", "test", "test_no_link"].includes(pdf), left = blocks.length - Math.min(blocks.length, MAX_BLOCKS);
  const notes = [
    stops.length && PATH_NOTE,
    left && `${left} more ${left === 1 ? "visit is" : "visits are"} not in this email.`,
    pdf !== "plain" && (complete && !test ? `Every single detection${pictures.length ? ` and all pictures are` : " is"} in the attached PDF.` : shown.length < pictures.length && `This email shows ${shown.length} of ${pictures.length} pictures.`),
    pdf === "plain" && !link ? "" : NOTES[pdf],
    linkNote,
  ].filter(Boolean).join(" ");

  const headline = `${alarmTitle(wentOff.length ? wentOff : recs.map(r => r.name))} triggered`;
  const under = test ? [summary] : [cause ? `${B.seenWord(cause.type)}${cause.zone ? ` in ${where(cause)}` : ""}` : "", `${dayShort(went)}, ${clock(went)}`, part ? "Still Triggered. A full report follows when it ends." : ""];
  const open = incident.open?.length ? `Still open when this was sent: ${list(incident.open)}` : "";
  const text = [
    test ? title : headline, ...under.map(plain), open && `\n${open}`, "", ...(facts.length ? ["Why you got this", ...facts.map(B.factText), ""] : []),
    ...(shownBlocks.length && !test ? ["What happened, old to new", ...shownBlocks.map(B.blockText), ""] : []), notes, link, "", reasonWords(reason), "", "Sent by HA Overwatch.",
  ].filter(x => x !== false && x !== null).join("\n").replace(/\n{3,}/g, "\n\n");
  const html = B.page(test ? title : headline, [
    B.headerHtml({ title: test ? `Test: ${title}` : headline, lines: under, colour: RED }),
    open && `<tr><td style="font-family:Arial,Helvetica,sans-serif;background:#fff3d1;padding:14px 24px;font-size:16px;line-height:23px;color:#3d2c00"><b>${esc(open)}</b></td></tr>`,
    facts.length && B.whyHtml(facts, top && chosen.has(top.cid) ? top : null),
    shownBlocks.length && B.blocksHtml(shownBlocks),
    B.footHtml([notes, reasonWords(reason)], link ? linkButton(link) : ""),
  ]);

  const subject = `${test ? "[Test] " : ""}${title}${test ? "" : `, ${shortWhen(started, null, { timeZone, locale })}${part ? " (still active)" : ""}`}`;
  const report = {
    title: test ? `Test: ${title}` : headline, summary, facts, reason, open, blocks: test ? [] : blocks, every: true,
    main: main && { ...main, caption: caption(main) },
    ...(stops.length && { stops, plan: incident.walk.plan, note: PATH_NOTE }),
    rows: all,
  };
  return { subject, text, html, pictures: shown, report };
}

module.exports = { alarmTitle, linkButton, PATH_NOTE, PATHS_NOTE, Z, buildIncidentEmail, incidentHeadline, plain, rich, perLine, TONES, ZONE };
