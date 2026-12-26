"""Switch platform for HA Overwatch.

Switch entities store their state in HA directly (restored across restarts).
async_turn_on/off just writes the state — HA is the single source of truth.
The dashboard reads switch states from haStates via the existing WS proxy.
Entity IDs are set explicitly to ensure predictable naming.
"""
from __future__ import annotations
import logging
from homeassistant.components.switch import SwitchEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.core import callback
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.restore_state import RestoreEntity
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from .const import DOMAIN, EVENT_COMMAND
from . import ZoneCoordinator

_LOGGER = logging.getLogger(__name__)


async def async_setup_entry(
    hass: HomeAssistant, entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    coordinator: ZoneCoordinator = hass.data[DOMAIN][entry.entry_id]["zone_coordinator"]

    # Track which unique_ids have already been added so we can add new ones dynamically
    known_unique_ids: set[str] = set()

    def _build_entities(data: dict) -> list:
        entities = []
        # Master (always one)
        entities.append(OverwatchMasterSwitch(coordinator))
        for a in data.get("alarms", []):
            entities.append(OverwatchAlarmSwitch(coordinator, a))
        for g in data.get("groups", []):
            entities.append(OverwatchGroupSwitch(coordinator, g))
        for z in data.get("zones", []):
            entities.append(OverwatchZoneSwitch(coordinator, z))
        for f in data.get("floors", []):
            entities.append(OverwatchZoneFloorSwitch(coordinator, f))
        entities.append(OverwatchCameraAllSwitch(coordinator))
        for g in data.get("camera_groups", []):
            entities.append(OverwatchCameraGroupSwitch(coordinator, g))
        for z in data.get("camera_zones", []):
            entities.append(OverwatchCameraZoneSwitch(coordinator, z))
        for f in data.get("floors", []):
            entities.append(OverwatchCameraFloorSwitch(coordinator, f))
        for c in data.get("cameras", []):
            entities.append(OverwatchCameraSwitch(coordinator, c))
        return entities

    def _sync_entities() -> None:
        """Called on every coordinator update — adds new and removes deleted entities."""
        data = coordinator.data or {}
        all_entities = _build_entities(data)
        current_unique_ids = {e._attr_unique_id for e in all_entities}

        # Add new entities
        new_entities = [e for e in all_entities if e._attr_unique_id not in known_unique_ids]
        if new_entities:
            _LOGGER.info("Overwatch: adding %d new switch entities dynamically", len(new_entities))
            for e in new_entities:
                known_unique_ids.add(e._attr_unique_id)
            async_add_entities(new_entities, update_before_add=False)

        # Remove deleted entities from the entity registry
        removed = known_unique_ids - current_unique_ids - {"overwatch_zone_master", "overwatch_camera_all"}
        if removed:
            registry = er.async_get(hass)
            for uid in removed:
                entity_id = registry.async_get_entity_id("switch", "ha_overwatch", uid)
                if entity_id:
                    registry.async_remove(entity_id)
                    _LOGGER.info("Overwatch: removed deleted switch entity %s (uid=%s)", entity_id, uid)
            known_unique_ids.difference_update(removed)

    # Initial add
    _sync_entities()

    # Re-run on every coordinator refresh so new/deleted zones appear without HA restart
    entry.async_on_unload(coordinator.async_add_listener(_sync_entities))


def _dev(coordinator: ZoneCoordinator) -> DeviceInfo:
    return DeviceInfo(
        identifiers={(DOMAIN, "overwatch")},
        name="HA Overwatch",
        manufacturer="HA Overwatch",
        model="Floor Plan Dashboard",
        configuration_url=coordinator.url,
    )


class OWSwitch(CoordinatorEntity, SwitchEntity, RestoreEntity):
    """Base switch — state lives in HA, restored across restarts.
    
    entity_id is set explicitly so it is always predictable regardless
    of device name or HA naming conventions.
    """
    _attr_should_poll = False
    # Switches that stand for a set of zones tell the add-on about every turn_on
    # and turn_off. HA reports a state change only when the state differs, so
    # arming an alarm that is already on (Partial) would otherwise go unnoticed.
    _announce_commands = False

    def __init__(self, coordinator, entity_id: str, unique_id: str, name: str, icon: str = "mdi:shield"):
        super().__init__(coordinator)
        # Set entity_id explicitly — this overrides HA's auto-generation
        self.entity_id = entity_id
        self._attr_unique_id = unique_id
        self._attr_name = name
        self._attr_icon = icon
        self._attr_device_info = _dev(coordinator)
        self._is_on = True

    @property
    def is_on(self) -> bool:
        return self._is_on

    @property
    def available(self) -> bool:
        # The switch state is held here in HA, not in the add-on, so it stays
        # usable while the add-on restarts. Going unavailable and back would
        # look like a state change to automations and to the add-on cascade.
        return True

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        # Restore the last real on/off. An "unavailable" or "unknown" saved
        # during an HA shutdown must not overwrite it with the default (#7).
        state = await self.async_get_last_state()
        if state is not None and state.state in ("on", "off"):
            self._is_on = state.state == "on"

    async def async_turn_on(self, **kwargs) -> None:
        self._is_on = True
        self.async_write_ha_state()
        self._announce(True)

    async def async_turn_off(self, **kwargs) -> None:
        self._is_on = False
        self.async_write_ha_state()
        self._announce(False)

    def _announce(self, on: bool) -> None:
        if self._announce_commands:
            self.hass.bus.async_fire(
                EVENT_COMMAND, {"entity_id": self.entity_id, "on": on}, context=self._context)

    @callback
    def _handle_coordinator_update(self) -> None:
        # Do not republish state on coordinator refresh — state is authoritative in HA
        pass


class OverwatchMasterSwitch(OWSwitch):
    _announce_commands = True

    def __init__(self, c):
        super().__init__(c,
            entity_id="switch.overwatch_zone_master",
            unique_id="overwatch_zone_master",
            name="Overwatch Zone Master",
            icon="mdi:shield-home")


class OverwatchAlarmSwitch(OWSwitch):
    _announce_commands = True

    def __init__(self, c, a):
        aid = a["id"]
        super().__init__(c,
            entity_id=f"switch.overwatch_alarm_{aid}",
            unique_id=f"overwatch_alarm_{aid}",
            name=f"Alarm: {a.get('name', aid)}",
            icon="mdi:shield-alert")
        # Only for a switch HA has no saved state for: a new or renamed alarm.
        self._is_on = bool(a.get("armed", False))


class OverwatchGroupSwitch(OWSwitch):
    _announce_commands = True

    def __init__(self, c, g):
        gid = g["id"]
        super().__init__(c,
            entity_id=f"switch.overwatch_zone_group_{gid}",
            unique_id=f"overwatch_zone_group_{gid}",
            name=f"Zone Group: {g.get('name', gid)}",
            icon="mdi:layers")


class OverwatchZoneSwitch(OWSwitch):
    # Turning on every zone arms an alarm that was left Disarmed with its zones
    # on (D-106), and then no zone changes state.
    _announce_commands = True

    def __init__(self, c, z):
        zid = z["id"]
        super().__init__(c,
            entity_id=f"switch.overwatch_zone_{zid}",
            unique_id=f"overwatch_zone_{zid}",
            name=f"Zone: {z.get('name', zid)}",
            icon="mdi:map-marker-radius")
        # Only for a switch HA has no saved state for: a new zone, or one renamed, which keeps
        # the armed state it had under its old name (#60).
        self._is_on = bool(z.get("armed", True))


class OverwatchZoneFloorSwitch(OWSwitch):
    _announce_commands = True

    def __init__(self, c, f):
        fid = f["id"]
        super().__init__(c,
            entity_id=f"switch.overwatch_zone_floor_{fid}",
            unique_id=f"overwatch_zone_floor_{fid}",
            name=f"Zone Floor: {f.get('name', fid)}",
            icon="mdi:floor-plan")


class OverwatchCameraFloorSwitch(OWSwitch):
    def __init__(self, c, f):
        fid = f["id"]
        super().__init__(c,
            entity_id=f"switch.overwatch_camera_floor_{fid}",
            unique_id=f"overwatch_camera_floor_{fid}",
            name=f"Camera Floor: {f.get('name', fid)}",
            icon="mdi:cctv")


class OverwatchCameraAllSwitch(OWSwitch):
    def __init__(self, c):
        super().__init__(c,
            entity_id="switch.overwatch_camera_all",
            unique_id="overwatch_camera_all",
            name="Camera All",
            icon="mdi:cctv")


class OverwatchCameraGroupSwitch(OWSwitch):
    def __init__(self, c, g):
        gid = g["id"]
        super().__init__(c,
            entity_id=f"switch.overwatch_camera_group_{gid}",
            unique_id=f"overwatch_camera_group_{gid}",
            name=f"Camera Group: {g.get('name', gid)}",
            icon="mdi:cctv")


class OverwatchCameraZoneSwitch(OWSwitch):
    def __init__(self, c, z):
        zid = z["id"]
        super().__init__(c,
            entity_id=f"switch.overwatch_camera_zone_{zid}",
            unique_id=f"overwatch_camera_zone_{zid}",
            name=f"Camera Zone: {z.get('name', zid)}",
            icon="mdi:cctv")


class OverwatchCameraSwitch(OWSwitch):
    def __init__(self, c, cam):
        cid = cam["id"]
        bare = cid[len("camera."):] if cid.startswith("camera.") else cid
        safe = bare.replace(".", "_").replace("-", "_")
        super().__init__(c,
            entity_id=f"switch.overwatch_camera_{safe}",
            unique_id=f"overwatch_camera_{safe}",
            name=f"Camera: {cam.get('name', cid)}",
            icon="mdi:cctv")
