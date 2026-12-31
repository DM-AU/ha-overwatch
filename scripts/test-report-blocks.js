// Tests for the blocks of the alarm and detection reports (server-modules/core/report-blocks.js, D-119).
// Run: node scripts/test-report-blocks.js
"use strict";
const assert = require("assert"), path = require("path");
const B = require(path.join(__dirname, "..", "ha-overwatch", "overwatch", "server-modules", "core", "report-blocks"));
const MIN = 60000, time = ms => `${ms / MIN}`;
const seen = (at, until, more) => ({ at: at * MIN, until: until === null ? null : until * MIN, type: "person", zones: ["Yard"], sensor: "Cam Person detected", group: "Yard", ...more });

// A visit ends after five minutes without a detection, and each kind and zone has its own.
const visits = B.visitsOf([seen(0, 1), seen(6, 7), seen(13, 14), seen(1, 2, { type: "animal" }), seen(2, 3, { group: "Gate", zones: ["Gate"] })]);
assert.deepStrictEqual(visits.map(v => [v.items[0].type, v.items[0].group, v.at / MIN, v.until / MIN, v.count]), [["person", "Yard", 0, 7, 2], ["animal", "Yard", 1, 2, 1], ["person", "Gate", 2, 3, 1], ["person", "Yard", 13, 14, 1]]);
assert.strictEqual(B.visitsOf([seen(0, 1), seen(1.03, 2)])[0].count, 1, "off for two seconds: the same detection");
assert.strictEqual(B.visitsOf([seen(0, null), seen(30, 31)]).length, 1, "it never stopped");

// What a block says.
const mark = { word: "Check", colour: "#b45309" }, block = B.visitBlock(visits[0], { mark, level: "check", time, sub: [false, "Why: <night>"], pictures: [] });
assert.deepStrictEqual([block.time, B.plain(block.head), block.sub], ["0 to 7", "Person in Yard", ["Cam Person, 2 detections", "Why: <night>"]]);
const door = B.visitBlock(B.visitsOf([seen(0, 3, { type: "door", sensor: "Side door" })])[0], { mark, level: "check", time });
assert.deepStrictEqual([door.time, B.plain(door.head)], ["0, closed 3", "Door opened in Yard"]);
assert.ok(B.blocksHtml([block]).includes("&#60;night&#62;") && !B.blocksHtml([block]).includes("<night>") && B.blockText(block).startsWith("0 to 7  Check: Person in Yard\n"));

// Pictures: the first, the last and between, and of one moment the sharp one.
const pic = (s, more) => ({ name: "Cam", at: s * 1000, bytes: 10, cid: `p${s}`, ...more });
assert.deepStrictEqual(B.pick([0, 20, 40, 60, 80].map(s => pic(s))).map(p => p.cid), ["p0", "p40", "p80"]);
assert.deepStrictEqual(B.pick([pic(0, { small: true }), pic(3), pic(5)]).map(p => p.cid), ["p3"]);
// When not all fit: one of each block first, and ordinary blocks last.
const blocks = [{ level: "ordinary", pictures: [pic(1), pic(2)] }, { level: "check", pictures: [pic(3), pic(4)] }, { level: "check", pictures: [pic(5)] }];
assert.deepStrictEqual([...B.fitting(blocks, { max: 9, maxBytes: 40 }).cids], ["p3", "p5", "p1", "p4"]);
assert.deepStrictEqual([...B.fitting(blocks, { top: pic(4), max: 3, maxBytes: 99 }).cids], ["p4", "p5", "p1"], "the one on top counts for its block");

// All lines, for the PDF: no line for what stopped, and no red or green.
assert.deepStrictEqual(B.allRows([{ tone: "bad", devices: "Cam", until: "Until 5", pictures: [] }, { tone: "good", off: true, pictures: [] }, { tone: "alarm", devices: "", pictures: [] }]).map(r => [r.tone, r.devices]), [["", "Cam\nUntil 5"], ["alarm", ""]]);
assert.deepStrictEqual([null, [], ["Sam"], ["Sam", "Alex"]].map(B.homeText), ["", "Nobody", "Sam", "Sam and Alex"]);
console.log("Report blocks: OK");
