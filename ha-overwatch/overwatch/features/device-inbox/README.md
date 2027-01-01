# Devices to sort out (`features/device-inbox/`)

No device joins a zone by itself (D-069). The server works out what waits and does what the buttons ask, in `server-modules/core/device-inbox.js`; this folder shows it. Admins only.

| File | Contents |
| --- | --- |
| `ow-device-inbox.js` | `deviceInboxOnHealth(health)`, called by the health check in `modules/ow-log.js`, shows the number on the sidebar and loads the list when something changed. `openDeviceInbox()` opens the page. `deviceInboxZoneHtml(zone)` is "You decide" in the Zone Editor, `deviceInboxZoneCount(zoneId)` the number in its zone list, also added up for its group and floor. One click handler on the document serves every button (`data-inbox`), so redrawing needs no wiring. `_inboxShell()` makes the page's fixed parts once; `_drawInboxPage()` fills them and never replaces the search box, which would close a phone's keyboard |

Styles are in `styles/13-device-inbox.css`.
