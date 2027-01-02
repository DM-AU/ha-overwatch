/* HA Overwatch: alarms in the status overlay and the zone pop-up, each with its state, its zones, a toggle and a timer (D-041).
 * Classic script sharing globals with the dashboard runtime; loaded after ow-alarm-zone-state.js.
 * The timers themselves run on the server (server-modules/core/alarm-timers.js); this only shows them
 * and passes on button presses. */
const ALARM_TIMER_POLL_MS = 5000;
const ALARM_QUICK_POLL_MS = 2500;
const ALARM_LIST_RELOAD_MS = 5 * 60000;
const ALARM_TIMER_STEPS = [15, 30, 60]; // minutes, when the alarm has none of its own

let owAlarmList = [];
let owAlarmListKnown = false;    // loaded once: without it a zone that detects something is red (D-150)
let owAlarmListAt = 0;
let owAlarmTimers = new Map();   // alarm id -> { kind: "disarm" | "arm", ends_at }
let owZoneTimers = new Map();    // zone id -> { ends_at, by }: zone disarmed for a while (#83)
let owAlarmTriggers = new Map(); // alarm id -> { state: "arming" | "pending" | "triggered", ends_at, zones }
let owAlarmNotWatched = {};      // alarm id -> doors open when armed: [{ zone, name }]
let owAlarmNotices = new Map();  // alarm id -> { at, count, reasons }: last trigger, until dismissed
let owAlarmClockOffset = 0;      // server clock minus this device's clock
let owAlarmTicker = null;
let owAlarmLastPoll = 0;
const owAlarmOpen = new Set();   // alarms whose timer buttons are showing
const owAlarmZonesOpen = new Set(); // alarms whose zones are showing
const owZonePopupAlarmOpen = new Set(); // the same as owAlarmOpen, for the zone pop-up

async function loadAlarmRows() {
  try {
    const r = await fetch(apiPath("ow/alarms"), { cache: "no-store" });
    if (!r.ok) return;
    const data = await r.json();
    owAlarmList = (Array.isArray(data) ? data : data.alarms || []).filter(a => a && a.id);
    owAlarmListKnown = true;
    owAlarmListAt = Date.now();
  } catch {}
  renderAlarmRows();
}

function applyAlarmTimers(data) {
  owAlarmClockOffset = Date.parse(data.now) - Date.now();
  owAlarmTimers = new Map((data.timers || []).map(t => [t.alarm_id, t]));
  const zoneTimersBefore = JSON.stringify([...owZoneTimers]);
  owZoneTimers = new Map((data.zone_timers || []).map(t => [t.zone_id, t]));
  owAlarmTriggers = new Map((data.triggers || []).map(t => [t.alarm_id, t]));
  owAlarmNotWatched = data.not_watched || {};
  applyGuests(data);
  owAlarmNotices = new Map((data.notices || []).map(n => [n.alarm_id, n]));
  // Count down once a second only while there is something to count.
  const counting = owAlarmTimers.size || owZoneTimers.size || alarmsCounting().length;
  if (counting && !owAlarmTicker) owAlarmTicker = setInterval(updateAlarmCountdowns, 1000);
  if (!counting && owAlarmTicker) { clearInterval(owAlarmTicker); owAlarmTicker = null; }
  renderAlarmRows();
  // The zone pop-up shows a zone's timer: redraw that part only when the timers changed.
  if (JSON.stringify([...owZoneTimers]) !== zoneTimersBefore && typeof refreshZonePopupIfOpen === "function") refreshZonePopupIfOpen();
  updateAlarmCountdowns();
}

const alarmsCounting = () => [...owAlarmTriggers.values()].filter(t => t.state !== "triggered" && t.ends_at);

async function pollAlarmTimers() {
  if (document.hidden) return;
  owAlarmLastPoll = Date.now();
  try {
    const r = await fetch(apiPath("ow/alarms/timers"), { cache: "no-store" });
    if (r.ok) applyAlarmTimers(await r.json());
  } catch {}
}

// Starting a timer disarms the zone and "Arm now" arms it: show that at once, as the Arm and Disarm buttons do.
async function sendZoneTimer(zoneId, action, minutes) {
  const ok = await postAlarmChange("ow/zones/timer", { zone_id: zoneId, action, minutes }, "Zone timer not changed");
  const zone = ok && action !== "stay" && zones.find(z => z.id === zoneId);
  if (!zone) return;
  const id = `switch.overwatch_zone_${zoneSlug(zone)}`;
  haStates[id] = { ...(haStates[id] || {}), state: action === "add" ? "off" : "on" };
  if (typeof refreshZonePopupIfOpen === "function") refreshZonePopupIfOpen();
}
const sendAlarmTimer = (alarmId, action, minutes) =>
  postAlarmChange("ow/alarms/timer", { alarm_id: alarmId, action, minutes }, "Alarm timer not changed");
const sendAlarmLevel = (alarmId, level) =>
  postAlarmChange("ow/alarms/level", { alarm_id: alarmId, level }, "Alarm not changed");
const dismissAlarmNotice = alarmId =>
  postAlarmChange("ow/alarms/notice/dismiss", { alarm_id: alarmId }, "Not dismissed");

// Resolves to whether it was done; closing the PIN keypad means it was not.
async function postAlarmChange(path, body, failed) {
  let problem = "", done = false;
  try {
    const res = await owPostWithPin(path, body);
    done = res.ok;
    if (res.ok) applyAlarmTimers(res.data);
    else if (!res.cancelled) problem = res.data.error || `error ${res.status}`;
  } catch (e) { problem = e.message; }
  if (problem) showToast(`${failed}: ${problem}`, "error");
  return done;
}

function alarmTimeLeft(timer) {
  const s = Math.max(0, Math.ceil((Date.parse(timer.ends_at) - Date.now() - owAlarmClockOffset) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  const pad = n => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

// What an alarm that is Disarmed for now waits for, in sight also when its timer buttons are not (D-147): an open door, or the time.
const ALARM_DOOR_ICON = '<svg aria-hidden="true" width="34" height="34" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3 5 5v15H2v2h11V3zm-2 11a1 1 0 1 1 0-2 1 1 0 0 1 0 2zM14 5v2h3v15h5v-2h-3V5z"/></svg>';
function alarmWaitHtml(alarm, timer) {
  if (timer?.kind !== "disarm") return "";
  return timer.waiting
    ? `<div class="ow-alarm-wait door">${ALARM_DOOR_ICON}<div><b>${escapeHtml(timer.waiting_open)}</b><span>Arms <strong>${timer.waiting_min} min</strong> after ${escapeHtml(timer.waiting_then)}</span></div></div>`
    : `<div class="ow-alarm-wait"><div><span>Disarmed, arms again in</span></div><b class="time" data-alarm-left="${escapeHtml(alarm.id)}">${alarmTimeLeft(timer)}</b></div>`;
}

const ALARM_REASONS = { person: "Person", animal: "Animal", motion: "Motion", door: "Door open", window: "Window open", vehicle: "Vehicle", smoke: "Smoke", gas: "Gas", sound: "Sound" };

// "Last triggered 4:44 PM: Person in Front Yard", until someone dismisses it.
function alarmNoticeHtml(notice, lock) {
  const at = new Date(notice.at);
  const today = at.toDateString() === new Date().toDateString();
  const when = at.toLocaleString([], { ...(today ? {} : { weekday: "short", day: "numeric", month: "short" }), hour: "numeric", minute: "2-digit" });
  const why = [...new Set(notice.reasons.map(r => `${ALARM_REASONS[r.type] || "Detection"} in ${r.zone}`))].join(", ");
  return `
    <div class="ow-alarm-notice">
      <span>Last triggered ${escapeHtml(when)}${notice.count > 1 ? ` (${notice.count} times)` : ""}<br>${escapeHtml(why)}</span>
      <button type="button" data-alarm-act="dismiss" ${lock}>Acknowledge</button>
    </div>`;
}

function alarmTimerSteps(alarm) {
  const own = (alarm.timer_steps || []).map(Number).filter(n => n > 0);
  return own.length ? own : ALARM_TIMER_STEPS;
}

function alarmStepLabel(min) {
  return min >= 60 && min % 60 === 0 ? `+${min / 60} h` : `+${min} min`;
}

// An alarm's zones by group, each with its own toggle. A zone switched here changes every alarm it is in (D-038).
function alarmZonesHtml(alarm, zoneIds, lock) {
  const byName = (a, b) => (a.name || a.id).localeCompare(b.name || b.id);
  const own = zones.filter(z => zoneIds.includes(z.id)).sort(byName);
  if (!own.length) return `<div class="ow-alarm-zones"><div class="ow-area-title">No zones in this alarm</div></div>`;
  const grouped = new Set(groups.flatMap(g => g.zone_ids || []));
  const parts = [...groups].sort(byName)
    .map(g => ({ name: g.name || g.id, zones: own.filter(z => (g.zone_ids || []).includes(z.id)) }))
    .concat({ name: "Ungrouped", zones: own.filter(z => !grouped.has(z.id)) })
    .filter(p => p.zones.length);
  const row = z => {
    const armed = zoneIsArmed(z), st = getZoneState(z);
    const label = st === "triggered" ? "Detecting" : st === "fault" ? "Fault" : armed ? "On" : "Off";
    const colour = { Detecting: ZONE_DETECTING[zoneDetectingLevel(z)].text, Fault: "#ff9f0a", On: "#7cc0ff", Off: "#c3c7cc" }[label];
    const name = escapeHtml(z.name || z.id);
    return `
      <div class="ow-alarm-zone">
        <span class="zone-list-dot${st === "triggered" ? " flashing" : ""}" style="background:${colour};flex-shrink:0;"></span>
        <span class="ow-alarm-zone-name">${name}</span>
        <span class="ow-alarm-state" style="color:${colour}">${label}${!armed && owZoneTimers.has(z.id) ? `, on again in <span data-zone-left="${escapeHtml(z.id)}">${alarmTimeLeft(owZoneTimers.get(z.id))}</span>` : ""}</span>
        <label class="zone-toggle-switch ow-onoff" style="flex-shrink:0;${lock ? "opacity:0.4;" : ""}">
          <input type="checkbox" data-alarm-zone="${escapeHtml(z.id)}" aria-label="${name} on" ${armed ? "checked" : ""} ${lock}>
          <span class="zone-toggle-track"></span>
        </label>
      </div>`;
  };
  return `<div class="ow-alarm-zones">${parts.map(p =>
    (parts.length > 1 ? `<div class="ow-area-title">${escapeHtml(p.name)}</div>` : "") + p.zones.map(row).join("")).join("")}</div>`;
}

// "1 zone off: Garage", for a Partial alarm.
function owZonesOffText(eff) {
  const names = eff.selectedZoneIds.filter(id => !eff.activeZoneIds.includes(id)).map(id => zones.find(z => z.id === id)?.name || id);
  return `${names.length} zone${names.length === 1 ? "" : "s"} off: ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`;
}

// The three levels of an alarm (D-106). on: how many of its zones are on.
function alarmLevelsHtml(eff, on, lock) {
  const now = eff.state !== "disarmed" ? "armed" : on ? "zones_on" : "zones_off";
  const button = (level, word, zonesOn) => `<button type="button" class="${level === "armed" ? "armed" : "disarmed"}" data-alarm-act="level" data-level="${level}" aria-pressed="${now === level}" ${lock}>${word}<span class="${zonesOn ? "on" : "off"}">zones ${zonesOn ? "on" : "off"}</span></button>`;
  return `<div class="ow-alarm-levels">${button("armed", "Armed", true)}${button("zones_on", "Disarmed", true)}${button("zones_off", "Disarmed", false)}</div>`;
}

const ALARM_ROW_COLOURS = { armed: "#ff6b61", partial: "#ff9f0a", disarmed: "#32d74b", arming: "#ff9f0a", pending: "#ff9f0a", triggered: "#ff6b61" };

// With inPopup the row is for the zone pop-up: its name opens the timer, and its zones and last
// trigger are left to the status overlay.
function alarmRowHtml(alarm, inPopup) {
  const eff = window.OW_Alarms.getAlarmEffectiveState(alarm);
  const timer = owAlarmTimers.get(alarm.id);
  const off = eff.state === "disarmed";
  const trigger = off ? null : owAlarmTriggers.get(alarm.id);
  const notice = owAlarmNotices.get(alarm.id);
  const notWatched = off ? [] : owAlarmNotWatched[alarm.id] || [];
  const state = trigger?.state || eff.state;
  const colour = ALARM_ROW_COLOURS[state];
  const label = { armed: "Armed", partial: "Partial", disarmed: "Disarmed", arming: "Arming", pending: "Pending", triggered: "Triggered" }[state];
  const id = escapeHtml(alarm.id), name = escapeHtml(alarm.name || alarm.id);
  const lock = canArmDisarm() ? "" : "disabled";
  const open = (inPopup ? owZonePopupAlarmOpen : owAlarmOpen).has(alarm.id);
  const zonesOpen = !inPopup && owAlarmZonesOpen.has(alarm.id);
  const total = eff.selectedZoneIds.length;
  const zonesOn = zones.filter(z => eff.selectedZoneIds.includes(z.id) && zoneIsArmed(z)).length;
  const levels = alarmLevelsHtml(eff, zonesOn, lock);
  const detail = trigger?.state === "arming"
    ? `Armed in <span data-alarm-goes-off="${id}">${alarmTimeLeft(trigger)}</span>`
    : trigger?.state === "pending"
    ? `Triggered in <span data-alarm-goes-off="${id}">${alarmTimeLeft(trigger)}</span>: ${escapeHtml(trigger.zones.join(", "))}`
    : trigger ? escapeHtml(trigger.zones.join(", "))
    : timer && timer.kind !== "disarm"
    ? `Arms in <span data-alarm-left="${id}">${alarmTimeLeft(timer)}</span>`
    : eff.state === "partial" ? escapeHtml(owZonesOffText(eff))
    : `${off && zonesOn && zonesOn < total ? `${zonesOn} of ` : ""}${total} zone${total === 1 ? "" : "s"}${off && total ? zonesOn ? " on" : " off" : ""}`;
  const panel = !open ? "" : `
    ${inPopup ? levels : ""}<div class="ow-alarm-timer">
      ${timer?.kind === "disarm" ? "" : timer
        ? `<div class="ow-alarm-running">Arms in<b data-alarm-left="${id}">${alarmTimeLeft(timer)}</b></div>`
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
        <span class="zone-list-dot${trigger ? " flashing" : ""}" style="background:${colour};flex-shrink:0;"></span>
        <button type="button" class="ow-alarm-name" ${inPopup
          ? `data-alarm-act="open" aria-expanded="${open}" title="Timer"`
          : `data-alarm-act="zones" aria-expanded="${zonesOpen}" title="Show the zones"`}>
          <span>${name}<small>${detail}</small></span>
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
        </button>
        <span class="ow-alarm-state" style="color:${colour}">${label}</span>
        <button type="button" class="ow-alarm-clock${timer ? " on" : ""}" data-alarm-act="open" aria-expanded="${open}" aria-label="Timer for ${name}">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/></svg>
        </button>
        ${inPopup
          ? `<button type="button" class="ow-alarm-switch" data-alarm-act="${off ? "arm" : "disarm"}" aria-label="${off ? "Arm" : "Disarm"} ${name}" ${lock}>${off ? "Arm" : "Disarm"}</button>`
          : `<label class="zone-toggle-switch" style="flex-shrink:0;${lock ? "opacity:0.4;" : ""}">
          <input type="checkbox" data-alarm-toggle aria-label="Arm ${name}" ${off ? "" : "checked"} ${lock}>
          <span class="zone-toggle-track"></span>
        </label>`}
      </div>${notWatched.length ? `<div class="ow-alarm-notice open"><span>Not watched until closed: ${escapeHtml(notWatched.map(d => `${d.name} (${d.zone})`).join(", "))}</span></div>` : ""}${notice && !trigger && !inPopup ? alarmNoticeHtml(notice, lock) : ""}${trigger ? "" : alarmWaitHtml(alarm, timer)}${panel}${zonesOpen ? levels + alarmAutoHtml(alarm.id) + alarmZonesHtml(alarm, eff.selectedZoneIds, lock) : ""}
    </div>`;
}

// Draws the rows again only when something other than the countdown changed.
function renderAlarmRows() {
  if (!window.OW_Alarms) return;
  drawAlarmRows(document.getElementById("statusDdAlarms"), () => owAlarmList.map(a => alarmRowHtml(a, false)).join(""));
  const popup = document.getElementById("zpAlarms");
  drawAlarmRows(popup, () => {
    const zone = zones.find(z => z.id === popup.dataset.zoneId);
    const covering = owAlarmList.map(alarm => ({ alarm, eff: window.OW_Alarms.getAlarmEffectiveState(alarm) }))
      .filter(c => c.eff.selectedZoneIds.includes(popup.dataset.zoneId))
      .map(c => ({ alarm: c.alarm, armed: c.eff.state !== "disarmed" }));
    if (!zone || !covering.length) return "";
    return `<h2>If a person walks in now</h2><p class="ow-zone-outlook">${escapeHtml(zoneOutlook(zone.id, zoneIsArmed(zone), covering))}</p>
      <h2>Alarms covering this zone</h2>${covering.map(c => alarmRowHtml(c.alarm, true)).join("")}`;
  });
}

function drawAlarmRows(host, build) {
  if (!host) return;
  const html = build();
  const key = html.replace(/(data-alarm-(?:left|goes-off)="[^"]*">)[^<]*/g, "$1");
  if (host._owKey === key) return;
  host._owKey = key;
  host.innerHTML = html;
}

function updateAlarmCountdowns() {
  document.querySelectorAll("[data-alarm-left]").forEach(el => {
    const timer = owAlarmTimers.get(el.dataset.alarmLeft);
    if (timer) el.textContent = alarmTimeLeft(timer);
  });
  document.querySelectorAll("[data-zone-left]").forEach(el => {
    const timer = owZoneTimers.get(el.dataset.zoneLeft);
    if (timer) el.textContent = alarmTimeLeft(timer);
  });
  document.querySelectorAll("[data-alarm-goes-off]").forEach(el => {
    const t = owAlarmTriggers.get(el.dataset.alarmGoesOff);
    if (t?.ends_at) el.textContent = alarmTimeLeft(t);
  });
  // In the bar at the top: a Pending alarm, or else the next timer to end.
  const bar = document.getElementById("statusBar");
  if (!bar) return;
  let el = document.getElementById("statusTimer");
  const soonest = list => list.sort((a, b) => Date.parse(a.ends_at) - Date.parse(b.ends_at))[0];
  const counting = alarmsCounting();
  const pending = soonest(counting.filter(t => t.state === "pending")) || soonest(counting);
  const timers = [...owAlarmTimers.values()];
  const next = pending || soonest(timers.filter(t => !t.waiting)) || timers[0];
  if (!next) { el?.remove(); return; }
  if (!el) {
    el = document.createElement("span");
    el.id = "statusTimer";
    document.getElementById("statusText")?.after(el);
  }
  const alarm = owAlarmList.find(a => a.id === next.alarm_id);
  const more = !pending && owAlarmTimers.size > 1 ? ` +${owAlarmTimers.size - 1}` : "";
  el.classList.toggle("pending", pending?.state === "pending");
  el.textContent = !pending && next.waiting ? `${alarm?.name || "Alarm"} is Disarmed until ${next.waiting}${more}` : `${alarm?.name || "Alarm"} ${pending?.state === "pending" ? "is triggered" : pending ? "is Armed" : "arms"} in ${alarmTimeLeft(next)}${more}`;
}

async function toggleAlarmRow(alarm, box) {
  if (!box.checked) { if (!await disarmAlarm(alarm)) return; }
  else {
    box.checked = false; // on only once it really is armed
    if (!await armAlarmChecked(alarm)) return;
  }
  document.querySelectorAll("#statusDdAlarms, #zpAlarms").forEach(host => { host._owKey = null; });
  setTimeout(renderAlarmRows, 300);
  setTimeout(pollAlarmTimers, 800); // arming or disarming by hand ends a timer
}

async function chooseAlarmLevel(alarm, level) {
  if (level === "armed") {
    if (window.OW_Alarms.getAlarmEffectiveState(alarm).state !== "armed") toggleAlarmRow(alarm, { checked: true });
    return;
  }
  setDisarmedLevel(alarm, level);
}

// level: "zones_on" or "zones_off". Resolves to whether it was done.
async function setDisarmedLevel(alarm, level) {
  if (!await sendAlarmLevel(alarm.id, level)) return false;
  // Show it at once, as the switches do; Home Assistant reports the same a moment later.
  const eff = window.OW_Alarms.getAlarmEffectiveState(alarm);
  const show = (id, on) => { haStates[id] = { ...(haStates[id] || {}), state: on ? "on" : "off" }; };
  show(alarmSwitchOf(alarm), false);
  zones.filter(z => eff.selectedZoneIds.includes(z.id)).forEach(z => show(`switch.overwatch_zone_${zoneSlug(z)}`, level === "zones_on"));
  renderAlarmRows();
  if (typeof refreshZonePopupIfOpen === "function") refreshZonePopupIfOpen();
  return true;
}

// The dropdown rebuilds its body on opening; this fills in the alarms part and handles its buttons.
function mountAlarmRows() {
  bindAlarmRows(document.getElementById("statusDdAlarms"), owAlarmOpen);
  mountGuests();
  loadAlarmRows();
  pollAlarmTimers();
}

// The zone pop-up calls this each time it draws itself.
function mountZonePopupAlarms() {
  bindAlarmRows(document.getElementById("zpAlarms"), owZonePopupAlarmOpen);
}

function bindAlarmRows(host, timersOpen) {
  if (!host) return;
  host.addEventListener("click", e => {
    const btn = e.target.closest("[data-alarm-act]");
    if (!btn) return;
    const id = btn.closest("[data-alarm-id]").dataset.alarmId;
    if (btn.dataset.alarmAct === "open") {
      if (!timersOpen.delete(id)) timersOpen.add(id);
      renderAlarmRows();
    } else if (btn.dataset.alarmAct === "zones") {
      if (!owAlarmZonesOpen.delete(id)) owAlarmZonesOpen.add(id);
      renderAlarmRows();
    } else if (btn.dataset.alarmAct === "dismiss") {
      if (canArmDisarm()) dismissAlarmNotice(id);
    } else if (["arm", "disarm"].includes(btn.dataset.alarmAct)) {
      const alarm = owAlarmList.find(a => a.id === id);
      if (alarm && canArmDisarm()) toggleAlarmRow(alarm, { checked: btn.dataset.alarmAct === "arm" });
    } else if (btn.dataset.alarmAct === "level") {
      const alarm = owAlarmList.find(a => a.id === id);
      if (alarm && canArmDisarm()) chooseAlarmLevel(alarm, btn.dataset.level);
    } else if (canArmDisarm()) {
      sendAlarmTimer(id, btn.dataset.alarmAct, Number(btn.dataset.min) || undefined);
    }
  });
  host.addEventListener("change", e => {
    if (!canArmDisarm()) return;
    if (e.target.dataset.alarmZone) setZoneEnabled(e.target.dataset.alarmZone, e.target.checked);
    if (!e.target.matches("[data-alarm-toggle]")) return;
    const id = e.target.closest("[data-alarm-id]").dataset.alarmId;
    const alarm = owAlarmList.find(a => a.id === id);
    if (alarm) toggleAlarmRow(alarm, e.target);
  });
  renderAlarmRows();
}

loadAlarmRows();
pollAlarmTimers();
setInterval(() => {
  // A leaving or entry delay is short, so alarms that have one are followed more closely.
  const quick = owAlarmList.some(a => a.entry_delay_s > 0 || a.leaving_delay_s > 0);
  if (quick || Date.now() - owAlarmLastPoll >= ALARM_TIMER_POLL_MS - 100) pollAlarmTimers();
  // An alarm changed on another screen: a wall panel is never reloaded, and its zone colours follow the alarms.
  if (!document.hidden && Date.now() - owAlarmListAt >= (owAlarmListKnown ? ALARM_LIST_RELOAD_MS : ALARM_TIMER_POLL_MS)) { owAlarmListAt = Date.now(); loadAlarmRows(); }
}, ALARM_QUICK_POLL_MS);
