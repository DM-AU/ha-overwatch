# One camera from several integrations (`features/camera-merges/`)

The same camera can be in Home Assistant more than once. Overwatch suggests merging the copies and an admin confirms (D-091). The server does the work in `server-modules/core/camera-merges.js`; what a merge means for an entity is in `core/ow-camera-merges.js`; this folder shows it.

| File | Contents |
| --- | --- |
| `ow-camera-merge.js` | `cameraTwinHtml(suggestion)` is the card "These look like one camera", used by the Zone Editor and "Devices to sort out". `_mergeOpen` is the page to check the choices. `cameraMergeSettingsHtml(row)`, `cameraTakeoverHtml(merge)` and `cameraLinkHtml(row)` are a camera's extra parts in the zone's device list. One click and one change handler on the document serve them all (`data-merge`). Changes are sent one after the other |

Styles are in `styles/15-camera-merges.css`.
