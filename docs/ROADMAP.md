# HA Overwatch roadmap

Goal for 1.0: a reliable, secure wall-panel alarm and monitoring app for one home, fully controllable from Home Assistant, that runs for months without a restart.

Each phase is tracked as GitHub issues with a `phase-N` label. Versions in the owner's original notes (0.05.11 and so on) are kept in issue text for reference only.

## Objectives for 1.0

1. No unauthenticated control path: every write or service call checked on the server.
2. The daily reboot automation is switched off for 30 days with HA entities staying current.
3. Every change arrives as a PR that passes CI; nothing is pushed straight to `main`.
4. Any feature can be changed by editing only its own folder.
5. Every item on the backlog is shipped or deliberately moved after 1.0.

## Phases

| Phase | Goal | Done when |
| --- | --- | --- |
| 0. Foundation | Repo holds the memory: CLAUDE.md, docs, changelog, CI, issue backlog | A PR goes through CI, merge and live update end to end |
| 1. Secure and stabilise | Server-side auth and IP checks; no token exposure; reliable HA connection; entities restore after HA reboot; no restart needed for HA changes | Reboot automation off for 30 days; API refuses unauthorised writes; tablets paired once with a code |
| 2. Split by feature (done, 0.05.36.00) | Feature folders, integration as real files, `dashboard` renamed to `overwatch` | No file over about 800 lines; smoke test passes |
| 3. Alarm model | Terminology migration, Arming/Pending/Triggered, zones and alarms following each other (D-038, done), Away covers all, response automations, entry and exit timers, scope session then HA card | Alarm rules in DECISIONS.md all hold; alarms fully controllable from HA |
| 4. Status bar and floors | Combined status dropdown, alarm boxes with timers | Matches the owner's status bar notes on the wall panel |
| 5. Cameras | One-day live video retest, then live view or better snapshots; per-zone camera toggle | Live view under 2 s, or a recorded reason why not |
| 6. Automations | Smart templates (lights, sirens, notifications), copy, sort, real enable and disable, conflict warnings, notification actions, alarm state in triggers and conditions | A template creates a working, editable automation |
| 7. Incidents (built, 0.05.36.47) | HTML incident report with timeline, triggered zone and sensor, snapshots; emailed | Report produced for a test trigger |
| 8. Polish to 1.0 | UX list, icon merging at zoom, one light per zone, fonts, add-on icon, remove original alarm entity | the owner signs off a full walk-through |

After 1.0: camera audio.

## Out of scope for 1.0

Multi-site or multi-user accounts; remote access other than through Home Assistant itself; running outside HA beyond the standalone dev mode.
