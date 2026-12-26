/* HA Overwatch: the Guests switch in the status overlay, and what the automatic rules of each alarm say now (D-111).
 * Classic script sharing globals with the dashboard runtime; loaded before ow-alarm-rows.js, which calls it with what it polls.
 * The server keeps Guests and applies the rules (server-modules/core/alarm-auto.js). */
let owGuests = null;            // { on, until }
let owAutoAlarms = new Map();   // alarm id -> { mode, held, why, level }
let owGuestsChoosing = false;   // the date and time fields are showing
const GUESTS_CHOICES = [["3h", "3 hours"], ["tonight", "Tonight"], ["tomorrow", "Tomorrow"], ["choose", "Choose"]];

function applyGuests(data) {
  owGuests = data.guests || null;
  owAutoAlarms = new Map((data.auto || []).map(a => [a.alarm_id, a]));
  renderGuests();
}

function guestsUntilText(until) {
  if (!until) return "Until you turn it off";
  const at = new Date(until), days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(Date.now() + owAlarmClockOffset).setHours(0, 0, 0, 0)) / 86400000);
  const day = days === 0 ? "today" : days === 1 ? "tomorrow" : at.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
  return `Until ${at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} ${day}`;
}

// Guests changes nothing while no alarm has rules, so it is not there then.
function renderGuests() {
  const host = document.getElementById("statusDdGuests");
  if (!host) return;
  if (!owGuests || !(owAutoAlarms.size || owGuests.on)) { host.innerHTML = ""; host._owKey = null; return; }
  const lock = canArmDisarm() ? "" : "disabled", on = owGuests.on;
  const html = `
    <div class="ow-guests">
      <div class="ow-guests-head"><div><b>Guests</b><small>${on ? escapeHtml(guestsUntilText(owGuests.until)) : "Turn it on when people stay who are not in Home Assistant"}</small></div>
        <label class="zone-toggle-switch ow-onoff" style="flex-shrink:0;${lock ? "opacity:0.4;" : ""}"><input type="checkbox" data-guests-switch aria-label="Guests" ${on ? "checked" : ""} ${lock}><span class="zone-toggle-track"></span></label></div>
      ${on ? `<div class="ow-alarm-steps">${GUESTS_CHOICES.map(([v, text]) => `<button type="button" data-guests="${v}" ${v === "choose" ? `aria-expanded="${owGuestsChoosing}"` : ""} ${lock}>${text}</button>`).join("")}</div>
      ${owGuestsChoosing ? `<div class="ow-guests-until"><label>Until<input type="datetime-local" data-guests-until></label><button type="button" data-guests="set" ${lock}>Set</button></div>` : ""}` : ""}
    </div>`;
  if (host._owKey === html) return;
  host._owKey = html;
  host.innerHTML = html;
}

async function sendGuests(on, until) {
  owGuestsChoosing = false;
  await postAlarmChange("ow/guests", { on, until }, "Guests not changed");
  const host = document.getElementById("statusDdGuests");
  if (host) host._owKey = null;   // the switch goes back when it was not changed
  renderGuests();
}

function mountGuests() {
  const host = document.getElementById("statusDdGuests");
  if (!host) return;
  host.onclick = e => {
    const choice = e.target.closest("[data-guests]")?.dataset.guests;
    if (!choice || !canArmDisarm()) return;
    if (choice === "choose") { owGuestsChoosing = !owGuestsChoosing; renderGuests(); }
    else if (choice !== "set") sendGuests(true, choice);
    else {
      const until = host.querySelector("[data-guests-until]").value;
      if (until) sendGuests(true, until); else showToast("Choose a date and time first", "error");
    }
  };
  host.onchange = e => { if (e.target.matches("[data-guests-switch]") && canArmDisarm()) sendGuests(e.target.checked, null); };
  renderGuests();
}

// Under the levels of an alarm that has rules.
function alarmAutoHtml(alarmId) {
  const a = owAutoAlarms.get(alarmId);
  if (!a) return "";
  const level = { armed: "Armed", zones_on: "Disarmed, zones on", zones_off: "Disarmed, zones off" }[a.level];
  const because = level ? `${level}, because ${a.why}` : "No change now";
  return `<div class="ow-alarm-auto">${a.mode === "report" ? `Automatic level, only report. It would be: ${escapeHtml(because)}`
    : a.held ? "Changed by hand. The automatic rules carry on when everyone leaves, someone arrives, or night starts or ends"
    : `Automatic level: ${escapeHtml(because)}`}</div>`;
}
