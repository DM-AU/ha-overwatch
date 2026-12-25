/* HA Overwatch: which entities of an HA area a zone uses, and as what: sensor, camera, light, siren or door.
 * Used by the server for the devices to sort out and the daily report. `stateOf` gives an entity's HA
 * state, for its device class and name. Tests: scripts/test-ha-filters.js. */

// A name that ends in a door word: "Front Gate", "Garage Door 2", "Back door contact". A door word earlier in a name says
// where something is, not what: "Front Gate Talking" is a camera's sensor. For sensors without a device class only (D-085).
const OW_DOOR_NAME = /(^|[._\s-])(door|gate|window|opening|reed)([._\s-]+(sensor|contact|reed|switch|open|opened|opening|state|status|position|left|right|\d+|[a-d]))*$/i;
const OW_NOT_A_DOOR = /(^|[._\s-])(battery|batt|online|offline|connectivity|tamper|problem|detect|detected|detection|motion|occupancy|presence|person|animal|vehicle|package|speaking|talking|barking|bark|cry|sound|siren|smoke|dark)([._\s-]|$)/i;
const OW_HAFilters = stateOf => {
  // Device class filters per OW tab
  const HA_DOOR_CLASSES = new Set(['door','window','garage_door','opening','gate']);
  const HA_ZONE_SENSOR_CLASSES = new Set([
    'motion','occupancy','presence','vibration','sound','moisture','smoke','carbon_monoxide','heat','cold','gas','tamper','connectivity','power','problem','safety','update','moving'
  ]);
  // Camera/object-detection binary sensors often have no useful device_class.
  // Include common AI/object detection entity names from cameras/NVRs when syncing HA areas.
  const HA_OBJECT_DETECTION_RE = /(^|[._\s-])(person|people|human|animal|pet|dog|cat|vehicle|car|truck|bike|bicycle|motorbike|motorcycle|package|parcel|object)[._\s-]*(detect|detected|detection|occupancy|presence|alarm|motion)?([._\s-]|$)|(^|[._\s-])(detect|detected|detection)[._\s-]*(person|people|human|animal|pet|dog|cat|vehicle|car|truck|bike|bicycle|motorbike|motorcycle|package|parcel|object)([._\s-]|$)/;

  // HA Area sync filter only. Runtime triggering must respect whatever the user has
  // intentionally left in Sensors or Doors & Windows unless that entity is ghosted.
  const HA_DOOR_INCLUDE_RE = /(^|[._\s-])((garage[._\s-]*door)|(screen[._\s-]*door)|(roller[._\s-]*door)|(door[._\s-]*(sensor|contact))|(window[._\s-]*(sensor|contact))|gate|garage_door|door|window|opening|reed|contact)([._\s-]|$)/;
  const HA_DOOR_EXCLUDE_RE = /(^|[._\s-])(battery|batt|charger|chargers|charging|charge|status|controller|physical[._\s-]*switch|switch|light|lights|motion|occupancy|presence|illuminance|lux|temperature|humidity|voltage|current|power|energy|rssi|lqi|linkquality|signal|tamper|problem|update)([._\s-]|$)/;

  function haEntityDeviceClass(e) {
    return String(e?.device_class || e?.original_device_class || stateOf(e?.entity_id)?.attributes?.device_class || '').toLowerCase();
  }

  function haEntityText(e) {
    const st = stateOf(e?.entity_id);
    return [e?.entity_id, e?.name, e?.original_name, st?.attributes?.friendly_name, haEntityDeviceClass(e)]
      .filter(Boolean).join(' ').toLowerCase();
  }

  // Detections and alarms from cameras and hubs. A device named "Front Gate" or
  // "Garage Door Cam" gives its detection sensors names like "Front Gate Person
  // detected", which the door words above would otherwise claim.
  const HA_DETECTION_RE = /(^|[._\s-])(detect|detected|detection|alarm|cry|bark|barking|glass|break|dark|siren|horn|speaking|smoke|occupancy|presence|motion|person|animal|vehicle|package|doorbell|ring)([._\s-]|$)/;
  const HA_DETECTED_RE = /(^|[._\s-])(detected|detection)([._\s-]|$)/;

  function isHADoorEntity(e) {
    const eid = String(e?.entity_id || '').toLowerCase();
    const dc = haEntityDeviceClass(e);
    const text = haEntityText(e);
    if (!eid.startsWith('binary_sensor.')) return false;
    if (HA_DOOR_CLASSES.has(dc)) return true;
    if (dc) return false;   // HA says it is something else (motion, sound, smoke ...)
    const names = [stateOf(e?.entity_id)?.attributes?.friendly_name || e?.name || e?.original_name, eid];
    return names.some(n => OW_DOOR_NAME.test(String(n || '').trim())) && HA_DOOR_INCLUDE_RE.test(text) && !HA_DOOR_EXCLUDE_RE.test(text) && !HA_DETECTION_RE.test(text);
  }

  const HA_AREA_FILTERS = {
    sensors: e => {
      const eid = String(e?.entity_id || '').toLowerCase();
      const dc = haEntityDeviceClass(e);
      const text = haEntityText(e);
      return eid.startsWith('binary_sensor.')
        && !eid.startsWith('binary_sensor.overwatch_')
        && !isHADoorEntity(e)
        && (HA_ZONE_SENSOR_CLASSES.has(dc) || HA_OBJECT_DETECTION_RE.test(text) || HA_DETECTED_RE.test(text));
    },
    cameras: e => String(e?.entity_id || '').startsWith('camera.'),
    lights: e => String(e?.entity_id || '').startsWith('light.'),
    sirens: e => String(e?.entity_id || '').startsWith('siren.'),
    doors: e => isHADoorEntity(e),
  };

  return { isHADoorEntity, HA_AREA_FILTERS };
};
OW_HAFilters.isDoorName = text => OW_DOOR_NAME.test(text);
OW_HAFilters.NOT_A_DOOR = OW_NOT_A_DOOR;
if (typeof module !== "undefined") module.exports = OW_HAFilters;
