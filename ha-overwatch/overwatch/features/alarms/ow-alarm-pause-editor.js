/* HA Overwatch: the "Pause when someone goes out" section of the alarm editor (D-047). It edits draft.pause:
 * { minutes, doors: [entity], motion: [entity], not_while: [alarm id] }. The server does the pausing
 * (server-modules/core/alarm-pause.js). Classic script; loaded before modules/ow-alarms.js, which calls it. */
const OW_AlarmPauseEditor = (() => {
  const DOOR = ["door", "garage_door", "opening", "window", "gate", "garage"];
  const MOTION = ["motion", "occupancy", "presence"];
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const nameOf = (states, id) => states[id]?.attributes?.friendly_name || id;

  // Sensors of the right kind by device class, or by name when they have none.
  function candidates(states, classes, words, chosen) {
    const fits = id => {
      const dc = states[id].attributes?.device_class;
      return dc ? classes.includes(dc) : words.test(`${id} ${nameOf(states, id)}`);
    };
    const ids = Object.keys(states).filter(id => /^(binary_sensor|cover)\./.test(id) && !id.startsWith("binary_sensor.overwatch_") && fits(id));
    const all = [...new Set([...chosen, ...ids])];
    // Chosen ones on top, then by name.
    return all.sort((a, b) => chosen.includes(b) - chosen.includes(a) || nameOf(states, a).localeCompare(nameOf(states, b), undefined, { numeric: true }));
  }

  const pickList = (key, title, rows, chosen, empty) => `
    <fieldset class="owa-pick">
      <legend>${title}</legend>
      ${rows.length > 8 ? `<input type="search" class="owa-input" data-pause-filter placeholder="Filter" aria-label="Filter ${title}">` : ""}
      <div class="owa-tree">${rows.map(r => `
        <label class="owa-row" data-name="${esc(r.name.toLowerCase())}"><input type="checkbox" data-pause="${key}" value="${esc(r.id)}" ${chosen.includes(r.id) ? "checked" : ""}><span title="${esc(r.id)}">${esc(r.name)}</span></label>`).join("") || `<div class="owa-muted">${empty}</div>`}
      </div>
    </fieldset>`;

  function html(draft, alarms, states) {
    const p = draft.pause || {};
    const sensors = (classes, words, chosen) => candidates(states, classes, words, chosen).map(id => ({ id, name: nameOf(states, id) }));
    const doors = p.doors || [], motion = p.motion || [], notWhile = p.not_while || [];
    return `
      <p class="owa-muted">When one of these doors opens within a minute of movement inside, the alarm is disarmed for this long, then arms again. Someone coming from outside does not pause it, and neither does a door that opens while the alarm is triggered.</p>
      <label class="owa-field"><span>Minutes, 0 is off</span><input id="owaPauseMinutes" class="owa-input" type="number" min="0" max="1440" placeholder="0" value="${Number(p.minutes) || ""}"></label>
      ${pickList("doors", "Doors people go out by", sensors(DOOR, /door|gate/i, doors), doors, "No door sensors found in Home Assistant.")}
      ${pickList("motion", "Movement sensors inside, near those doors", sensors(MOTION, /motion|occupancy|presence|person/i, motion), motion, "No movement sensors found in Home Assistant.")}
      ${pickList("not_while", "Don't pause while one of these alarms is Armed", alarms.filter(a => a.id !== draft.id).map(a => ({ id: a.id, name: a.name || a.id })), notWhile, "No other alarms.")}`;
  }

  function wire(root, draft) {
    const pause = () => (draft.pause ||= { minutes: 0, doors: [], motion: [], not_while: [] });
    root.querySelector("#owaPauseMinutes").oninput = e => { pause().minutes = Math.min(Math.max(Math.round(Number(e.target.value)) || 0, 0), 1440); };
    root.querySelectorAll("[data-pause]").forEach(box => {
      box.onchange = () => { pause()[box.dataset.pause] = [...root.querySelectorAll(`[data-pause="${box.dataset.pause}"]:checked`)].map(x => x.value); };
    });
    root.querySelectorAll("[data-pause-filter]").forEach(input => {
      input.oninput = () => {
        const q = input.value.trim().toLowerCase();
        input.parentElement.querySelectorAll("[data-name]").forEach(row => { row.style.display = row.dataset.name.includes(q) ? "" : "none"; });
      };
    });
  }

  function summary(draft, states) {
    const p = draft.pause;
    if (!(p?.minutes > 0)) return "Off";
    if (!p.doors.length || !p.motion.length) return `${p.minutes} min, but choose ${p.doors.length ? "a movement sensor" : "a door"}`;
    const doors = p.doors.map(id => nameOf(states, id));
    return `${p.minutes} min: ${doors.slice(0, 2).join(", ")}${doors.length > 2 ? ` and ${doors.length - 2} more` : ""}`;
  }

  return { html, wire, summary };
})();
