"""A sharp picture from a camera's live video, for the incident report (D-058).

Some cameras, such as several UniFi Protect ones, give Home Assistant only small still pictures although their video is sharp.
Home Assistant can take a picture from that video, but has no address for it, so this is one. It needs a sign-in, like
Home Assistant's own camera pictures. A picture is only given when another one confirms that it is not damaged (D-084).
"""
from __future__ import annotations
import asyncio
import logging
from typing import Any
from aiohttp import web
from homeassistant.auth.permissions.const import POLICY_READ
from homeassistant.components.http import KEY_HASS_USER, HomeAssistantView
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from .const import DOMAIN
from .picture_check import Look, look

_LOGGER = logging.getLogger(__name__)
TIMEOUT = 15   # the video may still have to start
STILL_TIMEOUT = 5
AGE_HEADER = "X-Overwatch-Picture-Age-Ms"


class StillView(HomeAssistantView):
    """The next good picture of a camera's live video."""

    url = f"/api/{DOMAIN}/still/{{entity_id}}"
    name = f"api:{DOMAIN}:still"

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass

    async def get(self, request: web.Request, entity_id: str) -> web.Response:
        if not request[KEY_HASS_USER].permissions.check_entity(entity_id, POLICY_READ):
            raise web.HTTPForbidden
        # Here, so that a Home Assistant that moved these only loses the sharp pictures, not the integration.
        from homeassistant.components.camera import Image, async_get_image  # noqa: PLC0415
        from homeassistant.components.camera.helper import get_camera_from_entity_id  # noqa: PLC0415
        from homeassistant.components.camera.img_util import scale_jpeg_camera_image  # noqa: PLC0415
        pictures = GoodPictures(self.hass)
        found = None
        try:
            async with asyncio.timeout(TIMEOUT):
                camera = get_camera_from_entity_id(self.hass, entity_id)
                stream = await camera.async_create_stream()
                if stream is None:
                    raise web.HTTPNotFound
                found = await pictures.next(stream)
        except HomeAssistantError as err:
            raise web.HTTPNotFound from err
        except TimeoutError as err:
            if not pictures.waiting:
                raise web.HTTPGatewayTimeout from err
        if not found:   # too few pictures in that time, or no two alike: the camera's own picture may confirm one
            try:
                found = await pictures.confirmed_by((await async_get_image(self.hass, entity_id, STILL_TIMEOUT)).content)
            except HomeAssistantError as err:
                _LOGGER.debug("No picture from %s to compare with: %s", entity_id, err)
        if not found:
            _LOGGER.info("The live video of %s gave no picture that is sure to be undamaged", entity_id)
            raise web.HTTPBadGateway
        taken, picture = found
        age = round((self.hass.loop.time() - taken) * 1000)
        picture = await self.hass.async_add_executor_job(scale_jpeg_camera_image, Image("image/jpeg", picture), 1920, 1080)
        return web.Response(body=picture, content_type="image/jpeg", headers={AGE_HEADER: str(age)})


class GoodPictures:
    """Pictures of a live video, each held until another one agrees with it."""

    def __init__(self, hass: HomeAssistant) -> None:
        self._hass = hass
        self.waiting: list[tuple[float, bytes, Look]] = []

    async def next(self, stream: Any) -> tuple[float, bytes]:
        """The first one from now on that is good, and when it came."""
        # When the video runs already, its latest picture is there at once. It is from before now, so it only confirms.
        last = await self._picture(stream, wait=False)
        before = await self._look(last)
        while True:
            picture = await self._picture(stream, wait=True)
            taken = self._hass.loop.time()
            if picture is None or picture == last:   # it could not be read, and Home Assistant gave the one before again
                continue
            last = picture
            if not (seen := await self._look(picture)):
                continue
            self.waiting.append((taken, picture, seen))
            if before and seen.agrees(before):
                return taken, picture
            for earlier in self.waiting[:-1]:
                if seen.agrees(earlier[2]):
                    return earlier[0], earlier[1]

    async def confirmed_by(self, picture: bytes) -> tuple[float, bytes] | None:
        """The first one that looks like this picture."""
        seen = await self._look(picture)
        return next(((taken, one) for taken, one, its in self.waiting if seen and its.agrees(seen)), None)

    async def _look(self, picture: bytes | None) -> Look | None:
        return await self._hass.async_add_executor_job(look, picture)

    @staticmethod
    async def _picture(stream: Any, wait: bool) -> bytes | None:
        try:
            return await stream.async_get_image(wait_for_next_keyframe=wait)
        except (ValueError, OSError):   # what the decoder raises for one it cannot read at all
            return None
