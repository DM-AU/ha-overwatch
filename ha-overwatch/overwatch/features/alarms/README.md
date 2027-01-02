# Alarms (`features/alarms/`)

| File | Contents |
| --- | --- |
| `ow-alarm-zone-state.js` | Alarm state helpers, zone fade, master alarm state, which side owns zone toggles (server or device), syncing zone state to HA, computing each zone's state, the colour of a zone that is Detecting and the dots in the status list (`zoneDetectingLevel`, `zoneDotView`, `groupDotView`, D-150), Fault detection (`isEntityFaulted`, `zoneFaultEntities`: sensors plus linked door/window pins), and `noteZoneLit`, which the renderer calls so any lit zone fades out when it goes dark |
| `ow-alarm-rows.js` | Alarm rows in the status overlay and the zone pop-up: state, zones, the three levels (D-106, `POST /ow/alarms/level`), switch, timer buttons, countdown, Stop. Also Pending and Triggered, the last-trigger notice, and the countdown in the status bar. Reads `/ow/alarms/timers` every 5 s (2.5 s when an alarm has an entry delay) and counts down locally |
| `ow-alarm-members.js` | Which zones an alarm covers: everywhere, floors, groups or single zones, stored as ticked (D-018). Pure functions, tested by `scripts/test-alarm-members.js` |
| `ow-alarm-pause-editor.js` | The doors, sensors and alarms behind "Someone goes out" under "Automatic arming" (D-047, D-139) |
| `ow-alarm-letin-editor.js` | The gates and people behind "Someone is let in" there (D-145) |
| `ow-alarm-arming-editor.js` | "Automatic arming" in the alarm editor (D-149): the sentence, what disarms the alarm, when it arms again. Uses the two above and the automatic level. Tested by `scripts/test-alarm-arming-editor.js` |
| `ow-alarm-sensor-picker.js` | Choosing doors and movement sensors by floor, group, zone or one by one, as under "Where" (D-142). `expand()` gives all that counts now, for the server too (`core/alarm-sensors.js`). Tested by `scripts/test-sensor-picker.js` |
| `ow-alarm-auto-editor.js` | "Who's home, day and night" in the alarm editor: the automatic level (D-111). Also shows the doors and sensors of its own that an alarm from before D-149 can have |
| `ow-guests.js` | The Guests switch in the status overlay, and the line that says what an alarm's rules say now (D-111) |
| `ow-alarm-times-editor.js` | "How long a detection must last" in the alarm editor (D-127), and `OW_Stepper`, the number with a minus and a plus that the editor uses for every time |
| `ow-alarm-glance.js` | "When this alarm is armed": the steps until the alarm is triggered and after (D-127). Pure, tested by `scripts/test-alarm-editor-parts.js`, as is the next one |
| `ow-alarm-actions.js` | An alarm's actions as one list with the situations each runs in (`scopes`), and back to how they are stored (D-127) |
| `ow-alarm-alert-editor.js` | "When it is triggered" under Alerts of the alarm editor (D-053), around the shared settings in `features/notifications/` |
| `ow-alarm-report-editor.js` | "After the triggered event" under Alerts of the alarm editor (D-054) |
| `ow-alarm-react-editor.js` | "Reacts to" (what each kind of detection does in each of three cases, D-099, D-129) and "For what is set to Report" under Alerts in the alarm editor (D-076) |
| `ow-alarm-set-steps.js` | An alarm's own actions as the steps of an action set (D-082). Pure, tested by `scripts/test-alarm-set-steps.js`. Using a set in an alarm is in `modules/ow-alarms.js` |
| `ow-alarm-pin.js` | `owArmByPerson()` and `owDisarmByPerson()`, which every arm and disarm by hand goes through (D-065), and the PIN keypad (D-048) |
| `ow-arm-check.js` | Arming an alarm by hand: asks what to do with zones that are off when only some are (D-106), and lists what is open or offline, with Arm anyway, Wait or Cancel (D-045). Also `disarmAlarm()`, which follows the alarm's own choice for its zones (D-131). Used by the overlay and the Alarm Manager |

The Alarm Manager panel is `modules/ow-alarms.js`. Its editor is a flow of seven sections (D-127): Details (with the summary, always in sight), Where, What, Actions, Alerts, Automatic arming, Arming and disarming by hand. `stepHtml()` draws a section, `sectionHtml()` a row inside one, and `SECTION_SUMMARY` has the line each shows. While editing, all actions are in `draft.responses.shared` with `scopes`; saving puts an action for one situation back in the list of that situation. How alarms and zones change each other lives on the server (`server-modules/core/alarm-rules.js`), which also computes alarm state (`/ow/alarms/effective`); see `docs/ARCHITECTURE.md`.
