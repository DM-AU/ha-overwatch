# Alarms (`features/alarms/`)

| File | Contents |
| --- | --- |
| `ow-alarm-zone-state.js` | Alarm state helpers, zone fade, master alarm state, which side owns zone toggles (server or device), syncing zone state to HA, computing each zone's state, Fault detection (`isEntityFaulted`, `zoneFaultEntities`: sensors plus linked door/window pins), and `noteZoneLit`, which the renderer calls so any lit zone fades out when it goes dark |
| `ow-alarm-rows.js` | Alarm rows in the status overlay and the zone pop-up: state, zones, the three levels (D-106, `POST /ow/alarms/level`), switch, timer buttons, countdown, Stop. Also Pending and Triggered, the last-trigger notice, and the countdown in the status bar. Reads `/ow/alarms/timers` every 5 s (2.5 s when an alarm has an entry delay) and counts down locally |
| `ow-alarm-members.js` | Which zones an alarm covers: everywhere, floors, groups or single zones, stored as ticked (D-018). Pure functions, tested by `scripts/test-alarm-members.js` |
| `ow-alarm-pause-editor.js` | The "Pause when someone goes out" section of the alarm editor (D-047) |
| `ow-alarm-auto-editor.js` | The "Automatic level" section of the alarm editor (D-111), with the sensor lists of `ow-alarm-pause-editor.js` |
| `ow-guests.js` | The Guests switch in the status overlay, and the line that says what an alarm's rules say now (D-111) |
| `ow-alarm-alert-editor.js` | The "Alerts" section of the alarm editor (D-053), around the shared settings in `features/notifications/` |
| `ow-alarm-report-editor.js` | The "Incident report by email" section of the alarm editor (D-054) |
| `ow-alarm-react-editor.js` | "What it reacts to" (what each kind of detection does in each of three cases, D-099) and "Reports when not triggered" in the alarm editor (D-076) |
| `ow-alarm-set-steps.js` | An alarm's own actions as the steps of an action set (D-082). Pure, tested by `scripts/test-alarm-set-steps.js`. Using a set in an alarm is in `modules/ow-alarms.js` |
| `ow-alarm-pin.js` | `owArmByPerson()` and `owDisarmByPerson()`, which every arm and disarm by hand goes through (D-065), and the PIN keypad (D-048) |
| `ow-arm-check.js` | Arming an alarm by hand: asks what to do with zones that are off when only some are (D-106), and lists what is open or offline, with Arm anyway, Wait or Cancel (D-045). Used by the overlay and the Alarm Manager |

The Alarm Manager panel is `modules/ow-alarms.js`. How alarms and zones change each other lives on the server (`server-modules/core/alarm-rules.js`), which also computes alarm state (`/ow/alarms/effective`); see `docs/ARCHITECTURE.md`.
