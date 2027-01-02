/* HA Overwatch: what "Someone is let in" in the alarm editor uses (D-145, D-149). It edits draft.let_in:
 * { gates: [event entity, or the sensor of a door that only Home Assistant opens], minutes, who: "any" | "listed", people: [name],
 *   ha: false when opening it from Home Assistant does not count, off: true when it is unticked and the rest is kept }.
 * The tick and the minutes are in ow-alarm-arming-editor.js. The server does the disarming (server-modules/core/gate-access.js)
 * and knows the gates and people (/ow/gate-access). Classic script; loaded before ow-alarm-arming-editor.js, which calls it. */
const OW_AlarmLetInEditor = (() => {
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const DEFAULT_MINUTES = 15;
  let known = null;   // { gates: [{ id, name, door, only_ha }], people: [name] }, once the server has said so

  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  // As minutesOf() in gate-access.js: its own, or those of the alarm's first plus button.
  const minutesOf = draft => Number(draft.let_in?.minutes) || (draft.timer_steps || []).map(Number).find(n => n > 0) || DEFAULT_MINUTES;
  const gateName = id => known?.gates.find(g => g.id === id)?.name || id;

  const html = draft => `
    <div data-letin-gates></div>
    <div data-letin-people></div>
    <label class="owa-row"><input type="checkbox" data-letin-ha ${draft.let_in?.ha === false ? "" : "checked"}><span style="white-space:normal">Also when it is opened from Home Assistant</span></label>
    <p class="owa-muted">Being let in also disarms the alarm when it is Pending or Triggered.</p>`;

  function gatesHtml(chosen) {
    const gates = [...(known?.gates || []), ...chosen.filter(id => !known?.gates.some(g => g.id === id)).map(id => ({ id, name: id, door: null, gone: !!known }))];
    const note = g => (g.gone ? "Not in Home Assistant now" : g.only_ha ? "Only when Home Assistant opens it" : g.door ? "" : "Has no sensor for open and closed, so the minutes start at once");
    return `<fieldset class="owa-pick"><legend>Gates and doors</legend><div class="owa-tree">${gates.map(g => `
      <label class="owa-row"><input type="checkbox" data-letin-gate value="${esc(g.id)}" ${chosen.includes(g.id) ? "checked" : ""}><span title="${esc(g.id)}">${esc(g.name)}${known && note(g) ? `<small>${note(g)}</small>` : ""}</span></label>`).join("")
      || `<div class="owa-muted" style="white-space:normal">${known ? "Home Assistant has no gate or door that says who was let in. UniFi Access has them, once its integration is added there. A door that Home Assistant can open is here once it has a control in the Zone Editor." : "Looking for them…"}</div>`}</div></fieldset>`;
  }

  function peopleHtml(l) {
    const names = [...(l.people || [])];
    for (const n of known?.people || []) if (!names.some(x => same(x, n))) names.push(n);
    names.sort((a, b) => a.localeCompare(b));
    return `<fieldset class="owa-pick"><legend>Who counts</legend><label class="owa-arm-line"><span>Let in by the gate</span><select class="owa-select" data-letin-who><option value="any">Anyone</option><option value="listed" ${l.who === "listed" ? "selected" : ""}>Only these people</option></select></label>
      ${l.who !== "listed" ? "" : `<div class="owa-tree">${names.map(n => `
        <label class="owa-row"><input type="checkbox" data-letin-person value="${esc(n)}" ${(l.people || []).some(x => same(x, n)) ? "checked" : ""}><span>${esc(n)}</span></label>`).join("") || '<div class="owa-muted" style="white-space:normal">Nobody was let in yet since this was added. Names come here by themselves, or add one below.</div>'}</div>
        <div class="owa-letin-add"><input class="owa-input" data-letin-name aria-label="Add a name" placeholder="Name, as in the access system"><button type="button" class="own-test" data-letin-add>Add</button></div>
        <p class="owa-muted">Home Assistant does not say who opened a gate from there, so that counts for everyone.</p>`}</fieldset>`;
  }

  // look(then): asks the server for the gates; then(error) runs when the answer is here.
  const look = then => fetch(apiPath("ow/gate-access"), { cache: "no-store" }).then(r => (r.ok ? r.json() : Promise.reject(new Error(`error ${r.status}`)))).then(found => { known = found; then(); }).catch(e => then(e));

  // Returns what to call when the gates are known.
  function wire(root, draft) {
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
      else if ("letinWho" in d) { letIn().who = e.target.value; drawPeople(); root.querySelector("[data-letin-who]").focus(); }
    });
    root.addEventListener("click", e => { if (e.target.closest("[data-letin-add]")) add(); });
    root.addEventListener("keydown", e => { if (e.key === "Enter" && "letinName" in e.target.dataset) { e.preventDefault(); add(); } });
    drawGates();
    drawPeople();
    return error => {
      if (!root.isConnected) return;
      if (error) { if (!known) gates.querySelector(".owa-tree").insertAdjacentHTML("beforeend", `<div class="owa-muted own-warn">The gates could not be looked up: ${esc(error.message)}</div>`); return; }
      drawGates();
      if (!root.querySelector("[data-letin-name]")?.value) drawPeople();
    };
  }

  // What is missing before it can do anything, or null.
  function missing(draft) {
    const l = draft.let_in || {};
    if (!l.gates?.length) return "Choose a gate";
    if (l.who === "listed" && !l.people?.length && l.ha === false) return "Choose who counts";
    if (l.ha === false && known && l.gates.every(id => known.gates.find(g => g.id === id)?.only_ha)) return "Tick that opening from Home Assistant counts";
    return null;
  }
  const names = draft => (draft.let_in?.gates || []).map(gateName);

  return { html, wire, look, missing, names, minutesOf };
})();
if (typeof module !== "undefined") module.exports = OW_AlarmLetInEditor;
