"""Capture actual MRIcroGL MPR views. All three viewers share this probe manifest."""
import gzip
import hashlib
import json
import subprocess
import struct
import tempfile
from pathlib import Path

from PIL import Image, ImageStat

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / ".cache/verify_report"
APP = Path("D:/MRIcroGL/MRIcroGL.exe")
TEMPLATE = ROOT / ".cache/raw_atlases/templateflow/tpl-MNI152NLin6Asym_res-01_T1w.nii.gz"
PROBES = {
    "anatomical-mni152": [-26, -20, -16],
    "aal3": [-26, -20, -16],
    "schaefer100": [-48, 18, 18],
    "glasser360": [-48, 18, 18],
    "brainnetome246": [46, -60, 36],
    "mouse-ccfv3": [-1.8, -2.0, -1.4],
    "macaque-nmt2": [-14, 24, 18],
}


def layers(atlas):
    directory = ROOT / "public/atlases" / atlas
    if atlas == "schaefer100":
        return [ROOT / "public/demo/Schaefer100_2mm.nii.gz"]
    if atlas == "anatomical-mni152":
        return [directory / f"{name}.nii.gz" for name in ("cortex", "subcortex")]
    if atlas in ("mouse-ccfv3", "macaque-nmt2"):
        return [directory / "atlas.nii.gz"]
    return [directory / f"{atlas}.nii.gz"]


def viewer_file(path):
    # This MRIcroGL release stalls loading uint16 overlays. Reinterpret the header
    # as int16 only when every value is representable. Payload and affine stay intact.
    data = bytearray(gzip.decompress(path.read_bytes()))
    if struct.unpack_from("<h", data, 70)[0] != 512:
        return path
    offset = int(struct.unpack_from("<f", data, 108)[0])
    if max(data[offset + 1::2]) >= 128:
        raise ValueError("Cannot losslessly reinterpret this label volume")
    # Use the scalar overlay path for >255 labels as well.
    struct.pack_into("<hh", data, 68, 0, 4)
    destination = REPORT / ("int16-" + path.name)
    destination.write_bytes(gzip.compress(data, mtime=0))
    return destination


def capture(atlas, point, directory):
    files = layers(atlas)
    animal = files[0].name == "atlas.nii.gz"
    display_files = [viewer_file(path) for path in files]
    paths = display_files if animal else [TEMPLATE, *display_files]
    commands = [
        "import gl", "gl.resetdefaults()", "gl.scriptformvisible(0)",
        "gl.overlayloadsmooth(0)", f"gl.loadimage({str(paths[0])!r})",
        "gl.smooth(0)", "gl.colorbarposition(0)", "gl.linecolor(255, 245, 150)",
        "gl.linewidth(1)", "gl.bmpzoom(1)",
    ]
    for index, path in enumerate(paths):
        if index:
            commands.append(f"gl.overlayload({str(path)!r})")
            commands.append(f"gl.opacity({index}, 68)")
        if index or animal:
            commands.append(f"gl.colorname({index}, 'jet')")
    with tempfile.TemporaryDirectory(dir=REPORT) as temp:
        script = Path(temp) / "capture.py"
        output = Path(temp) / "capture.png"
        commands.extend([
            "gl.view(16)", f"gl.orthoviewmm{tuple(point)}", "gl.wait(1000)",
            f"gl.savebmp({str(output)!r})", "gl.wait(250)", "gl.quit()",
        ])
        log = REPORT / f"{atlas}.gl.log"
        traced = [f"trace = open({str(log)!r}, 'w')"]
        for command in commands:
            traced.extend([f"print({command!r}, file=trace, flush=True)", command])
        script.write_text("\n".join(traced) + "\n", encoding="utf8")
        timed_out = False
        try:
            subprocess.run(
                [str(APP), "-s", str(script)], check=True, timeout=30,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
        except subprocess.TimeoutExpired:
            if not output.is_file():
                raise
            timed_out = True
        with Image.open(output) as source:
            image = source.convert("RGB")
        variance = ImageStat.Stat(image.convert("L")).stddev[0]
        if variance < 5 or min(image.size) < 250:
            raise ValueError(f"{atlas}: blank or undersized MRIcroGL capture")
        target = directory / f"{atlas}.png"
        image.save(target)
    return {
        "point": point, "animal": animal, "layers": [p.relative_to(ROOT).as_posix() for p in files],
        "background": None if animal else TEMPLATE.name, "size": image.size, "gray_std": variance,
        "scalar_int16_header_only": [p.name for p in display_files if p not in files],
        "sha256": hashlib.sha256(target.read_bytes()).hexdigest(), "exit_timeout": timed_out,
    }


def main():
    directory = REPORT / "mricrogl"
    directory.mkdir(parents=True, exist_ok=True)
    manifest = {}
    for atlas, point in PROBES.items():
        for attempt in range(2):
            try:
                manifest[atlas] = capture(atlas, point, directory)
                manifest[atlas]["attempts"] = attempt + 1
                break
            except (OSError, ValueError, subprocess.SubprocessError) as error:
                manifest[atlas] = {"error": str(error)}
                print(atlas, error, flush=True)
        print(atlas, manifest[atlas], flush=True)
        (REPORT / "mricrogl_manifest.json").write_text(
            json.dumps(manifest, indent=2), encoding="utf8"
        )
    if any("error" in item for item in manifest.values()):
        raise SystemExit("Incomplete MRIcroGL captures")


if __name__ == "__main__":
    main()
