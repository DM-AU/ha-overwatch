# Pickers (`features/pickers/`)

| File | Contents |
| --- | --- |
| `ow-on-off-picker.js` | The "Only run when a toggle or sensor is on or off" choice of an action (D-056): toggles first, then switches and sensors, with a filter. Used by the alarm editor (`modules/ow-alarms.js`) and the Automation Editor (`features/automations/`). Stored as `condition_entity` and `condition_state`; without a state it means on |
| `ow-group-floors.js` | `OW_GroupFloors`: a group with zones on several floors is a row under each, and ticking one means only that floor (D-059). Used by the alarm editor, every tree in the Automation Editor, and the server. Tests: `scripts/test-group-floors.js` |
