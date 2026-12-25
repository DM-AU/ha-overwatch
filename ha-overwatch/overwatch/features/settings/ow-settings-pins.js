/* HA Overwatch: "People and PINs" in the Alarm tab of Settings, administrators only (D-048).
 * Lists people by name, adds and removes them, gives someone a new PIN, and shows whose PIN was used. PINs only go
 * to the server, never back. Called from ow-settings-tabs.js and ow-settings-panel.js. */
function settingsPinsHtml(c) {
  if (!c.isAdmin) return "";
  return `
        <div class="settings-section" id="pinSection">
          <div class="settings-section-title">People and PINs <span class="settings-admin-badge">ADMIN ONLY</span></div>
          <div class="settings-pin-help">Overwatch dashboards ask for one of these PINs before disarming an alarm that has "Ask for a PIN" ticked in the alarm editor, or turning off a zone it is watching. Automations and Home Assistant itself never need one.</div>
          <div id="pinPeople"></div>
          <form id="pinForm">
            <div class="settings-field"><label for="pinName">Name</label><input type="text" id="pinName" maxlength="60" autocomplete="off"></div>
            <div class="settings-field"><label for="pinNew">PIN, 4 to 8 digits</label><input type="password" id="pinNew" inputmode="numeric" maxlength="8" autocomplete="new-password"></div>
            <button class="settings-btn" type="submit">Add person</button>
          </form>
          <div id="pinStatus" class="settings-pin-help" role="status"></div>
          <div class="settings-section-title">Recent use</div>
          <div id="pinLog"></div>
        </div>`;
}

async function settingsBindPins() {
  const section = document.getElementById("pinSection");
  if (!section) return;
  const $ = id => section.querySelector("#" + id);
  const status = (text, bad) => { $("pinStatus").textContent = text; $("pinStatus").classList.toggle("bad", !!bad); };
  const when = at => new Date(at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  function show({ people, log }) {
    $("pinPeople").innerHTML = people.map(p => `
      <div class="settings-pin-row" data-id="${escapeHtml(p.id)}">
        <span>${escapeHtml(p.name)}</span>
        <button type="button" class="settings-btn" data-act="pin">New PIN</button>
        <button type="button" class="settings-btn" data-act="remove">Remove</button>
      </div>`).join("") || '<div class="settings-pin-help">Nobody has a PIN yet, so none is asked for.</div>';
    $("pinLog").innerHTML = log.map(l => `<div class="settings-pin-row"><span>${escapeHtml([l.person, l.what].filter(Boolean).join(" "))}<small>${escapeHtml(`${when(l.at)}, ${l.device}`)}</small></span></div>`).join("")
      || '<div class="settings-pin-help">No PIN has been used yet.</div>';
  }
  async function send(path, body, done) {
    status("Saving…");
    try {
      const r = await owPostJson(path, body);
      if (!r.ok) throw new Error(r.data.error || `error ${r.status}`);
      show(r.data);
      status(done);
      return true;
    } catch (e) { status(e.message, true); return false; }
  }

  let editing = null; // the person getting a new PIN
  function edit(id, name) {
    editing = id;
    $("pinName").value = name;
    $("pinNew").value = "";
    $("pinForm").querySelector("button").textContent = id ? "Save new PIN" : "Add person";
    if (id) $("pinNew").focus();
  }
  $("pinForm").addEventListener("submit", async e => {
    e.preventDefault();
    const name = $("pinName").value.trim(), pin = $("pinNew").value.trim();
    if (editing && !pin) return status("Enter the new PIN", true);
    if (await send("ow/alarm-pins", { id: editing || undefined, name, pin }, `Saved ${name}.`)) edit(null, "");
  });
  $("pinPeople").addEventListener("click", e => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    const row = e.target.closest("[data-id]"), name = row.querySelector("span").textContent;
    if (act === "pin") edit(row.dataset.id, name);
    else if (confirm(`Remove ${name}? Their PIN stops working at once.`)) {
      edit(null, "");
      send("ow/alarm-pins/remove", { id: row.dataset.id }, `Removed ${name}.`);
    }
  });

  try {
    const r = await fetch(apiPath("ow/alarm-pins"), { cache: "no-store" });
    if (!r.ok) throw new Error(`error ${r.status}`);
    const data = await r.json();
    if (section.isConnected) show(data);
  } catch (e) { status(`Could not load people: ${e.message}`, true); }
}
