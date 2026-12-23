// A renamed zone's new Home Assistant switch starts as the old one was (#60):
// routes/zones-pins.js noteZoneRename records it, /ow/ha-entities hands it to the integration.
// Run: node scripts/test-zone-rename.js
"use strict";
process.env.OW_NO_TIMERS = "1";
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const base = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules");
const S = require(path.join(base, "core", "shared"));
require(path.join(base, "core", "ha-registry-states"));
const route = require(path.join(base, "routes", "zones-pins"));
route.init({ fs, path });
const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "ow-rename-"));
const file = path.join(tmp, "zone_z1.yaml");
const yaml = name => `id: z1\nname: "${name}"\ncolor: "#0096ff"\n`;

// A disarmed zone renamed: its new switch starts off.
fs.writeFileSync(file, yaml("Front Gate"));
S.serverHaStates = { "switch.overwatch_zone_front_gate": { state: "off" } };
route.noteZoneRename(file, yaml("Front G"));
assert.strictEqual(S.zoneStartArmed.z1, false);
// Half-typed names in between have no switch yet: the state from the real old switch stays.
fs.writeFileSync(file, yaml("Front G"));
route.noteZoneRename(file, yaml("Front Gates"));
assert.strictEqual(S.zoneStartArmed.z1, false);
// An armed zone renamed: on.
fs.writeFileSync(file, yaml("Back"));
S.serverHaStates = { "switch.overwatch_zone_back": { state: "on" } };
route.noteZoneRename(file, yaml("Back Yard"));
assert.strictEqual(S.zoneStartArmed.z1, true);
// No rename (same switch name), or a new zone: nothing recorded.
delete S.zoneStartArmed.z1;
fs.writeFileSync(file, yaml("Back Yard"));
route.noteZoneRename(file, yaml("back-yard"));
route.noteZoneRename(path.join(tmp, "zone_new.yaml"), yaml("New"));
assert.strictEqual(S.zoneStartArmed.z1, undefined);

console.log("Zone rename tests passed");
