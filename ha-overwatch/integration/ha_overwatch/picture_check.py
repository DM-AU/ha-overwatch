"""Tells a damaged picture of a camera's live video from a good one (D-084).

When part of a video picture is lost on its way from the camera, the decoder makes up the rest: smears, noise or solid green.
With H.265 it does not say so, and Home Assistant passes the picture on. So this looks at the picture itself. Plain Pillow and
no Home Assistant, so that scripts/test-picture-check.py can run it.
"""
from __future__ import annotations
from io import BytesIO
from statistics import median
from PIL import Image

GRID = (32, 18)
GREEN_PART = 0.01     # of the picture
DIFFERENT = 30        # of 255, in the average colour of a cell
CHANGED_PART = 0.12   # a person or an animal changes less than this between two pictures
CHANGED_ROW = 0.4      # damage runs on from left to right, a person or an animal is narrower


class Look:
    """What a picture looks like from far away."""

    def __init__(self, picture: bytes) -> None:
        with Image.open(BytesIO(picture)) as image:
            image.draft("RGB", (320, 180))   # reads a large JPEG at a fraction of its size
            image = image.convert("RGB")
            self._cells = _colours(image.resize(GRID, Image.Resampling.BOX))
            fine = _colours(image.resize((GRID[0] * 2, GRID[1] * 2), Image.Resampling.BOX))
        # What the decoder never got to is zero in all three parts of the video, which is exactly this green.
        green = sum(r < 16 and abs(g - 135) < 12 and b < 16 for r, g, b in fine)
        self.damaged = green >= len(fine) * GREEN_PART

    def agrees(self, other: Look) -> bool:
        """Whether both show the same scene. Damage is hardly ever the same twice."""
        changes = [[a - b for a, b in zip(mine, theirs)] for mine, theirs in zip(self._cells, other._cells)]
        light = [median(c[i] for c in changes) for i in range(3)]   # the whole picture became lighter or darker
        changed = [max(abs(c[i] - light[i]) for i in range(3)) > DIFFERENT for c in changes]
        rows = [sum(changed[i:i + GRID[0]]) for i in range(0, len(changed), GRID[0])]
        return sum(rows) <= len(changed) * CHANGED_PART and max(rows) <= GRID[0] * CHANGED_ROW


def _colours(image: Image.Image) -> list[tuple[int, ...]]:
    data = image.tobytes()
    return list(zip(data[::3], data[1::3], data[2::3]))


def look(picture: bytes | None) -> Look | None:
    """None when it is not a picture that can be read, or a damaged one."""
    if not picture:
        return None
    try:
        seen = Look(picture)
    except (OSError, ValueError, SyntaxError):
        return None
    return None if seen.damaged else seen
