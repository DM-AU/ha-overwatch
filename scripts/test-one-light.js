// Tests for one light icon for a whole zone (features/map-icons/ow-one-light.js, D-062).
// Run: node scripts/test-one-light.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const app = path.join(__dirname, '..', 'ha-overwatch', 'overwatch');
const calls = [];
const lights = ['light.a', 'light.b', 'light.d'].map((e, i) => ({ id: 'p' + i, entity_id: e, x: 0, y: 0 }));
const zone = { id: 'z', name: 'Z', lights: ['light.a', 'light.b', 'light.c', 'light.gone'] };
const ctx = {
  console, lights, zones: [zone], haStates: { 'light.a': { state: 'off' }, 'light.b': { state: 'off' }, 'light.c': { state: 'on' } },
  isEntityGhosted: e => e === 'light.gone', escapeHtml: x => x, _callService: (e, s) => calls.push(`${s} ${e}`), hexToRgba: () => '', _gridNum: () => null,
};
vm.createContext(ctx);
for (const f of ['ow-one-light.js', 'ow-pin-merge.js']) vm.runInContext(fs.readFileSync(path.join(app, 'features/map-icons', f), 'utf8'), ctx);
const shown = () => [...ctx.owLightsOnMap()].map(([p, s]) => `${p.entity_id}=${s.join('+')}`).join(' ');

assert.equal(shown(), 'light.a=light.a light.b=light.b light.d=light.d', 'every light unless chosen');
zone.map_light = 'light.b';
assert.equal(shown(), 'light.b=light.a+light.b+light.c light.d=light.d', 'one icon for the zone, also for a light that is not on the map');
ctx.tapMergedPins('light', [lights[1]], ctx.owLightsOnMap());
assert.deepEqual(calls.splice(0), ['turn_off light.a', 'turn_off light.b', 'turn_off light.c'], 'a tap switches the whole zone');
zone.map_light = 'light.c';
assert.equal(shown(), 'light.a=light.a light.b=light.b light.d=light.d', 'a choice that is not on the map does not hide the others');

const src = fs.readFileSync(path.join(app, 'features/zones/ow-zones-data.js'), 'utf8');
vm.runInContext(src.slice(src.indexOf('function zoneToYaml'), src.indexOf('async function loadZones')), ctx);
zone.map_light = 'light.b';
assert.equal(ctx.parseZoneYaml(ctx.zoneToYaml(zone)).map_light, 'light.b', 'the choice is saved with the zone');
zone.lights = ['light.a'];
assert.equal(ctx.parseZoneYaml(ctx.zoneToYaml(zone)).map_light, undefined, 'and goes when the light leaves the zone');
console.log('One light per zone tests passed');
