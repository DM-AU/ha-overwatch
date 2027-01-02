# HA Overwatch architecture

As of 0.05.35.53 (December 2026). This describes the code as it is, not as it should be; the target layout is at the end. Update this file in any PR that changes structure.

## Runtime picture

```
Wall tablet / browser
   |  HTTP + WebSocket (port 8099 direct, or HA ingress)
   v
server.js  (Node, inside the add-on container)
   |-- checks every request: admin (ingress), paired device, integration, or none (server-modules/auth.js)
   |-- serves the dashboard files (index.html, core/, features/, modules/, cameras.html ...)
   |-- /ow/* JSON API: zones, floors, groups, pins, alarms, automations, cameras
   |-- WebSocket proxy: browser <-> Home Assistant, authenticated by the server (admins only)
   |-- its own HA WebSocket listener (keeps a server-side copy of HA states)
   |-- camera snapshot cache (/ow/snap-cache/<entity>)
   |-- live camera video: HLS from HA's stream integration, proxied (server-modules/camera-stream.js)
   |-- writes the ha_overwatch custom integration into /config/custom_components
   v
Home Assistant (Supervisor API at http://supervisor/core, token from SUPERVISOR_TOKEN)
   ^
   |  HTTP polling: /ow/zones hourly, /ow/triggered every 5 s
   |  (the server keeps idle connections open for 65 s; it must stay well above the poll interval)
   |  events on HA's bus: the add-on fires ha_overwatch_zones_triggered when a zone starts or stops detecting,
   |  and ha_overwatch_alarms_triggered when something about an alarm's triggers changes
ha_overwatch custom integration (Python, runs inside HA)
   creates switch.overwatch_*, binary_sensor.overwatch_*, sensor.overwatch_* entities
```

## Add-on packaging (`ha-overwatch/`)

| File | Role |
| --- | --- |
| `config.yaml` | Add-on manifest. `version` here is the version HA sees. Port 8099 direct plus ingress. Maps `/config` read-write. |
| `build.yaml` | Base images (HA Alpine 3.19, all architectures). |
| `Dockerfile` | Installs Node, installs server npm dependencies into `/opt/ha-overwatch/node_modules` and the HA integration into `/opt/ha-overwatch/integration` (both outside `/app`, so never served), copies `overwatch/` to `/app`, seeds default config. |
| `integration/ha_overwatch/` | The HA custom integration as real Python files (see below). |
| `package.json`, `package-lock.json` | Server runtime dependencies, pinned (only `ws`). Run `npm ci` in `ha-overwatch/` for local development; the smoke test does this. |
| `run.sh` | Creates `/config/ha-overwatch/{config,img}` on first run, sets `NODE_PATH` and starts `node /app/server.js 8099 /config/ha-overwatch`. |

## Persistent data (on the HA host, `/config/ha-overwatch/`)

| Path | Contents |
| --- | --- |
| `config/ui.yaml` | UI settings; in standalone mode also `ha_url` and `ha_token` |
| `config/zones/index.json`, `config/zones/groups_index.json` | Zones (polygons, linked devices) and groups |
| `config/floors.json` | Floors and their images |
| `config/alarms.json` | Alarm definitions |
| `config/alarm_timers.json` | Running alarm timers with their end times |
| `config/door_log.json` | The door and lock log, 30 days (D-074) |
| `config/zone_timers.json` | Zones disarmed for a while, with the time each arms again (D-073) |
| `config/alarm_arming.json` | Running leaving delays, and doors that were open when their zone was armed |
| `config/alarm_triggers.json` | Alarms that are Pending or Triggered, and undismissed trigger notices |
| `config/automations.json` | Overwatch-managed automation index |
| `config/arm_allowed_ips.json` | Devices allowed to arm and disarm |
| `config/auth.json` | Paired devices (token hashes), active pairing code (hash), integration key. Never served |
| `config/cam_low_res.json`, `config/cam_pinned.json` | Camera options |
| `config/history/<month>.json`, `config/history/<month>/<id>.json` | The history of alarms and reports: a list for each month, and everything about each entry (D-092) |
| `config/joined_events.json` | Which zones a person linked or unlinked, the longest time between zones, who gets only their own part, and how often stairs were suspected (D-094) |
| `config/alarm_summary.json`, `config/summary_log.json` | The Alarm Summary: its settings, and what is collected since the last one with unsent summaries (D-105). `night_summary.json` from before 0.05.37.35 is read once |
| `config/report_check.json` | What needs checking, from the Reports page (D-115) |
| `config/alarm_incident_quiet.json` | Alarms going on that do not report, for the history |
| `config/app_health.json` | What went wrong with Overwatch itself in the last two days, for the Daily Report (D-103) |
| `config/automation_problems.json` | What went wrong in Overwatch's automations, their last runs, and which runs were read (D-077) |
| `img/` | Uploaded floor plans |

`/img/` is served from this folder to paired devices. `/config/` is never served as static files: the UI reads `ui.yaml` through `/ow/ui-config` (secrets replaced by a placeholder, and kept on save) and zone files through `/ow/zone-files/<name>`.

## Access control (`overwatch/server-modules/auth.js`)

Every request gets one role, decided on the server:

| Role | Who | Can do |
| --- | --- | --- |
| admin | Came through HA ingress (source address `172.30.32.2`; HA has logged the user in). Standalone dev mode: loopback, unless `OW_LOOPBACK_ADMIN=0` | Everything, including the WebSocket proxy |
| panel | Device paired with a code; holds an `ow_device` HttpOnly cookie | All reads except admin lists; `/ow/call-service` (lights, sirens, switches, and locks, covers and buttons placed as door controls); show or hide a zone; arm and disarm only if its address is on the allow-list |
| integration | `ha_overwatch` integration, sending `X-Overwatch-Key` | Reads `/ow/zones`, `/ow/triggered`, `/ow/alarms/effective`, `/ow/alarms/triggered` |
| none | Anything else | `/ow/health` (minimal), `/ow/auth/status`, `/ow/auth/pair`, static app code; HTML pages are replaced by `pair.html` |

The route policy is the `PUBLIC_API`, `INTEGRATION_GET`, `PANEL_POST` and `ADMIN_ONLY_GET` sets in `server-modules/core/automation-monitor.js`, checked by the request handler (`server-modules/core/http-server.js`) before any route module runs. A new write route is admin-only unless added to `PANEL_POST`.

Pairing: an admin creates a 6-digit code (`POST /ow/auth/pairing-code`), valid 10 minutes, one device, 5 wrong tries; pairing attempts are rate-limited per address. Device tokens and codes are stored only as SHA-256 hashes.

Arm and disarm: a panel's call on `switch.overwatch_zone_*`, `switch.overwatch_alarm_*` or `alarm_control_panel.*` is refused unless its address matches `arm_allowed_ips.json` (exact address, CIDR range, or partial address prefix). Forwarded-for headers are trusted only from the ingress proxy.

Integration key: generated once into `auth.json` and written into the integration's `const.py`. Until the key has been seen once (HA not yet restarted after an update), keyless reads of the integration endpoints are allowed from the HA host addresses only.

## Server (`overwatch/server.js` and `server-modules/`)

`server.js` (about 170 lines) holds start-up: requires, port and folders, access control, helpers and config loading. It then loads the parts in `server-modules/core/` in order: zones, pins, floors and alarm storage; alarm state and groups; HA registry and the server's copy of HA states; camera snapshot cache; automation trace and error monitor and the access policy; the HTTP request handler, static files, `listen` and the custom component writer (copies `integration/ha_overwatch/` into HA); the server-side HA state listener and browser WebSocket proxy; managed alarm response automations and automation action controls; the HA automation config builder. Names shared between parts live on one object, `S`; see `server-modules/core/README.md` for the rules.

### Routes (`overwatch/server-modules/routes/`)

The `/ow/*` routes are grouped by feature into route modules: `auth`, `system` (UI config, zone files, health, automation error monitor, save-config), `zones-pins`, `alarms`, `pins-floorplan`, `states-services`, `automations`, `floors`, `zones-cameras` (zone feed for the integration, snapshot cache, live streams). After the access check the request handler tries them in the order of `ROUTE_MODULES` in `server-modules/core/http-server.js`; the first whose `handle()` returns true has answered.

Each module has `init(ctx)` and `handle(req, res, pathname, requestSearch, who)`. On the first request `routeModules()` (`server-modules/core/http-server.js`) builds one context object holding the helpers and state the modules use and passes it to every `init`; names the server reassigns (such as `dataVersion` or the HA listener counters) are getters and setters, so modules read them as `ctx.name`. To add a route, add an `if` block to the right module, and add any new helper it needs to the context in `routeModules()`. `server-modules/` is never served as static files.

### HA connection (`overwatch/server-modules/ha-connection.js`)

The server's own connection to HA (`ws://supervisor/core/api/websocket`, supervisor token) is a small module on the `ws` library. It logs in, sends HA's `ping` every 30 s and drops the socket if no `pong` comes within 10 s, and reconnects with backoff (1 s doubling to 30 s) on every failure: refused, 502 while HA starts, hung handshake, rejected login, closed socket. After every login `startHAListener` in `server-modules/core/ha-listener.js` resubscribes to `state_changed`, refetches all states and the registries. `/ow/health` shows `haListenerConnected` and `haListenerReconnectCount`. Tests: `scripts/test-ha-connection.js` (run by the smoke test) against a fake HA. `OW_HA_WS_URL` overrides the URL for local testing only.

### Reading HA automations (`overwatch/server-modules/ha-automations-file.js`)

`GET /ow/ha-automations` (the Automation Editor's list) reads HA's `automations.yaml` (or `automations/*.yaml`) from `/config` and parses it in full with the `yaml` package, cached against each file's size and modified time, so a repeat open costs a file `stat`. It used to parse only names and ids, then ask HA's REST API for each Overwatch automation separately, and HA re-reads and parses the whole file for every one of those calls (D-034). A file that will not parse in full is parsed automation by automation; any entry that still fails is fetched from HA as before. On or off comes from the automation's live entity, matched by its stored id. Without a supervisor token (local runs) the route uses HA's REST API, or `OW_HA_CONFIG_DIR` for tests.

Automations follow the home (D-078): `S.bumpDataVersion()` calls `S.homeChanged()`, and 5 s later `core/automation-sync.js` compares the home with the one in `config/automation_home.json` and sends Home Assistant the automations that come out differently. `core/automation-scopes.js` turns what is ticked into zones, switches and sensors, and tells whether an automation was changed in Home Assistant.

Turning off (D-081): an action that turns off when its source clears has a second automation, started by the event `ha_overwatch_action_started` that the main one fires after turning on. `_turnOffSequenceForAction` in `core/alarm-responses.js` builds it. A new detection starts it over through that event; when the main automation's conditions no longer hold there is no event, and it waits by itself until the source has stayed clear. An alarm's lights with "Only run" work the same way (D-083, `buildAlarmLightTurnOffs`); its other lights and sirens are turned off by the alarm's clean-up automation. With "Also turn off when Only run ends" ticked (D-100, `off_when_limit_ends`), `_offWhenLimitEnds` gives that second automation the end of the limit as another trigger, which counts only while it is running, that is, waiting to turn off.

Action sets (D-082): `config/action_sets.json` holds `{ sets: [{ id, name, actions }] }`, each action in the Automation Editor's form with `undo` and `undo_for`. An alarm or automation keeps an action `{ type: "set", set_id }`, or `own: { name, actions }` after its set was deleted with a copy. `core/action-sets.js` replaces it by the set's steps before anything is generated, so `ow_draft` keeps the link. Each step to be undone gets a turn-off automation `<main>_turn_off_<use>_<step>`, started by the same event. It runs until the end and the step's time have passed; then it waits for running ones with a lower id that hold the same device, and turns the device off if no other is left (it reads `attributes.current` of the automations; Home Assistant updates such a template at most once a second). `core/action-set-sync.js` finds where sets are used and carries a saved or deleted set over: `GET` and `POST /ow/action-sets`, `POST /ow/action-sets/delete` (`mode` `copy` or `remove`), administrators only. Tests: `scripts/test-action-sets.js`.

### Automation problems (`overwatch/server-modules/core/automation-problems.js`)

Within a minute of any automation running, the server lists HA's traces (`trace/list`), reads each finished run of an Overwatch automation it has not read before (`trace/get`), and records the steps with an error, also in runs HA calls finished because the step continues on error. `history/history_during_period` tells which of the step's devices were not as asked. A paired Turn OFF automation counts for its parent. `GET /ow/automation-errors` (admin only) returns the problems and last runs as text; `POST .../scan` checks now and `POST .../ack` clears. Tests: `scripts/test-automation-problems.js` (D-077).

### Live camera video (`overwatch/server-modules/camera-stream.js`)

`GET /ow/camera-stream/<camera>` sends HA's `camera/stream` command (format `hls`) over the server's HA WebSocket (`haWsRequest` in `server-modules/core/ha-registry-states.js`, a one-off request/response helper) and returns a same-origin URL `ow/hls/<token>/master_playlist.m3u8`. `GET /ow/hls/<token>/<file>` proxies to HA's `/api/hls/<token>/<file>` with the query string (LL-HLS blocking reloads), only for tokens HA handed out for a camera and only plain file paths. `GET /ow/vendor/hls.light.min.js` serves the pinned `hls.js` player from the add-on's npm folder. `GET /ow/camera-stream-check/<camera>` is a diagnostics report: it starts the stream and fetches the master playlist, playlist and init segment server-side, returning each HTTP status and time. Failed HLS requests to HA are logged with `[LIVE]`. All of these are ordinary `/ow/` GETs, so a paired panel or admin is required. HLS segment requests are left out of the request log. Without the add-on's HA WebSocket (standalone mode) the stream route answers 503 and the dashboard stays on snapshots. Decision D-032.

The server cascades master, group and floor switches to their members (`cascadeSwitchState`), and so does every open dashboard (the dashboard runtime). Both act only on a real on/off flip (D-028).

### Alarms and zones (`overwatch/server-modules/core/alarm-rules.js`)

The zone switches in HA are the truth (D-038). An alarm switch that is turned on or off is a command: the server turns every zone switch in that alarm on or off, in one HA call. Any news about a zone or alarm switch starts a check, 300 ms after the last one, that turns an alarm switch on when all its zones are armed (not for an alarm with `zones_arm: false`, D-102) and off when none is. The server recognises HA's echo of its own writes, so they are not taken as commands. Nothing is decided while HA has not reported one of the switches (HA starting).

`setLevel()` puts an alarm on one of its levels (D-106): `armed`, `partial` (zones that are off stay off), `zones_on` or `zones_off` (both Disarmed). It is reached by `POST /ow/alarms/level` and, through the timer event, the HA action `set_alarm_level`. An alarm put on `zones_on` is held: the check does not arm it. Held alarms are saved in `alarm_held.json`. An alarm with `disarm_to: "zones_on"` gets that level when someone presses a plain Disarm on a dashboard (`disarmAlarm()` in `ow-arm-check.js`) or a phone alert (`notify-buttons.js`); turning off its switch always turns its zones off (D-131).

HA reports no state change when a switch is turned on that already is on. The integration therefore fires `ha_overwatch_command` (`entity_id`, `on`) on every turn_on and turn_off of an alarm, zone, group, floor or master switch, which is how arming a Partial alarm works. Without that event (HA not restarted since the update) everything else still works.

The zones change a moment after the alarm switch does. A script that arms an alarm and then disarms one of its zones should wait a second in between.

Alarm state comes from `alarm-state.js`: `/ow/alarms/effective` gives `armed`, `partial` or `disarmed` with the disarmed zones, and `/ow/alarms/triggered` gives `triggered_armed` and `triggered_disarmed` per alarm. `modules/ow-alarms.js` works out the same states in the browser. `POST /ow/alarms` takes the whole list, so the editor loads the newest list first and changes only its own alarm in it. An empty list is valid; Home and Away come only from a missing `alarms.json` (D-124). Tests: `scripts/test-alarm-rules.js`, `scripts/test-alarm-delete.js`.

Zone triggers reach HA at once (D-049): when a sensor that can trigger a zone starts or stops detecting, `core/zone-trigger-push.js` compares the zones with what it last sent, and `ha-listener.js` fires `ha_overwatch_zones_triggered` on HA's event bus with the zones that changed. The integration's `TriggeredCoordinator` updates `binary_sensor.overwatch_zone_*_triggered` from it, and keeps polling `/ow/triggered` as a safety net. Alarms go the same way (D-132): every time `alarm-state.js` has worked them out, `createAlarmTriggerPush` sends the ones that changed as `ha_overwatch_alarms_triggered`, and the integration's `AlarmTriggeredCoordinator` takes them in, with `/ow/alarms/triggered` as the safety net. The effective state of alarms is still polled. Tests: `scripts/test-zone-trigger-push.js`.

Alarm timers (D-041) are in `core/alarm-timers.js`; `ha-listener.js` checks them every second. `GET /ow/alarms/timers` lists them, and `POST /ow/alarms/timer` (`alarm_id`, `action` of `add`, `stop` or `stay`, `minutes`) changes one, under the same allow-list as arming. In HA the integration's actions `add_alarm_time`, `stop_alarm_timer` and `stay_disarmed` fire `ha_overwatch_timer_command`, which the server listens for. `acknowledge_trigger` uses the same event to dismiss the alarm's "last triggered" notice everywhere, as `POST /ow/alarms/notice/dismiss` does. Zone timers (D-073) are in `core/zone-timers.js`: `POST /ow/zones/timer` (`zone_id`, `action` of `add`, `stop` or `stay`, `minutes`) changes one, under the same allow-list and PIN as disarming, and `zone_timers` in the alarm timer answers lists them. `/ow/alarms/effective` includes each alarm's timer, which the alarm panel shows as attributes.

Pending and Triggered (D-044) are decided in `core/alarm-triggers.js`, which `buildAlarmTriggeredState()` feeds with the zones that detect something now. It runs on every request, 100 ms after a zone sensor changes, and when an entry delay ends. The settings are `entry_delay_s`, `triggered_for_s` and `instant_zone_ids` in `alarms.json`. `GET /ow/alarms/timers` also returns `triggers` and `notices` for the dashboards, and `POST /ow/alarms/notice/dismiss` (`alarm_id`) clears a notice, under the same allow-list as arming. Tests: `scripts/test-alarm-triggers.js`.

How long a detection must last (D-127): `core/alarm-lasting.js` decides, for each kind in each zone of an alarm, since when a detection counts. `buildAlarmTriggeredState()` asks it before anything else, so what is too short never reaches `alarm-triggers.js` or the alarm's actions, and `S.detectionCounts()` gives the same answer to `detection-reports.js`. The setting is `detection_time` in `alarms.json`: `{ seconds, again, kinds: { person: 15, door: "alarm" } }`. What was too short goes to the History as kind `short`. It is kept in memory only: after an add-on restart the time starts again. `GET /ow/alarms/detection-lengths` (administrators) reads Home Assistant's history for the editor.

Actions of an alarm are in `responses`, one list for each situation (D-099); an action in `shared` with `scopes` runs in those situations (D-127). `POST /ow/alarms` puts back `scopes`, `maintain_state` and `repeat_s` when a page from before 0.8.0 leaves them out, and `detection_actions.armed` for one from before 0.9.0.

What is not watched yet after arming (D-045) is in `core/alarm-arming.js`: leaving delays (`leaving_delay_s`) and doors that were open when their zone was armed. `ha-listener.js` tells it about alarm commands, with whether a person gave them (`context.user_id`), and about every zone switch change; `buildAlarmTriggeredState()` leaves out what it names. `GET /ow/alarms/arm-check?alarm_id=` lists open and offline devices, which `features/alarms/ow-arm-check.js` shows before arming. Tests: `scripts/test-alarm-arming.js`.

"Disarm when someone goes out" (D-047, called a pause in the code) is in `core/alarm-pause.js`, from the alarm's `pause` setting (`minutes`, `doors`, `doors_in`, `motion`, `motion_in`, `not_while`). `ha-listener.js` passes it every state change before storing it, so a door that pauses an alarm cannot set it off first. The editor section is `features/alarms/ow-alarm-pause-editor.js`; its lists are in `ow-alarm-sensor-picker.js` and come from the door pins and the sensors of the zones; every other sensor is listed only when asked for (D-139). `doors` and `motion` are ticked one by one; `doors_in` and `motion_in` (`floor_ids`, `group_ids`, `zone_ids`, as in an alarm's members) are zones ticked as a whole (D-142). `core/alarm-sensors.js` adds what those have now for `alarm-pause.js`, `alarm-auto.js` and the Daily Report, worked out again after something is saved and once a minute. A chosen sensor group counts only through the movement sensors in it (`movementIn` in `core/sensor-groups.js`), because a group can hold doors too. Tests: `scripts/test-alarm-pause.js`.

Automatic levels and Guests (D-111) are in `core/alarm-auto.js`, without I/O, and `core/alarm-auto-run.js` runs it on the live home. It looks every 5 s, and at once when a person, `sun.sun` or a chosen door changes. For each alarm with `auto` (`mode`, `levels`, `people`, `doors`, `doors_in`, `motion`, `motion_in`, `still_min`, `guests`) it works out a level and calls `alarmRules.setLevel()` only when that differs from the last one. `setLevel(..., keep)` leaves out alarms that decide about their own zones. What it remembers is in `config/alarm_auto.json` (who is home, holds, areas, Guests) and what it did or would have done in `config/alarm_auto_log.json` (`GET /ow/alarm-auto`, administrators). `onHand(zones)` marks a change by a person: a Home Assistant context with a user, which dashboards also have, or a level or "stay Disarmed" from a dashboard. `POST /ow/guests` `{ on, until, pin }` and the timer event with `action: "guests"` set Guests; `until` is `3h`, `tonight`, `tomorrow` or a clock time in Home Assistant's time zone. `/ow/alarms/timers` and `/ow/alarms/effective` carry it to the dashboards and the integration's `switch.overwatch_guests`. While the rules of an alarm are On and use its doors, those doors do not start its pause.

After every check, `buildAlarmTriggeredState()` tells each function in `S.alarmWatchers` what every alarm is doing (Pending or Triggered, since when, which zones), so a feature that reacts to an alarm need not touch the trigger logic. `core/alarm-pictures.js` finds the cameras of those zones and saves a reduced picture under `ha-overwatch/` in HA's media folder (`map: media:rw`), from where HA can attach it by media id.

Incident reports (D-054): `core/incident-reports.js` listens on `S.alarmWatchers` for alarms whose `report` setting is `{ enabled: true, targets: [...], disarmed_zones: false to leave those out, lead_min, area_cameras: true for the other cameras nearby, in its detection reports too (D-066, D-134) }` and feeds `core/alarm-incidents.js`, which keeps the open incidents (several at once, each with its own alarms, D-071) in `config/alarm_incident.json` so they survive a restart. When one is over, `core/incident-email.js` writes the email, `core/incident-pdf.js` draws the same content as a PDF to attach, and `core/ha-email.js` sends it. `config/incident_reports.json` holds unsent emails and who last armed and disarmed; `config/incident_settings.json` holds how long pictures are kept, the largest email and the address for links. A report that is too big to attach gets a link to `/overwatch-report/<incident>/<report>` in HA (D-057): the integration's `report.py` registers that page as a panel without a sidebar entry (`www/overwatch-report-page.js`), which asks HA to sign `/api/ha_overwatch/report/...` and downloads it. `GET /api/ha_overwatch/reports` tells the add-on that HA has loaded this. Who armed and disarmed (D-065) comes from `core/who-changed.js`, which `ha-listener.js` feeds with HA's contexts and the `automation_triggered` and `script_started` events. Pictures are under `ha-overwatch/incidents/` in HA's media folder. The picture of the detection that set the alarm off skips the queue of dashboard pictures (`core/first-picture.js`). While something is detected, a few pictures are held under the event id `held`; the best one is kept when it ends and the rest are deleted (D-058). For cameras that give small stills, `core/alarm-pictures.js` also asks `GET /api/ha_overwatch/still/<camera>` (integration `still.py`) for a picture from the live video; without it (HA not restarted) the small one is all there is. Admin routes: `GET` and `POST /ow/alarm-reports`, `POST /ow/alarm-reports/test`. The editor section is `features/alarms/ow-alarm-report-editor.js`. Tests: `scripts/test-alarm-incidents.js`.

What an alarm does with a detection (D-099): `core/alarm-choices.js` holds the choices for its three cases and converts alarms saved before them when they are loaded: `trigger_filters` (Armed, zone on: these kinds trigger), `detection_reports.armed`, `.disarmed` and `.off` (kinds reported), and `detection_actions.armed`, `.disarmed` and `.off` (kinds that run the alarm's actions). `disarmed` means alarm Disarmed with the zone on. The lists of actions are in `responses`: `triggered_armed`, `triggered_disarmed`, `zone_off` and `shared`. An alarm without `responses.zone_off` was last saved before D-099, and keeps its one automation for both cases. After that, the automations for Disarmed and for zone off start from the `runs` value (`disarmed` or `off`) that `alarm-state.js` gives each zone in the `triggered_zones` attribute of the alarm's `triggered_disarmed` sensor. Their clean-up only runs when that sensor was known before, so a restart turns nothing off.

Actions while Armed (D-129): a kind in `detection_actions.armed` that also triggers the alarm runs the actions for `triggered_armed`; one that does not runs those with `armed_not_triggered` in their `scopes`, a situation that exists only in `shared`. When every kind that triggers runs actions, as in every alarm from before, the automation starts from the `triggered_armed` sensor itself. Otherwise it waits for `runs: "triggered"` in the rows of `triggered_zones`, which `alarm-triggers.js` remembers (`acts`) from the first detection that runs actions until the alarm is over. What runs without triggering gives a row with `runs: "armed"`. That turns on neither sensor, because the owner's automations may use them, so nothing in the integration had to change.

Only the zone with the detection (D-130): `auto_zones` is every zone of the alarm, with `only_detected` only that one. `alarm-responses.js` makes one action of it for each zone (`_perZone`; one for zones that share a light), each with its own trigger on the rows of its `zones`. For a Triggered alarm those are rows with `runs: "triggered_zone"`, which `alarm-state.js` adds only for alarms that use this, one for each zone that `alarm-triggers.js` remembers in `acted` until the alarm is over. Lights that end on disarming get an automation of their own for each zone, started when the light is, as those with "Only run" do (D-083). With `off_per_zone` on a light action (D-132) a Triggered alarm is looked at through rows with `runs: "triggered_now"` instead, which exist only while something that runs actions is detected in that zone.

A light action for some zones (D-133) has `zone_ids`, and `skip_entities` for lights it leaves out. `_perZone` narrows it to those of the alarm's zones and gives it the same `zones`, so that it starts and ends by their rows, whether it is one action for each zone or one for all of them.

Reports without an alarm (D-076): `core/detection-reports.js` listens on `S.alarmWatchers` too, but looks at the zones itself (`S.zoneDetections`), because it reports what an alarm ignores. `core/detection-visits.js` holds the rules and remembers open visits in `config/detection_visits.json`; unsent emails and pictures are in `config/detection_reports.json`. `core/detection-pictures.js` gets each detection a picture, from `S.backupCameraIds` when its own camera gives none, or a note why not (D-090). Phones go through `S.sendPhoneMessage` in `notify-send.js`, emails through `ha-email.js` with a PDF by `core/incident-pdf.js`, and pictures and PDFs are under `ha-overwatch/detections/<day>/` in HA's media folder, kept as long as those of incident reports. `detection-email.js` puts events and pictures on one timeline (D-093). Its email, like that of an alarm, shows visits as blocks from `core/report-blocks.js` under the facts of "Why you got this" (D-119); the timeline is in the PDF. `home` in a report and in an incident is who was home when it began (`S.whoIsHome()` in `severity-now.js`), or null. The alarm's setting is `detection_reports`: `{ armed: [types], disarmed: [types], off: [types], phones, emails, gap_min, night, entity, entity_state, people, people_state, people_match }`. `POST /ow/detection-reports/test` (administrators) sends a test. The editor sections are in `features/alarms/ow-alarm-react-editor.js`. Tests: `scripts/test-detection-reports.js`. It remembers for a day how each alarm was (`alarms` in `config/detection_reports.json`), for the status in the report (D-098).

Sirens on disarm (D-050) are in `core/alarm-sirens.js`. `buildAlarmTriggeredState()` tells it which alarms are Triggered and by which zones, and it turns sirens off through HA's REST API when that alarm or those zones are disarmed. It remembers alarms that went off in `config/alarm_sirens.json`. Every change of an alarm or zone switch runs the check within 100 ms. The generated automations (`core/alarm-responses.js`) still start sirens, and stop them when an alarm clears; raising `RESPONSE_VERSION` there rewrites the ones HA already has, once, a minute after starting. Sirens with `repeat_s` sound again from here until the alarm is disarmed (D-128): the generated automation fires `ha_overwatch_action_started` when it starts one, which `ha-listener.js` passes on.

Joined events (D-094): `core/zone-links.js` works out which zones touch on the floor plan and `core/event-path.js` the path through them; both only calculate. `core/joined-events.js` adds a person's choices (`/ow/zone-links`, administrators) and gives `S.eventJoin()` to `detection-visits.js`, where a visit is one place and where someone goes from there, whatever alarms report it (D-101): its events name those alarms. An alarm with `detection_reports.join: "all"` has visits of its own instead, one for everything it sees (D-135; `all` on the visit). It also keeps the last hour of every zone's detections, with pictures while an alarm with a report is on, so that `incident-reports.js` can ask `S.walkTo()` how someone got to an alarm, and `detection-reports.js` can ask `S.zonesBeside()` where someone came from and went to (D-104). `S.alarmChanges()` (`incident-reports.js`) gives both reports the alarms that a sensor in them armed or disarmed; the sensor comes from `who-changed.js`. Reports carry `path` and `plan` (zone outlines), which `core/pdf-path.js` draws. The page is `features/zone-links/`. Tests: `scripts/test-joined-events.js`.

Alarm Summary (D-105): `core/alarm-summary.js` holds the settings and sends the summary when its time comes. What alarms reported comes from the history (`S.historyAlarms()`, `S.historyDetections()`); `joined-events.js` hands it each detection in the zones that were added by hand, and it notes cameras that are offline and time that Overwatch did not run. `S.summaryTakes(alarm)` tells `incident-reports.js` and `detection-reports.js` whether what that alarm reports is in the summary too; it never changes who gets the alarm's own emails (D-112). `core/summary-email.js` writes the email and the content of the PDF, which `incident-pdf.js` draws. It is made of the visits of `visitsIn()` in `detection-email.js`, as blocks for the email and as rows for the PDF and the History (D-120), and `core/small-pictures.js` makes smaller copies of the pictures, beside the originals (D-108). Settings: `/ow/alarm-summary` (administrators), on the page of `features/reports/`. Tests: `scripts/test-alarm-summary.js`.

Severity (D-115): `core/severity.js` decides whether a detection is "alarm", "check" or "ordinary" and why; it only calculates. `core/severity-now.js` gives it the settings of the Reports page, who is home and the time. `detection-visits.js` and `joined-events.js` keep `level` and `why` with each detection when it begins, and `detection-reports.js` emails only what needs checking, unless the alarm has `detection_reports.email_all`. Tests: `scripts/test-severity.js`.

Why a report was sent (D-110): `core/report-reason.js` writes "Why you got this" for the alarm, detection, summary and daily reports. `again` on a queued report says that someone sent it again from the History. Tests: `scripts/test-report-reason.js`.

Links without a sign-in (D-109): for a report that is too big, the alarm, detection and summary reports ask `S.shareReport(file)` in `core/shared-reports.js`, which copies the PDF to `ha-overwatch/shared/<random code>.pdf` in the media folder, remembers it in `config/shared_reports.json` and returns the address `/api/ha_overwatch/shared/<code>` at Home Assistant. `public_links` in `config/incident_settings.json` turns it on, through `POST /ow/alarm-summary`. `GET /api/ha_overwatch/reports` answers `shared: true` once Home Assistant has loaded the view. Tests: `scripts/test-shared-reports.js`.

History (D-092): `core/history.js` is told by `incident-reports.js`, `detection-reports.js`, `device-changes.js` and `notify-send.js` what happens and what is sent, and keeps it through `core/history-store.js`. `incident-reports.js` runs a second `createAlarmIncidents()` for the alarms that do not report, without pictures. `routes/history.js` has `GET /ow/history`, `/ow/history/entry`, `/ow/history/file` (only the pictures and PDF that the entry itself names) and `POST /ow/history/send` and `/ow/history/settings`, administrators only. The page is `features/history/ow-history.js`. Tests: `scripts/test-history.js`.

"To check" (D-123): `core/review.js` keeps with each history entry its items (`look`, what `summaryContent()` has under "Look at these first" for it) when it is over, and the ticks (`reviewed`: item id to name and time). An item has the id of its entry; what only an Alarm Summary knows has `night-<ms>.<more>`. `GET /ow/history/review` lists them, `?id=` gives one with its reasons and pictures, and `POST /ow/history/review` ticks or unticks, administrators only. `alarm-summary.js` links each line to `<the add-on's page in Home Assistant>?overwatch=<item>`; Home Assistant keeps that through its sign-in, and `reviewFromLink()` in `features/history/ow-review.js` reads it from the page around the add-on's frame.

PINs (D-048): `core/alarm-pins.js` keeps the people and their hashed PINs, limits guesses and decides which switches need a PIN; `core/alarm-pin-guard.js` applies that to a request. The alarm's setting is `ask_pin`, the people are in `config/alarm_pins.json` (readable by the server only). `POST /ow/call-service` (turning a switch off) and `POST /ow/alarms/timer` take a `pin` and answer 403 with `pin: "needed"` or `"wrong"`, or 429 with `"blocked"`. In the browser every disarm by a person goes through `owDisarmByPerson()` in `features/alarms/ow-alarm-pin.js`, which shows the keypad when the server asks. `owCallSwitch()` stays for arming and for the browser's own cascade. `/ow/alarm-pins` (list, add or change) and `/ow/alarm-pins/remove` are for administrators. Tests: `scripts/test-alarm-pins.js`.

Instant alerts (D-053): `S.alarmWatchers` tells `core/notify-send.js` which alarms are Triggered; `core/alarm-alerts.js` decides what is new and remembers it in `alarm_alerts.json`. Each target in the alarm's `alert` setting (`targets`, `critical`, `picture`, `buttons`, `minutes`) gets the words through its `notify` service, and phones (`notify.mobile_app_*`) then get the same notification (same `tag`) with a picture from `core/alarm-pictures.js`, kept 7 days in the media folder. `core/alert-picture.js` decides which: the camera that detected something, by its still, its live video or its small stream, and only then another camera in the zone, with a note (D-140; tests: `scripts/test-alert-picture.js`). A pressed button arrives as Home Assistant's `mobile_app_notification_action` event; its id, `OW|kind|ids|time sent|minutes`, holds everything needed, so it works after a restart. `core/notify-buttons.js` acts on it. `POST /ow/notify-test` (administrators) sends a test. A Notify action in the Automation Editor stores the same settings in `phone` (plus `camera`); the generated sequence sends the words and then fires `ha_overwatch_notify`, which `notify-send.js` answers. On an Apple device (from the device registry) `fromOverwatch()` in `core/notify-message.js` makes Overwatch the sender (D-126).

Still pictures for reports and alerts go through `S.fetchReportStill` in `core/camera-snapshots.js`: 12 s, one request for everyone who wants the same picture or a smaller one, and fewer dashboard snapshots at once meanwhile. `core/first-picture.js` decides when to ask for the small stream's still (`S.saveLowPicture`, D-097). Tests: `scripts/test-camera-snapshots.js`.

Pictures from live video (D-084): `GET /api/ha_overwatch/still/<camera>` (`still.py`) holds each keyframe until another agrees with it, or the camera's own still picture does, and answers with how long ago it was taken (`X-Overwatch-Picture-Age-Ms`). `picture_check.py` does the comparing, with Pillow only. Without a good one it answers with an error and the add-on uses a still picture. The live pictures of phone alerts (`camera.py`) only skip partly green ones, because they must keep up. Tests: `scripts/test-picture-check.py`.

What an iPhone shows when an alert is opened (D-064): `S.alertCamera()` in `core/live-camera.js` posts the picture to `/api/ha_overwatch/alert-camera` (administrators only) in the integration, which answers with the camera entity to name in the notification, `camera.overwatch_alert_<camera>`. There is one for each camera an alert has used, hidden, in `camera.py`. It has no live video feature, so the app asks for its MJPEG pictures: the alert's picture first, then one a second from the keyframes of the low-res live video, or still pictures when there is no live video. Without the integration's answer the notification names the live camera itself.

## Front end (`overwatch/`)

Classic scripts sharing globals, loaded in this order by `index.html` (and `cameras.html`, which omits the Automation Editor):

| File | Scope |
| --- | --- |
| `modules/ow-utils.js` | Helpers needed before the runtime (`escapeHtml` ...) |
| `modules/ow-door-pins.js` | Door pin schema, multi-zone doors |
| `modules/ow-floors.js` | Floor CRUD, active floor, multi-panel layouts |
| `features/settings/*.js` | Settings panel: opening and building it, one markup function per tab, event wiring (see its README) |
| `features/floors/ow-floor-config.js` | Floor config panel, creating zones from HA areas |
| `features/camera-merges/ow-camera-merge.js` | One camera from several integrations (D-091): the suggestion, the page to check it, a merged camera's settings in the Zone Editor (see its README) |
| `features/device-inbox/ow-device-inbox.js` | Devices to sort out (D-069): the page, "You decide" in the zone editor, the number on the sidebar |
| `features/zone-links/ow-zone-links.js` | The page "Joining detections" (D-094), administrators only (see its README) |
| `features/reports/ow-reports.js` | The Reports page (D-105), administrators only: Alarm Summary, the size of report emails, Daily Report, and the way to "Joining detections" (see its README) |
| `features/history/ow-history.js`, `ow-review.js` | The History page (D-092) and its part "To check" (D-123), administrators only (see its README) |
| `core/ow-draggable.js` | `makeDraggable`: drag a floating panel by its title bar |
| `core/ow-phone.js` | Whether this is a phone, and the menu that the sidebar is there (D-137); looks in `styles/20-phone.css` |
| `modules/ow-sidebar.js` | Sidebar collapse and expand |
| `modules/ow-toast.js` | Save toasts |
| `modules/ow-log.js` | Connection and event log, server health checks |
| `modules/ow-pins.js` | Map pins (lights, sirens, cameras), tap actions, animation |
| `features/map-icons/ow-pin-merge.js` | Merging map icons that touch at the current zoom, and what a tap on a merged icon does (D-061) |
| `features/map-icons/ow-one-light.js` | One light icon for a whole zone, chosen under its devices in the Zone Editor (D-062) |
| `features/zone-editor/*.js` | Zone Editor panel: rendering, one markup function per panel, wiring per panel, and the device list of a zone (`ow-zed-devices.js`, D-070, D-080; tests: `scripts/test-zone-devices.js`), touch on the map (`ow-zed-touch.js`) and the phone layout (`ow-zed-phone.js`, D-116) (see its README) |
| `modules/ow-alarms.js` | Alarm Manager UI |
| `modules/ow-camera-live.js` | Live camera player (`window.OWLive`): asks for the HLS stream, plays it with built-in HLS or on-demand `hls.js`, falls back to snapshots; corner badge (green dot live, camera icon snapshot, `OWLive.setBadge`); fallback reasons logged once, no pop-up; per-device Live/Snapshot preference |
| `core/ow-camera-merges.js` | What a merged camera means for one entity: which copy to show, which sensor counts (D-091). Dashboard and server |
| `core/ow-camera-source.js` | An integration's name, and a device's serial number and MAC addresses. Dashboard and server |
| `core/ow-device-status.js` | Which sensors are about the device itself (battery, connection), which neither light a zone nor set off an alarm, and their words (D-089). Dashboard and server |
| `core/ow-ha-filters.js` | Which entities of an HA area a zone can use, and as what. Only the server uses it, for the devices to sort out and the Daily Report |
| `core/ow-app-state.js`, `core/ow-app-config.js` | Dashboard runtime, formerly `app.js`, part 1: shared state, config loading, zoom and pan, polling |
| `features/zones/ow-zones-data.js` | Zone storage, groups, pins, undo |
| `features/alarms/ow-alarm-zone-state.js` | Alarm and zone state computation, sync to HA |
| `features/alarms/ow-alarm-members.js` | Which zones an alarm covers, stored as ticked: everywhere, floors, groups, zones (D-018) |
| `features/alarms/ow-alarm-rows.js` | Alarm rows, their zones and timers in the status overlay, countdown in the status bar |
| `features/zones/ow-zone-render.js`, `features/zones/ow-zone-popup.js` | Floor plan SVG, zone state logging, zone popups |
| `core/ow-ha-client.js` | Browser HA connection (WebSocket or direct-mode polling) |
| `features/search/ow-search.js`, `features/status-bar/ow-status-dropdown.js` | Search, and the status bar with its full-page overlay (D-042) |
| `core/ow-app-init.js` | Bindings, start-up and view mode; loads last of the runtime parts |
| `features/cameras/*.js` | Camera wall, in four parts sharing `window.OW_CamInternal` (see its README): grid driven by triggered zones; in Live mode tiles, pop-up and full screen play video through `OWLive` (`syncTileLive` for tiles: plain HLS without low latency, started one at a time, because a browser allows only six connections to the add-on port), else snapshots |
| `features/pickers/ow-group-floors.js` | The rule for a group with zones on several floors: its rows, what is stored and which zones it means (D-059). Also used by the server |
| `features/pickers/ow-on-off-picker.js` | Picking a toggle, switch or sensor and on or off, shared by the alarm editor and the Automation Editor |
| `features/automations/*.js` (loaded last) | Automation Editor (admin only). The files share state through a private object; see `features/automations/README.md` |
| `styles/01-base.css` ... `styles/14-zone-devices.css` | All styles, split from `style.css` by section and loaded in number order (base, zone editor, map and search, settings, entity search, log, zone controls, cameras, layout, Alarm Manager, notifications, zone pop-up, devices to sort out, device list of a zone). Fonts and text sizes are variables in `01-base.css` (D-063). Order matters: later files win on equal specificity |
| `modules/*.html` | HTML fragments for panels |

Changes made by one browser are picked up by others through `/ow/health`'s `dataVersion`, which bumps on every data write.

HA registry changes (new floors and areas, devices moved into an area) are picked up without a restart. The server's HA listener subscribes to `floor_registry_updated`, `area_registry_updated`, `device_registry_updated` and `entity_registry_updated`, refetches the registry once per burst (3 s debounce, 15 s at most), and swaps the new lists in only when all four have arrived. Each completed refresh bumps `haRegistryRevision` in `/ow/health`. When a dashboard sees it change, `onHARegistryChanged()` in `core/ow-app-state.js` re-reads the registry and creates zones for new areas on HA-linked floors. It adds no devices.

Merged cameras (D-091): `config/camera_merges.json` holds the merges, each with its views, copies, detection groups and the zones' lines from before; `config/camera_twins.json` holds how often two cameras detected together and which pairs are not the same. `server-modules/core/camera-merges.js` finds, makes, changes and undoes them, told of each detection by `ha-listener.js`. `GET /ow/camera-merges` is for every dashboard, without the undo data; `POST` is for admins (`action`: `plan`, `merge`, `change`, `separate`, `apart`). The chosen camera's id stays the camera's identity everywhere; only the stream or snapshot is taken from another copy (`working`, and `live` for video, as some integrations give Home Assistant only still pictures). `without` in a merge names the cameras that a person left out. The first sensor of a detection group stands for the group (`lead`), `speaker` is the copy whose state to go by, and `quiet` says that a copy does not count now. Automations get one template trigger for all copies of a detection (`stateTriggers` in `automation-scopes.js`). Test: `scripts/test-camera-merges.js`.

Devices to sort out (D-069): `server-modules/core/device-inbox.js` works out which devices are in the area of a zone but neither used nor ghosted anywhere (waiting), which ones a zone still uses though HA moved or removed them, and which are in no zone. `GET /ow/device-inbox` returns them and `POST /ow/device-inbox` adds, ghosts, moves, removes, keeps or ignores them (admins only); it edits only the entity lists of the zone file. Ignored and kept devices are in `config/device-inbox.json`. `/ow/health` gives admins `devicesToSortOut`, the number shown on the sidebar. The dashboard side is `features/device-inbox/`. Tests: `scripts/test-device-inbox.js`.

Door and lock log (D-074): `ha-listener.js` passes each state change of a door, lock or door cover in a zone or door pin to `core/door-log.js`, which keeps 30 days in `config/door_log.json`. `GET /ow/door-log?since=` lists entries newest first; the Log panel's Doors tab (`features/door-log/`) asks for it every 10 s while open. A lock, cover or button pressed through `/ow/call-service` is noted first, so the log names the dashboard. Tests: `scripts/test-door-log.js`.

Device changes (D-035): after each registry refresh, and every 10 minutes, `server-modules/core/device-changes.js` compares the devices in each HA-linked zone's area with the last look (kept in `config/device-changes.json`, 30 days) and records joins, leaves, new zones and entities a zone uses that HA removed or moved ("needs a decision"). `/ow/health` reports `deviceChangesSeq`; dashboards fetch new entries from `GET /ow/device-changes?since=` into their event log (Devices). Admins set an optional HA notification and the Daily Report (D-067: an HA notify entity or action, sent by `core/ha-email.js`, a time, a subject, and a text for targets that are not email accounts) in Settings > Zones. `collectReport()` gathers changes, what needs action, unavailable devices and zones without an area; `reportProblems()` adds the problems of the last day (D-103); `core/device-email.js` lays it out; these live in `config/device-changes-settings.json` and are read and written only by admins (`/ow/device-changes/settings`, `/ow/device-changes/test-email`). Tests: `scripts/test-device-changes.js`, run by the smoke test.

Problems in the Daily Report (D-103): `core/report-problems.js` turns what is known into rows, each with a count and what to do. Unsent alerts and reports come from the history, failed steps from `automation-problems.js`, the pause check from the alarm editor's own `problems()`. `core/app-health.js` (on `S.appHealth`) counts what nothing else kept: lost connections, time not running, uncaught errors, and pictures asked of each camera and missed; other parts tell it with `S.noteProblem(kind, key, { name, error })` and `S.problemSolved(kind, key)`. It is saved every 5 minutes, which is also how it knows for how long Overwatch did not run. Tests: `scripts/test-report-problems.js`.

Zone saves for one zone run in order through a per-zone queue. Shape edits (adding, moving, dragging or deleting points, and undo) use `saveZoneGeometry()`, which reads the zone as saved, replaces only its points and writes it back, so a shape edit can never change a zone's devices (D-029).

## Home Assistant integration (`ha_overwatch`)

Python package in `ha-overwatch/integration/ha_overwatch/` (`__init__.py`, `const.py`, `config_flow.py`, `switch.py`, `binary_sensor.py`, `sensor.py`, `alarm_control_panel.py`, `card.py`, `report.py`, `still.py`, `picture_check.py`, `camera.py`, `www/overwatch-alarm-card.js`, `www/overwatch-report-page.js`, `services.yaml`, `manifest.json`, translations, and the icon in `brand/`, where HA 2026.3 and later looks for it). The Dockerfile copies it to `/opt/ha-overwatch/integration/` (outside the served `/app`, D-031) and sets `OW_INTEGRATION_DIR`; on every start `writeCustomComponent()` in `server-modules/core/http-server.js` copies it to `/config/custom_components/ha_overwatch`, filling the integration key into `const.py` in place of `__OW_INTEGRATION_KEY__`. Run from the repo, the server finds it at `../integration/ha_overwatch`. `scripts/check-integration.sh` (part of the smoke test) compiles the Python, parses the JSON and checks the placeholder. Edit these files directly; a change reaches HA after the add-on updates and HA restarts. Entities include `switch.overwatch_zone_<id>`, `switch.overwatch_zone_group_<id>`, `switch.overwatch_zone_floor_<id>`, `switch.overwatch_zone_master`, `switch.overwatch_alarm_<id>`, `alarm_control_panel.overwatch_alarm_<id>` (mirrors that switch, D-040), `switch.overwatch_camera_*`, `binary_sensor.overwatch_zone_<id>_triggered` and group and master equivalents. It polls the add-on rather than being pushed to, which is why structure changes can take up to an hour to appear in HA.

Alarm card (D-043): `card.py` serves the one file `www/overwatch-alarm-card.js` at `/ha_overwatch/overwatch-alarm-card.js` and adds it to every HA page, with the integration's version in the address so browsers fetch it again after an update. Never serve the whole folder: `const.py` holds the integration key. The card (`custom:overwatch-alarm-card`, options `title`, `entities`, `steps`, `timed_disarm_only`, `hide_guests`, `hide_armed`, `hide_disarmed_zones_on`, `hide_disarmed_zones_off`, `hide_zone_list`, `hide_zone_words`, `hide_last_triggered`, `timer_disarm`) registers itself only after HA's own `home-assistant` element exists, because HA replaces the browser's element registry while it starts. Bump `version` in `manifest.json` when the card changes. Countdowns use Home Assistant's clock, from the `Date` header of that file, because a device's own clock can be wrong. After an update the new card can run before Home Assistant is restarted, so it checks that an action exists and otherwise asks for the restart.

## Layout (Phase 2, done)

```
ha-overwatch/integration/ha_overwatch/   the HA custom integration as real Python files (outside the served folder)
ha-overwatch/overwatch/                  served as /app in the add-on (was dashboard/ before 0.05.36.00)
  server.js                start-up only
  server-modules/          server code, never served as static files
    core/                  shared state (S), storage, HA listener, alarm logic, HTTP server
    routes/<feature>.js    the /ow/* routes, one file per feature
  core/                    dashboard runtime shared by every feature (state, config, HA client, start-up)
  features/<name>/         one folder per feature with a README: alarms, automations, cameras, floors,
                           search, settings, status-bar, zone-editor, zones
  modules/                 earlier feature modules not yet moved into features/ (pins, floors, alarms, log ...)
  styles/                  the stylesheet in nine ordered parts
```

Rules that came out of the split: a front-end feature too big for one file is split into several classic scripts. Either they share globals, cut at section boundaries (code that runs at load may only use names from parts already loaded, see `core/README.md`), or each is wrapped in its own function and they share state through one private object per feature (for example `window.OW_AutoInternal`, `window.OW_CamInternal`). A very long render function is split into a short function that builds the markup from one function per panel or tab, and one binder per panel (Settings, Zone Editor). Server code stays under `server-modules/` so it is never served as a static file; its routes are already one file per feature. No file is much over 800 lines.
