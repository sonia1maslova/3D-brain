"""Capture four MRIcroGL Glass views of the same three native-grid landmarks."""

import hashlib
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from verify_mricrogl import BACKGROUND, REPORT, capture_set, execute, font, setup

OUTPUT = REPORT / "unified_mricrogl_3d"
VIEWS = [
    ("左外侧   Left Lateral", 90, 0),
    ("右外侧   Right Lateral", 270, 0),
    ("背侧俯视   Dorsal", 180, 90),
    ("3/4 透视   Oblique", 144, 28),
]


def render(atlas, settings, palette, work):
    animal = settings["animal"]
    background, commands = setup(atlas, animal, palette, render_3d=True)
    shader = {
        "boundThresh": 0.28 if animal else 0.25,
        "edgeThresh": 0.38,
        "edgeBoundMix": 1.0,
        "boundBrightness": 0.90,
        "overlayDepth": 0.8,
        "ambient": 1.0,
        "diffuse": 0.26,
        "specular": 0.05,
    }
    # This build's gl.view.__doc__ maps 4 to sagittal slices and 64 to 3D.
    commands.extend(
        [
            "gl.view(64)",
            "gl.opacity(0, 65)",
            "gl.bmpzoom(2)",
            "gl.shadername('Glass')",
            "gl.shaderquality1to10(8)",
        ]
    )
    for name, value in shader.items():
        commands.append(f"gl.shaderadjust({name!r}, {value})")
    for index, (_, azimuth, elevation) in enumerate(VIEWS):
        path = work / f"{index}.png"
        commands.extend(
            [
                f"gl.azimuthelevation({azimuth}, {elevation})",
                "gl.wait(350)",
                f"gl.savebmp({str(path)!r})",
                "gl.wait(150)",
            ]
        )
    commands.extend(["gl.view(1)", "gl.wait(200)"])
    execute(work, commands)
    return {
        "background": background.name,
        "background_opacity": 65,
        "shader": "Glass",
        "settings": shader,
    }


def crop_view(path):
    with Image.open(path) as source:
        # The orientation cube is in the lower left margin, outside the brain.
        image = source.crop((source.width // 12, 0, source.width, source.height)).convert("RGB")
    foreground = np.min(np.asarray(image), axis=2) < 252
    rows, columns = np.nonzero(foreground)
    if len(rows) < 10000:
        raise ValueError(f"Empty MRIcroGL view: {path}")
    bounds = (columns.min(), rows.min(), columns.max() + 1, rows.max() + 1)
    body = image.crop(bounds)
    body.thumbnail((682, 426), Image.Resampling.LANCZOS)
    return body


def hue_counts(body):
    # Shading and translucent boundaries change RGB, but retain channel dominance.
    red, green, blue = np.asarray(body, dtype=np.int16).transpose(2, 0, 1)
    return {
        "cobalt": int(np.sum(blue - np.maximum(red, green) > 40)),
        "coral": int(np.sum(red - np.maximum(green, blue) > 40)),
        "emerald": int(np.sum((green - red > 40) & (green - blue > 16))),
    }


def compose(work):
    panel = Image.new("RGB", (1440, 960), BACKGROUND)
    draw = ImageDraw.Draw(panel)
    draw.line((720, 0, 720, 959), "#e4e7e6")
    draw.line((0, 480, 1439, 480), "#e4e7e6")
    counts = []
    for index, (title, _, _) in enumerate(VIEWS):
        body = crop_view(work / f"{index}.png")
        counts.append(hue_counts(body))
        x = (index % 2) * 720
        y = (index // 2) * 480
        panel.paste(body, (x + 360 - body.width // 2, y + 251 - body.height // 2))
        draw.text((x + 20, y + 29), title, font=font(17), fill="#627780", anchor="ls")
    return panel, counts


def capture(atlas, settings, palette):
    with tempfile.TemporaryDirectory(prefix="glass_", dir=REPORT) as directory:
        work = Path(directory)
        record = render(atlas, settings, palette, work)
        panel, counts = compose(work)
    path = OUTPUT / f"{atlas}.png"
    panel.save(path)
    for colour in palette:
        if max(view[colour["name"]] for view in counts) < 100:
            raise ValueError(f"Indistinct landmark: {path} {counts}")
    return {
        **record,
        "ids": [roi["id"] for roi in settings["rois"]],
        "azimuthelevation": [view[1:] for view in VIEWS],
        "hue_counts": counts,
        "size": panel.size,
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    }


if __name__ == "__main__":
    capture_set(OUTPUT, capture)
