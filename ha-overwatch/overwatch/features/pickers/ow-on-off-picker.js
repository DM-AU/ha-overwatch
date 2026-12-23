/* HA Overwatch: "only when this is on (or off)", for actions in the alarm editor and the Automation Editor (D-056).
 * Offers toggles (input_boolean) first, then switches, then sensors. Classic script. */
const OW_OnOffPicker = (() => {
  const DOMAINS = ["input_boolean", "switch", "binary_sensor"];
  const TITLES = { input_boolean: "Toggles", switch: "Switches", binary_sensor: "Sensors" };
  const SHOWN = 40;   // of each kind; a home can have hundreds, and the filter finds the rest
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const nameOf = (states, id) => states[id]?.attributes?.friendly_name || id;
  let _count = 0;

  /* opts: entity, state ("on" or "off"), ids: every entity to offer, states: Home Assistant's states,
   * changed(entity, state), label: above on or off. What is chosen is also kept in host.dataset.entity and .state. */
  function mount(host, { entity, state, ids, states, changed, label = "Run only while it is" }) {
    const radio = `ow-onoff-${++_count}`;
    host.dataset.entity = entity || "";
    host.dataset.state = state === "off" ? "off" : "on";
    host.classList.add("own");
    host.innerHTML = `
      <label class="own-field"><span>${label}</span><select data-oop-state><option value="on">On</option><option value="off" ${state === "off" ? "selected" : ""}>Off</option></select></label>
      <label class="own-field"><span>Toggle or sensor</span><input type="search" class="own-search" data-oop-filter placeholder="Filter by name" autocomplete="off"></label>
      <div class="own-targets" data-oop-list></div>`;
    const byName = (a, b) => nameOf(states, a).localeCompare(nameOf(states, b), undefined, { numeric: true, sensitivity: "base" });
    const row = id => `<label class="own-row"><input type="radio" name="${radio}" value="${esc(id)}" ${id === host.dataset.entity ? "checked" : ""}><span>${esc(nameOf(states, id))}${states[id] ? "" : " (not in Home Assistant now)"}<small>${esc(id)}</small></span></label>`;

    function draw() {
      const q = host.querySelector("[data-oop-filter]").value.trim().toLowerCase(), chosen = host.dataset.entity;
      const fits = ids.filter(id => id !== chosen && (!q || `${id} ${nameOf(states, id)}`.toLowerCase().includes(q)));
      const groups = DOMAINS.map(d => {
        const all = fits.filter(id => id.startsWith(`${d}.`)).sort(byName);
        const more = all.length - SHOWN;
        return all.length ? `<div class="own-group">${TITLES[d]}</div>${all.slice(0, SHOWN).map(row).join("")}${more > 0 ? `<p class="own-help">and ${more} more. Type a name to find one.</p>` : ""}` : "";
      }).join("");
      host.querySelector("[data-oop-list]").innerHTML = (chosen ? `<div class="own-group">Chosen</div>${row(chosen)}` : "") + groups || '<p class="own-help">Nothing found.</p>';
    }
    draw();
    host.querySelector("[data-oop-filter]").onkeydown = e => e.stopPropagation();
    host.oninput = e => { if ("oopFilter" in e.target.dataset) draw(); };
    host.onchange = e => {
      if ("oopFilter" in e.target.dataset) return;
      if ("oopState" in e.target.dataset) host.dataset.state = e.target.value;
      else host.dataset.entity = e.target.value;
      changed(host.dataset.entity, host.dataset.state);
    };
  }

  // "only when Holiday mode is off"
  const text = (states, entity, state) => entity ? `only when ${nameOf(states, entity)} is ${state === "off" ? "off" : "on"}` : "always, until you choose a toggle or sensor";

  return { DOMAINS, mount, text };
})();
