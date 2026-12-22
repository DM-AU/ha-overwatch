// Tests for the direct-port state delta log (server-modules/core/ha-registry-states.js).
// Run: node scripts/test-states-delta.js
const S = require(require("path").join(__dirname,"..","ha-overwatch","overwatch") + "/server-modules/core/shared");
const reg = require(require("path").join(__dirname,"..","ha-overwatch","overwatch") + "/server-modules/core/ha-registry-states");
const replace = reg.replaceServerHaStatesFromArray || S.replaceServerHaStatesFromArray;
const assert = require("assert");
replace([{entity_id:"a.x",state:"on",last_updated:"1"},{entity_id:"b.y",state:"off",last_updated:"1"}],"t");
let r = S.haStatesSince(-1); assert(r.full && Object.keys(r.states).length===2);
const seq = r.seq;
r = S.haStatesSince(seq); assert(!r.full && Object.keys(r.changes).length===0);
S.serverHaStates["a.x"] = {entity_id:"a.x",state:"off",last_updated:"2"}; S.noteHaStateChange("a.x");
r = S.haStatesSince(seq); assert(!r.full && r.changes["a.x"].state==="off" && Object.keys(r.changes).length===1);
const s2 = r.seq;
replace([{entity_id:"a.x",state:"off",last_updated:"2"},{entity_id:"c.z",state:"on",last_updated:"1"}],"t");
r = S.haStatesSince(s2); assert(!r.full); assert.deepStrictEqual(Object.keys(r.changes).sort(),["b.y","c.z"]); assert(r.changes["b.y"]===null);
r = S.haStatesSince(99999); assert(r.full);
S.markHaStatesReset(); r = S.haStatesSince(s2); assert(r.full);
console.log("delta ok");
