# Zone editor (`features/zone-editor/`)

The floating Zones editor: the zone list on the left, and on the right the settings for the selected zone, group or pin (light, siren, camera or door). Classic scripts: their functions are global, like the rest of the dashboard. Load them in this order.

| File | Contents |
| --- | --- |
| `ow-zed-touch.js` | Fingers on the floor plan: `bindMapPinch` (two-finger zoom, also outside the editor), `zedTouchDown` (a finger on the map while editing: tap, drag or hold; the mouse keeps its own handlers) and `zedFinishShape`, the end of drawing a zone |
| `ow-zed-phone.js` | The editor on a phone (D-116): which page shows (`zedPhonePage`), its header buttons and the bar under the map, moving the map to what is edited, and putting it back on closing. `renderZonesEditor` calls `zedPhoneBefore` and `zedPhoneAfter`; what shows on which page is in `styles/19-zone-editor-phone.css`. Try a new setting at 360 pixels wide too |
| `ow-zed-core.js` | Editor size and position, dragging and resizing (`makeDraggableEditor`), and `renderZonesEditor(force)`. It skips a redraw while a control is in use, builds the editor from the markup functions, then calls the binders below. New states from Home Assistant never redraw it: `refreshZonesEditorLive` changes only what shows a state. Also `zedBindCommon` (list clicks, floors, add zone or group, delete, edit points) and `zedBindFrame` (undo, export, resize handle, dragging) |
| `ow-zed-panels.js` | Markup, each returning an HTML string: `zedZoneListHtml` and `zedZoneItemHtml` (left), `zedPinPanelHtml` (a pin), `zedRightPanelHtml(selectedZone, selectedGroup)` (a zone or a group) |
| `ow-zed-bind-group-pin.js` | `zedBindGroup`: the group panel. `zedBindPin`: the pin panel |
| `ow-zed-devices.js` | The zone's devices as one list (D-070, D-080): `zoneDevices(zone)` works out the rows, one for each HA device; `zoneDevicesHtml` and `zedBindDevices` draw and wire them, with the search that adds a device. `refreshZoneDeviceStates` updates the states without a redraw. `zoneDeviceSource` and `zoneDeviceTwins` say where a camera comes from and which rows are the same camera (D-087). A device with only sensors about itself, such as connectivity, is "Device status" (D-088). Tests: `scripts/test-zone-devices.js` |
| `ow-zed-zone.js` | `zedBindZone`: the zone panel (name, colour, HA area, behaviour). Then helpers: the HA area box, which lists the areas A to Z and filters as you type (`zedAreaPickerHtml`, `zedBindAreaPicker`), the low-res camera box, point-in-polygon and closest-edge maths |

Shape edits only change a zone's points (D-029). Point editing on the map itself is in `core/ow-app-init.js` and `features/zones/`.
