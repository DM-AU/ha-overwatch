// Tests for merging map icons that touch (features/map-icons/ow-pin-merge.js, D-061).
// Run: node scripts/test-pin-merge.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const app = path.join(__dirname, '..', 'ha-overwatch', 'overwatch');
const calls = [];
const ctx = { console, haStates: {}, renderZones() {}, _callService: (e, s) => calls.push(`${s} ${e}`), escapeHtml: x => x };
vm.createContext(ctx);
const zed = fs.readFileSync(path.join(app, 'features/zone-editor/ow-zed-zone.js'), 'utf8');
const a = zed.indexOf('function isPointInPolygon');
vm.runInContext(zed.slice(a, zed.indexOf('function closestEdgeInfo')), ctx);
vm.runInContext(fs.readFileSync(path.join(app, 'features/map-icons/ow-pin-merge.js'), 'utf8'), ctx);

const square = (id, x, y, size) => ({ id, points: [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }] });
let n = 0;
const item = (type, zone, x, y) => ({ type, zone, pin: { id: `p${++n}`, entity_id: `${type}.e${n}`, x, y } });
const run = (items, scale) => ctx.owMergePins(items, scale).map(g => ({ type: g.type, n: g.pins.length, x: Math.round(g.x), y: Math.round(g.y) }));
const sizes = r => r.map(g => g.n).sort().join();
const A = square('a', 0, 0, 200), B = square('b', 200, 0, 200);

const row = [item('light', A, 20, 20), item('light', A, 50, 20), item('light', A, 80, 20)];
assert.deepEqual(run(row, 1), [{ type: 'light', n: 3, x: 100, y: 100 }], 'a row merges, in the middle of its zone');
assert.equal(sizes(run(row, 2)), '1,1,1', 'zooming in splits them');
assert.deepEqual(run([...row, item('light', A, 180, 180)], 1).find(g => g.n === 3), { type: 'light', n: 3, x: 50, y: 20 }, 'midway while one of the zone stays apart');
assert.equal(sizes(run([item('light', A, 100, 100), item('camera', A, 100, 100)], 1)), '1,1', 'kinds never mix');
assert.equal(sizes(run([item('light', A, 180, 50), item('light', B, 212, 50)], 1)), '1,1', 'near icons of two zones stay apart');
assert.equal(sizes(run([item('light', A, 190, 50), item('light', B, 210, 50)], 1)), '2', 'icons of two zones merge when they touch');
assert.equal(sizes(run([item('light', null, 10, 10), item('light', null, 20, 10)], 1)), '2', 'icons without a zone merge too');
const aside = run([item('camera', A, 100, 100), ...row], 1);
const cam = aside.find(g => g.type === 'camera'), light = aside.find(g => g.type === 'light');
assert.deepEqual([cam.x, cam.y], [100, 100], 'a lone icon keeps its place');
assert.ok(Math.hypot(light.x - 100, light.y - 100) >= 38, 'the merged icon moves aside');
const L = { id: 'l', points: [[0, 0], [300, 0], [300, 20], [20, 20], [20, 300], [0, 300]].map(([x, y]) => ({ x, y })) };
assert.deepEqual(run([item('light', L, 10, 10), item('light', L, 20, 10)], 1), [{ type: 'light', n: 2, x: 15, y: 10 }], 'never outside an L-shaped zone');

// A place chosen in the Zone Editor (D-116): used once all of that kind merge, never nudged; doors are avoided.
const P = { ...square('p', 0, 0, 200), icon_spots: { light: { x: 30, y: 170 } } };
const prow = [item('light', P, 20, 20), item('light', P, 50, 20), item('light', P, 80, 20)];
assert.deepEqual(run(prow, 1), [{ type: 'light', n: 3, x: 30, y: 170 }], 'a hand-placed merged icon goes where it was put');
assert.deepEqual(run([item('camera', P, 30, 170), ...prow], 1).find(g => g.type === 'light'), { type: 'light', n: 3, x: 30, y: 170 }, 'and is not moved aside');
assert.deepEqual(run([...prow, item('light', P, 180, 180)], 1).find(g => g.n === 3), { type: 'light', n: 3, x: 50, y: 20 }, 'midway while one of the zone stays apart');
const byDoor = ctx.owMergePins(row, 1, [{ x: 100, y: 100 }, { x: null, y: null }]).find(g => g.pins.length === 3);
assert.ok(Math.hypot(byDoor.x - 100, byDoor.y - 100) >= 38, 'a merged icon moves aside for a door');
assert.equal(ctx.owIconSpot({ icon_spots: { siren: { x: NaN, y: 1 } } }, 'siren'), null, 'a broken place is ignored');

const pins = [{ entity_id: 'light.a' }, { entity_id: 'light.b' }, { entity_id: 'light.b' }];
ctx.haStates = { 'light.a': { state: 'off' }, 'light.b': { state: 'on' } };
ctx.tapMergedPins('light', pins);
assert.deepEqual(calls.splice(0), ['turn_off light.a', 'turn_off light.b'], 'any on: all off');
ctx.haStates['light.b'].state = 'off';
ctx.tapMergedPins('light', pins);
assert.deepEqual(calls.splice(0), ['turn_on light.a', 'turn_on light.b'], 'none on: all on');
const sirens = [{ entity_id: 'siren.a', _localOn: true }, { entity_id: 'siren.b' }];
ctx.haStates = { 'siren.a': { state: 'unknown' }, 'siren.b': { state: 'off' } };
ctx.tapMergedPins('siren', sirens);
assert.deepEqual(calls.splice(0), ['turn_off siren.a', 'turn_off siren.b'], 'one tap stops every siren');
let asked = 0;
vm.runInContext('askPins = (...a) => globalThis.asked(a)', Object.assign(ctx, { asked: () => { asked++; } }));
ctx.tapMergedPins('siren', sirens);
assert.deepEqual([asked, calls.length], [1, 0], 'several sirens only sound after a question');
console.log('Icon merging tests passed');
