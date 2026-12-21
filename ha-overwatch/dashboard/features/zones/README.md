# Zones (`features/zones/`)

Zone data, rendering and the zone popup on the floor plan, split from `app.js`. Classic scripts sharing globals; see `core/README.md` for the load-order rule.

| File | Contents |
| --- | --- |
| `ow-zones-data.js` | Zone storage and saving, zone groups, light, siren and camera pins, undo, HA entity type detection |
| `ow-zone-render.js` | Zone state change tracking and logging, auto floor switching, drawing zones on the floor plan, YAML export, keeping the zone editor stable while it re-renders |
| `ow-zone-popup.js` | The zone detail popup and zone click handling on the map |

The Zone Editor panel itself is `modules/ow-zone-editor.js`.
