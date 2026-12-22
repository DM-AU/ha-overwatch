"""A sharp picture from a camera's live video, for the incident report (D-058).

Some cameras, such as several UniFi Protect ones, give Home Assistant only small still pictures although their video is sharp.
Home Assistant can take a picture from that video, but has no address for it, so this is one. It needs a sign-in, like
Home Assistant's own camera pictures.
"""
from __future__ import annotations
import asyncio
from aiohttp import web
from homeassistant.auth.permissions.const import POLICY_READ
from homeassistant.components.http import KEY_HASS_USER, HomeAssistantView
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from .const import DOMAIN

TIMEOUT = 15   # the video may still have to start


class StillView(HomeAssistantView):
    """The next picture of a camera's live video."""

    url = f"/api/{DOMAIN}/still/{{entity_id}}"
    name = f"api:{DOMAIN}:still"

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass

    async def get(self, request: web.Request, entity_id: str) -> web.Response:
        if not request[KEY_HASS_USER].permissions.check_entity(entity_id, POLICY_READ):
            raise web.HTTPForbidden
        # Here, so that a Home Assistant that moved these only loses the sharp pictures, not the integration.
        from homeassistant.components.camera import Image  # noqa: PLC0415
        from homeassistant.components.camera.helper import get_camera_from_entity_id  # noqa: PLC0415
        from homeassistant.components.camera.img_util import scale_jpeg_camera_image  # noqa: PLC0415
        try:
            async with asyncio.timeout(TIMEOUT):
                camera = get_camera_from_entity_id(self.hass, entity_id)
                stream = await camera.async_create_stream()
                if stream is None:
                    raise web.HTTPNotFound
                picture = await stream.async_get_image(wait_for_next_keyframe=True)
        except HomeAssistantError as err:
            raise web.HTTPNotFound from err
        except TimeoutError as err:
            raise web.HTTPGatewayTimeout from err
        if not picture:
            raise web.HTTPBadGateway
        picture = await self.hass.async_add_executor_job(scale_jpeg_camera_image, Image("image/jpeg", picture), 1920, 1080)
        return web.Response(body=picture, content_type="image/jpeg")
