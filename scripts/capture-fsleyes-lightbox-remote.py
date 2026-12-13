"""Stage masks over one explicitly configured SSH session and collect two lightboxes per atlas."""
import argparse
import base64
import hashlib
import io
import json
import math
import re
import runpy
import shlex
import subprocess
import tarfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / ".cache/verify_report"
MASKS = REPORT / "unified_masks"
LAYOUT = runpy.run_path(str(Path(__file__).with_name("capture-mricrogl-mosaic.py")))
PLANES = {"axial": (2, 4, 3), "coronal": (1, 3, 2)}
VERSION = "FSL 6.0.4 / FSLeyes 0.34.2"

SCRIPT = r"""set -eo pipefail
workdir=$(mktemp -d "/tmp/3d_brain_lb_$(id -u)_XXXXXXXX")
readonly workdir
cleanup() {
    rm -rf -- "$workdir"
}
trap cleanup EXIT
cd "$workdir"
base64 -d <<'END_INPUT' | tar -xzf -
__INPUT__
END_INPUT
init_file="$1"
module_name="$2"
source "$init_file"
module load "$module_name"
cd "$workdir"
set -u
export LC_ALL=C
export FSLOUTPUTTYPE=NIFTI_GZ
export MPLCONFIGDIR="$PWD/mpl"
export XDG_CACHE_HOME="$PWD/cache"
export XDG_CONFIG_HOME="$PWD/xdg_cfg"
mkdir -p "$MPLCONFIGDIR" "$XDG_CACHE_HOME" "$XDG_CONFIG_HOME"
grep -Eq '^6\.0\.4($|[:[:space:]])' "$FSLDIR/etc/fslversion"
xvfb-run -a fsleyes --version > eyes.version
grep -Eq '(^|[^0-9.])0\.34\.2([^0-9.]|$)' eyes.version

while read -r atlas plane axis cols rows lo hi step
do
    background=("$FSLDIR/data/standard/MNI152_T1_1mm_brain.nii.gz")
    if [[ -f "$atlas/brain_bg.nii.gz" ]]
    then
        background=("$atlas/brain_bg.nii.gz" --displayRange 0 260)
    fi
    background+=(--clippingRange 0.01 100000)
    overlays=()
    # Mask overlays accept exact normalized RGB via --maskColour without colormap lookup.
    # Keep masks opaque so RGB matches #3B6CF6 / #E05A47 / #1FA97C verbatim.
    mask_rgb=(
        "0.23137255 0.42352941 0.96470588"
        "0.87843137 0.35294118 0.27843137"
        "0.12156863 0.66274510 0.48627451"
    )
    for index in 3 2 1
    do
        read -r mr mg mb <<< "${mask_rgb[index - 1]}"
        overlays+=("$atlas/roi_$index.nii.gz" --overlayType mask --maskColour "$mr" "$mg" "$mb")
        overlays+=(--threshold 0.5 1.1 --alpha 100)
    done
    image="$atlas-$plane.png"
    xvfb-run -a -s "-screen 0 1440x960x24" fsleyes render \
        --scene lightbox --outfile "$image" --size 1440 960 --displaySpace world \
        --zaxis "$axis" --ncols "$cols" --nrows "$rows" --hideCursor \
        --sliceSpacing "$step" --zrange "$lo" "$hi" \
        --bgColour 0.97254902 0.97254902 0.96078431 \
        "${background[@]}" "${overlays[@]}" </dev/null
    test -s "$image"
done < jobs.tsv
printf '\nBEGIN_3D_BRAIN_LIGHTBOX\n'
tar -czf - *-axial.png *-coronal.png | base64
printf '\nEND_3D_BRAIN_LIGHTBOX\n'
"""


def options():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", required=True)
    parser.add_argument("--key", required=True, type=Path)
    parser.add_argument("--fsl-init", required=True)
    parser.add_argument("--fsl-module", required=True)
    parser.add_argument("--out-dir", type=Path, default=REPORT / "unified_fsleyes")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.@-]*", args.host):
        parser.error("Expected an SSH destination or configuration alias")
    if not args.key.is_file():
        parser.error("Identity file unavailable")
    return args


def job(atlas, plane, plan):
    axis, columns, rows = PLANES[plane]
    centres = plan["mm"]
    step = plan["spacing_mm"]
    if len(centres) != columns * rows or not 0.1 <= step <= 30:
        raise ValueError(f"Invalid grid: {atlas} {plane}")
    # In 0.34.2 LightBoxCanvas samples zlo + (i + 0.5) * spacing in display
    # coordinates. --displaySpace world makes those millimetres. Shorten the
    # upper edge slightly so ceil(length / spacing) cannot add a phantom row.
    low = centres[0] - step / 2
    high = centres[-1] + (0.5 - 1e-5) * step
    if not all(
        math.isclose(low + (index + 0.5) * step, value, abs_tol=1e-7)
        for index, value in enumerate(centres)
    ):
        raise ValueError(f"Non-uniform lightbox: {atlas} {plane}")
    return f"{atlas} {plane} {axis} {columns} {rows} {low:.10f} {high:.10f} {step:.10f}"


def stage(plan):
    names = ["slice_plan.json", "tri3.lut"]
    names.extend(item["name"] + ".cmap" for item in plan["palette"])
    jobs = []
    for atlas, settings in plan["atlases"].items():
        if not re.fullmatch(r"[a-z0-9-]+", atlas):
            raise ValueError("Invalid atlas name")
        names.extend(f"{atlas}/roi_{index}.nii.gz" for index in range(1, 4))
        if settings["animal"]:
            names.append(f"{atlas}/brain_bg.nii.gz")
        jobs.extend(job(atlas, plane, settings["slices"][plane]) for plane in PLANES)
    if len(jobs) != 14:
        raise ValueError("Expected seven complete atlases")
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode="w:gz") as package:
        for name in names:
            path = MASKS / name
            if not path.is_file() or MASKS not in path.resolve().parents:
                raise ValueError("Invalid mask input")
            package.add(path, arcname=name, recursive=False)
        data = ("\n".join(jobs) + "\n").encode("ascii")
        member = tarfile.TarInfo("jobs.tsv")
        member.size = len(data)
        package.addfile(member, io.BytesIO(data))
    return base64.encodebytes(archive.getvalue()).decode("ascii")


def unpack(stdout, plan):
    frame = re.search(
        rb"\nBEGIN_3D_BRAIN_LIGHTBOX\r?\n([A-Za-z0-9+/=\r\n]+)\r?\nEND_3D_BRAIN_LIGHTBOX\r?\n",
        stdout,
    )
    if not frame:
        raise ValueError("Missing lightbox result frame")
    payload = base64.b64decode(b"".join(frame[1].splitlines()), validate=True)
    expected = {f"{atlas}-{plane}.png" for atlas in plan["atlases"] for plane in PLANES}
    images = {}
    with tarfile.open(fileobj=io.BytesIO(payload), mode="r:gz") as package:
        for member in package:
            if member.name not in expected or not member.isfile() or member.size > 16_000_000:
                raise ValueError("Unexpected lightbox archive member")
            expected.remove(member.name)
            with Image.open(io.BytesIO(package.extractfile(member).read())) as image:
                if image.format != "PNG" or image.size != (1440, 960):
                    raise ValueError(f"Invalid lightbox: {member.name}")
                images[member.name] = image.convert("RGB")
    if expected:
        raise ValueError("Incomplete lightbox result")
    return images


def run_capture(args, plan):
    encoded = stage(plan)
    remote = shlex.join(["bash", "-s", "--", args.fsl_init, args.fsl_module])
    command = [
        "ssh",
        "-T",
        "-o",
        "BatchMode=yes",
        "-o",
        "GSSAPIAuthentication=no",
        "-o",
        "ConnectTimeout=20",
        "-i",
        str(args.key.resolve()),
        args.host,
        remote,
    ]
    result = subprocess.run(
        command,
        input=SCRIPT.replace("__INPUT__", encoded).encode("utf8"),
        stdout=subprocess.PIPE,
        timeout=1800,
        check=True,
    )
    return unpack(result.stdout, plan)


def compose(atlas, settings, palette, images, output):
    body = Image.new("RGB", (1600, 1944), LAYOUT["BACKGROUND"])
    labels = []
    counts = {}
    for row, (plane, title) in enumerate((("axial", "轴位 Z"), ("coronal", "冠状 Y"))):
        image = images[f"{atlas}-{plane}.png"]
        counts[plane] = LAYOUT["pixel_counts"](image, palette)
        if min(counts[plane].values()) < 5:
            raise ValueError(f"Check rendered RGB for {atlas} {plane}: {counts[plane]}")
        body.paste(image, (80, row * 984))
        values = settings["slices"][plane]["mm"]
        labels.append(title + "     " + LAYOUT["positions"](values, 3).replace(" ", "   "))
    panel = LAYOUT["add_header"](body, settings, palette, "FSLeyes 0.34.2", labels)
    path = output / f"{atlas}.png"
    panel.save(path)
    return {
        "ids": [roi["id"] for roi in settings["rois"]],
        "rgb_counts": counts,
        "size": panel.size,
        "slices_mm": {plane: settings["slices"][plane]["mm"] for plane in PLANES},
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    }


def main():
    args = options()
    plan = json.loads((MASKS / "slice_plan.json").read_text(encoding="utf8"))
    images = run_capture(args, plan)
    output = args.out_dir.resolve()
    output.mkdir(parents=True, exist_ok=True)
    shots = {}
    for atlas, settings in plan["atlases"].items():
        shots[atlas] = compose(atlas, settings, plan["palette"], images, output)
        print(atlas, shots[atlas]["rgb_counts"])
    manifest = {"version": VERSION, "shots": shots}
    (output.parent / f"{output.name}_manifest.json").write_text(
        json.dumps(manifest, indent=2), encoding="utf8"
    )
    LAYOUT["contact_sheet"](output, shots, output.parent / f"{output.name}_sheet.png")


if __name__ == "__main__":
    main()
