/* HA Overwatch server: an alarm changes its own level by rules (D-111), and the Guests switch they look at.
 * For each alarm the first line that is true counts: everyone is out, someone is in its area, someone is home at night,
 * someone is home by day. Each line has a level (LEVELS in alarm-rules.js) or "none", which leaves the alarm as it is.
 * The rules act when the answer changes, not all the time, so they never fight a person or another automation. A change by
 * hand holds until everyone leaves, someone arrives, or night starts or ends.
 * createAlarmAuto() has no I/O, so scripts/test-alarm-auto.js can run it without HA. */

const TICK_MS = 5000;
const OUT_FOR_MS = 2 * 60000;        // away this long before it counts: a phone can lose its place for a moment
const SEEN_WITHIN_MS = 60000;        // as in alarm-pause.js: how long after the inside sensor clears a door still counts
const STUCK_MS = 60 * 60000;         // a sensor that is on longer than this without a change is not someone moving
const TELL_MS = 60 * 60000;          // a door that keeps an area in use for this long without movement: people are told
const KEEP_LOG = 400;
const DEFAULT_STILL_MIN = 15;
const RANK = { zones_off: 0, zones_on: 1, armed: 2 };
const DEFAULTS = {
  outside: { out: "armed", area: "zones_off", night: "armed", day: "zones_on" },
  inside: { out: "armed", area: "none", night: "zones_off", day: "zones_off" },
};
// Outside only when all its zones are: arming an alarm by night that also has zones inside would arm people at home.
const placeOf = zones => (zones.length && zones.every(z => z.outside) ? "outside" : "inside");
const levelsOf = (auto, place) => Object.fromEntries(Object.entries(DEFAULTS[place]).map(([line, level]) => {
  const own = auto?.levels?.[line];
  return [line, own === "none" || own in RANK ? own : level];
}));
const modeOf = auto => (["report", "on"].includes(auto?.mode) ? auto.mode : "off");

/* deps: listAlarms() -> [{ id, entity, auto, place: "inside" | "outside", zones: [zone switch], movement: [sensor in its zones] }]
 *       auto: { mode: "off" | "report" | "on", levels, people: [person], doors, motion: [entity], still_min, guests: "cap" | "arm" }
 *       getState(entity) -> state or undefined, changedAt(entity) -> ms or null, nameOf(entity), people() -> [every person entity]
 *       isActive(state), movementIn(entity) -> [entity]
 *       isTriggered(id), hasTimer(id), connected()
 *       setLevel(alarm, level, why, keep: [alarm id]) -> false when HA has not reported the alarm yet
 *       stillOpen(id, doors: [entity])  optional: a door has kept the area in use for an hour
 *       load() -> saved or null, save(saved), loadLog() -> [entry], saveLog([entry]), now() */
function createAlarmAuto(deps) {
  const now = deps.now || Date.now;
  const known = state => !!state && !["unavailable", "unknown"].includes(state);
  const saved = deps.load() || {};
  const alarms = new Map(Object.entries(saved.alarms || {})); // id -> { mode, key, last, held, area: { last, why, doors, open } }
  const people = new Map(Object.entries(saved.people || {})); // person -> { home, since }
  let guests = saved.guests?.on ? saved.guests : { on: false };
  let log = deps.loadLog() || [];
  let written = JSON.stringify(saved);
  const lastSeen = new Map();   // inside sensor -> when its detection ended

  function save() {
    const data = { guests, people: Object.fromEntries(people), alarms: Object.fromEntries(alarms) }, text = JSON.stringify(data);
    if (text === written) return;
    written = text;
    deps.save(data);
  }
  const memo = id => { if (!alarms.has(id)) alarms.set(id, {}); return alarms.get(id); };
  const ruled = () => deps.listAlarms().filter(a => modeOf(a.auto) !== "off");
  const usesArea = a => levelsOf(a.auto, a.place).area !== "none";
  const personsOf = a => (a.auto.people?.length ? a.auto.people : deps.people());
  const guestsOn = () => guests.on && !(guests.until && guests.until <= now());

  // Who came home since the last look. Someone whose place is unknown stays where they were.
  function lookForArrivals() {
    const came = [];
    for (const id of new Set([...deps.people(), ...ruled().flatMap(personsOf)])) {
      const state = deps.getState(id);
      if (!known(state)) continue;
      const home = state === "home", before = people.get(id);
      if (before?.home === home) continue;
      if (before && home && now() - before.since >= OUT_FOR_MS) came.push(id);
      people.set(id, { home, since: now() });
    }
    return came;
  }

  // true: someone is home, false: everyone is out, null: not known, or not for long enough yet.
  function someoneHome(alarm) {
    const states = personsOf(alarm).map(id => (known(deps.getState(id)) ? people.get(id) : null));
    if (states.some(p => p?.home)) return true;
    return !states.length || states.includes(null) || states.some(p => !p || now() - p.since < OUT_FOR_MS) ? null : false;
  }

  const moving = alarm => alarm.movement.some(id => {
    const state = deps.getState(id);
    return known(state) && deps.isActive(state) && now() - (deps.changedAt(id) ?? now()) < STUCK_MS;
  });
  // A door they went through that is still open: the area is not secured (D-144).
  const openDoors = area => (area.doors || []).filter(id => known(deps.getState(id)) && deps.isActive(deps.getState(id)));
  const stillMs = alarm => (Number(alarm.auto.still_min) > 0 ? Math.min(Number(alarm.auto.still_min), 240) : DEFAULT_STILL_MIN) * 60000;
  function inArea(alarm) {
    const own = memo(alarm.id);
    if (!own.area) return false;
    const open = openDoors(own.area);
    if (moving(alarm) || (own.area.open && !open.length)) own.area.last = now();   // the time starts again when the last one closes
    if (!open.length) { delete own.area.open; delete own.area.told; }
    else {
      own.area.open = true;
      if (!own.area.told && modeOf(alarm.auto) === "on" && now() - own.area.last >= TELL_MS) { own.area.told = true; deps.stillOpen?.(alarm.id, open); }
      return true;
    }
    if (now() - own.area.last < stillMs(alarm)) return true;
    delete own.area;
    return false;
  }

  // What the rules say now: { level, why }, or null when that can't be told or the line leaves the alarm alone.
  function answer(alarm) {
    const home = someoneHome(alarm);
    if (home === null) return null;
    const levels = levelsOf(alarm.auto, alarm.place), sun = deps.getState("sun.sun"), night = sun === "below_horizon", isGuests = guestsOn();
    const area = usesArea(alarm) && inArea(alarm) && { level: levels.area, why: memo(alarm.id).area.why };
    const out = !home && { level: levels.out, why: "everyone is out" };
    // With guests, someone can be in the area while everyone who lives here is out.
    let found = isGuests ? area || out : out || area;
    if (!found) {
      if (!known(sun)) return null;
      found = night ? { level: levels.night, why: "it is night and someone is home" } : { level: levels.day, why: "someone is home by day" };
    }
    if (found.level === "none") return null;
    if (isGuests && found.level === "armed" && alarm.auto.guests !== "arm") return { level: "zones_on", why: `${found.why}, but no more than this while Guests is on` };
    return found;
  }

  // The level it has now, or null while HA has not reported it all. "mixed": Disarmed with some of its zones on.
  function levelNow(alarm) {
    const on = deps.getState(alarm.entity), zones = alarm.zones.map(deps.getState);
    if (!["on", "off"].includes(on) || !zones.length || zones.some(z => z !== "on" && z !== "off")) return null;
    const lit = zones.filter(z => z === "on").length;
    return on === "on" ? (lit === zones.length ? "armed" : "partial") : lit === zones.length ? "zones_on" : lit ? "mixed" : "zones_off";
  }

  // Alarms that this one must not touch when it goes to a level: changed by hand, or smaller ones with a rule that says
  // something else. The smaller alarm decides about its own zones; of two that overlap, the higher level wins.
  function keepFor(alarm, level, said) {
    const own = new Set(alarm.zones);
    return ruled().filter(b => {
      if (b.id === alarm.id || modeOf(b.auto) !== "on" || !b.zones.some(z => own.has(z))) return false;
      if (memo(b.id).held) return true;
      const theirs = said.get(b.id)?.level;
      if (!theirs || theirs === level) return false;
      const smaller = b.zones.length < alarm.zones.length && b.zones.every(z => own.has(z));
      const larger = alarm.zones.length < b.zones.length && alarm.zones.every(z => b.zones.includes(z));
      return smaller || (!larger && RANK[theirs] > RANK[level]);
    }).map(b => b.id);
  }

  function note(alarm, said, before) {
    log.push({ at: now(), alarm_id: alarm.id, level: said.level, why: said.why, did: modeOf(alarm.auto) === "on", was: before });
    log = log.slice(-KEEP_LOG);
    deps.saveLog(log);
  }

  function evaluate() {
    if (!deps.connected()) return;
    if (guests.on && !guestsOn()) guests = { on: false };
    const came = lookForArrivals(), list = ruled(), night = deps.getState("sun.sun"), said = new Map();
    for (const id of alarms.keys()) if (!list.some(a => a.id === id)) alarms.delete(id);
    for (const alarm of list) {
      const own = memo(alarm.id), home = someoneHome(alarm);
      if (own.mode !== modeOf(alarm.auto)) { own.mode = modeOf(alarm.auto); delete own.last; delete own.held; }
      const arrived = came.filter(id => personsOf(alarm).includes(id));
      if (arrived.length && usesArea(alarm)) own.area = { ...own.area, last: now(), why: `${deps.nameOf(arrived[0])} just came home` };
      // Everyone left, or night started or ended: a change made by hand no longer holds.
      const key = home === null || !known(night) ? own.key : `${home ? "home" : "out"} ${night}`;
      if (arrived.length || key !== own.key) { if (own.key || arrived.length) { delete own.held; delete own.last; } own.key = key; }
      const found = answer(alarm);
      if (found) said.set(alarm.id, found);
    }
    // The lowest first, so that a level that turns zones on has the last word.
    const todo = list.filter(a => said.has(a.id) && !memo(a.id).held && memo(a.id).last !== said.get(a.id).level)
      .sort((a, b) => RANK[said.get(a.id).level] - RANK[said.get(b.id).level]);
    for (const alarm of todo) {
      const own = memo(alarm.id), next = said.get(alarm.id), before = levelNow(alarm);
      if (before === null) continue;
      if (own.mode === "on") {
        // A timer has its own end, and a triggered alarm is for a person to disarm: look again after that.
        if (deps.hasTimer(alarm.id) || deps.isTriggered(alarm.id)) continue;
        if (before !== next.level && deps.setLevel(alarm, next.level, next.why, keepFor(alarm, next.level, said)) === false) continue;
      }
      own.last = next.level;
      if (own.mode === "report" || before !== next.level) note(alarm, next, before);
    }
    save();
  }

  // Only a change that was really seen counts, as in alarm-pause.js. Call it before the new state is stored.
  function onState(entity, from, to) {
    if (!known(from) || from === to) return;
    const was = deps.isActive(from), is = known(to) && deps.isActive(to);
    if (was && !is && known(to)) lastSeen.set(entity, now());
    if (was === is) return;
    for (const alarm of ruled()) {
      const own = memo(alarm.id);
      if (own.area && alarm.movement.includes(entity)) own.area.last = now();
      if (is && usesArea(alarm) && (alarm.auto.doors || []).includes(entity)) {
        const doors = [...new Set([...(own.area?.doors || []), entity])];
        if (seenInside(alarm.auto.motion || [])) own.area = { ...own.area, last: now(), why: `${deps.nameOf(entity)} opened after movement inside`, doors };
        else if (own.area?.doors) own.area.doors = doors;
      }
    }
  }
  const seenInside = sensors => sensors.flatMap(deps.movementIn).some(id => {
    const state = deps.getState(id);
    return (known(state) && deps.isActive(state)) || now() - (lastSeen.get(id) ?? -Infinity) <= SEEN_WITHIN_MS;
  });

  // Someone was let in at a gate or door (gate-access.js). Returns the level that these rules now give the alarm because of it,
  // or null when they leave that to a timer.
  function onAccess(id, why, door) {
    const alarm = ruled().find(a => a.id === id);
    if (!alarm || !usesArea(alarm)) return null;
    const own = memo(id);
    own.area = { ...own.area, last: now(), why, doors: [...new Set([...(own.area?.doors || []), ...(door ? [door] : [])])] };
    delete own.held; delete own.last;   // as when someone comes home
    const level = levelsOf(alarm.auto, alarm.place).area;
    return modeOf(alarm.auto) === "on" && level !== "armed" && answer(alarm)?.why === why ? level : null;
  }

  // A person changed these zones, or the alarm that has them.
  function onHand(zones) {
    for (const alarm of ruled()) if (alarm.zones.some(z => zones.includes(z))) memo(alarm.id).held = true;
    save();
  }

  // until: ms, or null for as long as someone leaves it on.
  function setGuests(on, until, by) {
    if (on && until && !(until > now())) { const e = new Error("That time is over already"); e.status = 400; throw e; }
    guests = on ? { on: true, until: until || null, by: by || null } : { on: false };
    save();
  }

  // What a dashboard shows for each alarm with rules.
  const status = () => ruled().map(a => ({ alarm_id: a.id, mode: modeOf(a.auto), held: !!alarms.get(a.id)?.held, why: answer(a)?.why || null, level: answer(a)?.level || null }));

  return {
    evaluate, onState, onAccess, onHand, setGuests, status,
    // Does a change of this entity change what the rules say? Then there is no need to wait for the next look.
    ruledBy: id => (id === "sun.sun" || id.startsWith("person.") || ruled().some(a => a.auto.doors?.includes(id) && usesArea(a))),
    guests: () => (guestsOn() ? { on: true, until: guests.until ? new Date(guests.until).toISOString() : null } : { on: false, until: null }),
    log: () => log,
    // The rules look at this door for this alarm themselves, so its pause must not disarm and arm it as well.
    ownsDoor: (id, door) => ruled().some(a => a.id === id && modeOf(a.auto) === "on" && usesArea(a) && (a.auto.doors || []).includes(door)),
  };
}

/* When Guests ends, in the home's time zone. choice: "3h", "tonight" or "tomorrow" (11 pm), or a wall clock time "2026-12-31T18:00". */
const GUESTS_END = "23:00";
function guestsUntil(choice, timeZone, at = Date.now()) {
  if (choice === "3h") return at + 3 * 3600000;
  const wall = ms => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(ms).map(x => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  };
  const toMs = text => {
    const want = Date.parse(`${text}:00Z`);
    let ms = want;
    for (let i = 0; i < 3; i++) ms += want - Date.parse(`${wall(ms)}:00Z`);
    return ms;
  };
  if (choice === "tonight" || choice === "tomorrow") {
    const day = new Date(Date.parse(`${wall(at).slice(0, 10)}T00:00:00Z`) + (choice === "tomorrow" ? 86400000 : 0)).toISOString().slice(0, 10);
    return toMs(`${day}T${GUESTS_END}`);
  }
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(String(choice)) || Number.isNaN(Date.parse(`${choice}:00Z`))) { const e = new Error("Choose when Guests ends"); e.status = 400; throw e; }
  return toMs(choice);
}

module.exports = { createAlarmAuto, guestsUntil, placeOf, levelsOf, modeOf, TICK_MS, DEFAULTS };
