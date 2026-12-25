# Joined reports (`features/zone-links/`)

Detections in zones next to each other become one event with one report, which shows the path (D-094). This page shows and corrects what that rests on. Administrators only: a paired device has no button for it, and the server refuses its requests.

| File | Contents |
| --- | --- |
| `ow-zone-links.js` | `openZoneLinks(zoneId)` opens the page, from a zone in the Zone Editor and from "Reports without an alarm" in the alarm editor. The zones are drawn from their own outlines; the ticks say which are next to the tapped one. Also: stairs the server suggests until two floors are joined or it is told to stop, the longest time between two zones, who gets the whole event, and the overnight summary (D-095). Every choice is saved at once |

The server side is `server-modules/core/zone-links.js` (which zones touch), `event-path.js` (the path), `joined-events.js` (choices, what every zone detected lately) `night-summary.js`, and `routes/zone-links.js`. Styles are in `styles/17-zone-links.css`.
