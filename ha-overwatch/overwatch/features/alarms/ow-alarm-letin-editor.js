/* HA Overwatch: the "Disarm when someone is let in" section of the alarm editor (D-145). It edits draft.let_in:
 * { gates: [event entity, or the sensor of a door that only Home Assistant opens], minutes, who: "any" | "listed", people: [name], ha: false when opening it from Home Assistant does not count }.
 * The server does the disarming (server-modules/core/gate-access.js) and knows the gates and people (/ow/gate-access). Classic
 * script; loaded before modules/ow-alarms.js, which calls it. */
const OW_AlarmLetInEditor = (() => {
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const DEFAULT_MINUTES = 15;
  let known = null;   // { gates: [{ id, name, door, only_ha }], people: [name] }, once the server has said so

  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  // As minutesOf() in gate-access.js: its own, or those of the alarm's first plus button.
  const minutesOf = draft => Number(draft.let_in?.minutes) || (draft.timer_steps || []).map(Number).find(n => n > 0) || DEFAULT_MINUTES;
  const gateName = id => known?.gates.find(g => g.id === id)?.name || id;

  const html = draft => `
    <p class="owa-muted">When someone is let in at one of these gates or doors, such as with their face, a PIN, a card or the phone app, the alarm is disarmed, also when it is Pending or Triggered. It stays Disarmed while the gate or door is open, and arms again this long after it closes. Someone who is refused does not disarm it, and neither does a gate that is opened in another way. Doors that Home Assistant can open, such as a garage door, are in the list too.</p>
    <div data-letin-gates></div>
    ${OW_Stepper.line("Arm again after", "Counted from when it closes. It starts with the minutes of the first plus button for \"Disarm for\".", OW_Stepper.html({ label: "Arm again after", value: minutesOf(draft), unit: "minutes", min: 1, max: 1440, attrs: "data-letin-minutes" }))}
    <div data-letin-people></div>
    <label class="owa-row" style="margin-top:12px"><input type="checkbox" data-letin-ha ${draft.let_in?.ha === false ? "" : "checked"}><span style="white-space:normal">Also when it is opened from Home Assistant</span></label>
    <p class="owa-muted">By a person on a dashboard, by voice, or by one of your automations: each counts as authorised, whoever is chosen above, because the gate does not know who it was. Pressing it while the gate is open, to close it, does not disarm the alarm.</p>`;

  function gatesHtml(chosen) {
    const gates = [...(known?.gates || []), ...chosen.filter(id => !known?.gates.some(g => g.id === id)).map(id => ({ id, name: id, door: null, gone: !!known }))];
    const note = g => (g.gone ? "Not in Home Assistant now" : g.only_ha ? "Counts only when it is opened from Home Assistant, not with a wall button, a remote or a key" : g.door ? "" : "Has no sensor for open and closed, so the minutes start at once");
    return `<fieldset class="owa-pick"><legend>Gates and doors</legend><div class="owa-tree">${gates.map(g => `
      <label class="owa-row"><input type="checkbox" data-letin-gate value="${esc(g.id)}" ${chosen.includes(g.id) ? "checked" : ""}><span title="${esc(g.id)}">${esc(g.name)}${known && note(g) ? `<small>${note(g)}</small>` : ""}</span></label>`).join("")
      || `<div class="owa-muted" style="white-space:normal">${known ? "Home Assistant has no gate or door that says who was let in. UniFi Access has them, once its integration is added there. A door that Home Assistant can open is here once it has a control in the Zone Editor." : "Looking for them…"}</div>`}</div></fieldset>`;
  }

  function peopleHtml(l) {
    const names = [...(l.people || [])];
    for (const n of known?.people || []) if (!names.some(x => same(x, n))) names.push(n);
    names.sort((a, b) => a.localeCompare(b));
    const radio = (v, text) => `<label class="owa-row"><input type="radio" name="owaLetInWho" value="${v}" ${(l.who === "listed") === (v === "listed") ? "checked" : ""}><span>${text}</span></label>`;
    return `<fieldset class="owa-pick"><legend>Who counts</legend>${radio("any", "Anyone who is let in")}${radio("listed", "Only these people")}
      ${l.who !== "listed" ? "" : `<div class="owa-tree">${names.map(n => `
        <label class="owa-row"><input type="checkbox" data-letin-person value="${esc(n)}" ${(l.people || []).some(x => same(x, n)) ? "checked" : ""}><span>${esc(n)}</span></label>`).join("") || '<div class="owa-muted" style="white-space:normal">Nobody was let in yet since this was added. Names come here by themselves, or add one below.</div>'}</div>
        <div class="owa-letin-add"><input class="owa-input" data-letin-name aria-label="Add a name" placeholder="Name, as in the access system"><button type="button" class="own-test" data-letin-add>Add</button></div>`}</fieldset>`;
  }

  // changed(): the summaries need another look, when the list arrives after the editor was drawn.
  function wire(root, draft, changed) {
    const letIn = () => (draft.let_in ||= { gates: [], who: "any", people: [] });
    const gates = root.querySelector("[data-letin-gates]"), people = root.querySelector("[data-letin-people]");
    const drawGates = () => { gates.innerHTML = gatesHtml(draft.let_in?.gates || []); };
    const drawPeople = () => { people.innerHTML = peopleHtml(draft.let_in || {}); };
    const ticked = key => [...root.querySelectorAll(`[data-letin-${key}]:checked`)].map(x => x.value);
    const add = () => {
      const box = root.querySelector("[data-letin-name]"), name = box.value.trim(), l = letIn();
      if (name && !(l.people ||= []).some(x => same(x, name))) l.people.push(name);
      drawPeople();
      root.querySelector("[data-letin-name]").focus();
    };
    root.addEventListener("change", e => {
      const d = e.target.dataset;
      if ("letinGate" in d) letIn().gates = ticked("gate");
      else if ("letinPerson" in d) letIn().people = ticked("person");
      else if ("letinHa" in d) { if (e.target.checked) delete letIn().ha; else letIn().ha = false; }
      else if (e.target.name === "owaLetInWho") { letIn().who = e.target.value; drawPeople(); root.querySelector(`[name=owaLetInWho][value=${e.target.value}]`).focus(); }
    });
    root.querySelector("[data-letin-minutes]").addEventListener("input", e => { letIn().minutes = OW_Stepper.read(e.target); });
    root.addEventListener("click", e => { if (e.target.closest("[data-letin-add]")) add(); });
    root.addEventListener("keydown", e => { if (e.key === "Enter" && "letinName" in e.target.dataset) { e.preventDefault(); add(); } });
    drawGates();
    drawPeople();
    fetch(apiPath("ow/gate-access"), { cache: "no-store" }).then(r => (r.ok ? r.json() : Promise.reject(new Error(`error ${r.status}`)))).then(found => {
      known = found;
      if (!root.isConnected) return;
      drawGates();
      if (!root.querySelector("[data-letin-name]")?.value) drawPeople();
      changed();
    }).catch(e => { if (root.isConnected && !known) gates.querySelector(".owa-tree").insertAdjacentHTML("beforeend", `<div class="owa-muted own-warn">The gates could not be looked up: ${esc(e.message)}</div>`); });
  }

  function summary(draft) {
    const l = draft.let_in;
    if (!l?.gates?.length) return "Off";
    const all = l.gates.map(gateName), names = all.length > 2 ? `${all.slice(0, 2).join(", ")} and ${all.length - 2} more` : all.join(" and ");
    if (l.who === "listed" && !l.people?.length && l.ha === false) return "Does nothing yet: choose who counts";
    if (l.ha === false && known && l.gates.every(id => known.gates.find(g => g.id === id)?.only_ha)) return "Does nothing yet: tick that opening from Home Assistant counts";
    const who = l.who !== "listed" ? "" : l.people?.length ? `, only for ${l.people.length === 1 ? l.people[0] : `${l.people.length} people`}` : ", only from Home Assistant";
    return `At ${names}${who}. Arms again ${minutesOf(draft)} min after it closes`;
  }

  return { html, wire, summary, minutesOf };
})();
if (typeof module !== "undefined") module.exports = OW_AlarmLetInEditor;
