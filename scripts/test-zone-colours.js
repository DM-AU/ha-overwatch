// Tests for the colour of an active zone (features/alarms/ow-alarm-zone-state.js, D-060): it follows the zone's own state.
// Run: node scripts/test-zone-colours.js
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const src = fs.readFileSync(require('path').join(__dirname, '..', 'ha-overwatch', 'overwatch', 'features', 'alarms', 'ow-alarm-zone-state.js'), 'utf8');
const a = src.indexOf('// Colour of a triggered zone'), b = src.indexOf('/* ─── ZONE FADE STATE');
assert(a >= 0 && b > a, 'colour functions not found');
const saved = {};
const ctx = {
  localStorage: { getItem: k => saved[k] ?? null },
  // An old ui.yaml can still name a separate alarm entity; it must change nothing.
  uiConfig: { color_on_person: 'on', color_off_person: 'off', color_on_smoke: 'on-smoke', color_off_smoke: 'off-smoke', alarm_entity: 'input_boolean.x', alarm_entity_inverted: true },
  haStates: { 'input_boolean.x': { state: 'on' } },
};
vm.createContext(ctx); vm.runInContext(src.slice(a, b), ctx);
assert.equal(ctx.entityTypeColour('person'), 'on', 'armed zone uses the armed colour');
assert.equal(ctx.entityTypeColourOff('person'), 'off', 'disarmed zone uses the disarmed colour');
assert.equal(ctx.entityTypeColourOff('smoke'), 'off-smoke');
saved.ow_smoke_co_always_armed = 'true';
assert.equal(ctx.entityTypeColourOff('smoke'), 'on-smoke', 'smoke counts as armed when set');
assert.equal(ctx.entityTypeColourOff('person'), 'off');
saved.ow_color_on_person = 'mine';
assert.equal(ctx.entityTypeColour('person'), 'mine', "the device's own colour wins");
console.log('Zone colour tests passed');
