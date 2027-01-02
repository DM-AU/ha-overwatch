// Doors and movement sensors chosen by floor, group, zone or one by one (features/alarms/ow-alarm-sensor-picker.js, D-142).
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const app = path.join(__dirname, "..", "ha-overwatch", "overwatch");
const P = require(path.join(app, "features/alarms/ow-alarm-sensor-picker.js"));

const st = (name, device_class) => ({ state: "off", attributes: { friendly_name: name, device_class } });
const states = {
  front: st("Front contact", "opening"), lock: st("Lock"), hold: st("Hold"), side: st("Side", "door"), back: st("Back contact", "door"), fridge: st("Fridge door", "door"), horn: st("Gate Car horn detected"), bell: st("Gate Doorbell", "occupancy"),
  hall: st("Hall", "motion"), hall2: st("Hall copy", "motion"), cat: st("Hall Animal detected"), seen: st("Hall Person detected"), ghost: st("Ghost", "motion"), fresh: st("New motion", "motion"), yard: st("Yard Person detected"),
  "binary_sensor.wifi": st("Wifi", "connectivity"), "binary_sensor.other": st("Another door", "door"), "binary_sensor.overwatch_x": st("Own", "motion"), "light.x": st("Lamp"), "binary_sensor.doors": { state: "off", attributes: { friendly_name: "All doors", entity_id: ["front"] } },
};
const home = {
  floors: [{ id: "g", name: "Ground" }, { id: "l", name: "Lower" }],
  groups: [{ id: "house", name: "House", zone_ids: ["entry", "garage", "cellar"] }],
  zones: [
    { id: "entry", name: "Entry", sensors: ["hall", "hall2", "ghost", "horn", "bell", "fresh", "seen", "cat", "back"], ha_excluded_entities: ["ghost", "hold"] },
    { id: "garage", name: "Garage", floor_id: "g", sensors: [] }, { id: "cellar", name: "Cellar", floor_id: "l", sensors: [] },
    { id: "yard", name: "Yard", floor_id: "g", outside: true, sensors: ["yard"] },
  ],
  pins: [{ name: "Front door", sensor_entity: "front", zone_ids: ["entry", "yard"] }, { name: "Front lock", control_entity: "lock", zone_id: "entry" }, { name: "Front hold open", sensor_entity: "hold", zone_id: "entry" }, { name: "Side door", sensor_entity: "side", zone_id: "garage" }],
  waiting: id => new Set(id === "entry" ? ["fresh"] : []),
  copies: id => (["hall", "hall2"].includes(id) ? ["hall", "hall2"] : [id]),
};
const scope = (zone_ids = [], group_ids = [], floor_ids = []) => ({ floor_ids, group_ids, zone_ids });
const names = (kind, h = home) => P.listed(states, kind, h).map(r => `${r.name}: ${r.zones}`);

// The doors of the Zone Editor, less what is ghosted or waits, and nothing that only looks like one (D-141).
assert.deepStrictEqual(names("doors"), ["Front door: entry,yard", "Front lock: entry", "Side door: garage"]);
// Movement inside: no sounds, doorbell or animals, one for the copies of a merged camera, nothing of a zone outside.
assert.deepStrictEqual(names("motion"), ["Hall: entry", "Hall Person detected: entry"]);

// What counts now: what is ticked one by one, and all that the ticked zones have.
const expand = (part, h = home) => { const r = P.expand(part, states, h); return [r.doors, r.motion]; };
assert.deepStrictEqual(expand({ doors: ["side", "gone"], motion: ["yard"] }), [["side", "gone"], ["yard"]], "no zones ticked: as it was");
assert.deepStrictEqual(expand({ minutes: 5, doors: ["binary_sensor.other"], doors_in: scope(["entry"]), motion: [], motion_in: scope([], [], ["g"]) }), [["binary_sensor.other", "front", "lock"], ["hall", "seen"]]);
assert.deepStrictEqual(expand({ doors: [], doors_in: scope(["*"]), motion: [] })[0], ["front", "lock", "side"]);
assert.deepStrictEqual(expand({ doors: [], doors_in: scope([], ["house@g"]), motion: [] })[0], ["front", "lock", "side"]);
const more = { ...home, pins: [...home.pins, { name: "New door", sensor_entity: "new", zone_id: "garage" }] };
assert.deepStrictEqual(expand({ doors: [], doors_in: scope(["garage"]), motion: [] }, more)[0], ["new", "side"], "a door added to the zone later counts");

// Ticking.
const rows = P.listed(states, "doors", home), pick = (sel, type, id, on) => P.choose(sel, rows, home, type, id, on);
assert.deepStrictEqual(pick({ ids: ["front", "side", "gone"], scope: null }, "zone", "entry", true), { ids: ["side", "gone"], scope: scope(["entry"]) }, "a ticked zone has no ticks of its own");
assert.deepStrictEqual(pick({ ids: [], scope: scope(["entry"]) }, "item", "front", false), { ids: ["lock"], scope: scope() }, "one taken out: the rest stays, one by one");
assert.deepStrictEqual(pick({ ids: [], scope: scope([], ["house"]) }, "item", "side", false).scope, scope(["entry"], ["house@l"]), "its group is split as under Where");
assert.deepStrictEqual(pick({ ids: ["side"], scope: scope(["entry"]) }, "zone", "entry", false), { ids: ["side"], scope: scope() });
assert.deepStrictEqual(pick({ ids: ["side", "gone"], scope: null }, "zone", "garage", false), { ids: ["gone"], scope: scope() }, "unticking a partly ticked zone leaves none of it");
assert.deepStrictEqual(pick({ ids: ["side"], scope: scope(["entry"]) }, "all", "", false), { ids: [], scope: scope() });
assert.deepStrictEqual(P.choose({ ids: ["hall2"], scope: null }, P.listed(states, "motion", home), home, "item", "hall", false).ids, [], "any copy of a merged camera");

// The rows.
const tree = (kind, sel, open = true) => P.tree(states, kind, sel, home, () => open).rows.map(r => `${" ".repeat(r.pad / 22)}${{ on: "[x]", some: "[-]", off: "[ ]" }[r.state]} ${r.name}${r.note ? ` | ${r.note}` : ""}`);
assert.deepStrictEqual(tree("doors", { ids: ["side"], scope: null }), [
  "[-] Everywhere | 1 of 3 doors", "[-] Ground | 1 of 3 doors", " [-] House | 1 of 3 doors", "  [ ] Entry | 2 doors", "   [ ] Front door", "   [ ] Front lock", "  [-] Garage | 1 of 1 door", "   [x] Side door", " [ ] Yard | 1 door", "  [ ] Front door"]);
assert.deepStrictEqual(tree("doors", { ids: [], scope: scope(["entry", "cellar"]) }, false), ["[-] Everywhere | 2 of 3 doors", "[-] Ground | 2 of 3 doors", "[-] Lower"]);
assert.deepStrictEqual(tree("doors", { ids: [], scope: scope(["cellar"]) }).slice(-3), ["[-] Lower", " [-] House", "  [x] Cellar | No door yet, and any added later"]);
assert.deepStrictEqual(tree("motion", { ids: [], scope: scope(["entry"]) }, false), ["[-] Ground | 2 of 2 movement sensors"], "no Everywhere for movement");

// What was ticked before and is not in the rows stays in sight, and says why.
const strays = (kind, ids) => P.strays(states, kind, { ids }, home, P.listed(states, kind, home)).map(r => `${r.name}: ${r.note}`);
assert.deepStrictEqual(strays("doors", ["front", "hold", "gone", "binary_sensor.wifi"]), ["Front hold open: Ignored in the Zone Editor", "gone: Not in Home Assistant now", "Wifi: Not a door in the Zone Editor"]);
assert.deepStrictEqual(strays("motion", ["hall2", "cat", "yard", "front"]), ["Front door: Not a movement sensor in the Zone Editor", "Hall Animal detected: Detects animals", "Yard Person detected: In a zone marked as outside"]);
const other = kind => P.others(states, kind, ["front"]).map(r => r.name);
assert.deepStrictEqual(other("doors").slice(0, 2), ["All doors", "Another door"], "doors first");
assert.ok(other("doors").includes("Wifi") && !other("doors").includes("Own") && !other("doors").includes("Lamp"));
assert.ok(!other("motion").includes("All doors"), "a group with only doors can never count as movement");
assert.strictEqual(P.words(states, { ids: ["side", "gone"], scope: scope(["entry"], ["house@g"]) }, home), "House (Ground), Entry and 2 more");

// On the server: added to what the alarm pause and the rules are given, and never to what is saved.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-sensors-"));
  const S = require(path.join(app, "server-modules/core/shared"));
  const alarms = [{ id: "a", pause: { minutes: 5, doors: [], doors_in: scope(["garage"]), motion: ["hall"] }, auto: { mode: "on", doors: ["front"], motion: [], motion_in: scope(["entry"]) } }, { id: "b", pause: { minutes: 1, doors: ["front"], motion: ["hall"] } }];
  Object.assign(S, { DATA_DIR: dir, dataVersion: 1, serverHaStates: states, loadAlarms: () => alarms, loadZones: () => home.zones, loadGroups: () => home.groups, loadFloors: () => home.floors, loadPins: () => pins,
    deviceInbox: () => ({ decide: [{ zone_id: "entry", entities: [{ id: "fresh" }] }] }) });
  let pins = home.pins;
  const { alarmsWithSensors } = require(path.join(app, "server-modules/core/alarm-sensors"));
  const [a, b] = alarmsWithSensors();
  assert.deepStrictEqual([a.pause.doors, a.pause.motion, a.auto.doors, a.auto.motion], [["side"], ["hall"], ["front"], ["hall", "hall2", "seen"]]);
  assert.deepStrictEqual(b.pause, alarms[1].pause);
  assert.deepStrictEqual(alarms[0].pause.doors, []);
  pins = more.pins;
  assert.deepStrictEqual(alarmsWithSensors()[0].pause.doors, ["side"], "not worked out again at every state change");
  S.dataVersion = 2;
  assert.deepStrictEqual(alarmsWithSensors()[0].pause.doors, ["new", "side"], "but at once after something was saved");

  // A page from before this version does not know the ticked zones: they stay.
  require(path.join(app, "server-modules/core/zones-pins-floors"));
  const [old] = S.withNewerChoices([{ id: "a", pause: { minutes: 9, doors: ["x"], motion: [] }, auto: { mode: "on", doors: [], motion: [], motion_in: scope() } }], alarms);
  assert.deepStrictEqual([old.pause.doors_in, old.auto.motion_in], [scope(["garage"]), scope()]);
  // Nor who is let in (D-145).
  const withGate = [{ id: "a", let_in: { gates: ["g"] } }];
  assert.deepStrictEqual(S.withNewerChoices([{ id: "a" }], withGate)[0].let_in, { gates: ["g"] });
  // Nor how it arms again, or that being let in was unticked (D-149).
  const later = [{ id: "a", rearm: "quiet", let_in: { gates: ["g"], off: true } }];
  assert.deepStrictEqual(S.withNewerChoices([{ id: "a", let_in: { gates: ["g", "h"] } }], later)[0], { id: "a", rearm: "quiet", let_in: { gates: ["g", "h"], off: true } });
  assert.deepStrictEqual(S.withNewerChoices([{ id: "a", rearm: "time", let_in: { gates: ["g"], off: false } }], later)[0], { id: "a", rearm: "time", let_in: { gates: ["g"], off: false } });
  assert.deepStrictEqual(S.withNewerChoices([{ id: "a", let_in: { gates: [] } }], withGate)[0].let_in, { gates: [] });
  fs.rmSync(dir, { recursive: true });
}
console.log("sensor picker ok");
