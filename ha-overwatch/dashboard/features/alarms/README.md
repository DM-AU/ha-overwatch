# Alarms (`features/alarms/`)

| File | Contents |
| --- | --- |
| `ow-alarm-zone-state.js` | Alarm state helpers, zone fade, master alarm state, which side owns zone toggles (server or device), syncing zone state to HA, computing each zone's state |

The Alarm Manager panel is `modules/ow-alarms.js`. Alarm state is computed on the server (`/ow/alarms/effective`); see `docs/ARCHITECTURE.md`.
