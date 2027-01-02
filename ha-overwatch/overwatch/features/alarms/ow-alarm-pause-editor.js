/* HA Overwatch: the "Disarm when someone goes out" section of the alarm editor (D-047, D-139). It edits draft.pause:
 * { minutes, doors: [entity], motion: [entity], not_while: [alarm id] }. The server does the disarming
 * (server-modules/core/alarm-pause.js). Classic script; loaded before modules/ow-alarms.js, which calls it. The server and the
 * tests also load it, for what is pure. */
const OW_AlarmPauseEditor = (() => {
  const DOOR = ["door", "garage_door", "opening", "gate", "garage"];
  const MOTION = ["motion", "occupancy", "presence"];
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const nameOf = (states, id) => states[id]?.attributes?.friendly_name || id;

  /* The right kind by device class. Without one, only what the name ends in counts: a camera called "Front Gate" has a "Front Gate
   * Siren detected" (D-085). */
  const ends = words => new RegExp(`(^|[^a-z])(${words})([^a-z]+(detected|detection|detect|sensor|contact|state|status|\\d+))*$`, "i");
  const DOOR_NAME = ends("doors?|gates?|opening"), MOTION_NAME = ends("motion|occupancy|presence|person|people|human|animal|pet|dog|cat|vehicle|car");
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
  /* Chosen movement sensors that can never disarm the alarm: [{ entity_id, name, text }]. Pure, so the server can call it too:
   * alarm: as saved, states: entity id -> HA state. */
  function problems(alarm, states) {
    if (!(alarm.pause?.minutes > 0)) return [];
    return (alarm.pause.motion || []).filter(id => noMovement(states, id)).map(id => {
      const name = nameOf(states, id);
      return { entity_id: id, name, text: `"${name}" has no movement sensor in it, only doors, so it never disarms the alarm. Untick it and choose the movement sensor itself.` };
    });
  }
  const problemsHtml = (draft, states) => problems(draft, states).map(x => `<p class="owa-muted own-warn">${esc(x.text)}</p>`).join("");
  const isMovement = (states, id) => !noMovement(states, id) && (movementLike(states, id) || inside(states, id).some(m => movementLike(states, m)));
  const isDoor = (states, id) => doorLike(states, id) && !inside(states, id).some(m => movementLike(states, m));

  /* The doors and movement sensors of the Zone Editor, each once: { doors, motion } of { id, name, where }. Pure. A door is what the
   * Zone Editor has as a door, whatever it is called; nothing is taken for one here (D-141). Movement is every sensor of a zone that
   * sees movement. What is ghosted in a zone, or waits there for "You decide", does not count for that zone.
   * home: { zones, pins: its doors, waiting(zoneId): a Set of entity ids, copies(id): the same sensor in every copy of a merged camera }. */
  function fromZones(states, { zones, pins, waiting = () => new Set(), copies = id => [id] }) {
    const list = () => { const rows = new Map(); return { rows, add(id, name, zone) {
      const row = rows.get(copies(id).find(x => rows.has(x)) || id);
      if (!row) rows.set(id, { id, name: name || nameOf(states, id), zones: [zone] }); else if (!row.zones.includes(zone)) row.zones.push(zone);
    } }; };
    const doors = list(), motion = list();
    for (const z of zones) {
      const asked = waiting(z.id), own = id => id && !(z.ha_excluded_entities || []).includes(id) && !asked.has(id), zone = z.name || z.id;
      for (const pin of pins) {
        const id = pin.sensor_entity || pin.control_entity;
        if ((pin.zone_ids?.length ? pin.zone_ids : [pin.zone_id]).includes(z.id) && own(id)) doors.add(id, pin.name, zone);
      }
      for (const id of z.sensors || []) if (own(id) && isMovement(states, id)) motion.add(id, "", zone);
    }
    const done = ({ rows }) => [...rows.values()].map(r => ({ id: r.id, name: r.name, where: r.zones.join(", ") }));
    return { doors: done(doors), motion: done(motion) };
  }
  const pins = () => (typeof doorPins === "undefined" ? [] : doorPins);
  const home = () => ({
    zones: window.OW?.zones || [], pins: pins(), copies: id => window.OW?.cameraMerges?.sensorsOf(id) || [id],
    waiting: id => (typeof deviceInboxDecides === "function" ? deviceInboxDecides(id) : new Set()),
  });
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
  const KINDS = { doors: ["door", isDoor], motion: ["movement sensor", isMovement] };

  // The rows of one list: what is chosen on top, whatever it is, then what the Zone Editor has.
  function sensors(states, kind, chosen, from = home()) {
    const known = fromZones(states, from)[kind], ghosted = id => from.zones.some(z => (z.ha_excluded_entities || []).includes(id));
    const why = id => (!states[id] ? "Not in Home Assistant now" : ghosted(id) ? "Ignored in the Zone Editor" : `Not a ${KINDS[kind][0]} in the Zone Editor`);
    const mine = chosen.map(id => known.find(r => r.id === id) || { id, name: from.pins.find(p => p.sensor_entity === id)?.name || nameOf(states, id), where: why(id) });
    return [...mine.sort(byName), ...known.filter(r => !chosen.includes(r.id)).sort(byName)];
  }
  // Every other sensor, those that look right first. A sensor group with only doors in it is never offered as movement.
  function others(states, kind, listed) {
    const fit = KINDS[kind][1];
    return Object.keys(states).filter(id => /^(binary_sensor|cover)\./.test(id) && !id.startsWith("binary_sensor.overwatch_") && !listed.includes(id) && !(kind === "motion" && noMovement(states, id)))
      .map(id => ({ id, name: nameOf(states, id), where: "", fits: fit(states, id) })).sort((a, b) => b.fits - a.fits || byName(a, b));
  }

  // The lists are also for the "Arms and disarms by itself" section (ow-alarm-auto-editor.js). more: offer every other sensor too.
  const rowsHtml = (key, title, rows, chosen, empty) => `
      ${rows.length > 8 ? `<input type="search" class="owa-input" data-pause-filter placeholder="Filter" aria-label="Filter ${title}">` : ""}
      <div class="owa-tree">${rows.map(r => `
        <label class="owa-row" data-name="${esc(`${r.name} ${r.where || ""}`.toLowerCase())}"><input type="checkbox" data-pause="${key}" value="${esc(r.id)}" ${chosen.includes(r.id) ? "checked" : ""}><span title="${esc(r.id)}">${esc(r.name)}${r.where ? `<small>${esc(r.where)}</small>` : ""}</span></label>`).join("") || `<div class="owa-muted">${empty}</div>`}
      </div>`;
  const pickList = (key, title, rows, chosen, empty, more = false) => `
    <fieldset class="owa-pick">
      <legend>${title}</legend>${rowsHtml(key, title, rows, chosen, empty)}
      ${more ? `<details class="owa-others" data-pause-others="${key}"><summary>Choose another sensor from Home Assistant</summary><div></div></details>` : ""}
    </fieldset>`;
  const doorList = (title, states, chosen) => pickList("doors", title, sensors(states, "doors", chosen), chosen, "No zone has a door yet. Add your doors in the Zone Editor.", true);
  const motionList = (states, chosen) => pickList("motion", "Movement sensors inside, near those doors", sensors(states, "motion", chosen), chosen, "No zone has a movement sensor yet. Add them in the Zone Editor.", true);

  function html(draft, alarms, states) {
    const p = draft.pause || {};
    const doors = p.doors || [], motion = p.motion || [], notWhile = p.not_while || [];
    return `
      <p class="owa-muted">When one of these doors opens within a minute of movement inside, the alarm is disarmed for this long, then arms again by itself. Someone coming from outside does not disarm it, and neither does a door that opens while the alarm is triggered.</p>
      ${OW_Stepper.line("Disarm for", "0 switches this off.", OW_Stepper.html({ label: "Disarm for", value: Number(p.minutes) || 0, unit: "minutes", max: 1440, attrs: 'id="owaPauseMinutes"' }))}
      ${doorList("Doors people go out by", states, doors)}
      ${motionList(states, motion)}
      <div data-pause-problems>${problemsHtml(draft, states)}</div>
      ${pickList("not_while", "Don't disarm it while one of these alarms is Armed", alarms.filter(a => a.id !== draft.id).map(a => ({ id: a.id, name: a.name || a.id })), notWhile, "No other alarms.")}`;
  }

  function wire(root, draft, states) {
    const pause = () => (draft.pause ||= { minutes: 0, doors: [], motion: [], not_while: [] });
    root.querySelector("#owaPauseMinutes").oninput = e => { pause().minutes = OW_Stepper.read(e.target); };
    root.addEventListener("change", e => {
      const key = e.target.dataset.pause;
      if (key) pause()[key] = [...root.querySelectorAll(`[data-pause="${key}"]:checked`)].map(x => x.value);
      root.querySelector("[data-pause-problems]").innerHTML = problemsHtml(draft, states);
    });
    wireLists(root, states);
  }
  // The filters, and the other sensors, which are only listed once someone asks for them: there can be very many.
  function wireLists(root, states) {
    root.querySelectorAll("[data-pause-filter]").forEach(input => {
      input.oninput = () => {
        const q = input.value.trim().toLowerCase();
        input.nextElementSibling.querySelectorAll("[data-name]").forEach(row => { row.style.display = row.dataset.name.includes(q) ? "" : "none"; });
      };
    });
    root.querySelectorAll("[data-pause-others]").forEach(box => {
      box.ontoggle = () => {
        const list = box.querySelector("div"), key = box.dataset.pauseOthers;
        if (!box.open || list.childElementCount) return;
        const listed = [...box.parentElement.querySelectorAll("[data-pause]")].map(x => x.value);
        list.innerHTML = rowsHtml(key, "the other sensors", others(states, key, listed), [], "Home Assistant has no other sensors.");
        wireLists(list, states);
      };
    });
  }

  function summary(draft, states) {
    const p = draft.pause;
    if (!(p?.minutes > 0)) return "Off";
    if (!p.doors.length || !p.motion.length) return `Does nothing yet: choose ${p.doors.length ? "a movement sensor" : "a door"}`;
    const doors = p.doors.map(id => pins().find(pin => pin.sensor_entity === id)?.name || nameOf(states, id)), wrong = problems(draft, states)[0];
    if (wrong) return `Disarms for ${p.minutes} min, but ${wrong.name} has no movement sensor in it`;
    return `Disarms for ${p.minutes} min, then arms again: ${doors.slice(0, 2).join(", ")}${doors.length > 2 ? ` and ${doors.length - 2} more` : ""}`;
  }

  return { html, wire, summary, isMovement, isDoor, problems, fromZones, sensors, others, pickList, doorList, motionList, wireLists };
})();
if (typeof module !== "undefined") module.exports = OW_AlarmPauseEditor;
