"""Render matched two-row MRIcroGL mosaics and check colours before adding legends."""
import hashlib
import json
import os
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / ".cache/verify_report"
MASKS = REPORT / "unified_masks"
APP = Path("D:/MRIcroGL/MRIcroGL.exe")
# The packaged mni152_1mm image only contains a small subcortical volume.
TEMPLATE = APP.parent / "Resources/standard/mni152.nii.gz"
BACKGROUND = (248, 248, 245)
OUTPUT = REPORT / "unified_mricrogl"


def pixel_counts(image, palette):
    pixels = np.asarray(image.convert("RGB"))
    return {
        item["hex"]: int(np.all(pixels == list(bytes.fromhex(item["hex"][1:])), axis=2).sum())
        for item in palette
    }


def font(size, bold=False):
    folder = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    return ImageFont.truetype(str(folder / ("msyhbd.ttc" if bold else "msyh.ttc")), size)


def add_header(body, settings, palette, viewer, lines):
    """Shared by both slice viewers. Body pixels are copied at native resolution."""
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


def contact_sheet(folder, atlases, path):
    tiles = []
    for atlas in atlases:
        with Image.open(folder / f"{atlas}.png") as source:
            source.thumbnail((1000, 800), Image.Resampling.LANCZOS)
            tiles.append(source.convert("RGB"))
    step = max(tile.height for tile in tiles) + 10
    sheet = Image.new("RGB", (2030, step * 4 + 10), "#d9dfdd")
    for index, tile in enumerate(tiles):
        x = 515 if index == 6 else 10 + (index % 2) * 1010
        sheet.paste(tile, (x, 10 + (index // 2) * step + (step - 10 - tile.height) // 2))
    sheet.save(path)


def positions(values, precision=6):
    return " ".join(f"{value:.{precision}f}".rstrip("0").rstrip(".") for value in values)


def render(atlas, settings, palette, work):
    folder = MASKS / atlas
    background = folder / "brain_bg.nii.gz" if settings["animal"] else TEMPLATE
    slices = settings["slices"]
    axial, coronal, sagittal = [
        positions(slices[name]["mosaic_mm"]) for name in ("axial", "coronal", "sagittal")
    ]
    # Built-in labels round sub-mm animal coordinates. Print them in the header instead.
    mosaic = f"A L- H 0 {axial}; C {coronal} S {sagittal}"
    commands = [
        "import gl",
        "gl.resetdefaults()",
        "gl.scriptformvisible(0)",
        "gl.toolformvisible(0)",
        "gl.windowposition(0, 0, 1300, 840)",
        "gl.overlayloadsmooth(0)",
        f"gl.loadimage({str(background)!r})",
        "gl.colorbarposition(0)",
        "gl.backcolor(248, 248, 245)",
        "gl.smooth(0)",
        "gl.bmpzoom(4)" if settings["animal"] else "gl.bmpzoom(2)",
    ]
    if settings["animal"]:
        commands.append("gl.minmax(0, 0, 260)")
    for index, colour in enumerate(palette, 1):
        path = folder / f"roi_{index}.nii.gz"
        clut = MASKS / (colour["name"] + ".clut")
        commands.extend(
            [
                f"gl.overlayload({str(path)!r})",
                f"gl.colorname({index}, {str(clut)!r})",
                f"gl.minmax({index}, 0.5, 1.0)",
                f"gl.opacity({index}, 85)",
            ]
        )
    commands.extend([f"gl.mosaic({mosaic!r})", "gl.wait(500)"])
    # Alpha blending changes all three target RGBs. Audit the 85% frame and use the
    # opaque frame for pixel-exact comparison, with no post-hoc recolouring.
    for opacity in (85, 100):
        if opacity == 100:
            commands.extend(f"gl.opacity({index}, 100)" for index in range(1, 4))
            commands.append("gl.wait(300)")
        commands.extend([f"gl.savebmp({str(work / f'{opacity}.png')!r})", "gl.wait(250)"])
    commands.append("gl.quit()")
    script = work / "capture.py"
    script.write_text("\n".join(commands) + "\n", encoding="utf8")
    subprocess.run(
        [str(APP), "-s", str(script)],
        cwd=APP.parent,
        creationflags=subprocess.CREATE_NO_WINDOW,
        check=True,
        timeout=60,
    )
    with Image.open(work / "85.png") as blended:
        blended_counts = pixel_counts(blended, palette)
    with Image.open(work / "100.png") as raw:
        body = raw.convert("RGB")
    counts = pixel_counts(body, palette)
    if min(counts.values()) < 10 or body.width < 1500:
        raise ValueError(f"Incomplete MRIcroGL capture: {atlas} {body.size} {counts}")
    return body, {
        "mosaic": mosaic,
        "background": background.name,
        "raw_size": body.size,
        "rgb_counts_85": blended_counts,
        "rgb_counts_100": counts,
    }


def capture(atlas, settings, palette):
    with tempfile.TemporaryDirectory(prefix="unified_gl_", dir=REPORT) as directory:
        body, record = render(atlas, settings, palette, Path(directory))
    planes = [("axial", "轴位 Z"), ("coronal", "冠状 Y"), ("sagittal", "矢状 X")]
    labels = []
    for plane, title in planes:
        coords = positions(settings["slices"][plane]["mosaic_mm"], 3).replace(" ", "   ")
        labels.append(f"{title}    {coords}")
    panel = add_header(body, settings, palette, "MRIcroGL", ["        /        ".join(labels)])
    path = OUTPUT / f"{atlas}.png"
    panel.save(path)
    return {
        **record,
        "ids": [roi["id"] for roi in settings["rois"]],
        "size": panel.size,
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    }


def main():
    plan = json.loads((MASKS / "slice_plan.json").read_text(encoding="utf8"))
    OUTPUT.mkdir(parents=True, exist_ok=True)
    manifest = {}
    for atlas, settings in plan["atlases"].items():
        manifest[atlas] = capture(atlas, settings, plan["palette"])
        print(atlas, manifest[atlas]["rgb_counts_100"], flush=True)
    (REPORT / "unified_mricrogl_manifest.json").write_text(
        json.dumps(manifest, indent=2), encoding="utf8"
    )
    contact_sheet(OUTPUT, manifest, REPORT / "unified_mricrogl_sheet.png")


if __name__ == "__main__":
    main()
