# Door and lock log (`features/door-log/`)

Who opened, closed, locked or unlocked which door, and when (issue #33, D-074).

| File | Contents |
| --- | --- |
| `ow-door-log.js` | The "Doors" tab of the Log panel: loads the log from `GET /ow/door-log`, asks for new entries every 10 s only while the tab is open, and draws the rows |

The server side is `server-modules/core/door-log.js`, fed by `ha-listener.js` from HA's state changes. It logs door pins' sensors and controls, and a zone's door, garage door, window and opening sensors, its locks and its door, garage and gate covers. Entries are kept 30 days in `config/door_log.json`.

Who did it: a person or automation that Home Assistant names; a dashboard (by its paired name) when the change follows a press there within 15 s; a lock's own `changed_by` attribute, such as a keypad user; otherwise "at the lock, or by its own app". A door sensor has no who. Going offline is logged as a Fault, and coming back is not logged as a close.
