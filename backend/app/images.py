"""Image validation for uploaded sketches and photos.

Only PNG / JPEG / WebP data URLs are accepted. Images are decoded with Pillow
(which rejects corrupt or disguised files), size-limited, re-encoded and
checked for being empty or blurry so the user gets a useful message.
"""

from __future__ import annotations

import base64
import binascii
import io
import re
from dataclasses import dataclass

from PIL import Image, ImageChops, ImageFilter, ImageOps, ImageStat, UnidentifiedImageError

Image.MAX_IMAGE_PIXELS = 40_000_000  # decompression-bomb guard

_DATA_URL = re.compile(r"^data:(image/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$")
MAX_SIDE = 1536


class ImageError(ValueError):
    """The upload is not an acceptable image."""


@dataclass
class ImageInfo:
    mime: str
    b64: str
    width: int
    height: int
    blank: bool
    blurry: bool
    sharpness: float

    def notes(self) -> list[str]:
        out = []
        if self.blank:
            out.append("The image looks blank or almost uniform.")
        elif self.blurry:
            out.append("The image looks blurry; recognition may be less reliable.")
        return out


def decode_data_url(data_url: str, max_bytes: int) -> ImageInfo:
    data_url = data_url.strip()
    head = data_url[:64]
    if not re.match(r"^data:image/(?:png|jpeg|jpg|webp);base64,", head):
        raise ImageError("Images must be PNG, JPEG or WebP data URLs.")
    if (len(data_url) - len(head)) * 3 // 4 > max_bytes:
        raise ImageError(f"The image is too large (max {max(1, max_bytes // (1024 * 1024))} MB).")
    m = _DATA_URL.match(data_url)
    if not m:
        raise ImageError("The image data is not valid base64.")
    try:
        raw = base64.b64decode(re.sub(r"\s+", "", m.group(2)), validate=True)
    except (binascii.Error, ValueError) as e:
        raise ImageError("The image data is not valid base64.") from e
    if len(raw) > max_bytes:
        raise ImageError(f"The image is too large (max {max_bytes // (1024 * 1024)} MB).")
    try:
        with Image.open(io.BytesIO(raw)) as probe:
            probe.verify()
        img = Image.open(io.BytesIO(raw))
        img.load()
    except (UnidentifiedImageError, OSError, SyntaxError, Image.DecompressionBombError) as e:
        raise ImageError("The file could not be decoded as an image.") from e
    if img.format not in {"PNG", "JPEG", "WEBP"}:
        raise ImageError("Only PNG, JPEG and WebP images are supported.")
    if min(img.size) < 32:
        raise ImageError("The image is too small to analyze.")

    img = ImageOps.exif_transpose(img)
    if img.mode in ("RGBA", "LA", "P"):
        bg = Image.new("RGB", img.size, (255, 255, 255))
        rgba = img.convert("RGBA")
        bg.paste(rgba, mask=rgba.split()[-1])
        img = bg
    else:
        img = img.convert("RGB")
    img.thumbnail((MAX_SIDE, MAX_SIDE))

    blank, blurry, sharpness = assess(img)
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return ImageInfo("image/png", base64.b64encode(buf.getvalue()).decode("ascii"), img.width, img.height, blank, blurry, sharpness)


def _percentile(hist: list[int], q: float) -> int:
    total, acc = sum(hist), 0
    for i, v in enumerate(hist):
        acc += v
        if acc >= total * q:
            return i
    return len(hist) - 1


def assess(img: Image.Image) -> tuple[bool, bool, float]:
    """(blank, blurry, sharpness).

    Sharpness is the 99.9th percentile of the absolute Laplacian response
    (0-128): crisp pen lines saturate it, defocused photos stay in single digits.
    """
    gray = img.convert("L")
    gray.thumbnail((512, 512))
    stddev = ImageStat.Stat(gray).stddev[0]
    lap = gray.filter(ImageFilter.Kernel((3, 3), [0, 1, 0, 1, -4, 1, 0, 1, 0], scale=1, offset=128))
    w, h = lap.size
    lap = lap.crop((2, 2, max(3, w - 2), max(3, h - 2)))  # PIL leaves border pixels unfiltered
    magnitude = ImageChops.difference(lap, Image.new("L", lap.size, 128))
    sharpness = float(_percentile(magnitude.histogram(), 0.999))
    blank = stddev < 2.5
    blurry = not blank and sharpness < 12
    return blank, blurry, sharpness
