// Tests for the HA area sync filters (core/ow-ha-filters.js): which tab an HA entity lands in.
// Run: node scripts/test-ha-filters.js
const filters=require(require('path').join(__dirname,'..','ha-overwatch','overwatch','core','ow-ha-filters.js'));
const {isHADoorEntity,HA_AREA_FILTERS}=filters(()=>undefined);
const cases=[
 ['binary_sensor.front_gate_animal_detected','Front Gate Animal detected','', 'sensors'],
 ['binary_sensor.front_gate_person_detected','Front Gate Person detected','occupancy','sensors'],
 ['binary_sensor.front_gate_baby_cry_detected','Front Gate Baby cry detected','', 'sensors'],
 ['binary_sensor.front_gate_glass_break_detected','Front Gate Glass break detected','sound','sensors'],
 ['binary_sensor.front_gate_is_dark','Front Gate Is dark','', 'none'],
 ['binary_sensor.front_gate_talking','Front Gate Talking','', 'none'],
 ['binary_sensor.front_gate_chatter','Front Gate Chatter','', 'none'],
 ['binary_sensor.front_gate','Front Gate','', 'doors'],
 ['binary_sensor.front_gate_contact','Front Gate Contact','', 'doors'],
 ['binary_sensor.garage_door','Garage Door','garage_door','doors'],
 ['binary_sensor.kitchen_window','Kitchen window','window','doors'],
 ['binary_sensor.back_door_sensor','Back door sensor','', 'doors'],
 ['binary_sensor.hall_motion','Hall motion','motion','sensors'],
];
let bad=0;for(const [id,name,dc,want] of cases){const e={entity_id:id,name,device_class:dc};const got=isHADoorEntity(e)?'doors':HA_AREA_FILTERS.sensors(e)?'sensors':'none';if(got!==want){bad++;console.log('FAIL',name,got,want)}}
if(bad){console.log(bad+' HA filter test(s) failed');process.exit(1)}console.log('HA filter tests passed');
