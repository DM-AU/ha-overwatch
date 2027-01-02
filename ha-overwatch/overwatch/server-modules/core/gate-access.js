/* HA Overwatch server: an alarm is disarmed when someone is let in at a gate or door with access control (D-145).
 * Home Assistant has an event entity for each such door. Both UniFi Access integrations are known: Home Assistant's own, with
 * access_granted and access_denied, and the HACS one, with entry and exit events and a result. Only access that was granted to
 * someone counts: never a denied attempt, a door that just opens, or an exit button.
 * Any other door that Home Assistant can open, such as a garage door, counts when it opens right after Home Assistant was told to
 * open it (D-146). Home Assistant hears nothing of a wall button, a remote or a key, so those never look like that.
 * createGateAccess() has no I/O, so scripts/test-gate-access.js can run it without HA. gate-access-run.js runs it on the live home. */

const FRESH_MS = 30000;      // Home Assistant repeats the last event after a restart: an older one is not someone coming in
const CALL_MS = 20000;       // the event of a door opened from Home Assistant follows the press within this time
const WAS_OPEN_MS = 10000;   // the door's own sensor can be ahead of the event by a moment
const TYPES = ["access_granted", "unifi_access_entry"];
const AT_THE_DOOR = /face|pin|nfc|card|touch|finger|palm|qr|plate|wallet|hand.?wave|code/i;
const NOBODY = /^(|-|n\/?a|none|null|unknown|request.to.exit|rex|exit button)$/i;
const DEFAULT_MINUTES = 15;
// What opens a door in Home Assistant: the gate's own kinds, and a relay or helper that someone made the control of a door.
const OPENS = { lock: ["unlock", "open"], button: ["press"], cover: ["open_cover", "toggle"] };
const RELAYS = { switch: ["turn_on", "toggle"], input_boolean: ["turn_on", "toggle"], input_button: ["press"], homeassistant: ["turn_on", "toggle"] };

const isGate = state => !!state && (state.attributes?.event_types || []).some(t => TYPES.includes(t));
const same = name => String(name || "").trim().toLowerCase();

/* What an access event says: { at, person: name or null, atDoor }, or null when it is not access granted to come in. */
function readAccess(state) {
  if (!isGate(state)) return null;
  const a = state.attributes, at = Date.parse(state.state), way = String(a.authentication || "");
  const granted = a.event_type === "access_granted" ? (a.result == null || a.result === "ACCESS")
    : ["unifi_access_entry", "unifi_access_access"].includes(a.event_type) && a.result === "ACCESS";
  if (!granted || Number.isNaN(at) || /^(exit|out)/i.test(a.direction || "") || /exit|\brex\b/i.test(way)) return null;
  const person = String(a.actor || "").trim();
  return { at, person: NOBODY.test(person) ? null : person, atDoor: AT_THE_DOOR.test(way) };
}

// An alarm's own minutes, or what its first "Disarm for" button has.
const minutesOf = alarm => {
  const own = alarm.let_in?.minutes, first = (alarm.timer_steps || []).map(Number).find(n => n > 0);
  return Math.min(own === undefined || own === null ? first || DEFAULT_MINUTES : Number(own) || 0, 24 * 60);
};

/* deps: listAlarms() -> [{ id, timer_steps, let_in: { gates: [event entity, or id of an openable door], minutes, who: "any" | "listed", people: [name], ha, off } }]
 *         off: true: unticked in the editor, which keeps the rest; ha: false: opening it from Home Assistant does not count
 *       doorOf(gate) -> the sensor that says whether it is open, or null; deviceOf(entity) -> device id or null
 *       openable() -> [{ id, door: its sensor or lock, watch: [entity], openers: [entity] }]  doors without access control that
 *         Home Assistant can open: one is open when an entity in watch is; isOpen(state) -> bool
 *       openSince(door) -> ms since when it is open, or null when it is closed or not known
 *       isArming(id) -> bool, nameOf(entity), now()
 *       letIn(id, minutes, { gate, door, why, by }), learn(name): a person who was let in */
function createGateAccess(deps) {
  const now = deps.now || Date.now;
  let calls = [];               // gates opened from Home Assistant: { relay, entities, devices, at, by }
  const done = new Map();       // gate -> the time of the last event that counted

  // Someone pressed something in Home Assistant, or an automation did. by: "by Sam in Home Assistant"
  function onCall({ domain, service, service_data: data = {} }, by) {
    const relay = !!RELAYS[domain]?.includes(service);
    if (!relay && !OPENS[domain]?.includes(service)) return;
    calls = calls.filter(c => now() - c.at <= CALL_MS);
    calls.push({ relay, entities: [].concat(data.entity_id || []), devices: [].concat(data.device_id || []), at: now(), by });
  }
  function callFor(gate) {
    const device = deps.deviceOf(gate);
    return device && calls.findLast(c => !c.relay && now() - c.at <= CALL_MS && (c.devices.includes(device) || c.entities.some(e => deps.deviceOf(e) === device)));
  }

  // Call it before the new state is stored, as alarm-pause.js, so that the gate does not trigger the alarm first.
  function onState(gate, state, from) {
    if (!isGate(state)) { if (calls.length) onOpened(gate, state?.state, from); return; }
    const access = readAccess(state);
    if (!access || Math.abs(now() - access.at) > FRESH_MS || done.get(gate) >= access.at) return;
    done.set(gate, access.at);
    const call = access.atDoor ? null : callFor(gate), name = deps.nameOf(gate);
    if (!call && !access.person && !access.atDoor) return;
    if (!call && access.person) deps.learn?.(access.person);
    const door = deps.doorOf(gate), since = door ? deps.openSince(door) : null;
    // The same press also closes many gates. Someone who armed the alarm and drove off must not disarm it with that.
    if (!access.atDoor && since !== null && now() - since > WAS_OPEN_MS) return;
    const why = call ? `${name} was opened ${call.by}` : `${access.person || "Someone"} was let in at ${name}`;
    letInAt(gate, door, why, call, access.person);
  }

  function onOpened(entity, to, from) {
    const known = s => !!s && !["unavailable", "unknown"].includes(s);
    if (!known(from) || !known(to) || deps.isOpen(from) || !deps.isOpen(to)) return;
    calls = calls.filter(c => now() - c.at <= CALL_MS);
    for (const d of calls.length ? deps.openable() : []) {
      const call = d.watch.includes(entity) && calls.findLast(c => c.entities.some(e => d.openers.includes(e)) || d.openers.some(e => c.devices.includes(deps.deviceOf(e))));
      if (call) letInAt(d.id, d.door, `${deps.nameOf(d.id)} was opened ${call.by}`, call, null);
    }
  }

  function letInAt(gate, door, why, call, person) {
    for (const alarm of deps.listAlarms()) {
      const own = alarm.let_in, minutes = minutesOf(alarm);
      if (!own?.gates?.includes(gate) || own.off || !(minutes > 0) || deps.isArming(alarm.id)) continue;
      const counts = call ? own.ha !== false : own.who !== "listed" || (own.people || []).some(p => same(p) === same(person));
      if (counts) deps.letIn(alarm.id, minutes, { gate, door, why, by: call ? `${deps.nameOf(gate)} opening` : person || "someone" });
    }
  }

  return { onState, onCall };
}

module.exports = { createGateAccess, readAccess, isGate, minutesOf };
