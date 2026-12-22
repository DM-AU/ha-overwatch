/* HA Overwatch: alarms in the status dropdown, each with its state, a toggle and a timer (D-041).
 * Classic script sharing globals with the dashboard runtime; loaded after ow-alarm-zone-state.js.
 * The timers themselves run on the server (server-modules/core/alarm-timers.js); this only shows them
 * and passes on button presses. */
const ALARM_TIMER_POLL_MS = 5000;
const ALARM_TIMER_STEPS = [15, 30, 60]; // minutes, when the alarm has none of its own

let owAlarmList = [];
let owAlarmTimers = new Map();   // alarm id -> { kind: "disarm" | "arm", ends_at }
let owAlarmClockOffset = 0;      // server clock minus this device's clock
let owAlarmTicker = null;
const owAlarmOpen = new Set();   // alarms whose timer buttons are showing

async function loadAlarmRows() {
  try {
    const r = await fetch(apiPath("ow/alarms"), { cache: "no-store" });
    if (!r.ok) return;
    const data = await r.json();
    owAlarmList = (Array.isArray(data) ? data : data.alarms || []).filter(a => a && a.id);
  } catch {}
  renderAlarmRows();
}

function applyAlarmTimers(data) {
  owAlarmClockOffset = Date.parse(data.now) - Date.now();
  owAlarmTimers = new Map((data.timers || []).map(t => [t.alarm_id, t]));
  // Count down once a second only while there is a timer.
  if (owAlarmTimers.size && !owAlarmTicker) owAlarmTicker = setInterval(updateAlarmCountdowns, 1000);
  if (!owAlarmTimers.size && owAlarmTicker) { clearInterval(owAlarmTicker); owAlarmTicker = null; }
  renderAlarmRows();
  updateAlarmCountdowns();
}

async function pollAlarmTimers() {
  if (document.hidden) return;
  try {
    const r = await fetch(apiPath("ow/alarms/timers"), { cache: "no-store" });
    if (r.ok) applyAlarmTimers(await r.json());
  } catch {}
}

async function sendAlarmTimer(alarmId, action, minutes) {
  let problem = "";
  try {
    const r = await fetch(apiPath("ow/alarms/timer"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ alarm_id: alarmId, action, minutes }),
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok) applyAlarmTimers(data);
    else problem = data.error || `error ${r.status}`;
  } catch (e) { problem = e.message; }
  if (problem) showToast(`Alarm timer not changed: ${problem}`, "error");
}

function alarmTimeLeft(timer) {
  const s = Math.max(0, Math.ceil((Date.parse(timer.ends_at) - Date.now() - owAlarmClockOffset) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  const pad = n => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

function alarmTimerSteps(alarm) {
  const own = (alarm.timer_steps || []).map(Number).filter(n => n > 0);
  return own.length ? own : ALARM_TIMER_STEPS;
}

function alarmStepLabel(min) {
  return min >= 60 && min % 60 === 0 ? `+${min / 60} h` : `+${min} min`;
}

const ALARM_ROW_COLOURS = { armed: "#ff6b61", partial: "#ff9f0a", disarmed: "#32d74b" };

function alarmRowHtml(alarm) {
  const eff = window.OW_Alarms.getAlarmEffectiveState(alarm);
  const timer = owAlarmTimers.get(alarm.id);
  const off = eff.state === "disarmed";
  const colour = ALARM_ROW_COLOURS[eff.state];
  const label = { armed: "Armed", partial: "Partial", disarmed: "Disarmed" }[eff.state];
  const id = escapeHtml(alarm.id), name = escapeHtml(alarm.name || alarm.id);
  const lock = canArmDisarm() ? "" : "disabled";
  const open = owAlarmOpen.has(alarm.id);
  const detail = timer
    ? `${timer.kind === "disarm" ? "Arms again in" : "Arms in"} <span data-alarm-left="${id}">${alarmTimeLeft(timer)}</span>`
    : eff.state === "partial" ? `${eff.activeZoneIds.length} of ${eff.selectedZoneIds.length} zones armed` : "";
  const panel = !open ? "" : `
    <div class="ow-alarm-timer">
      ${timer
        ? `<div class="ow-alarm-running">${timer.kind === "disarm" ? "Disarmed, arms again in" : "Arms in"}<b data-alarm-left="${id}">${alarmTimeLeft(timer)}</b></div>`
        : `<div class="ow-alarm-prompt">${off ? "Arm in" : "Disarm for"}</div>`}
      <div class="ow-alarm-steps">
        ${alarmTimerSteps(alarm).map(min => `<button type="button" data-alarm-act="add" data-min="${min}" ${lock}>${alarmStepLabel(min)}</button>`).join("")}
        ${timer ? `<button type="button" class="ow-alarm-stop" data-alarm-act="stop" ${lock}>■ Stop</button>` : ""}
      </div>
      ${timer?.kind === "disarm" ? `<button type="button" class="ow-alarm-stay" data-alarm-act="stay" ${lock}>Stay Disarmed with no timer</button>` : ""}
    </div>`;
  return `
    <div class="ow-alarm-row" data-alarm-id="${id}">
      <div class="ow-alarm-head">
        <span class="zone-list-dot" style="background:${colour};flex-shrink:0;"></span>
        <span class="ow-alarm-name">${name}${detail ? `<small>${detail}</small>` : ""}</span>
        <span class="ow-alarm-state" style="color:${colour}">${label}</span>
        <button type="button" class="ow-alarm-clock${timer ? " on" : ""}" data-alarm-act="open" aria-expanded="${open}" aria-label="Timer for ${name}">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/></svg>
        </button>
        <label class="zone-toggle-switch" style="flex-shrink:0;${lock ? "opacity:0.4;" : ""}">
          <input type="checkbox" data-alarm-toggle aria-label="Arm ${name}" ${off ? "" : "checked"} ${lock}>
          <span class="zone-toggle-track"></span>
        </label>
      </div>${panel}
    </div>`;
}

// Draws the rows again only when something other than the countdown changed.
function renderAlarmRows() {
  const host = document.getElementById("statusDdAlarms");
  if (!host || !window.OW_Alarms) return;
  const html = owAlarmList.map(alarmRowHtml).join("");
  const key = html.replace(/(data-alarm-left="[^"]*">)[^<]*/g, "$1");
  if (host._owKey === key) return;
  host._owKey = key;
  host.innerHTML = html;
}

function updateAlarmCountdowns() {
  document.querySelectorAll("[data-alarm-left]").forEach(el => {
    const timer = owAlarmTimers.get(el.dataset.alarmLeft);
    if (timer) el.textContent = alarmTimeLeft(timer);
  });
  // The next timer to end also shows in the bar at the top.
  const bar = document.getElementById("statusBar");
  if (!bar) return;
  let el = document.getElementById("statusTimer");
  const next = [...owAlarmTimers.values()].sort((a, b) => Date.parse(a.ends_at) - Date.parse(b.ends_at))[0];
  if (!next) { el?.remove(); return; }
  if (!el) {
    el = document.createElement("span");
    el.id = "statusTimer";
    document.getElementById("statusText")?.after(el);
  }
  const alarm = owAlarmList.find(a => a.id === next.alarm_id);
  const more = owAlarmTimers.size > 1 ? ` +${owAlarmTimers.size - 1}` : "";
  el.textContent = `${alarm?.name || "Alarm"} arms in ${alarmTimeLeft(next)}${more}`;
}

// The dropdown rebuilds its body on opening; this fills in the alarms part and handles its buttons.
function mountAlarmRows() {
  const host = document.getElementById("statusDdAlarms");
  if (!host) return;
  host.addEventListener("click", e => {
    const btn = e.target.closest("[data-alarm-act]");
    if (!btn) return;
    const id = btn.closest("[data-alarm-id]").dataset.alarmId;
    if (btn.dataset.alarmAct === "open") {
      if (!owAlarmOpen.delete(id)) owAlarmOpen.add(id);
      renderAlarmRows();
    } else if (canArmDisarm()) {
      sendAlarmTimer(id, btn.dataset.alarmAct, Number(btn.dataset.min) || undefined);
    }
  });
  host.addEventListener("change", e => {
    if (!e.target.matches("[data-alarm-toggle]") || !canArmDisarm()) return;
    const id = e.target.closest("[data-alarm-id]").dataset.alarmId;
    const alarm = owAlarmList.find(a => a.id === id);
    if (alarm) owCallSwitch(`switch.overwatch_alarm_${nameSlug(alarm.name) || alarm.id}`, e.target.checked);
    setTimeout(pollAlarmTimers, 800); // arming or disarming by hand ends a timer
  });
  renderAlarmRows();
  loadAlarmRows();
  pollAlarmTimers();
}

loadAlarmRows();
pollAlarmTimers();
setInterval(pollAlarmTimers, ALARM_TIMER_POLL_MS);
