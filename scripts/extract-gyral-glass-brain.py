#!/usr/bin/env python3
"""
Build the watertight 3-piece MNI152NLin6Asym glass-brain surface mesh strictly
aligned to `MNI152NLin6Asym` world mm:
  1. Left Cerebral Hemisphere  (FreeSurfer `fsaverage5` `lh.pial`, CBIG MIT)
  2. Right Cerebral Hemisphere (FreeSurfer `fsaverage5` `rh.pial`, CBIG MIT)
  3. Cerebellum + Brainstem    (CC0 TemplateFlow MNI152 1 mm T1w + brain mask)

Provenance:
  - Cerebral pial surfaces: `public/surface/fsaverage5-{left,right}.bin.gz`
    mapped from MNI305 (`fsaverage`) to FSL `MNI152NLin6Asym` via the canonical
    FreeSurfer `MNI305 -> MNI152` affine matrix.
  - Infratentorial shell (cerebellum + brainstem): extracted from CC0
    `tpl-MNI152NLin2009cAsym_res-01_T1w.nii.gz` + `desc-brain_mask.nii.gz`
    and nonlinearly warped into `MNI152NLin6Asym` via the official TemplateFlow
    ITK transform (`tpl-MNI152NLin2009cAsym_from-MNI152NLin6Asym_mode-image_xfm.h5`).

Every one of the 3 closed components is strictly a topological sphere
(`Euler = 2, Genus = 0`), eliminating midline zipper holes while delivering
crisp FreeSurfer gyri/sulci, an authentic interhemispheric separation, and
complete cerebellar + brainstem coverage.

Outputs a raw little-endian binary mesh (`RAWBSM01`) for verification and
deterministic `BRAINSM1` gzip encoding in `scripts/build-glass-brain.mjs`.
"""

import argparse
import gzip
import struct
import sys
from pathlib import Path

import numpy as np
from scipy import ndimage
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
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

FSAVERAGE5_LEFT = ROOT / "public" / "surface" / "fsaverage5-left.bin.gz"
FSAVERAGE5_RIGHT = ROOT / "public" / "surface" / "fsaverage5-right.bin.gz"

# Canonical FreeSurfer MNI305 (fsaverage) -> FSL MNI152NLin6Asym affine matrix.
# Reference: https://surfer.nmr.mgh.harvard.edu/fswiki/CoordinateSystems
MNI305_TO_MNI152 = np.array(
    [
        [0.9975, -0.0073, 0.0176, -0.0429],
        [0.0146, 1.0009, -0.0024, 1.5496],
        [-0.0130, -0.0093, 0.9971, 1.1840],
        [0.0, 0.0, 0.0, 1.0],
    ],
    dtype=np.float64,
)

INFRA_GRID_STEP_MM = 2.85
INFRA_ISO_LEVEL = 0.46
INFRA_TAUBIN_ITERS = 4


def load_simpleitk():
    itk_dir = ROOT / ".cache" / "itk"
    if itk_dir.is_dir() and str(itk_dir) not in sys.path:
        sys.path.insert(0, str(itk_dir))
    import SimpleITK as sitk

    return sitk


def load_brainsm1_gzip(path: Path) -> tuple[np.ndarray, np.ndarray]:
    """Decode a repository `BRAINSM1` gzipped binary surface mesh."""
    raw = gzip.decompress(path.read_bytes())
    if len(raw) < 16 or raw[:8] != b"BRAINSM1":
        raise RuntimeError(f"Invalid BRAINSM1 surface asset: {path}")
    vertex_count, face_count = struct.unpack_from("<II", raw, 8)
    pos_bytes = vertex_count * 12
    positions = (
        np.frombuffer(raw, dtype="<f4", count=vertex_count * 3, offset=16)
        .reshape(vertex_count, 3)
        .copy()
    )
    faces = (
        np.frombuffer(raw, dtype="<u4", count=face_count * 3, offset=16 + pos_bytes)
        .reshape(face_count, 3)
        .copy()
    )
    return positions, faces


def apply_affine(positions: np.ndarray, matrix: np.ndarray) -> np.ndarray:
    """Apply a 4x4 affine transform to an (N, 3) point array."""
    homogeneous = np.concatenate(
        [positions.astype(np.float64), np.ones((len(positions), 1), dtype=np.float64)],
        axis=1,
    )
    return (homogeneous @ matrix.T)[:, :3].astype(np.float32)


def compute_signed_volume(verts: np.ndarray, faces: np.ndarray) -> float:
    """Return signed enclosed volume (positive indicates outward right-handed winding)."""
    v0 = verts[faces[:, 0]]
    v1 = verts[faces[:, 1]]
    v2 = verts[faces[:, 2]]
    return float(np.sum(np.einsum("ij,ij->i", v0, np.cross(v1, v2))) / 6.0)


def compute_component_eulers(verts: np.ndarray, faces: np.ndarray) -> list[tuple[int, int, int]]:
    """Return [(vertex_count, face_count, euler)] for every connected component."""
    num_verts = len(verts)
    rows = np.concatenate([faces[:, 0], faces[:, 1], faces[:, 2]])
    cols = np.concatenate([faces[:, 1], faces[:, 2], faces[:, 0]])
    adjacency = csr_matrix(
        (np.ones(len(rows), dtype=np.int8), (rows, cols)),
        shape=(num_verts, num_verts),
    )
    num_components, labels = connected_components(adjacency, directed=False)
    results: list[tuple[int, int, int]] = []
    for cid in range(num_components):
        comp_faces = faces[labels[faces[:, 0]] == cid]
        if len(comp_faces) == 0:
            continue
        used_verts, inverse = np.unique(comp_faces.ravel(), return_inverse=True)
        remapped = inverse.reshape(-1, 3)
        edges = np.concatenate(
            [remapped[:, [0, 1]], remapped[:, [1, 2]], remapped[:, [2, 0]]],
            axis=0,
        )
        lo = np.minimum(edges[:, 0], edges[:, 1]).astype(np.int64)
        hi = np.maximum(edges[:, 0], edges[:, 1]).astype(np.int64)
        unique_edges = len(np.unique(lo * 10_000_000 + hi))
        euler = len(used_verts) - unique_edges + len(remapped)
        results.append((len(used_verts), len(remapped), euler))
    return results


def keep_largest_mesh_component(
    verts: np.ndarray,
    faces: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Keep only the largest connected surface component."""
    num_verts = len(verts)
    rows = np.concatenate([faces[:, 0], faces[:, 1], faces[:, 2]])
    cols = np.concatenate([faces[:, 1], faces[:, 2], faces[:, 0]])
    adjacency = csr_matrix(
        (np.ones(len(rows), dtype=np.int8), (rows, cols)),
        shape=(num_verts, num_verts),
    )
    _, labels = connected_components(adjacency, directed=False)
    best_label = int(np.argmax(np.bincount(labels)))
    kept_faces = faces[labels[faces[:, 0]] == best_label]
    used_verts, inverse = np.unique(kept_faces.ravel(), return_inverse=True)
    return verts[used_verts].astype(np.float32), inverse.reshape(-1, 3).astype(np.uint32)


def smooth_vertex_positions(
    verts: np.ndarray,
    faces: np.ndarray,
    lam: float,
) -> np.ndarray:
    """Apply one umbrella Laplacian smoothing step to mesh vertex coordinates."""
    num_verts = len(verts)
    src = np.concatenate(
        [faces[:, 0], faces[:, 1], faces[:, 2], faces[:, 1], faces[:, 2], faces[:, 0]]
    )
    dst = np.concatenate(
        [faces[:, 1], faces[:, 2], faces[:, 0], faces[:, 0], faces[:, 1], faces[:, 2]]
    )
    degrees = np.maximum(np.bincount(src, minlength=num_verts).astype(np.float32), 1.0)
    accum = np.zeros_like(verts)
    np.add.at(accum, src, verts[dst])
    return (1.0 - lam) * verts + lam * (accum / degrees[:, None])


def taubin_smooth_mesh(
    verts: np.ndarray,
    faces: np.ndarray,
    iters: int = 4,
    lam: float = 0.45,
    mu: float = -0.47,
) -> np.ndarray:
    """Apply non-shrinking Taubin smoothing to keep infratentorial contours silky."""
    current = verts.copy()
    for _ in range(iters):
        current = smooth_vertex_positions(current, faces, lam)
        current = smooth_vertex_positions(current, faces, mu)
    return current


def extract_infratentorial_shell(
    t1_img,
    mask_img,
    fwd_transform,
) -> tuple[np.ndarray, np.ndarray]:
    """Extract a watertight Genus-0 MNI152NLin6Asym cerebellum + brainstem shell."""
    t1_arr = sitk_array(t1_img, np.float32)
    mask_arr = sitk_array(mask_img, bool)

    solid_mask = ndimage.binary_fill_holes(mask_arr)
    labeled, num_components = ndimage.label(solid_mask)
    if num_components < 1:
        raise RuntimeError("No foreground component found in MNI152 brain mask.")
    sizes = ndimage.sum(solid_mask, labeled, range(1, num_components + 1))
    solid_mask = labeled == (int(np.argmax(sizes)) + 1)

    x0, y0, z0 = (int(v) for v in t1_img.TransformPhysicalPointToIndex((0.0, 0.0, 0.0)))
    zz, yy, xx = np.mgrid[0 : t1_arr.shape[0], 0 : t1_arr.shape[1], 0 : t1_arr.shape[2]]
    x_mm = (xx - x0).astype(np.float32)
    y_mm = (yy - y0).astype(np.float32)
    z_mm = (zz - z0).astype(np.float32)

    # Posterior fossa below the sloping tentorium cerebelli + central pons/medulla.
    # Anterior brainstem bound tapers posteriorly as z drops so anterior temporal
    # pole / optic chiasm never leak into the infratentorial piece.
    z_tentorium = (
        0.0
        - 0.18 * np.maximum(0.0, (-y_mm) - 42.0)
        - 0.24 * np.maximum(0.0, np.abs(x_mm) - 16.0)
    )
    cerebellum_zone = (
        (y_mm <= -23.0)
        & (y_mm >= -98.0)
        & (np.abs(x_mm) <= 57.0)
        & (z_mm <= z_tentorium)
    )
    y_stem_anterior = -13.5 - 0.22 * np.maximum(0.0, -24.0 - z_mm)
    brainstem_zone = (
        (np.abs(x_mm) <= 15.5)
        & (y_mm <= y_stem_anterior)
        & (y_mm >= -48.0)
        & (z_mm <= 2.0)
        & (z_mm >= -72.0)
    )

    infra_mask = ndimage.binary_fill_holes(solid_mask & (cerebellum_zone | brainstem_zone))
    infra_labeled, infra_count = ndimage.label(infra_mask)
    if infra_count < 1:
        raise RuntimeError("Empty infratentorial mask when extracting cerebellum/brainstem.")
    infra_sizes = ndimage.sum(infra_mask, infra_labeled, range(1, infra_count + 1))
    infra_mask = infra_labeled == (int(np.argmax(infra_sizes)) + 1)

    mask_smooth = ndimage.gaussian_filter(infra_mask.astype(np.float32), sigma=1.65)
    t1_norm = np.clip((t1_arr - 3000.0) / (6000.0 - 3000.0), 0.0, 1.0)
    t1_smooth = ndimage.gaussian_filter((t1_norm * infra_mask).astype(np.float32), sigma=1.35)
    field = (0.62 * mask_smooth + 0.38 * t1_smooth).astype(np.float32)

    sampled = ndimage.zoom(field, zoom=1.0 / INFRA_GRID_STEP_MM, order=1)
    zoom_factors = np.array(
        [(sampled.shape[axis] - 1) / float(field.shape[axis] - 1) for axis in range(3)],
        dtype=np.float32,
    )
    verts_zyx, faces, _, _ = marching_cubes(sampled, level=INFRA_ISO_LEVEL)
    verts_zyx, faces = keep_largest_mesh_component(verts_zyx, faces)
    verts_1mm = verts_zyx / zoom_factors[None, :]
    verts_1mm = taubin_smooth_mesh(verts_1mm, faces, iters=INFRA_TAUBIN_ITERS)

    positions_ras = np.empty((len(verts_1mm), 3), dtype=np.float32)
    to_physical = t1_img.TransformContinuousIndexToPhysicalPoint
    transform_point = fwd_transform.TransformPoint
    for idx, (vz, vy, vx) in enumerate(verts_1mm):
        lps_nlin6 = transform_point(to_physical((float(vx), float(vy), float(vz))))
        positions_ras[idx, 0] = -lps_nlin6[0]
        positions_ras[idx, 1] = -lps_nlin6[1]
        positions_ras[idx, 2] = lps_nlin6[2]

    if compute_signed_volume(positions_ras, faces) < 0:
        faces = faces[:, [0, 2, 1]].copy()
    return positions_ras, faces


def sitk_array(image, dtype):
    sitk = load_simpleitk()
    arr = sitk.GetArrayFromImage(image)
    return (arr > 0) if dtype is bool else arr.astype(dtype)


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
    parser = argparse.ArgumentParser(
        description="Build 3-piece MNI152NLin6Asym glass-brain mesh (L/R Pial + Cerebellum/Brainstem)."
    )
    parser.add_argument("--output", required=True, help="Output path for RAWBSM01 binary mesh.")
    args = parser.parse_args()

    # 1. Load FreeSurfer fsaverage5 pial hemispheres and align MNI305 -> MNI152NLin6Asym.
    lh_raw, lh_faces = load_brainsm1_gzip(FSAVERAGE5_LEFT)
    rh_raw, rh_faces = load_brainsm1_gzip(FSAVERAGE5_RIGHT)
    lh_ras = apply_affine(lh_raw, MNI305_TO_MNI152)
    rh_ras = apply_affine(rh_raw, MNI305_TO_MNI152)
    if compute_signed_volume(lh_ras, lh_faces) < 0:
        lh_faces = lh_faces[:, [0, 2, 1]].copy()
    if compute_signed_volume(rh_ras, rh_faces) < 0:
        rh_faces = rh_faces[:, [0, 2, 1]].copy()

    # 2. Extract CC0 TemplateFlow MNI152 cerebellum + brainstem piece.
    sitk = load_simpleitk()
    t1_path = templateflow_input(T1W_2009C, T1W_2009C_SHA256)
    mask_path = templateflow_input(MASK_2009C, WARP_INPUTS[MASK_2009C])
    xfm_path = templateflow_input(FORWARD, WARP_INPUTS[FORWARD])

    t1_img = sitk.ReadImage(str(t1_path))
    mask_img = sitk.ReadImage(str(mask_path))
    fwd_transform = sitk.ReadTransform(str(xfm_path))
    cb_ras, cb_faces = extract_infratentorial_shell(t1_img, mask_img, fwd_transform)

    # 3. Combine the 3 independent Genus-0 shells into one BRAINSM1-ready mesh.
    rh_offset = len(lh_ras)
    cb_offset = rh_offset + len(rh_ras)
    positions_ras = np.vstack([lh_ras, rh_ras, cb_ras]).astype(np.float32)
    faces = np.vstack([lh_faces, rh_faces + rh_offset, cb_faces + cb_offset]).astype(np.uint32)

    components = compute_component_eulers(positions_ras, faces)
    if len(components) != 3 or any(euler != 2 for _, _, euler in components):
        raise RuntimeError(
            f"Expected 3 Genus-0 components (Euler=2 each), got: {components}"
        )

    output_path = Path(args.output)
    write_raw_mesh(output_path, positions_ras, faces)

    mins = positions_ras.min(axis=0)
    maxs = positions_ras.max(axis=0)
    print(
        f"[extract-gyral] 3-piece Pial+Cerebellum: {len(positions_ras)} verts, {len(faces)} tris, "
        f"components={components} -> {output_path.name} "
        f"(X[{mins[0]:.1f},{maxs[0]:.1f}] Y[{mins[1]:.1f},{maxs[1]:.1f}] Z[{mins[2]:.1f},{maxs[2]:.1f}])"
    )


if __name__ == "__main__":
    main()
