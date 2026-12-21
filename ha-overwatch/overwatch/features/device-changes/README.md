# Device changes (`features/device-changes/`)

Dashboard side of the device changes report (issue #39, D-035). The server does the detection, the HA notification and the daily email in `server-modules/core/device-changes.js`.

| File | Contents |
| --- | --- |
| `ow-device-changes.js` | `deviceChangesOnHealth(seq)`, called by the health check in `modules/ow-log.js`, adds new changes to the event log under Devices (a page load does not replay old ones). `settingsDeviceChangesHtml(c)` and `settingsBindDeviceChanges()` draw and wire the admin-only section at the end of Settings > Zones: HA notification switch, notify service for the daily email, time, subject and body template, Save, Send test email, and the last 30 days of changes |
