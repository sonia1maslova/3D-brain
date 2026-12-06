"""Shared offline-build helpers. Download to a temporary file before publication."""
import hashlib
import runpy
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
extra = runpy.run_path(str(ROOT / "scripts" / "prepare-extra-atlases.py"))


def cached(path, url, digest=None):
    def valid(candidate):
        return candidate.is_file() and (digest is None or
            hashlib.sha256(candidate.read_bytes()).hexdigest() == digest)
    if not valid(path):
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix(path.suffix + ".part")
        subprocess.run(["curl", "-fsSL", "--retry", "3", "--max-time", "600",
                        url, "-o", str(temp)], check=True)
        if not valid(temp):
            raise ValueError(f"Unexpected checksum for {path.name}")
        temp.replace(path)
    return path


TEMPLATEFLOW_CACHE = ROOT / ".cache/raw_atlases/templateflow"
TEMPLATEFLOW_BASE = "https://templateflow.s3.amazonaws.com"
TEMPLATEFLOW_ISSUE_URL = "https://github.com/templateflow/tpl-MNI152NLin6Asym/issues/9"
SPACE_2009C = "tpl-MNI152NLin2009cAsym"
SPACE_NLIN6 = "tpl-MNI152NLin6Asym"
FORWARD = f"{SPACE_2009C}_from-MNI152NLin6Asym_mode-image_xfm.h5"
MASK_2009C = f"{SPACE_2009C}_res-01_desc-brain_mask.nii.gz"
MASK_NLIN6 = f"{SPACE_NLIN6}_res-01_desc-brain_mask.nii.gz"
FORWARD_MD5 = "1f9b29f2d5cb898cc97243fe92ee9304"
WARP_INPUTS = {
    FORWARD: "2e3869a07b96aec406e0419ca2e434afc54882d37cc212b933b139d1b63a4dfe",
    MASK_2009C: "e40bb1816736504d4c25abc243c1c8503df1d308f64c048318aa4b829e09a7ae",
    MASK_NLIN6: "6d540075dac093fa5070a929dc5ea52795d54cc9ab57fe1272086dc70314b428",
}
INVERSE_NAME = f"{SPACE_NLIN6}_from-MNI152NLin2009cAsym_desc-inverted_mode-image_xfm.nii.gz"
OLD_WARP_NAME = f"{SPACE_NLIN6}_from-MNI152NLin2009cAsym_mode-image_xfm.h5"
WARP_PROVENANCE = f"""The upstream file {OLD_WARP_NAME}
(MD5 b7130989291ddb85642e19940aaec4c1) encodes the opposite image transform.
See {TEMPLATEFLOW_ISSUE_URL}.

We use the NLin6-to-2009c image transform (MD5 {FORWARD_MD5}):
{TEMPLATEFLOW_BASE}/{SPACE_2009C}/{FORWARD}
Its pull mapping takes 2009c physical points into NLin6. We invert this field on the
1 mm 2009c grid with SimpleITK.InvertDisplacementField and linearly interpolate
the inverse vectors onto the 1 mm MNI152NLin6Asym grid. We then sample the source
labels by nearest neighbour onto the FSL 2 mm grid."""


def templateflow_input(name, digest):
    space = name.split("_", 1)[0]
    return cached(TEMPLATEFLOW_CACHE / name, f"{TEMPLATEFLOW_BASE}/{space}/{name}", digest)


def ensure_2009c_to_nlin6_warp():
    """Cache the pull field needed to sample a 2009c image at NLin6 points."""
    import json
    from tempfile import TemporaryDirectory

    import SimpleITK as sitk

    paths = {name: templateflow_input(name, digest) for name, digest in WARP_INPUTS.items()}
    if hashlib.md5(paths[FORWARD].read_bytes()).hexdigest() != FORWARD_MD5:
        raise ValueError(f"TemplateFlow MD5 mismatch for {FORWARD}")
    options = {
        "maximumNumberOfIterations": 50,
        "maxErrorToleranceThreshold": 0.01,
        "meanErrorToleranceThreshold": 0.0001,
        "enforceBoundaryCondition": False,
    }
    recipe = {
        "inputs": WARP_INPUTS,
        "inversion": options,
        "resampling": "linear",
        "storage": "float32",
        "simpleitk": sitk.Version_VersionString(),
    }
    destination = TEMPLATEFLOW_CACHE / INVERSE_NAME
    sidecar = destination.with_suffix("").with_suffix(".json")
    if destination.exists() and sidecar.exists():
        try:
            previous = json.loads(sidecar.read_text(encoding="utf8"))
        except ValueError:
            previous = {}
        if previous.get("recipe") == recipe:
            digest = hashlib.sha256(destination.read_bytes()).hexdigest()
            if digest == previous.get("sha256"):
                return destination

    mask_2009c = sitk.ReadImage(str(paths[MASK_2009C]))
    mask_nlin6 = sitk.ReadImage(str(paths[MASK_NLIN6]))
    assert mask_2009c.GetSize() == (193, 229, 193)
    assert mask_nlin6.GetSize() == (182, 218, 182)
    forward = sitk.ReadTransform(str(paths[FORWARD]))
    field = sitk.TransformToDisplacementField(
        forward, sitk.sitkVectorFloat64, mask_2009c.GetSize(), mask_2009c.GetOrigin(),
        mask_2009c.GetSpacing(), mask_2009c.GetDirection(),
    )
    inverse = sitk.InvertDisplacementField(field, **options)
    aligned = sitk.Resample(
        inverse, mask_nlin6, sitk.Transform(), sitk.sitkLinear, 0.0, sitk.sitkVectorFloat64,
    )
    # ITK selects the writer by extension, including for the temporary file.
    with TemporaryDirectory(dir=TEMPLATEFLOW_CACHE) as temporary:
        image_part = Path(temporary) / "inverse.part.nii.gz"
        sitk.WriteImage(sitk.Cast(aligned, sitk.sitkVectorFloat32), str(image_part))
        metadata = {"recipe": recipe, "sha256": hashlib.sha256(image_part.read_bytes()).hexdigest()}
        metadata_part = Path(temporary) / "recipe.part.json"
        metadata_part.write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf8")
        image_part.replace(destination)
        metadata_part.replace(sidecar)
    return destination


def load_2009c_to_nlin6_transform():
    import SimpleITK as sitk

    path = ensure_2009c_to_nlin6_warp()
    return sitk.DisplacementFieldTransform(
        sitk.Cast(sitk.ReadImage(str(path)), sitk.sitkVectorFloat64)
    )
