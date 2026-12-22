# Map icons (`features/map-icons/`)

How light, siren and camera icons on the floor plan are grouped. Drawing one icon is in `modules/ow-pins.js`. Classic scripts sharing globals; see `core/README.md` for the load-order rule.

| File | Contents |
| --- | --- |
| `ow-pin-merge.js` | Merging icons that touch into one with a count (D-061): `owMergePins` works out the groups for a zoom scale, `makeMergedPin` draws one, `tapMergedPins` says what a tap does, `redrawPinsAfterZoom` draws the icons again while zooming |

Icons are never merged in the Zone Editor, where each one must be selectable. Doors never merge. A merged light or siren keeps the glow of each device in its own place.

Tests: `node scripts/test-pin-merge.js`.
