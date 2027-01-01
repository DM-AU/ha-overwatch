/* HA Overwatch: arming an alarm by hand while something is open or offline (D-045).
 * Asks the server what is not as expected, and if anything is, lists it with Arm anyway, Wait or Cancel.
 * Waiting happens in this page: it arms as soon as the list is empty, and stops after ARM_WAIT_MS. */
const ARM_WAIT_MS = 2 * 60 * 1000;
const ARM_RECHECK_MS = 2000;

const alarmSwitchOf = alarm => `switch.overwatch_alarm_${nameSlug(alarm.name) || alarm.id}`;

// Disarm, without saying what happens to the zones: each alarm has its own choice for that (D-131). Resolves to whether it was disarmed.
async function disarmAlarm(alarm) {
  if (alarm.disarm_to !== "zones_on") return (await owDisarmByPerson([alarmSwitchOf(alarm)])).ok;
  const done = await setDisarmedLevel(alarm, "zones_on");
  if (!done) owRedrawArming();
  return done;
}

async function armCheckProblems(alarm) {
  const r = await fetch(apiPath(`ow/alarms/arm-check?alarm_id=${encodeURIComponent(alarm.id)}`), { cache: "no-store", signal: AbortSignal.timeout?.(4000) });
  if (!r.ok) throw new Error(`error ${r.status}`);
  return (await r.json()).problems || [];
}

// Arms the alarm, asking first when only some of its zones are off (D-106) and when something is open or offline.
// Resolves to whether it was armed.
async function armAlarmChecked(alarm) {
  let problems = [];
  const eff = window.OW_Alarms.getAlarmEffectiveState(alarm);
  const off = zones.filter(z => eff.selectedZoneIds.includes(z.id) && !zoneIsArmed(z));
  const level = eff.state === "disarmed" && off.length && off.length < eff.selectedZoneIds.length ? await askZonesOff(alarm, off) : "armed";
  if (!level) return false;
  // Not being able to ask must not keep someone from arming.
  try {
    problems = await armCheckProblems(alarm);
    if (level === "partial") problems = problems.filter(p => !off.some(z => (z.name || z.id) === p.zone));
  } catch (e) { console.warn("[OW] arm check:", e.message); }
  const arm = !problems.length || await askArmAnyway(alarm, problems);
  if (!arm) return false;
  if (level === "partial") return sendAlarmLevel(alarm.id, "partial");
  owArmByPerson([alarmSwitchOf(alarm)]);
  return true;
}

// Resolves to "armed" (turn them on), "partial" (leave them off) or null.
function askZonesOff(alarm, off) {
  return new Promise(resolve => {
    const back = document.activeElement;
    const dlg = document.createElement("dialog");
    dlg.className = "ow-arm-check ow-zones-off";
    dlg.setAttribute("aria-labelledby", "owZonesOffTitle");
    dlg.innerHTML = `
      <h2 id="owZonesOffTitle">${off.length} zone${off.length === 1 ? " is" : "s are"} off in ${escapeHtml(alarm.name || alarm.id)}</h2>
      <ul>${off.map(z => `<li><span>${escapeHtml(z.name || z.id)}</span></li>`).join("")}</ul>
      <div>
        <button type="button" data-arm="yes">Turn ${off.length === 1 ? "it" : "them"} on and arm</button>
        <button type="button" data-arm="partial">Arm and leave ${off.length === 1 ? "it" : "them"} off (Partial)</button>
        <button type="button" data-arm="no">Cancel</button>
      </div>`;
    const close = level => { dlg.close(); dlg.remove(); back?.focus?.(); resolve(level); };
    dlg.addEventListener("click", e => {
      const act = e.target.closest("[data-arm]")?.dataset.arm;
      if (act) close({ yes: "armed", partial: "partial", no: null }[act]);
    });
    dlg.addEventListener("cancel", e => { e.preventDefault(); close(null); }); // Escape
    dlg.addEventListener("keydown", e => { if (e.key === "Escape") e.stopPropagation(); }); // keeps the overlay below open
    document.body.appendChild(dlg);
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); // very old browsers
    dlg.querySelector('[data-arm="yes"]').focus();
  });
}

function armProblemsHtml(problems) {
  return problems.map(p => `
    <li>
      <span><b>${escapeHtml(p.name)}</b><small>${escapeHtml([p.area, p.zone].filter(Boolean).join(", "))}</small></span>
      <strong>${p.problem === "offline" ? "Offline" : "Open"}</strong>
    </li>`).join("");
}

function askArmAnyway(alarm, problems) {
  return new Promise(resolve => {
    const back = document.activeElement;
    const dlg = document.createElement("dialog");
    dlg.className = "ow-arm-check";
    dlg.setAttribute("aria-labelledby", "owArmTitle");
    dlg.innerHTML = `
      <h2 id="owArmTitle">${escapeHtml(alarm.name || alarm.id)} isn't ready to arm</h2>
      <p>If you arm anyway, each of these is watched from when it closes or comes back.</p>
      <ul>${armProblemsHtml(problems)}</ul>
      <p class="ow-arm-waiting" role="status" hidden></p>
      <div>
        <button type="button" data-arm="yes">Arm anyway</button>
        <button type="button" data-arm="wait">Wait</button>
        <button type="button" data-arm="no">Cancel</button>
      </div>`;
    const waiting = dlg.querySelector(".ow-arm-waiting"), waitBtn = dlg.querySelector('[data-arm="wait"]');
    let timer = null, until = 0, asked = 0;

    function close(arm) {
      clearInterval(timer);
      dlg.close();
      dlg.remove();
      back?.focus?.();
      resolve(arm);
    }
    async function tick() {
      const left = until - Date.now();
      if (left <= 0) {
        clearInterval(timer);
        timer = null;
        waiting.textContent = "Still not ready, so nothing was armed.";
        waitBtn.hidden = false;
        return;
      }
      waiting.textContent = `Arms as soon as everything is closed and online. Waiting ${alarmTimeLeft({ ends_at: new Date(until + owAlarmClockOffset).toISOString() })}`;
      if (Date.now() - asked < ARM_RECHECK_MS) return;
      asked = Date.now();
      try {
        const now = await armCheckProblems(alarm);
        if (!timer || !dlg.isConnected) return;
        if (!now.length) return close(true);
        dlg.querySelector("ul").innerHTML = armProblemsHtml(now);
      } catch {}
    }
    dlg.addEventListener("click", e => {
      const act = e.target.closest("[data-arm]")?.dataset.arm;
      if (act === "yes") close(true);
      else if (act === "no") close(false);
      else if (act === "wait") {
        until = Date.now() + ARM_WAIT_MS;
        waiting.hidden = false;
        waitBtn.hidden = true;
        clearInterval(timer);
        timer = setInterval(tick, 500);
        tick();
      }
    });
    dlg.addEventListener("cancel", e => { e.preventDefault(); close(false); }); // Escape
    dlg.addEventListener("keydown", e => { if (e.key === "Escape") e.stopPropagation(); }); // keeps the overlay below open
    document.body.appendChild(dlg);
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); // very old browsers
    dlg.querySelector('[data-arm="no"]').focus();
  });
}
