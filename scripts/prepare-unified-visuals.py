"""Prepare matched, native-grid ROI masks and RAS millimetre slice centres."""
import gzip
import itertools
import json
import struct
import numpy as np

from verify_volume import (
    PUBLIC,
    ROOT,
    SPEC,
    atlas_data,
    layer_paths,
    read_grid,
    selected_atlases,
)

MASKS = ROOT / ".cache/verify_report/unified_masks"


def verify_labels(atlas, rois):
    metadata = atlas_data(atlas)
    labels = {row["id"]: row for row in metadata["labels"]}
    paths = layer_paths(atlas, metadata)
    for roi in rois:
        label = labels[roi["id"]]
        if paths[label["layer"]] != roi["volume"] or label["layer"] != roi["layer"]:
            raise ValueError(f"Wrong layer for {roi}")
        for key, field in (("source", "source_name"), ("zh", "name_zh"), ("en", "name_en")):
            if label[field] != roi[key]:
                raise ValueError(f"Label mismatch for {atlas}: {roi}")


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


def peak_indices(relative, count):
    """Keep every peak, then add informative slices away from those already shown."""
    peaks = relative.max(axis=0)
    available = np.flatnonzero(peaks)
    selected = set(relative.argmax(axis=1))
    while len(selected) < min(count, len(available)):
        gaps = np.abs(available[:, None] - sorted(selected)).min(axis=1)
        selected.add(available[np.argmax(peaks[available] * gaps)])
    return sorted(selected)


def sagittal_indices(profiles, centres):
    centroids = profiles @ centres / profiles.sum(axis=1)
    selected = []
    for side in (-1, 1):
        indices = np.flatnonzero(side * centres > 0)
        areas = profiles[side * centroids > 0][:, indices]
        relative = areas / areas.max(axis=1, keepdims=True)
        shared = relative.min(axis=0)
        # Use a shared cut only if every parcel keeps at least half its peak area.
        if shared.max() >= 0.5:
            selected.append(indices[shared.argmax()])
        else:
            selected.extend(indices[relative.argmax(axis=1)])
    return sorted(set(selected))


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
        indices = peak_indices(relative, count)
        return {
            "mm": centres[indices].tolist(),
            "mosaic_mm": centres[peak_indices(relative, subset_size)].tolist(),
            "spacing_mm": None,
            "roi_counts": profiles[:, indices].T.tolist(),
        }

    def quality(selection):
        hits = best_coverage[:, selection]
        if np.any(hits.max(axis=1) == 0) or np.any(hits.max(axis=0) == 0):
            return -np.inf
        spread = (selection[-1] - selection[0]) / (count - 1)
        return hits.max(axis=1).sum() + hits.max(axis=0).mean() + spread

    selection = max(itertools.combinations(range(count), subset_size), key=quality)
    positions = np.interp(best_indices, np.arange(len(centres)), centres)
    mosaic = positions[list(selection)]
    if not np.isfinite(quality(selection)) or best_coverage[:, selection].max(axis=1).min() < 0.5:
        mosaic = centres[peak_indices(relative, subset_size)]
    spacing = (positions[-1] - positions[0]) / (count - 1)
    fractions = (best_indices + 0.5) / len(centres)
    return {
        "mm": positions.tolist(),
        "mosaic_mm": mosaic.tolist(),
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
            indices = sagittal_indices(profiles, centres)
            plans[name] = {"mosaic_mm": centres[indices].tolist()}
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
        if stats["voxels"] != roi["voxels"] or not np.allclose(
            stats["centroid_mm"], roi["centroid_mm"]
        ):
            raise ValueError(f"Stale ROI statistics: {roi}")
        if any(np.any(mask & prior) for prior in masks):
            raise ValueError(f"Overlapping masks: {atlas}")
        regions.append({**roi, **stats})
        masks.append(mask)
        save_volume(directory / f"roi_{index}.nii.gz", header, mask)
    coordinates = [row["centroid_mm"][0] for row in regions]
    if not min(coordinates) < 0 < max(coordinates):
        raise ValueError(f"Missing hemisphere: {atlas}")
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
    spec = json.loads(SPEC.read_text(encoding="utf8"))
    MASKS.mkdir(parents=True, exist_ok=True)
    write_colours(spec["palette"])
    plan = {
        "palette": spec["palette"],
        "coordinates": "RAS mm, bounds and centroids at voxel centres",
        "sampling": spec["sampling"],
        "atlases": {
            atlas: prepare(atlas, spec["atlases"][atlas])
            for atlas in selected_atlases(spec["atlases"])
        },
    }
    (MASKS / "slice_plan.json").write_text(
        json.dumps(plan, indent=2, ensure_ascii=False), encoding="utf8"
    )


if __name__ == "__main__":
    main()
