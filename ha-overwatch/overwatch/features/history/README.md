# History (`features/history/`)

Every alarm that was Triggered, every detection report and daily report, and what was sent to whom (D-092). Administrators only: a paired device has no button for it, and the server refuses its requests.

| File | Contents |
| --- | --- |
| `ow-history.js` | `bindHistoryButton()`, called when the sidebar is there, shows the button. `openHistory()` opens the page: the list with its filters, one entry (pictures, facts, who got what, timeline, its PDF, "Send again") and "What is kept". An entry without an email says why (`reason`: no address ticked and only in the Alarm Summary, reports turned off, nobody chosen). It asks the server every 15 s while it is open, and nothing runs while it is closed |

The server side is `server-modules/core/history.js` (what goes in, and drawing an entry with the code that writes the email), `history-store.js` (the files in `config/history/`) and `routes/history.js`. Styles are in `styles/16-history.css`; its buttons are those of `styles/13-device-inbox.css`.
