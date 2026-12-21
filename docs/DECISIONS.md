# HA Overwatch decision log

Append-only. Each entry: date, decision, reason. To change a decision, mark the old one Superseded and add a new entry; never edit history. Entries D-001 to D-009 came from the retired `docs/copilot/DECISIONS.md` (June 2026); D-010 onwards were consolidated in December 2026 from the July 2026 handover and the owner's answers.

## Workflow

**D-001 Small diffs through pull requests** (2026-12-21, supersedes the June rule "full-file outputs only").
Work happens on a branch, one task per PR, editing only what the task needs. Reason: regenerating 4,000-line files by chat silently dropped code and caused regressions.

**D-002 Ask one targeted question when blocked** (2026-06). Do not guess when a missing detail changes the solution.

**D-003 Stability over clever rewrites** (2026-06, reaffirmed 2026-12-21). Prefer staged refactors behind tests; no big-bang rewrite. Reason: the app runs live on wall panels and its rules exist mainly in the code.

**D-009 Project memory lives in the repo** (2026-06, reaffirmed 2026-12-21). `CLAUDE.md`, this file, `docs/ROADMAP.md`, `CHANGELOG.md` and GitHub issues hold the state, not chat history.

**D-013 Test on the live system** (2026-12-21). The owner is the only user and needs real devices to judge a change, so there is no staging add-on. CI must pass before merge, HA takes a backup before each update for rollback, and the PR lists which regression checks to run.

**D-014 Document as we go** (2026-12-21). Every PR keeps `CHANGELOG.md` (Keep a Changelog format) and the relevant docs current.

**D-024 A general-purpose app** (2026-12-21). HA Overwatch must be installable by anyone in their own Home Assistant. Nothing specific to one home or person goes in the repo: no names, entity ids, addresses, floor plans or tokens. Personal setup lives only in the data folder on the HA host.

**D-025 LAN only** (2026-12-21). Overwatch is not meant to be reachable from the internet; remote use goes through Home Assistant's own access. Security work still assumes any device on the LAN may be untrusted.

**D-026 Access model** (2026-12-21). The server decides access for every request. Admin access only through Home Assistant's own login (ingress). Wall tablets on the add-on port are paired once with a short-lived code from an admin screen and then stay paired until removed. The Home Assistant integration uses a key the add-on writes into it. The arm/disarm IP allow-list is enforced on the server and editable by admins only. Configuration files are never served as static files. Reason: any device on the LAN may be untrusted (D-025), and checks in the browser can be bypassed.

**D-015 Split code by feature** (2026-12-21). Each feature gets its own folder with its server routes, UI and README so it can be changed alone (Phase 2).

## UI

**D-004 Sidebar starts closed** on refresh (2026-06).

**D-005 Live lookups in editor fields** (2026-06). Entity and area fields search Home Assistant as you type.

**D-006 Doors can belong to several zones** (2026-06). Assign normally, optionally link more zones; keep the default simple.

**D-007 Admin UI may be compact; runtime UI must be obvious** (2026-06).

**D-016 Back button sits to the right of Save** in the Alarm Editor, matching Alarm Manager (2026-07).

## Triggers

**D-008 Filtering must not break real triggers** (2026-06). Any change to trigger-source filtering must be tested against a real door opening its zone and cameras.

## Alarm model

**D-010 Alarms are independent** (2026-07, confirmed by the owner 2026-12-21). Disarming one alarm never disarms a zone another Armed alarm still covers.

**D-011 Bypass beats every alarm** (2026-12-21). A zone bypassed manually from the zones list stays out of watch until cleared, or until every alarm covering it is Disarmed. Arming an alarm never clears a bypass. The status bar shows the bypassed zone count.

**D-012 Locked terminology** (2026-12-21). Alarm: Disarmed, Arming, Armed, Pending, Triggered. Zone: Armed, Disarmed, Bypassed. Fault for unavailable devices. No enabled/disabled or active/inactive for alarms. Follows Home Assistant's alarm panel states and standard alarm terms.

**D-017 Away covers everything** (2026-12-21). The default Away alarm includes every zone and its membership cannot be edited. Home and custom alarms are editable.

**D-018 Dynamic scopes** (2026-07). Selecting a floor, group or zone stores that scope, so devices added later are included automatically, in alarms and in generated automation actions.

## Home Assistant

**D-019 HA can fully control Overwatch alarms** with two-way sync (2026-07).

**D-020 Rename propagation** (2026-07). Renaming an alarm updates its managed entity ids and generated automations, matching the Automation Editor's rename behaviour.

**D-021 Never touch the owner's own automations** (2026-07). Overwatch-managed automations are identified by stored id, never by name or description matching.

**D-022 Alarm responses are automations** built with the shared Alarm Response Editor, the same mechanism and UX as the Automation Editor; no duplicate editor (2026-07).

**D-023 HA card decided after a scope session** (2026-12-21). Likely a custom card, or stock cards combined, that can show many zones each with its own timers and states.

**D-027 Server connection to HA uses a maintained WebSocket library** (2026-12-21). The server's HA connection uses the `ws` package with HA's ping/pong heartbeat, reconnect with backoff and a full resubscribe after every login (`server-modules/ha-connection.js`). Server-side npm dependencies are allowed when they replace hand-written protocol code; keep them few, pinned in `ha-overwatch/package-lock.json`, and installed outside `/app` so they are never served. The front end stays dependency-free.

**D-028 Only real switch flips cascade** (2026-12-21). Overwatch switches hold their state in HA and are always available. A master, group or floor switch cascades to its members only on a change from on to off or off to on; changes through unavailable or unknown (HA restarting, integration reloading) never cascade. Entity attributes carry no per-poll timestamps, so HA records a change only when something really changed.

**D-029 Shape edits only change shape** (2026-12-21). Adding, moving or deleting a zone's points, and undo, change only the zone's points. They never add or remove its devices or change its other settings.

**D-030 HA changes apply without a restart** (2026-12-21). Overwatch follows HA registry change events. Background syncing from HA areas only adds devices to zones; removing devices stays a manual Sync in the zone editor.

**D-031 The HA integration is kept as real files** (2026-12-21). The `ha_overwatch` integration lives in `ha-overwatch/integration/ha_overwatch/` and is edited there, never embedded in JavaScript. It is installed outside the served app folder and copied into HA's `custom_components` by the server on start, which fills in the integration key.

## Deferred

- Delay timers (entry and exit) were deferred in July 2026; now planned in Phase 3.
- Live camera video was tested before and dropped for a reason not recorded; a retest is planned in Phase 5, and the result will be recorded here either way.
