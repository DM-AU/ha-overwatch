/* HA Overwatch: the "Automatic level" section of the alarm editor (D-111). It edits draft.auto:
 * { mode: "off" | "report" | "on", levels: { out, area, night, day }, people, doors, doors_in, motion, motion_in, still_min, guests: "cap" | "arm" }.
 * The server applies the rules (server-modules/core/alarm-auto.js). Classic script; loaded after ow-alarm-sensor-picker.js and
 * ow-alarm-pause-editor.js, whose lists it uses, and before modules/ow-alarms.js, which calls it. */
const OW_AlarmAutoEditor = (() => {
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  // Must match DEFAULTS in server-modules/core/alarm-auto.js (scripts/test-alarm-auto.js checks it).
  const DEFAULTS = {
    outside: { out: "armed", area: "zones_off", night: "armed", day: "zones_on" },
    inside: { out: "armed", area: "none", night: "zones_off", day: "zones_off" },
  };
  const LEVELS = { armed: "Armed", zones_on: "Disarmed, zones on", zones_off: "Disarmed, zones off" };
  const LINES = {
    out: ["Everyone is out", "Nobody chosen below is home, for 2 minutes"],
    area: ["Someone is in this area", "They went out through a door below, were let in at a gate, or just came home"],
    night: ["Someone is home, at night", "Sunset to sunrise"],
    day: ["Someone is home, by day", ""],
  };
  const MODES = {
    off: ["Off", "You choose the level by hand, as now."],
    report: ["Only report", "Nothing changes by itself. Reports, in Settings, lists what it would have done and why."],
    on: ["On", "Overwatch changes the level by itself. A change you make by hand holds until everyone next leaves, someone arrives, or night starts or ends. If you have automations that arm or disarm this alarm, turn them off, or both will change it."],
  };
  const placeOf = zones => (zones.length && zones.every(z => z.outside) ? "outside" : "inside");

  // A copy of the ticks in one list, with the zones ticked as a whole only where there are any.
  const list = (kind, from) => ({ [kind]: [...(from[kind] || [])], ...(from[`${kind}_in`] && { [`${kind}_in`]: from[`${kind}_in`] }) });

  // The rules of an alarm, with what it starts with. They are kept in the alarm once it is not Off.
  function rules(draft, place) {
    const a = draft.auto || {}, p = draft.pause || {};
    return {
      mode: MODES[a.mode] ? a.mode : "off", levels: { ...DEFAULTS[place], ...(a.levels || {}) }, people: a.people || [],
      ...list("doors", a.doors ? a : p), ...list("motion", a.motion ? a : p), still_min: a.still_min || 15, guests: a.guests === "arm" ? "arm" : "cap",
    };
  }

  const html = () => `<div data-auto></div>`;

  const has = (r, kind) => r[kind].length > 0 || OW_SensorPicker.anyScope(r[`${kind}_in`]);

  function bodyHtml(r, zones, states) {
    const { pickList, MOTION_TITLE, TICK_HELP } = OW_AlarmPauseEditor, place = placeOf(zones), outside = zones.filter(z => z.outside).length;
    const options = line => [...Object.entries(LEVELS), ["none", line === "area" ? "Don't use this line" : "No change"]].map(([v, text]) => `<option value="${v}" ${v === r.levels[line] ? "selected" : ""}>${text}</option>`).join("");
    const usual = Object.keys(LINES).every(line => r.levels[line] === DEFAULTS[place][line]);
    const persons = [...new Set([...r.people, ...Object.keys(states).filter(id => id.startsWith("person."))])].map(id => ({ id, tracked: states[id]?.attributes?.device_trackers?.length !== 0, name: states[id]?.attributes?.friendly_name || id }));
    const lost = persons.filter(p => !p.tracked && r.people.includes(p.id));
    persons.forEach(p => { if (!p.tracked) p.name += " (no phone or other tracker)"; });
    const top = `
      <div class="owr-seg" role="group" aria-label="Automatic level">${Object.entries(MODES).map(([v, [name]]) => `<button type="button" data-auto-mode="${v}" class="report" aria-pressed="${v === r.mode}">${name}</button>`).join("")}</div>
      <p class="owa-muted">${MODES[r.mode][1]}</p>`;
    if (r.mode === "off") return top;
    return `${top}
      <div class="owa-auto-lines"><b>Which level, and when</b><p class="owa-muted">The first line that is true counts.</p>
        ${Object.entries(LINES).map(([line, [title, sub]]) => `<label><span><b>${title}</b>${sub ? `<small>${sub}</small>` : ""}</span><select class="owa-select" data-auto-level="${line}">${options(line)}</select></label>`).join("")}</div>
      <p class="owa-muted">${place === "outside" ? "All its zones are marked as outside." : outside ? `${outside} of its ${zones.length} zones are marked as outside. An alarm that also has zones inside starts with the levels for inside.` : "None of its zones are marked as outside. You can mark them in the Zone Editor."}</p>
      ${usual ? "" : `<button type="button" class="own-test" data-auto-usual>Use the usual levels for ${place === "outside" ? "an alarm outside" : "an alarm with zones inside"}</button>`}
      ${r.levels.area === "none" ? "" : `
        ${TICK_HELP}${OW_SensorPicker.html("doors", "Doors that lead to this area")}
        ${OW_SensorPicker.html("motion", MOTION_TITLE)}
        <div data-auto-few ${has(r, "doors") && has(r, "motion") ? "hidden" : ""}><p class="owa-muted own-warn">Choose a door and a movement sensor. Until then it only knows that someone is there when they come home.</p></div>
        ${OW_Stepper.line("Without movement for", "After this long without movement in the area, the level goes back up. Not while a door below that someone went through is still open.", OW_Stepper.html({ label: "Without movement for", value: r.still_min, unit: "minutes", min: 1, max: 240, attrs: "data-auto-still" }))}
        <p class="owa-muted">Movement in the area alone never lowers the level, because it could be a stranger. With this line in use and the rules On, these doors do not also disarm the alarm for the minutes set under "Disarm when someone goes out".</p>`}
      ${pickList("people", "People who count. Tick none for everyone.", persons, r.people, "Home Assistant has no people, so the rules can't tell who is home. Add them there under Settings, People.")}
      ${persons.length && !persons.some(p => p.tracked) ? `<p class="owa-muted own-warn">Nobody in Home Assistant has a phone or other tracker, so the rules can't tell who is home.</p>` : lost.length ? `<p class="owa-muted own-warn">Home Assistant can't tell where ${esc(lost.map(p => states[p.id]?.attributes?.friendly_name || p.id).join(", "))} is, so the rules do nothing. Untick them, or give them a tracker there under Settings, People.</p>` : ""}
      <label class="owa-row" style="margin-top:12px"><input type="checkbox" data-auto-guests ${r.guests === "arm" ? "checked" : ""}><span style="white-space:normal">This alarm may still be armed while Guests is on</span></label>
      <p class="owa-muted">Not ticked: with Guests on, the rules go no higher than Disarmed, zones on. Guests is one switch for the whole home, in the status overlay.</p>
      <button type="button" class="own-test" data-auto-list>What the rules did, or would have done</button>`;
  }

  // zones(): the zones of the alarm as ticked now.
  function wire(root, draft, zones, states) {
    const box = root.querySelector("[data-auto]");
    const now = () => rules(draft, placeOf(zones())), { selOf, partOf } = OW_AlarmPauseEditor, memo = new Map();
    const draw = () => {
      box.innerHTML = bodyHtml(now(), zones(), states);
      OW_SensorPicker.mount(box, { states, memo, get: kind => selOf(now(), kind), set: (kind, sel) => {
        change(partOf(kind, sel), false);
        box.querySelector("[data-auto-few]").hidden = has(draft.auto, "doors") && has(draft.auto, "motion");
      } });
    };
    const change = (part, redraw = true) => {
      draft.auto = { ...now(), ...part };
      if (redraw) draw();
    };
    box.onclick = e => {
      const mode = e.target.closest("[data-auto-mode]")?.dataset.autoMode;
      if (mode === "off" && !draft.auto) return;
      if (mode) { change({ mode }); box.querySelector(`[data-auto-mode="${mode}"]`).focus(); }
      else if (e.target.closest("[data-auto-usual]")) change({ levels: { ...DEFAULTS[placeOf(zones())] } });
      else if (e.target.closest("[data-auto-list]")) openReports();
    };
    box.onchange = e => {
      const { autoLevel, pause } = e.target.dataset;
      if (autoLevel) { change({ levels: { ...draft.auto.levels, [autoLevel]: e.target.value } }); box.querySelector(`[data-auto-level="${autoLevel}"]`).focus(); }
      else if (pause) change({ [pause]: [...box.querySelectorAll(`[data-pause="${pause}"]:checked`)].map(x => x.value) });
      else if ("autoGuests" in e.target.dataset) change({ guests: e.target.checked ? "arm" : "cap" }, false);
    };
    box.oninput = e => { if ("autoStill" in e.target.dataset) change({ still_min: OW_Stepper.read(e.target) }, false); };
    // The zones may have been changed in their own section.
    root.addEventListener("toggle", draw);
    draw();
  }

  const summary = draft => (MODES[draft.auto?.mode] || MODES.off)[0];

  return { html, wire, summary, rules, placeOf, DEFAULTS, LEVELS };
})();
if (typeof module !== "undefined") module.exports = OW_AlarmAutoEditor;
