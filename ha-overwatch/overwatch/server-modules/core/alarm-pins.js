/* HA Overwatch server: a PIN for each person, asked for when a dashboard disarms (D-048).
 * createAlarmPins() keeps the people, checks PINs, blocks guessing and remembers whose PIN was used. PINs are stored
 * only as salted scrypt hashes and never leave the server. pinNeeded() decides whether a request needs one.
 * Neither has I/O of its own, so scripts/test-alarm-pins.js can run them without HA. */
const crypto = require("crypto");

const MAX_WRONG = 5;                   // wrong PINs from one device within BLOCK_MS block it for BLOCK_MS
const BLOCK_MS = 5 * 60000;
const MORE_TIME_MS = 60000;            // adding more time to the same alarm just after a PIN does not ask again
const MAX_PEOPLE = 30;
const MAX_LOG = 100;
const PIN_FORMAT = /^\d{4,8}$/;

const hashPin = (pin, salt) => new Promise((resolve, reject) =>
  crypto.scrypt(pin, Buffer.from(salt, "hex"), 32, (e, key) => e ? reject(e) : resolve(key)));

/* deps: load() -> { people, log } or null, save(data), now()
 * person: { id, name, salt, hash, added_at }. A device is { key, name }. */
function createAlarmPins(deps) {
  const now = deps.now || Date.now;
  const saved = deps.load() || {};
  const people = Array.isArray(saved.people) ? saved.people : [];
  const log = Array.isArray(saved.log) ? saved.log : [];
  const wrong = new Map();      // device key -> [times]
  const moreTime = new Map();   // "device key|alarm id" -> { until, person }

  const save = () => deps.save({ people, log });
  function fail(message, status, extra) { throw Object.assign(new Error(message), { status, ...extra }); }

  async function whose(pin) {
    for (const p of people) if (crypto.timingSafeEqual(await hashPin(pin, p.salt), Buffer.from(p.hash, "hex"))) return p;
    return null;
  }

  // Add a person, or give the one with this id a new name or PIN.
  async function savePerson({ id, name, pin }) {
    const person = id ? people.find(p => p.id === id) : null;
    if (id && !person) fail("No such person", 404);
    name = String(name ?? person?.name ?? "").trim().slice(0, 60);
    pin = String(pin ?? "").trim();
    if (!name) fail("Enter a name", 400);
    if (people.some(p => p !== person && p.name.toLowerCase() === name.toLowerCase())) fail("There already is someone with that name", 400);
    if (pin || !person) {
      if (!PIN_FORMAT.test(pin)) fail("A PIN is 4 to 8 digits", 400);
      const owner = await whose(pin);
      if (owner && owner !== person) fail("Choose another PIN", 400);   // the PIN says who it is, so no two alike
    }
    if (!person && people.length >= MAX_PEOPLE) fail(`No more than ${MAX_PEOPLE} people`, 400);
    const target = person || { id: "pin_" + crypto.randomBytes(6).toString("hex"), added_at: new Date(now()).toISOString() };
    target.name = name;
    if (pin) {
      target.salt = crypto.randomBytes(16).toString("hex");
      target.hash = (await hashPin(pin, target.salt)).toString("hex");
    }
    if (!person) people.push(target);
    save();
  }

  function removePerson(id) {
    const i = people.findIndex(p => p.id === id);
    if (i < 0) fail("No such person", 404);
    people.splice(i, 1);
    moreTime.clear();
    save();
  }

  // The person whose PIN this is. Throws an error with a status and what the dashboard should do.
  async function check(pin, device) {
    if (!pin) fail("PIN needed", 403, { pin: "needed" });
    const recent = (wrong.get(device.key) || []).filter(t => now() - t < BLOCK_MS);
    if (recent.length >= MAX_WRONG) {
      const minutes = Math.ceil((recent[0] + BLOCK_MS - now()) / 60000);
      fail(`Too many wrong PINs. Try again in ${minutes} min.`, 429, { pin: "blocked" });
    }
    // Counted before checking, so many guesses sent at once count too.
    const attempt = now();
    wrong.set(device.key, [...recent, attempt]);
    const person = PIN_FORMAT.test(String(pin)) ? await whose(String(pin)) : null;
    if (!person) {
      if (recent.length + 1 === MAX_WRONG) note(null, "too many wrong PINs", device);
      fail("Wrong PIN", 403, { pin: "wrong" });
    }
    wrong.delete(device.key);
    return person.name;
  }

  function note(person, what, device) {
    log.unshift({ at: new Date(now()).toISOString(), person, what, device: device.name });
    log.length = Math.min(log.length, MAX_LOG);
    save();
  }

  const timeKey = (device, alarmId) => `${device.key}|${alarmId}`;
  function allowMoreTime(device, alarmId, person) { moreTime.set(timeKey(device, alarmId), { person, until: now() + MORE_TIME_MS }); }
  function mayAddTime(device, alarmId) {
    const m = moreTime.get(timeKey(device, alarmId));
    return m && m.until > now() ? m.person : null;
  }

  return {
    savePerson, removePerson, check, note, allowMoreTime, mayAddTime,
    any: () => people.length > 0,
    list: () => ({ people: people.map(({ id, name, added_at }) => ({ id, name, added_at })), log }),
  };
}

/* Whether disarming these zone switches takes a zone out of an alarm that asks for a PIN.
 * alarms: [{ entity, zones: [zone switch], ask_pin, on }], on null while HA has not reported it, which counts as on.
 * isArmed(zone switch): false only when HA says it is off. entities: the switches to turn off.
 * scopeZones(entity): the zones behind a group, floor or master switch, or null for one it does not know.
 * extend: an alarm that is Disarmed for a time is being kept Disarmed for longer. */
function pinNeeded({ entities, alarms, isArmed, scopeZones, extend }) {
  const asking = alarms.filter(a => a.ask_pin && (extend || a.on !== false));
  if (!asking.length) return false;
  const guarded = new Set(asking.flatMap(a => a.zones).filter(z => extend || isArmed(z)));
  return entities.some(entity => {
    if (!/^switch\.overwatch_(zone|alarm)_/.test(entity)) return false;
    const alarm = alarms.find(a => a.entity === entity);
    if (alarm && asking.includes(alarm)) return true;
    const zones = alarm ? alarm.zones : scopeZones(entity);
    return zones ? zones.some(z => guarded.has(z)) : guarded.size > 0;
  });
}

module.exports = { createAlarmPins, pinNeeded };
