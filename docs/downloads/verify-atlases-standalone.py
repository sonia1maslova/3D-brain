#!/usr/bin/env python3
"""Compare same-grid 3D NIfTI-1 files with Python 3.9+ and no external packages.

Usage: python verify-atlases-standalone.py official.nii.gz built.nii.gz --coord -26 -20 -16
Labels must use the same numbering. This tool does not warp, filter or remap either input.
A coordinate is in RAS millimetres and requires an active sform on both images.
"""
import argparse
import gzip
import hashlib
import math
import struct
from pathlib import Path

FORMATS = {
    2: "B", 4: "h", 8: "i", 16: "f", 64: "d", 256: "b",
    512: "H", 768: "I", 1024: "q", 1280: "Q",
}


class Image:
    def __init__(self, path):
        payload = path.read_bytes()
        self.digest = hashlib.sha256(payload).hexdigest()
        self.raw = gzip.decompress(payload) if payload.startswith(b"\x1f\x8b") else payload
        endian = "<" if self.raw[:4] == struct.pack("<I", 348) else ">"

        def unpack(layout, offset):
            return struct.unpack_from(endian + layout, self.raw, offset)

        if unpack("i", 0)[0] != 348 or self.raw[344:348] != b"n+1\x00":
            raise ValueError(f"{path}: expected a single-file NIfTI-1 volume")
        rank, *sizes = unpack("8h", 40)
        self.dims = tuple(sizes[:3])
        if rank not in range(3, 8) or min(self.dims) <= 0 or any(n != 1 for n in sizes[3:rank]):
            raise ValueError(f"{path}: expected one 3D volume")
        datatype, bits = unpack("hh", 70)
        if datatype not in FORMATS:
            raise ValueError(f"{path}: unsupported scalar type {datatype}")
        self.scalar = struct.Struct(endian + FORMATS[datatype])
        offset, slope, intercept = unpack("fff", 108)
        if not offset.is_integer() or offset < 352 or self.scalar.size * 8 != bits:
            raise ValueError(f"{path}: invalid offset or bit depth")
        self.offset = int(offset)
        self.end = self.offset + math.prod(self.dims) * self.scalar.size
        if self.end > len(self.raw):
            raise ValueError(f"{path}: truncated voxel payload")
        self.slope = slope or 1.0
        self.intercept = intercept if slope else 0.0
        if not all(map(math.isfinite, (self.slope, self.intercept))):
            raise ValueError(f"{path}: invalid intensity scaling")
        self.sform = unpack("h", 254)[0]
        self.units = self.raw[123] & 7
        self.matrix = [unpack("4f", 280 + 16 * row) for row in range(3)]
        if not all(math.isfinite(value) for row in self.matrix for value in row):
            raise ValueError(f"{path}: invalid sform entries")

    def value(self, raw):
        if self.slope == 1 and self.intercept == 0:
            return raw
        return raw * self.slope + self.intercept

    def values(self):
        block = memoryview(self.raw)[self.offset:self.end]
        for (raw,) in self.scalar.iter_unpack(block):
            yield self.value(raw)

    def sample(self, coord):
        if not self.sform or self.units != 2:
            raise ValueError("Spot checks require an active sform with millimetre units")
        # Solve A * ijk = xyz - translation with partial pivoting.
        rows = [list(row[:3]) + [position - row[3]] for position, row in zip(coord, self.matrix)]
        for col in range(3):
            pivot = max(range(col, 3), key=lambda index: abs(rows[index][col]))
            rows[col], rows[pivot] = rows[pivot], rows[col]
            divisor = rows[col][col]
            if abs(divisor) < 1e-12:
                raise ValueError("Singular sform")
            rows[col] = [value / divisor for value in rows[col]]
            for index in range(3):
                if index != col:
                    factor = rows[index][col]
                    rows[index] = [a - factor * b for a, b in zip(rows[index], rows[col])]
        voxel = tuple(math.floor(row[3] + 0.5) for row in rows)
        if any(index < 0 or index >= size for index, size in zip(voxel, self.dims)):
            return voxel, "outside"
        i, j, k = voxel
        linear = i + self.dims[0] * (j + self.dims[1] * k)
        raw = self.scalar.unpack_from(self.raw, self.offset + self.scalar.size * linear)[0]
        return voxel, self.value(raw)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("official", type=Path)
    parser.add_argument("built", type=Path)
    parser.add_argument("--coord", type=float, nargs=3, metavar=("X", "Y", "Z"))
    args = parser.parse_args()
    try:
        first = Image(args.official)
        second = Image(args.built)
        for label, image in [("official", first), ("3D_brain", second)]:
            print(label, "SHA-256", image.digest)
            print(label, "dimensions", image.dims, "sform_code", image.sform)
            if args.coord:
                print(label, "RAS mm", args.coord, "voxel and label", image.sample(args.coord))
        delta = max(abs(a - b) for left, right in zip(first.matrix, second.matrix)
                    for a, b in zip(left, right))
        print("Max absolute sform difference", delta)
        if not first.sform or not second.sform or first.units != second.units:
            print("Warning: inactive sform or differing units. Spatial equivalence is unverified.")
        if first.dims != second.dims:
            parser.error("Different dimensions. Align the grids before comparing voxels.")
        count = math.prod(first.dims)
        differences = 0
        nonzero_first = 0
        nonzero_second = 0
        for left, right in zip(first.values(), second.values()):
            nonzero_first += left != 0
            nonzero_second += right != 0
            differences += left != right
        print("Non-zero voxels (official, 3D_brain)", nonzero_first, nonzero_second)
        print("Diff voxels", differences, "/", count)
        print(f"Exact voxel agreement {100 * (count - differences) / count:.3f}%")
        return int(bool(differences or delta or first.units != second.units))
    except (ValueError, OSError, struct.error, EOFError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    raise SystemExit(main())
