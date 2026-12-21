# Changelog

All notable changes to HA Overwatch. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions match `ha-overwatch/config.yaml`.

## [Unreleased]

## [0.05.35.54] - 2026-12-21

Phase 1 security: server-side access control. Closes #2, #3 and #4.

### Added
- Device pairing. A tablet or browser that opens Overwatch on its own port (8099) now sees a pairing page until it is paired once. An admin creates a 6-digit code in Settings (Home Assistant tab, "Paired Devices"), valid for 10 minutes and one device. Paired devices are listed there and can be removed.
- Server-side access control (`dashboard/server/auth.js`). Every request is checked on the server: admins come through Home Assistant's own login (the add-on panel), paired devices can view the dashboard, tap lights and door controls, show or hide zones and arm or disarm if allowed, and anything else gets nothing but the pairing page.
- The Home Assistant integration identifies itself to the add-on with a key the add-on writes when it installs the integration.
- Smoke test now checks that unpaired devices are refused, that pairing works, and that paired devices cannot change admin settings.

### Changed
- The arm/disarm IP allow-list is enforced by the server on every arm or disarm call, not only hidden in the browser. Only admins can read or change the list.
- Allow-list entries now match exactly. `192.168.1.1` no longer also matches 192.168.1.10 to .19. For a range use `192.168.1.0/24` or a partial address such as `192.168.1.`.
- The device's address is taken from the connection itself; a direct client can no longer claim another address with a forwarded header.
- The live Home Assistant connection used by the admin screen is only available through the add-on panel.

### Security
- Configuration files are no longer served as static files under `/config/`. The UI reads its settings through `/ow/ui-config`, which never returns the stored Home Assistant token, and zone files through `/ow/zone-files/`.
- Floor plan images and camera snapshots need a paired device.

### Upgrade notes
- Restart Home Assistant once after updating, so it loads the updated integration. Until then the old integration keeps working from the Home Assistant host.
- Pair each wall tablet once after updating: Settings in the add-on panel, Create pairing code, then enter it on the tablet.
- If a Home Assistant long-lived token was ever saved in Overwatch settings, revoke it in your HA profile and create a new one.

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
