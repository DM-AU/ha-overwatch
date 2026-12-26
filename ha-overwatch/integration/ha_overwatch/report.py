"""The page behind the download link of an incident report that is too big to email (D-057).

A report can also have a link that needs no sign-in, if someone turned that on in the add-on (D-109): SharedReportView.

The page and the file both need a Home Assistant sign-in: the page is a hidden panel of the frontend, which asks Home
Assistant to sign the file's address for a few minutes. The add-on itself is never reachable from outside.
"""
from __future__ import annotations
from pathlib import Path
import re
import time
from aiohttp import web
from homeassistant.components import panel_custom
from homeassistant.components.http import HomeAssistantView, StaticPathConfig
from homeassistant.core import HomeAssistant
from homeassistant.loader import async_get_integration
from homeassistant.util import dt as dt_util
from .const import DOMAIN

SCRIPT = "overwatch-report-page.js"
SCRIPT_URL = f"/{DOMAIN}/{SCRIPT}"
PANEL = "overwatch-report"
TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")
INCIDENT = re.compile(r"(test-)?[0-9]{1,13}")
NAMES = ("report", "report-so-far")


class ReportsReadyView(HomeAssistantView):
    """Tells the add-on that links to reports work: Home Assistant has loaded this version."""

    url = f"/api/{DOMAIN}/reports"
    name = f"api:{DOMAIN}:reports"

    async def get(self, request: web.Request) -> web.Response:
        return self.json({"ready": True, "shared": True})


class ReportView(HomeAssistantView):
    """One report as a PDF, for anyone signed in to Home Assistant."""

    url = f"/api/{DOMAIN}/report/{{incident}}/{{name}}"
    name = f"api:{DOMAIN}:report"

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass

    async def head(self, request: web.Request, incident: str, name: str) -> web.StreamResponse:
        return await self.get(request, incident, name)

    async def get(self, request: web.Request, incident: str, name: str) -> web.StreamResponse:
        media = self.hass.config.media_dirs.get("local")
        if not media or not INCIDENT.fullmatch(incident) or name not in NAMES:
            raise web.HTTPNotFound
        path = Path(media) / "ha-overwatch" / "incidents" / incident / f"{name}.pdf"
        if not await self.hass.async_add_executor_job(path.is_file):
            raise web.HTTPNotFound
        # The id is when it began, in milliseconds.
        began = dt_util.as_local(dt_util.utc_from_timestamp(int(incident.removeprefix("test-")) / 1000))
        return web.FileResponse(path, headers={
            "Content-Type": "application/pdf",
            "Content-Disposition": f'attachment; filename="Incident report {began:%Y-%m-%d}.pdf"',
            "Cache-Control": "no-store",
        })


class SharedReportView(HomeAssistantView):
    """One report as a PDF, for anyone who has its link: the add-on made a copy with a name of 256 random bits.

    It only reads, and tells nothing about a name that does not exist. The time of the file is when the link ends.
    """

    url = f"/api/{DOMAIN}/shared/{{token}}"
    name = f"api:{DOMAIN}:shared"
    requires_auth = False

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass

    async def get(self, request: web.Request, token: str) -> web.StreamResponse:
        media = self.hass.config.media_dirs.get("local")
        if not media or not TOKEN.fullmatch(token):
            raise web.HTTPNotFound
        path = Path(media) / "ha-overwatch" / "shared" / f"{token}.pdf"
        if not await self.hass.async_add_executor_job(_still_shared, path):
            raise web.HTTPNotFound
        return web.FileResponse(path, headers={
            "Content-Type": "application/pdf",
            "Content-Disposition": 'inline; filename="HA Overwatch report.pdf"',
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
            "X-Robots-Tag": "noindex, nofollow, noarchive",
        })


def _still_shared(path: Path) -> bool:
    try:
        return path.is_file() and path.stat().st_mtime > time.time()
    except OSError:
        return False


async def async_register_reports(hass: HomeAssistant) -> None:
    hass.http.register_view(ReportsReadyView())
    hass.http.register_view(ReportView(hass))
    hass.http.register_view(SharedReportView(hass))
    # Only this file: the folder above it holds const.py with the integration key.
    await hass.http.async_register_static_paths(
        [StaticPathConfig(SCRIPT_URL, str(Path(__file__).parent / "www" / SCRIPT), False)])
    integration = await async_get_integration(hass, DOMAIN)
    # Without a title the panel is not listed in the sidebar.
    await panel_custom.async_register_panel(
        hass, frontend_url_path=PANEL, webcomponent_name="overwatch-report-page",
        module_url=f"{SCRIPT_URL}?v={integration.version}")
