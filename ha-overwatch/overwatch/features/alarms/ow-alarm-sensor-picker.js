/* HA Overwatch: choosing doors and movement sensors for an alarm by floor, group, zone or one by one, as under "Where" (D-142).
 * Used by "Someone goes out" under "Automatic arming". What is ticked is what is stored, next to each other:
 *   doors: [entity], motion: [entity]                  ticked one by one
 *   doors_in, motion_in: { floor_ids, group_ids, zone_ids }   ticked as a whole, as in an alarm's members (ow-alarm-members.js),
 * so a door that is added to a ticked zone later counts by itself. expand() gives every sensor that counts now; the server uses
 * it too (server-modules/core/alarm-sensors.js). Classic script; all but mount() is pure. Tests: scripts/test-sensor-picker.js. */
const OW_SensorPicker = (() => {
  const members = typeof OW_AlarmMembers !== "undefined" ? OW_AlarmMembers : require("./ow-alarm-members.js");
  const groupFloors = typeof OW_GroupFloors !== "undefined" ? OW_GroupFloors : require("../pickers/ow-group-floors.js");
  const DOOR = ["door", "garage_door", "opening", "gate", "garage"];
  const MOTION = ["motion", "occupancy", "presence"];
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const nameOf = (states, id) => states[id]?.attributes?.friendly_name || id;

  /* The right kind by device class. Without one, only what the name ends in counts: a camera called "Front Gate" has a "Front Gate
   * Siren detected" (D-085). */
  const ends = words => new RegExp(`(^|[^a-z])(${words})([^a-z]+(detected|detection|detect|sensor|contact|state|status|\\d+))*$`, "i");
  const DOOR_NAME = ends("doors?|gates?|opening"), MOTION_NAME = ends("motion|occupancy|presence|person|people|human|animal|pet|dog|cat|vehicle|car");
  const ANIMAL = ends("animals?|pets?|dogs?|cats?");
  const fits = (states, id, classes, name) => {
    const dc = states[id]?.attributes?.device_class;
    return dc ? classes.includes(dc) : name.test(nameOf(states, id)) || name.test(id);
  };
  const doorLike = (states, id) => fits(states, id, DOOR, DOOR_NAME);
  // A doorbell has the device class of movement, but it is a button.
  const movementLike = (states, id) => !/door[ _]?bell/i.test(`${id} ${nameOf(states, id)}`) && fits(states, id, MOTION, MOTION_NAME);
  // The sensors in a sensor group, also in a group inside it. Empty when it is not a group.
  function inside(states, id, seen = []) {
    const ids = states[id]?.attributes?.entity_id;
    if (!Array.isArray(ids) || seen.includes(id)) return [];
    return ids.flatMap(m => Array.isArray(states[m]?.attributes?.entity_id) ? inside(states, m, [...seen, id]) : [m]);
  }
  // A group can hold doors and movement, whatever its name says. The server counts only the movement in it
  // (movementIn in server-modules/core/sensor-groups.js).
  const noMovement = (states, id) => { const all = inside(states, id); return all.some(m => doorLike(states, m)) && !all.some(m => movementLike(states, m)); };
  const isMovement = (states, id) => !noMovement(states, id) && (movementLike(states, id) || inside(states, id).some(m => movementLike(states, m)));
  const isDoor = (states, id) => doorLike(states, id) && !inside(states, id).some(m => movementLike(states, m));
  const isAnimal = (states, id) => ANIMAL.test(nameOf(states, id)) || ANIMAL.test(id);
  const KINDS = {
    doors: { fit: isDoor, one: "door", many: "doors", empty: "No zone has a door yet. Add your doors in the Zone Editor." },
    motion: { fit: isMovement, one: "movement sensor", many: "movement sensors", empty: "No zone inside has a movement sensor yet. Add them in the Zone Editor." },
  };

  // Movement inside is what tells someone who goes out from a stranger, so a zone marked as outside has no part in it.
  const placesFor = (kind, home) => (kind === "motion" ? { ...home, zones: home.zones.filter(z => !z.outside) } : home);

  /* What the Zone Editor has: [{ id, name, zones: [zone id] }], each sensor once. A door is what is a door there, whatever it is
   * called; nothing is taken for one here (D-141). Movement is every sensor of a zone that sees movement, but not animals: a pet
   * inside while someone comes in is not someone going out. What is ignored in a zone, or waits there for "You decide", does not
   * count for that zone.
   * home: { zones, groups, floors, pins: its doors, waiting(zoneId): a Set of entity ids, copies(id): the same sensor in every copy
   * of a merged camera }. */
  function listed(states, kind, home) {
    const { pins, waiting = () => new Set(), copies = id => [id] } = home, rows = new Map();
    const add = (id, name, zone) => {
      const row = rows.get(copies(id).find(x => rows.has(x)) || id);
      if (!row) rows.set(id, { id, name: name || nameOf(states, id), zones: [zone] }); else if (!row.zones.includes(zone)) row.zones.push(zone);
    };
    for (const z of placesFor(kind, home).zones) {
      const asked = waiting(z.id), own = id => id && !(z.ha_excluded_entities || []).includes(id) && !asked.has(id);
      if (kind === "motion") { for (const id of z.sensors || []) if (own(id) && isMovement(states, id) && !isAnimal(states, id)) add(id, "", z.id); continue; }
      for (const pin of pins) {
        const id = pin.sensor_entity || pin.control_entity;
        if ((pin.zone_ids?.length ? pin.zone_ids : [pin.zone_id]).includes(z.id) && own(id)) add(id, pin.name, z.id);
      }
    }
    return [...rows.values()].sort(byName);
  }
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
  const scopeOf = scope => ({ floor_ids: [...(scope?.floor_ids || [])], group_ids: [...(scope?.group_ids || [])], zone_ids: [...(scope?.zone_ids || [])] });
  const anyScope = scope => Object.values(scopeOf(scope)).some(l => l.length);

  // Every door and movement sensor that counts now. part: { doors, doors_in, motion, motion_in }, as an alarm has it.
  function expand(part, states, home) {
    const of = kind => {
      const own = part?.[kind] || [], scope = part?.[`${kind}_in`];
      if (!anyScope(scope)) return own;
      const zones = members.covered(scopeOf(scope), placesFor(kind, home));
      return [...new Set([...own, ...listed(states, kind, home).filter(r => r.zones.some(z => zones.has(z))).map(r => r.id)])];
    };
    return { ...part, doors: of("doors"), motion: of("motion") };
  }

  // Every other sensor, those that look right first. A sensor group with only doors in it is never offered as movement.
  function others(states, kind, listed) {
    const fit = KINDS[kind].fit;
    return Object.keys(states).filter(id => /^(binary_sensor|cover)\./.test(id) && !id.startsWith("binary_sensor.overwatch_") && !listed.includes(id) && !(kind === "motion" && noMovement(states, id)))
      .map(id => ({ id, name: nameOf(states, id), where: "", fits: fit(states, id) })).sort((a, b) => b.fits - a.fits || byName(a, b));
  }


  /* A tick. sel: { ids, scope }, type: "item", "zone", "group", "floor" or "all". Returns the new sel. */
  function choose(sel, rows, home, type, id, on) {
    const scope = scopeOf(sel.scope), copies = home.copies || (x => [x]), same = row => x => copies(row.id).includes(x);
    let ids = [...sel.ids];
    if (type !== "item") {
      members.set(scope, home, type, id, on);
      // A zone that is ticked as a whole has no ticks of its own, and one that is unticked keeps none.
      const gone = new Set(on ? members.covered(scope, home) : members.zonesOf(home, type, id));
      for (const r of rows) if (r.zones.some(z => gone.has(z))) ids = ids.filter(x => !same(r)(x));
      return { ids, scope };
    }
    if (on) return { ids: [...ids, id], scope };
    const row = rows.find(r => r.id === id) || { id, zones: [] };
    // Taken out of a zone that was ticked as a whole: the rest of that zone stays, one by one.
    const covered = members.covered(scope, home);
    for (const z of row.zones.filter(x => covered.has(x))) {
      members.set(scope, home, "zone", z, false);
      for (const r of rows) if (r.id !== id && r.zones.includes(z) && !ids.some(same(r))) ids.push(r.id);
    }
    return { ids: ids.filter(x => !same(row)(x)), scope };
  }

  /* The tree as rows: [{ type, id, name, pad, state: "on" | "some" | "off", note, open }]. open is undefined for a door or sensor.
   * isOpen(key). Only places with something to choose are listed, and those that are ticked. */
  function tree(states, kind, sel, whole, isOpen) {
    const home = placesFor(kind, whole), rows = listed(states, kind, home), scope = scopeOf(sel.scope), copies = home.copies || (x => [x]);
    const covered = members.covered(scope, home), K = KINDS[kind], out = [];
    const chosen = r => r.zones.some(z => covered.has(z)) || copies(r.id).some(x => sel.ids.includes(x));
    const inZones = zones => rows.filter(r => r.zones.some(z => zones.includes(z)));
    const count = n => `${n} ${n === 1 ? K.one : K.many}`;
    function place(type, id, name, pad) {
      const zones = members.zonesOf(home, type, id), own = inZones(zones), whole = members.state(scope, home, type, id) === "on";
      const ticked = own.filter(chosen).length;
      if (!own.length && !zones.some(z => covered.has(z)) && !(whole && type !== "all")) return null;
      const state = whole ? "on" : ticked || zones.some(z => covered.has(z)) ? "some" : "off";
      const note = whole ? `${own.length ? `All: ${count(own.length)}` : `No ${K.one} yet`}, and any added later` : ticked ? `${ticked} of ${count(own.length)}` : own.length ? count(own.length) : "";
      const key = `${type}:${id}`, row = { type, id, name, pad, state, note, key, open: isOpen(key, state) };
      out.push(row);
      return row;
    }
    function zone(z, pad) {
      const row = place("zone", z.id, z.name || z.id, pad);
      if (row?.open) for (const r of inZones([z.id])) out.push({ type: "item", id: r.id, name: r.name, pad: pad + 22, state: chosen(r) ? "on" : "off", note: "" });
      else if (row && !inZones([z.id]).length) row.open = undefined;
    }
    const zoneOf = id => home.zones.find(z => z.id === id), grouped = new Set(home.groups.flatMap(g => g.zone_ids || []));
    const group = (ref, name, pad) => { if (place("group", ref, name, pad)?.open) groupFloors.zones(home, ref).forEach(id => zone(zoneOf(id), pad + 22)); };
    // Everywhere would count the movement outside as well, where zones are not marked as outside.
    if (kind === "doors" && rows.length) { place("all", "", "Everywhere", 0).open = undefined; }
    for (const f of home.floors) {
      if (!place("floor", f.id, f.name || f.id, 0)?.open) continue;
      const on = members.zonesOf(home, "floor", f.id);
      for (const g of home.groups) { const ref = groupFloors.ref(home, g.id, f.id); if (groupFloors.zones(home, ref).some(z => on.includes(z))) group(ref, g.name || g.id, 22); }
      on.filter(z => !grouped.has(z)).forEach(z => zone(zoneOf(z), 22));
    }
    if (!home.floors.length) {
      home.groups.forEach(g => group(g.id, g.name || g.id, 0));
      home.zones.filter(z => !grouped.has(z.id)).forEach(z => zone(z, 0));
    }
    return { rows: out, listed: rows };
  }

  // What is ticked but not in the tree, with why: it stays in sight, and keeps working.
  function strays(states, kind, sel, whole, rows) {
    const copies = whole.copies || (x => [x]), shown = new Set(rows.flatMap(r => copies(r.id)));
    const why = id => {
      if (!states[id]) return "Not in Home Assistant now";
      const has = whole.zones.filter(z => (kind === "motion" ? z.sensors || [] : whole.pins.filter(p => (p.zone_ids?.length ? p.zone_ids : [p.zone_id]).includes(z.id)).map(p => p.sensor_entity || p.control_entity)).includes(id));
      if (whole.zones.some(z => (z.ha_excluded_entities || []).includes(id))) return "Ignored in the Zone Editor";
      if (kind === "motion" && has.length && isMovement(states, id)) return isAnimal(states, id) ? "Detects animals" : "In a zone marked as outside";
      return `Not a ${KINDS[kind].one} in the Zone Editor`;
    };
    return sel.ids.filter(id => !shown.has(id)).map(id => ({ id, name: pinName(whole, id) || nameOf(states, id), note: why(id) })).sort(byName);
  }
  const pinName = (home, id) => home.pins.find(p => p.sensor_entity === id)?.name;

  // In a few words, for a summary: "Entryway, Garage and 2 more".
  const words = (states, sel, home) => join(names(states, sel, home), "and");
  const join = (all, last) => (all.length > 2 ? `${all.slice(0, 2).join(", ")} ${last} ${all.length - 2} more` : all.join(` ${last} `));
  function names(states, sel, home) {
    const named = (list, ids) => ids.map(id => list.find(x => x.id === id)?.name).filter(Boolean), scope = scopeOf(sel.scope);
    const all = members.isAll(scope) ? ["Everywhere"] : [...named(home.floors, scope.floor_ids), ...scope.group_ids.map(id => groupFloors.name(home, id)).filter(Boolean), ...named(home.zones, scope.zone_ids)];
    all.push(...sel.ids.map(id => pinName(home, id) || nameOf(states, id)));
    return all;
  }

  /* ── On the page ── */
  const pins = () => (typeof doorPins === "undefined" ? [] : doorPins);
  const here = () => ({
    zones: window.OW?.zones || [], groups: window.OW?.groups || [], floors: window.OW_Floors?.getFloors?.() || [], pins: pins(),
    copies: id => window.OW?.cameraMerges?.sensorsOf(id) || [id], waiting: id => (typeof deviceInboxDecides === "function" ? deviceInboxDecides(id) : new Set()),
  });
  const rowHtml = r => `<label class="owa-row" style="padding-left:${r.pad || 0}px">${r.open === undefined ? '<span class="owa-exp"></span>' : `<button type="button" class="owa-exp" data-sp-open="${esc(r.key)}" aria-expanded="${r.open}" aria-label="Show what is in ${esc(r.name)}">${r.open ? "▾" : "▸"}</button>`}
    <input type="checkbox" data-sp="${r.type}" value="${esc(r.id)}" data-mixed="${r.state === "some"}" ${r.state === "on" ? "checked" : ""}><span title="${esc(r.type === "item" ? r.id : "")}">${esc(r.name)}${r.note ? `<small>${esc(r.note)}</small>` : ""}</span></label>`;
  const html = (kind, title, help = "") => `<fieldset class="owa-pick owa-places" data-sensor-picker="${kind}"><legend>${title}</legend>${help && `<p class="owa-muted">${help}</p>`}<div class="owa-tree"></div>
      <details class="owa-others"><summary>Choose another sensor from Home Assistant</summary><div></div></details></fieldset>`;

  /* Fills the lists of html() in root. get(kind) -> { ids, scope }, set(kind, sel), memo: a Map that keeps what is folded open
   * when the section is drawn again. */
  function mount(root, { states, get, set, memo }) {
    root.querySelectorAll("[data-sensor-picker]").forEach(box => {
      const kind = box.dataset.sensorPicker, list = box.querySelector(".owa-tree"), more = box.querySelector(".owa-others"), rest = more.querySelector("div");
      // Folded open at first where only some of it is ticked, so that every single tick is in sight.
      const isOpen = (key, state) => { const at = `${kind} ${key}`; if (!memo.has(at)) memo.set(at, state === "some"); return memo.get(at); };
      let found;
      const draw = () => {
        const home = here(), sel = get(kind);
        found = tree(states, kind, sel, home, isOpen);
        const extra = strays(states, kind, sel, home, found.listed).map(r => ({ ...r, type: "item", state: "on" }));
        list.innerHTML = [...extra, ...found.rows].map(rowHtml).join("") || `<div class="owa-muted">${KINDS[kind].empty}</div>`;
        list.querySelectorAll("[data-mixed=true]").forEach(x => { x.indeterminate = true; });
        if (more.open) drawOthers();
      };
      const filterOthers = () => { const q = rest.querySelector("input[type=search]")?.value.trim().toLowerCase() || ""; rest.querySelectorAll("[data-name]").forEach(r => { r.style.display = r.dataset.name.includes(q) ? "" : "none"; }); };
      // Only listed once someone asks for them: there can be very many.
      function drawOthers() {
        if (rest.childElementCount) { const ids = get(kind).ids; rest.querySelectorAll("[data-sp]").forEach(x => { x.checked = ids.includes(x.value); }); return; }
        const shown = [...found.listed.map(r => r.id), ...get(kind).ids];
        rest.innerHTML = `<input type="search" class="owa-input" placeholder="Filter" aria-label="Filter the other sensors"><div class="owa-tree">${others(states, kind, shown).map(r => `<label class="owa-row" data-name="${esc(r.name.toLowerCase())}"><input type="checkbox" data-sp="item" value="${esc(r.id)}"><span title="${esc(r.id)}">${esc(r.name)}</span></label>`).join("") || '<div class="owa-muted">Home Assistant has no other sensors.</div>'}</div>`;
        rest.querySelector("input").oninput = filterOthers;
      }
      more.ontoggle = () => { if (more.open) drawOthers(); };
      const again = (attr, value) => [...list.querySelectorAll(`[${attr}]`)].find(x => (attr === "data-sp-open" ? x.dataset.spOpen : `${x.dataset.sp} ${x.value}`) === value)?.focus({ preventScroll: true });
      list.onclick = e => {
        const key = e.target.closest("[data-sp-open]")?.dataset.spOpen;
        if (!key) return;
        e.preventDefault();
        memo.set(`${kind} ${key}`, !memo.get(`${kind} ${key}`));
        draw();
        again("data-sp-open", key);
      };
      box.onchange = e => {
        const { sp } = e.target.dataset;
        if (!sp) return;
        const at = `${sp} ${e.target.value}`, inList = list.contains(e.target);
        set(kind, choose(get(kind), found.listed, placesFor(kind, here()), sp, e.target.value, e.target.checked));
        draw();
        if (inList) again("data-sp", at);
      };
      draw();
    });
  }

  return { expand, listed, others, choose, tree, strays, words, names, html, mount, here, anyScope, isMovement, isDoor, noMovement, nameOf };
})();
if (typeof module !== "undefined") module.exports = OW_SensorPicker;
