# Device changes (`features/device-changes/`)

Dashboard side of the device changes report (issue #39, D-035). The server does the detection, the HA notification and the Daily Report in `server-modules/core/device-changes.js` and `device-email.js` (D-067).

| File | Contents |
| --- | --- |
| `ow-device-changes.js` | `deviceChangesOnHealth(seq)`, called by the health check in `modules/ow-log.js`, adds new changes to the event log under Devices (a page load does not replay old ones). `settingsDeviceChangesHtml(c)` and `settingsBindDeviceChanges()` draw and wire the admin-only section at the end of Settings > Zones: HA notification switch and the last 30 days of changes. `dailyReportHtml()` and `bindDailyReport(page)` do the same for the Daily Report on the Reports page (`features/reports/`): who gets it, time, subject and the text for targets that are not email accounts, Save, Send a test |
