/* HA Overwatch server: server-side HA state listener, switch cascade, browser WebSocket proxy.
 * Part of server.js, split out in Phase 2. Runs once, in order, when server.js loads.
 * Names shared with other parts are on S (see README.md in this folder). */
const http    = require("http");
const { createHAConnection } = require("../ha-connection");
const { createAlarmRules } = require("./alarm-rules");
const { createAlarmTimers, TICK_MS } = require("./alarm-timers");
const { createZoneTimers } = require("./zone-timers");
const { createAlarmPause } = require("./alarm-pause");
const { createDoorFlicker } = require("./door-flicker");
const { startAlarmAuto } = require("./alarm-auto-run");
const { startGateAccess, doorName, letInDoors } = require("./gate-access-run");
const { alarmsWithSensors } = require("./alarm-sensors");
const { createZoneTriggerPush, createAlarmTriggerPush } = require("./zone-trigger-push");
const { createWhoChanged } = require("./who-changed");
const { createDoorLog, doorEntities } = require("./door-log");
const { jsonFile } = require("./json-file");
const { cleanOptions } = require("./notify-message");
const { splitFrames, textFrame, messageType } = require("./ws-frames");
const S = require("./shared");

S.startHAListener = startHAListener;

const COMMAND_EVENT = "ha_overwatch_command"; // must match EVENT_COMMAND in the integration's const.py
const TIMER_EVENT = "ha_overwatch_timer_command"; // EVENT_TIMER there
const TRIGGERED_EVENT = "ha_overwatch_zones_triggered"; // EVENT_TRIGGERED there
const ALARMS_TRIGGERED_EVENT = "ha_overwatch_alarms_triggered"; // EVENT_ALARMS_TRIGGERED there
const STARTED_EVENT = "ha_overwatch_action_started"; // sent by the automations alarm-responses.js makes
const RUN_EVENTS = { automation_triggered: "automation", script_started: "script" }; // sent by HA itself

/* ─── SERVER-SIDE HA STATE LISTENER ────────────────────────── */
// Keeps a persistent server-to-HA WebSocket connection through the Supervisor
// (supervisor token, so no login warnings in HA). Feeds the /ow/states cache,
// zone triggered state and the server-side switch cascade.

function startHAListener() {
  if (!process.env.SUPERVISOR_TOKEN) return;

  // Connection handling (login, heartbeat, reconnect with backoff) lives in
  // server-modules/ha-connection.js. This function only reacts to messages.
  const haConn = createHAConnection({
    url:   process.env.OW_HA_WS_URL || "ws://supervisor/core/api/websocket", // override only for local testing
    token: process.env.SUPERVISOR_TOKEN,
    nextId: () => S.haMsgId++,
    onReady: send => {
      S.haListenerSend = send; // expose for registry refresh endpoint
      S.haListenerConnected = true;
      S.haListenerReconnectCount++;
      S.appHealth?.connected();
      S.haListenerLastMessageAt = Date.now();
      onHAReady(send);
    },
    onMessage: msg => {
      S.haListenerLastMessageAt = Date.now();
      handleMsg(msg);
    },
    onDisconnect: reason => {
      S.haListenerConnected = false;
      S.haListenerSend = null;
      S.appHealth?.disconnected();
      S.rejectAllHaWsRequests(`HA connection lost (${reason})`);
      console.warn(`[HA-Overwatch] HA listener disconnected (${reason}); reconnecting`);
    },
    onStarting: () => S.appHealth?.haStarting(),
  });

  const triggeredZones = {};  // "zone.id::sensor_id" -> bool, "zone.id" -> bool
  let   cachedZones    = [];  // refreshed every 60s and on auth_ok
  let   sensorToZones  = {};  // entityId -> [zone, ...] for fast lookup
  let   zoneCacheTimer = null; // tracked so we don't stack intervals on reconnect

  // Zone triggers go to the HA integration at once (zone-trigger-push.js, D-049).
  const zoneTriggerPush = createZoneTriggerPush({
    isActive: S.isTriggeredStateValue,
    sourceIds: S.allZoneTriggerSourceIds,
    snapshot: S.buildTriggeredSnapshot,
    send: zones => haConn.send({ type: "fire_event", event_type: TRIGGERED_EVENT, event_data: { zones } }),
  });
  // And alarms, so that an alarm's lights come on as fast as those of a zone (D-132).
  const alarmTriggerPush = createAlarmTriggerPush({
    send: alarms => haConn.send({ type: "fire_event", event_type: ALARMS_TRIGGERED_EVENT, event_data: { alarms } }),
  });
  S.onAlarmsTriggered = alarmTriggerPush.onAlarms;

  function refreshZoneCache() {
    cachedZones   = S.loadZones();
    sensorToZones = {};
    cachedZones.forEach(zone => {
      (zone.sensors || []).forEach(sid => {
        if (!sensorToZones[sid]) sensorToZones[sid] = [];
        sensorToZones[sid].push(zone);
      });
    });
    zoneTriggerPush.refreshSources();
    const sensorCount = Object.keys(sensorToZones).length;
    console.log(`[HA-Overwatch] Zone cache: ${cachedZones.length} zones, ${sensorCount} unique sensors tracked`);
  }

  // Runs after every successful login, including reconnects: HA forgets
  // subscriptions when the socket drops, so subscribe and refetch everything.
  function onHAReady(send) {
    Object.keys(S.serverHaStates).forEach(k => delete S.serverHaStates[k]);
    S.markHaStatesReset();
    S.cameraBackoff.clear();
    zoneTriggerPush.stop();
    alarmTriggerPush.stop();
    refreshZoneCache();
    if (zoneCacheTimer) clearInterval(zoneCacheTimer);
    zoneCacheTimer = setInterval(refreshZoneCache, 60000); // keep cache fresh
    send({ type: "subscribe_events", event_type: "state_changed" });
    // Registry change events: new/changed floors, areas, devices and entities are picked up
    // without restarting the add-on (issue #8).
    S.HA_REGISTRY_EVENTS.forEach(event_type => send({ type: "subscribe_events", event_type }));
    // Sent by the HA integration for every turn_on/turn_off of an alarm, group, floor or master
    // switch, also when the switch already was in that state.
    send({ type: "subscribe_events", event_type: COMMAND_EVENT });
    send({ type: "subscribe_events", event_type: TIMER_EVENT });
    send({ type: "subscribe_events", event_type: "call_service" });   // who opens a gate from Home Assistant (D-145)
    // Buttons pressed on phone notifications, and automations asking for a picture and buttons (D-053).
    send({ type: "subscribe_events", event_type: S.NOTIFY_BUTTON_EVENT });
    send({ type: "subscribe_events", event_type: S.NOTIFY_REQUEST_EVENT });
    send({ type: "subscribe_events", event_type: STARTED_EVENT });
    // Which automation or script is behind a change (D-065).
    Object.keys(RUN_EVENTS).forEach(event_type => send({ type: "subscribe_events", event_type }));
    // Requests sent on a previous socket will never be answered.
    Object.keys(S.haRegistryCallbacks).forEach(k => delete S.haRegistryCallbacks[k]);
    // Fetch all current entity states into cache for /ow/states endpoint
    send({ type: "get_states" });
    learnUsers();
    // Fetch HA registries through the same forced-refresh path used by the Sync button.
    S.refetchHARegistry();
    // Once everything above has arrived.
    setTimeout(() => S.updateAlarmResponseAutomations().catch(e => console.warn("[OW-AlarmResponse] update failed:", e.message)), 60000);
    S.noteAutomationHome();
    S.homeChanged(60000);   // changed while HA was away
  }

  function handleMsg(msg) {
    if (msg.type === "result" && S.settleHaWsRequest(msg)) return;
    // Populate serverHaStates from get_states response
    // Also handle registry responses
    if (msg.type === "result" && Array.isArray(msg.result)) {
      if (S.handleHARegistryResult(msg)) return;
      S.replaceServerHaStatesFromArray(msg.result, "websocket get_states");
      zoneTriggerPush.start();
      alarmTriggerPush.start();
      // Seed triggered zone state from current HA states — catches sensors already on at startup
      // Without this, zones stay un-triggered until the next state_changed event
      let seeded = 0;
      Object.values(S.serverHaStates).forEach(st => {
        if (st.entity_id && st.state) {
          if (sensorToZones[st.entity_id]) {
            onStateChanged(st.entity_id, st.state);
            seeded++;
          }
        }
      });
      if (seeded > 0) console.log(`[HA-Overwatch] Seeded triggered state for ${seeded} zone sensors`);
      alarmRules.scheduleEvaluate();
      return;
    }
    if (msg.type === "event" && S.HA_REGISTRY_EVENTS.includes(msg.event?.event_type)) {
      S.scheduleHARegistryRefresh(msg.event.event_type);
      return;
    }
    if (msg.type === "event" && RUN_EVENTS[msg.event?.event_type]) {
      S.automationsRan = true;
      who.onRun(RUN_EVENTS[msg.event.event_type], msg.event.data?.name || msg.event.data?.entity_id, msg.event.context);
      return;
    }
    if (msg.type === "event" && msg.event?.event_type === "call_service") {
      gateAccess.onCall(msg.event.data || {}, msg.event.context);
      return;
    }
    if (msg.type === "event" && msg.event?.event_type === COMMAND_EVENT) {
      who.during(who.sourceOf(msg.event.context), () => onSwitchCommand(String(msg.event.data?.entity_id || ""), msg.event.data?.on === true, byPerson(msg.event.context)));
      return;
    }
    if (msg.type === "event" && msg.event?.event_type === TIMER_EVENT) {
      who.during(who.sourceOf(msg.event.context), () => onTimerCommand(msg.event.data || {}, byPerson(msg.event.context)));
      return;
    }
    if (msg.type === "event" && msg.event?.event_type === S.NOTIFY_BUTTON_EVENT) {
      S.onNotifyButton(msg.event.data || {}, msg.event.context);
      return;
    }
    if (msg.type === "event" && msg.event?.event_type === S.NOTIFY_REQUEST_EVENT) {
      S.onNotifyRequest(msg.event.data || {});
      return;
    }
    if (msg.type === "event" && msg.event?.event_type === STARTED_EVENT) {
      S.noteActionStarted(msg.event.data || {});
      return;
    }
    if (msg.type === "event" && msg.event?.event_type === "state_changed") {
      S.haListenerLastEventAt = Date.now();
      const { entity_id, new_state, old_state } = msg.event.data || {};
      if (!entity_id || !new_state) return;
      const source = entity_id.startsWith("switch.overwatch_") ? who.sourceOf(new_state.context) : null;
      byHand = byPerson(new_state.context);
      noteZoneSwitch(entity_id, new_state.state, source);
      logDoor(entity_id, old_state ? old_state.state : null, new_state);
      // Before the new state is stored, so a door that pauses an alarm does not set it off first.
      const previous = S.serverHaStates[entity_id]?.state, flicker = doorFlicker.onState(entity_id, previous, new_state.state);
      if (!flicker) {
        if (S.isTriggeredStateValue(new_state.state)) S.noteClosedDoors();
        gateAccess.onState(entity_id, new_state, previous);
      }
      alarmPause.onState(entity_id, previous, new_state.state, flicker);
      alarmAuto.onState(entity_id, previous, new_state.state, flicker);
      // Keep full state cache up to date
      S.serverHaStates[entity_id] = new_state;
      S.noteHaStateChange(entity_id);
      zoneTriggerPush.onState(entity_id, previous, new_state.state);
      S.noteDetectionStart(entity_id, previous, new_state);
      const inZone = !!sensorToZones[entity_id]?.length;
      if (inZone) {
        who.noteSensor(entity_id, new_state.context);
        console.log(`[HA-Overwatch] state_changed: ${entity_id} → ${new_state.state} (zone sensor)`);
      }
      onStateChanged(entity_id, new_state.state || "");
      // Cascade switch state changes server-side so /ow/states stays consistent
      // without relying on any browser being connected
      who.during(source, () => cascadeSwitchState(entity_id, new_state.state || "", old_state ? old_state.state : null, byPerson(new_state.context)));
      byHand = false;
      if (alarmAuto.ruledBy(entity_id)) alarmAuto.evaluate();
    }

    // Log a heartbeat every 50 events so we can confirm events are flowing
    if (msg.type === "event") {
      S.haListenerEventCount = (S.haListenerEventCount || 0) + 1;
      if (S.haListenerEventCount === 1) {
        console.log(`[HA-Overwatch] HA listener: first state_changed event received`);
      }
      if (S.haListenerEventCount % 50 === 0) {
        console.log(`[HA-Overwatch] HA listener: ${S.haListenerEventCount} events received`);
      }
    }
  }

  const zoneSwitch = z => `switch.overwatch_zone_${S.nameSlug(z.name) || z.id}`;

  // How alarms and zones change each other (alarm-rules.js, D-038).
  const listAlarms = () => {
    const zones = S.loadZones(), groups = S.loadGroups(), floors = S.loadFloors();
    return S.loadAlarms().map(a => ({
      id: a.id,
      entity: S.alarmSwitchEntityIds(a)[0],
      zones: S.alarmSelectedZones(a, zones, groups, floors).map(zoneSwitch),
      zonesArm: a.zones_arm !== false,
      timerDisarm: a.timer_disarm,
    }));
  };
  const switchState = entityId => {
    const s = String(S.serverHaStates[entityId]?.state || '').toLowerCase();
    return s === 'on' || s === 'off' ? s : null;
  };
  let byHand = false;   // while a change that a person made in Home Assistant or on a dashboard is being dealt with
  const heldFile = jsonFile("alarm_held.json");
  const alarmRules = createAlarmRules({
    listAlarms,
    loadHeld: () => { const saved = heldFile.load(); return Array.isArray(saved) ? saved : []; },
    saveHeld: heldFile.save,
    getState: switchState,
    onHand: zones => alarmAuto.onHand(zones),
    onCommand: (alarm, on, person) => {
      alarmTimers.onCommand(alarm.id);
      // Arming or disarming an alarm is newer than a zone's own timer (#83).
      const covered = new Set(alarm.zones);
      S.zoneTimers?.onCommand(S.loadZones().filter(z => covered.has(zoneSwitch(z))).map(z => z.id));
      S.noteAlarmCommand(alarm.id, on, person);
    },
    write: (entityIds, on) => {
      console.log(`[HA-Overwatch] Alarm rules: ${entityIds.length === 1 ? entityIds[0] : entityIds.length + ' zones'} → ${on ? 'on' : 'off'}`);
      callHASwitch(entityIds, on);
    },
  });
  S.alarmRules = alarmRules;

  const doorFlicker = createDoorFlicker({ isActive: S.isTriggeredStateValue, settled: () => S.scheduleAlarmTriggerCheck() });
  S.doorJustClosed = doorFlicker.justClosed;

  // Alarm timers (alarm-timers.js, D-041).
  const timersFile = jsonFile("alarm_timers.json");
  const alarmTimers = createAlarmTimers({
    findAlarm: id => listAlarms().find(a => a.id === id) || null,
    stateOf: alarm => {
      const on = switchState(alarm.entity), states = alarm.zones.map(switchState);
      if (on === null || states.includes(null)) return null;
      return { on: on === 'on', armedZones: alarm.zones.filter((z, i) => states[i] === 'on'), zoneCount: alarm.zones.length };
    },
    setAlarm: (alarm, on, zones, exact) => alarmRules.set(alarm, on, zones, exact),
    // Disarmed with its zones on, like the level button: its zones then don't arm it or another alarm (D-106).
    disarmTo: (alarm, level) => level === "zones_on" ? alarmRules.setLevel(alarm.entity, "zones_on", false) : alarmRules.set(alarm, false, null),
    doorOpen: id => {
      const state = S.serverHaStates[id]?.state;
      return !state || ["unavailable", "unknown"].includes(state) ? null : S.isTriggeredStateValue(state) || doorFlicker.justClosed(id);
    },
    nameOf: doorName,
    doorsOf: alarm => {
      const a = alarmsWithSensors().find(x => x.id === alarm?.id);
      return a ? [...new Set([...(Number(a.pause?.minutes) > 0 ? a.pause.doors || [] : []), ...letInDoors(a)])] : [];
    },
    moving: alarm => alarmAuto.moving(alarm.id),
    timeUp: alarm => alarmAuto.onTimeUp(alarm.id),
    stillOpen: (alarm, doors) => tellStillOpen(alarm.id, doors),
    connected: () => S.haListenerConnected,
    load: () => { const saved = timersFile.load(); return Array.isArray(saved) ? saved : []; },
    save: timersFile.save,
    log: text => console.log(`[HA-Overwatch] ${text}`),
  });
  S.alarmTimers = alarmTimers;
  // A door left open keeps the alarm Disarmed (D-144): whoever gets its alerts hears that after an hour.
  function tellStillOpen(id, doors) {
    const alarm = S.loadAlarms().find(a => a.id === id), { targets } = cleanOptions(alarm?.alert);
    const names = doors.map(doorName).join(" and "), one = doors.length === 1;
    console.log(`[HA-Overwatch] ${alarm?.name || id} is still Disarmed after an hour: ${names} still open`);
    if (!targets.length) return;
    S.sendPhoneMessage({
      alarms: [], zones: [], options: { targets, critical: false, picture: false, buttons: [], minutes: 30 },
      text: { title: `${alarm.name || id} is still Disarmed`, message: `${names} ${one ? "has" : "have"} been open for an hour. The alarm arms again after ${one ? "it closes" : "they close"}.` },
    }).catch(e => console.error("[HA-Overwatch] Open door message failed:", e.message));
  }
  setInterval(() => who.during({ by: "by the alarm's timer", sure: true }, alarmTimers.tick), TICK_MS);

  // Zone timers: disarm one zone for a while (zone-timers.js, #83, D-066).
  const zoneTimersFile = jsonFile("zone_timers.json");
  const zoneTimers = createZoneTimers({
    findZone: id => { const z = S.loadZones().find(z => z.id === id); return z ? { id: z.id, name: z.name, entity: zoneSwitch(z) } : null; },
    stateOf: switchState,
    setZone: (zone, on) => callHASwitch([zone.entity], on),
    connected: () => S.haListenerConnected,
    load: () => { const saved = zoneTimersFile.load(); return Array.isArray(saved) ? saved : []; },
    save: zoneTimersFile.save,
    log: text => console.log(`[HA-Overwatch] ${text}`),
  });
  S.zoneTimers = zoneTimers;
  setInterval(() => who.during({ by: "by the zone's timer", sure: true }, zoneTimers.tick), TICK_MS);

  // Alarms that change by themselves, and Guests (alarm-auto.js, D-111).
  const alarmAuto = startAlarmAuto({ zoneSwitch, alarmRules, alarmTimers, who: { during: (...args) => who.during(...args) }, stillOpen: tellStillOpen });

  // Pause when someone goes out (alarm-pause.js, D-047).
  const alarmPause = createAlarmPause({
    listAlarms: () => alarmsWithSensors().map(a => ({ id: a.id, pause: a.pause, on: switchState(S.alarmSwitchEntityIds(a)[0]) === 'on' })),
    isActive: S.isTriggeredStateValue,
    isBusy: id => {
      const a = S.recentAlarmTriggeredState().alarms.find(x => x.raw_id === id);
      return !!(a && (a.triggered_armed || a.pending_ends_at || a.arming_ends_at));
    },
    getState: id => S.serverHaStates[id]?.state,
    movementIn: S.movementSensorsIn,
    doorOpened: (id, door) => alarmTimers.join(id, door),
    notPaused: (id, door) => console.log(`[HA-Overwatch] ${door} opened: alarm ${id} is not disarmed, no chosen movement sensor saw anyone in the last minute`),
    pauseFor: (id, minutes, door) => {
      if (alarmAuto.ownsDoor(id, door)) return;
      const name = doorName(door), still = S.loadAlarms().find(a => a.id === id)?.rearm === "quiet";
      alarmAuto.onPassed(id, `${name} opened after movement inside`, door);
      console.log(`[HA-Overwatch] ${name} opened from inside: alarm ${id} is disarmed for ${minutes} min`);
      who.during({ by: `for ${minutes} minute${minutes === 1 ? "" : "s"}, because ${name} opened`, sure: true, entity: door }, () => alarmTimers.pause(id, minutes, `${name} opening`, { [door]: true }, { opening: true, still }));
    },
  });

  // Disarm when someone is let in at a gate or door (gate-access.js, D-145).
  const gateAccess = startGateAccess({ alarmRules, alarmTimers, alarmAuto, who: { during: (...args) => who.during(...args), sourceOf: context => who.sourceOf(context) } });

  // A timer button pressed in Home Assistant (the integration's services).
  function onTimerCommand({ alarm_id, action, minutes, by, at, level, on, until }, person) {
    if (action === "guests") { S.setGuests(on === true, until, by).catch(e => console.warn(`[HA-Overwatch] Guests not changed: ${e.message}`)); return; }
    const alarm = S.loadAlarms().find(a => (S.nameSlug(a.name) || a.id) === alarm_id);
    try {
      if (!alarm) throw new Error("no such alarm");
      if (action === "add") alarmTimers.add(alarm.id, minutes, by, level);
      else if (action === "stop") alarmTimers.stop(alarm.id);
      else if (action === "stay") { alarmTimers.stay(alarm.id); if (person) alarmAuto.onHand(listAlarms().find(a => a.id === alarm.id).zones); }
      else if (action === "level") { if (!alarmRules.setLevel(S.alarmSwitchEntityIds(alarm)[0], level, person)) throw new Error("Home Assistant has not reported all its zones yet"); }
      else if (action === "acknowledge") S.alarmTriggers.dismiss(alarm.id, at);
    } catch (e) { console.warn(`[HA-Overwatch] Timer command for ${alarm_id} refused: ${e.message}`); }
  }

  // HA names the user behind a change; an automation has none. The dashboards arm as the add-on's own user.
  const byPerson = context => !!context?.user_id;

  // The door and lock log (door-log.js, D-074). Which entities count changes only when zones or door pins are saved,
  // so the list is worked out again every 30 s, or after 5 s for an entity not on it (a door just added to a zone),
  // rather than on every state change.
  const doorLog = S.doorLog = createDoorLog(jsonFile("door_log.json"));
  let doorList = null, doorListAt = 0;
  function logDoor(entityId, oldState, newState) {
    const domain = entityId.slice(0, entityId.indexOf("."));
    if (domain !== "binary_sensor" && domain !== "lock" && domain !== "cover") return;
    const age = Date.now() - doorListAt;
    if (!doorList || age > 30000 || (!doorList.has(entityId) && age > 5000)) {
      try { doorList = doorEntities(S.loadZones(), S.loadPins("door_pins"), S.serverHaStates); } catch { doorList = new Map(); }
      doorListAt = Date.now();
    }
    const zones = doorList.get(entityId);
    if (!zones) return;
    const entry = doorLog.record({
      entity_id: entityId, name: newState.attributes?.friendly_name, zones: [...zones],
      old_state: oldState, new_state: newState.state, attributes: newState.attributes,
      source: domain === "binary_sensor" ? null : who.sourceOf(newState.context),
    });
    if (entry) console.log(`[HA-Overwatch] Door log: ${entry.name} ${entry.text}${entry.by ? " " + entry.by : ""}`);
  }

  // Who or what is behind a change, for the incident report (who-changed.js, D-065).
  const who = S.whoChanged = createWhoChanged({
    personOf: userId => Object.values(S.serverHaStates).find(s => s?.entity_id?.startsWith("person.") && s.attributes?.user_id === userId)?.attributes.friendly_name || null,
  });
  function learnUsers() {
    // An add-on may read the names of HA's users; without them, only people with a person entity have a name.
    Promise.all([S.haWsRequest({ type: "config/auth/list" }).catch(() => []), S.haWsRequest({ type: "auth/current_user" }).catch(() => null)])
      .then(([list, own]) => who.setUsers(list, own?.id));
  }

  // Called before the new state is stored, so our own writes and HA's report of them count once.
  function noteZoneSwitch(entityId, state, source) {
    const isZone = entityId.startsWith('switch.overwatch_zone_') && !isZoneScopeSwitch(entityId);
    if (!isZone && !isAlarmSwitch(entityId)) return;
    if (!S.isSwitchFlip(S.serverHaStates[entityId]?.state, state)) return;
    const on = state === 'on';
    if (isZone) {
      who.noteZone(entityId, on, source);
      if (byHand) alarmAuto.onHand([entityId]);
      S.noteZoneFlip(entityId, on);
    } else S.noteAlarmFlip(entityId, on, source || who.followed(listAlarms().find(a => a.entity === entityId)?.zones || [], on));
    S.scheduleAlarmTriggerCheck();   // disarming stops an alarm's sirens, so do not wait for the next poll
  }

  const isAlarmSwitch = id => id.startsWith('switch.overwatch_alarm_');
  const isZoneScopeSwitch = id => id === 'switch.overwatch_zone_master' || /^switch\.overwatch_zone_(group|floor)_/.test(id);

  // A turn_on or turn_off that may not have changed the switch, such as arming a Partial alarm.
  // When the switch did change, its state change arrived just before and has done the work.
  const lastFlip = new Map(); // zone scope switch -> { on, at }
  function onSwitchCommand(entityId, on, person) {
    if (isAlarmSwitch(entityId)) { alarmRules.onAlarmCommand(entityId, on, person); return; }
    if (!isZoneScopeSwitch(entityId)) { alarmRules.onZoneCommand(entityId, on); return; }
    const flip = lastFlip.get(entityId);
    if (flip && flip.on === on && Date.now() - flip.at < 1000) return;
    cascadeSwitchState(entityId, on ? 'on' : 'off', on ? 'off' : 'on');
  }

  // Call a HA switch service via supervisor REST API (fire-and-forget), for one entity or a list
  S.setOverwatchSwitches = callHASwitch;
  function callHASwitch(entityIds, on) {
    if (!process.env.SUPERVISOR_TOKEN) return;
    // Update local cache immediately so next /ow/states poll reflects it
    // Create a stub if entity not yet in cache (e.g. newly created floor entity)
    for (const entityId of [].concat(entityIds)) {
      noteZoneSwitch(entityId, on ? 'on' : 'off', who.current());
      S.serverHaStates[entityId] = {
        ...(S.serverHaStates[entityId] || { entity_id: entityId, attributes: {} }),
        state: on ? 'on' : 'off',
      };
      S.noteHaStateChange(entityId);
    }
    const body = JSON.stringify({ entity_id: entityIds });
    const req = http.request({
      hostname: 'supervisor', port: 80,
      path: `/core/api/services/switch/${on ? 'turn_on' : 'turn_off'}`,
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.SUPERVISOR_TOKEN}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    }, res => res.resume());
    req.on('error', e => console.error(`[HA-Overwatch] callHASwitch error (${entityIds}):`, e.message));
    req.write(body);
    req.end();
  }

  // Cascade switch state changes server-side — mirrors what app.js does in the browser
  // This ensures /ow/states is always consistent regardless of any browser being open
  function cascadeSwitchState(entityId, state, oldState, person) {
    // Only process overwatch switch entities — skip sensors, cameras, etc.
    if (!entityId.startsWith('switch.overwatch_')) return;
    // Any news about a zone or alarm switch: check which alarms are now Armed, Partial or Disarmed.
    if (/^switch\.overwatch_(zone|alarm)_/.test(entityId)) alarmRules.scheduleEvaluate();
    // Cascade only a real flip between on and off. When HA restarts, its
    // switches pass through unavailable/unknown and come back restored; that
    // is not a user action and must not reset every zone and camera (#7).
    if (!S.isSwitchFlip(oldState, state)) return;
    const on = (state || '').toLowerCase() === 'on';

    if (isZoneScopeSwitch(entityId)) lastFlip.set(entityId, { on, at: Date.now() });

    // Alarm → every zone in it, including zones shared with other alarms
    if (isAlarmSwitch(entityId)) {
      alarmRules.onAlarmFlip(entityId, on, person);
      return;
    }

    // Zone master → all groups + zones
    if (entityId === 'switch.overwatch_zone_master') {
      console.log(`[HA-Overwatch] Cascade: zone master → ${on ? 'on' : 'off'}`);
      const allZones  = S.loadZones();
      const allGroups = S.loadGroups();
      allGroups.forEach(g => callHASwitch(`switch.overwatch_zone_group_${S.nameSlug(g.name) || g.id}`, on));
      allZones.forEach(z  => callHASwitch(`switch.overwatch_zone_${S.nameSlug(z.name) || z.id}`, on));
      return;
    }

    // Zone group → member zones
    if (entityId.startsWith('switch.overwatch_zone_group_')) {
      const slug = entityId.replace('switch.overwatch_zone_group_', '');
      const allGroups = S.loadGroups();
      const allZones  = S.loadZones();
      const group = allGroups.find(g => (S.nameSlug(g.name) || g.id) === slug);
      if (group) {
        console.log(`[HA-Overwatch] Cascade: zone group ${slug} → ${on ? 'on' : 'off'}`);
        (group.zone_ids || []).forEach(zid => {
          const z = allZones.find(z => z.id === zid);
          if (z) callHASwitch(`switch.overwatch_zone_${S.nameSlug(z.name) || z.id}`, on);
        });
      }
      return;
    }

    // Camera all → all camera zones + cameras
    if (entityId === 'switch.overwatch_camera_all') {
      console.log(`[HA-Overwatch] Cascade: camera all → ${on ? 'on' : 'off'}`);
      const allZones = S.loadZones();
      allZones.forEach(z => {
        if ((z.cameras || []).length > 0) {
          callHASwitch(`switch.overwatch_camera_zone_${S.nameSlug(z.name) || z.id}`, on);
          (z.cameras || []).forEach(camId => {
            const safe = camId.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_');
            callHASwitch(`switch.overwatch_camera_${safe}`, on);
          });
        }
      });
      return;
    }

    // Camera group → member camera zones + cameras
    if (entityId.startsWith('switch.overwatch_camera_group_')) {
      const slug = entityId.replace('switch.overwatch_camera_group_', '');
      const allGroups = S.loadGroups();
      const allZones  = S.loadZones();
      const group = allGroups.find(g => (S.nameSlug(g.name) || g.id) === slug);
      if (group) {
        console.log(`[HA-Overwatch] Cascade: camera group ${slug} → ${on ? 'on' : 'off'}`);
        (group.zone_ids || []).forEach(zid => {
          const z = allZones.find(z => z.id === zid);
          if (z && (z.cameras || []).length > 0) {
            callHASwitch(`switch.overwatch_camera_zone_${S.nameSlug(z.name) || z.id}`, on);
            (z.cameras || []).forEach(camId => {
              const safe = camId.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_');
              callHASwitch(`switch.overwatch_camera_${safe}`, on);
            });
          }
        });
      }
      return;
    }

    // Camera zone → member cameras
    if (entityId.startsWith('switch.overwatch_camera_zone_')) {
      const slug = entityId.replace('switch.overwatch_camera_zone_', '');
      const allZones = S.loadZones();
      const zone = allZones.find(z => (S.nameSlug(z.name) || z.id) === slug);
      if (zone && (zone.cameras || []).length > 0) {
        console.log(`[HA-Overwatch] Cascade: camera zone ${slug} → ${on ? 'on' : 'off'}`);
        (zone.cameras || []).forEach(camId => {
          const safe = camId.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_');
          callHASwitch(`switch.overwatch_camera_${safe}`, on);
        });
      }
      return;
    }

    // Zone floor → all zones on that floor
    if (entityId.startsWith('switch.overwatch_zone_floor_')) {
      const fid = entityId.replace('switch.overwatch_zone_floor_', '');
      const allZones  = S.loadZones();
      const allFloors = S.loadFloors();
      const isFirstFloor = allFloors.length === 0 || allFloors[0].id === fid;
      // Zones with no floor_id belong to the first floor
      const floorZones = allZones.filter(z => z.floor_id === fid || (!z.floor_id && isFirstFloor));
      console.log(`[HA-Overwatch] Zone floor cascade: fid=${fid}, allZones=${allZones.length}, matched=${floorZones.length}`);
      floorZones.forEach(z => callHASwitch(`switch.overwatch_zone_${S.nameSlug(z.name) || z.id}`, on));
      return;
    }

    // Camera floor → all camera zones + cameras on that floor
    if (entityId.startsWith('switch.overwatch_camera_floor_')) {
      const fid = entityId.replace('switch.overwatch_camera_floor_', '');
      const allZones  = S.loadZones();
      const allFloors = S.loadFloors();
      const isFirstFloor = allFloors.length === 0 || allFloors[0].id === fid;
      // Zones with no floor_id belong to the first floor
      const floorZones = allZones.filter(z =>
        (z.floor_id === fid || (!z.floor_id && isFirstFloor)) && (z.cameras || []).length > 0);
      console.log(`[HA-Overwatch] Camera floor cascade: fid=${fid}, allZones=${allZones.length}, matched=${floorZones.length}`);
      floorZones.forEach(z => {
        callHASwitch(`switch.overwatch_camera_zone_${S.nameSlug(z.name) || z.id}`, on);
        (z.cameras || []).forEach(camId => {
          const safe = camId.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_');
          callHASwitch(`switch.overwatch_camera_${safe}`, on);
        });
      });
      return;
    }
  }

  function inZoneGroup(entityId) {
    return Object.keys(sensorToZones).some(id => {
      const members = S.serverHaStates[id]?.attributes?.entity_id;
      return Array.isArray(members) && members.includes(entityId);
    });
  }

  function onStateChanged(entityId, state) {
    const zones = sensorToZones[entityId];
    if (!zones || !zones.length) {
      // A door in a sensor group that is on already does not change the group, but the incident report wants its times.
      if (/^(binary_sensor|cover|lock)\./.test(entityId) && inZoneGroup(entityId)) S.scheduleAlarmTriggerCheck();
      return; // not a tracked sensor — fast exit
    }
    S.scheduleAlarmTriggerCheck();

    console.log(`[HA-Overwatch] Sensor state: ${entityId} → ${state} (affects ${zones.length} zone(s))`);
    const triggered = ["on","open","detected","home","triggered","motion"]
      .includes((state || "").toLowerCase());

    zones.forEach(zone => {
      const wasTriggered = !!triggeredZones[zone.id];
      triggeredZones[`${zone.id}::${entityId}`] = triggered;
      const zoneNowTriggered = (zone.sensors || []).some(sid =>
        triggeredZones[`${zone.id}::${sid}`] === true);
      if (zoneNowTriggered !== wasTriggered) {
        triggeredZones[zone.id] = zoneNowTriggered;
        // Update global state so /ow/triggered endpoint reflects current state
        const slug = S.nameSlug(zone.name) || zone.id;
        S.globalTriggeredZones[slug] = zoneNowTriggered;
        pushBinarySensor(zone, zoneNowTriggered);
      }
    });
  }

  function pushBinarySensor(zone, isTriggered) {
    // Disabled in 0.05.06-server-hotfix1: generated binary_sensor entities poll /ow/triggered.
    // Direct /api/states pushes can leave stale triggered states after entity exclusions/reloads.
    return;
    if (!process.env.SUPERVISOR_TOKEN) return;
    const slug     = S.nameSlug(zone.name) || zone.id;
    const entityId = `binary_sensor.overwatch_zone_${slug}_triggered`;
    const name     = `Zone Triggered: ${zone.name || zone.id}`;
    console.log(`[HA-Overwatch] Binary sensor push: ${entityId} → ${isTriggered ? "on" : "off"}`);
    const body = JSON.stringify({
      state: isTriggered ? "on" : "off",
      attributes: { friendly_name: name, device_class: "motion" },
    });
    const req = http.request({
      hostname: "supervisor",
      port:     80,
      path:     `/core/api/states/${entityId}`,
      method:   "POST",
      headers:  {
        "Authorization":  `Bearer ${process.env.SUPERVISOR_TOKEN}`,
        "Content-Type":   "application/json",
        "Content-Length": Buffer.byteLength(body),
      },
    }, res => {
      console.log(`[HA-Overwatch] Binary sensor push response: ${res.statusCode} for ${entityId}`);
      res.resume();
    });
    req.on("error", e => console.error(`[HA-Overwatch] Binary sensor push error: ${e.message}`));
    req.write(body);
    req.end();
  }

  haConn.start();
}

// WebSocket proxy — only active in add-on mode (SUPERVISOR_TOKEN present).
// Uses the ha_token stored in ui.yaml (entered once by user in Settings).
// This is the only reliable way to authenticate with HA Core WebSocket from an add-on.
S.server.on("upgrade", (req, socket, head) => {
  const supervisorToken = process.env.SUPERVISOR_TOKEN;
  if (!supervisorToken) { socket.destroy(); return; }
  // Full HA API access: only for admins who came through HA ingress.
  if (S.auth.identify(req).role !== "admin") {
    console.warn("[HA-Overwatch] WS proxy refused: not an ingress (admin) connection");
    try { socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); } catch {}
    socket.destroy();
    return;
  }

  const url = req.url || "";
  if (!url.includes("websocket")) { socket.destroy(); return; }

  console.log("[HA-Overwatch] WebSocket → proxying to HA");

  // Cache browser WS key before async operations
  socket._cachedKey = req.headers["sec-websocket-key"] || "";

  // Load ha_token from ui.yaml — the user enters this once in Settings
  const cfg      = S.loadConfig();
  const haToken  = cfg.ha_token || "";

  if (!haToken) {
    console.log("[HA-Overwatch] WS proxy: no ha_token in ui.yaml — browser must connect directly");
    // Don't proxy — let browser handle it (will fail without token, shows message to user)
    socket.destroy();
    return;
  }

  openWSProxy(socket, haToken);
});

function openWSProxy(socket, haToken) {
  const crypto     = require("crypto");
  const browserKey = socket._cachedKey || "";

  // Complete the browser WebSocket handshake
  const acceptKey = crypto.createHash("sha1")
    .update(browserKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
    .digest("base64");

  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
    "Upgrade: websocket\r\n" +
    "Connection: Upgrade\r\n" +
    `Sec-WebSocket-Accept: ${acceptKey}\r\n` +
    "\r\n"
  );

  // Connect via supervisor API — avoids external auth/login warning events
  const supervisorTok = process.env.SUPERVISOR_TOKEN || "";
  const haReq = http.request({
    hostname: "supervisor",
    port:     80,
    path:     "/core/api/websocket",
    headers: {
      "Host":                  "supervisor",
      "Upgrade":               "websocket",
      "Connection":            "Upgrade",
      "Sec-WebSocket-Key":     crypto.randomBytes(16).toString("base64"),
      "Sec-WebSocket-Version": "13",
      "Authorization":         `Bearer ${supervisorTok}`,
    },
  });

  haReq.on("upgrade", (haRes, haSocket, haHead) => {
    console.log("[HA-Overwatch] WS proxy: HA upgrade successful");

    // The proxy signs in to HA itself, so the browser never needs the token. Chunks of data do not line up with
    // frames, so whole frames are cut from a buffer (ws-frames.js, #220); anything else passes through unchanged.
    let authState = "waiting_for_ha"; // waiting_for_ha → signing_in → done
    let haBuf     = haHead.length > 0 ? Buffer.from(haHead) : Buffer.alloc(0);
    let broBuf    = Buffer.alloc(0);   // browser frames not yet whole
    let held      = [];                // browser frames waiting for the sign-in to finish

    // HA → Browser
    function processHAData(chunk) {
      if (authState === "done") { try { socket.write(chunk); } catch {} return; }
      const { frames, rest } = splitFrames(Buffer.concat([haBuf, chunk]));
      haBuf = rest;
      for (const frame of frames) {
        if (authState === "done") { try { socket.write(frame.raw); } catch {} continue; }
        const type = messageType(frame);
        if (type) console.log("[HA-Overwatch] WS proxy HA msg:", type);
        if (authState === "waiting_for_ha" && type === "auth_required") {
          // Sign in with SUPERVISOR_TOKEN, without the browser. A client must mask its frames.
          const tok = process.env.SUPERVISOR_TOKEN || haToken;
          try { haSocket.write(textFrame(JSON.stringify({ type: "auth", access_token: tok }), { mask: true })); } catch {}
          authState = "signing_in";
          continue;
        }
        if (type === "auth_ok" || type === "auth_invalid") console.log("[HA-Overwatch] WS proxy: auth result from HA:", type);
        // The sign-in result, or anything unexpected, goes to the browser and ends the sign-in.
        try { socket.write(frame.raw); } catch {}
        authState = "done";
        for (const f of held) { try { haSocket.write(f); } catch {} }
        held = [];
      }
      if (authState === "done" && haBuf.length) { try { socket.write(haBuf); } catch {} haBuf = Buffer.alloc(0); }
    }

    // Browser → HA. The browser's own sign-in is never passed on: the proxy has signed in already, and HA closes a
    // connection that signs in twice. Every other frame goes on whole and in order.
    function processBrowserData(chunk) {
      const { frames, rest } = splitFrames(Buffer.concat([broBuf, chunk]));
      broBuf = rest;
      for (const frame of frames) {
        if (messageType(frame) === "auth") {
          console.log("[HA-Overwatch] WS proxy: suppressed browser auth message (authState=" + authState + ")");
          continue;
        }
        if (authState === "done") { try { haSocket.write(frame.raw); } catch {} }
        else held.push(Buffer.from(frame.raw));
      }
    }

    if (haBuf.length > 0) processHAData(Buffer.alloc(0));
    haSocket.on("data",  processHAData);
    haSocket.on("end",   () => { try { socket.end();     } catch {} });
    haSocket.on("error", e  => { console.error("[HA-Overwatch] WS HA error:", e.message); socket.destroy(); });

    socket.on("data",  processBrowserData);
    socket.on("end",   () => { try { haSocket.end();    } catch {} });
    socket.on("error", () => { haSocket.destroy(); });
  });

  haReq.on("error", e => {
    console.error("[HA-Overwatch] WS proxy request error:", e.message);
    socket.destroy();
  });
  haReq.end();
}

