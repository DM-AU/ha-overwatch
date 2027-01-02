/* HA Overwatch: the "Disarm when someone goes out" section of the alarm editor (D-047, D-139). It edits draft.pause:
 * { minutes, doors, doors_in, motion, motion_in, not_while: [alarm id] }; for the doors and movement sensors see
 * ow-alarm-sensor-picker.js. The server does the disarming (server-modules/core/alarm-pause.js). Classic script; loaded after
 * ow-alarm-sensor-picker.js and before modules/ow-alarms.js, which calls it. The server and the tests also load it, for what is pure. */
const OW_AlarmPauseEditor = (() => {
  const picker = typeof OW_SensorPicker !== "undefined" ? OW_SensorPicker : require("./ow-alarm-sensor-picker.js");
  const { noMovement, nameOf } = picker;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  // What is ticked in one of the two lists of an alarm's pause or automatic level, and the other way round.
  const selOf = (part, kind) => ({ ids: part?.[kind] || [], scope: part?.[`${kind}_in`] });
  const partOf = (kind, sel) => ({ [kind]: sel.ids, [`${kind}_in`]: sel.scope });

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

  // A plain list to tick, also for the "Arms and disarms by itself" section (ow-alarm-auto-editor.js).
  const pickList = (key, title, rows, chosen, empty) => `
    <fieldset class="owa-pick">
      <legend>${title}</legend>
      <div class="owa-tree">${rows.map(r => `
        <label class="owa-row"><input type="checkbox" data-pause="${key}" value="${esc(r.id)}" ${chosen.includes(r.id) ? "checked" : ""}><span title="${esc(r.id)}">${esc(r.name)}</span></label>`).join("") || `<div class="owa-muted">${empty}</div>`}
      </div>
    </fieldset>`;
  const MOTION_TITLE = "Movement sensors inside, near those doors";
  const TICK_HELP = '<p class="owa-muted">Tick a zone to use all its doors or movement sensors, also those added later. Open it to tick them one by one. Movement in zones marked as outside is not listed.</p>';

  function html(draft, alarms) {
    const p = draft.pause || {};
    return `
      <p class="owa-muted">When one of these doors opens within a minute of movement inside, the alarm is disarmed for this long, then arms again by itself. While one of these doors is open it stays Disarmed, and the time starts again when the last one closes. Someone coming from outside does not disarm it, and neither does a door that opens while the alarm is triggered.</p>
      ${OW_Stepper.line("Disarm for", "0 switches this off.", OW_Stepper.html({ label: "Disarm for", value: Number(p.minutes) || 0, unit: "minutes", max: 1440, attrs: 'id="owaPauseMinutes"' }))}
      ${TICK_HELP}
      ${picker.html("doors", "Doors people go out by")}
      ${picker.html("motion", MOTION_TITLE)}
      <div data-pause-problems></div>
      ${pickList("not_while", "Don't disarm it while one of these alarms is Armed", alarms.filter(a => a.id !== draft.id).map(a => ({ id: a.id, name: a.name || a.id })), p.not_while || [], "No other alarms.")}`;
  }

  function wire(root, draft, states) {
    const pause = () => (draft.pause ||= { minutes: 0, doors: [], motion: [], not_while: [] });
    const warn = () => { root.querySelector("[data-pause-problems]").innerHTML = problemsHtml(draft, states); };
    root.querySelector("#owaPauseMinutes").oninput = e => { pause().minutes = OW_Stepper.read(e.target); };
    root.addEventListener("change", e => { if (e.target.dataset.pause) pause().not_while = [...root.querySelectorAll("[data-pause=not_while]:checked")].map(x => x.value); });
    picker.mount(root, { states, memo: new Map(), get: kind => selOf(draft.pause, kind), set: (kind, sel) => { Object.assign(pause(), partOf(kind, sel)); warn(); } });
    warn();
  }

  function summary(draft, states) {
    const p = draft.pause;
    if (!(p?.minutes > 0)) return "Off";
    const has = kind => p[kind]?.length || picker.anyScope(p[`${kind}_in`]);
    if (!has("doors") || !has("motion")) return `Does nothing yet: choose ${has("doors") ? "a movement sensor" : "a door"}`;
    const wrong = problems(draft, states)[0];
    if (wrong) return `Disarms for ${p.minutes} min, but ${wrong.name} has no movement sensor in it`;
    return `Disarms for ${p.minutes} min, then arms again once closed: ${picker.words(states, selOf(p, "doors"), picker.here())}`;
  }

  return { html, wire, summary, problems, pickList, selOf, partOf, MOTION_TITLE, TICK_HELP };
})();
if (typeof module !== "undefined") module.exports = OW_AlarmPauseEditor;
