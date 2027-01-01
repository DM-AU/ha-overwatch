# Zones (`features/zones/`)

Zone data, rendering and the zone popup on the floor plan, split from `app.js`. Classic scripts sharing globals; see `core/README.md` for the load-order rule.

| File | Contents |
| --- | --- |
| `ow-zones-data.js` | Zone storage and saving, zone groups, light, siren and camera pins, undo, HA entity type detection |
| `ow-zone-render.js` | Zone state change tracking and logging, auto floor switching, drawing zones on the floor plan, YAML export, keeping the zone editor stable while it re-renders |
| `ow-zone-outlook.js` | What happens if a person is detected in a zone now, in words, for the pop-up (D-099). Pure, tested by `scripts/test-zone-outlook.js` |
| `ow-zone-popup.js` | The zone detail popup (its alarm rows come from `features/alarms/ow-alarm-rows.js`) and zone click handling on the map. Each sensor, door, light and siren row has a "last on / detected" line: "Now" while active, else the time since HA's `last_changed`; one 30 s timer repaints those lines while the popup is open. Two or more lights have "All on" and "All off", each usable while it would change something; lights in Fault are left out. Styles are in `styles/12-zone-popup.css` |

The pop-up's "Off for" buttons start a zone timer on the add-on (D-073); `owZoneTimers` in `features/alarms/ow-alarm-rows.js` holds the running ones and counts them down.

A door or window alone lights its zone according to the per-device setting `ow_door_zone_flash` (`zoneOnlyDoorsActive` and `doorZoneFlashMode` in `features/alarms/ow-alarm-zone-state.js`); it only changes the drawing, never the zone's state. The zone of the open pop-up gets a faint dashed outline.

The Zone Editor panel itself is in `features/zone-editor/`.
