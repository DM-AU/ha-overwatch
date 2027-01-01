/* HA Overwatch server: what a phone notification says and offers (D-053), for alarms and for the Automation Editor.
 * No I/O, so scripts/test-notifications.js can run it without HA. */

const MAX_BUTTONS = 3;                     // Android shows three; an iPhone would take more
const BUTTON_MS = 30 * 60 * 1000;          // a button on an older notification does nothing
const BUTTONS = ["disarm_zone", "pause", "disarm_alarm", "silence"];
const REASONS = { person: "Person", animal: "Animal", motion: "Motion", door: "Door open", window: "Window open", vehicle: "Vehicle", smoke: "Smoke", gas: "Gas", sound: "Sound" };

// Settings as saved with an alarm (`alert`) or an automation's notify action (`phone`), made safe to use.
function cleanOptions(o) {
  const minutes = Math.round(Number(o?.minutes));
  return {
    targets: [...new Set((Array.isArray(o?.targets) ? o.targets : []).map(String).filter(t => /^notify\.[a-z0-9_]+$/.test(t)))],
    critical: o?.critical === true,
    picture: o?.picture !== false,
    buttons: BUTTONS.filter(b => (Array.isArray(o?.buttons) ? o.buttons : []).includes(b)).slice(0, MAX_BUTTONS),
    minutes: minutes >= 1 && minutes <= 1440 ? minutes : 30,
  };
}

const list = (items, max) => items.slice(0, max).join(", ") + (items.length > max ? ` and ${items.length - max} more` : "");
const alarmName = alarm => (/\balarm$/i.test(alarm.name || "") ? alarm.name : `${alarm.name || alarm.id} alarm`);

// "Front Yard alarm" / "Person in Front Yard at 9:14 PM. Porch camera person detected"
function alarmText({ alarms, zones }, time) {
  const all = zones.flatMap(z => z.matches.map(m => ({ ...m, zone: z.zone_name })));
  const matches = [...all.filter(m => m.type === "person"), ...all.filter(m => m.type !== "person")];   // a person matters most
  const why = [...new Set(matches.map(m => `${REASONS[m.type] || "Detection"} in ${m.zone}`))];
  const devices = [...new Set(matches.map(m => m.name || m.entity_id))];
  return { title: list(alarms.map(alarmName), 3), message: `${list(why, 3)} at ${time}. ${list(devices, 2)}` };
}

// A button carries everything needed to act on it, so it works after the add-on restarts. `at` is when the alert was sent.
const buttonId = (kind, ids, at, minutes) => ["OW", kind, ids.join(","), at, ...(minutes ? [minutes] : [])].join("|");
function readButton(action, now) {
  const [mark, kind, ids, at, minutes] = String(action || "").split("|");
  if (mark !== "OW") return null;
  const age = now - Number(at);
  return { kind, ids: (ids || "").split(",").filter(Boolean), at: Number(at), minutes: Number(minutes) || null, expired: !(age >= -60000 && age <= BUTTON_MS) };
}

/* The buttons to show. zones: [{ id, name }], alarms: [{ id, name }] that are on, blocked: Set of button kinds that would get
 * around a PIN. Everything that changes the alarm needs the phone unlocked. */
function makeButtons({ options, zones, alarms, at, blocked = new Set(), test = false }) {
  const zoneIds = zones.map(z => z.id), alarmIds = alarms.map(a => a.id);
  const all = {
    disarm_zone: zones.length && { title: zones.length === 1 ? `Turn off ${zones[0].name}${/\bzone$/i.test(zones[0].name) ? "" : " zone"}` : `Turn off these ${zones.length} zones`, id: ["disarm_zone", zoneIds, at] },
    pause: alarms.length && { title: `Disarm alarm for ${options.minutes} min`, id: ["pause", alarmIds, at, options.minutes] },
    disarm_alarm: alarms.length && { title: alarms.length === 1 ? `Disarm ${alarmName(alarms[0])}` : `Disarm these ${alarms.length} alarms`, id: ["disarm_alarm", alarmIds, at] },
    silence: (zones.length || alarms.length) && { title: "Silence sirens", id: ["silence", [...alarmIds.map(id => `a:${id}`), ...zoneIds.map(id => `z:${id}`)], at] },
  };
  return options.buttons.filter(kind => all[kind] && !blocked.has(kind))
    .map(kind => ({ action: buttonId(...(test ? ["test", [], at] : all[kind].id)), title: all[kind].title, authenticationRequired: true }));
}

/* Options for the Home Assistant phone apps; each phone ignores what is meant for the other kind.
 * quiet: this replaces a notification with the same tag, without a second sound. On an iPhone, camera is live video once the
 * notification is opened. */
function phoneData({ tag, url, critical, quiet, image, camera, buttons }) {
  const sound = critical ? { name: "default", critical: 1, volume: quiet ? 0 : 1 } : quiet ? "none" : "default";
  return {
    tag, ttl: 0, priority: "high",
    channel: critical ? "alarm_stream" : "Overwatch alerts",
    ...(critical ? {} : { importance: "high" }),
    ...(url ? { url, clickAction: url } : {}),
    ...(quiet ? { alert_once: true } : {}),
    ...(image ? { image } : {}),
    ...(camera ? { entity_id: camera } : {}),
    ...(buttons?.length ? { actions: buttons } : {}),
    push: { "interruption-level": critical ? "critical" : "time-sensitive", sound },
  };
}

/* How an iPhone or iPad shows that Overwatch sent it (D-126): the app shows the title as the sender, with the icon next to it.
 * So the title moves to the first line of the text. Not as a subtitle: app 2026.12 leaves that out next to a sender icon. */
const SENDER = { notification_icon: "mdi:security", notification_icon_color: "#29B1E6", color: "#000000" };
function fromOverwatch({ title, message, data }) {
  return { title: "Overwatch", message: [title, message].filter(Boolean).join("\n"), data: { ...data, ...SENDER } };
}

module.exports = { cleanOptions, alarmName, alarmText, fromOverwatch, makeButtons, readButton, phoneData, BUTTONS, MAX_BUTTONS, BUTTON_MS };
