/* HA Overwatch: disarming from a dashboard, asking for a PIN when the server wants one (D-048).
 * The server decides whether a PIN is needed and checks it; this only asks for it. Classic script. */
const PIN_MAX = 8;
const PIN_IDLE_MS = 45000;   // an abandoned keypad on a wall tablet closes itself


async function owPostJson(path, body) {
  const r = await fetch(apiPath(path), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
}

// Sends the request, asking for a PIN for as long as the server says it needs one. Resolves to
// { ok, data }, or { ok: false, cancelled } when the person closes the keypad.
async function owPostWithPin(path, body) {
  const sent = await owPostJson(path, body);
  if (sent.ok || !sent.data.pin) return sent;
  return askPin(pin => owPostJson(path, { ...body, pin }), sent);
}

// Someone here turns zone or alarm switches on or off. It goes through the server, also when the dashboard is open in Home
// Assistant, so that the incident report can say who it was (D-065).
const owPressSwitches = (entityIds, on) => owPostWithPin("ow/call-service", { domain: "switch", service: on ? "turn_on" : "turn_off", entity_id: entityIds, pressed: true });

async function owArmByPerson(entityIds) {
  let problem;
  try { const res = await owPressSwitches(entityIds, true); problem = res.ok ? "" : res.data.error || `error ${res.status}`; }
  catch (e) { problem = e.message; }
  if (problem) { showToast(`Not armed: ${problem}`, "error"); owRedrawArming(); }
}

// Resolves to { ok, by }, by being whose PIN was used.
async function owDisarmByPerson(entityIds) {
  let res;
  try { res = await owPressSwitches(entityIds, false); }
  catch (e) { res = { ok: false, data: { error: e.message } }; }
  if (!res.ok) {
    if (!res.cancelled) showToast(`Not disarmed: ${res.data.error || `error ${res.status}`}`, "error");
    owRedrawArming();
  }
  return { ok: res.ok, by: res.data?.person ? ` (${res.data.person})` : "" };
}

// Put the switches on screen back to what is really armed.
function owRedrawArming() {
  document.querySelectorAll("#statusDdAlarms, #zpAlarms").forEach(host => { host._owKey = null; });
  document.querySelectorAll(".group-armed-chk").forEach(chk => {
    const group = groups.find(g => g.id === chk.dataset.groupId);
    if (group) chk.checked = getGroupState(group).anyArmed;
  });
  updateStatusDropdownInPlace();
  renderAlarmRows();
  refreshZonePopupIfOpen();
  if (editorMode) renderZonesEditorStable(true);
}

// send(pin) tries a PIN. first: the server's answer that asked for one.
function askPin(send, first) {
  return new Promise(resolve => {
    const back = document.activeElement;
    const dlg = document.createElement("dialog");
    dlg.className = "ow-arm-check ow-pin";
    dlg.setAttribute("aria-labelledby", "owPinTitle");
    dlg.innerHTML = `
      <h2 id="owPinTitle">Enter your PIN to disarm</h2>
      <output class="ow-pin-dots" aria-label="No digits entered"></output>
      <p class="ow-pin-problem" role="alert"></p>
      <div class="ow-pin-keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-key="${n}">${n}</button>`).join("")}
        <button type="button" data-key="del" aria-label="Delete the last digit">⌫</button>
        <button type="button" data-key="0">0</button>
        <button type="button" data-key="ok">OK</button>
      </div>
      <div><button type="button" data-key="cancel">Cancel</button></div>`;
    const dots = dlg.querySelector("output"), problem = dlg.querySelector(".ow-pin-problem");
    let pin = "", busy = false, idle = null;

    function close(result) {
      clearTimeout(idle);
      dlg.close();
      dlg.remove();
      back?.focus?.();
      resolve(result);
    }
    const cancel = () => { if (!busy) close({ ok: false, cancelled: true, data: {} }); };
    function show() {
      dots.textContent = "●".repeat(pin.length);
      dots.setAttribute("aria-label", pin.length ? `${pin.length} digits entered` : "No digits entered");
      dlg.querySelector('[data-key="ok"]').disabled = busy || pin.length < 4;
      if (!dlg.contains(document.activeElement) || document.activeElement.disabled) dlg.focus(); // a disabled button loses the keyboard
      clearTimeout(idle);
      idle = setTimeout(cancel, PIN_IDLE_MS);
    }
    async function submit() {
      if (busy || pin.length < 4) return;
      const tried = pin;
      busy = true;
      pin = "";
      problem.textContent = "";
      show();
      let res;
      try { res = await send(tried); } catch (e) { res = { ok: false, data: { error: e.message, pin: "failed" } }; }
      busy = false;
      if (res.ok || !res.data.pin) return close(res);
      problem.textContent = res.data.error;
      show();
    }
    function press(key) {
      if (key === "cancel") cancel();
      else if (key === "ok") submit();
      else if (!busy) {
        if (key === "del") pin = pin.slice(0, -1);
        else if (pin.length < PIN_MAX) pin += key;
        problem.textContent = "";
        show();
      }
    }
    dlg.addEventListener("click", e => { const key = e.target.closest("[data-key]")?.dataset.key; if (key) press(key); });
    dlg.addEventListener("cancel", e => { e.preventDefault(); cancel(); });
    dlg.addEventListener("keydown", e => {
      e.stopPropagation(); // Escape and digits are for the keypad, not the overlay or map below
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("del");
      else if (e.key === "Enter" && !e.target.matches('[data-key="cancel"], [data-key="del"]')) submit();
      else if (e.key === "Escape" && !dlg.showModal) cancel();
      else return;
      e.preventDefault();
    });
    document.body.appendChild(dlg);
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); // very old browsers
    if (first.data.pin !== "needed") problem.textContent = first.data.error;
    dlg.tabIndex = -1;
    dlg.focus();
    show();
  });
}
