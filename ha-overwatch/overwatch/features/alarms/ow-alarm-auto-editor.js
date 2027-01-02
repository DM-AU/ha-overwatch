/* HA Overwatch: "Who's home, day and night" in the alarm editor (D-111, D-149). It edits draft.auto:
 * { mode: "off" | "report" | "on", levels: { out, area, night, day }, people, still_min, guests: "cap" | "arm" }, and in an alarm
 * from before D-149 also doors, doors_in, motion and motion_in: its own set, kept until the other one is chosen. levels.area is
 * what it goes to when someone comes home ("none": nothing), still_min the minutes of "Arm it again".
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
  const LINES = { out: "Everyone is out", night: "Someone is home at night", day: "Someone is home by day" };
  const MODES = {
    off: ["Off", "It does not look at who is home, or at the time of day."],
    report: ["Only report", "Nothing changes. Reports lists what it would have done and why."],
    on: ["On", "The first line that is true counts. A change by hand holds until someone leaves or arrives, or night starts or ends. Turn off automations of your own that arm or disarm this alarm, or both will change it."],
  };
  const placeOf = zones => (zones.length && zones.every(z => z.outside) ? "outside" : "inside");

  const OWN = ["doors", "doors_in", "motion", "motion_in"];
  const hasOwn = auto => !!auto && ("doors" in auto || "motion" in auto);
  const without = auto => Object.fromEntries(Object.entries(auto).filter(([k]) => !OWN.includes(k)));

  // The rules of an alarm, with what it starts with. They are kept in the alarm once it is not Off. minutes: of "Arm it again".
  function rules(draft, place, minutes = 15) {
    const a = draft.auto || {};
    return {
      ...Object.fromEntries(OWN.filter(k => k in a).map(k => [k, a[k]])),
      mode: MODES[a.mode] ? a.mode : "off", levels: { ...DEFAULTS[place], ...(a.levels || {}) }, people: a.people || [],
      still_min: a.still_min || minutes, guests: a.guests === "arm" ? "arm" : "cap",
    };
  }
  const comesHome = r => r.mode !== "off" && r.levels.area !== "none";
  // Saved with doors and sensors of its own, and using them: it works as before until one set is chosen.
  const twoSets = (draft, zones) => hasOwn(draft.auto) && comesHome(rules(draft, placeOf(zones)));

  const html = () => `<div data-auto></div>`;

  function bodyHtml(r, zones, states, { own, only }) {
    const { pickList, MOTION_TITLE } = OW_AlarmPauseEditor;
    const options = line => [...Object.entries(LEVELS), ["none", "No change"]].map(([v, text]) => `<option value="${v}" ${v === r.levels[line] ? "selected" : ""}>${text}</option>`).join("");
    const persons = [...new Set([...r.people, ...Object.keys(states).filter(id => id.startsWith("person."))])].map(id => ({ id, tracked: states[id]?.attributes?.device_trackers?.length !== 0, name: states[id]?.attributes?.friendly_name || id }));
    const lost = persons.filter(p => !p.tracked && r.people.includes(p.id));
    persons.forEach(p => { if (!p.tracked) p.name += " (no phone or other tracker)"; });
    const top = `
      <div class="owr-seg owa-arm-modes" role="group" aria-label="Change with who is home">${Object.entries(MODES).map(([v, [name]]) => `<button type="button" data-auto-mode="${v}" class="report" aria-pressed="${v === r.mode}">${name}</button>`).join("")}</div>
      <p class="owa-muted">${MODES[r.mode][1]}</p>`;
    if (r.mode === "off") return top;
    return `${top}
      ${Object.entries(LINES).map(([line, title]) => `<label class="owa-arm-line"><span>${title}</span><select class="owa-select" data-auto-level="${line}">${options(line)}</select></label>`).join("")}
      <label class="owa-row"><input type="checkbox" data-auto-home ${r.levels.area === "none" ? "" : "checked"}><span style="white-space:normal">Also disarm it when someone comes home<small>${own ? "It then arms again after the minutes below" : "It then arms again as chosen above"}</small></span></label>
      ${!own ? "" : `<div class="ow-hint" data-auto-own><b>This alarm has two sets of doors and sensors</b><p>The ones above, and these, which it uses while this is set to On. It keeps working like that until you choose one set.</p></div>
        ${OW_SensorPicker.html("doors", "Doors")}${OW_SensorPicker.html("motion", MOTION_TITLE)}
        ${OW_Stepper.line("Arm it again", "After this long without movement in the zones of this alarm.", OW_Stepper.html({ label: "Without movement for", value: r.still_min, unit: "minutes", min: 1, max: 240, attrs: "data-auto-still" }))}
        <div class="owa-arm-two"><button type="button" class="owa-btn" data-auto-set="top">Use the ones above</button><button type="button" class="owa-btn" data-auto-set="these">Use these</button></div>
        <p class="owa-muted">With "Use these" they take the place of the ones above, and the alarm is disarmed when someone goes out, also with Only report.</p>`}
      <label class="owa-arm-line"><span>People who count</span><select class="owa-select" data-auto-who><option value="all">Everyone</option><option value="only" ${only || r.people.length ? "selected" : ""}>Only these people</option></select></label>
      ${only || r.people.length ? pickList("people", "Tick at least one, or everyone counts", persons, r.people, "") : ""}
      ${!persons.length ? '<p class="owa-muted own-warn">Home Assistant has no people, so the rules can\'t tell who is home. Add them there under Settings, People.</p>' : !persons.some(p => p.tracked) ? `<p class="owa-muted own-warn">Nobody in Home Assistant has a phone or other tracker, so the rules can't tell who is home.</p>` : lost.length ? `<p class="owa-muted own-warn">Home Assistant can't tell where ${esc(lost.map(p => states[p.id]?.attributes?.friendly_name || p.id).join(", "))} is, so the rules do nothing. Untick them, or give them a tracker there under Settings, People.</p>` : ""}
      <label class="owa-row"><input type="checkbox" data-auto-guests ${r.guests === "arm" ? "checked" : ""}><span style="white-space:normal">May still be armed while Guests is on</span></label>
      <button type="button" class="owa-btn" data-auto-list>What the rules did, or would have done</button>`;
  }

  /* zones(): the zones of the alarm as ticked now. minutes(): of "Arm it again". redraw(): that part shows other things now.
   * useThese(rules): put these doors, sensors and minutes in the place of those above. */
  function wire(root, draft, zones, states, { minutes, redraw, useThese }) {
    const box = root.querySelector("[data-auto]"), { selOf, partOf } = OW_AlarmPauseEditor, memo = new Map();
    const keep = twoSets(draft, zones());   // sets of its own that did nothing are not brought to life
    const now = () => { const r = rules(draft, placeOf(zones()), minutes()); return keep ? r : { ...without(r), ...(hasOwn(draft.auto) && { still_min: minutes() }) }; };
    let only = false;
    const draw = () => {
      box.innerHTML = bodyHtml(now(), zones(), states, { own: twoSets(draft, zones()), only });
      OW_SensorPicker.mount(box, { states, memo, get: kind => selOf(now(), kind), set: (kind, sel) => change(partOf(kind, sel), null) });
    };
    // focus: what to draw again for and go back to, null for nothing.
    const change = (part, focus) => {
      draft.auto = { ...now(), ...part };
      if (!focus) return;
      draw();
      redraw();
      box.querySelector(focus)?.focus();
    };
    box.onclick = e => {
      const mode = e.target.closest("[data-auto-mode]")?.dataset.autoMode, set = e.target.closest("[data-auto-set]")?.dataset.autoSet;
      if (mode === "off" && !draft.auto) return;
      if (mode) change({ mode }, `[data-auto-mode="${mode}"]`);
      else if (set) {
        if (set === "these") useThese(now());
        draft.auto = { ...without(now()), still_min: minutes() };
        draw();
        redraw();
        box.querySelector("[data-auto-home]").focus();
      } else if (e.target.closest("[data-auto-list]")) openReports();
    };
    box.onchange = e => {
      const d = e.target.dataset, levels = now().levels;
      if (d.autoLevel) change({ levels: { ...levels, [d.autoLevel]: e.target.value } }, null);
      else if ("autoHome" in d) change({ levels: { ...levels, area: e.target.checked ? "zones_off" : "none" } }, "[data-auto-home]");
      else if ("autoWho" in d) { only = e.target.value === "only"; change(only ? {} : { people: [] }, "[data-auto-who]"); }
      else if (d.pause) change({ people: [...box.querySelectorAll('[data-pause="people"]:checked')].map(x => x.value) }, null);
      else if ("autoGuests" in d) change({ guests: e.target.checked ? "arm" : "cap" }, null);
    };
    box.oninput = e => { if ("autoStill" in e.target.dataset) change({ still_min: OW_Stepper.read(e.target) }, null); };
    // The zones may have been changed in their own section.
    root.addEventListener("toggle", draw);
    draw();
  }

  function summary(draft, zones) {
    const r = rules(draft, placeOf(zones)), low = v => (v === "none" ? "no change" : LEVELS[v].replace(/^./, c => c.toLowerCase()));
    return r.mode === "off" ? "Off" : `${r.mode === "on" ? "" : "Only report. "}Out: ${low(r.levels.out)}. Night: ${low(r.levels.night)}. Day: ${low(r.levels.day)}`;
  }

  return { html, wire, summary, rules, placeOf, comesHome, twoSets, DEFAULTS, LEVELS };
})();
if (typeof module !== "undefined") module.exports = OW_AlarmAutoEditor;
