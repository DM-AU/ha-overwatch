/* HA Overwatch server: what a sensor in a zone detects (D-085): "person", "animal", "vehicle", "motion", "door", "window",
 * "smoke", "gas", "sound" (D-086), or null when it is nothing an alarm acts on, such as a battery.
 * What Home Assistant says it is (device_class) comes first. A camera called "Front Gate" gives all its sensors names like
 * "Front Gate Speaking detected", so words that come from the device's name, or from where it hangs, prove nothing.
 * No I/O, so scripts/test-detection-kind.js can run it without HA. */
const { isDoorName, NOT_A_DOOR } = require("../../core/ow-ha-filters");

const plain = text => String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const BY_CLASS = {
  smoke: "smoke", gas: "gas", carbon_monoxide: "gas", co: "gas", window: "window",
  door: "door", garage_door: "door", garage: "door", gate: "door", opening: "door",
};
const MOVEMENT = ["motion", "occupancy", "presence"];
// About the device itself, not about anything it sees. The Zone Editor shows these as "Device status" (ZDEV_STATUS_WORDS).
const ABOUT_ITSELF = ["battery", "battery_charging", "connectivity", "light", "plug", "power", "problem", "running", "tamper", "update"];

const KINDS = {
  person: "person|people|human|humans|face|faces",
  animal: "animal|animals|pet|pets|dog|dogs|cat|cats|bird|birds",
  vehicle: "vehicle|vehicles|car|cars|truck|trucks|van|vans|ute|utes|bus|buses|motorbike|motorcycle|bike",
};
// What may follow the word that says what is detected: "Person detected", "Person occupancy 2".
const AFTER = "(?: (?:detected|detection|detect|detector|alarm|alert|event|sensor|state|status|active|input|contact|\\d+))*$";
const SMOKE = /\bsmoke\b/, GAS = /\bcarbon ?monoxide\b|\bco\b|\bgas\b/;
const SOUND = new RegExp(`\\b(?:bark|barks|barking|speak|speaking|speech|talk|talking|voice|voices|cry|crying|scream|screaming|yell|yelling|shout|shouting|noise|sound|sounds|audio|loud|music|siren|horn|car alarm|glass break|glass breaking|breaking glass|glass)(?: (?:sound|noise|level|high))*${AFTER}`);
const MOTION = new RegExp(`\\b(?:motion|occupancy|presence)${AFTER}`);
const MOTION_ANYWHERE = /\b(?:motion|occupancy|presence)\b/;
const atEnd = Object.entries(KINDS).map(([kind, words]) => [kind, new RegExp(`\\b(?:${words})(?: (?:motion|occupancy|presence))*${AFTER}`)]);
const anywhere = Object.entries(KINDS).map(([kind, words]) => [kind, new RegExp(`\\b(?:${words})\\b`)]);
const find = (rules, text) => rules.find(([, re]) => re.test(text))?.[0];

const smokeAtEnd = new RegExp(`(?:${SMOKE.source})${AFTER}`), gasAtEnd = new RegExp(`(?:${GAS.source})${AFTER}`);
const SAYS_NOTHING = new RegExp(`^${AFTER.replace("(?: ", "(?: ?")}`);   // "Alarm", "State", "Input 1" or no name at all

// What a name ends in is what is detected.
function byEnd(text) {
  if (smokeAtEnd.test(text)) return "smoke";
  if (gasAtEnd.test(text)) return "gas";
  if (SOUND.test(text)) return "sound";
  return find(atEnd, text) || (MOTION.test(text) ? "motion" : null);
}
// For a name that is about nothing but the detection: a word anywhere in it.
function byAnyWord(text) {
  return find(anywhere, text) || (SMOKE.test(text) ? "smoke" : GAS.test(text) ? "gas" : MOTION_ANYWHERE.test(text) ? "motion" : null);
}

/* st: its HA state. entry: its line in HA's entity registry, if it has one. loaded: false until that registry is known; a
 * word that could come from the device's name does not count until then. */
function detectionKind(entityId, st, entry, loaded = true) {
  const id = String(entityId || "").toLowerCase(), domain = id.split(".")[0];
  if (domain === "person") return "person";
  const dc = String(st?.attributes?.device_class || "").toLowerCase();
  if (BY_CLASS[dc]) return BY_CLASS[dc];
  if (ABOUT_ITSELF.includes(dc)) return null;

  const friendly = plain(st?.attributes?.friendly_name), slug = plain(id.split(".")[1]);
  // A device's sensor has a name of its own ("Speaking detected"); without a device the whole name is about the detection.
  const own = entry?.device_id ? plain(entry.original_name) : "", noDevice = loaded && !entry?.device_id;
  const kind = byEnd(own) || byEnd(friendly) || byEnd(slug);
  // Heard, not made: a siren in the zone must not set off the alarm that sounds it.
  if (kind === "sound" || (dc === "sound" && !["smoke", "gas"].includes(kind))) return ["binary_sensor", "group"].includes(domain) ? "sound" : null;
  if (kind) return kind;
  // Locks and covers have no other kind to be mistaken for.
  if (["lock", "cover"].includes(domain) && /\b(door|gate|opening)\b/.test(`${friendly} ${slug}`)) return "door";
  if (!dc) {
    const name = isDoorName(friendly) && !NOT_A_DOOR.test(friendly) ? friendly : isDoorName(slug) && !NOT_A_DOOR.test(friendly) ? slug : null;
    if (name) return /\bwindow\b/.test(name) && !/\b(door|gate)\b/.test(name) ? "window" : "door";
  }
  const word = byAnyWord(own) || (noDevice ? byAnyWord(friendly) || byAnyWord(slug) : null);
  if (word) return word;
  if (MOVEMENT.includes(dc)) return "motion";
  // "Alarm" on a device called "Smoke detector kitchen": only the device's name can say what it is.
  const device = entry?.device_id && SAYS_NOTHING.test(own) ? byAnyWord(friendly) : null;
  return ["smoke", "gas", "motion"].includes(device) ? device : null;
}

module.exports = { detectionKind, ABOUT_ITSELF };
