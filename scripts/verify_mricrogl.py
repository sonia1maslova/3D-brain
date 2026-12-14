"""Shared MRIcroGL setup, native mask overlays and capture inventory."""

import json
import math
import os
import subprocess
import time
from pathlib import Path

from PIL import Image, ImageFont

from verify_volume import ROOT, selected_atlases

REPORT = ROOT / ".cache/verify_report"
MASKS = REPORT / "unified_masks"
APP = Path("D:/MRIcroGL/MRIcroGL.exe")
# The packaged mni152_1mm image only contains a small subcortical volume.
TEMPLATE = APP.parent / "Resources/standard/mni152.nii.gz"
BACKGROUND = (255, 255, 255)


def font(size, bold=False):
    folder = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    return ImageFont.truetype(str(folder / ("msyhbd.ttc" if bold else "msyh.ttc")), size)


def contact_sheet(folder, atlases, path):
    tiles = []
    for atlas in atlases:
        with Image.open(folder / f"{atlas}.png") as source:
            source.thumbnail((1000, 800), Image.Resampling.LANCZOS)
            tiles.append(source.convert("RGB"))
    step = max(tile.height for tile in tiles) + 10
    width = min(2, len(tiles)) * 1010 + 10
    sheet = Image.new("RGB", (width, step * math.ceil(len(tiles) / 2) + 10), "#d9dfdd")
    for index, tile in enumerate(tiles):
        centre = len(tiles) % 2 and index == len(tiles) - 1
        x = width // 2 if centre else 510 + (index % 2) * 1010
        y = 10 + (index // 2) * step + (step - 10 - tile.height) // 2
        sheet.paste(tile, (x - tile.width // 2, y))
    sheet.save(path)


def setup(atlas, animal, palette, *, render_3d):
    folder = MASKS / atlas
    background = folder / "brain_bg.nii.gz" if animal else TEMPLATE
    commands = [
        "import gl",
        "gl.resetdefaults()",
        "gl.scriptformvisible(0)",
        "gl.toolformvisible(0)",
        "gl.windowposition(0, 0, 980, 710)",
        "gl.backcolor(255, 255, 255)",
        "gl.bmptransparent(0)",
        f"gl.loadimage({str(background)!r})",
        "gl.colorbarposition(0)",
        f"gl.smooth({int(animal and render_3d)})",
        "gl.overlayloadsmooth(0)",
    ]
    if animal:
        commands.append("gl.minmax(0, 0, 260)")
    for index, colour in enumerate(palette, 1):
        path = folder / f"roi_{index}.nii.gz"
        clut = MASKS / (colour["name"] + ".clut")
        commands.extend(
            [
                f"gl.overlayload({str(path)!r})",
                f"gl.colorname({index}, {str(clut)!r})",
                f"gl.minmax({index}, 0.5, 1.0)",
                f"gl.opacity({index}, 100)",
            ]
        )
    return background, commands


def execute(work, commands):
    script = work / "capture.py"
    finished = work / "finished"
    commands.extend([f"open({str(finished)!r}, 'w').close()", "gl.quit()"])
    script.write_text("\n".join(commands) + "\n", encoding="utf8")
    with subprocess.Popen(
        [str(APP), "-s", str(script)],
        cwd=APP.parent,
        creationflags=subprocess.CREATE_NO_WINDOW,
    ) as process:
        deadline = time.monotonic() + 60
        while process.poll() is None and not finished.exists():
            if time.monotonic() > deadline:
                process.kill()
                raise TimeoutError(f"MRIcroGL did not complete {script}")
            time.sleep(0.2)
        try:
            status = process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            # Some Windows builds hang on shutdown after all savebmp calls return.
            process.terminate()
            status = process.wait()
            print(f"MRIcroGL shutdown timed out after capture ({status})", flush=True)
            return
        if status or not finished.exists():
            raise RuntimeError(f"Incomplete MRIcroGL script ({status}): {script}")


def capture_set(output, capture):
    plan = json.loads((MASKS / "slice_plan.json").read_text(encoding="utf8"))
    atlases = selected_atlases(plan["atlases"])
    output.mkdir(parents=True, exist_ok=True)
    manifest = {}
    for atlas in atlases:
        record = capture(atlas, plan["atlases"][atlas], plan["palette"])
        manifest[atlas] = record
        print(atlas, record["size"], record["ids"], flush=True)
    (REPORT / f"{output.name}_manifest.json").write_text(
        json.dumps(manifest, indent=2), encoding="utf8"
    )
    contact_sheet(output, manifest, REPORT / f"{output.name}_sheet.png")
