// What a sensor detects (D-085): Home Assistant's own kind first, never a word that comes from the camera's name.
// Run: node scripts/test-detection-kind.js
const path = require("path");
const { detectionKind } = require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core", "detection-kind"));
let bad = 0;
// name, device class, own name on its device (undefined: no device), wanted, id when it differs
function check(name, dc, own, want, id, loaded) {
  const entity = `binary_sensor.${id || name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
  const got = detectionKind(entity.replace("binary_sensor.lock.", "lock."), { attributes: { friendly_name: name, device_class: dc || undefined } }, own === undefined ? undefined : { device_id: "d", original_name: own }, loaded);
  if (got !== want) { bad++; console.log("FAIL", name, `(${dc || "no class"}, ${own})`, "is", got, "not", want); }
}
// A camera called after a gate, a door, a dog, a car or a window.
for (const camera of ["Front Gate", "Garage Door", "Dog Yard", "Car Port", "Window Side", "Smoke House"]) {
  for (const sound of ["Speaking detected", "Barking detected", "Talking", "Baby cry detected", "Car horn detected", "Car alarm detected", "Siren detected", "Glass break detected", "Dog barking", "Loud noise"]) {
    check(`${camera} ${sound}`, "", sound, "sound");
    check(`${camera} ${sound}`, "sound", sound, "sound");
    check(`${camera} ${sound}`, "", undefined, "sound");          // Home Assistant names no device
    check(`${camera} ${sound}`, "", undefined, "sound", "", false); // or has not told yet
  }
  for (const [part, dc] of [["Is dark", ""], ["Battery", "battery"], ["Online", "connectivity"], ["Tamper", "tamper"], ["Package detected", ""], ["Vibration", "vibration"]]) check(`${camera} ${part}`, dc, part, null);
  check(`${camera} Is dark`, "", undefined, null, "", false);
  for (const dc of ["", "motion", "occupancy"]) {
    check(`${camera} Person detected`, dc, "Person detected", "person");
    check(`${camera} Person detected`, dc, undefined, "person");
    check(`${camera} Animal detected`, dc, "Animal detected", "animal");
    check(`${camera} Vehicle detected`, dc, "Vehicle detected", "vehicle");
    check(`${camera} Person occupancy`, dc, undefined, "person");
    check(`${camera} Motion`, dc, "Motion", "motion");
    check(`${camera} Motion`, dc, undefined, "motion");
  }
  check(`${camera} Smoke alarm detected`, "", "Smoke alarm detected", "smoke");
  check(`${camera} CO alarm detected`, "sound", "CO alarm detected", "gas");
  check(`${camera}`, "motion", null, "motion");
  check(`${camera} contact`, "door", null, "door");
}
// Renamed by its owner: what the device calls it still counts.
check("Gate chatter", "", "Speaking detected", "sound", "front_gate_speaking_detected");
check("Out the front", "", "Person detected", "person", "front_gate_person_detected");
// Real doors, gates and windows.
check("Dog Yard Gate", "door", null, "door"); check("Car Port", "garage_door", "Door", "door"); check("Side", "opening", "Opening", "door"); check("Kitchen", "window", null, "window");
for (const name of ["Front Gate", "Garage Door 2", "Back door sensor", "Front Gate Contact", "Dog door", "Side gate open", "Front Door Reed Switch"]) { check(name, "", undefined, "door"); check(name, "", null, "door"); }
check("Front Gate Contact", "", "Contact", "door"); check("Shed", "", "Input 1", "door", "shed_roller_door"); check("Kitchen window", "", undefined, "window");
check("Front Door Lock", "", null, "door", "lock.front_door_lock");
// Other sensors without a device, such as template sensors.
check("Person at front gate", "", undefined, "person"); check("Hall motion", "", undefined, "motion"); check("Hall", "presence", null, "motion"); check("Kitchen smoke", "", undefined, "smoke"); check("Gas", "gas", null, "gas");
check("Smoke detector kitchen Alarm", "", "Alarm", "smoke"); check("Hall motion sensor back State", "", "State", "motion");
check("Rain", "moisture", undefined, null); check("Washing done", "", undefined, null);
// A siren in the zone makes a sound; it does not hear one.
if (detectionKind("siren.front_gate_siren", { attributes: { friendly_name: "Front Gate Siren" } }) !== null) { bad++; console.log("FAIL a siren"); }
if (bad) { console.log(`${bad} detection kind test(s) failed`); process.exit(1); }
console.log("detection kinds ok");
