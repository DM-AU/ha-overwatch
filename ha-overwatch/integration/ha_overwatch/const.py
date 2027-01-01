"""Constants for HA Overwatch integration."""
DOMAIN = "ha_overwatch"
DEFAULT_URL = "http://localhost:8099"
# Written by the add-on when it installs this integration. Sent with every
# request so the add-on knows the caller is this integration.
API_KEY = "__OW_INTEGRATION_KEY__"
HEADERS = {"X-Overwatch-Key": API_KEY}
# Must match COMMAND_EVENT in the add-on (server-modules/core/ha-listener.js).
EVENT_COMMAND = "ha_overwatch_command"
# Must match TIMER_EVENT there.
EVENT_TIMER = "ha_overwatch_timer_command"
# Must match TRIGGERED_EVENT there. Sent by the add-on.
EVENT_TRIGGERED = "ha_overwatch_zones_triggered"
# Must match ALARMS_TRIGGERED_EVENT there. Sent by the add-on.
EVENT_ALARMS_TRIGGERED = "ha_overwatch_alarms_triggered"
