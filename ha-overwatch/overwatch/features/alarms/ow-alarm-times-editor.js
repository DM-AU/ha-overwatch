/* HA Overwatch: "How long a detection must last" in the alarm editor (D-127). It edits draft.detection_time = { seconds, again,
 * kinds: { person: 15, door: "alarm" } }, described in server-modules/core/alarm-lasting.js. Also OW_Stepper, the number with a
 * minus and a plus that the editor uses for every time. Classic script; loaded after ow-alarm-glance.js and before
 * modules/ow-alarms.js, which calls it. wouldCount() is pure, tested by scripts/test-alarm-editor-parts.js. */
const OW_Stepper = (() => {
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  // attrs: more attributes for the number, such as its id. The input tells its own listeners, whoever changed it.
  const html = ({ label, value, unit = "seconds", min = 0, max = 3600, attrs = "", step = 1 }) => `<div class="ow-step" role="group" aria-label="${esc(label)}">
    <button type="button" data-step="-1" aria-label="${esc(label)}: one less">−</button><input type="number" min="${min}" max="${max}" step="${step}" inputmode="numeric" aria-label="${esc(label)}, ${unit}" value="${value}" ${attrs}><button type="button" data-step="1" aria-label="${esc(label)}: one more">+</button><span>${unit}</span></div>`;
  const line = (title, help, control) => `<div class="ow-step-line"><div><b>${title}</b><p class="owa-muted">${help}</p></div>${control}</div>`;
  const read = (input, whole = true) => { const n = Math.min(Math.max(Number(input.value) || 0, Number(input.min)), Number(input.max)); return whole ? Math.round(n) : n; };
  // One listener for every stepper in root.
  function wire(root) {
    root.addEventListener("click", e => {
      const by = Number(e.target.dataset?.step);
      if (!by) return;
      const input = e.target.parentElement.querySelector("input");
      input.value = Math.min(Math.max((Number(input.value) || 0) + by, Number(input.min)), Number(input.max));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // What is out of range or empty is put right on leaving the field.
    root.addEventListener("focusout", e => { if (e.target.closest?.(".ow-step") && e.target.matches("input")) e.target.value = read(e.target, e.target.step !== "any"); });
  }
  return { html, line, read, wire };
})();

const OW_AlarmTimesEditor = (() => {
  const { needOf, time, KINDS, AT_ONCE, SHORT } = OW_AlarmGlance;
  const OWN = Object.keys(KINDS).filter(k => !AT_ONCE.includes(k));
  const all = draft => Number(draft.detection_time?.seconds) || 0;
  const again = draft => draft.detection_time?.again ?? 10;
  const follows = (draft, kind) => { const own = draft.detection_time?.kinds?.[kind]; return own === "alarm" || (own == null && !SHORT.includes(kind)); };
  const note = (draft, kind) => (follows(draft, kind) ? "Same as the alarm" : needOf(draft, kind) ? "Its own time" : "At once");

  const html = draft => `
    ${OW_Stepper.line("A detection must last", "0 means at once. Type any number, or use minus and plus.", OW_Stepper.html({ label: "A detection must last", value: all(draft), attrs: "data-last-all" }))}
    ${OW_Stepper.line("Seen again within", "Lost for a moment and seen again within this time is still the same detection. 0 switches it off.", OW_Stepper.html({ label: "Seen again within", value: again(draft), attrs: "data-last-again" }))}
    <div class="ow-hint"><b>What your own sensors would have done</b><p data-last-would></p><p>A camera often keeps a detection on for 5 to 10 seconds after a short glimpse, so a time below that filters out very little.</p></div>
    <b class="ow-step-head">For each kind</b>
    ${OWN.map(k => `<div class="ow-step-line" data-last-row="${k}"><div><b>${KINDS[k][0]}</b><p class="owa-muted"></p></div>
      <button type="button" class="owa-btn" data-last-same="${k}">Use the alarm's time</button>${OW_Stepper.html({ label: KINDS[k][0], value: needOf(draft, k), attrs: `data-last-kind="${k}"` })}</div>`).join("")}
    <p class="owa-muted">Smoke and gas always count at once. A detection that is too short does not trigger this alarm, sends no report and runs none of its actions. The History lists it under "Too short". Automations still start from it.</p>`;

  /* found: [{ zone, type, spans: [[from, to]] }] from /ow/alarms/detection-lengths. Returns { total, counted } for one kind, of
   * its last ten detections. */
  function wouldCount(found, kind, needS, againS) {
    const spells = found.filter(f => f.type === kind).flatMap(f => {
      const out = [];
      for (const [from, to] of f.spans) {
        const last = out[out.length - 1];
        if (last && from - last[1] <= againS * 1000) last[1] = to; else out.push([from, to]);
      }
      return out;
    }).sort((a, b) => a[0] - b[0]).slice(-10);
    return { total: spells.length, counted: spells.filter(([from, to]) => to - from >= needS * 1000).length };
  }

  // root: its section. zoneIds(): of the alarm as ticked now.
  function wire(root, draft, zoneIds) {
    let lengths = null, askedFor = "";
    const d = () => (draft.detection_time ||= { seconds: 0, again: 10, kinds: {} });
    const would = () => {
      const say = text => { root.querySelector("[data-last-would]").textContent = text; };
      if (typeof lengths === "string") return say(lengths);
      if (!lengths) return say("Looking at the last days…");
      const kinds = OWN.filter(k => draft.trigger_filters[k] || lengths.found.some(f => f.type === k)).map(k => ({ k, need: needOf(draft, k), ...wouldCount(lengths.found, k, needOf(draft, k), again(draft)) })).filter(x => x.total);
      say(kinds.length ? kinds.map(x => `${KINDS[x.k][0]}: ${x.counted} of the last ${x.total} would have counted${x.need ? ` with ${time(x.need)}` : ""}.`).join(" ") : `Nothing was detected in its zones in the last ${lengths.days} days.`);
    };
    const show = from => {
      for (const k of OWN) {
        const row = root.querySelector(`[data-last-row="${k}"]`), input = row.querySelector("input");
        if (input !== from) input.value = needOf(draft, k);
        row.querySelector("p").textContent = note(draft, k);
        row.querySelector("[data-last-same]").hidden = follows(draft, k);
      }
      would();
    };
    root.addEventListener("input", e => {
      const data = e.target.dataset, value = OW_Stepper.read(e.target);
      if ("lastAll" in data) d().seconds = value;
      else if ("lastAgain" in data) d().again = value;
      else if (data.lastKind) (d().kinds ||= {})[data.lastKind] = value;
      else return;
      show(e.target);
    });
    root.addEventListener("click", e => {
      const kind = e.target.dataset.lastSame;
      if (!kind) return;
      const kinds = (d().kinds ||= {});
      if (SHORT.includes(kind)) kinds[kind] = "alarm"; else delete kinds[kind];
      show();
      root.querySelector(`[data-last-kind="${kind}"]`).focus();
    });
    // Asked on opening, so that editing an alarm stays quick.
    const load = async () => {
      const ids = zoneIds().join();
      if (!root.open || ids === askedFor) return;
      askedFor = ids;
      lengths = ids ? null : "Choose the alarm's zones first.";
      would();
      if (!ids) return;
      try {
        const r = await fetch(apiPath(`ow/alarms/detection-lengths?zones=${encodeURIComponent(ids)}`), { cache: "no-store" });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || `Overwatch answered ${r.status}`);
        if (askedFor !== ids) return;
        lengths = data;
      } catch (err) { if (askedFor === ids) { lengths = `Could not look at the history: ${err.message}`; askedFor = ""; } }
      would();
    };
    root.addEventListener("toggle", load);
    show();
    load();
  }

  function summary(draft) {
    const own = OWN.filter(k => !follows(draft, k) && needOf(draft, k) !== all(draft)), kinds = own.map(k => `${KINDS[k][0]}${needOf(draft, k) ? ` ${time(needOf(draft, k))}` : " at once"}`);
    return [all(draft) ? time(all(draft)) : "At once", ...kinds].join(", ");
  }

  return { html, wire, summary, wouldCount };
})();
if (typeof module !== "undefined") module.exports = { OW_Stepper, OW_AlarmTimesEditor };
