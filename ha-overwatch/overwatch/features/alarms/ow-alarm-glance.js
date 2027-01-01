/* HA Overwatch: "When this alarm is armed" in the alarm editor (D-127): what happens, one step after the other, when a kind of
 * detection triggers the alarm, and how long that takes. Pure; tests: scripts/test-alarm-editor-parts.js. */
const OW_AlarmGlance = (() => {
  const KINDS = {
    person: ["Person", "Person seen", "a person is first seen"], animal: ["Animal", "Animal seen", "an animal is first seen"], vehicle: ["Vehicle", "Vehicle seen", "a vehicle is first seen"],
    motion: ["Motion", "Motion seen", "motion is first seen"], door: ["Door", "Door opened", "a door is opened"], window: ["Window", "Window opened", "a window is opened"],
    smoke: ["Smoke", "Smoke detected", "smoke is detected"], gas: ["Gas / CO", "Gas detected", "gas is detected"], sound: ["Sound", "Sound heard", "a sound is heard"],
  };
  const AT_ONCE = ["smoke", "gas"], SHORT = ["door", "window", "sound"];

  // Seconds a detection of this kind must last. As cleanDetectionTime in server-modules/core/alarm-lasting.js; the test compares them.
  function needOf(draft, kind) {
    const d = draft.detection_time || {}, own = d.kinds?.[kind], all = Number(d.seconds) || 0;
    if (AT_ONCE.includes(kind)) return 0;
    if (own === "alarm") return all;
    return own == null ? (SHORT.includes(kind) ? 0 : all) : Number(own) || 0;
  }

  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  // 90 -> "1 minute 30 seconds"
  function time(s) {
    const parts = [[Math.floor(s / 3600), "hour"], [Math.floor(s / 60) % 60, "minute"], [s % 60, "second"]].filter(x => x[0]);
    return parts.map(x => plural(...x)).join(" ") || "0 seconds";
  }
  const short = s => (s < 120 ? `${s} s` : time(s));
  const secondsOf = text => { const [h, m, s] = String(text || "0:0:0").split(":").map(x => parseInt(x, 10) || 0); return h * 3600 + m * 60 + s; };
  const limit = a => ({ night: ", at night", time: `, from ${a.time_after} to ${a.time_before}`, entity: ", if its toggle or sensor allows it" }[a.condition_mode] || "");

  /* draft: with its actions joined (ow-alarm-actions.js). nameOf(action): "2 sirens". skips: some zones skip the entry delay.
   * Returns { kinds: [[id, name]] that trigger it, kind: the one shown, steps: [{ text, triggered }], total }. */
  function glance(draft, kind, { nameOf, skips = false }) {
    const kinds = Object.keys(KINDS).filter(k => draft.trigger_filters?.[k]);
    if (!kinds.length) return { kinds: [], kind: null, steps: [], total: "Nothing triggers this alarm yet. Choose what does under What." };
    if (!kinds.includes(kind)) kind = kinds[0];
    const need = needOf(draft, kind), entry = Number(draft.entry_delay_s) || 0, told = draft.alert?.targets?.length || 0;
    // Not every kind that triggers the alarm has to run its actions (D-129).
    const ticked = draft.responses.shared.actions.filter(a => a.scopes.includes("triggered_armed")).map(a => ({ a, after: secondsOf(a.trigger_for) })).sort((x, y) => x.after - y.after);
    const acts = !draft.detection_actions?.armed || draft.detection_actions.armed.includes(kind) ? ticked : [];
    const doing = ({ a }) => nameOf(a) + (a.type === "siren" && a.repeat_s ? `, again every ${short(a.repeat_s)} until disarmed` : "") + limit(a);
    const now = [told && (told === 1 ? "phone told" : `${told} phones told`), ...acts.filter(x => !x.after).map(doing), ticked.length && !acts.length && "no actions"].filter(Boolean);
    const steps = [
      KINDS[kind][1], need && `${short(need)}: it lasts`, entry && `${short(entry)}: entry delay`,
      { text: `Triggered${now.length ? `: ${now.join("; ")}` : ""}`, triggered: true },
      ...acts.filter(x => x.after).map(x => `${short(x.after)} later: ${doing(x)}`),
      draft.report?.enabled && draft.report.targets?.length && "When over: email report",
    ].filter(Boolean).map(x => (typeof x === "string" ? { text: x, triggered: false } : x));
    const wait = s => (s ? `${time(s)} after ${KINDS[kind][2]}` : "at once");
    return { kinds: kinds.map(k => [k, KINDS[k][0]]), kind, steps, total: `Triggered ${wait(need + entry)}.${entry && skips ? ` In zones that skip the entry delay: ${need ? time(need) : "at once"}.` : ""}` };
  }

  return { glance, needOf, time, secondsOf, KINDS, AT_ONCE, SHORT };
})();
if (typeof module !== "undefined") module.exports = OW_AlarmGlance;
