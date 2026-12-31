# Reports (`features/reports/`)

Everything about reports that is set once for the whole home (D-105). Administrators only: a paired device has no button for it, and the server refuses its requests. What one alarm reports, and to whom, is only in the alarm editor: nothing on this page changes it (D-112).

| File | Contents |
| --- | --- |
| `ow-reports.js` | `openReports()` opens the page, from Settings > Alarm (`settingsReportsHtml(c)`) and from the detection reports in the alarm editor. The Alarm Summary (when, which alarms, who, extra zones), what needs checking (D-115, saved by the same route), the size of report emails and their links, the Daily Report (its fields are in `features/device-changes/`) and a button to "Joining detections" (`features/zone-links/`). Every choice is saved at once, except the Daily Report, which has a Save button |

The server side is `server-modules/core/alarm-summary.js` and `summary-email.js`, with the route in `routes/zone-links.js`. Styles are in `styles/18-reports.css`; ticks, fields and the page itself share `styles/17-zone-links.css`. "Reports that are too big to email" turns on links without a sign-in for all reports (`core/shared-reports.js`, D-109).
