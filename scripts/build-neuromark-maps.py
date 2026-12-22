#!/usr/bin/env python3
"""Add the 105 NeuroMark_fMRI_2.2 components to the reference map assets.

Usage: python scripts/build-neuromark-maps.py <Neuromark_fMRI_2.2_modelorder-multi.nii>

The template ships with GIFT (https://github.com/trendscenter/gift) and is not stored
in this repository. Run this after build-reference-maps.py, which rewrites the same
files without NeuroMark. Re-running replaces earlier NeuroMark entries.

Components are z-scored and overlap in space, so each one stays a separate map and no
winner-take-all labels are made. A parcel's score is the mean z over its voxel centres
inside the template mask, sampled trilinearly. Weights outside the mask are dropped and
the rest renormalised, so the zero background does not dilute edge parcels.
"""
from __future__ import annotations

import hashlib
import json
import sys
from itertools import product
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy.sparse import coo_matrix

PUBLIC = Path(__file__).resolve().parents[1] / "public"
OUT_DIR = PUBLIC / "multimodal"
CATALOG = OUT_DIR / "reference-maps-catalog.json"
LICENSES = OUT_DIR / "LICENSES.txt"
TEMPLATE_SHA256 = "4b12cfe58c3a0eac38a0b1e0a744df259b07a3803570c484216c5c3df4655353"
ECOSYSTEM = "neuromark"
MIN_MASK_WEIGHT = 0.5  # a voxel centre counts if at least half its weight is in the mask
MIN_COVERAGE = 0.5     # a parcel is reported if at least half its voxels count

# Code, component count, names. Order and counts follow the label file shipped with GIFT.
SUBDOMAINS = [
    ("CB", 13, "小脑", "Cerebellar"),
    ("VI-OT", 6, "视觉 · 枕颞", "Visual · Occipitotemporal"),
    ("VI-OC", 6, "视觉 · 枕叶", "Visual · Occipital"),
    ("PL", 11, "旁边缘", "Paralimbic"),
    ("SC-EH", 3, "皮层下 · 扩展海马", "Subcortical · Extended hippocampal"),
    ("SC-ET", 6, "皮层下 · 扩展丘脑", "Subcortical · Extended thalamic"),
    ("SC-BG", 9, "皮层下 · 基底节", "Subcortical · Basal ganglia"),
    ("SM", 14, "感觉运动", "Sensorimotor"),
    ("HC-IT", 7, "高级认知 · 岛颞", "Higher cognition · Insular-temporal"),
    ("HC-TP", 5, "高级认知 · 颞顶", "Higher cognition · Temporoparietal"),
    ("HC-FR", 10, "高级认知 · 额叶", "Higher cognition · Frontal"),
    ("TN-CE", 3, "三重网络 · 中央执行", "Triple network · Central executive"),
    ("TN-DM", 8, "三重网络 · 默认模式", "Triple network · Default mode"),
    ("TN-SA", 4, "三重网络 · 突显", "Triple network · Salience"),
]

LICENSE_HEADING = "4. NeuroMark_fMRI_2.2 multi-scale ICN template"
LICENSE_TEXT = f"""
{LICENSE_HEADING}
   - Template: Iraji et al. (2023) Human Brain Mapping (doi:10.1002/hbm.26472); TReNDS Center, distributed with GIFT
     (https://github.com/trendscenter/gift).
   - Domain and subdomain labels: Jensen et al. (2026) Human Brain Mapping 47(17):e70695 (doi:10.1002/hbm.70695).
   - Terms: the GIFT repository states no overall licence for the template (checked 2026-12-22).
     Both papers are published under CC BY-NC-ND 4.0.
   - Processing: only parcel-mean z scores are included here. The voxelwise template is not redistributed.
"""


def load_template(path: Path) -> dict:
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != TEMPLATE_SHA256:
        raise SystemExit(f"Unexpected template: {path}\n  sha256 {digest}")
    image = nib.load(path)
    data = image.get_fdata(dtype=np.float32)
    mask = (data != 0).any(axis=3)
    peaks = []
    for component in range(data.shape[3]):
        ijk = np.unravel_index(np.argmax(data[..., component]), mask.shape)
        peaks.append([int(round(x)) for x in nib.affines.apply_affine(image.affine, ijk)])
    return {"data": data, "mask": mask, "affine": image.affine, "peaks": peaks}


def load_atlas(atlas_id: str) -> tuple[np.ndarray, np.ndarray]:
    """Return labels and affine, giving earlier layers priority like build-reference-maps.py."""
    if atlas_id == "schaefer100":
        files = [(PUBLIC / "demo" / "Schaefer100_2mm.nii.gz", None)]
    else:
        folder = PUBLIC / "atlases" / atlas_id
        layers = json.loads((folder / "atlas.json").read_text(encoding="utf8"))["layers"]
        files = [(folder / layer["file"], layer.get("label_ids")) for layer in layers]
    combined = affine = None
    for path, label_ids in files:
        image = nib.load(path)
        labels = np.rint(image.get_fdata()).astype(np.int32)
        if combined is None:
            combined, affine = np.zeros_like(labels), image.affine
        elif labels.shape != combined.shape or not np.allclose(image.affine, affine):
            raise ValueError(f"{atlas_id}: layers are on different grids")
        wanted = np.isin(labels, label_ids) if label_ids else labels > 0
        combined = np.where(wanted & (combined == 0), labels, combined)
    return combined, affine


def parcel_scores(labels: np.ndarray, affine: np.ndarray, template: dict) -> tuple[np.ndarray, np.ndarray]:
    """Return the covered parcel IDs and their (parcel, component) mean z scores."""
    mask = template["mask"]
    voxels = np.argwhere(labels > 0)
    ids, parcel = np.unique(labels[labels > 0], return_inverse=True)
    to_template = np.linalg.inv(template["affine"]) @ affine
    position = nib.affines.apply_affine(to_template, voxels)
    base = np.floor(position).astype(np.int64)
    offset = position - base

    corners, weights = [], []
    for step in product((0, 1), repeat=3):
        corner = base + step
        weight = np.prod(np.where(step, offset, 1 - offset), axis=1)
        inside = ((corner >= 0) & (corner < mask.shape)).all(axis=1)
        flat = np.ravel_multi_index(np.where(inside[:, None], corner, 0).T, mask.shape)
        corners.append(flat)
        weights.append(np.where(inside & mask.ravel()[flat], weight, 0.0))
    total = np.sum(weights, axis=0)
    covered = total >= MIN_MASK_WEIGHT

    size = np.bincount(parcel, minlength=len(ids))
    used = np.bincount(parcel[covered], minlength=len(ids))
    keep = used >= MIN_COVERAGE * size
    rows = np.concatenate([parcel[covered]] * len(corners))
    columns = np.concatenate([flat[covered] for flat in corners])
    values = np.concatenate([weight[covered] / total[covered] for weight in weights])
    operator = coo_matrix((values, (rows, columns)), shape=(len(ids), mask.size)).tocsr()
    sums = operator @ template["data"].reshape(mask.size, -1).astype(np.float64)
    return ids[keep], sums[keep] / used[keep, None]


def catalog_entries(peaks: list[list[int]]) -> list[dict]:
    entries = []
    for code, count, name_zh, name_en in SUBDOMAINS:
        for _ in range(count):
            number = len(entries) + 1
            peak = ", ".join(str(value) for value in peaks[number - 1])
            entries.append({
                "id": f"nm22_ic{number:03d}",
                "category": ECOSYSTEM,
                "ecosystem": ECOSYSTEM,
                "component": number,
                "subdomain": code,
                "nameZh": f"IC {number} · {name_zh}",
                "nameEn": f"IC {number} · {name_en}",
                "tracer": f"NeuroMark 2.2 · {code} · MNI ({peak})",
                "unit": "z",
                "scale": "diverging",
                "nativeSpace": "MNI152 3mm",
                "corticalOnly": False,
                "subcorticalOnly": False,
                "nativeAtlasOnly": None,
                "citation": "Iraji et al. (2023) Hum Brain Mapp",
                "doi": "10.1002/hbm.26472",
                "noteZh": "ICA 成分的脑区平均 z 值，不是概率。各成分可以重叠，所列坐标为峰值。"
                          "分区标签：Jensen et al. (2026)，doi:10.1002/hbm.70695。",
                "noteEn": "Parcel-mean z of an ICA component, not a probability. Components overlap; "
                          "the coordinate is the peak. Labels: Jensen et al. (2026), doi:10.1002/hbm.70695.",
            })
    if len(entries) != len(peaks):
        raise ValueError(f"{len(entries)} labels for {len(peaks)} components")
    return entries


def merge_atlas(atlas_id: str, entry: dict, components: list[dict], template: dict) -> dict:
    path = OUT_DIR / entry["file"]
    payload = json.loads(path.read_text(encoding="utf8"))
    ids, scores = parcel_scores(*load_atlas(atlas_id), template)
    ours = {
        item["id"]: {str(rid): round(float(value), 3) for rid, value in zip(ids, scores[:, column])}
        for column, item in enumerate(components)
    }
    maps = {**{key: value for key, value in payload["maps"].items() if key not in ours}, **ours}
    raw = (json.dumps({**payload, "maps": maps}, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf8")
    path.write_bytes(raw)
    print(f"  {atlas_id}: {len(ids)} parcels, {len(maps)} maps, {len(raw) / 1024:.0f} KiB")
    return {**entry, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(), "mapCount": len(maps)}


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    template = load_template(Path(sys.argv[1]))
    components = catalog_entries(template["peaks"])
    catalog = json.loads(CATALOG.read_text(encoding="utf8"))
    atlases = {
        atlas_id: merge_atlas(atlas_id, entry, components, template)
        for atlas_id, entry in catalog["atlases"].items()
    }
    merged = {
        **catalog,
        "categories": [item for item in catalog["categories"] if item["id"] != ECOSYSTEM]
        + [{"id": ECOSYSTEM, "nameZh": "NeuroMark 2.2", "nameEn": "NeuroMark 2.2"}],
        "maps": [item for item in catalog["maps"] if item["ecosystem"] != ECOSYSTEM] + components,
        "atlases": atlases,
    }
    CATALOG.write_bytes((json.dumps(merged, ensure_ascii=False, indent=2) + "\n").encode("utf8"))
    notes = LICENSES.read_text(encoding="utf8").split("\n" + LICENSE_HEADING)[0]
    LICENSES.write_text(notes + LICENSE_TEXT, encoding="utf8", newline="\r\n")


if __name__ == "__main__":
    main()
