/* HA Overwatch: sensors about the device itself, not about anything they see (D-088), by Home Assistant's device class, with
 * their words for on and off. An alarm never goes off on one, and since D-089 one does not light a zone either.
 * Used by the dashboard and the server. Tests: scripts/test-zone-devices.js, scripts/test-automation-sync.js. */
const OW_STATUS_WORDS = {
  battery: ['Battery low', 'Battery OK'], battery_charging: ['Charging', 'Not charging'], connectivity: ['Connected', 'Not connected'], light: ['Light', 'Dark'], plug: ['Plugged in', 'Unplugged'],
  power: ['Power on', 'No power'], problem: ['Problem', 'OK'], running: ['Running', 'Not running'], tamper: ['Tampered with', 'OK'], update: ['Update available', 'Up to date'],
};
// `st`: an entity's Home Assistant state. Its [on, off] words, or undefined when it is not such a sensor.
const owStatusWords = st => OW_STATUS_WORDS[String(st?.attributes?.device_class || '').toLowerCase()];
if (typeof module !== "undefined") module.exports = { owStatusWords, ABOUT_ITSELF: Object.keys(OW_STATUS_WORDS) };
