# Status bar (`features/status-bar/`)

| File | Contents |
| --- | --- |
| `ow-status-dropdown.js` | The status bar and its full-page overlay (D-042), updated in place rather than re-rendered. It draws the areas and zones. The alarm rows come from `features/alarms/ow-alarm-rows.js` and the camera parts from `features/cameras/ow-cam-status-bar.js` |

The markup is `modules/status.html`. `bindStatusBar()` moves it out of the map panel, so there is one bar for every view.
