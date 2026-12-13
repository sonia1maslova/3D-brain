"""Prepare matched, native-grid ROI masks and RAS millimetre slice centres."""
import gzip
import itertools
import json
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
MASKS = ROOT / ".cache/verify_report/unified_masks"
SPEC = Path(__file__).with_name("verify-visual-spec.json")
sys.path.insert(0, str(ROOT / ".cache/itk"))

import numpy as np
import SimpleITK as sitk


def verify_labels(atlas, rois):
    if atlas == "schaefer100":
        lines = (PUBLIC / "demo/Schaefer100_labels.txt").read_text(encoding="utf8").splitlines()
        labels = {int(line.split()[0]): line.split()[1] for line in lines if line.strip()}
    else:
        path = PUBLIC / "atlases" / atlas / "atlas.json"
        labels = {row["id"]: row for row in json.loads(path.read_text(encoding="utf8"))["labels"]}
    for roi in rois:
        label = labels[roi["id"]]
        if isinstance(label, dict):
            if atlas == "anatomical-mni152" and Path(roi["volume"]).stem != label["layer"] + ".nii":
                raise ValueError(f"Wrong layer for {roi}")
            label = label["source_name"]
        if label != roi["source"]:
            raise ValueError(f"Label mismatch for {atlas}: {label} != {roi['source']}")


def read_grid(path):
    image = sitk.ReadImage(str(path))
    data = sitk.GetArrayFromImage(image)
    # ITK physical coordinates are LPS. Both target viewers use the NIfTI RAS sform.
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


def save_volume(path, header, data):
    # Keep the original qform and sform bytes, including sub-mm offsets and handedness.
    clean = bytearray(header[:348]) + bytes(4)
    struct.pack_into("<hhh", clean, 68, 0, 4, 16)
    struct.pack_into("<fff", clean, 108, 352, 1, 0)
    struct.pack_into("<ff", clean, 124, data.max(), 0)
    clean[328:344] = bytes(16)
    payload = bytes(clean) + data.astype("<i2").tobytes()
    path.write_bytes(gzip.compress(payload, compresslevel=5, mtime=0))
    check, saved, _ = read_grid(path)
    if saved[252:328] != header[252:328] or not np.array_equal(check, data):
        raise ValueError(f"Round-trip failure: {path}")


def describe(mask, affine):
    indices = np.argwhere(mask)[:, ::-1]
    if not len(indices):
        raise ValueError("Empty landmark")
    points = indices @ affine[:, :3].T + affine[:, 3]
    return {
        "voxels": len(points),
        "bounds_mm": {
            axis: [float(values.min()), float(values.max())]
            for axis, values in zip("xyz", points.T)
        },
        "centroid_mm": points.mean(axis=0).tolist(),
    }


def plan_axis(profiles, centres, count, subset_size):
    """Fit a uniform lightbox, then choose its most informative shared mosaic slices."""
    occupied = np.flatnonzero(profiles.sum(axis=0))
    start, end = occupied[[0, -1]]
    span = end - start
    relative = profiles / profiles.max(axis=1, keepdims=True)
    best_score = -np.inf
    # Prefer slices that cross substantial areas of *each* landmark, including small ones.
    for first in range(start, start + span // 4 + 1):
        for last in range(end - span // 4, end + 1):
            indices = np.linspace(first, last, count)
            nearest = np.floor(indices + 0.5).astype(int)
            if len(set(nearest)) < count or np.any(np.isclose(indices % 1, 0.5)):
                continue
            coverage = relative[:, nearest]
            if np.any(coverage.max(axis=1) == 0):
                continue
            peaks = coverage.max(axis=0)
            score = (
                2 * coverage.max(axis=1).sum()
                + 2 * (last - first) / span
                + peaks.mean()
                + min(peaks[0], peaks[-1])
                - 0.35 * np.count_nonzero(peaks == 0)
            )
            if score > best_score:
                best_score = score
                best_indices = indices
                best_coverage = coverage
    if not np.isfinite(best_score):
        raise ValueError("No lightbox can cover all three ROIs")

    def quality(selection):
        hits = best_coverage[:, selection]
        if np.any(hits.max(axis=1) == 0) or np.any(hits.max(axis=0) == 0):
            return -np.inf
        spread = (selection[-1] - selection[0]) / (count - 1)
        return hits.max(axis=1).sum() + hits.max(axis=0).mean() + spread

    selection = max(itertools.combinations(range(count), subset_size), key=quality)
    if not np.isfinite(quality(selection)):
        raise ValueError("No shared slice subset covers all three ROIs")
    positions = np.interp(best_indices, np.arange(len(centres)), centres)
    spacing = (positions[-1] - positions[0]) / (count - 1)
    fractions = (best_indices + 0.5) / len(centres)
    return {
        "mm": positions.tolist(),
        "mosaic_mm": positions[list(selection)].tolist(),
        "spacing_mm": spacing,
        "centre_range_frac": fractions[[0, -1]].tolist(),
        "spacing_frac": (fractions[-1] - fractions[0]) / (count - 1),
        "roi_counts": profiles[:, np.floor(best_indices + 0.5).astype(int)].T.tolist(),
    }


def plan_slices(masks, affine):
    plans = {}
    for axis, name in enumerate(("sagittal", "coronal", "axial")):
        array_axis = 2 - axis
        reduce_axes = tuple(index for index in range(3) if index != array_axis)
        profiles = np.array([mask.sum(axis=reduce_axes) for mask in masks])
        centres = affine[axis, 3] + np.arange(profiles.shape[1]) * affine[axis, axis]
        if centres[0] > centres[-1]:
            centres = centres[::-1]
            profiles = profiles[:, ::-1]
        if axis == 0:
            relative = profiles / profiles.max(axis=1, keepdims=True)
            left = np.argmax(np.where(centres < 0, relative[0] + relative[2], -1))
            right = np.argmax(np.where(centres > 0, relative[1], -1))
            plans[name] = {"mosaic_mm": centres[[left, right]].tolist()}
        else:
            count, subset = (12, 6) if axis == 2 else (6, 4)
            plans[name] = plan_axis(profiles, centres, count, subset)
    return plans


def prepare(atlas, settings):
    directory = MASKS / atlas
    directory.mkdir(parents=True, exist_ok=True)
    verify_labels(atlas, settings["rois"])
    volumes = {}
    masks = []
    regions = []
    for index, roi in enumerate(settings["rois"], 1):
        path = PUBLIC / roi["volume"]
        if path not in volumes:
            volumes[path] = read_grid(path)
        data, header, affine = volumes[path]
        if not masks:
            reference = affine
            base_header = header
        if not np.array_equal(reference, affine) or (masks and masks[0].shape != data.shape):
            raise ValueError(f"Misaligned layers: {atlas}")
        mask = data == roi["id"]
        stats = describe(mask, affine)
        if (stats["centroid_mm"][0] > 0) != (index == 2):
            raise ValueError(f"Unexpected hemisphere: {roi}")
        regions.append({**roi, **stats})
        masks.append(mask)
        save_volume(directory / f"roi_{index}.nii.gz", header, mask)
    combined = np.select(masks, [1, 2, 3], default=0)
    save_volume(directory / "combined_3roi.nii.gz", base_header, combined)
    if settings["animal"]:
        metadata = PUBLIC / "atlases" / atlas / "atlas.json"
        labels = json.loads(metadata.read_text(encoding="utf8"))["labels"]
        deep = [row["id"] for row in labels if row.get("deep")]
        background = np.where(data > 0, 180, 0)
        background[np.isin(data, deep)] = 160
        save_volume(directory / "brain_bg.nii.gz", base_header, background)
    plans = plan_slices(masks, reference)
    print(
        atlas,
        [row["voxels"] for row in regions],
        {plane: np.round(plan["mosaic_mm"], 4).tolist() for plane, plan in plans.items()},
    )
    return {
        **settings,
        "rois": regions,
        "shape_xyz": list(combined.shape[::-1]),
        "sform": reference.tolist(),
        "slices": plans,
    }


def write_colours(palette):
    lut = []
    for index, colour in enumerate(palette, 1):
        name = colour["name"]
        rgb = bytes.fromhex(colour["hex"][1:])
        floats = " ".join(str(value / 255) for value in rgb)
        lut.append(f"{index} {floats} {name}")
        (MASKS / f"{name}.cmap").write_text((floats + "\n") * 256, encoding="ascii")
        channels = "|".join(map(str, rgb))
        clut = (
            "[FLT]\nmin=0\nmax=0\n[INT]\nnumnodes=3\n[BYT]\n"
            "nodeintensity0=0\nnodeintensity1=128\nnodeintensity2=255\n"
            "[RGBA255]\nnodergba0=0|0|0|0\n"
            f"nodergba1={channels}|225\nnodergba2={channels}|225\n"
        )
        (MASKS / f"{name}.clut").write_text(clut, encoding="ascii")
    (MASKS / "tri3.lut").write_text("\n".join(lut) + "\n", encoding="ascii")


def main():
    if sitk.Version_VersionString() != "2.4.1":
        raise RuntimeError("Expected SimpleITK 2.4.1 in .cache/itk")
    spec = json.loads(SPEC.read_text(encoding="utf8"))
    MASKS.mkdir(parents=True, exist_ok=True)
    write_colours(spec["palette"])
    plan = {
        "palette": spec["palette"],
        "coordinates": "RAS mm, bounds and centroids at voxel centres",
        "atlases": {atlas: prepare(atlas, item) for atlas, item in spec["atlases"].items()},
    }
    (MASKS / "slice_plan.json").write_text(
        json.dumps(plan, indent=2, ensure_ascii=False), encoding="utf8"
    )


if __name__ == "__main__":
    main()
