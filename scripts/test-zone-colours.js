// Tests for the colour of a zone that detects something (features/alarms/ow-alarm-zone-state.js, D-150): red, blue or grey
// by the alarms and the zone, never by the kind of detection or by a colour saved before. Run: node scripts/test-zone-colours.js
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const src = fs.readFileSync(require('path').join(__dirname, '..', 'ha-overwatch', 'overwatch', 'features', 'alarms', 'ow-alarm-zone-state.js'), 'utf8');
const a = src.indexOf('// The colour of a zone that detects'), b = src.indexOf('/* ─── ZONE FADE STATE');
assert(a >= 0 && b > a, 'colour functions not found');
const RED = '#ff3b30', BLUE = '#0a84ff', GREY = '#868d94';
const zone = (id, on, ...sensors) => ({ id, on, sensors, colorHex: '#123456' });
const alarm = (state, ...ids) => ({ state, selectedZoneIds: ids });
const ctx = {
  owAlarmListKnown: true, owAlarmList: [], queueMicrotask, haConnected: true,
  haStates: {}, localStorage: { getItem: () => '#00ff00' }, uiConfig: { color_on_person: '#00ff00', color_off_person: '#00ff00' },
  zoneDetectingEntities: z => z.sensors, isEntityTriggered: id => ctx.haStates[id]?.state === 'on',
  zoneActiveTriggerEntity: z => z.sensors.find(ctx.isEntityTriggered) || '', zoneIsArmed: z => z.on,
  getZoneState: z => !z.on ? 'disabled' : z.fault ? 'fault' : ctx.zoneActiveTriggerEntity(z) ? 'triggered' : 'normal',
};
ctx.window = { OW_Alarms: { getAlarmEffectiveState: x => x } };
vm.createContext(ctx); vm.runInContext(src.slice(a, b) + 'this.zoneDetectingColour = zoneDetectingColour;', ctx);
const next = () => new Promise(r => setTimeout(r)); // the armed zones are worked out once per redraw
(async () => {
  for (const id of ['binary_sensor.yard_person', 'binary_sensor.yard_animal', 'binary_sensor.garden_contact', 'binary_sensor.courtyard_motion']) ctx.haStates[id] = { state: 'on', attributes: {} };
  const colour = async (z, ...alarms) => { ctx.owAlarmList = alarms; await next(); return ctx.zoneDetectingColour(z); };
  for (const id of Object.keys(ctx.haStates)) {
    assert.equal(await colour(zone('z', true, id), alarm('armed', 'z')), RED, `${id}, Armed`);
    assert.equal(await colour(zone('z', true, id), alarm('disarmed', 'z')), BLUE, `${id}, Disarmed with the zone on`);
    assert.equal(await colour(zone('z', false, id), alarm('disarmed', 'z')), GREY, `${id}, zone off`);
  }
  const yard = zone('z', true, 'binary_sensor.yard_person'), off = zone('z', false, 'binary_sensor.yard_person');
  assert.equal(await colour(yard, alarm('disarmed', 'z'), alarm('partial', 'z', 'y')), RED, 'one of its alarms is Armed');
  assert.equal(await colour(yard, alarm('disarmed', 'z'), alarm('armed', 'y')), BLUE, 'another zone\'s alarm is Armed');
  assert.equal(await colour(yard), BLUE, 'a zone that is on and in no alarm');
  assert.equal(await colour(off, alarm('partial', 'z', 'y')), GREY, 'a zone that is off in a Partial alarm');

  ctx.owAlarmListKnown = false;
  assert.equal(await colour(yard), RED, 'alarms not known yet');
  assert.equal(await colour(off), GREY, 'zone off, alarms not known yet');
  ctx.owAlarmListKnown = true;

  ctx.haStates['binary_sensor.a1'] = { state: 'on', attributes: { device_class: 'smoke' } };
  ctx.haStates['binary_sensor.a2'] = { state: 'on', attributes: { device_class: 'carbon_monoxide' } };
  ctx.haStates['binary_sensor.hall_gas'] = { state: 'on', attributes: {} };
  for (const id of ['binary_sensor.a1', 'binary_sensor.a2', 'binary_sensor.hall_gas']) assert.equal(await colour(zone('z', false, 'binary_sensor.yard_person', id)), RED, `${id} in a zone that is off`);
  ctx.haStates['binary_sensor.a1'].state = 'off';
  assert.equal(await colour(zone('z', false, 'binary_sensor.yard_person', 'binary_sensor.a1')), GREY, 'smoke that is Clear counts for nothing');

  // A group: red before blue, and how many of its zones are on.
  ctx.owAlarmList = [alarm('armed', 'r')]; await next();
  const red = zone('r', true, 'binary_sensor.yard_person'), blue = zone('b', true, 'binary_sensor.yard_animal'), clear = zone('c', true), none = zone('n', false);
  const group = (...l) => { const v = ctx.groupDotView(l, '#abcdef'); return [v.colour, v.on, v.total, v.flashing]; };
  assert.deepEqual(group(blue, red, none), [RED, 2, 3, true]);
  assert.deepEqual(group(blue, clear), [BLUE, 2, 2, true]);
  assert.deepEqual(group(clear, none), ['#ff9500', 1, 2, false]);
  assert.deepEqual(group(clear), ['#7cc0ff', 1, 1, false]);
  assert.deepEqual(group(none), ['#abcdef', 0, 1, false]);
  const view = z => { const v = ctx.zoneDotView(z); return [v.colour, v.label, v.flashing, v.opacity]; };
  assert.deepEqual(view(off), [GREY, 'off', true, 1]);
  assert.deepEqual(view(none), ['#123456', 'off', false, 0.3]);
  assert.deepEqual(view(blue), [BLUE, 'detecting', true, 1]);
  assert.deepEqual(view({ ...clear, fault: true }), ['#ff9500', 'fault', false, 1]);
  console.log('Zone colour tests passed');
})().catch(e => { console.error(e); process.exit(1); });
