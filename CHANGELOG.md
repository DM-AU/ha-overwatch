# Changelog

All notable changes to HA Overwatch. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions match `ha-overwatch/config.yaml`.

## [Unreleased]

### Fixed
- New HA floors and areas, and devices added to an area, now appear without restarting Overwatch. The add-on listens for HA registry changes, and open dashboards add new area devices to their linked zones automatically (#8).
- Moving or reshaping a zone no longer removes its sensors, cameras, lights or sirens. Shape edits now save only the zone's points, and undo only restores shapes (#9).
- Dragging zone points no longer sends a save on every mouse movement; saves are combined to about four a second and always land in order.
- Refreshing the HA registry no longer empties it for a moment, and a late reply to an older refresh can no longer be mistaken for entity states.
- Decisions D-026 (shape edits only change shape) and D-027 (HA changes apply without a restart).

### Added
- `CLAUDE.md` with the working rules, locked terminology and invariants every AI session follows.
- `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/ROADMAP.md` and `docs/REGRESSION.md`.
- CI on every pull request: syntax check of all JavaScript and a smoke test that starts the server and checks the main pages and API respond (`scripts/smoke-test.sh`).
- Pull request template.
- Decisions D-024 (general-purpose app, no personal data in the repo) and D-025 (LAN only).

### Removed
- `ha-overwatch/docs/copilot/`. Its still-valid decisions moved into `docs/DECISIONS.md`.

No add-on files changed, so the add-on version is not bumped.

## [0.05.35.53] - 2026-08-10

Last release before the changelog existed. Commits from 0.05.35.08 (2026-06-05) to 0.05.35.53 were titled with version numbers only, so their changes are not itemised here. Notable work in that period, from file headers and the July 2026 handover: alarm manager with effective state preview, managed alarm response automations, automation error monitor, multi-zone door pins, floors and multi-panel layouts, HA area sync, snapshot-based camera grid.
