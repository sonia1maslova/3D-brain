"""Render white, two-row MRIcroGL mosaics with one compact coordinate line."""

import gzip
import hashlib
import struct
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from verify_mricrogl import (
    BACKGROUND,
    REPORT,
    capture_set,
    contact_sheet,
    execute,
    font,
    setup,
)

OUTPUT = REPORT / "unified_mricrogl"


def pixel_counts(image, palette):
    pixels = np.asarray(image.convert("RGB"))
    return {
        item["hex"]: int(np.all(pixels == list(bytes.fromhex(item["hex"][1:])), axis=2).sum())
        for item in palette
    }


def add_header(body, settings, palette, viewer, lines):
    """Legacy layout imported by capture-fsleyes-lightbox-remote.py only."""
    scale = max(1, body.width / 1600)
    width = max(1600, body.width)
    height = round((156 + len(lines) * 32) * scale)
    panel = Image.new("RGB", (width, height + body.height + 24), BACKGROUND)
    panel.paste(body, ((width - body.width) // 2, height))
    draw = ImageDraw.Draw(panel)

    def label(x, y, text, size, bold=False, anchor="lm"):
        draw.text(
            (round(x * scale), round(y * scale)),
            text,
            font=font(round(size * scale), bold),
            fill="#233741" if bold else "#536972",
            anchor=anchor,
        )

    label(38, 31, settings["title"], 27, True)
    label(1562, 31, f"{viewer}    /    {settings['space']}  ·  mm", 21, anchor="rm")
    for index, (roi, colour) in enumerate(zip(settings["rois"], palette)):
        x = 40 + index * 516
        box = tuple(round(value * scale) for value in (x, 77, x + 26, 103))
        draw.ellipse(box, fill=colour["hex"])
        label(x + 42, 76, roi["zh"], 23, True)
        label(x + 42, 106, f"{roi['en']}    ·    ID {roi['id']}", 18)
    draw.line((36 * scale, 132 * scale, width - 36 * scale, 132 * scale), "#d6ddda", 2)
    for index, line in enumerate(lines):
        label(38, 157 + index * 32, line, 18)
    return panel


def positions(values, precision=6):
    return " ".join(f"{value:.{precision}f}".rstrip("0").rstrip(".") for value in values)


def space_axial_row(body, background, count, zoom):
    # MRIcroGL left-aligns a shorter top row. Redistribute only its white margin,
    # keeping the native scale and every voxel of each axial slice unchanged.
    with gzip.open(background) as stream:
        width, height = struct.unpack_from("<2h", stream.read(46), 42)
    width *= zoom
    height *= zoom
    if count * width >= body.width:
        return body
    panel = Image.new("RGB", body.size, BACKGROUND)
    panel.paste(body.crop((0, height, body.width, body.height)), (0, height))
    for index in range(count):
        left = index * width
        tile = body.crop((left, 0, left + width, height))
        centre = (index + 0.5) * body.width / count
        panel.paste(tile, (round(centre - width / 2), 0))
    return panel


def render(atlas, settings, palette, work):
    background, commands = setup(atlas, settings["animal"], palette, render_3d=False)
    slices = settings["slices"]
    axial, coronal, sagittal = [
        positions(slices[name]["mosaic_mm"]) for name in ("axial", "coronal", "sagittal")
    ]
    # Keep sub-mm precision in the renderer, round only the display strip.
    mosaic = f"A L- H 0 {axial}; C {coronal} S {sagittal}"
    path = work / "mosaic.png"
    zoom = 4 if settings["animal"] else 2
    commands.extend(
        [
            f"gl.bmpzoom({zoom})",
            f"gl.mosaic({mosaic!r})",
            "gl.wait(500)",
            f"gl.savebmp({str(path)!r})",
            "gl.wait(250)",
        ]
    )
    execute(work, commands)
    with Image.open(path) as raw:
        body = raw.convert("RGB")
    body = space_axial_row(body, background, len(slices["axial"]["mosaic_mm"]), zoom)
    counts = pixel_counts(body, palette)
    if min(counts.values()) < 10 or body.width < 1500:
        raise ValueError(f"Incomplete MRIcroGL capture: {atlas} {body.size} {counts}")
    return body, {
        "mosaic": mosaic,
        "background": background.name,
        "raw_size": body.size,
        "rgb_counts_100": counts,
    }


def capture(atlas, settings, palette):
    with tempfile.TemporaryDirectory(prefix="unified_gl_", dir=REPORT) as directory:
        body, record = render(atlas, settings, palette, Path(directory))
    planes = [("axial", "轴位 Z"), ("coronal", "冠状 Y"), ("sagittal", "矢状 X")]
    labels = []
    precision = 1 if settings["animal"] else 0
    for plane, title in planes:
        values = settings["slices"][plane]["mosaic_mm"]
        coords = ", ".join(f"{round(value, precision) or 0:g}" for value in values)
        labels.append(f"{title}  {coords} mm")
    strip = "     ·     ".join(labels)
    size = round(body.width / 76)
    while font(size).getlength(strip) > body.width - 50:
        size -= 1
    panel = Image.new("RGB", (body.width, body.height + 3 * size), BACKGROUND)
    panel.paste(body)
    draw = ImageDraw.Draw(panel)
    centre = (body.width // 2, body.height + 1.5 * size)
    draw.text(centre, strip, font=font(size), fill="#627780", anchor="mm")
    path = OUTPUT / f"{atlas}.png"
    panel.save(path)
    return {
        **record,
        "ids": [roi["id"] for roi in settings["rois"]],
        "size": panel.size,
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    }


if __name__ == "__main__":
    capture_set(OUTPUT, capture)
