// Tests for how alarms and zones change each other (server-modules/core/alarm-rules.js) and for the
// alarm state and trigger results built from them (server-modules/core/alarm-state.js).
// Run: node scripts/test-alarm-rules.js
const assert = require("assert");
const path = require("path");
const core = path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core");
const S = require(path.join(core, "shared"));
S.DATA_DIR = require("fs").mkdtempSync(path.join(require("os").tmpdir(), "ow-rules-"));
const { createAlarmRules, alarmStateOf } = require(path.join(core, "alarm-rules"));

const sw = id => `switch.overwatch_${id}`;
const FRONT = ["zone_front_left", "zone_front_right"].map(sw);
const ALL = [...FRONT, sw("zone_shed")];
const AF = sw("alarm_front"), AP = sw("alarm_property");

// A pretend HA: switches hold their state, and report changes (and, with the current integration,
// commands) back to the rules only after the write has returned, as the real one does.
function home({ commands = true, heldBefore = [] } = {}) {
  const ha = {}, cache = {}, events = [], timers = [];
  let clock = 0, writes = 0, saved = heldBefore;
  const told = [];
  const alarms = [
    { id: "front", entity: AF, zones: FRONT },
    { id: "property", entity: AP, zones: ALL },
  ];
  [...ALL, AF, AP].forEach(e => { ha[e] = cache[e] = "off"; });
  const turn = (entity, on) => {
    const state = on ? "on" : "off", old = ha[entity];
    ha[entity] = state;
    if (old !== state) events.push(() => {
      cache[entity] = state;
      rules.scheduleEvaluate();
      if (entity.includes("_alarm_") && old) rules.onAlarmFlip(entity, on);
    });
    if (commands) events.push(() => (entity.includes("_alarm_") ? rules.onAlarmCommand(entity, on) : rules.onZoneCommand(entity, on)));
  };
  const rules = createAlarmRules({
    listAlarms: () => alarms,
    getState: e => cache[e] || null,
    loadHeld: () => saved, saveHeld: list => { saved = list; },
    onCommand: (alarm, on) => told.push(`${alarm.id} ${on}`),
    write: (entities, on) => {
      assert(++writes < 50, "alarm rules keep writing: loop");
      entities.forEach(e => { cache[e] = on ? "on" : "off"; });
      entities.forEach(e => turn(e, on));
    },
    now: () => clock,
    setTimer: fn => { timers.push(fn); return fn; },
    clearTimer: fn => { timers.splice(timers.indexOf(fn), 1); },
  });
  const settle = () => {
    while (events.length || timers.length) (events.shift() || timers.shift())();
    clock += 60000;
  };
  const armed = entity => ha[entity] === "on";
  const stateOf = a => alarmStateOf(armed(a.entity), a.zones.length, a.zones.filter(armed).length);
  return {
    ha, cache, alarms, rules, settle, told, held: () => saved, on: () => ALL.filter(armed).length,
    level(entity, level) { assert(rules.setLevel(entity, level, true)); settle(); return this; },
    set(entities, on) { [].concat(entities).forEach(e => turn(e, on)); settle(); return this; },
    expect(front, property, note) {
      assert.deepStrictEqual(alarms.map(stateOf), [front, property], note);
      ALL.concat(AF, AP).forEach(e => assert.strictEqual(cache[e], ha[e], `${note}: ${e} out of step`));
      return this;
    },
  };
}

for (const commands of [true, false]) {
  const h = () => home({ commands });
  h().set(AF, true).expect("armed", "disarmed", "arm front: property stays Disarmed");
  h().set(AP, true).expect("armed", "armed", "arm property: front has all its zones armed");
  h().set(AP, true).set(FRONT[0], false).expect("partial", "partial", "disarm one shared zone");
  h().set(AP, true).set(AF, false).expect("disarmed", "partial", "disarm front takes its zones out of property");
  h().set(AP, true).set(FRONT[0], false).set(FRONT[0], true).expect("armed", "armed", "arm the zone again");
  h().set(ALL, true).expect("armed", "armed", "every zone armed one by one");
  h().set(AP, true).set(AP, false).expect("disarmed", "disarmed", "disarm property disarms shared zones");
  h().set(AP, true).set(ALL, false).expect("disarmed", "disarmed", "last zone disarmed turns alarms off");
  h().set(FRONT[0], true).expect("disarmed", "disarmed", "one zone armed by itself arms no alarm");
  h().set(AF, true).set(FRONT[0], false).set(FRONT[1], false).expect("disarmed", "disarmed", "front off, zone by zone");
  h().set(AP, true).set(AF, false).set(AF, true).expect("armed", "armed", "front off and on again");
}

// zonesArm false (D-102): the zones can be on while the alarm is Disarmed, and only arming it arms it.
{
  const h = () => { const x = home(); x.alarms[0].zonesArm = false; return x; };
  h().set(FRONT, true).expect("disarmed", "disarmed", "its zones on by hand");
  h().set(AP, true).expect("disarmed", "armed", "another alarm turns its zones on");
  h().set(FRONT, true).set(AF, true).expect("armed", "disarmed", "armed with its zones on already");
  h().set(AF, true).set(FRONT[0], false).set(FRONT[0], true).expect("armed", "disarmed", "stays on when a zone is turned on again");
  h().set(AF, true).set(FRONT, false).expect("disarmed", "disarmed", "last zone off disarms it");
  h().set(AF, true).set(AF, false).set(FRONT, true).expect("disarmed", "disarmed", "disarmed, then its zones on");
}

// The three levels (D-106): Disarmed with its zones on is kept, although its zones are all on.
for (const commands of [true, false]) {
  const h = () => home({ commands });
  const kept = () => h().set(AF, true).level(AF, "zones_on").expect("disarmed", "disarmed", "Armed, then Disarmed with zones on");
  assert.strictEqual(kept().on(), 2, "its zones stay on");
  assert.deepStrictEqual(kept().told, ["front true", "front false"]);
  const off = h().level(AF, "zones_on").expect("disarmed", "disarmed", "from Disarmed with zones off");
  assert.strictEqual(off.on(), 2, "its zones are turned on");
  assert.deepStrictEqual(off.told, [], "from Disarmed nobody armed or disarmed it, so a timer keeps running");
  kept().set(FRONT[0], false).set(FRONT[0], true).expect("disarmed", "disarmed", "one zone off and on again");
  kept().set(AF, true).expect("armed", "disarmed", "armed after it");
  kept().level(AF, "armed").expect("armed", "disarmed", "armed as a level");
  kept().set(AP, true).expect("armed", "armed", "arming a larger alarm");
  kept().set(FRONT, false).set(FRONT, true).expect("armed", "disarmed", "zones off, later on: as before");
  assert.strictEqual(kept().level(AF, "zones_off").expect("disarmed", "disarmed", "zones off").on(), 0);
  h().level(AP, "zones_on").expect("disarmed", "disarmed", "its zones do not arm another Disarmed alarm");
  h().set(AF, true).level(AP, "zones_on").expect("armed", "disarmed", "an Armed alarm stays Armed");
  h().set(AP, true).level(AP, "zones_on").expect("disarmed", "disarmed", "and the alarms inside it, as disarming does");
  h().set(AP, true).level(AF, "zones_on").expect("disarmed", "armed", "nor does it change a larger Armed one");
  h().set(FRONT[0], true).level(AF, "partial").expect("partial", "disarmed", "armed, leaving a zone off");
  h().level(AF, "partial").expect("armed", "disarmed", "no zone on: all are turned on");
  // A timer that disarmed a Partial alarm with its zones on puts back the same zones when it ends (#222).
  const timed = h().set(FRONT[0], true).level(AF, "partial").level(AF, "zones_on").expect("disarmed", "disarmed", "Partial, then Disarmed with zones on");
  timed.rules.set(timed.alarms[0], true, [FRONT[0]], true); timed.settle();
  timed.expect("partial", "disarmed", "back to Partial, the other zone off again");
  h().set(AF, true).level(AF, "partial").expect("armed", "disarmed", "nothing off");
}
{
  // An automation that turns on every zone still arms it, although no zone changes; one zone does not.
  const h = home().set(AP, true).level(AP, "zones_on").expect("disarmed", "disarmed", "kept");
  h.set(FRONT[0], true).expect("disarmed", "disarmed", "one zone told to turn on");
  h.set(ALL, true).expect("armed", "armed", "every zone told to turn on");
  // It outlives a restart, and is not guessed when HA has not reported everything.
  const again = home({ heldBefore: ["front"] }).set(ALL.slice(0, 1), true);
  again.set(FRONT[1], true).expect("disarmed", "disarmed", "kept over a restart");
  again.cache[FRONT[0]] = null;
  assert.strictEqual(again.rules.setLevel(AF, "zones_off"), false, "not while a zone is unknown");
  assert.strictEqual(again.rules.setLevel(AF, "loud"), false);
}

// Arming a Partial alarm: HA reports no state change, only the integration's command event.
home().set(AP, true).set(FRONT[0], false).set(AP, true).expect("armed", "armed", "re-arm a Partial alarm");

// Nothing is decided while HA has not reported every switch.
{
  const h = home().set(AP, true);
  h.cache[FRONT[0]] = null; h.cache[FRONT[1]] = null; h.cache[ALL[2]] = null;
  h.rules.evaluate();
  assert.strictEqual(h.ha[AP], "on", "missing zones must not disarm an alarm");
}
// The state outlives a rename, which gives the alarm a new switch.
{
  const h = home().set(AP, true).set(FRONT[0], false);
  h.alarms[1].entity = sw("alarm_renamed");
  h.rules.evaluate();
  assert.strictEqual(h.rules.wasOn("property"), true);
}

// Alarm state and triggers as the dashboard, the integration and the actions see them.
{
  S.nameSlug = n => String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  S.serverHaStates = {};
  const zone = (id, sensor) => ({ id, name: id, sensors: [sensor] });
  const zones = [zone("front_left", "binary_sensor.a"), zone("front_right", "binary_sensor.b"), zone("shed", "binary_sensor.c")];
  const { withChoices } = require(path.join(core, "alarm-choices"));
  const alarms = [
    { id: "front", name: "front", zone_ids: ["front_left", "front_right"] },
    { id: "property", name: "property", zone_ids: zones.map(z => z.id) },
  ].map(withChoices);
  require(path.join(core, "alarm-state"));
  Object.assign(S, {
    loadZones: () => zones, loadFloors: () => [], loadAlarms: () => alarms, loadGroups: () => [],
    alarmSelectedZones: a => zones.filter(z => a.zone_ids.includes(z.id)),
    zoneSwitchEntityIds: z => [sw(`zone_${z.id}`)], alarmSwitchEntityIds: a => [sw(`alarm_${a.id}`)],
    stateEntityOnAny: (ids, fallback) => S.serverHaStates[ids[0]] ? S.serverHaStates[ids[0]].state === "on" : fallback,
    ghostedEntityIds: () => new Set(), isTriggeredStateValue: v => v === "on", alarmSirenList: () => [],
  });
  const states = on => {
    S.serverHaStates = {};
    [...ALL, AF, AP].forEach(e => { S.serverHaStates[e] = { entity_id: e, state: on.includes(e) ? "on" : "off", attributes: {} }; });
    ["a", "b", "c"].forEach(x => { S.serverHaStates[`binary_sensor.${x}`] = { entity_id: `binary_sensor.${x}`, state: "off", attributes: { device_class: "motion" } }; });
  };
  const effective = () => S.buildAlarmEffectiveState().alarms.map(a => a.state);
  const trigger = x => {
    S.serverHaStates[`binary_sensor.${x}`].state = "on";
    const r = S.buildAlarmTriggeredState().alarms.map(a => [a.triggered_armed, a.triggered_disarmed]);
    S.serverHaStates[`binary_sensor.${x}`].state = "off";
    return r;
  };
  const ARMED = [true, false], DISARMED = [false, true], NONE = [false, false];

  states([AF, ...FRONT]);
  assert.deepStrictEqual(effective(), ["armed", "disarmed"], "a Disarmed alarm must not hold back another");
  assert.deepStrictEqual(trigger("a"), [ARMED, DISARMED], "front only, zone armed");
  states([AF, AP, FRONT[1], sw("zone_shed")]);
  assert.deepStrictEqual(effective(), ["partial", "partial"]);
  assert.deepStrictEqual(trigger("a"), [DISARMED, DISARMED], "Partial, disarmed zone");
  assert.deepStrictEqual(trigger("b"), [ARMED, ARMED], "Partial, armed zone");
  assert.deepStrictEqual(trigger("c"), [NONE, ARMED], "a zone outside an alarm does not trigger it");
  states([]);
  assert.deepStrictEqual(trigger("a"), [DISARMED, DISARMED], "all Disarmed");

  // Which list of actions a detection runs, and only for the kinds chosen there (D-099).
  let seen = [];
  S.alarmWatchers.push(rows => { seen = rows.map(r => r.others.map(z => z.zone_raw_id).join()); });
  const runs = x => {
    S.serverHaStates[`binary_sensor.${x}`].state = "on";
    const r = S.buildAlarmTriggeredState().alarms.map(a => a.triggered_zones.map(z => z.armed ? "armed" : z.runs).join());
    S.serverHaStates[`binary_sensor.${x}`].state = "off";
    return r;
  };
  states([AF, ...FRONT]);
  assert.deepStrictEqual(runs("a"), ["armed", "disarmed"], "the zone is on");
  states([AF, FRONT[1]]);
  assert.deepStrictEqual(runs("a"), ["off", "off"], "the zone is off");
  alarms[0].detection_actions = { disarmed: ["motion"], off: [] };
  assert.deepStrictEqual(runs("a"), ["", "off"], "no actions for a zone that is off");
  assert.deepStrictEqual(seen, ["front_left", "front_left"], "the report of the alarm still hears about it");
  alarms[0].trigger_filters = { motion: false };
  states(FRONT);
  assert.deepStrictEqual(runs("a"), ["disarmed", "disarmed"], "actions for what does not trigger the alarm");
  states([AF, ...FRONT]);
  assert.deepStrictEqual(runs("a"), ["", "disarmed"], "not while Armed");

  // Actions per kind while Armed (D-129): motion triggers the alarm and runs its actions, a door only triggers it, a window
  // runs actions without triggering it.
  const KINDS = ["person", "animal", "motion", "door", "window", "vehicle", "smoke", "gas", "sound"];
  const only = (...on) => Object.fromEntries(KINDS.map(k => [k, on.includes(k)]));
  const sirens = [];
  S.alarmSirenList = () => [{ id: "siren.s", armed: true, quiet: false, clearMs: null, repeatMs: 0 }];
  S.turnOffEntities = ids => sirens.push(...ids);
  Object.assign(alarms[0], { trigger_filters: only("motion", "door"), detection_actions: { armed: ["motion", "window"], disarmed: [], off: [] }, triggered_for_s: 300 });
  let on = [AF, ...FRONT];
  const now = (...open) => {
    const kinds = { a: "door", b: "motion", c: "window" };
    states(on);
    zones[0].sensors = ["binary_sensor.a", "binary_sensor.b", "binary_sensor.c"];
    zones[1].sensors = zones[2].sensors = [];
    for (const [x, device_class] of Object.entries(kinds)) Object.assign(S.serverHaStates[`binary_sensor.${x}`], { state: open.includes(device_class) ? "on" : "off", attributes: { device_class } });
    const r = S.buildAlarmTriggeredState().alarms[0];
    return [r.state, r.triggered_zones.map(z => `${z.armed ? "armed" : "-"} ${z.runs || "-"}`).join()];
  };
  const restart = () => { on = []; now(); on = [AF, ...FRONT]; };
  assert.deepStrictEqual(now("door"), ["triggered_armed", "armed -"], "triggered, without its actions");
  assert.deepStrictEqual(now(), ["triggered_armed", "armed -"]);
  assert.deepStrictEqual(now("motion"), ["triggered_armed", "armed triggered"], "something with actions while it is still Triggered starts them");
  assert.deepStrictEqual(now("door"), ["triggered_armed", "armed triggered"], "until the alarm is over");
  assert.deepStrictEqual(now(), ["triggered_armed", "armed triggered"]);
  restart();
  assert.deepStrictEqual(now("motion"), ["triggered_armed", "armed triggered"], "and the other way round");
  assert.deepStrictEqual(now("door"), ["triggered_armed", "armed triggered"]);
  restart();
  assert.deepStrictEqual(now("window"), ["clear", "- armed"], "actions, but not triggered, and neither sensor turns on");
  assert.deepStrictEqual(now("door", "window"), ["triggered_armed", "armed -,- armed"], "both at once in one zone");
  restart();
  alarms[0].entry_delay_s = 60;
  assert.deepStrictEqual(now("motion"), ["pending", "armed -"], "nothing runs during the entry delay");
  restart(); alarms[0].entry_delay_s = 0;
  alarms[0].detection_actions.armed = ["motion", "door"];
  assert.deepStrictEqual(now("door"), ["triggered_armed", "armed -"], "where all of them run actions, being Triggered is enough");
  restart();
  // Only the zone where something is detected (D-130): a zone joins when it does, and stays until the alarm is over.
  S.alarmActsPerZone = () => true;
  const joined = (...x) => {
    states(on);
    zones[0].sensors = ["binary_sensor.a"]; zones[1].sensors = ["binary_sensor.b"];
    for (const y of x) S.serverHaStates[`binary_sensor.${y}`].state = "on";
    return S.buildAlarmTriggeredState().alarms[0].triggered_zones.filter(z => z.runs === "triggered_zone").map(z => z.zone_raw_id).join();
  };
  alarms[0].detection_actions.armed = ["motion"];
  assert.deepStrictEqual([joined("a"), joined("b"), joined()], ["front_left", "front_left,front_right", "front_left,front_right"]);
  S.alarmEndsPerZone = () => true;   // and with a row for now only (D-132)
  const nowIn = (...x) => { joined(...x); return S.buildAlarmTriggeredState().alarms[0].triggered_zones.filter(z => z.runs === "triggered_now").map(z => z.zone_raw_id).join(); };
  alarms[0].triggered_for_s = 60;
  assert.deepStrictEqual([nowIn("a", "b"), nowIn("b"), nowIn(), nowIn("a")], ["front_left,front_right", "front_right", "", "front_left"]);
  alarms[0].triggered_for_s = 0; S.alarmEndsPerZone = () => false; joined("a");
  on = [AF, FRONT[1]];
  assert.strictEqual(joined("b"), "front_right", "a zone that is turned off leaves");
  on = []; assert.strictEqual(joined("a"), ""); on = [AF, ...FRONT];
  alarms[0].entry_delay_s = 60; assert.strictEqual(joined("a"), "", "not during the entry delay"); alarms[0].entry_delay_s = 0;
  on = []; joined(); on = [AF, ...FRONT];
  const older = withChoices({ trigger_filters: only("motion"), detection_actions: { disarmed: [], off: [] } });
  assert.deepStrictEqual(older.detection_actions.armed, ["motion"], "an alarm from before runs its actions for what triggers it");
}
console.log("alarm rules ok");
process.exit(0);
