# Server core (`server-modules/core/`)

`server.js` used to be one 4,000-line file. It now holds only start-up (requires, port and folders, access control, helpers, config loading) and then loads these parts, in this order:

| File | Contents |
| --- | --- |
| `zones-pins-floors.js` | Zones, map pins, floors and alarm storage, door pin links, triggered-zone snapshots |
| `alarm-rules.js` | How alarms and zones change each other (D-038). No I/O; `ha-listener.js` feeds it HA events and does its writes |
| `alarm-timers.js` | Alarm timers with saved end times (D-041). No I/O; `ha-listener.js` loads, saves and ticks it |
| `door-log.js` | The door and lock log (D-074). No I/O; `ha-listener.js` feeds it state changes and saves it, `routes/states-services.js` serves it and notes dashboard presses |
| `ws-frames.js` | WebSocket frames for the browser's proxy to HA (#220): whole frames cut from chunks, masked frames to HA. No I/O; `ha-listener.js` uses it |
| `zone-timers.js` | Disarm one zone for a while (D-073). No I/O; `ha-listener.js` loads, saves and ticks it, as `S.zoneTimers` |
| `alarm-choices.js` | What an alarm does with each kind of detection in its three cases, and the conversion of alarms saved before them (D-099). No I/O |
| `alarm-triggers.js` | When an alarm is Pending or Triggered, and trigger notices (D-044). No I/O; `alarm-state.js` feeds it |
| `alarm-lasting.js` | How long a detection must last before an alarm counts it, and "seen again within" (D-127). No I/O; `alarm-state.js` feeds it |
| `detection-lengths.js` | How long detections lasted in the last days, from Home Assistant's history, for the alarm editor (D-127) |
| `alarm-sirens.js` | Stops an alarm's sirens when it is disarmed (D-050), and sounds them again until then (D-128). No I/O; `alarm-state.js` feeds it |
| `alarm-arming.js` | What is not watched yet after arming: leaving delays, open doors (D-045). No I/O; `alarm-state.js` uses it, `ha-listener.js` reports changes |
| `alarm-incidents.js` | Records an incident from the first detection until every alarm in it is over (D-054). No I/O; `incident-reports.js` feeds it |
| `report-words.js` | The words and colours of every report for what was detected and for the state of alarms and zones (D-098). No I/O |
| `severity.js` | How much a detection matters and why, and who is still emailed about it (D-115). No I/O |
| `severity-now.js` | The same for the live home: the settings, who is out and the time |
| `report-blocks.js` | What the alarm and detection reports share: the facts of "Why you got this", visits as blocks, which pictures fit, and their HTML and text (D-119). No I/O |
| `incident-email.js` | An incident as subject, text and HTML. No I/O |
| `first-picture.js` | The picture of a detection: tried again when it fails, and from the live video too when it is slow or small |
| `incident-pdf.js` | The same content as a PDF, drawn with `pdfkit`. Also draws the detection report's |
| `text-decoder.js` | Stands in for the text formats that the add-on image's Node cannot decode, which `pdfkit` needs |
| `incident-reports.js` | Joins the two to alarms, cameras and HA: who armed and disarmed, sending and retrying, the link when a report is too big, the test report, deleting old pictures |
| `detection-visits.js` | Detections reported without an alarm (D-076): the settings, their limits, what is one visit and who has been told. No I/O |
| `detection-email.js` | Such a report as a phone message, an email and the content of its PDF. No I/O |
| `detection-reports.js` | Joins the two to zones, cameras and HA: pictures, sending and retrying, the test report |
| `zone-links.js` | Which zones someone can walk between: those that touch on the floor plan, and a person's corrections (D-094). No I/O |
| `event-path.js` | The path of an event through the zones, and whether it was probably two people (D-094). No I/O |
| `joined-events.js` | Joins the two to what a person chose, remembers what every zone detected lately and the way to an alarm, suggests stairs |
| `pdf-path.js` | Draws the path on the floor plan for `incident-pdf.js` |
| `alarm-summary.js` | The Alarm Summary (D-105): its settings, collecting what no alarm reports, sending it |
| `summary-email.js` | What the summary says, as an email and as the content of its PDF. No I/O |
| `picture-room.js` | Keeps the folders of report pictures within their room, for as many days as possible (D-113) |
| `small-pictures.js` | Smaller copies of pictures for the Alarm Summary, with djpeg and cjpeg (D-108) |
| `shared-reports.js` | Links that open one report without a sign-in, for a report that is too big to email (D-109) |
| `report-reason.js` | "Why you got this" in every report: what sent it and where to change that (D-110) |
| `who-changed.js` | Who or what turned an alarm or zone switch (D-065). No I/O; `ha-listener.js` feeds it, `incident-reports.js` uses it |
| `ha-email.js` | Sends a message to an HA notify entity or action, with HTML and pictures for SMTP (D-055) |
| `alarm-pause.js` | "Someone goes out" (D-047), called a pause in the code. No I/O; `ha-listener.js` feeds it state changes and `alarm-timers.js` runs the pause |
| `door-flicker.js` | A door sensor that reports closed and open again at once did not see a door open (D-152). No I/O; `ha-listener.js` feeds it |
| `gate-access.js` | "Someone is let in" (D-145): what an access event means and which alarms it disarms. No I/O |
| `gate-access-run.js` | Runs `gate-access.js` on the live home; started by `ha-listener.js`, which also uses its `doorName()` |
| `alarm-auto.js` | Alarms that change their own level, and Guests (D-111). No I/O |
| `alarm-auto-run.js` | Runs `alarm-auto.js` on the live home; started by `ha-listener.js`, as `S.alarmAuto` |
| `zone-trigger-push.js` | Tells HA at once which zones started or stopped detecting (D-049), and which alarms changed (D-132). No I/O; `ha-listener.js` feeds it and sends |
| `alarm-pins.js` | People, their PINs, guess limits and which switches need a PIN (D-048). No I/O |
| `alarm-pin-guard.js` | Applies `alarm-pins.js` to dashboard requests and notes whose PIN was used |
| `json-file.js` | Reads and safely replaces a small JSON file in `config/` |
| `alarm-state.js` | Alarm effective and triggered state, zone groups. Push a function on `S.alarmWatchers` to hear, after every check, which alarms are Pending or Triggered and why |
| `ha-registry-states.js` | Name slugs, HA registry cache and refresh, one-off HA WebSocket requests, the server's copy of HA states |
| `camera-snapshots.js` | Camera snapshot cache and queue, live stream setup, the `automations.yaml` block splitter |
| `alarm-alerts.js` | When an alarm that goes off is worth an instant alert, and to whom (D-053). No I/O |
| `sensor-groups.js` | Which sensors in a Home Assistant sensor group are on, for alerts, reports and doors open when a zone is armed. No I/O |
| `detection-kind.js` | What a sensor detects: person, animal, vehicle, motion, door, window, smoke, gas or nothing an alarm acts on (D-085). No I/O |
| `notify-message.js` | What a phone notification says, its options for the phone apps, and its buttons. No I/O |
| `notify-send.js` | Sends notifications: alarm alerts, the picture that follows, "Send test", replies to buttons |
| `alert-picture.js` | Which camera's picture goes with a phone alert: the one that detected something, in every way there is, before another (D-140). No I/O |
| `live-camera.js` | The camera a phone plays live: the low-res one when there is one, started as the notification goes out, and the camera that shows an alert's picture first (D-064) |
| `notify-buttons.js` | What a pressed notification button does, and when it is refused |
| `alarm-pictures.js` | Which cameras a zone has, and saving a small picture of one in HA's media folder, for alarm messages |
| `automation-monitor.js` | Starts the check for automation problems, the access policy sets |
| `automation-problems.js` | What went wrong in an automation, in plain English, from Home Assistant's traces (D-077). No file or network access of its own |
| `http-server.js` | The route context, the HTTP request handler, static files, `listen`, the custom component writer |
| `ha-listener.js` | The server-side HA state listener, the switch cascade, the browser WebSocket proxy |
| `alarm-responses.js` | Managed alarm response automations, automation action controls. Saving alarms sends HA only the automations that differ from its own file |
| `automation-builder.js` | Builds HA automation configs from Overwatch drafts |
| `automation-scopes.js` | What the floors, groups, zones and devices ticked in a step stand for, and whether an automation was changed in Home Assistant (D-078) |
| `automation-sync.js` | Sends Home Assistant the automations that a changed zone, group, floor or device changes (D-078) |
| `action-sets.js` | Action sets (D-082): storing them, replacing a use by the set's steps, and the automations that turn off what they turned on |
| `action-set-sync.js` | Where action sets are used, and carrying a saved or deleted set over to those alarms and automations |
| `device-changes.js` | Devices that joined or left zones after HA registry changes, the optional HA notification and the Daily Report (D-035, D-067) |
| `camera-merges.js` | One camera from several integrations (D-091): finding them, merging, changing, separating |
| `device-inbox.js` | Devices to sort out: what waits to be added or ghosted, moved or is gone, and doing what is chosen (D-069) |
| `history.js` | The history of alarms and reports: what goes in, one entry for the page, sending a report again (D-092) |
| `history-store.js` | The files of the history, by month. Knows nothing of alarms |
| `device-email.js` | The Daily Report as HTML. No I/O |
| `report-problems.js` | The problems in the Daily Report, in words, with what to do (D-103). No I/O |
| `app-health.js`, `app-health-watch.js` | What went wrong with Overwatch itself, counted for the last two days (D-103); the second runs it and puts `noteProblem` on `S` |

The `/ow/*` routes themselves are in `../routes/`.

## How the parts share names

Each part runs once, in order, as if it followed on in the old single file. A name used by more than one part (including `server.js`) lives on one shared object, `S` (`shared.js`):

- Shared state and constants are always read and written as `S.name` (`S.dataVersion`, `S.haListenerConnected`, `S.DATA_DIR` ...).
- A function is declared normally in its own file and called there by its plain name. If another file calls it, its file assigns it at the top (`S.loadZones = loadZones;`) and the other file calls `S.loadZones()`.
- Node modules (`fs`, `path` ...) are required in each file that uses them.

Rules when editing:

- Code that runs while a part loads (outside any function) may only use names from earlier parts. Functions may use any part's names, because they run after everything has loaded.
- When you move a function or add one that another part calls, add it to the `S.name = name;` list at the top of its file.
- Use `S.APP_DIR` rather than `__dirname`, which in this folder is not the app folder.
