"""Sample three reproducible, spatially separated landmarks per volume atlas."""

import hashlib
import itertools
import json
import math

import numpy as np

from verify_volume import PUBLIC, SPEC, atlas_data, layer_paths, read_grid, selected_atlases

SEED = "3D_brain-verify-v2-2026"
ATLASES = (
    "anatomical-mni152",
    "aal3",
    "brainnetome246",
    "glasser360",
    "brodmann",
    "schaefer100",
    "schaefer200",
    "desikan-killiany",
    "destrieux2009",
    "mouse-ccfv3",
    "macaque-nmt2",
)
ANIMAL_EPS = {"mouse-ccfv3": 0.2, "macaque-nmt2": 0.8}
PALETTE = [
    {"name": "cobalt", "hex": "#3B6CF6"},
    {"name": "coral", "hex": "#E05A47"},
    {"name": "emerald", "hex": "#1FA97C"},
]


def hemisphere(x, epsilon):
    if abs(x) <= epsilon:
        return "M"
    return "L" if x < 0 else "R"


def parcels(atlas, metadata):
    labels = {row["id"]: row for row in metadata["labels"]}
    volumes = {}
    regions = []
    bounds = []
    for layer, path in layer_paths(atlas, metadata).items():
        data, _, affine = read_grid(PUBLIC / path)
        if volumes and (data.shape != shape or not np.array_equal(affine, reference)):
            raise ValueError(f"Misaligned layers in {atlas}")
        shape = data.shape
        reference = affine
        volumes[layer] = data
        # Accumulate all parcel statistics in one pass over foreground voxels.
        indices = np.nonzero(data > 0)
        ids = data[indices].astype(np.int64)
        counts = np.bincount(ids)
        sums = np.array([np.bincount(ids, weights=axis) for axis in indices[::-1]])
        corners = np.array([[axis.min(), axis.max()] for axis in indices[::-1]])
        bounds.extend((affine[:, :3] @ corners + affine[:, 3:]).T)
        for number in np.flatnonzero(counts):
            label = labels[number]
            if label["layer"] != layer:
                raise ValueError(f"Unexpected layer for {atlas} {number}")
            centroid = affine[:, :3] @ (sums[:, number] / counts[number]) + affine[:, 3]
            regions.append(
                {
                    "id": int(number),
                    "source": label["source_name"],
                    "zh": label["name_zh"],
                    "en": label["name_en"],
                    "layer": layer,
                    "volume": path,
                    "voxels": int(counts[number]),
                    "centroid_mm": centroid.tolist(),
                    "hemisphere": hemisphere(centroid[0], ANIMAL_EPS.get(atlas, 1.5)),
                }
            )
    lower = np.min(bounds, axis=0)
    span = np.maximum(np.ptp(bounds, axis=0), 1e-6)
    for region in regions:
        region["normalized"] = (region["centroid_mm"] - lower) / span
    threshold = np.percentile([region["voxels"] for region in regions], 10)
    pool = [
        region
        for region in regions
        if region["voxels"] >= threshold and region["hemisphere"] != "M"
    ]
    return sorted(pool, key=lambda region: region["id"]), volumes


def distance(first, second):
    return float(np.linalg.norm(first["normalized"] - second["normalized"]))


def select(pool, volumes, rng):
    layered = len(volumes) > 1
    layers = ("cortex", "subcortex", "cerebellum") if layered else (None,) * 3
    selected = []
    taken = set()
    for layer in layers:
        options = [row for row in pool if row["id"] not in taken]
        if layered:
            # Exclude any label touching an already chosen mask, before ranking.
            excluded = set()
            for previous in selected:
                mask = volumes[previous["layer"]] == previous["id"]
                excluded.update(np.unique(volumes[layer][mask]))
            options = [
                row for row in options if row["layer"] == layer and row["id"] not in excluded
            ]
        if len(selected) == 1:
            first_side = selected[0]["hemisphere"]
            options = [row for row in options if row["hemisphere"] != first_side]
        if not options:
            raise ValueError(f"No eligible parcel for layer {layer}")
        if selected:
            options.sort(key=lambda row: -min(distance(row, prior) for prior in selected))
            options = options[: max(3, math.ceil(0.2 * len(options)))]
        choice = options[rng.integers(len(options))]
        selected.append(choice)
        taken.add(choice["id"])
    return selected


def sample(atlas):
    metadata = atlas_data(atlas)
    pool, volumes = parcels(atlas, metadata)
    digest = hashlib.sha256(f"{SEED}|{atlas}".encode("utf8")).digest()
    seed = int.from_bytes(digest[:8], "big")
    rois = select(pool, volumes, np.random.default_rng(seed))
    minimum = min(distance(first, second) for first, second in itertools.combinations(rois, 2))
    for roi in rois:
        del roi["normalized"]
    print(atlas, len(pool), [roi["id"] for roi in rois], round(minimum, 4))
    return {
        "title": metadata["name_en"],
        "space": metadata["space"],
        "animal": atlas in ANIMAL_EPS,
        "seed": seed,
        "candidate_count": len(pool),
        "min_norm_distance": minimum,
        "rois": rois,
    }


def main():
    manifest = {
        "palette": PALETTE,
        "sampling": {
            "seed": SEED,
            "method": "Randomized farthest point in foreground-normalized RAS, top 20%",
            "version": 2,
        },
        "atlases": {atlas: sample(atlas) for atlas in selected_atlases(ATLASES)},
    }
    with SPEC.open("w", encoding="utf8", newline="\n") as output:
        json.dump(manifest, output, ensure_ascii=False, indent=2)
        output.write("\n")


if __name__ == "__main__":
    main()
