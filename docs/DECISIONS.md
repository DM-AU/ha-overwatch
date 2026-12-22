# HA Overwatch decision log

Append-only. Each entry: date, decision, reason. To change a decision, mark the old one Superseded and add a new entry; never edit history. Entries D-001 to D-009 came from the retired `docs/copilot/DECISIONS.md` (June 2026); D-010 onwards were consolidated in December 2026 from the July 2026 handover and the owner's answers.

## Workflow

**D-001 Small diffs through pull requests** (2026-12-21, supersedes the June rule "full-file outputs only").
Work happens on a branch, one task per PR, editing only what the task needs. Reason: regenerating 4,000-line files by chat silently dropped code and caused regressions.

**D-002 Ask one targeted question when blocked** (2026-06). Do not guess when a missing detail changes the solution.

**D-003 Stability over clever rewrites** (2026-06, reaffirmed 2026-12-21). Prefer staged refactors behind tests; no big-bang rewrite. Reason: the app runs live on wall panels and its rules exist mainly in the code.

**D-009 Project memory lives in the repo** (2026-06, reaffirmed 2026-12-21). `CLAUDE.md`, this file, `docs/ROADMAP.md`, `CHANGELOG.md` and GitHub issues hold the state, not chat history.

**D-013 Test on the live system** (2026-12-21). The owner is the only user and needs real devices to judge a change, so there is no staging add-on. CI must pass before merge, HA takes a backup before each update for rollback, and the PR lists which regression checks to run.

**D-014 Document as we go** (2026-12-21). Every PR keeps `CHANGELOG.md` (Keep a Changelog format) and the relevant docs current.

**D-024 A general-purpose app** (2026-12-21). HA Overwatch must be installable by anyone in their own Home Assistant. Nothing specific to one home or person goes in the repo: no names, entity ids, addresses, floor plans or tokens. Personal setup lives only in the data folder on the HA host.

**D-025 LAN only** (2026-12-21). Overwatch is not meant to be reachable from the internet; remote use goes through Home Assistant's own access. Security work still assumes any device on the LAN may be untrusted.

**D-026 Access model** (2026-12-21). The server decides access for every request. Admin access only through Home Assistant's own login (ingress). Wall tablets on the add-on port are paired once with a short-lived code from an admin screen and then stay paired until removed. The Home Assistant integration uses a key the add-on writes into it. The arm/disarm IP allow-list is enforced on the server and editable by admins only. Configuration files are never served as static files. Reason: any device on the LAN may be untrusted (D-025), and checks in the browser can be bypassed.

**D-015 Split code by feature** (2026-12-21). Each feature gets its own folder with its server routes, UI and README so it can be changed alone (Phase 2).

## UI

**D-004 Sidebar starts closed** on refresh (2026-06).

**D-005 Live lookups in editor fields** (2026-06). Entity and area fields search Home Assistant as you type.

**D-006 Doors can belong to several zones** (2026-06). Assign normally, optionally link more zones; keep the default simple.

**D-007 Admin UI may be compact; runtime UI must be obvious** (2026-06).

**D-016 Back button sits to the right of Save** in the Alarm Editor, matching Alarm Manager (2026-07).

## Triggers

**D-008 Filtering must not break real triggers** (2026-06). Any change to trigger-source filtering must be tested against a real door opening its zone and cameras.

## Alarm model

**D-010 Alarms are independent** (2026-07, confirmed by the owner 2026-12-21; superseded by D-038). Disarming one alarm never disarms a zone another Armed alarm still covers.

**D-011 Bypass beats every alarm** (2026-12-21; superseded by D-038). A zone bypassed manually from the zones list stays out of watch until cleared, or until every alarm covering it is Disarmed. Arming an alarm never clears a bypass. The status bar shows the bypassed zone count.

**D-012 Locked terminology** (2026-12-21; amended by D-039). Alarm: Disarmed, Arming, Armed, Pending, Triggered. Zone: Armed, Disarmed, Bypassed. Fault for unavailable devices. No enabled/disabled or active/inactive for alarms. Follows Home Assistant's alarm panel states and standard alarm terms.

**D-017 Away covers everything** (2026-12-21). The default Away alarm includes every zone and its membership cannot be edited. Home and custom alarms are editable.

**D-018 Dynamic scopes** (2026-07). Selecting a floor, group or zone stores that scope, so devices added later are included automatically, in alarms and in generated automation actions.

## Home Assistant

**D-019 HA can fully control Overwatch alarms** with two-way sync (2026-07).

**D-020 Rename propagation** (2026-07). Renaming an alarm updates its managed entity ids and generated automations, matching the Automation Editor's rename behaviour.

**D-021 Never touch the owner's own automations** (2026-07). Overwatch-managed automations are identified by stored id, never by name or description matching.

**D-022 Alarm responses are automations** built with the shared Alarm Response Editor, the same mechanism and UX as the Automation Editor; no duplicate editor (2026-07).

**D-023 HA card decided after a scope session** (2026-12-21). Likely a custom card, or stock cards combined, that can show many zones each with its own timers and states.

**D-027 Server connection to HA uses a maintained WebSocket library** (2026-12-21). The server's HA connection uses the `ws` package with HA's ping/pong heartbeat, reconnect with backoff and a full resubscribe after every login (`server-modules/ha-connection.js`). Server-side npm dependencies are allowed when they replace hand-written protocol code; keep them few, pinned in `ha-overwatch/package-lock.json`, and installed outside `/app` so they are never served. The front end stays dependency-free.

**D-028 Only real switch flips cascade** (2026-12-21). Overwatch switches hold their state in HA and are always available. A master, group or floor switch cascades to its members only on a change from on to off or off to on; changes through unavailable or unknown (HA restarting, integration reloading) never cascade. Entity attributes carry no per-poll timestamps, so HA records a change only when something really changed.

**D-029 Shape edits only change shape** (2026-12-21). Adding, moving or deleting a zone's points, and undo, change only the zone's points. They never add or remove its devices or change its other settings.

**D-030 HA changes apply without a restart** (2026-12-21). Overwatch follows HA registry change events. Background syncing from HA areas only adds devices to zones; removing devices stays a manual Sync in the zone editor.

**D-031 The HA integration is kept as real files** (2026-12-21). The `ha_overwatch` integration lives in `ha-overwatch/integration/ha_overwatch/` and is edited there, never embedded in JavaScript. It is installed outside the served app folder and copied into HA's `custom_components` by the server on start, which fills in the integration key.

**D-032 Live camera video is HLS through Home Assistant** (2026-12-21). The camera pop-up and full screen play live video from HA's `stream` integration (HLS), proxied through the add-on so it works on paired tablets and through ingress. Grid tiles stay on snapshots, so a tablet plays at most one video. If a camera cannot stream, or no picture arrives within about 12 seconds, the view falls back to snapshots on its own. Reason for the earlier failure, reconstructed from the code because it was never written down: the old live mode used HA's MJPEG proxy (`camera_proxy_stream`). For cameras without a native MJPEG feed (UniFi Protect, Reolink and most RTSP cameras) HA builds MJPEG by fetching a new snapshot for every frame, for every viewer, which pushed the camera system's snapshot API into rate limits (HTTP 429, still handled in the snapshot cache), froze streams (the old code needed a "live recycle" timer) and held one of the browser's six connections to the add-on per stream. HLS avoids all three: HA opens one RTSP connection per camera and every viewer shares short video segments fetched with ordinary requests. Browsers without built-in HLS load `hls.js` (pinned, served by the add-on from its npm folder, about 390 KB, fetched only when live video is first opened). This is a narrow exception to D-027's dependency-free front end: one pinned player library, loaded on demand, never on the main dashboard path. WebRTC through HA (lower latency) is a possible later step if HLS latency is not good enough.

**D-033 Live video on the grid too** (2026-12-21, supersedes the "grid tiles stay on snapshots" part of D-032 at the owner's request). One per-device setting, Live (default) or Snapshot, covers grid tiles, the pop-up and full screen. In Live, each grid tile plays its tile camera (the low-res camera where one is mapped) and falls back to snapshots on its own, retrying after two minutes. Snapshot mode exists so old tablets stay useful. All video stops while the screen is hidden.

**D-034 The Automation Editor opens at once and refreshes behind** (2026-12-21). The editor shows its panel immediately, with the list from the last open (or a loading note on the first open after a page load), and refreshes from HA in the background; HA stays the source of truth. A refresh never redraws over an editor the user has opened, and "Export all" waits for it. If HA cannot be reached, the last list stays with a warning. The server reads HA's automations file itself, parsed in full with the `yaml` package (allowed under D-027) and cached until the file changes, instead of one REST call per automation, each of which made HA re-parse the whole file.

**D-035 Device changes are reported by the server** (2026-12-21). The server, not each dashboard, compares the devices in every HA-linked zone's area after each HA registry change (and every 10 minutes), and records devices that joined or left, new zones made for new areas, and entities a zone still uses that HA removed or moved to another area ("needs a decision"). D-030 still holds: new devices are added automatically, removals stay a manual Sync. Changes reach admins three ways, as the owner chose: each dashboard's event log (Devices), an optional HA notification (off by default), and a daily email at a set time through one of HA's own notify services, sent only on days with changes or while a device a zone uses is unavailable (listed in the email), from an editable template. Overwatch never stores mail credentials.

**D-036 Camera tiles follow each camera's shape** (2026-12-21, issue #53). The grid lays tiles out in rows that keep the cameras' order (pinned and most recent first, as before) and each camera's aspect ratio, choosing the row split with the largest product of tile areas, which uses the screen well without letting one tile dwarf the rest. Order is kept rather than packed by shape because the order carries meaning. Shapes are learned per device from loaded snapshots and video and kept in localStorage (`ow_cam_aspects`); 16:9 is assumed until a picture arrives. The layout is recomputed only when the camera set, the grid's size or a learned shape changes, never per state event. A per-device setting keeps the old equal grid.

**D-037 Live tiles share six connections** (2026-12-22). Everything a page loads from the add-on goes through the browser's six connections to its port, so the camera wall keeps snapshot polling out of the way of video: no snapshot for a tile whose video plays or starts, never a second request on one still loading. Players catch up when far behind or stuck, but only within video already downloaded (a seek past it cancels the segment being loaded; changed 0.05.36.15), and each device may cap its number of live tiles (default all).

**D-038 Zones are the truth and alarms follow them** (2026-12-22, the owner; replaces D-010 and D-011). Arming an alarm arms every zone in it, also one disarmed by hand; disarming it disarms every zone in it, also one shared with another alarm. After any zone change each alarm works out its own state: Armed when all its zones are, Partial when it is on and some are not, Disarmed when none is. A Disarmed alarm turns on only when it is armed or all its zones become armed, so arming one zone never turns an alarm on. A trigger runs an alarm's "while armed" actions when the alarm is on and the zone Armed, and its "while disarmed" actions otherwise. Reason: a newer instruction should always count, whether it comes from a person, a dashboard or an automation, and one that arms every zone directly must give the same result as arming the alarm. The master, group and floor switches are commands to their zones; their own state says nothing about the zones. Because HA reports no change when a switch is already on, the integration sends an event for every command, so a Partial alarm can be armed again.

**D-039 Partial, no Bypassed** (2026-12-22, the owner; amends D-012). Alarms gain the state Partial. Zones are only Armed or Disarmed; Bypassed is dropped because a zone disarmed by hand is no different from any other Disarmed zone (D-038). The alarm state sensors say `armed`, `partial` and `disarmed` instead of `armed_full` and `armed_partial`.

**D-040 Alarm panels mirror the alarm switches** (2026-12-22; Partial's state changed the same day by the owner). Each alarm has a Home Assistant alarm panel beside its switch. The panel keeps no state: on or off is the switch, so the two cannot disagree. Home Assistant has no Partial state, so Partial shows as `armed_custom_bypass`, its state for "armed with some zones left out", with attributes `partial` and `disarmed_zones`. `armed_away` means every zone is Armed and is the only arming mode, so a Partial alarm can be armed fully from the panel. A panel is unavailable while the add-on cannot be reached, because arming would then arm no zone. The dashboard's automatic choice of an alarm panel skips Overwatch's own, which only repeat what it already shows. The switches stay until the owner's automations have moved.

**D-041 Alarm timers run in the add-on** (2026-12-22, the owner). A timer belongs to one alarm and is saved with its end time in `alarm_timers.json`, not as a Home Assistant timer helper, so nobody has to create helpers and it survives a restart of either side. The first press disarms an alarm that is on, to arm again later, or sets a time to arm a Disarmed one; each press adds its amount. Stop returns the alarm to how it was before the timer, including which zones of a Partial alarm were Armed. A newer instruction to the same alarm cancels its timer; disarming a different alarm that shares zones does not. A timer that ends while Home Assistant is away waits for it to return. Home Assistant sees and controls timers through the alarm panels and three actions.

**D-042 One status bar, and each camera decides for itself** (2026-12-22, the owner asked for the joined bar). Alarms, zones and cameras share one status bar that opens a full-page overlay: alarms, each expandable to its zones, and areas with their zones and cameras. A camera shows or not by its own switch. The "all cameras", group and zone camera switches are commands to their cameras, as with zones in D-038; their own state is not consulted, except that a pinned camera in no zone also follows "all cameras", because that command does not reach it.

**D-043 The Home Assistant alarm card ships with the integration** (2026-12-22, the owner asked for it). A plain JavaScript dashboard card, served and loaded by the integration, so there is nothing to add under dashboard resources and card and integration always match. It uses only the alarm panels and the three timer actions (D-040, D-041) and never contacts the add-on, so Home Assistant's own users and history apply. It says Arm, Armed and Partial, not Home Assistant's "Away" and "custom bypass". Choosing alarms for a card is not a permission: any Home Assistant user who can control entities can control the others elsewhere. The same goes for `timed_disarm_only`, a setting on each card that hides every button that would leave an alarm Disarmed with no end (Disarm, Stay Disarmed, and Stop on a countdown to arm).

**D-044 Entry delay, instant zones, time Triggered and trigger notices** (2026-12-22, from the alarm spec the owner approved). All are per alarm, decided on the server and off by default, so an alarm without them is Triggered exactly while an armed zone detects something. With an entry delay a trigger makes the alarm Pending; it goes off when the delay ends even if the sensor has cleared, unless the alarm, or every zone that set it off, is disarmed. Further detections do not extend the delay, and an instant zone ends it at once. "Stay Triggered" counts from the last detection. Alarms are judged one by one: a second alarm that covers the same zone without a delay goes off at once. The `triggered_armed` sensors turn on when the alarm goes off, not while Pending, so response automations wait for the delay. A notice of the last trigger stays until dismissed. Pending, Triggered and notices survive a restart, and nothing is decided while Home Assistant has not reported the switches.

**D-045 Leaving delay, and arming with something open** (2026-12-22, from the alarm spec the owner approved). The leaving delay is per alarm and off by default. It applies when a person arms (Home Assistant names a user behind the change), not an automation, because then nobody is there to leave. The switches turn on at once; the zones the alarm just armed are simply not watched, for any alarm, until the delay ends, and zones that were already armed stay watched. A newer instruction for a zone takes it out of the delay. A door or window that is open when its zone is armed, by anyone, is not watched until it closes, so an automation can arm with a window open without a false alarm. Only doors and windows: movement seen while arming still counts. Arming an alarm on a dashboard lists what is open or offline first; the server decides what is on that list, and if it cannot be asked the alarm is armed. The map and the status bar still show the zone itself as triggered while its door is open.

**D-046 Alarm editor in sections, scopes stored as ticked** (2026-12-22, the owner asked for the tidy-up). Every setting of an alarm is a section with a summary, closed until opened. The editor now follows D-018: a ticked floor or group is stored as such, and taking one zone out splits it into the parts that stay. Ticking every zone of a group one by one is not the same as the group, and shows as partly ticked. Existing alarms are not converted, because adding zones to someone's alarm without asking could arm more than they expect. D-017 also holds in the editor: Away has no zone choice.

**D-047 Pause when someone goes out** (2026-12-22, from the alarm spec the owner approved). A pause is an ordinary "disarm for" timer (D-041), so zones follow it as they do any disarm (D-038) and other alarms covering them are Partial meanwhile. It needs movement seen by a chosen inside sensor up to 60 seconds before a chosen door opens; only changes really seen count, never a device coming back online. It never silences an alarm that is Pending or Triggered, does not undo an arming still in its leaving delay, and starts no timer on a Disarmed alarm. A pause only lengthens a running "disarm for" timer, never shortens it.

**D-048 A PIN for each person** (2026-12-22, from the alarm spec the owner approved). Which alarms ask is set per alarm and nobody is asked until someone has a PIN, so nothing changes until both are set. The server decides and checks: a PIN is needed when a dashboard request would take an Armed zone out of an alarm that asks and is on, whichever switch is used for it (alarm, zone, group, floor, all zones or another alarm), or would keep such an alarm Disarmed for longer. More time on the same alarm within a minute of the PIN does not ask again. A PIN is an addition to pairing and the allow-list (D-026), not instead of them. Because the PIN says who it is, no two people can have the same one. It covers Overwatch's own dashboards only: Home Assistant has its own users, so its panels, card, automations and actions do not ask, and someone signed in to Home Assistant can disarm there without one. PINs are stored as salted hashes, never returned, and guesses are limited per device.

**D-049 Zone triggers are pushed to Home Assistant** (2026-12-22). The zone trigger sensors were only as fresh as the integration's 5-second poll, so every automation started by a zone was up to 5 seconds late. The add-on now fires an event on Home Assistant's bus, over the connection it already has, with the zones that changed. The integration still owns the entities, so nothing can be left behind by a direct state write, and the poll stays to correct anything missed and to show Fault when the add-on stops.

**D-050 Disarming stops an alarm's sirens** (2026-12-22, the owner asked for it). When an alarm that went off is disarmed, or every zone that set it off is, the server turns off the sirens in its actions straight away, whatever their "Silence" setting, and once more 8 seconds later because Home Assistant hears of a trigger up to 5 seconds late and may start one just after. It sends this without looking at the siren's state, because many sirens never report one. Left on: a siren used by another alarm that is still Triggered, and one that reported being on before the alarm went off. A switch chosen as a siren counts as one. Scripts and automations that an alarm runs are not undone: Overwatch cannot know what they started. When an alarm clears without being disarmed, the "Silence" setting decides, as before.

**D-051 Alarms in the Automation Editor** (2026-12-22, from the alarm spec the owner approved). An Arm/Disarm action keeps the alarms it uses by id (`alarm_ids`), next to the zone and group switches it always had (`entity_ids`), so an automation made earlier opens, saves and runs exactly as before. The four alarm states that existed keep their stored names and what they generate, only their labels are clearer; new states were added beside them. An action uses the alarm's switch, so arming one follows the same rules as anywhere else (D-038), without a leaving delay (D-045) or a PIN (D-048). Renaming an alarm regenerates the Automation Editor's automations that use it, found by the draft stored under their own id (D-021).

## Deferred

- Live camera video: retested and brought back in December 2026, see D-032.

**D-052 Camera grid order** (2026-12-22, the owner's rules, issue #109). Pinned cameras come first, then the rest by each device's "Camera order" setting: detection time earliest first (default), latest first, or arranged by zone. Arranged by zone keeps cameras of one floor, zone group and zone together (an ungrouped zone is its own group); either the floor and group that detected first go first, or the numbers do and detection time only breaks ties, so a right-hand zone that detects first cannot push a left-hand one right. Inside a group, zones follow their Camera order number and cameras theirs, lower further left. The numbers belong to the zones and groups (`grid_order`, and `camera_order` per camera in a zone) and floors use the floor list order, so every dashboard agrees. Numbers may repeat and have no limit; a missing number sorts after all numbers; ties fall to detection time, then name. A camera in several zones always takes its place from one of them, whichever triggered it: the zone giving it the lowest Order number, else the first zone in the zone list that has it (changed 0.05.36.45: taking the zone that triggered it made shared cameras swap places as zones started and cleared). A detection time is when the camera began showing, not each new trigger. ui.yaml's old `cam_sort_order: recent_first` was only a default written back, so it no longer counts.
