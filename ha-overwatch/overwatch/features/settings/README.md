# Settings panel (`features/settings/`)

The floating Settings panel with its HA, General, Alarm, Zones and Cameras tabs. Classic scripts: their functions are global, like the rest of the dashboard.

| File | Contents |
| --- | --- |
| `ow-settings-panel.js` | `openSettings(tab)` and `renderSettingsPanel()`: works out the values the tabs need (admin or not, per-device values, view mode), joins the tab markup, then calls the binders |
| `ow-settings-tabs.js` | One function per tab (`settingsHaTabHtml` and so on). Each takes those values and returns the tab's HTML |
| `ow-settings-bind.js` | `settingsBindPanel(panel, isAdmin)`: tab switching and every setting a device stores for itself. `settingsBindAdmin()`: server settings, pairing codes, the arm allow-list and saving `ui.yaml`; called only for an admin |
| `ow-settings-pins.js` | "People and PINs" in the Alarm tab, administrators only (D-048) |

The Zones tab ends with the admin-only Device changes section, drawn and wired by `features/device-changes/ow-device-changes.js`.

To add a setting: add its field to the tab's function, and its handler to `settingsBindPanel` (per device) or `settingsBindAdmin` (server default). Per-device values are read with `eff(localStorageKey, uiYamlKey, default)`: the device's own value first, then the `ui.yaml` default.
