"""Binary sensor platform for HA Overwatch.

Reads zone trigger state from /ow/triggered and alarm trigger state from
/ow/alarms/triggered. Alarm triggered entities dynamically add new renamed
entities and remove stale deleted/renamed registry entries.
"""
from __future__ import annotations
import logging
from homeassistant.components.binary_sensor import BinarySensorDeviceClass, BinarySensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from .const import DOMAIN
from . import TriggeredCoordinator, ZoneCoordinator, AlarmTriggeredCoordinator

_LOGGER = logging.getLogger(__name__)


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
    data = hass.data[DOMAIN][entry.entry_id]
    zone_coordinator: ZoneCoordinator = data["zone_coordinator"]
    trig_coordinator: TriggeredCoordinator = data["triggered_coordinator"]
    alarm_trig_coordinator: AlarmTriggeredCoordinator | None = data.get("alarm_triggered_coordinator")
    known_unique_ids: set[str] = set()

    def _build_entities() -> list:
        zone_data = zone_coordinator.data or {}
        groups = zone_data.get("groups", [])
        zones = zone_data.get("zones", [])
        entities = [OverwatchMasterTriggered(trig_coordinator, zone_coordinator)]
        entities.extend(OverwatchGroupTriggered(trig_coordinator, g) for g in groups)
        entities.extend(OverwatchZoneTriggered(trig_coordinator, z) for z in zones)
        if alarm_trig_coordinator:
            alarms = (alarm_trig_coordinator.data or {}).get("alarms", [])
            entities.extend(OverwatchAlarmTriggeredArmed(alarm_trig_coordinator, a) for a in alarms)
            entities.extend(OverwatchAlarmTriggeredDisarmed(alarm_trig_coordinator, a) for a in alarms)
        return entities

    def _remove_stale_registry_entries(current_unique_ids: set[str]) -> None:
        registry = er.async_get(hass)
        for reg_entry in _registry_entries(registry):
            if getattr(reg_entry, "platform", None) != DOMAIN:
                continue
            if getattr(reg_entry, "domain", None) != "binary_sensor":
                continue
            uid = getattr(reg_entry, "unique_id", "") or ""
            is_alarm_trigger = uid.startswith("overwatch_alarm_") and (uid.endswith("_triggered_armed") or uid.endswith("_triggered_disarmed"))
            if not is_alarm_trigger:
                continue
            if uid in current_unique_ids:
                continue
            entity_id = getattr(reg_entry, "entity_id", None)
            if entity_id:
                registry.async_remove(entity_id)
                _LOGGER.info("Overwatch: removed stale alarm triggered binary sensor %s (uid=%s)", entity_id, uid)
            known_unique_ids.discard(uid)

    def _sync_entities() -> None:
        entities = _build_entities()
        current_unique_ids = {e._attr_unique_id for e in entities}
        _remove_stale_registry_entries(current_unique_ids)

        new_entities = [e for e in entities if e._attr_unique_id not in known_unique_ids]
        if new_entities:
            _LOGGER.info("Overwatch: adding %d binary sensor entities", len(new_entities))
            for e in new_entities:
                known_unique_ids.add(e._attr_unique_id)
            async_add_entities(new_entities, update_before_add=False)

        removed = known_unique_ids - current_unique_ids - {"overwatch_zone_master_triggered"}
        if removed:
            registry = er.async_get(hass)
            for uid in removed:
                entity_id = registry.async_get_entity_id("binary_sensor", DOMAIN, uid)
                if entity_id:
                    registry.async_remove(entity_id)
                    _LOGGER.info("Overwatch: removed deleted binary sensor %s (uid=%s)", entity_id, uid)
            known_unique_ids.difference_update(removed)

    _sync_entities()
    entry.async_on_unload(zone_coordinator.async_add_listener(_sync_entities))
    if alarm_trig_coordinator:
        entry.async_on_unload(alarm_trig_coordinator.async_add_listener(_sync_entities))


class OWSensor(CoordinatorEntity, BinarySensorEntity):
    _attr_device_class = BinarySensorDeviceClass.MOTION
    _attr_should_poll = False

    def __init__(self, coord, entity_id: str, unique_id: str, name: str, url: str) -> None:
        super().__init__(coord)
        self._attr_unique_id = unique_id
        self._attr_name = name
        self.entity_id = entity_id
        self._attr_device_info = _dev(url)


class OverwatchMasterTriggered(OWSensor):
    def __init__(self, trig: TriggeredCoordinator, zone_coord: ZoneCoordinator) -> None:
        super().__init__(trig,
            entity_id="binary_sensor.overwatch_zone_master_triggered",
            unique_id="overwatch_zone_master_triggered",
            name="Overwatch Zone Master Triggered",
            url=trig.url)
        self._zone_coord = zone_coord

    @property
    def is_on(self) -> bool:
        data = self.coordinator.data or {}
        return any(bool(v) for v in data.values())


class OverwatchGroupTriggered(OWSensor):
    def __init__(self, trig: TriggeredCoordinator, g: dict) -> None:
        gid = g["id"]
        super().__init__(trig,
            entity_id=f"binary_sensor.overwatch_zone_group_{gid}_triggered",
            unique_id=f"overwatch_zone_group_{gid}_triggered",
            name=f"Zone Group Triggered: {g.get('name', gid)}",
            url=trig.url)
        self._zone_ids = g.get("zone_ids", [])

    @property
    def is_on(self) -> bool:
        data = self.coordinator.data or {}
        return any(bool(data.get(zid)) for zid in self._zone_ids)


class OverwatchZoneTriggered(OWSensor):
    def __init__(self, trig: TriggeredCoordinator, z: dict) -> None:
        zid = z["id"]
        sid = z.get("slug") or z.get("id")
        super().__init__(trig,
            entity_id=f"binary_sensor.overwatch_zone_{sid}_triggered",
            unique_id=f"overwatch_zone_{sid}_triggered",
            name=f"Zone Triggered: {z.get('name', zid)}",
            url=trig.url)
        self._zid = sid

    @property
    def is_on(self) -> bool:
        data = self.coordinator.data or {}
        return bool(data.get(self._zid))


class OverwatchAlarmTriggeredBase(CoordinatorEntity, BinarySensorEntity):
    _attr_should_poll = False
    _attr_device_class = BinarySensorDeviceClass.MOTION

    def __init__(self, coord: AlarmTriggeredCoordinator, alarm: dict, suffix: str, name_suffix: str) -> None:
        super().__init__(coord)
        aid = str(alarm.get("id") or alarm.get("raw_id") or alarm.get("name") or "alarm")
        self._alarm_id = aid
        self.entity_id = f"binary_sensor.overwatch_alarm_{aid}_{suffix}"
        self._attr_unique_id = f"overwatch_alarm_{aid}_{suffix}"
        self._attr_name = f"Alarm: {alarm.get('name') or aid} {name_suffix}"
        self._attr_device_info = _dev(coord.url)

    def _alarm_state(self) -> dict:
        for a in (self.coordinator.data or {}).get("alarms", []):
            if str(a.get("id") or a.get("raw_id") or "") == self._alarm_id:
                return a
        return {}

    @property
    def extra_state_attributes(self) -> dict:
        # Only values that change when the alarm really changes. A per-poll
        # timestamp here made HA record a state change every poll, which fired
        # automations and filled the logbook (#6).
        a = self._alarm_state()
        zones = []
        for z in a.get("triggered_zones", []) or []:
            zones.append({
                **z,
                "matches": [
                    {k: v for k, v in m.items() if k != "last_updated"}
                    for m in (z.get("matches") or [])
                ],
            })
        return {
            "alarm_id": a.get("id"),
            "raw_id": a.get("raw_id"),
            "warn_no_filters": a.get("warn_no_filters", False),
            "filters": a.get("filters", {}),
            "triggered_zones": zones,
            "state": a.get("state"),
        }


class OverwatchAlarmTriggeredArmed(OverwatchAlarmTriggeredBase):
    def __init__(self, coord: AlarmTriggeredCoordinator, alarm: dict) -> None:
        super().__init__(coord, alarm, "triggered_armed", "Triggered Armed")

    @property
    def is_on(self) -> bool:
        return bool(self._alarm_state().get("triggered_armed"))


class OverwatchAlarmTriggeredDisarmed(OverwatchAlarmTriggeredBase):
    def __init__(self, coord: AlarmTriggeredCoordinator, alarm: dict) -> None:
        super().__init__(coord, alarm, "triggered_disarmed", "Triggered Disarmed")

    @property
    def is_on(self) -> bool:
        return bool(self._alarm_state().get("triggered_disarmed"))
