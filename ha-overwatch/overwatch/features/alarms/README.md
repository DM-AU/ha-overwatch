# Alarms (`features/alarms/`)

| File | Contents |
| --- | --- |
| `ow-alarm-zone-state.js` | Alarm state helpers, zone fade, master alarm state, which side owns zone toggles (server or device), syncing zone state to HA, computing each zone's state, Fault detection (`isEntityFaulted`, `zoneFaultEntities`: sensors plus linked door/window pins), and `noteZoneLit`, which the renderer calls so any lit zone fades out when it goes dark |
| `ow-alarm-rows.js` | Alarm rows at the top of the status dropdown: state, switch, timer buttons, countdown, Stop. Also the countdown in the top bar. Reads `/ow/alarms/timers` every 5 s and counts down locally |

The Alarm Manager panel is `modules/ow-alarms.js`. How alarms and zones change each other lives on the server (`server-modules/core/alarm-rules.js`), which also computes alarm state (`/ow/alarms/effective`); see `docs/ARCHITECTURE.md`.
