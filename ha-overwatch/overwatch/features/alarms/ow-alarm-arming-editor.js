/* HA Overwatch: "Automatic arming" in the alarm editor (D-149): one sentence that says what the alarm does, what disarms it, and
 * when it arms again. It edits the minutes of draft.pause (0: unticked) and draft.let_in (off: true when unticked), and
 * draft.rearm: "quiet" starts the time again with movement in the alarm's own zones, "time" does not. What is behind "Change" is
 * in ow-alarm-pause-editor.js and ow-alarm-letin-editor.js, who is home in ow-alarm-auto-editor.js. Classic script; loaded after
 * those and before modules/ow-alarms.js, which calls it. read() and sentence() are pure, tested by scripts/test-alarm-arming-editor.js. */
const OW_AlarmArmingEditor = (() => {
  const inPage = typeof OW_AlarmPauseEditor !== "undefined";
  const pauseEd = inPage ? OW_AlarmPauseEditor : require("./ow-alarm-pause-editor.js"), letInEd = inPage ? OW_AlarmLetInEditor : require("./ow-alarm-letin-editor.js");
  const autoEd = inPage ? OW_AlarmAutoEditor : require("./ow-alarm-auto-editor.js"), picker = inPage ? OW_SensorPicker : require("./ow-alarm-sensor-picker.js");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const list = (all, last = "and") => (all.length > 1 ? `${all.slice(0, -1).join(", ")} ${last} ${all[all.length - 1]}` : all.join(""));
  const time = n => `${n} minute${n === 1 ? "" : "s"}`;

  /* What is ticked, and the minutes. An alarm from before D-149 can have other minutes for each: `two`. They stay until one time
   * is chosen. zones: of the alarm, home: it is disarmed when someone comes home. */
  function read(draft, zones = []) {
    const l = draft.let_in, out = Number(draft.pause?.minutes) > 0, letIn = !!l && !l.off && (l.off === false || l.gates?.length > 0);
    const outMin = out ? Number(draft.pause.minutes) : null, inMin = letIn ? letInEd.minutesOf(draft) : null, r = autoEd.rules(draft, autoEd.placeOf(zones), 0);
    const sets = autoEd.twoSets(draft, zones), home = autoEd.comesHome(r);
    return { out, letIn, home, sets, mode: r.mode, quiet: draft.rearm === "quiet", two: out && letIn && outMin !== inMin, outMin, inMin, minutes: outMin || inMin || (!sets && r.still_min) || null };
  }

  /* name: of the alarm, zones: their names, doors and gates: names, or none while something is missing there. */
  function sentence({ name, zones, doors, gates, who, now }) {
    const out = now.out && doors.length, letIn = now.letIn && gates.length, home = now.home && !now.sets && now.mode === "on", rules = now.mode === "on";
    const where = zones.length && zones.length < 4 ? list(zones) : "its zones";
    const why = [out && `goes out through ${list(doors, "or")}`, letIn && `is let in at ${list(gates, "or")}${who}`, home && "comes home"].filter(Boolean);
    const sets = now.sets ? " A second set of doors and sensors is under Who's home, day and night." : "";
    if (!why.length) return `${now.sets ? "" : "Nobody going out or coming in disarms this alarm."}${rules ? " Who is home and the time of day decide." : ""}${sets}`.trim();
    const two = out && letIn && now.two, first = time(two || out ? now.outMin : now.minutes), other = two ? `, or ${time(now.inMin)} when someone was let in` : "";
    return `${name} is disarmed when someone ${why.length > 1 ? `${why.slice(0, -1).join(", ")}, or ${why[why.length - 1]}` : why[0]}. It arms again ${now.quiet
      ? `once everything is closed and there has been no movement in ${where} for ${first}${other}` : `${first} after everything is closed${other}`}.${rules ? " From then on, who is home and the time of day decide." : ""}${sets}`;
  }

  const html = () => `<div class="owa-arming" data-arming><p class="ow-hint" data-arming-says></p><div class="owa-arm-halves"><div data-arming-when></div><div data-arming-again></div></div></div>`;

  let refresh = () => {};   // of the editor that is open: its texts follow every change, also of the zones and the name

  /* root: the section "Automatic arming". zones(): of the alarm as ticked now. */
  function wire(root, draft, alarms, zones, states) {
    const box = root.querySelector("[data-arming]"), when = box.querySelector("[data-arming-when]"), again = box.querySelector("[data-arming-again]");
    const open = new Set(), memo = new Map(), now = () => read(draft, zones());
    let last = now().minutes || 15, gatesKnown = () => {};   // last: the minutes, also while nothing is ticked
    const minutes = () => now().minutes || last;
    const setMinutes = n => {
      last = n;
      if (now().out) draft.pause.minutes = n;
      if (draft.let_in) draft.let_in.minutes = n;
      if (draft.auto && !now().sets) draft.auto.still_min = n;
    };
    const boxHtml = (key, title, body) => {
      const on = now()[key];
      return `<div class="owa-arm-box"><div class="owa-arm-top"><label class="owa-row"><input type="checkbox" data-arming-on="${key}" ${on ? "checked" : ""}><span><b>${title}</b><small data-arming-sub="${key}"></small></span></label>
        ${on ? `<button type="button" class="owa-btn" data-arming-open="${key}" aria-expanded="${open.has(key)}" aria-label="${open.has(key) ? "Done" : "Change"}: ${title}">${open.has(key) ? "Done" : "Change"}</button>` : ""}</div>
        ${on && open.has(key) ? `<div class="owa-arm-detail" data-arming-detail="${key}">${body}</div>` : ""}</div>`;
    };
    function drawWhen() {
      when.innerHTML = `<h3>Disarm it when</h3>${boxHtml("out", "Someone goes out", pauseEd.html(draft, alarms))}${boxHtml("letIn", "Someone is let in", letInEd.html(draft))}`;
      const out = when.querySelector('[data-arming-detail="out"]'), letIn = when.querySelector('[data-arming-detail="letIn"]');
      if (out) pauseEd.wire(out, draft, states, memo);
      gatesKnown = letIn ? letInEd.wire(letIn, draft) : () => {};
    }
    function drawAgain() {
      const n = now(), step = (label, value, key) => OW_Stepper.html({ label, value, unit: "minutes", min: 1, max: 1440, attrs: `data-arming-min="${key}"` });
      const card = (v, title) => {
        const on = n.quiet === (v === "quiet");
        return `<div class="owa-arm-box${on ? " on" : ""}"><label class="owa-row"><input type="radio" name="owaRearm" value="${v}" ${on ? "checked" : ""}><span><b>${title}</b><small data-arming-sub="${v}"></small></span></label>
          ${!on ? "" : `<div class="owa-arm-minutes">${n.two ? `${OW_Stepper.line("After someone goes out", "", step("After someone goes out", n.outMin, "out"))}${OW_Stepper.line("After someone is let in", "", step("After someone is let in", n.inMin, "letIn"))}<button type="button" class="owa-btn" data-arming-one>Use one time for both</button>` : step(title, minutes(), "all")}</div>`}</div>`;
      };
      again.hidden = !(n.out || n.letIn || (n.home && !n.sets));
      again.innerHTML = again.hidden ? "" : `<h3>Arm it again</h3>${card("time", "After a set time")}${card("quiet", "When nobody is there any more")}<p class="owa-muted">Either way, it waits until the doors and gates are closed.</p>`;
    }
    const say = (el, text) => { if (el && el.textContent !== text) el.textContent = text; };
    refresh = () => {
      if (!box.isConnected) return;
      const n = now(), home = picker.here(), sel = pauseEd.selOf(draft.pause, "doors"), sub = key => box.querySelector(`[data-arming-sub="${key}"]`), zoneNames = zones().map(z => z.name || z.id);
      const noOut = pauseEd.missing(draft, states), noIn = letInEd.missing(draft), doors = picker.names(states, sel, home), gates = letInEd.names(draft), l = draft.let_in || {};
      const who = l.who !== "listed" ? "" : l.people?.length ? " (only the people chosen)" : " (only from Home Assistant)";
      say(box.querySelector("[data-arming-says]"), sentence({ name: draft.name?.trim() || "This alarm", zones: zoneNames, doors: noOut ? [] : doors, gates: noIn ? [] : gates, who, now: n }));
      say(sub("out"), n.out ? noOut || list(doors) + pauseEd.wrong(draft, states) : "Off");
      say(sub("letIn"), n.letIn ? noIn || list(gates) + who : "Off");
      say(sub("time"), "Even if someone is still there");
      say(sub("quiet"), `No movement in ${zoneNames.length && zoneNames.length < 4 ? `${list(zoneNames)}, the zone${zoneNames.length === 1 ? "" : "s"} of this alarm,` : "the zones of this alarm"} for this long`);
    };
    const draw = () => { drawWhen(); drawAgain(); refresh(); };

    box.addEventListener("click", e => {
      const key = e.target.closest("[data-arming-open]")?.dataset.armingOpen;
      if (key) { if (!open.delete(key)) open.add(key); drawWhen(); when.querySelector(`[data-arming-open="${key}"]`).focus(); }
      else if (e.target.closest("[data-arming-one]")) { setMinutes(now().outMin); drawAgain(); again.querySelector("[data-arming-min]").focus(); refresh(); }
    });
    box.addEventListener("change", e => {
      const key = e.target.dataset.armingOn;
      if (key) {
        const n = minutes(), on = e.target.checked;
        last = n;
        if (key === "out") { draft.pause ||= { minutes: 0, doors: [], motion: [], not_while: [] }; draft.pause.minutes = on ? n : 0; }
        else { draft.let_in ||= { gates: [], who: "any", people: [] }; draft.let_in.off = !on; if (on) draft.let_in.minutes = n; }
        // Nothing chosen yet: straight to what to choose.
        if (on && (key === "out" ? pauseEd.missing(draft, states) : letInEd.missing(draft))) open.add(key); else if (!on) open.delete(key);
        draw();
        when.querySelector(`[data-arming-on="${key}"]`).focus();
        if (open.has("letIn")) letInEd.look(gatesKnown);
      } else if (e.target.name === "owaRearm") {
        draft.rearm = e.target.value;
        drawAgain();
        again.querySelector(`[value="${draft.rearm}"]`).focus();
      }
      refresh();
    });
    box.addEventListener("input", e => {
      const key = e.target.dataset.armingMin;
      if (!key) return;
      const n = OW_Stepper.read(e.target);
      if (key === "out") { draft.pause.minutes = n; last = n; } else if (key === "letIn") draft.let_in.minutes = n; else setMinutes(n);
      refresh();
    });
    autoEd.wire(root.querySelector("[data-part=auto]"), draft, zones, states, {
      minutes, redraw: () => { drawAgain(); refresh(); },
      useThese: r => {
        last = r.still_min;
        draft.pause = { not_while: [], ...draft.pause, doors: r.doors || [], doors_in: r.doors_in, motion: r.motion || [], motion_in: r.motion_in, minutes: last };
        if (draft.let_in) draft.let_in.minutes = last;
        draft.rearm = "quiet";
        drawWhen();
      },
    });
    draw();
    letInEd.look(error => { if (box.isConnected) { gatesKnown(error); refresh(); } });
  }

  // Beside the title while the section is closed.
  function summary(draft, zones) {
    const n = read(draft, zones), why = [n.out && "someone goes out", n.letIn && "someone is let in", n.home && n.mode === "on" && "someone comes home"].filter(Boolean);
    const mins = n.two ? `${n.outMin} or ${n.inMin}` : n.minutes;
    return `${why.length ? `Disarmed when ${list(why, "or")}. Arms again after ${mins} min${n.quiet ? " without movement" : ""}` : "Nobody going out or coming in disarms it"}. Who's home: ${autoEd.summary(draft, zones).replace(/^Off$/, "off")}`;
  }

  return { html, wire, refresh: () => refresh(), read, sentence, summary };
})();
if (typeof module !== "undefined") module.exports = OW_AlarmArmingEditor;
