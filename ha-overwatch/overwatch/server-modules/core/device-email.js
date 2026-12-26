/* HA Overwatch server: writes the daily report as an HTML email (D-067, issue #68).
 * Pure, tested by scripts/test-device-changes.js; device-changes.js collects the data and sends it. The look is that of the
 * incident report (incident-email.js): tables with inline styles, because mail programs ignore style sheets and most
 * layout. Names come from Home Assistant, so everything goes through esc(). */

const { reasonHtml } = require("./report-reason");
const { AREAS } = require("./report-problems");

const FONT = "font-family:Arial,Helvetica,sans-serif;";
const BLUE = "#0b3d78";
const MAX_ROWS = 120;   // Gmail cuts off an email over about 100 KB
const TONES = {
  bad: { back: "#fbe3e4", bar: "#d9666c" },
  warn: { back: "#fff3d1", bar: "#d9a21b" },
  good: { back: "#dff2e4", bar: "#2e7d46" },
  plain: { back: "#f1f3f5", bar: "#9aa1a9" },
};
const JOINED = {
  added: "added to the zone",
  waiting: "waiting for you, see above",
  hidden: "ignored, nothing to do",
  unused: "it has nothing that Overwatch uses, nothing to do",
  gone: "no longer in this area",
};
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const cmp = (a, b) => String(a).localeCompare(String(b), undefined, { sensitivity: "base", numeric: true });
const TYPES = { binary_sensor: "sensor", co: "carbon monoxide", garage_door: "garage door" };
const typeName = t => TYPES[t] || String(t).replace(/_/g, " ");
const capital = s => s.charAt(0).toUpperCase() + s.slice(1);

// One line for each device in each zone: a camera that is offline has many entities, and all of them are unavailable.
function devicesByZone(unavailable) {
  const zones = new Map();
  for (const u of unavailable) for (const zone of u.zones) {
    if (!zones.has(zone)) zones.set(zone, new Map());
    const devices = zones.get(zone), key = u.device_id || u.entity_id;
    if (!devices.has(key)) devices.set(key, { key, name: u.device || u.name, path: u.path, entities: [] });
    devices.get(key).entities.push(u);
  }
  return [...zones].sort((a, b) => cmp(a[0], b[0])).map(([zone, devices]) => ({ zone, devices: [...devices.values()].sort((a, b) => cmp(a.name, b.name)) }));
}

/* problems: from report-problems.js, with alarms, automations and Overwatch itself
 * changes: since the last report, as recorded, each with an optional `path`, its page in Home Assistant. One that joined, and
 *          a new zone, has a `status` (see joinedStatus in device-changes.js)
 * actions: the devices to sort out, from device-inbox.js: kind "waiting" with `what` it is, or "needs_decision" with the reason
 * unlinked: [{ name, devices: how many }], the zones without an area in Home Assistant, of `zoneCount` zones
 * unavailable: [{ entity_id, name, type, state, zones, device_id, device, path, since }]; since: ISO date it was first in a
 *              report, "" for the first time, undefined when not known
 * base: address of Home Assistant for the links, "" for none. overwatch: path of the dashboard in Home Assistant.
 * linkNote: why there are no links, or where they do not work */
function buildDeviceEmail({ problems = [], changes = [], actions = [], unavailable = [], unlinked = [], zoneCount = 0, base = "", overwatch = "", linkNote = "", reason = null, test = false, now = new Date(), timeZone = "UTC", locale = "en" }) {
  const day = new Intl.DateTimeFormat(locale, { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(now);
  const short = iso => new Intl.DateTimeFormat(locale, { timeZone: "UTC", day: "numeric", month: "long" }).format(new Date(`${iso}T00:00:00Z`));
  const of = kind => changes.filter(c => c.kind === kind);
  const zones = devicesByZone(unavailable);
  const devices = new Map(zones.flatMap(z => z.devices.map(d => [d.key, d])));
  const isNew = d => d.entities.every(e => e.since === "");
  const fresh = [...devices.values()].filter(isNew).length;
  const joined = of("joined"), left = of("left"), newZones = of("new_zone");

  const link = (name, path) => base && path
    ? `<a href="${esc(base + path)}" style="color:${BLUE};font-weight:bold;text-decoration:underline">${esc(name)}</a>` : `<b>${esc(name)}</b>`;
  const table = inner => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${inner}</table>`;
  let room = MAX_ROWS, hidden = 0;
  // Colours are attributes too: some mail programs drop a background that is only a style.
  const row = (tone, name, path, detail, badge = "") => {
    if (room-- <= 0) { hidden++; return ""; }
    const { back, bar } = TONES[tone];
    return `<tr><td bgcolor="${back}" style="${FONT}border-left:4px solid ${bar};background:${back};padding:10px 12px;font-size:16px;line-height:22px;color:#17191c">${link(name, path)}${badge ? ` <span style="font-size:13px;font-weight:bold;color:#8f1018">${esc(badge)}</span>` : ""}<div style="font-size:14px;line-height:20px;color:#454a50">${[].concat(detail).map(esc).join("<br>")}</div></td></tr><tr><td style="height:3px;font-size:0;line-height:0"></td></tr>`;
  };
  const zoneRow = name => `<tr><td style="${FONT}padding:10px 0 6px;font-size:15px;line-height:20px;font-weight:bold;color:${BLUE}">${esc(name)}</td></tr>`;
  const section = (title, note, rows) => rows ? `<tr><td style="padding:18px 24px 6px"><h2 style="${FONT}margin:0 0 ${note ? 4 : 10}px;font-size:20px;line-height:26px;color:#17191c">${esc(title)}</h2>${note ? `<p style="${FONT}margin:0 0 10px;font-size:14px;line-height:20px;color:#454a50">${esc(note)}</p>` : ""}${table(rows)}</td></tr>` : "";
  const simple = (list, tone, detail) => list.map(c => row(tone, c.name, c.path, detail(c))).join("");

  const describe = d => {
    const types = [...new Set(d.entities.map(e => typeName(e.type)))].sort(cmp);
    const what = types.length > 4 ? `${types.slice(0, 4).join(", ")} and ${types.length - 4} more` : types.join(", ");
    const since = d.entities.map(e => e.since).filter(Boolean).sort()[0];
    return [capital(what), d.entities.every(e => e.state === "missing") ? "not found in Home Assistant" : "", since ? `in this report since ${short(since)}` : ""].filter(Boolean).join(", ");
  };
  const toDo = c => c.kind === "needs_decision" ? `${c.zone}: ${c.reason}. The zone still uses it: move it, remove it or keep it.`
    : `${c.zone}: ${c.what}. Waiting: add it or ignore it.`;
  const zoneLine = z => room-- <= 0 ? (hidden++, "") : `<tr><td style="${FONT}border-top:1px solid #e3e5e8;padding:7px 0;font-size:15px;line-height:20px;color:#17191c">${esc(z.name)}</td><td align="right" style="${FONT}border-top:1px solid #e3e5e8;padding:7px 0;font-size:14px;line-height:20px;color:#454a50;white-space:nowrap">${z.devices ? count(z.devices, "device") : "No devices"}</td></tr>`;
  // What needs doing comes first. The rows are made in that order, so that the limit cuts the least important ones.
  const body = [
    section("Problems", "From the last day, each one once.", Object.entries(AREAS).map(([area, title]) => {
      const rows = problems.filter(p => p.area === area).map(p => row(p.tone, p.title, p.path, [p.text, p.fix], p.count > 1 ? `${p.count} times` : "")).join("");
      return rows && zoneRow(title) + rows;
    }).join("")),
    section("Needs action", "Open Devices to sort out in Overwatch. A device that waits is not watched: it cannot trigger an alarm until you add it.", simple(actions, "warn", toDo)),
    section("In fault now", "", zones.map(z => {
      const rows = z.devices.map(d => row("bad", d.name, d.path, describe(d), isNew(d) ? "New" : "")).join("");
      return rows && zoneRow(z.zone) + rows;
    }).join("")),
    section("Joined", "", joined.map(c => row(c.status === "waiting" ? "warn" : "good", c.name, c.path, `${c.zone}: ${JOINED[c.status] || JOINED.added}`)).join("")),
    section("New zones", "", newZones.map(c => row(c.status === "waiting" ? "warn" : "good", c.name, c.path, `Made automatically for the Home Assistant area ${c.area}. ${c.status === "waiting" ? "Its devices are waiting, see above." : ""} Draw it on the floor plan in the Zone Editor.`.replace(/ {2,}/g, " "))).join("")),
    section("Left", "", simple(left, "plain", c => `No longer in ${c.zone}`)),
    section("Zones not linked to Home Assistant", "New devices are never offered for these zones or reported for them, because they have no Home Assistant area to follow. Add devices by hand, or choose an area in the Zone Editor. Devices in them that go offline are listed above.", unlinked.map(zoneLine).join("")),
  ].join("\n");

  const moves = [joined.length && `${joined.length} joined`, left.length && `${left.length} left`, newZones.length && count(newZones.length, "new zone")].filter(Boolean).join(", ");
  const facts = [
    ["Problems", Object.entries(AREAS).map(([area, title]) => [title, problems.filter(p => p.area === area).length]).filter(([, n]) => n).map(([title, n]) => `${title} ${n}`).join(", ") || "None"],
    ["Needs action", actions.length ? count(actions.length, "item") : "None"],
    ["In fault", devices.size ? `${count(devices.size, "device")} in ${count(zones.length, "zone")}${fresh ? `, ${fresh} new` : ""}` : "None"],
    ["Changes", moves || "None"],
    ["Not linked", unlinked.length ? `${unlinked.length} of ${count(zoneCount, "zone")}` : ""],
  ].filter(([, v]) => v);
  const summary = [problems.length ? count(problems.length, "problem") : "", devices.size ? `${count(devices.size, "device")} in fault` : "", actions.length ? `${count(actions.length, "item needs", "items need")} action` : ""].filter(Boolean).join(", ") || "No problems, and everything in your zones is available and up to date";
  const notes = [hidden ? `${count(hidden, "line")} more not shown, to keep this email small.` : "", linkNote].filter(Boolean).join(" ");
  const title = `${test ? "Test: " : ""}Daily Report`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="margin:0;padding:0;background:#e4e6e9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-collapse:collapse">
<tr><td bgcolor="${BLUE}" style="${FONT}background:${BLUE};color:#ffffff;padding:26px 24px"><h1 style="margin:0;font-size:28px;line-height:34px;color:#ffffff">${esc(title)}</h1><p style="margin:8px 0 0;font-size:16px;line-height:23px;color:#ffffff">${esc(day)}. ${esc(summary)}.</p></td></tr>
${reasonHtml(reason)}
<tr><td style="padding:18px 24px 6px">${table(facts.map(([k, v]) => `<tr><td valign="top" style="${FONT}width:104px;padding:5px 0;font-size:14px;line-height:22px;color:#555b61">${esc(k)}</td><td style="${FONT}padding:5px 0;font-size:16px;line-height:22px;color:#17191c">${esc(v)}</td></tr>`).join(""))}</td></tr>
${base && overwatch ? `<tr><td style="${FONT}padding:8px 24px 6px"><a href="${esc(base + overwatch)}" style="display:inline-block;padding:13px 22px;border-radius:6px;background:${BLUE};color:#ffffff;font-size:16px;line-height:22px;font-weight:bold;text-decoration:none">Open Overwatch</a></td></tr>` : ""}
${body}
${notes ? `<tr><td style="${FONT}padding:10px 24px 6px;font-size:14px;line-height:21px;color:#454a50">${esc(notes)}</td></tr>` : ""}
<tr><td style="padding:14px 0 0"></td></tr>
<tr><td style="${FONT}border-top:1px solid #e3e5e8;padding:16px 24px 26px;font-size:13px;line-height:19px;color:#555b61">Sent by HA Overwatch.</td></tr>
</table></body></html>`;
}

module.exports = { buildDeviceEmail };
