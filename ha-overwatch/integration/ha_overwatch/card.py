"""Loads the Overwatch alarm card (www/overwatch-alarm-card.js) on every HA dashboard (D-043)."""
from __future__ import annotations
from pathlib import Path
from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant
from homeassistant.loader import async_get_integration
from .const import DOMAIN

CARD = "overwatch-alarm-card.js"
CARD_URL = f"/{DOMAIN}/{CARD}"


async def async_register_card(hass: HomeAssistant) -> None:
    # Only this file: the folder above it holds const.py with the integration key.
    await hass.http.async_register_static_paths(
        [StaticPathConfig(CARD_URL, str(Path(__file__).parent / "www" / CARD), False)])
    integration = await async_get_integration(hass, DOMAIN)
    # The version makes browsers fetch the card again after an update.
    add_extra_js_url(hass, f"{CARD_URL}?v={integration.version}")
