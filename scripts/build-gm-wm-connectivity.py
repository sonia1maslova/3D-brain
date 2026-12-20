#!/usr/bin/env python3
"""Precompute gray-matter <-> white-matter structural connectivity across built-in MNI152 atlases.

Method:
  1. Decode the HCP-1065 population-averaged white-matter tractography archive
     (`public/atlases/hcp1065-tracts/tracts.bin.gz`, BRNTRK02) into MNI152NLin6Asym
     world RAS mm streamlines across all 46 bundles (IDs 1..46).
  2. For each of the 9 human MNI152 gray-matter atlases, load its NIfTI label layer(s)
     in the exact runtime composition order (`composeLayeredVolume` in `src/volume.js`).
  3. Compute exact Euclidean distance transforms (`scipy.ndimage.distance_transform_edt`)
     in physical millimetres so streamline endpoints terminating at the GM/WM interface
     within `4.0 mm` snap to the nearest gray-matter parcel.
  4. Apply a midline hemisphere guard:
     - Lateralized bundles (`*_L`, `*_R`) search only ipsilateral + midline GM parcels,
       and when `|endpoint_x| > 1.0 mm`, lateralized target ROIs must share the sign of
       `endpoint_x` so medial cortical parcels never capture contralateral fibers across
       the interhemispheric fissure.
     - Midline bundles (`CC`, `AC`, `MCP`, `SCP`) also respect the fissure when
       `|endpoint_x| > 1.0 mm` (`x < -1.0` -> left/midline GM, `x > 1.0` -> right/midline GM).
  5. Aggregate two strictly distinct evidence layers:
     - `regions[roiId]`: streamlines in bundle `b` with at least one endpoint within
       `4.0 mm` of `roiId` (at most 1 contribution per streamline, so `r = n / N_b <= 1`).
       Filtered by `n >= 2` (`n >= 4` for `CC` which has 816 streamlines), ranked by
       bundle endpoint fraction `r` descending (tie-break by `n`, then `id`), top 8 max.
     - `pairs["minId:maxId"]`: single streamlines whose opposite endpoints terminate
       within `4.0 mm` of two distinct parcels `roiA != roiB`. Filtered by `n >= 2`,
       ranked by `r` descending (tie-break by `n`, then `id`), top 5 max.

Output:
  `public/analysis/gm-wm-connectivity.json` (minified JSON, version 1).
"""

from __future__ import annotations

from collections import defaultdict
import gzip
import json
import math
from pathlib import Path
import struct
from typing import Any

import numpy as np
from scipy.ndimage import distance_transform_edt


REPO_ROOT = Path(__file__).resolve().parent.parent
PUBLIC_DIR = REPO_ROOT / "public"
TRACTS_DIR = PUBLIC_DIR / "atlases" / "hcp1065-tracts"
OUTPUT_PATH = PUBLIC_DIR / "analysis" / "gm-wm-connectivity.json"

HUMAN_GM_ATLASES = (
    "anatomical-mni152",
    "aal3",
    "brainnetome246",
    "glasser360",
    "brodmann",
    "schaefer100",
    "schaefer200",
    "desikan-killiany",
    "destrieux2009",
)

MAX_DISTANCE_MM = 4.0
MIDLINE_GUARD_MM = 1.0
MIN_REGION_STREAMLINES = 2
CC_BUNDLE_ID = 1
CC_MIN_REGION_STREAMLINES = 4
MIN_PAIR_STREAMLINES = 2
MAX_BUNDLES_PER_REGION = 8
MAX_BUNDLES_PER_PAIR = 5

NIFTI_DTYPE_MAP = {
    2: "u1",
    4: "i2",
    8: "i4",
    16: "f4",
    64: "f8",
    256: "i1",
    512: "u2",
    768: "u4",
}


def load_nifti_volume(path: Path) -> tuple[np.ndarray, np.ndarray]:
    """Read a 3D integer NIfTI-1 (.nii or .nii.gz) label volume and its RAS mm affine."""
    raw = gzip.open(path, "rb").read() if path.suffix == ".gz" else path.read_bytes()
    header_size = struct.unpack("<i", raw[:4])[0]
    endian = "<" if header_size == 348 else ">"

    dims = struct.unpack(endian + "8h", raw[40:56])
    nx = int(dims[1])
    ny = int(dims[2])
    nz = int(dims[3])

    dtype_code = int(struct.unpack(endian + "h", raw[70:72])[0])
    if dtype_code not in NIFTI_DTYPE_MAP:
        raise ValueError(f"Unsupported NIfTI datatype code {dtype_code} in {path}")

    vox_offset = int(struct.unpack(endian + "f", raw[108:112])[0])
    scl_slope, scl_inter = struct.unpack(endian + "2f", raw[112:120])
    qform_code = int(struct.unpack(endian + "h", raw[252:254])[0])
    sform_code = int(struct.unpack(endian + "h", raw[254:256])[0])

    affine = read_nifti_affine(raw, endian, sform_code, qform_code, path)

    dtype = np.dtype(endian + NIFTI_DTYPE_MAP[dtype_code])
    voxel_count = nx * ny * nz
    data = np.frombuffer(raw, dtype=dtype, count=voxel_count, offset=vox_offset).reshape(
        (nx, ny, nz),
        order="F",
    )

    if scl_slope != 0.0 and (scl_slope != 1.0 or scl_inter != 0.0):
        scaled = data.astype(np.float64) * scl_slope + scl_inter
        return np.rint(scaled).astype(np.int32), affine

    return np.rint(data).astype(np.int32), affine


def read_nifti_affine(
    raw: bytes,
    endian: str,
    sform_code: int,
    qform_code: int,
    path: Path,
) -> np.ndarray:
    """Extract the 4x4 voxel-to-world affine using sform precedence matching src/volume.js."""
    affine = np.eye(4, dtype=np.float64)
    if sform_code > 0:
        affine[0] = struct.unpack(endian + "4f", raw[280:296])
        affine[1] = struct.unpack(endian + "4f", raw[296:312])
        affine[2] = struct.unpack(endian + "4f", raw[312:328])
        return affine

    if qform_code <= 0:
        raise ValueError(f"NIfTI file has neither sform nor qform transform: {path}")

    pixdim = struct.unpack(endian + "8f", raw[76:108])
    quatern_b, quatern_c, quatern_d = struct.unpack(endian + "3f", raw[256:268])
    qoffset_x, qoffset_y, qoffset_z = struct.unpack(endian + "3f", raw[268:280])

    norm = math.sqrt(quatern_b**2 + quatern_c**2 + quatern_d**2)
    if norm > 1.0:
        quatern_b /= norm
        quatern_c /= norm
        quatern_d /= norm
        quatern_a = 0.0
    else:
        quatern_a = math.sqrt(max(0.0, 1.0 - norm * norm))

    dx = abs(pixdim[1])
    dy = abs(pixdim[2])
    dz = abs(pixdim[3])
    qfac = -1.0 if pixdim[0] < 0 else 1.0

    a = quatern_a
    b = quatern_b
    c = quatern_c
    d = quatern_d
    affine[0] = [
        (a * a + b * b - c * c - d * d) * dx,
        2.0 * (b * c - a * d) * dy,
        2.0 * (b * d + a * c) * dz * qfac,
        qoffset_x,
    ]
    affine[1] = [
        2.0 * (b * c + a * d) * dx,
        (a * a + c * c - b * b - d * d) * dy,
        2.0 * (c * d - a * b) * dz * qfac,
        qoffset_y,
    ]
    affine[2] = [
        2.0 * (b * d - a * c) * dx,
        2.0 * (c * d + a * b) * dy,
        (a * a + d * d - c * c - b * b) * dz * qfac,
        qoffset_z,
    ]
    return affine


def decode_tract_endpoints(
    tracts_bin_path: Path,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Decode BRNTRK01/BRNTRK02 gzipped tracts into (bundle_ids, start_xyz, end_xyz)."""
    raw = gzip.decompress(tracts_bin_path.read_bytes())
    magic = raw[:8].decode("ascii")
    if magic not in ("BRNTRK01", "BRNTRK02"):
        raise ValueError(f"Unexpected tract binary magic: {magic!r}")

    bundle_count, streamline_count, point_count, scale_mm = struct.unpack("<IIIf", raw[8:24])
    if bundle_count <= 0 or streamline_count <= 0 or point_count <= 0 or scale_mm <= 0:
        raise ValueError("Invalid BRNTRK header values")

    ids_offset = 24
    counts_offset = ids_offset + streamline_count * 2
    coords_offset = counts_offset + streamline_count * 2

    bundle_ids = np.frombuffer(
        raw,
        dtype="<u2",
        count=streamline_count,
        offset=ids_offset,
    ).copy()
    point_counts = np.frombuffer(
        raw,
        dtype="<u2",
        count=streamline_count,
        offset=counts_offset,
    )
    deltas = np.frombuffer(
        raw,
        dtype="<i2",
        count=point_count * 3,
        offset=coords_offset,
    ).reshape((point_count, 3))

    start_points = np.empty((streamline_count, 3), dtype=np.float64)
    end_points = np.empty((streamline_count, 3), dtype=np.float64)

    cursor = 0
    for idx in range(streamline_count):
        n_pts = int(point_counts[idx])
        if n_pts < 2 or cursor + n_pts > point_count:
            raise ValueError(f"Invalid vertex count {n_pts} at streamline {idx}")
        quantized = np.cumsum(deltas[cursor : cursor + n_pts], axis=0, dtype=np.int64)
        start_points[idx] = quantized[0] * scale_mm
        end_points[idx] = quantized[-1] * scale_mm
        cursor += n_pts

    if cursor != point_count:
        raise ValueError(f"Point cursor mismatch: {cursor} != {point_count}")

    return bundle_ids, start_points, end_points


def load_tract_metadata(tracts_manifest_path: Path) -> dict[int, dict[str, Any]]:
    """Read HCP-1065 bundle metadata keyed by 1-based bundle ID."""
    manifest = json.loads(tracts_manifest_path.read_text(encoding="utf-8"))
    bundles: dict[int, dict[str, Any]] = {}
    for row in manifest["labels"]:
        bundle_id = int(row["id"])
        bundles[bundle_id] = {
            "id": bundle_id,
            "code": str(row["source_name"]),
            "hemisphere": str(row.get("hemisphere") or "midline"),
            "streamline_count": int(row["streamline_count"]),
        }
    return bundles


def load_human_atlas(atlas_id: str) -> tuple[np.ndarray, np.ndarray, dict[int, str]]:
    """Load an atlas label volume, affine, and ROI hemisphere map matching runtime IDs."""
    if atlas_id == "schaefer100":
        nifti_path = PUBLIC_DIR / "demo" / "Schaefer100_2mm.nii.gz"
        volume, affine = load_nifti_volume(nifti_path)
        hemispheres = {
            roi_id: ("left" if roi_id <= 50 else "right")
            for roi_id in range(1, 101)
        }
        return volume, affine, hemispheres

    atlas_dir = PUBLIC_DIR / "atlases" / atlas_id
    manifest = json.loads((atlas_dir / "atlas.json").read_text(encoding="utf-8"))

    composed: np.ndarray | None = None
    base_affine: np.ndarray | None = None

    for layer in manifest["layers"]:
        layer_path = atlas_dir / layer["file"]
        layer_volume, layer_affine = load_nifti_volume(layer_path)
        if composed is None:
            composed = np.zeros_like(layer_volume, dtype=np.int32)
            base_affine = layer_affine
        else:
            if layer_volume.shape != composed.shape:
                raise ValueError(f"Layer shape mismatch in {atlas_id}: {layer['file']}")
            if not np.allclose(layer_affine, base_affine, atol=1e-5):
                raise ValueError(f"Layer affine mismatch in {atlas_id}: {layer['file']}")
        # Match composeLayeredVolume in src/volume.js: later layers overwrite overlaps.
        positive_mask = layer_volume > 0
        composed[positive_mask] = layer_volume[positive_mask]

    if composed is None or base_affine is None:
        raise ValueError(f"No layers found for atlas {atlas_id}")

    hemispheres: dict[int, str] = {}
    for row in manifest["labels"]:
        roi_id = int(row["id"])
        raw_hemi = row.get("hemisphere")
        hemispheres[roi_id] = raw_hemi if raw_hemi in ("left", "right") else "midline"

    present_ids = {int(value) for value in np.unique(composed) if value > 0}
    expected_ids = set(hemispheres.keys())
    if present_ids != expected_ids:
        raise ValueError(
            f"Label ID mismatch in {atlas_id}: volume has {len(present_ids)} "
            f"IDs vs manifest {len(expected_ids)}"
        )

    return composed, base_affine, hemispheres


def compute_roi_centroids_x(volume: np.ndarray, affine: np.ndarray) -> dict[int, float]:
    """Compute world RAS X centroid (mm) for every positive ROI label in a volume."""
    centroids_x: dict[int, float] = {}
    unique_ids = [int(value) for value in np.unique(volume) if value > 0]
    linear = affine[:3, :3]
    offset = affine[:3, 3]
    for roi_id in unique_ids:
        coords = np.argwhere(volume == roi_id)
        mean_ijk = coords.mean(axis=0)
        world_xyz = linear @ mean_ijk + offset
        centroids_x[roi_id] = float(world_xyz[0])
    return centroids_x


def build_hemisphere_edt_tables(
    volume: np.ndarray,
    affine: np.ndarray,
    roi_hemispheres: dict[int, str],
) -> dict[str, tuple[np.ndarray, np.ndarray, np.ndarray]]:
    """Precompute exact mm EDT volumes for full, left+midline, and right+midline masks."""
    voxel_sizes = tuple(float(np.linalg.norm(affine[:3, col])) for col in range(3))

    left_allowed = np.array(
        [roi_id for roi_id, hemi in roi_hemispheres.items() if hemi != "right"],
        dtype=np.int32,
    )
    right_allowed = np.array(
        [roi_id for roi_id, hemi in roi_hemispheres.items() if hemi != "left"],
        dtype=np.int32,
    )

    left_volume = np.where(np.isin(volume, left_allowed), volume, 0)
    right_volume = np.where(np.isin(volume, right_allowed), volume, 0)

    dist_all, idx_all = distance_transform_edt(
        volume == 0,
        sampling=voxel_sizes,
        return_indices=True,
    )
    dist_left, idx_left = distance_transform_edt(
        left_volume == 0,
        sampling=voxel_sizes,
        return_indices=True,
    )
    dist_right, idx_right = distance_transform_edt(
        right_volume == 0,
        sampling=voxel_sizes,
        return_indices=True,
    )

    return {
        "all": (volume, dist_all, idx_all),
        "left": (left_volume, dist_left, idx_left),
        "right": (right_volume, dist_right, idx_right),
    }


def resolve_endpoint_roi(
    world_point: np.ndarray,
    bundle_hemi: str,
    inv_affine: np.ndarray,
    shape: tuple[int, int, int],
    edt_tables: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray]],
    roi_hemispheres: dict[int, str],
    roi_centroids_x: dict[int, float],
) -> int:
    """Map one streamline endpoint (world RAS mm) to its nearest GM ROI within 4.0 mm."""
    voxel_ijk = np.rint(inv_affine[:3, :3] @ world_point + inv_affine[:3, 3]).astype(int)
    i = int(voxel_ijk[0])
    j = int(voxel_ijk[1])
    k = int(voxel_ijk[2])

    if i < 0 or i >= shape[0] or j < 0 or j >= shape[1] or k < 0 or k >= shape[2]:
        return 0

    endpoint_x = float(world_point[0])

    if bundle_hemi in ("left", "right"):
        table_key = bundle_hemi
    elif endpoint_x < -MIDLINE_GUARD_MM:
        table_key = "left"
    elif endpoint_x > MIDLINE_GUARD_MM:
        table_key = "right"
    else:
        table_key = "all"

    label_volume, dist_mm, nearest_indices = edt_tables[table_key]

    direct_label = int(label_volume[i, j, k])
    if direct_label > 0:
        roi_id = direct_label
    else:
        if float(dist_mm[i, j, k]) > MAX_DISTANCE_MM:
            return 0
        nearest_i = int(nearest_indices[0, i, j, k])
        nearest_j = int(nearest_indices[1, i, j, k])
        nearest_k = int(nearest_indices[2, i, j, k])
        roi_id = int(label_volume[nearest_i, nearest_j, nearest_k])

    if roi_id <= 0:
        return 0

    # Guard lateralized targets against cross-fissure assignment when |endpoint_x| > 1 mm.
    if roi_hemispheres[roi_id] != "midline" and abs(endpoint_x) > MIDLINE_GUARD_MM:
        centroid_x = roi_centroids_x[roi_id]
        if endpoint_x * centroid_x <= 0.0:
            return 0

    return roi_id


def compute_atlas_connectivity(
    atlas_id: str,
    bundle_ids: np.ndarray,
    start_points: np.ndarray,
    end_points: np.ndarray,
    bundle_meta: dict[int, dict[str, Any]],
) -> tuple[dict[str, Any], int]:
    """Compute per-region and dual-endpoint pair connectivity tables for one atlas."""
    volume, affine, roi_hemispheres = load_human_atlas(atlas_id)
    inv_affine = np.linalg.inv(affine)
    roi_centroids_x = compute_roi_centroids_x(volume, affine)
    edt_tables = build_hemisphere_edt_tables(volume, affine, roi_hemispheres)

    region_counts: dict[int, dict[int, int]] = defaultdict(lambda: defaultdict(int))
    pair_counts: dict[tuple[int, int], dict[int, int]] = defaultdict(lambda: defaultdict(int))

    streamline_count = len(bundle_ids)
    for idx in range(streamline_count):
        bundle_id = int(bundle_ids[idx])
        bundle_hemi = bundle_meta[bundle_id]["hemisphere"]

        roi_start = resolve_endpoint_roi(
            start_points[idx],
            bundle_hemi,
            inv_affine,
            volume.shape,
            edt_tables,
            roi_hemispheres,
            roi_centroids_x,
        )
        roi_end = resolve_endpoint_roi(
            end_points[idx],
            bundle_hemi,
            inv_affine,
            volume.shape,
            edt_tables,
            roi_hemispheres,
            roi_centroids_x,
        )

        # Each streamline contributes at most 1 count to any (roiId, bundleId) association.
        if roi_start > 0:
            region_counts[roi_start][bundle_id] += 1
        if roi_end > 0 and roi_end != roi_start:
            region_counts[roi_end][bundle_id] += 1

        # Dual-endpoint evidence strictly requires opposite ends of one streamline.
        if roi_start > 0 and roi_end > 0 and roi_start != roi_end:
            pair_key = (roi_start, roi_end) if roi_start < roi_end else (roi_end, roi_start)
            pair_counts[pair_key][bundle_id] += 1

    regions_output: dict[str, list[dict[str, Any]]] = {}
    for roi_id in sorted(region_counts.keys()):
        entries: list[dict[str, Any]] = []
        for bundle_id, count in region_counts[roi_id].items():
            min_required = (
                CC_MIN_REGION_STREAMLINES
                if bundle_id == CC_BUNDLE_ID
                else MIN_REGION_STREAMLINES
            )
            if count < min_required:
                continue
            total_streamlines = bundle_meta[bundle_id]["streamline_count"]
            ratio = round(count / total_streamlines, 3)
            if ratio <= 0.0:
                continue
            entries.append({"id": bundle_id, "n": count, "r": ratio})

        entries.sort(key=lambda item: (-item["r"], -item["n"], item["id"]))
        if entries:
            regions_output[str(roi_id)] = entries[:MAX_BUNDLES_PER_REGION]

    pairs_output: dict[str, list[dict[str, Any]]] = {}
    for roi_a, roi_b in sorted(pair_counts.keys()):
        entries = []
        for bundle_id, count in pair_counts[(roi_a, roi_b)].items():
            if count < MIN_PAIR_STREAMLINES:
                continue
            total_streamlines = bundle_meta[bundle_id]["streamline_count"]
            ratio = round(count / total_streamlines, 3)
            if ratio <= 0.0:
                continue
            entries.append({"id": bundle_id, "n": count, "r": ratio})

        entries.sort(key=lambda item: (-item["r"], -item["n"], item["id"]))
        if entries:
            pairs_output[f"{roi_a}:{roi_b}"] = entries[:MAX_BUNDLES_PER_PAIR]

    return {"regions": regions_output, "pairs": pairs_output}, len(roi_hemispheres)


def build_connectivity_payload() -> dict[str, Any]:
    """Build and validate the full GM <-> WM connectivity JSON payload."""
    bundle_meta = load_tract_metadata(TRACTS_DIR / "atlas.json")
    bundle_ids, start_points, end_points = decode_tract_endpoints(TRACTS_DIR / "tracts.bin.gz")

    for bundle_id, info in bundle_meta.items():
        actual_count = int(np.sum(bundle_ids == bundle_id))
        if actual_count != info["streamline_count"]:
            raise ValueError(
                f"Streamline count mismatch for bundle {bundle_id} ({info['code']}): "
                f"{actual_count} != {info['streamline_count']}"
            )

    bundles_summary = {
        str(bundle_id): {
            "code": bundle_meta[bundle_id]["code"],
            "n": bundle_meta[bundle_id]["streamline_count"],
        }
        for bundle_id in sorted(bundle_meta.keys())
    }

    atlases_output: dict[str, Any] = {}
    for atlas_id in HUMAN_GM_ATLASES:
        atlas_data, total_rois = compute_atlas_connectivity(
            atlas_id,
            bundle_ids,
            start_points,
            end_points,
            bundle_meta,
        )
        atlases_output[atlas_id] = atlas_data
        region_hits = len(atlas_data["regions"])
        pair_hits = len(atlas_data["pairs"])
        print(
            f"  {atlas_id:18s}  regions={region_hits:3d}/{total_rois:3d}  "
            f"pairs={pair_hits:4d}"
        )

    return {
        "version": 1,
        "space": "MNI152NLin6Asym",
        "tract_atlas": "hcp1065-tracts",
        "method": {
            "metric": "endpoint_gm_wm_interface_proximity",
            "max_distance_mm": MAX_DISTANCE_MM,
            "sampling": "both_streamline_endpoints_nearest_gm_voxel",
            "region_count_definition": (
                "streamlines_with_at_least_one_endpoint_within_4mm"
            ),
            "pair_count_definition": (
                "single_streamlines_connecting_two_distinct_rois_at_opposite_endpoints"
            ),
            "denominator": "bundle_streamline_count",
            "ranking": "bundle_endpoint_fraction",
            "midline_hemisphere_guard": True,
            "midline_guard_mm": MIDLINE_GUARD_MM,
            "min_region_streamlines": MIN_REGION_STREAMLINES,
            "cc_min_region_streamlines": CC_MIN_REGION_STREAMLINES,
            "min_pair_streamlines": MIN_PAIR_STREAMLINES,
            "max_bundles_per_region": MAX_BUNDLES_PER_REGION,
            "max_bundles_per_pair": MAX_BUNDLES_PER_PAIR,
        },
        "bundles": bundles_summary,
        "atlases": atlases_output,
    }


def main() -> None:
    print("Building GM <-> WM structural connectivity table (HCP-1065 -> 9 MNI152 atlases)...")
    payload = build_connectivity_payload()
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    serialized = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    OUTPUT_PATH.write_text(serialized + "\n", encoding="utf-8")
    size_kib = len(serialized.encode("utf-8")) / 1024.0
    print(f"Wrote {OUTPUT_PATH.relative_to(REPO_ROOT)} ({size_kib:.1f} KiB)")


if __name__ == "__main__":
    main()
