# Map icons (`features/map-icons/`)

How light, siren and camera icons on the floor plan are grouped, and one light icon for a zone. Drawing one icon is in `modules/ow-pins.js`. Classic scripts sharing globals; see `core/README.md` for the load-order rule.

| File | Contents |
| --- | --- |
| `ow-pin-merge.js` | Merging icons that touch into one with a count (D-061): `owMergePins` works out the groups for a zoom scale (zooming out only joins them, D-117), `makeMergedPin` draws one, `tapMergedPins` says what a tap does, `redrawPinsAfterZoom` draws the icons again while zooming, and `owDrawIconSpots` the dashed circles that place a zone's merged icon in the Zone Editor (D-117) |
| `ow-one-light.js` | One light icon for a whole zone (D-062): which light icons to draw and what each stands for, and the choice under a zone's devices in the Zone Editor |

Icons are never merged in the Zone Editor, where each one must be selectable; instead the selected zone shows a dashed circle for each kind, which is dragged to place that kind's merged icon (stored as `icon_spots` in the zone file); for the same reason it shows every light. Doors never merge. A merged light or siren keeps the glow of each device in its own place.

Tests: `node scripts/test-pin-merge.js` and `node scripts/test-one-light.js`.
