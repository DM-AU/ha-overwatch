#!/usr/bin/env node
/* Tests for choosing an alarm's zones by floor, group and zone (features/alarms/ow-alarm-members.js, D-018). */
const assert = require("assert");
const path = require("path");
const M = require(path.join(__dirname, "../ha-overwatch/overwatch/features/alarms/ow-alarm-members.js"));

const home = () => ({
  floors: [{ id: "ground" }, { id: "upper" }],
  groups: [{ id: "front", zone_ids: ["gate", "lawn"] }, { id: "beds", zone_ids: ["bed1", "bed2"] }, { id: "stairs", zone_ids: ["hall", "landing"] }],
  zones: [{ id: "gate" }, { id: "lawn" }, { id: "hall", floor_id: "ground" }, { id: "shed", floor_id: "ground" },
    { id: "landing", floor_id: "upper" }, { id: "bed1", floor_id: "upper" }, { id: "bed2", floor_id: "upper" }],
});
const none = () => ({ floor_ids: [], group_ids: [], zone_ids: [] });
const zones = (mem, h) => [...M.covered(mem, h)].sort().join(" ");

// A chosen group or floor is stored as such, so a zone added later is covered.
{
  const h = home(), mem = none();
  M.set(mem, h, "zone", "gate", true);
  M.set(mem, h, "group", "front", true);
  assert.deepStrictEqual(mem, { floor_ids: [], group_ids: ["front"], zone_ids: [] });
  h.zones.push({ id: "path" });
  h.groups[0].zone_ids.push("path");
  assert.strictEqual(zones(mem, h), "gate lawn path");
  M.set(mem, h, "floor", "ground", true);
  assert.deepStrictEqual(mem, { floor_ids: ["ground"], group_ids: [], zone_ids: [] });
}
// All the zones of a group ticked one by one is not the same as the group.
{
  const h = home(), mem = { ...none(), zone_ids: ["gate", "lawn"] };
  assert.strictEqual(M.state(mem, h, "group", "front"), "some");
  M.set(mem, h, "group", "front", true);
  assert.strictEqual(M.state(mem, h, "group", "front"), "on");
}
// Taking one zone out of a floor keeps the groups that are still whole.
{
  const h = home(), mem = { ...none(), floor_ids: ["upper"] };
  assert.strictEqual(M.state(mem, h, "group", "beds"), "on");
  assert.strictEqual(M.state(mem, h, "group", "stairs"), "some");
  M.set(mem, h, "zone", "landing", false);
  assert.deepStrictEqual(mem, { floor_ids: [], group_ids: ["beds"], zone_ids: [] });
}
// Everything, less one zone.
{
  const h = home(), mem = none();
  M.set(mem, h, "all", "", true);
  assert.ok(M.isAll(mem));
  M.set(mem, h, "zone", "shed", false);
  assert.deepStrictEqual(mem.floor_ids, ["upper"]);
  assert.strictEqual(zones(mem, h), "bed1 bed2 gate hall landing lawn");
  M.set(mem, h, "all", "", false);
  assert.deepStrictEqual(mem, none());
}
// Any run of ticks covers exactly the zones ticked.
{
  const h = home(), mem = none(), expected = new Set();
  const targets = [["all", ""], ...h.floors.map(f => ["floor", f.id]), ...h.groups.map(g => ["group", g.id]), ...h.zones.map(z => ["zone", z.id])];
  const inside = { all: () => h.zones.map(z => z.id), floor: id => h.zones.filter(z => (z.floor_id || "ground") === id).map(z => z.id),
    group: id => h.groups.find(g => g.id === id).zone_ids, zone: id => [id] };
  let seed = 7;
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  for (let i = 0; i < 5000; i++) {
    const [type, id] = targets[random(targets.length)], on = random(2) === 1;
    M.set(mem, h, type, id, on);
    inside[type](id).forEach(z => on ? expected.add(z) : expected.delete(z));
    assert.strictEqual(zones(mem, h), [...expected].sort().join(" "), `step ${i}: ${type} ${id} ${on}`);
    const all = M.state(mem, h, type, id);
    assert.strictEqual(all, on ? "on" : "off", `step ${i}: ${type} ${id}`);
  }
}
console.log("alarm members ok");
