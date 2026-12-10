#!/usr/bin/env python3
"""
Extract a watertight, gyral/sulcal MNI152 cortical + cerebellar + brainstem
glass-brain surface mesh strictly aligned to `MNI152NLin6Asym` world mm.

Provenance (all CC0 1.0 Public Domain via TemplateFlow):
  - `tpl-MNI152NLin2009cAsym_res-01_T1w.nii.gz`
  - `tpl-MNI152NLin2009cAsym_res-01_desc-brain_mask.nii.gz`
  - `tpl-MNI152NLin2009cAsym_from-MNI152NLin6Asym_mode-image_xfm.h5`
    (ITK pull transform mapping 2009c LPS physical points -> NLin6 LPS physical points)

Outputs a raw little-endian binary mesh file (`RAWBSM01`) for downstream QEM
simplification, Taubin polish, and `BRAINSM1` encoding in `build-glass-brain.mjs`.
"""

import argparse
import struct
import sys
from pathlib import Path

import numpy as np
from scipy import ndimage
from skimage.measure import marching_cubes

from atlas_data_io import (
    FORWARD,
    MASK_2009C,
    ROOT,
    SPACE_2009C,
    WARP_INPUTS,
    templateflow_input,
)

T1W_2009C = f"{SPACE_2009C}_res-01_T1w.nii.gz"
T1W_2009C_SHA256 = "1f27aabea9f7183dc0c69dafa71e1787b921ca778d655d9c1bf302b273d5627a"

# Thresholds tuned on 1 mm ICBM152 2009c T1w to preserve crisp sulci across all
# four cortical lobes plus cerebellum and brainstem without polar dropouts.
PARENCHYMA_THRESHOLD = 5400.0
FIELD_LOW = 4650.0
FIELD_HIGH = 6150.0
FIELD_SIGMA_MM = 0.72
GRID_STEP_MM = 1.35


def load_simpleitk():
    itk_dir = ROOT / ".cache" / "itk"
    if itk_dir.is_dir() and str(itk_dir) not in sys.path:
        sys.path.insert(0, str(itk_dir))
    import SimpleITK as sitk

    return sitk


def build_exterior_sealed_field(t1_arr: np.ndarray, mask_arr: np.ndarray) -> np.ndarray:
    """Build a continuous [0, 1] outer-brain scalar field with ventricles sealed."""
    parenchyma = mask_arr & (t1_arr >= PARENCHYMA_THRESHOLD)

    # Flood-fill from the padded outer border through non-parenchyma voxels so
    # internal ventricular cavities never produce inner transparent double-shells.
    padded = np.pad(parenchyma, 1, mode="constant", constant_values=False)
    seed = np.zeros_like(padded, dtype=bool)
    seed[0, :, :] = True
    seed[-1, :, :] = True
    seed[:, 0, :] = True
    seed[:, -1, :] = True
    seed[:, :, 0] = True
    seed[:, :, -1] = True
    exterior_padded = ndimage.binary_propagation(seed, mask=~padded)
    solid = ~exterior_padded[1:-1, 1:-1, 1:-1]

    # Retain only the single main brain connected component (cortex + cerebellum + brainstem).
    labeled, num_components = ndimage.label(solid)
    if num_components < 1:
        raise RuntimeError("No foreground component found when extracting MNI152 brain surface.")
    component_sizes = ndimage.sum(solid, labeled, range(1, num_components + 1))
    solid = labeled == (int(np.argmax(component_sizes)) + 1)

    # Blend sealed topology with real sub-voxel T1w cortical boundary gradients.
    normalized = (t1_arr * mask_arr - FIELD_LOW) / (FIELD_HIGH - FIELD_LOW)
    field = np.where(
        solid,
        np.clip(normalized, 0.56, 1.0),
        np.clip(normalized, 0.0, 0.44),
    ).astype(np.float32)

    return ndimage.gaussian_filter(field, sigma=FIELD_SIGMA_MM)


def keep_largest_mesh_component(
    verts: np.ndarray, faces: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Drop any tiny detached islands produced near the marching-cubes threshold."""
    num_verts = len(verts)
    parent = np.arange(num_verts, dtype=np.int32)

    def find(node: int) -> int:
        root = node
        while parent[root] != root:
            root = parent[root]
        while parent[node] != root:
            nxt = parent[node]
            parent[node] = root
            node = nxt
        return root

    def union(a: int, b: int) -> None:
        ra = find(int(a))
        rb = find(int(b))
        if ra != rb:
            parent[ra] = rb

    for a, b, c in faces:
        union(a, b)
        union(b, c)

    counts: dict[int, int] = {}
    for face in faces:
        root = find(int(face[0]))
        counts[root] = counts.get(root, 0) + 1
    best_root = max(counts, key=counts.get)

    keep_face_mask = np.array([find(int(f[0])) == best_root for f in faces], dtype=bool)
    kept_faces = faces[keep_face_mask]
    used_verts, inverse = np.unique(kept_faces.ravel(), return_inverse=True)
    remapped_verts = verts[used_verts]
    remapped_faces = inverse.reshape(-1, 3).astype(np.uint32)
    return remapped_verts, remapped_faces


def warp_vertices_2009c_to_nlin6(
    verts_zyx: np.ndarray,
    zoom_factors: tuple[float, float, float],
    t1_img,
    fwd_transform,
) -> np.ndarray:
    """Map continuous (z, y, x) marching-cubes coordinates to MNI152NLin6Asym RAS mm."""
    iz_scale, iy_scale, ix_scale = zoom_factors
    out = np.empty((len(verts_zyx), 3), dtype=np.float32)
    to_physical = t1_img.TransformContinuousIndexToPhysicalPoint
    transform_point = fwd_transform.TransformPoint

    for idx, (vz, vy, vx) in enumerate(verts_zyx):
        src_x = float(vx) / ix_scale
        src_y = float(vy) / iy_scale
        src_z = float(vz) / iz_scale
        lps_2009 = to_physical((src_x, src_y, src_z))
        lps_nlin6 = transform_point(lps_2009)
        # Convert ITK LPS physical mm -> NIfTI / Three.js RAS world mm.
        out[idx, 0] = -lps_nlin6[0]
        out[idx, 1] = -lps_nlin6[1]
        out[idx, 2] = lps_nlin6[2]

    return out


def write_raw_mesh(output_path: Path, positions: np.ndarray, faces: np.ndarray) -> None:
    """Write uncompressed little-endian RAWBSM01 mesh for build-glass-brain.mjs."""
    pos_f32 = np.ascontiguousarray(positions, dtype="<f4")
    idx_u32 = np.ascontiguousarray(faces, dtype="<u4")
    header = struct.pack("<8sII", b"RAWBSM01", len(pos_f32), len(idx_u32))
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("wb") as handle:
        handle.write(header)
        handle.write(pos_f32.tobytes())
        handle.write(idx_u32.tobytes())


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract gyral MNI152NLin6Asym glass-brain mesh.")
    parser.add_argument("--output", required=True, help="Output path for RAWBSM01 binary mesh.")
    args = parser.parse_args()

    sitk = load_simpleitk()
    t1_path = templateflow_input(T1W_2009C, T1W_2009C_SHA256)
    mask_path = templateflow_input(MASK_2009C, WARP_INPUTS[MASK_2009C])
    xfm_path = templateflow_input(FORWARD, WARP_INPUTS[FORWARD])

    t1_img = sitk.ReadImage(str(t1_path))
    mask_img = sitk.ReadImage(str(mask_path))
    t1_arr = sitk.GetArrayFromImage(t1_img).astype(np.float32)
    mask_arr = sitk.GetArrayFromImage(mask_img) > 0

    field_1mm = build_exterior_sealed_field(t1_arr, mask_arr)

    # Gently resample the smooth 1 mm field to 1.35 mm isotropic spacing so every
    # major gyrus/sulcus stays crisp while keeping downstream QEM fast and crisp.
    zoom_ratio = 1.0 / GRID_STEP_MM
    field_sampled = ndimage.zoom(field_1mm, zoom=zoom_ratio, order=1)
    zoom_factors = tuple(
        (field_sampled.shape[axis] - 1) / float(field_1mm.shape[axis] - 1)
        for axis in range(3)
    )

    verts_zyx, faces, _, _ = marching_cubes(field_sampled, level=0.50)
    verts_zyx, faces = keep_largest_mesh_component(verts_zyx, faces)

    fwd_transform = sitk.ReadTransform(str(xfm_path))
    positions_ras = warp_vertices_2009c_to_nlin6(
        verts_zyx,
        zoom_factors,
        t1_img,
        fwd_transform,
    )

    output_path = Path(args.output)
    write_raw_mesh(output_path, positions_ras, faces)

    mins = positions_ras.min(axis=0)
    maxs = positions_ras.max(axis=0)
    print(
        f"[extract-gyral] {len(positions_ras)} verts, {len(faces)} tris -> {output_path.name} "
        f"(X[{mins[0]:.1f},{maxs[0]:.1f}] Y[{mins[1]:.1f},{maxs[1]:.1f}] Z[{mins[2]:.1f},{maxs[2]:.1f}])"
    )


if __name__ == "__main__":
    main()
