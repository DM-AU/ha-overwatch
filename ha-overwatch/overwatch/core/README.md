# Dashboard core (`core/`)

The parts of the dashboard runtime (formerly `app.js`) that are not one feature. Classic scripts sharing globals with the other parts; `index.html` and `cameras.html` load them in this order, around the feature parts:

| File | Contents |
| --- | --- |
| `ow-camera-merges.js` | `OW_CameraMerges(merges, stateOf)`: which copy of a merged camera to show and which sensor counts (D-091). `cameraMerges` in `ow-app-state.js` is the dashboard's. Also used by the server |
| `ow-camera-source.js` | `cameraSource(platform)`, `cameraHardware(device)`: an integration's name, a device's serial number and MAC addresses. Also used by the server |
| `ow-device-status.js` | `owStatusWords(state)`: the words of a sensor about the device itself, such as its battery (D-089); undefined for any other. Also used by the server |
| `ow-ha-filters.js` | `OW_HAFilters`: which entities of an HA area a zone uses, and as what. Pure, also used by the server for the daily report |
| `ow-app-state.js` | Config defaults and shared state: zones, search, HA states; the HTML module loader |
| `ow-app-config.js` | Flat YAML parser, loading and applying `ui.yaml`, sidebar, zoom and pan, polling, coordinate helpers |
| `ow-ha-client.js` | The browser's connection to HA: WebSocket (admins) or direct-mode polling (paired panels), reconnect, state fetch and subscriptions |
| `ow-app-init.js` | Search UI and floor switcher bindings, zone editor map helpers, start-up (`init`, run on DOMContentLoaded) and view mode. Load last |

`ow-phone.js` is separate from the runtime too: `isPhone()`, what counts as a phone, and the menu that the sidebar is on one (D-137). It is loaded right after `modules/ow-utils.js`.

`ow-draggable.js` is separate from the runtime: `makeDraggable`, the shared helper that lets a floating panel (Settings, zone editor, log and others) be dragged by its title bar and remembers its position. It is loaded with the Settings parts.

Rule for every part: code that runs while a script loads (outside a function) may only use names from parts already loaded. Functions may use any part's names, because they run after everything has loaded.
