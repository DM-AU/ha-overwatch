# HA Overwatch architecture

As of 0.05.35.53 (December 2026). This describes the code as it is, not as it should be; the target layout is at the end. Update this file in any PR that changes structure.

## Runtime picture

```
Wall tablet / browser
   |  HTTP + WebSocket (port 8099 direct, or HA ingress)
   v
server.js  (Node, inside the add-on container)
   |-- serves the dashboard files (index.html, app.js, modules/, cameras.html ...)
   |-- /ow/* JSON API: zones, floors, groups, pins, alarms, automations, cameras
   |-- WebSocket proxy: browser <-> Home Assistant, authenticated by the server
   |-- its own HA WebSocket listener (keeps a server-side copy of HA states)
   |-- camera snapshot cache (/ow/snap-cache/<entity>)
   |-- writes the ha_overwatch custom integration into /config/custom_components
   v
Home Assistant (Supervisor API at http://supervisor/core, token from SUPERVISOR_TOKEN)
   ^
   |  HTTP polling: /ow/zones hourly, /ow/triggered every 5 s
ha_overwatch custom integration (Python, runs inside HA)
   creates switch.overwatch_*, binary_sensor.overwatch_*, sensor.overwatch_* entities
```

## Add-on packaging (`ha-overwatch/`)

| File | Role |
| --- | --- |
| `config.yaml` | Add-on manifest. `version` here is the version HA sees. Port 8099 direct plus ingress. Maps `/config` read-write. |
| `build.yaml` | Base images (HA Alpine 3.19, all architectures). |
| `Dockerfile` | Installs Node, installs server npm dependencies into `/opt/ha-overwatch/node_modules` (outside `/app`, so never served), copies `dashboard/` to `/app`, seeds default config. |
| `package.json`, `package-lock.json` | Server runtime dependencies, pinned (only `ws`). Run `npm ci` in `ha-overwatch/` for local development; the smoke test does this. |
| `run.sh` | Creates `/config/ha-overwatch/{config,img}` on first run, sets `NODE_PATH` and starts `node /app/server.js 8099 /config/ha-overwatch`. |

## Persistent data (on the HA host, `/config/ha-overwatch/`)

| Path | Contents |
| --- | --- |
| `config/ui.yaml` | UI settings; in standalone mode also `ha_url` and `ha_token` |
| `config/zones/index.json`, `config/zones/groups_index.json` | Zones (polygons, linked devices) and groups |
| `config/floors.json` | Floors and their images |
| `config/alarms.json` | Alarm definitions |
| `config/automations.json` | Overwatch-managed automation index |
| `config/arm_allowed_ips.json` | Devices allowed to arm and disarm |
| `config/cam_low_res.json`, `config/cam_pinned.json` | Camera options |
| `config/automation_errors.json`, `config/automation_trace_scan.json` | Automation error monitor |
| `img/` | Uploaded floor plans |

`/config/` and `/img/` URL paths are served straight from this folder.

## Server (`dashboard/server.js`, about 4,700 lines)

Sections in file order: helpers and config loading; zones; pins (lights, sirens, cameras, doors); floors and alarms storage; groups; name slugs; HA registry cache; server-side HA state refresh; camera snapshot cache; `automations.yaml` parser; automation trace and error monitor; the request handler (one long `if` chain, about 60 routes); the embedded custom integration (Python source held as strings); the custom component writer; the server-side HA state listener (connection itself in `server-modules/ha-connection.js`); the browser WebSocket proxy; managed alarm response automations; automation action controls; HA automation config builder.

### HA connection (`dashboard/server-modules/ha-connection.js`)

The server's own connection to HA (`ws://supervisor/core/api/websocket`, supervisor token) is a small module on the `ws` library. It logs in, sends HA's `ping` every 30 s and drops the socket if no `pong` comes within 10 s, and reconnects with backoff (1 s doubling to 30 s) on every failure: refused, 502 while HA starts, hung handshake, rejected login, closed socket. After every login `startHAListener` in `server.js` resubscribes to `state_changed`, refetches all states and the registries. `/ow/health` shows `haListenerConnected` and `haListenerReconnectCount`. Tests: `scripts/test-ha-connection.js` (run by the smoke test) against a fake HA. `OW_HA_WS_URL` overrides the URL for local testing only.

The server cascades master, group and floor switches to their members (`cascadeSwitchState`), and so does every open dashboard (`app.js`). Both act only on a real on/off flip (D-027).

Alarm state is computed on the server (`/ow/alarms/effective`, `/ow/alarms/triggered`), producing `armed_full`, `armed_partial`, `disarmed`, `triggered_armed`, `triggered_disarmed`. These names predate the locked terminology in CLAUDE.md and will be migrated in Phase 3.

## Front end (`dashboard/`)

Classic scripts sharing globals, loaded in this order by `index.html` (and `cameras.html`, which omits `automations.js`):

| File | Scope |
| --- | --- |
| `modules/ow-utils.js` | Helpers needed before app.js (`escapeHtml` ...) |
| `modules/ow-door-pins.js` | Door pin schema, multi-zone doors |
| `modules/ow-floors.js` | Floor CRUD, active floor, multi-panel layouts |
| `modules/ow-settings.js` | Settings panel, draggable panel helper, floor config |
| `modules/ow-sidebar.js` | Sidebar collapse and expand |
| `modules/ow-toast.js` | Save toasts |
| `modules/ow-log.js` | Connection and event log, server health checks |
| `modules/ow-pins.js` | Map pins (lights, sirens, cameras), tap actions, animation |
| `modules/ow-zone-editor.js` | Zone Editor panel and device search |
| `modules/ow-alarms.js` | Alarm Manager UI |
| `app.js` (about 4,500 lines) | Everything else: config loading and polling, HA WebSocket handling, floor plan SVG, zone popups, status dropdowns, arm and disarm, IP allow-list check |
| `cameras.js` | Camera wall: snapshot grid driven by triggered zones |
| `automations.js` (about 2,400 lines) | Automation Editor and Alarm Response Editor (admin only) |
| `style.css` | All styles |
| `modules/*.html` | HTML fragments for panels |

Changes made by one browser are picked up by others through `/ow/health`'s `dataVersion`, which bumps on every data write.

## Home Assistant integration (`ha_overwatch`)

Python files `__init__.py`, `const.py`, `config_flow.py`, `switch.py`, `binary_sensor.py`, `sensor.py`, embedded in `server.js` and written to `/config/custom_components/ha_overwatch`. Entities include `switch.overwatch_zone_<id>`, `switch.overwatch_zone_group_<id>`, `switch.overwatch_zone_floor_<id>`, `switch.overwatch_zone_master`, `switch.overwatch_alarm_<id>`, `switch.overwatch_camera_*`, `binary_sensor.overwatch_zone_<id>_triggered` and group and master equivalents. It polls the add-on rather than being pushed to, which is why structure changes can take up to an hour to appear in HA.

## Target layout (Phase 2)

```
ha-overwatch/overwatch/            (renamed from dashboard/)
  server/        core: http, router, storage, ha-client, auth
  features/
    alarms/      routes.js, ui.js, README.md
    zones/  doors/  cameras/  automations/  floors/  status-bar/  settings/  log/
  integration/   ha_overwatch Python package as real files
```

Each feature folder owns its server routes, its front-end module and a README, so a change to one feature touches only that folder.
