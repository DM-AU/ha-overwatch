// Tests for the HA area sync filters (core/ow-app-state.js): which tab an HA entity lands in.
// Run: node scripts/test-ha-filters.js
const fs=require('fs'),vm=require('vm');
const src=fs.readFileSync(require('path').join(__dirname,'..','ha-overwatch','overwatch','core','ow-app-state.js'),'utf8');
const a=src.indexOf('// Device class filters per OW tab'), b=src.indexOf('function haAreaEntitiesByKind');
const ctx={haStates:{}};vm.createContext(ctx);vm.runInContext(src.slice(a,b)+';this.F=HA_AREA_FILTERS;this.D=isHADoorEntity;',ctx);
const cases=[
 ['binary_sensor.front_gate_animal_detected','Front Gate Animal detected','', 'sensors'],
 ['binary_sensor.front_gate_person_detected','Front Gate Person detected','occupancy','sensors'],
 ['binary_sensor.front_gate_baby_cry_detected','Front Gate Baby cry detected','', 'sensors'],
 ['binary_sensor.front_gate_glass_break_detected','Front Gate Glass break detected','sound','sensors'],
 ['binary_sensor.front_gate_is_dark','Front Gate Is dark','', 'none'],
 ['binary_sensor.front_gate','Front Gate','', 'doors'],
 ['binary_sensor.front_gate_contact','Front Gate Contact','', 'doors'],
 ['binary_sensor.garage_door','Garage Door','garage_door','doors'],
 ['binary_sensor.kitchen_window','Kitchen window','window','doors'],
 ['binary_sensor.back_door_sensor','Back door sensor','', 'doors'],
 ['binary_sensor.hall_motion','Hall motion','motion','sensors'],
];
let bad=0;for(const [id,name,dc,want] of cases){const e={entity_id:id,name,device_class:dc};const got=ctx.D(e)?'doors':ctx.F.sensors(e)?'sensors':'none';if(got!==want){bad++;console.log('FAIL',name,got,want)}}
if(bad){console.log(bad+' HA filter test(s) failed');process.exit(1)}console.log('HA filter tests passed');
