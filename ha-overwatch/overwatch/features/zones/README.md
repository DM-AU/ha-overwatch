# Zones (`features/zones/`)

Zone data, rendering and the zone popup on the floor plan, split from `app.js`. Classic scripts sharing globals; see `core/README.md` for the load-order rule.

| File | Contents |
| --- | --- |
| `ow-zones-data.js` | Zone storage and saving, zone groups, light, siren and camera pins, undo, HA entity type detection |
| `ow-zone-render.js` | Zone state change tracking and logging, auto floor switching, drawing zones on the floor plan, YAML export, keeping the zone editor stable while it re-renders |
| `ow-zone-popup.js` | The zone detail popup (its alarm rows come from `features/alarms/ow-alarm-rows.js`) and zone click handling on the map. Each sensor, door, light and siren row has a "last on / detected" line: "Now" while active, else the time since HA's `last_changed`; one 30 s timer repaints those lines while the popup is open. Styles are in `styles/12-zone-popup.css` |

The Zone Editor panel itself is in `features/zone-editor/`.
