/* HA Overwatch: what "Someone goes out" in the alarm editor uses (D-047, D-139, D-149). It edits draft.pause:
 * { minutes, doors, doors_in, motion, motion_in, not_while: [alarm id] }; for the doors and movement sensors see
 * ow-alarm-sensor-picker.js, for the tick and the minutes ow-alarm-arming-editor.js. The server does the disarming
 * (server-modules/core/alarm-pause.js). Classic script; loaded after ow-alarm-sensor-picker.js and before
 * ow-alarm-arming-editor.js, which calls it. The server and the tests also load it, for what is pure. */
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

  // A plain list to tick, also for the people in ow-alarm-auto-editor.js.
  const pickList = (key, title, rows, chosen, empty) => `
    <fieldset class="owa-pick">
      <legend>${title}</legend>
      <div class="owa-tree">${rows.map(r => `
        <label class="owa-row"><input type="checkbox" data-pause="${key}" value="${esc(r.id)}" ${chosen.includes(r.id) ? "checked" : ""}><span title="${esc(r.id)}">${esc(r.name)}</span></label>`).join("") || `<div class="owa-muted">${empty}</div>`}
      </div>
    </fieldset>`;
  const MOTION_TITLE = "Sensors inside that see them go";

  const html = (draft, alarms) => `
    ${picker.html("doors", "Doors", "Tick a zone to include doors added later.")}
    ${picker.html("motion", MOTION_TITLE, "One of these must have seen movement in the minute before the door opens. That is how it knows they came from inside.")}
    <div data-pause-problems></div>
    ${pickList("not_while", "Leave it armed while this alarm is Armed", alarms.filter(a => a.id !== draft.id).map(a => ({ id: a.id, name: a.name || a.id })), draft.pause?.not_while || [], "No other alarms.")}`;

  // memo: a Map that keeps what is folded open.
  function wire(root, draft, states, memo) {
    const pause = () => (draft.pause ||= { minutes: 0, doors: [], motion: [], not_while: [] });
    const warn = () => { root.querySelector("[data-pause-problems]").innerHTML = problemsHtml(draft, states); };
    root.querySelector('[data-pause="not_while"]')?.closest("fieldset").addEventListener("change", () => { pause().not_while = [...root.querySelectorAll("[data-pause=not_while]:checked")].map(x => x.value); });
    picker.mount(root, { states, memo, get: kind => selOf(draft.pause, kind), set: (kind, sel) => { Object.assign(pause(), partOf(kind, sel)); warn(); } });
    warn();
  }

  // What is missing before it can do anything, or null.
  function missing(draft, states) {
    const p = draft.pause || {}, has = kind => p[kind]?.length || picker.anyScope(p[`${kind}_in`]);
    if (!has("doors")) return "Choose a door";
    if (!has("motion")) return "Choose a sensor inside";
    return null;
  }
  // The first chosen sensor that can't do what it is chosen for, in a few words.
  function wrong(draft, states) { const bad = problems(draft, states)[0]; return bad ? `. ${bad.name} has no movement sensor in it` : ""; }

  return { html, wire, missing, wrong, problems, pickList, selOf, partOf, MOTION_TITLE };
})();
if (typeof module !== "undefined") module.exports = OW_AlarmPauseEditor;
