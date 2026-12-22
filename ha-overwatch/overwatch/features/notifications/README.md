# Notifications (`features/notifications/`)

| File | Contents |
| --- | --- |
| `ow-notify-options.js` | The settings of a phone notification: who, critical alert, camera picture, buttons, "Send test" (D-053). `OW_NotifyOptions.mount()` fills an element and edits an options object in place. Used by the alarm editor (`features/alarms/ow-alarm-alert-editor.js`) and Notify actions in the Automation Editor (`mountNotifyOptions` in `features/automations/ow-auto-device-tree.js`) |

What a notification says, when it is sent and what its buttons do is on the server: `notify-message.js`, `notify-send.js`, `notify-buttons.js` and `alarm-alerts.js` in `server-modules/core/`.
