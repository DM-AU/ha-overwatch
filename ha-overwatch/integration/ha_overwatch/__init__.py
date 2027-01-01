"""HA Overwatch integration."""
from __future__ import annotations
import asyncio
import logging
from datetime import timedelta
import aiohttp
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_URL, Platform
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from .const import DOMAIN, EVENT_ALARMS_TRIGGERED, EVENT_TRIGGERED, HEADERS
from .camera import AlertCameraView
from .card import async_register_card
from .report import async_register_reports
from .still import StillView

_LOGGER = logging.getLogger(__name__)
PLATFORMS = [Platform.SWITCH, Platform.BINARY_SENSOR, Platform.SENSOR, Platform.ALARM_CONTROL_PANEL, Platform.CAMERA]


async def _fetch_json(hass: HomeAssistant, url: str, timeout: int):
    """GET JSON from the add-on using HA's shared HTTP session.

    Raises UpdateFailed on any error so entities show as unavailable (Fault)
    instead of reporting a made-up "clear"/"off" state while the add-on is
    unreachable.
    """
    try:
        session = async_get_clientsession(hass)
        async with session.get(url, headers=HEADERS, timeout=aiohttp.ClientTimeout(total=timeout)) as resp:
            if resp.status != 200:
                raise UpdateFailed(f"Add-on returned {resp.status} for {url}")
            return await resp.json(content_type=None)
    except (aiohttp.ClientError, asyncio.TimeoutError, ValueError) as err:
        raise UpdateFailed(f"Cannot reach add-on: {err}") from err


async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    await async_register_card(hass)
    await async_register_reports(hass)
    hass.http.register_view(StillView(hass))
    hass.http.register_view(AlertCameraView(hass))
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    url = entry.data[CONF_URL]

    # Zone structure coordinator — polls /ow/zones hourly
    zone_coordinator = ZoneCoordinator(hass, url)
    try:
        await zone_coordinator.async_config_entry_first_refresh()
    except Exception as err:
        raise ConfigEntryNotReady(f"Cannot reach HA Overwatch add-on: {err}") from err

    # Triggered state coordinator — told by the add-on at once, and polls /ow/triggered every 5s
    triggered_coordinator = TriggeredCoordinator(hass, url)
    await triggered_coordinator.async_config_entry_first_refresh()

    # Alarm effective-state coordinator — read-only sensors, no switch writes/cascade
    alarm_effective_coordinator = AlarmEffectiveCoordinator(hass, url)
    await alarm_effective_coordinator.async_config_entry_first_refresh()

    alarm_triggered_coordinator = AlarmTriggeredCoordinator(hass, url)
    await alarm_triggered_coordinator.async_config_entry_first_refresh()

    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = {
        "zone_coordinator":       zone_coordinator,
        "triggered_coordinator":  triggered_coordinator,
        "alarm_effective_coordinator": alarm_effective_coordinator,
        "alarm_triggered_coordinator": alarm_triggered_coordinator,
    }
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(hass.bus.async_listen(EVENT_TRIGGERED, triggered_coordinator.on_pushed))
    entry.async_on_unload(hass.bus.async_listen(EVENT_ALARMS_TRIGGERED, alarm_triggered_coordinator.on_pushed))
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unload_ok:
        hass.data[DOMAIN].pop(entry.entry_id, None)
    return unload_ok


class ZoneCoordinator(DataUpdateCoordinator):
    """Fetches zone/group/camera structure — changes rarely."""

    def __init__(self, hass: HomeAssistant, url: str) -> None:
        super().__init__(hass, _LOGGER, name="HA Overwatch Zones",
            update_interval=timedelta(seconds=30))
        self.url = url

    async def _async_update_data(self) -> dict:
        data = await _fetch_json(self.hass, f"{self.url}/ow/zones", 10)
        if not isinstance(data, dict):
            raise UpdateFailed("Add-on returned an unexpected zones payload")
        _LOGGER.debug("Overwatch: %d zones, %d groups, %d cameras",
            len(data.get("zones", [])),
            len(data.get("groups", [])),
            len(data.get("cameras", [])))
        return data


class TriggeredCoordinator(DataUpdateCoordinator):
    """Zone triggered states: the add-on sends each change as an event (D-049).

    Polling /ow/triggered every 5s stays as a safety net for a missed event,
    and is what marks the entities unavailable when the add-on stops.
    """

    def __init__(self, hass: HomeAssistant, url: str) -> None:
        super().__init__(hass, _LOGGER, name="HA Overwatch Triggered",
            update_interval=timedelta(seconds=5))
        self.url = url
        self._pushes = 0

    @callback
    def on_pushed(self, event: Event) -> None:
        """The add-on reports the zones that just changed."""
        zones = event.data.get("zones")
        if not isinstance(zones, dict) or not self.last_update_success:
            return
        self._pushes += 1
        # Not async_set_updated_data: that would put off the next poll each time.
        self.data = {**(self.data or {}), **zones}
        self.async_update_listeners()

    async def _async_update_data(self) -> dict:
        pushes = self._pushes
        data = await _fetch_json(self.hass, f"{self.url}/ow/triggered", 5)
        if pushes != self._pushes:
            return self.data  # a change arrived during the request, so this answer may be older
        return data if isinstance(data, dict) else {}


class AlarmEffectiveCoordinator(DataUpdateCoordinator):
    """Polls /ow/alarms/effective for read-only alarm effective-state sensors."""

    def __init__(self, hass: HomeAssistant, url: str) -> None:
        super().__init__(hass, _LOGGER, name="HA Overwatch Alarm Effective State",
            update_interval=timedelta(seconds=5))
        self.url = url

    async def _async_update_data(self) -> dict:
        data = await _fetch_json(self.hass, f"{self.url}/ow/alarms/effective", 5)
        if not isinstance(data, dict):
            raise UpdateFailed("Add-on returned an unexpected alarms payload")
        if not isinstance(data.get("alarms"), list):
            data["alarms"] = []
        return data


class AlarmTriggeredCoordinator(DataUpdateCoordinator):
    """Alarm triggered states: sent by the add-on at once (D-132), and polled as a safety net."""

    def __init__(self, hass: HomeAssistant, url: str) -> None:
        super().__init__(hass, _LOGGER, name="HA Overwatch Alarm Triggered", update_interval=timedelta(seconds=5))
        self.url = url
        self._pushes = 0

    @callback
    def on_pushed(self, event: Event) -> None:
        """The add-on reports the alarms that just changed."""
        alarms = event.data.get("alarms")
        if not isinstance(alarms, list) or not self.last_update_success:
            return
        changed = {a.get("raw_id"): a for a in alarms if isinstance(a, dict)}
        known = (self.data or {}).get("alarms", [])
        self._pushes += 1
        # A new or renamed alarm waits for the next poll.
        self.data = {**(self.data or {}), "alarms": [changed.get(a.get("raw_id"), a) for a in known]}
        self.async_update_listeners()

    async def _async_update_data(self) -> dict:
        pushes = self._pushes
        data = await _fetch_json(self.hass, f"{self.url}/ow/alarms/triggered", 5)
        if pushes != self._pushes:
            return self.data  # a change arrived during the request, so this answer may be older
        if not isinstance(data, dict):
            raise UpdateFailed("Add-on returned an unexpected alarms payload")
        if not isinstance(data.get("alarms"), list):
            data["alarms"] = []
        return data
