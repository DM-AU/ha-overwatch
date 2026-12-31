// The colour chart in docs/DEFINITIONS.md (D-107): its picture shows what its tables say, and the app uses these colours.
// Run: node scripts/test-colours.js      After changing a table: node scripts/test-colours.js --write (draws docs/colours.svg again)
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, ".."), app = path.join(root, "ha-overwatch", "overwatch"), read = (...p) => fs.readFileSync(path.join(...p), "utf8");
const chart = read(root, "docs", "DEFINITIONS.md").split("\n## Colours\n")[1]?.split("\n## ")[0];
assert(chart, "no chart");

// The tables: { heading: { heads, rows: { word: [cells] } } }
const tables = {};
for (const part of chart.split("\n### ").slice(1)) {
  const lines = part.split("\n").filter(l => l.startsWith("|")).map(l => l.split("|").slice(1, -1).map(c => c.trim()));
  tables[part.split("\n")[0]] = { heads: lines[0], rows: Object.fromEntries(lines.slice(2).map(([word, ...cells]) => [word.replace(/\*/g, ""), cells])) };
}
const hex = cell => /#[0-9a-f]{6}/.exec(cell || "")?.[0] || "", at = (table, word, column) => {
  const { heads, rows } = tables[table], i = heads.indexOf(column) - 1;
  assert(rows[word] && i >= 0, `${table}: ${word}, ${column}`);
  return hex(rows[word][i]);
};

// The picture, drawn from the tables.
const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
let y = 0, body = "";
const text = (x, ty, s, more = "") => { body += `<text x="${x}" y="${ty}" ${more}>${esc(s)}</text>\n`; };
for (const [name, { heads, rows }] of Object.entries(tables)) {
  const columns = heads.map((h, i) => ({ h, i })).filter(({ i }) => i && Object.values(rows).some(r => hex(r[i - 1])));
  y += 34; text(16, y, name, 'font-size="18" font-weight="700"');
  y += 24; columns.forEach((c, k) => text(150 + k * 190, y, c.h, 'font-size="12" fill="#454a50"'));
  for (const [word, cells] of Object.entries(rows)) {
    y += 10; text(16, y + 20, word, 'font-size="14" font-weight="700"');
    columns.forEach(({ h, i }, k) => {
      const colour = hex(cells[i - 1]), x = 150 + k * 190, dark = /dark/i.test(h), dot = /dot/i.test(h);
      if (!colour) return;
      body += `<rect x="${x}" y="${y}" width="178" height="30" rx="6" fill="${dark || dot ? "#0f1113" : colour}"/>\n`;
      if (dot) body += `<circle cx="${x + 18}" cy="${y + 15}" r="7" fill="${colour}"/>\n`;
      text(x + (dot ? 34 : 12), y + 20, dot ? colour : `${word}  ${colour}`, `font-size="13" font-weight="700" fill="${dark ? colour : "#ffffff"}"`);
    });
    y += 26;
  }
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 730 ${y + 20}" width="730" height="${y + 20}" font-family="Arial, Helvetica, sans-serif" fill="#17191c">\n<title>HA Overwatch colours</title>\n<rect width="730" height="${y + 20}" fill="#ffffff"/>\n${body}</svg>\n`;
const file = path.join(root, "docs", "colours.svg");
if (process.argv.includes("--write")) fs.writeFileSync(file, svg);
assert(fs.existsSync(file) && read(file) === svg, "docs/colours.svg is not what the tables say: run node scripts/test-colours.js --write");

// The app.
const WHITE = "With white text", DARK = "Text on dark pages", DOT = "Dot", has = (src, colour, what) => assert(src.includes(colour), `${what} does not use ${colour}`);
const words = require(path.join(app, "server-modules", "core", "report-words.js"));
const states = ["Armed", "Partial", "Arming", "Pending", "Disarmed", "Triggered"], rowsJs = /ALARM_ROW_COLOURS = \{([^}]+)\}/.exec(read(app, "features", "alarms", "ow-alarm-rows.js"))[1];
for (const s of states) {
  assert.strictEqual(words.stateOf(s.toLowerCase()).colour, at("Alarms", s, WHITE), `${s} in reports`);
  has(rowsJs, `${s.toLowerCase()}: "${at("Alarms", s, DARK)}"`, `${s} in the alarm list`);
}
const card = read(root, "ha-overwatch", "integration", "ha_overwatch", "www", "overwatch-alarm-card.js"), css = read(app, "styles", "09-layout.css");
for (const s of ["Armed", "Partial", "Disarmed", "Triggered"]) { has(card, at("Alarms", s, WHITE), "the Home Assistant card"); has(css, `.status-dot.ow-${s.toLowerCase()} { background: ${at("Alarms", s, DOT)}`, "the status bar"); }
// Who set a timer, on the card: the same colours, in the same order.
has(card, `WHO_HA = "${at("Who set a timer", "Home Assistant", WHITE)}"`, "the card's Home Assistant name");
has(card, `WHO_COLOURS = [${[1, 2, 3, 4, 5].map(n => `"${at("Who set a timer", `Name ${n}`, WHITE)}"`).join(", ")}]`, "the card's names");
// Fault is orange wherever it is shown, and the floor picker's "on" is blue.
has(card, `.fault { --tone: ${at("Alarms", "Fault", WHITE)}`, "Fault on the Home Assistant card"); has(card, `.zfault { background: ${at("Zones", "Fault", WHITE)}`, "a zone in Fault on the card");
has(read(app, "styles", "14-zone-devices.css"), `.zdev-dot.unavailable { background: ${at("Zones", "Fault", DOT)}`, "the device list"); has(read(app, "styles", "15-camera-merges.css"), `.merge-offline { color: ${at("Zones", "Fault", DARK)}`, "merged cameras");
has(read(app, "features", "door-log", "ow-door-log.js"), `offline: '${at("Zones", "Fault", DARK)}'`, "the door log"); has(read(app, "modules", "ow-pins.js"), `? '${at("Zones", "Fault", DOT)}' : '#888'`, "a door on the floor plan");
has(read(app, "core", "ow-app-init.js"), `hasFault ? "${at("Zones", "Fault", DOT)}" : allDisabled ? "#555" : "${at("Zones", "On", DOT)}"`, "the floor picker");
// Locks: red when locked, green when unlocked.
const LOCKS = tables.Locks.rows, pinsJs = read(app, "modules", "ow-door-pins.js"), logJs = read(app, "features", "door-log", "ow-door-log.js");
for (const l of Object.keys(LOCKS)) { has(pinsJs, `${l}: '${at("Locks", l, DOT)}'`, `${l} on the floor plan`); has(logJs, `${l.toLowerCase()}: '${at("Locks", l, DARK)}'`, `${l} in the door log`); }
for (const l of ["Locked", "Unlocked"]) has(read(app, "features", "zones", "ow-zone-popup.js"), `${l}: '${at("Locks", l, DARK)}'`, `${l} in the zone pop-up`);
const lockView = new Function("haStates", "isEntityFaulted", `${/const LOCK_COLOURS[\s\S]*?\n}\n/.exec(pinsJs)[0]}return lockView;`)({ "lock.a": { state: "locked" }, "lock.b": { state: "unlocked" }, "lock.c": { state: "unavailable" }, "lock.d": { state: "jammed" }, "lock.e": { state: "locking" },
  "binary_sensor.l": { state: "off", attributes: { device_class: "lock" } }, "binary_sensor.d": { state: "off", attributes: { device_class: "door" } }, "lock.u": { state: "unknown" } }, id => id === "lock.c" || id === "lock.gone");
for (const [id, text] of [["lock.a", "Locked"], ["lock.b", "Unlocked"], ["lock.c", "Fault"], ["lock.gone", "Fault"], ["lock.u", "Unknown"], ["lock.d", "Jammed"], ["lock.e", "Unlocked"], ["binary_sensor.l", "Locked"], ["binary_sensor.d", undefined], [undefined, undefined]]) assert.strictEqual(lockView(id)?.text, text, `lock ${id}`);
const popup = read(app, "features", "zones", "ow-zone-popup.js"), buttons = read(app, "styles", "07-zone-controls.css");
for (const z of ["On", "Off", "Detecting", "Fault"]) has(popup, `${z}: '${at("Zones", z, DARK)}'`, "the zone pop-up");
for (const z of ["On", "Off"]) has(buttons, at("Zones", z, WHITE), "the zone pop-up's buttons");
for (const f of [["zones", "ow-zone-render.js"], ["status-bar", "ow-status-dropdown.js"]]) for (const z of ["On", "Detecting", "Fault"]) has(read(app, "features", ...f), `"${at("Zones", z, DOT)}"`, f[1]);
for (const [name, on, off] of Object.entries(tables["Detections on the floor plan"].rows).map(([k, r]) => [k.toLowerCase(), hex(r[0]), hex(r[1])]))
  for (const [key, colour] of [[`color_on_${name}`, on], [`color_off_${name}`, off]]) assert(new RegExp(`${key}:\\s+"${colour}"`).test(read(app, "config", "ui.yaml")), `${key} in ui.yaml`);
for (const { word, colour } of Object.values(words.KINDS)) assert.strictEqual(at("Detections in reports", word, WHITE), colour, `${word} in reports`);
console.log("Colour tests passed");
