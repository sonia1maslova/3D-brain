"""Native atlas grids and label sources shared by sampling and mask preparation."""

import argparse
import gzip
import json
import os
import struct
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
SPEC = Path(__file__).with_name("verify-visual-spec.json")
for site in (
    ROOT / ".cache/itk",
    Path("D:/Antigravity_projects/3D-brain/.cache/itk"),
    os.environ.get("SIMPLEITK_SITE"),
):
    if site and Path(site).is_dir():
        sys.path.insert(0, str(site))


def selected_atlases(available):
    parser = argparse.ArgumentParser()
    parser.add_argument("--atlases", help="Comma-separated atlas IDs (default: all)")
    requested = parser.parse_args().atlases
    if requested is None:
        return list(available)
    ids = [item.strip() for item in requested.split(",")]
    if len(ids) != len(set(ids)) or not set(ids).issubset(available):
        parser.error(f"Expected unique IDs from {', '.join(available)}")
    return ids


def atlas_data(atlas):
    if atlas != "schaefer100":
        path = PUBLIC / "atlases" / atlas / "atlas.json"
        return json.loads(path.read_text(encoding="utf8"))

    names = PUBLIC / "nomenclature/brain-nomenclature.json"
    rows = json.loads(names.read_text(encoding="utf8"))["atlases"][atlas]
    by_id = {row["id"]: row for row in rows}
    labels = []
    path = PUBLIC / "demo/Schaefer100_labels.txt"
    for line in path.read_text(encoding="utf8").splitlines():
        if not line.strip():
            continue
        number, source = line.split()[:2]
        row = by_id[int(number)]
        if source != row["source_name"]:
            raise ValueError(f"Schaefer label mismatch: {source} vs {row['source_name']}")
        labels.append({**row, "source_name": source, "layer": "cortex"})
    return {
        "name_en": "Schaefer 100",
        "space": "MNI152NLin6Asym",
        "labels": labels,
        "layers": [{"id": "cortex", "file": "Schaefer100_2mm.nii.gz"}],
    }


def layer_paths(atlas, metadata):
    folder = PUBLIC / "demo" if atlas == "schaefer100" else PUBLIC / "atlases" / atlas
    paths = {}
    for layer in metadata["layers"]:
        name = layer["id"]
        if len(metadata["layers"]) == 1:
            # Destrieux and Schaefer 200 call the file "atlas" and its labels "cortex".
            (name,) = {row["layer"] for row in metadata["labels"]}
        paths[name] = (folder / layer["file"]).relative_to(PUBLIC).as_posix()
    return paths


def read_grid(path):
    # Capture-only commands need the atlas selection helper, but not the ITK runtime.
    import SimpleITK as sitk

    image = sitk.ReadImage(str(path))
    data = sitk.GetArrayFromImage(image)
    # ITK uses LPS. Both viewers use the NIfTI RAS sform at voxel centres.
    to_ras = np.diag([-1, -1, 1])
    matrix = to_ras @ np.reshape(image.GetDirection(), (3, 3)) @ np.diag(image.GetSpacing())
    origin = to_ras @ image.GetOrigin()
    if data.ndim != 3 or not np.allclose(matrix, np.diag(np.diag(matrix))):
        raise ValueError(f"Expected an axis-aligned 3D grid: {path}")
    with gzip.open(path) as stream:
        header = stream.read(352)
    if struct.unpack_from("<i", header)[0] != 348 or header[344:348] != b"n+1\0":
        raise ValueError(f"Expected little-endian single-file NIfTI-1: {path}")
    sform = np.frombuffer(header, dtype="<f4", count=12, offset=280).reshape(3, 4)
    if not np.allclose(sform, np.column_stack((matrix, origin)), atol=1e-5):
        raise ValueError(f"ITK and sform disagree: {path}")
    return data, header, sform.astype(float)
