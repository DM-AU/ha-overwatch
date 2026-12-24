// Tests for the one device list of a zone (features/zone-editor/ow-zed-devices.js, D-070).
// Run: node scripts/test-zone-devices.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const file = path.join(__dirname, '..', 'ha-overwatch', 'overwatch', 'features/zone-editor/ow-zed-devices.js');
const st = (state, friendly_name, device_class) => ({ state, attributes: { friendly_name, device_class } });
const asked = new Set();
const ctx = {
  console, escapeHtml: x => x, haConnected: true, deviceInboxDecides: () => asked, lights: [], sirens: [], cameraPins: [],
  haEntitiesForArea: area => area ? ctx._haRegistry.entities.filter(e => e.device_id === 'cam' || e.device_id === 'door') : [],
  doorPinZoneIds: p => p.zone_ids, isEntityTriggered: id => ['on', 'open'].includes(ctx.haStates[id]?.state),
  _haRegistry: {
    loaded: true, areas: [{ area_id: 'kit', name: 'Kitchen' }, { area_id: 'shed', name: 'Shed' }],
    devices: [{ id: 'cam', name: 'Bench camera', area_id: 'kit' }, { id: 'door', name: 'Contact 3', area_id: 'kit' }, { id: 'far', name: 'Shed lamp', area_id: 'shed' }],
    entities: [['camera.bench', 'cam'], ['binary_sensor.person', 'cam'], ['binary_sensor.back', 'door'], ['light.shed', 'far']].map(([entity_id, device_id]) => ({ entity_id, device_id })),
  },
  haStates: { 'camera.bench': st('idle', 'Bench'), 'binary_sensor.person': st('off', 'Bench person', 'occupancy'), 'binary_sensor.back': st('on', 'Contact', 'door'), 'light.shed': st('on', 'Shed lamp') },
  doorPins: [{ id: 'd1', name: 'Back door', sensor_entity: 'binary_sensor.back', zone_ids: ['k'] }, { id: 'd2', name: 'Other', sensor_entity: 'binary_sensor.other', zone_ids: ['y'] }],
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(file, 'utf8'), ctx);
const zone = { id: 'k', ha_area_id: 'kit', sensors: ['binary_sensor.person', 'binary_sensor.lost'], cameras: ['camera.bench'], lights: ['light.shed'] };
const row = name => ctx.zoneDevices(zone).find(r => r.name === name);
const state = name => ctx.zoneDeviceState(zone, row(name)).text;

assert.equal(ctx.zoneDevices(zone).map(r => `${r.fromArea ? 'area' : 'hand'}:${r.name}`).join(' '), 'area:Bench camera area:Back door hand:lost hand:Shed lamp', 'one row for a device, cameras first, a renamed door keeps its name');
assert.equal(row('Bench camera').parts.map(p => p.id).join(' '), 'camera.bench binary_sensor.person', 'the camera comes before its detections');
assert.equal(row('Shed lamp').area, 'Shed');
assert.deepEqual([state('Back door'), state('Shed lamp'), state('lost')], ['Open', 'On', 'Fault'], 'an entity without a state is a fault, never closed or off');
ctx.haStates['binary_sensor.back'].state = 'unavailable';
assert.equal(state('Back door'), 'Fault');
zone.ha_excluded_entities = ['binary_sensor.person'];
assert.equal(state('Bench camera'), 'Idle, 0 of 1 detections used');
zone.ha_excluded_entities = [];
assert.equal(state('Bench camera'), 'Idle, 1 detection');
ctx.haStates['binary_sensor.person'].state = 'on';
assert.equal(state('Bench camera'), 'Idle, Person detected', 'what a camera detects now is named');
ctx.haStates['binary_sensor.person'].state = 'off';
zone.ha_excluded_entities = ['binary_sensor.person'];
zone.ha_excluded_entities.push('camera.bench');
assert.equal(state('Bench camera'), 'Ignored');
const partName = (deviceName, name, kind = 'sensors') => ctx.zoneDevicePartName({ deviceName }, { name, kind });
assert.deepEqual([partName('Bench camera', 'Bench camera CO alarm detected'), partName('Bench camera', 'Bench Person'), partName('Smoke alarm', 'Smoke alarm detected'), partName('Bench camera', 'Bench camera', 'cameras'), partName('', 'Hall motion')],
  ['CO alarm', 'Person', 'Smoke alarm detected', 'Main channel', 'Hall motion'], 'a part is named without its device');
asked.add('light.shed');
assert.equal(row('Shed lamp'), undefined, 'what "You decide" asks about is not listed twice');
delete zone.ha_area_id;
assert.ok(ctx.zoneDevices(zone).every(r => !r.fromArea), 'without an area everything is added by hand');

ctx.haStates['binary_sensor.win'] = st('off', 'Window', 'window');
assert.deepEqual(['camera.x', 'light.x', 'siren.x', 'switch.x', 'binary_sensor.win', 'binary_sensor.person', 'cover.x'].map(ctx.zoneDeviceKind), ['cameras', 'lights', 'sirens', '', 'doors', 'sensors', 'sensors'], 'what a device is added as');
console.log('Zone device list tests passed');
