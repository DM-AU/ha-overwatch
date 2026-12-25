"""Tests for telling damaged camera pictures from good ones (integration/ha_overwatch/picture_check.py, D-084).
Run: python3 scripts/test-picture-check.py   (needs Pillow)"""
import importlib.util
import random
from io import BytesIO
from pathlib import Path
from PIL import Image, ImageDraw, ImageEnhance

path = Path(__file__).parent.parent / "ha-overwatch" / "integration" / "ha_overwatch" / "picture_check.py"
spec = importlib.util.spec_from_file_location("picture_check", path)
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)

W, H = 2560, 960
random.seed(1)
scene = Image.new("RGB", (W, H), (70, 120, 45))   # grass
draw = ImageDraw.Draw(scene)
draw.rectangle([0, 0, W, H // 3], fill=(150, 180, 210))
for _ in range(150):
    x, y, c = random.randrange(W), random.randrange(H), random.randrange(30, 200)
    draw.rectangle([x, y, x + random.randrange(20, 250), y + random.randrange(20, 150)], fill=(c, c - 10, c - 25))


def jpeg(image):
    out = BytesIO()
    image.save(out, "JPEG", quality=80)
    return out.getvalue()


def with_box(box, colour):
    image = scene.copy()
    ImageDraw.Draw(image).rectangle(box, fill=colour)
    return image


def smeared(top):
    """From `top` down, every row is the one above it, turning white."""
    image = scene.copy()
    row = scene.crop((0, top - 1, W, top)).resize((W, H - top))
    image.paste(Image.blend(row, Image.new("RGB", row.size, "white"), 0.6), (0, top))
    return image


good = check.look(jpeg(scene))
assert good, "a good picture, also with much grass"
assert check.look(None) is None and check.look(b"") is None and check.look(b"not a picture") is None
assert check.look(jpeg(with_box([W // 2, 0, W, H], (0, 135, 0)))) is None, "half solid green"
assert check.look(jpeg(with_box([0, H * 9 // 10, W, H], (0, 135, 0)))) is None, "a green strip"
assert check.look(jpeg(with_box([W // 2, 0, W, H], (20, 150, 40)))), "another green is not damage"

agrees = lambda image: check.look(jpeg(image)).agrees(good)
assert agrees(scene) and agrees(scene.resize((640, 240))), "the same scene, also smaller"
assert agrees(with_box([1200, 300, 1400, 900], (25, 25, 30))), "a person"
assert agrees(ImageEnhance.Brightness(scene).enhance(1.15)), "the light changed"
assert not agrees(smeared(H // 2)), "the lower half smeared"
assert not agrees(smeared(H * 3 // 4)), "the lowest quarter smeared"
assert not agrees(with_box([900, 400, W, 470], (230, 225, 235))), "a narrow damaged band"
assert not check.look(jpeg(smeared(H // 2))).agrees(check.look(jpeg(smeared(H // 4)))), "two damaged ones"
print("Camera picture tests passed")
