# Changelog

All notable changes to HA Overwatch. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions match `ha-overwatch/config.yaml`.

## [Unreleased]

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
