"""Cameras for phone alerts: the picture that set the alarm off at once, then live pictures (D-064).

When an iPhone notification with a camera is opened, Home Assistant's app plays that camera. Live video takes seconds to start,
and until then there is nothing to see. A camera without the live video feature gets pictures one after another instead, so an
alert names one of these: it starts with the picture the add-on took for the alert, and goes on with about one live picture a
second. One is made for each camera when an alert first uses it, hidden from dashboards that are filled automatically.
"""
from __future__ import annotations
import asyncio
import base64
import binascii
import logging
from aiohttp import web
from homeassistant.components.camera import Camera, Image, async_get_image
from homeassistant.components.http import KEY_HASS_USER, HomeAssistantView
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_platform, entity_registry as er
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from .const import DOMAIN
from .picture_check import look

_LOGGER = logging.getLogger(__name__)
UNIQUE_ID = "overwatch_alert_camera_"   # followed by the entity id of the camera it shows
FIRST_SHOWN = 2.0       # seconds the alert's own picture stays
PICTURE_EVERY = 1.0
VIDEO_TIMEOUT = 12      # for the next picture of the live video, which may still have to start
STILL_TIMEOUT = 10
BOUNDARY = "overwatchpicture"


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    cameras = AlertCameras(entity_platform.async_get_current_platform())
    hass.data[DOMAIN][entry.entry_id]["alert_cameras"] = cameras
    # Those from before a restart, so that a notification sent then still opens. One whose camera is gone goes too.
    registry = er.async_get(hass)
    for row in er.async_entries_for_config_entry(registry, entry.entry_id):
        if row.domain != "camera" or not row.unique_id.startswith(UNIQUE_ID):
            continue
        source = row.unique_id[len(UNIQUE_ID):]
        if registry.async_get(source) or hass.states.get(source):
            await cameras.get(source)
        else:
            registry.async_remove(row.entity_id)


class AlertCameras:
    """The alert cameras there are, by the camera they show."""

    def __init__(self, platform: entity_platform.EntityPlatform) -> None:
        self._platform = platform
        self._cameras: dict[str, AlertCamera] = {}
        self._lock = asyncio.Lock()

    async def get(self, source: str) -> AlertCamera:
        async with self._lock:
            camera = self._cameras.get(source)
            if camera is None or camera.hass is None:   # new, or removed by hand
                camera = AlertCamera(source)
                await self._platform.async_add_entities([camera])
                self._cameras[source] = camera
            return camera


class AlertCamera(Camera):
    """The picture of the last alert from a camera, then live pictures."""

    _attr_entity_registry_visible_default = False

    def __init__(self, source: str) -> None:
        super().__init__()
        self._source = source
        self._live = source
        self._picture: bytes | None = None
        self._attr_unique_id = UNIQUE_ID + source
        name = source.partition(".")[2]
        self.entity_id = f"camera.overwatch_alert_{name}"
        self._attr_name = f"Overwatch alert {name.replace('_', ' ')}"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, "overwatch")})

    def set_alert(self, picture: bytes, live: str) -> None:
        self._picture = picture
        self._live = live

    async def async_camera_image(self, width: int | None = None, height: int | None = None) -> bytes | None:
        return (await async_get_image(self.hass, self._source, STILL_TIMEOUT, width, height)).content

    async def handle_async_mjpeg_stream(self, request: web.Request) -> web.StreamResponse:
        response = web.StreamResponse()
        response.content_type = f"multipart/x-mixed-replace; boundary={BOUNDARY}"
        await response.prepare(request)

        async def show(picture: bytes) -> None:
            kind = "image/png" if picture.startswith(b"\x89PNG") else "image/jpeg"
            await response.write(f"--{BOUNDARY}\r\nContent-Type: {kind}\r\nContent-Length: {len(picture)}\r\n\r\n".encode() + picture + b"\r\n")

        loop = self.hass.loop
        next_at = loop.time()
        if self._picture:
            # Twice, because some players show a picture only once the next one starts to arrive.
            await show(self._picture)
            await show(self._picture)
            next_at += FIRST_SHOWN
        pictures = LivePictures(self.hass, self._live, self._source)
        while True:
            picture = await pictures.next()
            await asyncio.sleep(max(0, next_at - loop.time()))
            next_at = loop.time() + PICTURE_EVERY
            if picture:
                await show(picture)
            elif request.transport is None or request.transport.is_closing():
                return response   # nobody is watching, and there was nothing to write that would have shown it


class LivePictures:
    """One picture after another: from the live video when there is any, else the camera's own still pictures.

    The video costs the camera system one stream for all viewers, where every still picture is a request of its own.
    """

    def __init__(self, hass: HomeAssistant, live: str, source: str) -> None:
        self._hass = hass
        self._live = live
        self._source = source
        self._video = True

    async def next(self) -> bytes | None:
        if self._video:
            try:
                async with asyncio.timeout(VIDEO_TIMEOUT):
                    picture = await self._from_video()
                if picture:
                    return picture
            except (HomeAssistantError, TimeoutError, ImportError, AttributeError) as err:
                _LOGGER.debug("No pictures from the live video of %s: %r", self._live, err)
            self._video = False
        for camera in dict.fromkeys((self._live, self._source)):
            try:
                return (await async_get_image(self._hass, camera, STILL_TIMEOUT)).content
            except HomeAssistantError as err:
                _LOGGER.debug("No picture from %s: %s", camera, err)
        return None

    async def _from_video(self) -> bytes | None:
        # Here, so that a Home Assistant that moved these only loses the pictures from the video, not the integration.
        from homeassistant.components.camera import CameraEntityFeature  # noqa: PLC0415
        from homeassistant.components.camera.helper import get_camera_from_entity_id  # noqa: PLC0415
        from homeassistant.components.camera.img_util import scale_jpeg_camera_image  # noqa: PLC0415
        camera = get_camera_from_entity_id(self._hass, self._live)
        if not camera.supported_features & CameraEntityFeature.STREAM:
            return None
        stream = await camera.async_create_stream()
        if stream is None:
            return None
        # Home Assistant stops a video that nobody plays after half a minute, and does not count this as playing.
        stream.add_provider("hls").idle_timer.awake()
        for _ in range(3):
            picture = await stream.async_get_image(wait_for_next_keyframe=True)
            if await self._hass.async_add_executor_job(look, picture):   # else partly green (D-084)
                break
        else:
            return None
        return await self._hass.async_add_executor_job(scale_jpeg_camera_image, Image("image/jpeg", picture), 960, 540)


class AlertCameraView(HomeAssistantView):
    """The add-on hands over the picture of an alert, and is told which camera the notification must name."""

    url = f"/api/{DOMAIN}/alert-camera"
    name = f"api:{DOMAIN}:alert-camera"

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass

    async def post(self, request: web.Request) -> web.Response:
        if not request[KEY_HASS_USER].is_admin:
            raise web.HTTPForbidden
        try:
            data = await request.json()
            source, live = str(data["camera"]), str(data["live"])
            picture = base64.b64decode(data["picture"], validate=True)
        except (ValueError, KeyError, TypeError, binascii.Error) as err:
            raise web.HTTPBadRequest from err
        if not picture or not all(c.startswith("camera.") and self.hass.states.get(c) for c in (source, live)):
            raise web.HTTPBadRequest
        for parts in self.hass.data.get(DOMAIN, {}).values():
            if cameras := parts.get("alert_cameras"):
                camera = await cameras.get(source)
                if not camera.hass or not camera.enabled:   # disabled by hand
                    break
                camera.set_alert(picture, live)
                return self.json({"entity_id": camera.entity_id})
        raise web.HTTPServiceUnavailable
