# Automation Editor (`features/automations/`)

Admin-only editor for Overwatch-managed Home Assistant automations. (Alarm response actions are edited in `modules/ow-alarms.js`.) Home Assistant is the source of truth: automations are read from and written to HA through the server; `config/automations.json` only keeps an id and name index for search.

## Files

Loaded by `index.html` as classic scripts, in this order (the camera wall does not load them):

| File | Contents |
| --- | --- |
| `ow-auto-core.js` | State, helpers, trigger filters, zone and group status, HA entity and service discovery, zone and group device helpers, storage and HA sync (`loadFromHA`, `pushToHA`, `deleteFromHA`), drafts, panel mount, open and close |
| `ow-auto-scope.js` | What is ticked in a step's tree (`OW_StepScope`, pure) and the wiring of its boxes, `AU.wireStepScope` |
| `ow-auto-editor.js` | List view and editor view |
| `ow-auto-triggers.js` | Trigger cards and the zone and group selector |
| `ow-auto-conditions-actions.js` | Condition cards and action cards |
| `ow-auto-device-tree.js` | Floor, group, zone and device tree for light and camera actions, and field wiring for triggers, conditions and actions |
| `ow-action-sets.js` | Action sets (D-082): the list, the set editor, using one in an automation, and `window.OW_ActionSets`, which the alarm editor uses |
| `ow-auto-templates.js` | The Templates form (#21) |
| `ow-auto-widgets.js` | Shared widgets, styles, search, start-up and the public `window.OW_Automations` object. Must load last |

## Opening

`open()` shows the panel at once with the list from the last open (a loading note the first time), then refreshes automations, door pins, alarms and errors from the server in the background (`refreshInBackground`). The list is redrawn when the refresh ends only if it is still on screen, never over an open editor. `renderList()` keeps the search box as the same element and draws only the parts around it (`data-list-part`), because a new box would lose the cursor and close a phone's keyboard. `refreshEntityCache()` does not redraw an open automation while somebody types in it. `AU._refreshing`, `AU._loadedOnce` and `AU._loadFailed` drive the "Refreshing from HA…" and "Could not refresh from HA" notes. The server side is `server-modules/ha-automations-file.js` (D-034).

## Alarms (D-051)

`ALARM_STATES` in `ow-auto-core.js` lists the states offered for alarm triggers (`event`) and conditions (`state`); the server's `alarm-responses.js` turns each into HA entities (`_alarmStateTrigger`, `_alarmConditionTemplate`). Add a state in both. The Arm/Disarm action stores alarms in `alarm_ids` and floors, groups and zones as below; `_automationActionCall` joins them. `scripts/test-automation-alarms.js` checks what is generated.

## What is ticked (D-078)

Every tree of floors, groups, zones and devices stores what was ticked in `floor_ids`, `group_ids`, `zone_ids` and `device_ids`. The boxes carry their id in a data attribute; `AU.wireStepScope(root, step, attrs)` ticks, half-ticks and stores them, so a card only draws the rows. Read a step with `AU.stepZones(step)` and `AU.stepDevices(step)`, not from its lists: a step saved before D-078 has `entity_ids_zone` or `entity_ids` instead, which `OW_StepScope.view` understands. The server keeps Home Assistant's copy right (`core/automation-sync.js`), so nothing is sent again from here. The camera view tree still stores Overwatch's own camera switches, which act on whatever is in them. Tests: `scripts/test-step-scope.js`, `scripts/test-automation-sync.js`.

## How the parts share state

Each file is wrapped in its own function so nothing leaks into the page's globals. Shared state and every function used by another file live on one private object, `window.OW_AutoInternal`, which each file names `AU`:

- State variables (`_automations`, `_draft`, `_editing` ...) and shared constants are always read and written as `AU._draft` and so on.
- A function is declared normally in its own file and used there by its plain name. If another file calls it, its file lists it at the top (`AU.renderList = renderList;`) and the other file calls `AU.renderList()`.

When you move or add a function that another file needs, add it to that list at the top of its file.

The only public entry point is `window.OW_Automations` (`toggle`, `open`, `close`, `searchAutomations`, `refreshEntityCache`), used by `app.js` and `features/zone-editor/`.

Copying (#22): `copyDraft()` in `ow-auto-editor.js` clones an automation with new ids for it and every step, and opens it as a new one.

Overlap warning (#24): `actionOverlapHtml()` in `ow-auto-editor.js` lists devices that more than one action of the open automation works on, and devices another enabled Overwatch automation acts on with a different service. `actionDevices()` resolves zone, group and floor scopes to their lights, sirens and cameras.

Templates (#21): `ow-auto-templates.js` (loaded last) draws the Templates form in the editor panel and builds ordinary drafts with `draftFor()`: a zone trigger with the chosen trigger types, a `zone_arm` condition, and a light or siren action scoped to the zone (`zone_ids`), turned off `source_clears` after the chosen minutes. They are saved with `pushToHA` like any other.

Suggestions (#85): `suggestions()` in `ow-auto-templates.js` checks the zones (smoke or gas sensors with no automation that acts on them without an arm condition) and the people and Away alarm (nothing arms Away on leaving). `AU.suggestionsHtml()` draws them above the list; Review fills the template form or the editor; Not now is kept per device in `ow_auto_suggestions_dismissed`.

Problems (D-077): `loadAutomationErrors()` in `ow-auto-core.js` reads the server's problems and last runs, already in plain English. `problemHtml()` draws one; `automationProblemsHtml()` in `ow-auto-editor.js` is the box at the top of an open automation, and `autoCard()` shows the latest on the list. Problems of an automation the list does not have are shown above it.

Action sets (D-082): the set editor puts a layer of its own on the screen and makes it the current panel (`AU._panelEl`, `AU._draft`, `AU._setEdit`), so the ordinary action cards draw and wire themselves in it, over the Automation Editor or the alarm editor; closing it puts the panel below back. In it an action has "When it is over" in place of its start, conditions and turn-off (`actionLayoutHtml`, `wireCommonActionFields`). "Keep forcing ON" does not exist for sets.
