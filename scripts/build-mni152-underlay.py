#!/usr/bin/env python3
"""
Build a compact, deterministic 1.5 mm isotropic MNI152NLin6Asym T1w full-head
uint8 NIfTI-1 structural underlay (`public/underlay/mni152-t1w-1.5mm.nii.gz`)
for 3-plane orthogonal MRI slice inspection.

Provenance (CC0 1.0 Public Domain via TemplateFlow):
  - `tpl-MNI152NLin6Asym_res-01_T1w.nii.gz`
"""

import gzip
import hashlib
import io
import struct
import sys
from pathlib import Path

import numpy as np
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
SRC_T1W = (
    ROOT
    / ".cache"
    / "raw_atlases"
    / "templateflow"
    / "tpl-MNI152NLin6Asym_res-01_T1w.nii.gz"
)
OUT_PATH = ROOT / "public" / "underlay" / "mni152-t1w-1.5mm.nii.gz"

TARGET_SPACING_MM = 1.5
AIR_CUTOFF_FRAC = 0.025
GAMMA = 0.92


def read_nifti_ras_volume(path: Path) -> tuple[np.ndarray, np.ndarray]:
    """Read a gzipped NIfTI-1 volume into (data[x, y, z], 4x4 RAS affine)."""
    with gzip.open(path, "rb") as handle:
        raw = handle.read()
    dims = struct.unpack("<8h", raw[40:56])[1:4]
    datatype = struct.unpack("<h", raw[70:72])[0]
    vox_offset = int(struct.unpack("<f", raw[108:112])[0])
    scl_slope, scl_inter = struct.unpack("<2f", raw[112:120])
    srow_x = struct.unpack("<4f", raw[280:296])
    srow_y = struct.unpack("<4f", raw[296:312])
    srow_z = struct.unpack("<4f", raw[312:328])
    affine = np.array([srow_x, srow_y, srow_z, (0.0, 0.0, 0.0, 1.0)], dtype=np.float64)

    dtype_map = {
        2: "<u1",
        4: "<i2",
        8: "<i4",
        16: "<f4",
        64: "<f8",
        256: "<i1",
        512: "<u2",
    }
    if datatype not in dtype_map:
        raise RuntimeError(f"Unsupported NIfTI datatype {datatype} in {path}")
    count = int(dims[0]) * int(dims[1]) * int(dims[2])
    flat = np.frombuffer(raw, dtype=dtype_map[datatype], count=count, offset=vox_offset)
    data = flat.reshape(dims, order="F").astype(np.float32)
    if np.isfinite(scl_slope) and scl_slope != 0.0:
        data = data * scl_slope + (scl_inter if np.isfinite(scl_inter) else 0.0)
    return data, affine


def resample_isotropic_ras(
    data: np.ndarray,
    affine: np.ndarray,
    spacing_mm: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Resample an axis-aligned 1 mm RAS volume to isotropic spacing_mm with exact affine."""
    nx, ny, nz = data.shape
    sx, sy, sz = affine[0, 0], affine[1, 1], affine[2, 2]
    ox, oy, oz = affine[0, 3], affine[1, 3], affine[2, 3]
    if abs(sx - 1.0) > 1e-4 or abs(sy - 1.0) > 1e-4 or abs(sz - 1.0) > 1e-4:
        raise RuntimeError(f"Expected 1 mm RAS affine, got diag ({sx}, {sy}, {sz})")

    # Build a crisp world-space grid spanning the exact head extent at spacing_mm.
    x_world = np.arange(ox + 0.25, ox + (nx - 1) - 0.25 + 1e-6, spacing_mm, dtype=np.float64)
    y_world = np.arange(oy + 0.25, oy + (ny - 1) - 0.25 + 1e-6, spacing_mm, dtype=np.float64)
    z_world = np.arange(oz + 0.25, oz + (nz - 1) - 0.25 + 1e-6, spacing_mm, dtype=np.float64)

    # Anti-alias gently before downsampling from 1.0 mm to 1.5 mm.
    prefiltered = ndimage.gaussian_filter(data, sigma=0.45)

    gx, gy, gz = np.meshgrid(x_world - ox, y_world - oy, z_world - oz, indexing="ij")
    coords = np.stack([gx, gy, gz], axis=0)
    resampled = ndimage.map_coordinates(prefiltered, coords, order=1, mode="constant", cval=0.0)

    out_affine = np.array(
        [
            [spacing_mm, 0.0, 0.0, float(x_world[0])],
            [0.0, spacing_mm, 0.0, float(y_world[0])],
            [0.0, 0.0, spacing_mm, float(z_world[0])],
            [0.0, 0.0, 0.0, 1.0],
        ],
        dtype=np.float64,
    )
    return resampled.astype(np.float32), out_affine


def quantize_clinical_t1w(volume: np.ndarray) -> np.ndarray:
    """Window and quantize T1w volume into crisp uint8 [0..255] with clean zeroed air."""
    nonzero = volume[volume > 0]
    p992 = float(np.percentile(nonzero, 99.2))
    low = p992 * AIR_CUTOFF_FRAC
    norm = np.clip((volume - low) / max(p992 - low, 1e-5), 0.0, 1.0)
    # Suppress tiny background air noise outside the scalp cleanly to pure black.
    air_mask = volume < low
    enhanced = np.power(norm, GAMMA)
    quantized = np.clip(np.round(enhanced * 255.0), 0, 255).astype(np.uint8)
    quantized[air_mask] = 0
    quantized[quantized < 4] = 0
    return quantized


def encode_nifti1_uint8_gz(data_xyz: np.ndarray, affine: np.ndarray) -> bytes:
    """Serialize uint8 [x, y, z] volume + RAS sform into deterministic gzipped NIfTI-1."""
    nx, ny, nz = data_xyz.shape
    header = bytearray(352)
    struct.pack_into("<i", header, 0, 348)
    struct.pack_into("<8h", header, 40, 3, nx, ny, nz, 1, 1, 1, 1)
    struct.pack_into("<2h", header, 70, 2, 8)  # datatype=DT_UINT8 (2), bitpix=8
    sx, sy, sz = float(affine[0, 0]), float(affine[1, 1]), float(affine[2, 2])
    struct.pack_into("<8f", header, 76, 1.0, sx, sy, sz, 0.0, 0.0, 0.0, 0.0)
    struct.pack_into("<f", header, 108, 352.0)  # vox_offset
    struct.pack_into("<2f", header, 112, 1.0, 0.0)  # scl_slope, scl_inter
    struct.pack_into("<b", header, 123, 2)  # xyzt_units = NIFTI_UNITS_MM (2)
    descrip = b"MNI152NLin6Asym 1.5mm T1w uint8 underlay (TemplateFlow CC0)"
    header[148 : 148 + len(descrip)] = descrip
    struct.pack_into("<2h", header, 252, 0, 4)  # qform_code=0, sform_code=4 (MNI_152)
    struct.pack_into("<4f", header, 280, *(float(v) for v in affine[0]))
    struct.pack_into("<4f", header, 296, *(float(v) for v in affine[1]))
    struct.pack_into("<4f", header, 312, *(float(v) for v in affine[2]))
    header[344:348] = b"n+1\x00"

    payload = bytes(header) + np.asfortranarray(data_xyz, dtype=np.uint8).tobytes(order="F")
    buf = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=buf, compresslevel=9, mtime=0) as gz:
        gz.write(payload)
    out = bytearray(buf.getvalue())
    out[9] = 3  # Unix OS byte for reproducible output across platforms
    return bytes(out)


def main() -> None:
    if not SRC_T1W.is_file():
        raise FileNotFoundError(f"Missing cached TemplateFlow T1w volume: {SRC_T1W}")
    data, affine = read_nifti_ras_volume(SRC_T1W)
    resampled, out_affine = resample_isotropic_ras(data, affine, TARGET_SPACING_MM)
    quantized = quantize_clinical_t1w(resampled)
    gz_bytes = encode_nifti1_uint8_gz(quantized, out_affine)

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_bytes(gz_bytes)
    digest = hashlib.sha256(gz_bytes).hexdigest()
    nx, ny, nz = quantized.shape
    mins = out_affine[:3, 3]
    maxs = mins + np.array([nx - 1, ny - 1, nz - 1]) * TARGET_SPACING_MM
    print(
        f"[t1w-underlay] shape=({nx},{ny},{nz}), {len(gz_bytes)} bytes "
        f"({len(gz_bytes) / 1024:.1f} KB), sha256={digest[:12]}"
    )
    print(
        f"[t1w-underlay] bounds mm: X[{mins[0]:.2f}, {maxs[0]:.2f}] "
        f"Y[{mins[1]:.2f}, {maxs[1]:.2f}] Z[{mins[2]:.2f}, {maxs[2]:.2f}]"
    )


if __name__ == "__main__":
    main()
