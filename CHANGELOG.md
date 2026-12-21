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

## [0.05.35.54] - 2026-12-21

### Fixed
- The add-on no longer loses touch with Home Assistant until it is restarted (#5). The server's hand-written WebSocket client is replaced by the standard `ws` library with a heartbeat: it pings HA every 30 seconds, drops a connection that stops answering, and reconnects with backoff after any failure, including HA answering with an error while it restarts (the old client stopped retrying in that case). After every reconnect it resubscribes and reloads all states. A daily restart should no longer be needed.
- Alarm binary sensors and alarm effective-state sensors no longer record a change every poll (#6). Their attributes carried a timestamp that changed on every poll; it is removed, so HA records a change only when the alarm really changes.
- Overwatch switches keep their state across a Home Assistant restart (#7). HA restarting made the switches pass through unavailable, which the server and the dashboard treated as "on" and cascaded to every zone and camera. Only a real on/off flip cascades now, the switches stay available while the add-on restarts, and only a saved on or off is restored.
- When the add-on cannot be reached, the integration's sensors show as unavailable instead of falsely reporting "clear".

### Added
- `scripts/test-ha-connection.js`: tests the HA connection against a fake HA (502 on connect, missing heartbeat reply, HA closing the socket, rejected login, connection refused, hung handshake). Runs in the smoke test and CI.
- Decisions D-026 (maintained WebSocket library for the HA connection) and D-027 (only real switch flips cascade).

### Changed
- The add-on image now installs one npm package (`ws`, pinned) at build time, into `/opt/ha-overwatch/node_modules`, outside the served folder.
- The custom integration uses Home Assistant's shared HTTP session instead of opening a new one on every poll. Its version is now 1.14.9; restart Home Assistant after updating the add-on so it loads.

## [0.05.35.53] - 2026-08-10

Last release before the changelog existed. Commits from 0.05.35.08 (2026-06-05) to 0.05.35.53 were titled with version numbers only, so their changes are not itemised here. Notable work in that period, from file headers and the July 2026 handover: alarm manager with effective state preview, managed alarm response automations, automation error monitor, multi-zone door pins, floors and multi-panel layouts, HA area sync, snapshot-based camera grid.
