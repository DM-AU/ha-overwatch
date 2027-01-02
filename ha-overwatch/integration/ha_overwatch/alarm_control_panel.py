"""Alarm panel platform for HA Overwatch: one panel for each Overwatch alarm.

A panel holds no state of its own. On or off is the alarm's switch
(switch.overwatch_alarm_<id>), and arming or disarming the panel turns that
switch on or off, so both always agree and the add-on's rules apply (D-038).
Partial and Triggered come from the add-on. HA has no Partial state: a Partial
alarm shows as "Armed custom bypass", with the disarmed zones in the attributes
(D-040).

Timers run in the add-on (D-041). The services here only pass a button press on
to it; the attributes show what it reports back.
"""
from __future__ import annotations
import logging
import voluptuous as vol
from homeassistant.components.alarm_control_panel import (
    AlarmControlPanelEntity,
    AlarmControlPanelEntityFeature,
    AlarmControlPanelState,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv, entity_platform, entity_registry as er
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.event import async_call_later, async_track_state_change_event
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from .const import DOMAIN, EVENT_TIMER
from . import AlarmEffectiveCoordinator, AlarmTriggeredCoordinator

_LOGGER = logging.getLogger(__name__)

# Must match LEVELS in the add-on (server-modules/core/alarm-rules.js).
LEVELS = ["armed", "partial", "zones_on", "zones_off"]

# Seconds the add-on gets to change the zones after a press.
REFRESH_DELAY = 1


def _unique_id(alarm: dict) -> str:
    return f"overwatch_alarm_{alarm['id']}_panel"


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    data = hass.data[DOMAIN][entry.entry_id]
    effective: AlarmEffectiveCoordinator = data["alarm_effective_coordinator"]
    triggered: AlarmTriggeredCoordinator = data["alarm_triggered_coordinator"]
    known: set[str] = set()

    @callback
    def _sync_entities() -> None:
        """Add panels for new alarms and remove those of deleted or renamed ones."""
        if not effective.last_update_success:
            return
        alarms = {_unique_id(a): a for a in effective.data["alarms"] if a.get("id")}

        registry = er.async_get(hass)
        for reg_entry in er.async_entries_for_config_entry(registry, entry.entry_id):
            if reg_entry.domain == "alarm_control_panel" and reg_entry.unique_id not in alarms:
                registry.async_remove(reg_entry.entity_id)
                _LOGGER.info("Overwatch: removed alarm panel %s", reg_entry.entity_id)

        new = [uid for uid in alarms if uid not in known]
        known.clear()
        known.update(alarms)
        if new:
            async_add_entities(OverwatchAlarmPanel(effective, triggered, alarms[uid]) for uid in new)

    platform = entity_platform.async_get_current_platform()
    platform.async_register_entity_service(
        "add_alarm_time",
        {vol.Required("minutes"): vol.All(vol.Coerce(int), vol.Range(min=1, max=1440)),
         # How a timed disarm leaves the zones (#222); left out, the alarm's own choice.
         vol.Optional("level"): vol.In(["zones_on", "zones_off"])},
        "async_add_alarm_time")
    platform.async_register_entity_service(
        "set_alarm_level", {vol.Required("level"): vol.In(LEVELS)}, "async_set_alarm_level")
    platform.async_register_entity_service("stop_alarm_timer", None, "async_stop_alarm_timer")
    platform.async_register_entity_service("stay_disarmed", None, "async_stay_disarmed")
    platform.async_register_entity_service("acknowledge_trigger", None, "async_acknowledge_trigger")

    _sync_entities()
    entry.async_on_unload(effective.async_add_listener(_sync_entities))


class OverwatchAlarmPanel(CoordinatorEntity, AlarmControlPanelEntity):
    """One Overwatch alarm as a Home Assistant alarm panel."""

    _attr_should_poll = False
    # The same for months: no need to keep it with every state in the history.
    _unrecorded_attributes = frozenset({"zones"})
    _attr_code_arm_required = False
    # One way to be armed. "Away" is the one HA's cards, voice assistants and
    # automations expect first.
    _attr_supported_features = AlarmControlPanelEntityFeature.ARM_AWAY

    def __init__(
        self,
        effective: AlarmEffectiveCoordinator,
        triggered: AlarmTriggeredCoordinator,
        alarm: dict,
    ) -> None:
        super().__init__(effective)
        self._alarm_id = alarm["id"]
        self._switch = f"switch.overwatch_alarm_{self._alarm_id}"
        self._triggered = triggered
        self._refresh_timer = None
        self.entity_id = f"alarm_control_panel.overwatch_alarm_{self._alarm_id}"
        self._attr_unique_id = _unique_id(alarm)
        self._attr_name = f"Alarm: {alarm.get('name') or self._alarm_id}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, "overwatch")},
            name="HA Overwatch",
            manufacturer="HA Overwatch",
            model="Floor Plan Dashboard",
            configuration_url=effective.url,
        )

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        self.async_on_remove(self._cancel_refresh)
        self.async_on_remove(self._triggered.async_add_listener(self.async_write_ha_state))
        self.async_on_remove(
            async_track_state_change_event(self.hass, [self._switch], self._switch_changed))

    @callback
    def _switch_changed(self, event) -> None:
        self.async_set_context(event.context)
        self.async_write_ha_state()
        self._refresh_soon()

    @callback
    def _refresh_soon(self) -> None:
        """Show the add-on's answer to a press now rather than at the next poll."""
        self._cancel_refresh()

        async def _refresh(_now) -> None:
            self._refresh_timer = None
            # async_request_refresh would hold a second press back for up to 10 s.
            await self.coordinator.async_refresh()

        self._refresh_timer = async_call_later(self.hass, REFRESH_DELAY, _refresh)

    @callback
    def _cancel_refresh(self) -> None:
        if self._refresh_timer:
            self._refresh_timer()
            self._refresh_timer = None

    def _find(self, coordinator) -> dict:
        for alarm in (coordinator.data or {}).get("alarms", []):
            if alarm.get("id") == self._alarm_id:
                return alarm
        return {}

    @property
    def available(self) -> bool:
        # Without the add-on, arming would not arm any zone.
        return super().available and bool(self._find(self.coordinator))

    @property
    def alarm_state(self) -> AlarmControlPanelState | None:
        switch = self.hass.states.get(self._switch)
        if switch is None or switch.state not in (STATE_ON, STATE_OFF):
            return None
        if switch.state == STATE_OFF:
            return AlarmControlPanelState.DISARMED
        if self._triggered.last_update_success and self._find(self._triggered).get("triggered_armed"):
            return AlarmControlPanelState.TRIGGERED
        if self._pending_ends_at:
            return AlarmControlPanelState.PENDING
        if self._find(self.coordinator).get("arming_ends_at"):
            return AlarmControlPanelState.ARMING
        if self._partial:
            return AlarmControlPanelState.ARMED_CUSTOM_BYPASS
        return AlarmControlPanelState.ARMED_AWAY

    @property
    def _pending_ends_at(self) -> str | None:
        """When the entry delay ends and the alarm goes off, unless it is disarmed."""
        if not self._triggered.last_update_success:
            return None
        return self._find(self._triggered).get("pending_ends_at")

    @property
    def _partial(self) -> bool:
        return self._find(self.coordinator).get("state") == "partial"

    @property
    def extra_state_attributes(self) -> dict:
        alarm = self._find(self.coordinator)
        disarmed = [z["zone_name"] for z in alarm.get("suppression_reasons", [])]
        timer = alarm.get("timer") or {}
        triggered, triggered_by = [], []
        if self.alarm_state in (AlarmControlPanelState.TRIGGERED, AlarmControlPanelState.PENDING):
            for zone in self._find(self._triggered).get("triggered_zones", []):
                if not zone.get("armed"):
                    continue
                triggered.append(zone["zone_name"])
                triggered_by += [
                    {
                        "zone": zone["zone_name"],
                        "type": match.get("type"),
                        "name": match.get("name") or match.get("entity_id"),
                        "entity_id": match.get("entity_id"),
                        "since": match.get("last_changed"),
                    }
                    for match in zone.get("matches", [])
                ]
        # The add-on reports a moment after the switch: a Disarmed alarm is never Partial.
        if not self._partial or self.alarm_state in (None, AlarmControlPanelState.DISARMED):
            disarmed = []
        return {
            "partial": bool(disarmed),
            "disarmed_zones": disarmed,
            # Every zone of the alarm, [{name, entity_id, floor}], on or off.
            "zones": alarm.get("zones", []),
            "triggered_zones": triggered,
            "triggered_by": triggered_by,
            # {at, count, reasons}, until someone acknowledges it here or dismisses it on an Overwatch dashboard.
            "last_triggered": self._find(self._triggered).get("notice"),
            "arming_ends_at": alarm.get("arming_ends_at") if self.alarm_state == AlarmControlPanelState.ARMING else None,
            # Doors and windows that were open when their zone was armed: watched once they close.
            "not_watched": [f"{d['name']} ({d['zone']})" for d in alarm.get("not_watched", [])],
            "pending_ends_at": self._pending_ends_at if self.alarm_state == AlarmControlPanelState.PENDING else None,
            # "disarm": Disarmed for now, arms again at the end. "arm": arms at the end.
            "timer": timer.get("kind"),
            "timer_ends_at": timer.get("ends_at"),
            "timer_started_by": timer.get("by"),
            # While a door is open the timer waits: "Front Gate closes". Then it runs for this many minutes.
            "timer_waiting_for": timer.get("waiting"),
            "timer_minutes_after": timer.get("waiting_min"),
            # The same as a notice: "Front Gate is open", "it closes".
            "timer_waiting_open": timer.get("waiting_open"),
            "timer_waiting_then": timer.get("waiting_then"),
        }

    async def async_alarm_arm_away(self, code: str | None = None) -> None:
        await self._set(True)

    async def async_alarm_disarm(self, code: str | None = None) -> None:
        await self._set(False)

    async def _set(self, on: bool) -> None:
        await self.hass.services.async_call(
            "switch", "turn_on" if on else "turn_off", {"entity_id": self._switch},
            blocking=True, context=self._context)
        # Arming a Partial alarm does not change its switch, which is on already.
        self._refresh_soon()

    async def async_add_alarm_time(self, minutes: int, level: str | None = None) -> None:
        await self._timer("add", minutes=minutes, **({"level": level} if level else {}))

    async def async_set_alarm_level(self, level: str) -> None:
        await self._timer("level", level=level)

    async def async_stop_alarm_timer(self) -> None:
        await self._timer("stop")

    async def async_stay_disarmed(self) -> None:
        await self._timer("stay")

    async def async_acknowledge_trigger(self) -> None:
        """Clear "last triggered" on every dashboard until the alarm is triggered again."""
        notice = self._find(self._triggered).get("notice")
        if not notice:
            return
        # Which trigger was seen, so that a newer one is not cleared.
        await self._timer("acknowledge", at=notice.get("at"))

        async def _refresh(_now) -> None:
            await self._triggered.async_refresh()

        self.async_on_remove(async_call_later(self.hass, REFRESH_DELAY, _refresh))

    async def _timer(self, action: str, **data) -> None:
        user_id = self._context.user_id if self._context else None
        user = await self.hass.auth.async_get_user(user_id) if user_id else None
        self.hass.bus.async_fire(
            EVENT_TIMER,
            {"alarm_id": self._alarm_id, "action": action,
             "by": user.name if user else "Home Assistant", **data},
            context=self._context)
        self._refresh_soon()
