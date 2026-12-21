# Zone editor (`features/zone-editor/`)

The floating Zones editor: the zone list on the left, and on the right the settings for the selected zone, group or pin (light, siren, camera or door). Classic scripts: their functions are global, like the rest of the dashboard. Load them in this order.

| File | Contents |
| --- | --- |
| `ow-zed-core.js` | Editor size and position, dragging and resizing (`makeDraggableEditor`), and `renderZonesEditor(force)`. It skips a redraw while a control is in use, builds the editor from the markup functions, then calls the binders below. Also `zedBindCommon` (list clicks, floors, add zone or group, delete, edit points) and `zedBindFrame` (undo, export, resize handle, dragging) |
| `ow-zed-panels.js` | Markup, each returning an HTML string: `zedZoneListHtml` and `zedZoneItemHtml` (left), `zedPinPanelHtml` (a pin), `zedRightPanelHtml(selectedZone, selectedGroup)` (a zone or a group, with the zone's device tabs) |
| `ow-zed-bind-group-pin.js` | `zedBindGroup`: the group panel. `zedBindPin`: the pin panel |
| `ow-zed-zone.js` | `zedBindZone`: the zone panel (name, colour, HA area, devices, cameras, doors, behaviour). Then the helpers it uses: device and door pin rows, device and entity search, point-in-polygon and closest-edge maths |

Shape edits only change a zone's points (D-029). Point editing on the map itself is in `core/ow-app-init.js` and `features/zones/`.
