// A detection must never make a dashboard switch a zone (features/zones/ow-zone-render.js, D-038).
// Run: node scripts/test-zone-switch-quiet.js
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const src = fs.readFileSync(require('path').join(__dirname, '..', 'ha-overwatch', 'overwatch', 'features', 'zones', 'ow-zone-render.js'), 'utf8');
const b = src.indexOf('// Auto floor switch state');
assert(b > 0, 'zone change tracking not found');
const calls = [], log = [], call = name => (...args) => { calls.push([name, ...args]); };
let now = 'normal';
const ctx = {
  haConnected: true, zones: [{ id: 'z', name: 'Front' }], doorPins: [], floors: [], zonePrevState: {}, zoneFadeState: {}, zoneLitState: {},
  zoneDetectingEntities: () => ['binary_sensor.a'], isEntityTriggered: () => now === 'triggered', zoneFaultEntity: () => now === 'fault' ? 'binary_sensor.a' : '',
  getZoneState: () => now, detectEntityType: () => 'motion', entityTypeColour: () => '', resolveColour: () => '', doorZoneFlashMode: () => 'always',
  isDoorTriggeredForZone: () => false, startZoneFade() {}, logEvent: (level, text) => log.push(text.split(' —')[0]),
  // Every way a dashboard can reach a switch.
  fetch: call('fetch'), sendHA: call('sendHA'), owCallSwitch: call('owCallSwitch'), owArmByPerson: call('arm'), owDisarmByPerson: call('disarm'),
  syncZoneToHA: call('syncZoneToHA'),
};
vm.createContext(ctx); vm.runInContext(src.slice(0, b), ctx);
for (now of ['normal', 'triggered', 'normal', 'triggered', 'disabled', 'normal', 'fault', 'normal']) ctx.checkZoneStateChanges();
assert.deepEqual(log, ['Detecting', 'Clear', 'Detecting', 'Clear', 'Fault', 'Fault cleared'], 'the changes are still logged');
assert.deepEqual(calls, [], 'no switch was called');
console.log('Quiet zone switch tests passed');
