"""Stage verified inputs, run remote FSL checks and retrieve seven FSLeyes MPRs.

Requires the local audit_stage1.json and mricrogl_manifest.json from the two capture steps.
Only run against an explicitly selected SSH destination.
"""
import argparse
import base64
import hashlib
import io
import json
import re
import shlex
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / ".cache/verify_report"
STANDARD = ("schaefer100", "schaefer200", "aal3", "destrieux2009")
LAYERS = ("cortex", "subcortex", "cerebellum")
ANATOMY = "anatomical-mni152"
SCRIPT = r"""set -eo pipefail
workdir=$(mktemp -d)
cleanup() {
    rm -rf -- "$workdir"
}
trap cleanup EXIT
readonly workdir
cd "$workdir"
base64 -d <<'END_INPUT' | tar -xzf -
__INPUT__
END_INPUT
source "$1"
module load "$2"
set -u
export FSLOUTPUTTYPE=NIFTI_GZ
export LC_ALL=C
export MPLCONFIGDIR="$PWD/mpl"
export XDG_CACHE_HOME="$PWD/cache"
mkdir -p "$MPLCONFIGDIR" "$XDG_CACHE_HOME"
cat "$FSLDIR/etc/fslversion" > fsl.version
xvfb-run -a fsleyes --version > eyes.version

# Use float output to retain negative differences before taking absolute values.
compare() {
    local name="$1" built="$2" original="$3"
    fslmaths -dt float "$built" -sub "$original" -abs diff -odt float
    local stats
    stats=$(fslstats diff -V -R)
    printf '%s\t%s\n' "$name" "$stats"
    local count volume minimum maximum
    read -r count volume minimum maximum <<< "$stats"
    printf '%s"%s":{"diff_voxels":%s,"volume_mm3":%s,"min":%s,"max":%s}' \
        "$separator" "$name" "$count" "$volume" "$minimum" "$maximum" >> fslmaths.json
    separator=','
}

separator=''
printf '{' > fslmaths.json
for name in schaefer100 schaefer200 aal3 destrieux2009
do
    compare "$name" "built-$name" "official-$name"
done

# Paired cortex labels 2k-1 and 2k both map to k. Background remains zero.
fslmaths -dt float built-cortex -rem 2 -add built-cortex -div 2 mapped-cortex
compare cortex mapped-cortex official-cortex
fslmaths -dt float built-subcortex -sub 100 -thr 1 mapped-subcortex
fslmaths official-subcortex -thr 4 -uthr 11 left-and-stem
fslmaths official-subcortex -thr 15 -uthr 21 -add left-and-stem kept
compare subcortex mapped-subcortex kept
fslmaths -dt float built-cerebellum -sub 200 -thr 1 mapped-cerebellum
compare cerebellum mapped-cerebellum official-cerebellum
printf '}\n' >> fslmaths.json

while read -r atlas x y z species
do
    overlays=()
    if [[ "$species" == human ]]
    then
        overlays+=("$FSLDIR/data/standard/MNI152_T1_1mm_brain.nii.gz")
    fi
    if [[ "$atlas" == anatomical-mni152 ]]
    then
        overlays+=(built-cortex.nii.gz --overlayType label --lut random_big --alpha 70)
        overlays+=(built-subcortex.nii.gz --overlayType label --lut random_big --alpha 80)
    else
        overlays+=("built-$atlas.nii.gz" --overlayType label --lut random_big)
        if [[ "$species" == human ]]
        then
            overlays+=(--alpha 75)
        fi
    fi
    xvfb-run -a -s "-screen 0 1280x960x24" fsleyes render \
        --outfile "$atlas.png" --scene ortho --size 1200 720 \
        --worldLoc "$x" "$y" "$z" "${overlays[@]}"
    test -s "$atlas.png"
done < probes.tsv
printf '\nBEGIN_3D_BRAIN_RESULTS\n'
tar -czf - fsl.version eyes.version fslmaths.json *.png | base64
printf '\nEND_3D_BRAIN_RESULTS\n'
"""


def options():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", required=True)
    parser.add_argument("--key", required=True, type=Path)
    parser.add_argument("--fsl-init", required=True)
    parser.add_argument("--fsl-module", default="fsl/6.0.4")
    parser.add_argument("--out-dir", type=Path, default=REPORT / "fsleyes")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.@-]*", args.host):
        parser.error("Expected an SSH destination or config alias")
    if not args.key.is_file():
        parser.error("Identity file unavailable")
    return args


def stage(directory):
    audit = json.loads((REPORT / "audit_stage1.json").read_text(encoding="utf8"))
    probes = json.loads((REPORT / "mricrogl_manifest.json").read_text(encoding="utf8"))
    built = {
        name: ROOT / "public/atlases" / name / f"{name}.nii.gz"
        for name in ("destrieux2009", "schaefer200")
    }
    lines = []
    if len(probes) != 7:
        raise ValueError("Incomplete MRIcroGL probe set")
    for atlas, probe in probes.items():
        if not re.fullmatch(r"[a-z0-9-]+", atlas) or "error" in probe:
            raise ValueError("Invalid MRIcroGL probe")
        species = "animal" if probe["animal"] else "human"
        coords = " ".join(str(float(value)) for value in probe["point"])
        lines.append(f"{atlas} {coords} {species}")
        if atlas != ANATOMY:
            built[atlas] = ROOT / probe["layers"][0]
    for layer in LAYERS:
        built[layer] = ROOT / "public/atlases" / ANATOMY / f"{layer}.nii.gz"
    for name, path in built.items():
        atlas = ANATOMY if name in LAYERS else name
        record = audit["atlases"][atlas]
        if hashlib.sha256(path.read_bytes()).hexdigest() not in record["built_sha256"].values():
            raise ValueError(f"Built volume changed: {name}")
        shutil.copyfile(path, directory / f"built-{name}.nii.gz")
    for name in (*STANDARD, *LAYERS):
        path = ROOT / audit["official_files"][name]
        if name in LAYERS:
            record = audit["atlases"][ANATOMY]["layers"][name]
        else:
            record = audit["atlases"][name]
        if hashlib.sha256(path.read_bytes()).hexdigest() != record["source_sha256"]:
            raise ValueError(f"Reference volume changed: {name}")
        shutil.copyfile(path, directory / f"official-{name}.nii.gz")
    (directory / "probes.tsv").write_bytes(("\n".join(lines) + "\n").encode("ascii"))
    return probes


def version(path):
    match = re.search(r"\b\d+\.\d+\.\d+\b", path.read_text(encoding="utf8"))
    if not match:
        raise ValueError("Cannot identify installed version")
    return match[0]


def run_capture(args, directory, probes):
    # Use one SSH session so even a failed render triggers the remote cleanup trap.
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode="w:gz") as package:
        for path in directory.iterdir():
            package.add(path, arcname=path.name)
    encoded = base64.encodebytes(archive.getvalue()).decode("ascii")
    command = shlex.join(["bash", "-s", "--", args.fsl_init, args.fsl_module])
    result = subprocess.run(
        [
            "ssh", "-T", "-o", "BatchMode=yes", "-o", "GSSAPIAuthentication=no",
            "-o", "ConnectTimeout=20", "-i", str(args.key.resolve()), args.host, command,
        ],
        input=SCRIPT.replace("__INPUT__", encoded).encode("utf8"),
        stdout=subprocess.PIPE, check=True, timeout=1200,
    )
    # Login banners and module messages must never enter the binary payload.
    frame = re.search(
        rb"\nBEGIN_3D_BRAIN_RESULTS\n([A-Za-z0-9+/=\r\n]+)\nEND_3D_BRAIN_RESULTS\n",
        result.stdout,
    )
    if not frame:
        raise ValueError("Missing or invalid FSL results frame")
    payload = base64.b64decode(b"".join(frame[1].splitlines()), validate=True)
    expected = {"fsl.version", "eyes.version", "fslmaths.json"}
    expected.update(f"{atlas}.png" for atlas in probes)
    with tarfile.open(fileobj=io.BytesIO(payload), mode="r:gz") as package:
        for member in package:
            if member.name not in expected or not member.isfile():
                raise ValueError("Unexpected archive member")
            expected.remove(member.name)
            (directory / member.name).write_bytes(package.extractfile(member).read())
    if expected:
        raise ValueError("Incomplete FSL results")


def main():
    args = options()
    output = args.out_dir.resolve()
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=REPORT) as temp:
        directory = Path(temp)
        probes = stage(directory)
        run_capture(args, directory, probes)

        fsl = version(directory / "fsl.version")
        eyes = version(directory / "eyes.version")
        manifest = {"version": f"FSL {fsl} / FSLeyes {eyes}", "shots": {}}
        for atlas, probe in probes.items():
            file = directory / f"{atlas}.png"
            payload = file.read_bytes()
            if not payload.startswith(b"\x89PNG\r\n\x1a\n") or len(payload) < 1024:
                raise ValueError(f"Missing or invalid PNG: {atlas}")
            manifest["shots"][atlas] = {
                "point": probe["point"], "sha256": hashlib.sha256(payload).hexdigest(),
                "lut": "random_big (1200 labels)",
            }
            shutil.copyfile(file, output / file.name)
        summary = directory / "fslmaths.json"
        stats = json.loads(summary.read_text(encoding="utf8"))
        shutil.copyfile(summary, output / summary.name)
        (output / "fsleyes_manifest.json").write_text(json.dumps(manifest, indent=2),
                                                      encoding="utf8")
        incomplete = set(stats) != set(STANDARD + LAYERS)
        if incomplete or any(row["diff_voxels"] for row in stats.values()):
            raise SystemExit("Nonzero or missing FSL differences. Inspect fslmaths.json.")


if __name__ == "__main__":
    main()
