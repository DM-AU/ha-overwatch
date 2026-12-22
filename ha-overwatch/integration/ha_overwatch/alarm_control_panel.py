"""Alarm panel platform for HA Overwatch: one panel for each Overwatch alarm.

A panel holds no state of its own. On or off is the alarm's switch
(switch.overwatch_alarm_<id>), and arming or disarming the panel turns that
switch on or off, so both always agree and the add-on's rules apply (D-038).
Partial and Triggered come from the add-on. HA has no Partial state: a Partial
alarm shows as armed, with the disarmed zones in the attributes (D-040).
"""
from __future__ import annotations
import logging
from homeassistant.components.alarm_control_panel import (
    AlarmControlPanelEntity,
    AlarmControlPanelEntityFeature,
    AlarmControlPanelState,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from .const import DOMAIN
from . import AlarmEffectiveCoordinator, AlarmTriggeredCoordinator

_LOGGER = logging.getLogger(__name__)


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

    _sync_entities()
    entry.async_on_unload(effective.async_add_listener(_sync_entities))


class OverwatchAlarmPanel(CoordinatorEntity, AlarmControlPanelEntity):
    """One Overwatch alarm as a Home Assistant alarm panel."""

    _attr_should_poll = False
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
        self.async_on_remove(self._triggered.async_add_listener(self.async_write_ha_state))
        self.async_on_remove(
            async_track_state_change_event(self.hass, [self._switch], self._switch_changed))

    @callback
    def _switch_changed(self, event) -> None:
        self.async_set_context(event.context)
        self.async_write_ha_state()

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
        return AlarmControlPanelState.ARMED_AWAY

    @property
    def extra_state_attributes(self) -> dict:
        disarmed = [z["zone_name"] for z in self._find(self.coordinator).get("suppression_reasons", [])]
        # The add-on reports up to 5 s after the switch: a Disarmed alarm is never Partial.
        if self.alarm_state in (None, AlarmControlPanelState.DISARMED):
            disarmed = []
        return {"partial": bool(disarmed), "disarmed_zones": disarmed}

    async def async_alarm_arm_away(self, code: str | None = None) -> None:
        await self._set(True)

    async def async_alarm_disarm(self, code: str | None = None) -> None:
        await self._set(False)

    async def _set(self, on: bool) -> None:
        await self.hass.services.async_call(
            "switch", "turn_on" if on else "turn_off", {"entity_id": self._switch},
            blocking=True, context=self._context)
