# HA-Overwatch

A floor plan based alarm and monitoring dashboard for Home Assistant, designed as a full-screen wall-mounted panel for tablets and phones.

## Features

- **Interactive floor plan** with zone overlays that flash when triggered
- **Live HA integration** via WebSocket — real-time sensor state updates
- **Per-zone device linking** — sensors, cameras, lights, sirens per zone
- **Alarms** you arm and disarm, and zones you turn on and off
- **HA entity mirroring** — exposes zone state as `input_boolean` entities for automations
- **Event log** with category filters (system / zones / entities / HA)
- **Configurable alarm labels**, colours per entity type, fade duration
- **Works on older devices** — no heavy frameworks, plain HTML/JS

## Installation

### Add to Home Assistant

1. In HA, go to **Settings → Add-ons → Add-on Store**
2. Click **⋮ → Repositories**
3. Add: `https://github.com/DM-AU/ha-overwatch`
4. Find **HA-Overwatch** in the store and click **Install**
5. Start the add-on — dashboard available on port **8099**

### Standalone (without HA Add-on)

```bash
cd ha-overwatch/overwatch
node server.js 8099
# Open http://localhost:8099
```

## HA Entity IDs created (for automations)

| Entity | Description |
|--------|-------------|
| `input_boolean.overwatch_master_armed` | Master arm state |
| `input_boolean.overwatch_master_triggered` | Master triggered state |
| `input_boolean.overwatch_zone_<name>_armed` | Per-zone arm state |
| `input_boolean.overwatch_zone_<name>_triggered` | Per-zone triggered state |

Run **☁ Setup HA** in the Zones editor to create these entities.

## Configuration

Settings are stored in `/config/ha-overwatch/config/ui.yaml` (HA Add-on) or `config/ui.yaml` (standalone). Edit via the Settings panel in the dashboard.

## What the words mean

[docs/DEFINITIONS.md](docs/DEFINITIONS.md) explains every word the app uses, such as Partial, Triggered and Report.

## Development

Start with [CLAUDE.md](CLAUDE.md) for the working rules, then [docs/DEFINITIONS.md](docs/DEFINITIONS.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DECISIONS.md](docs/DECISIONS.md) and [docs/ROADMAP.md](docs/ROADMAP.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md). Run `bash scripts/smoke-test.sh` before opening a pull request.

## Updating

Change `version` in `ha-overwatch/config.yaml` (CLAUDE.md says which number goes up) and merge to `main`. Home Assistant then shows an update.
