/* HA Overwatch server: what the buttons on a phone notification do (D-053). The phone app tells HA, HA tells us
 * (ha-listener.js). Buttons are made in notify-message.js. Names shared with other parts are on S (see README.md). */
const S = require("./shared");
const { alarmName, readButton } = require("./notify-message");

S.NOTIFY_BUTTON_EVENT = "mobile_app_notification_action";   // the HA phone apps fire this
S.onNotifyButton = (data, context) => { press(data, context).catch(e => console.error("[HA-Overwatch] Notification button failed:", e)); };
S.buttonsNeedingPin = buttonsNeedingPin;
S.zonesAndAlarmsOf = zonesAndAlarmsOf;

const zoneSwitch = z => S.zoneSwitchEntityIds(z)[0];
const alarmSwitch = a => S.alarmSwitchEntityIds(a)[0];
const stateOf = id => S.serverHaStates[id]?.state;
const names = list => list.map(x => x.name || x.id).join(", ");
const zonesOf = alarm => S.alarmSelectedZones(alarm, S.loadZones(), S.loadGroups(), S.loadFloors());

// A phone cannot be asked for an Overwatch PIN, so whatever needs one is refused (D-048).
async function needsPin(entities, extend) {
  try { await S.pinForDisarm({ role: "phone", ip: "" }, entities, null, extend); return false; }
  catch (e) { if (e.pin) return true; throw e; }
}
async function buttonsNeedingPin(zoneIds, alarmIds) {
  const zones = S.loadZones().filter(z => zoneIds.includes(z.id)), alarms = S.loadAlarms().filter(a => alarmIds.includes(a.id));
  const blocked = new Set();
  if (await needsPin(zones.map(zoneSwitch))) blocked.add("disarm_zone");
  if (await needsPin(alarms.map(alarmSwitch))) blocked.add("disarm_alarm").add("pause");
  return blocked;
}

// The person signed in to HA on the phone.
function personOf(context) {
  const person = Object.values(S.serverHaStates).find(s => s?.entity_id?.startsWith("person.") && context?.user_id && s.attributes?.user_id === context.user_id);
  return person?.attributes.friendly_name || "a phone";
}

async function press(data, context) {
  const b = readButton(data.action, Date.now());
  if (!b) return;   // another automation's button
  const by = personOf(context);
  const because = fn => S.whoChanged.during({ by: `by ${by} from a phone notification`, sure: true }, fn);
  const say = (text, failed, keep) => S.replyToNotification(b.at, text, { failed, keep });
  if (b.kind === "test") return say("The button works. This was only a test, so nothing was changed.");
  if (b.expired) return say("This notification is too old, so nothing was changed. Open Overwatch instead.", true);

  if (b.kind === "silence") {
    const sirens = sirensFor(b.ids);
    if (!sirens.length) return say("No sirens are set up for this, so nothing was changed.", true);
    S.alarmSirens?.quiet(sirens);
    S.turnOffEntities(sirens);
    return say(`Sirens silenced by ${by}. The alarm is still Armed.`, false, other => other !== data.action);
  }

  const alarms = S.loadAlarms().filter(a => b.ids.includes(a.id)), zones = S.loadZones().filter(z => b.ids.includes(z.id));
  const isZone = b.kind === "disarm_zone", chosen = isZone ? zones : alarms;
  if (!["disarm_zone", "disarm_alarm", "pause"].includes(b.kind) || !chosen.length) return say("That no longer exists, so nothing was changed.", true);
  const entities = chosen.map(b.kind === "disarm_zone" ? zoneSwitch : alarmSwitch);
  if (!S.haListenerConnected || !S.setOverwatchSwitches) return say("Overwatch is not connected to Home Assistant. Nothing was changed.", true);
  // Armed again since: that was a newer instruction than this notification.
  if (entities.some(id => stateOf(id) === "on" && Date.parse(S.serverHaStates[id].last_changed) > b.at)) return say(`${names(chosen)} ${isZone ? "was turned on" : "was armed"} after this notification, so nothing was changed. Open Overwatch instead.`, true);
  const running = b.kind === "pause" && alarms.some(a => S.alarmTimers.get(a.id));
  if (await needsPin(entities, running)) return say(`${names(chosen)} needs a PIN for that. Open Overwatch instead.`, true);

  if (b.kind === "pause") {
    const minutes = Math.min(Math.max(b.minutes || 30, 1), 1440);
    const able = alarms.filter(a => stateOf(alarmSwitch(a)) === "on" || S.alarmTimers.get(a.id)?.kind === "disarm");
    if (!able.length) return say(`${names(alarms)} was already Disarmed.`);
    because(() => able.forEach(a => S.alarmTimers.pause(a.id, minutes, by)));
    return say(`${able.map(alarmName).join(", ")} disarmed for ${minutes} min by ${by}. It arms again by itself.`);
  }
  const armed = entities.filter(id => stateOf(id) !== "off");
  if (!armed.length) return say(`${names(chosen)} was already ${isZone ? "off" : "Disarmed"}.`);
  because(() => {
    // An alarm that leaves its zones on when it is disarmed (D-131). If Home Assistant has not reported all of them, it is disarmed the plain way.
    const left = isZone ? [] : alarms.filter(a => a.disarm_to === "zones_on" && armed.includes(alarmSwitch(a)) && S.alarmRules?.setLevel(alarmSwitch(a), "zones_on", true)).map(alarmSwitch);
    const rest = armed.filter(id => !left.includes(id));
    if (rest.length) S.setOverwatchSwitches(rest, false);
  });
  return say(`${b.kind === "disarm_zone" ? names(zones) : alarms.map(alarmName).join(", ")} ${isZone ? "turned off" : "disarmed"} by ${by}.`);
}

// "a:<alarm id>" is an alarm's sirens. "z:<zone id>" is the zone's own, and those of alarms on that cover it.
function sirensFor(ids) {
  const chosen = (kind, all) => all.filter(x => ids.includes(`${kind}:${x.id}`));
  const zones = chosen("z", S.loadZones()), alarms = new Map(chosen("a", S.loadAlarms()).map(a => [a.id, a]));
  zones.forEach(z => alarmsCovering([z]).forEach(a => alarms.set(a.id, a)));
  return [...new Set([...zones.flatMap(z => z.sirens || []), ...[...alarms.values()].flatMap(a => S.alarmSirenList(a).map(s => s.id))])];
}

const alarmsCovering = zones => S.loadAlarms().filter(a => stateOf(alarmSwitch(a)) === "on" && zonesOf(a).some(z => zones.some(x => x.id === z.id)));

// Which zones and alarms (that are on) an automation's trigger is about: a zone, group, floor or alarm sensor, or a device in a zone.
function zonesAndAlarmsOf(entity) {
  const slug = x => S.nameSlug(x.name) || x.id;
  const all = S.loadZones(), detecting = S.buildTriggeredSnapshot(), lit = zones => zones.filter(z => detecting[slug(z)]);
  const alarm = S.loadAlarms().find(a => [alarmSwitch(a), `alarm_control_panel.overwatch_alarm_${slug(a)}`].includes(entity) || entity.startsWith(`binary_sensor.overwatch_alarm_${slug(a)}_triggered`) || entity === `sensor.overwatch_alarm_${slug(a)}`);
  if (alarm) return { zones: lit(zonesOf(alarm)), alarms: stateOf(alarmSwitch(alarm)) === "on" ? [alarm] : [] };
  const group = S.loadGroups().find(g => entity === `binary_sensor.overwatch_zone_group_${slug(g)}_triggered`);
  const zones = group ? lit(all.filter(z => (group.zone_ids || []).includes(z.id)))
    : entity === "binary_sensor.overwatch_zone_master_triggered" ? lit(all)
    : all.filter(z => entity === `binary_sensor.overwatch_zone_${slug(z)}_triggered` || S.zoneSwitchEntityIds(z).includes(entity) || (z.sensors || []).includes(entity));
  return { zones: zones.map(z => ({ ...z, name: z.name || z.id })), alarms: alarmsCovering(zones) };
}
