# HA Overwatch: rules for every AI session

HA Overwatch is a Home Assistant add-on: a full-screen floor-plan alarm, zone, device and camera dashboard for wall tablets. A general-purpose add-on anyone can install in their own Home Assistant; keep anything specific to one home or person out of the repo (D-024). Read this file first, then `docs/DEFINITIONS.md`, `docs/ARCHITECTURE.md` and `docs/DECISIONS.md` before changing code.

## Source of truth

- `main` on GitHub is what runs in Home Assistant. The code wins over any chat summary or old handover.
- Decisions live in `docs/DECISIONS.md`. Do not reverse one without the owner saying so; when they do, record the change there in the same PR.
- The plan and phase order live in `docs/ROADMAP.md`. Backlog items are GitHub issues labelled by phase.

## How work is done

1. One bounded task per branch and pull request. Never push to `main`.
2. Edit only the files the task needs. Make small diffs; never regenerate a whole large file.
3. Every PR updates, in the same PR:
   - `CHANGELOG.md` (Keep a Changelog sections, plain English),
   - `ha-overwatch/CHANGELOG.md`, the text on Home Assistant's update page: never edit it, run `node scripts/update-page-notes.js` after changing `CHANGELOG.md` or the version (after a merge conflict in it too). CI fails when it is out of date,
   - `ha-overwatch/config.yaml` `version`, but only when files under `ha-overwatch/` change (a docs-only PR does not bump it, so HA does not offer a pointless update),
   - `docs/ARCHITECTURE.md` or a feature's README when structure or behaviour changes,
   - `docs/DECISIONS.md` when a rule is made or changed.
4. Run `bash scripts/smoke-test.sh` before pushing. CI runs the same.
5. The owner tests on the live system after merging. HA takes a backup before the update so it can be rolled back. List in the PR which items from `docs/REGRESSION.md` to check.
6. When the owner's notes are unclear shorthand, ask one specific question rather than guess.

## Versioning

Three numbers without leading zeros, `MAJOR.MINOR.PATCH` (D-125), one step for each merged change to the add-on. Related changes go out together in one version where they can:

- **First:** a major milestone, or a change that needs the user to do some setup again. Only the owner decides on it; `1.0.0` comes when they have done their live checks and say so.
- **Middle:** only a substantial new feature, such as a new page or a new way of working (`0.6.3` becomes `0.7.0`).
- **Last:** everything else: fixes, tweaks, and additions or improvements to what is already there, such as a new setting or choice (`0.6.3` becomes `0.6.4`). After 9 comes 10.

When in doubt, move the last number. If another pull request took the number first, take the next one. Versions up to `0.05.37.61` keep their old numbers.

## Terminology (locked, see D-099)

`docs/DEFINITIONS.md` has every word and its meaning. Use those words in the app, messages, docs and replies. It also has the colour chart: use only those colours for alarms, zones and detections (D-107).

- Alarm states: **Disarmed, Arming** (exit delay), **Armed, Partial** (Armed, but some of its zones are off), **Pending** (entry delay), **Triggered**.
- Zones: **On, Off**. A zone that sees something is **Detecting**, otherwise **Clear**.
- **Fault**: a device or zone that is unavailable or erroring.
- An alarm is triggered; never write that it is "set off" or "goes off".
- Disarmed and Off do not mean that nothing happens: a detection can still send a report, run the alarm's actions for that case, and start automations.
- Do not use enabled/disabled or active/inactive for alarms, zones or devices.
- Entity ids, attributes and stored values keep their names.

## Invariants: never break these

- Zones are the truth (D-038). Arming or disarming an alarm arms or disarms every zone in it, including zones shared with other alarms and zones changed by hand. Every alarm then works out from its own zones whether it is Armed, Partial or Disarmed.
- A Disarmed alarm turns on only when it is armed, or when all its zones become armed (unless that is unticked for the alarm, D-102, or it was put on Disarmed with its zones on, D-106). An alarm turns off when it is disarmed or its last zone is.
- A Disarmed alarm never holds back another alarm's zones. Each alarm decides from its own state and the zone's which of three choices counts for a detection: Armed with the zone on, Disarmed with the zone on, or zone off (D-099).
- Never change alarms or zones on missing information: Home Assistant restarting must leave every switch as it was.
- The Away alarm, while it exists, covers every zone and its membership is not user-editable. Any alarm can be deleted, Home and Away too, and a deleted one never comes back by itself (D-124).
- Selecting a floor, group or zone in an alarm or automation stores the scope, so devices added later are included.
- Renaming an alarm updates its Overwatch-managed HA entities and generated automations.
- Never modify or delete automations the owner wrote themselves. Identify Overwatch-managed automations by their stored id, never by loose name or description matching.
- Trigger logic is regression-sensitive: a door or sensor trigger must still raise its zone and show its cameras after any change to filtering or cooldowns.
- The front end must stay light enough for old wall tablets: plain JavaScript, no heavy frameworks, no render loops driven by every state event.
- Unavailable devices show as Fault, never as closed or off.

## Code map (short; full detail in docs/ARCHITECTURE.md)

- `ha-overwatch/config.yaml`, `Dockerfile`, `run.sh`, `build.yaml`: add-on packaging.
- `ha-overwatch/overwatch/server.js`: Node server start-up. The rest of the server is in `server-modules/core/` (shared state on `S`, see its README) and the `/ow/*` routes in `server-modules/routes/<feature>.js`.
- `ha-overwatch/overwatch/server-modules/`: server-side modules split out of server.js (`ha-connection.js`: the HA WebSocket connection). Server npm dependencies are pinned in `ha-overwatch/package.json`.
- `ha-overwatch/overwatch/core/` and `features/<name>/`: the dashboard runtime (formerly `app.js`), split by feature, each folder with a README. `modules/ow-*.js`: earlier feature modules, loaded as classic scripts before the runtime.
- `ha-overwatch/overwatch/features/<name>/`: features split into their own folder, each with a README (for example `automations/`, the Automation Editor, and `cameras/`, the camera wall).
- `ha-overwatch/integration/ha_overwatch/`: the HA custom integration (Python), copied into HA by the server.
- Persistent data lives in `/config/ha-overwatch/config/` on the HA host, not in the repo.

## Security note

Security hardening of the API, the WebSocket proxy and the arm allow-list is Phase 1 work. Do not add new unauthenticated write endpoints, and do not serve secrets as static files.
