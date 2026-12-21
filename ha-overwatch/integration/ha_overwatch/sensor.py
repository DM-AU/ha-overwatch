"""Sensor platform for HA Overwatch alarm effective states.

Read-only alarm effective-state sensors. Alarm effective sensors dynamically add
new renamed entities and remove stale deleted/renamed registry entries, matching
switch/platform lifecycle behaviour.
"""
from __future__ import annotations
import logging
import re
from homeassistant.components.sensor import SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from .const import DOMAIN
from . import AlarmEffectiveCoordinator

_LOGGER = logging.getLogger(__name__)


def _slug(value: str) -> str:
    raw = str(value or "").lower()
    raw = re.sub(r"[^a-z0-9]+", "_", raw).strip("_")
    return raw or "alarm"


def _alarm_slug(alarm: dict) -> str:
    # Server alarm payload id is the current HA-facing alarm slug.
    return _slug(alarm.get("id") or alarm.get("name") or alarm.get("raw_id") or "alarm")


def _dev(url: str) -> DeviceInfo:
    return DeviceInfo(
        identifiers={(DOMAIN, "overwatch")},
        name="HA Overwatch",
        manufacturer="HA Overwatch",
        model="Floor Plan Dashboard",
        configuration_url=url,
    )


def _registry_entries(registry):
    return list(getattr(registry, "entities", {}).values())


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    coordinator: AlarmEffectiveCoordinator = hass.data[DOMAIN][entry.entry_id]["alarm_effective_coordinator"]
    known_unique_ids: set[str] = set()

    def _build_entities() -> list[OverwatchAlarmEffectiveSensor]:
        alarms = (coordinator.data or {}).get("alarms", [])
        return [OverwatchAlarmEffectiveSensor(coordinator, alarm) for alarm in alarms]

    def _remove_stale_registry_entries(current_unique_ids: set[str]) -> None:
        registry = er.async_get(hass)
        for reg_entry in _registry_entries(registry):
            if getattr(reg_entry, "platform", None) != DOMAIN:
                continue
            if getattr(reg_entry, "domain", None) != "sensor":
                continue
            uid = getattr(reg_entry, "unique_id", "") or ""
            if not (uid.startswith("overwatch_alarm_") and uid.endswith("_effective_state")):
                continue
            if uid in current_unique_ids:
                continue
            entity_id = getattr(reg_entry, "entity_id", None)
            if entity_id:
                registry.async_remove(entity_id)
                _LOGGER.info("Overwatch: removed stale alarm effective sensor %s (uid=%s)", entity_id, uid)
            known_unique_ids.discard(uid)

    def _sync_entities() -> None:
        entities = _build_entities()
        current_unique_ids = {e._attr_unique_id for e in entities}
        _remove_stale_registry_entries(current_unique_ids)

        new_entities = [e for e in entities if e._attr_unique_id not in known_unique_ids]
        if new_entities:
            _LOGGER.info("Overwatch: adding %d alarm effective sensor entities", len(new_entities))
            for e in new_entities:
                known_unique_ids.add(e._attr_unique_id)
            async_add_entities(new_entities, update_before_add=False)

        removed = known_unique_ids - current_unique_ids
        if removed:
            registry = er.async_get(hass)
            for uid in removed:
                entity_id = registry.async_get_entity_id("sensor", DOMAIN, uid)
                if entity_id:
                    registry.async_remove(entity_id)
                    _LOGGER.info("Overwatch: removed deleted alarm effective sensor %s (uid=%s)", entity_id, uid)
            known_unique_ids.difference_update(removed)

    _sync_entities()
    entry.async_on_unload(coordinator.async_add_listener(_sync_entities))


class OverwatchAlarmEffectiveSensor(CoordinatorEntity, SensorEntity):
    """Read-only effective state sensor for one HA-Overwatch alarm profile."""

    _attr_should_poll = False
    _attr_icon = "mdi:shield-alert"

    def __init__(self, coordinator: AlarmEffectiveCoordinator, alarm: dict) -> None:
        super().__init__(coordinator)
        self._slug = _alarm_slug(alarm)
        self._attr_unique_id = f"overwatch_alarm_{self._slug}_effective_state"
        self._attr_name = f"Alarm: {alarm.get('name') or self._slug}"
        self.entity_id = f"sensor.overwatch_alarm_{self._slug}"
        self._attr_device_info = _dev(coordinator.url)

    def _alarm(self) -> dict:
        for alarm in (self.coordinator.data or {}).get("alarms", []):
            if _alarm_slug(alarm) == self._slug:
                return alarm
        return {}

    @property
    def native_value(self) -> str:
        alarm = self._alarm()
        return str(alarm.get("state") or "unknown")

    @property
    def extra_state_attributes(self) -> dict:
        alarm = self._alarm()
        return {
            "raw_id": alarm.get("raw_id"),
            "alarm_id": alarm.get("id", self._slug),
            "name": alarm.get("name"),
            "role": alarm.get("role"),
            "builtin": alarm.get("builtin"),
            "selected_zones": alarm.get("selected_zones", 0),
            "active_zones": alarm.get("active_zones", 0),
            "suppressed_zones": alarm.get("suppressed_zones", 0),
            "suppression_reasons": alarm.get("suppression_reasons", []),
        }
