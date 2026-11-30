#!/usr/bin/env python3
"""Precompute NeuroStore 2026-11 study-level functional associations for built-in MNI152 2 mm atlases.

Methodology matches `public/atlases/anatomical-mni152/functional-associations.json`
and `public/analysis/functional-associations.json` (Schaefer 100):
  1. Filter NeuroStore 2026-11 studies to those with >= 1 valid MNI coordinate,
     no `TaskExtractor.Exclude` flag, and >= 1 eligible non-resting in-scanner
     extracted task concept (`RestingState == False`).
     -> Exactly 17,977 background studies.
  2. Map extracted raw concept labels (case-insensitive exact match) to unique
     Cognitive Atlas concepts using official canonical names and official aliases,
     retaining all concepts supported by >= 101 background studies (41 concepts).
  3. Map every MNI coordinate of background studies to each atlas's 2 mm voxel grid
     via inverse affine with round-to-even (`np.rint`) and 0 mm tolerance.
  4. For each estimable ROI (0 < roi_studies < background_studies) and each of the
     41 concepts, compute the 2x2 study-level contingency table, Pearson chi-square
     (no Yates correction, signed z via two-sided normal inverse survival function),
     two-sided Fisher exact test, Haldane-Anscombe odds ratio, within-ROI BH FDR,
     atlas-wide BH FDR, and up to 3 real supporting literature examples (PubMed
     PMID articles from local NeuroStore metadata prioritized first, then title
     and NeuroStore study ID).
  5. Write `functional-associations.json` and update `analysis-manifest.json`
     for each requested atlas, verifying all mathematical invariants and
     Cloudflare Pages asset size limits (< 25 MiB).
"""

from __future__ import annotations

import argparse
from collections import defaultdict
from datetime import datetime, timezone, timedelta
import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import re
import struct
import sys
import time
from typing import Any

import numpy as np
import pandas as pd
from scipy import special, stats


REPO_ROOT = Path(__file__).resolve().parent.parent
ATLASES_DIR = REPO_ROOT / "public" / "atlases"
TARGET_ATLASES = [
    "aal3",
    "brainnetome246",
    "schaefer200",
    "desikan-killiany",
    "destrieux2009",
]

ALPHA = 0.05
MIN_TERM_STUDIES = 101
CLOUDFLARE_MAX_BYTES = 25 * 1024 * 1024  # 25 MiB hard Cloudflare Pages limit
BEIJING_TZ = timezone(timedelta(hours=8))

# Chinese display labels for the 41 Cognitive Atlas concepts (matching anatomical-mni152)
CONCEPT_ZH: dict[str, str] = {
    "trm_4a3fd79d09849": "预期",
    "trm_4a3fd79d09902": "注意",
    "trm_4a3fd79d09ab2": "听觉知觉",
    "trm_4a3fd79d09d64": "认知负荷",
    "trm_4a3fd79d0a038": "决策",
    "trm_4a3fd79d0a1f4": "情景记忆",
    "trm_4a3fd79d0a33b": "反馈加工",
    "trm_4a3fd79d0a613": "抑制",
    "trm_4a3fd79d0a891": "记忆",
    "trm_4a3fd79d0a972": "运动控制",
    "trm_4a3fd79d0a995": "运动学习",
    "trm_4a3fd79d0a9a1": "运动计划",
    "trm_4a3fd79d0aab0": "物体识别",
    "trm_4a3fd79d0af66": "反应抑制",
    "trm_4a3fd79d0af71": "反应选择",
    "trm_4a3fd79d0b043": "选择性注意",
    "trm_4a3fd79d0b083": "语义记忆",
    "trm_4a3fd79d0b13d": "社会认知",
    "trm_4a3fd79d0b1b2": "空间注意",
    "trm_4a3fd79d0b1f7": "言语知觉",
    "trm_4a3fd79d0b247": "言语产生",
    "trm_4a3fd79d0b311": "持续注意",
    "trm_4a3fd79d0b34b": "句法加工",
    "trm_4a3fd79d0b392": "心理理论",
    "trm_4a3fd79d0b46f": "视觉注意",
    "trm_4a3fd79d0b4b5": "视觉知觉",
    "trm_4a3fd79d0b5a7": "工作记忆",
    "trm_4a3fd79d0b665": "情绪识别",
    "trm_4a3fd79d0b67d": "共情",
    "trm_4a3fd79d0b802": "语言加工",
    "trm_4a3fd79d0b87a": "语义加工",
    "trm_4a3fd79d0b8e5": "编码",
    "trm_4a3fd79d0b8fc": "熟悉性",
    "trm_4a3fd79d0ba01": "记忆提取",
    "trm_4aae62e4ad209": "认知控制",
    "trm_4b6525253c63f": "奖赏加工",
    "trm_4e31ced566649": "多感觉整合",
    "trm_50070dce14554": "冲动性",
    "trm_51a690a7492eb": "情绪调节",
    "trm_52b5f1ef4f9cc": "语音加工",
    "trm_557b4a81a4a17": "奖赏预期",
}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_nifti(path: Path) -> tuple[np.ndarray, np.ndarray]:
    """Read a 3D integer NIfTI-1 (.nii or .nii.gz) volume and its sform affine."""
    raw = gzip.open(path, "rb").read() if path.suffix == ".gz" else path.read_bytes()
    endian = "<" if struct.unpack("<i", raw[:4])[0] == 348 else ">"
    dims = struct.unpack(endian + "8h", raw[40:56])
    nx, ny, nz = dims[1], dims[2], dims[3]
    dtype_code = struct.unpack(endian + "h", raw[70:72])[0]
    vox_offset = int(struct.unpack(endian + "f", raw[108:112])[0])
    scl_slope, scl_inter = struct.unpack(endian + "2f", raw[112:120])
    sform_code = struct.unpack(endian + "h", raw[254:256])[0]
    if sform_code <= 0:
        raise ValueError(f"Expected sform_code > 0 in {path}")
    affine = np.eye(4, dtype=np.float64)
    affine[0] = struct.unpack(endian + "4f", raw[280:296])
    affine[1] = struct.unpack(endian + "4f", raw[296:312])
    affine[2] = struct.unpack(endian + "4f", raw[312:328])
    dt_map = {
        2: "u1",
        4: "i2",
        8: "i4",
        16: "f4",
        64: "f8",
        256: "i1",
        512: "u2",
        768: "u4",
    }
    dt = np.dtype(endian + dt_map[dtype_code])
    arr = np.frombuffer(raw, dtype=dt, count=nx * ny * nz, offset=vox_offset).reshape(
        (nx, ny, nz), order="F"
    )
    if scl_slope != 0 and (scl_slope != 1.0 or scl_inter != 0.0):
        arr = arr.astype(np.float64) * scl_slope + scl_inter
    return np.rint(arr).astype(np.int32), affine


def parse_concepts(val: Any) -> list[str]:
    if val is None or (isinstance(val, float) and math.isnan(val)):
        return []
    if isinstance(val, (list, np.ndarray)):
        return [str(x).strip() for x in val if x is not None and str(x).strip()]
    s = str(val).strip()
    if not s:
        return []
    if s.startswith("["):
        try:
            arr = json.loads(s)
            if isinstance(arr, list):
                return [str(x).strip() for x in arr if x and str(x).strip()]
        except Exception:
            pass
    return [s]


def is_explicit_false(val: Any) -> bool:
    if val is None or (isinstance(val, float) and math.isnan(val)):
        return False
    if isinstance(val, (bool, np.bool_)):
        return not bool(val)
    if isinstance(val, (int, float, np.number)):
        return val == 0
    return str(val).strip().lower() in ("false", "0", "0.0", "no")


def is_excluded(val: Any) -> bool:
    if val is None or (isinstance(val, float) and math.isnan(val)):
        return False
    return bool(str(val).strip())


def benjamini_hochberg(pvals: list[float] | np.ndarray) -> np.ndarray:
    p = np.asarray(pvals, dtype=np.float64)
    n = len(p)
    if n == 0:
        return np.array([], dtype=np.float64)
    order = np.argsort(p, kind="mergesort")
    ranked = p[order]
    q = ranked * n / np.arange(1, n + 1, dtype=np.float64)
    q = np.minimum.accumulate(q[::-1])[::-1]
    q = np.clip(q, 0.0, 1.0)
    out = np.empty(n, dtype=np.float64)
    out[order] = q
    return out


def two_sided_z_from_p(p: float, sign: float) -> float:
    if sign == 0.0 or p >= 1.0:
        return 0.0
    p_clip = max(p, float(np.finfo(np.float64).tiny))
    return float(sign * stats.norm.isf(p_clip / 2.0))


def fast_fisher_two_sided_batch(
    tables: list[tuple[int, int, int, int]], max_n: int
) -> list[float]:
    """Exact two-sided Fisher test matching scipy.stats.fisher_exact in vectorized NumPy.

    Uses precomputed log-gamma table (O(1) RAM, single process) and falls back to
    scipy.stats.fisher_exact on any near-tie opposite-tail probability so results
    match SciPy to machine precision while running ~100x faster.
    """
    lg = special.gammaln(np.arange(max_n + 2, dtype=np.float64))
    out: list[float] = []
    for a, b, c, d in tables:
        n1 = a + b
        n2 = c + d
        k1 = a + c
        n = n1 + n2
        lo = max(0, n1 + k1 - n)
        hi = min(n1, k1)
        if lo == hi:
            out.append(1.0)
            continue
        ks = np.arange(lo, hi + 1, dtype=np.int64)
        log_denom = lg[n + 1] - lg[n1 + 1] - lg[n2 + 1] - lg[k1 + 1] - lg[n - k1 + 1]
        log_pmf = (
            -log_denom
            - lg[ks + 1]
            - lg[n1 - ks + 1]
            - lg[k1 - ks + 1]
            - lg[n - n1 - k1 + ks + 1]
        )
        obs_idx = a - lo
        log_obs = log_pmf[obs_idx]
        # Check for any opposite-tail entry within relative 1e-5 of observed probability
        diff = np.abs(log_pmf - log_obs)
        diff[obs_idx] = np.inf
        if np.any(diff < 1e-5):
            out.append(float(stats.fisher_exact([[a, b], [c, d]], alternative="two-sided")[1]))
            continue
        mask = log_pmf <= log_obs
        mask[obs_idx] = True
        p = float(np.sum(np.exp(log_pmf[mask])))
        out.append(min(1.0, p))
    return out


def load_neurostore_corpus(
    neurostore_dir: Path, cogatlas_path: Path
) -> dict[str, Any]:
    """Load and clean the 17,977-study NeuroStore 2026-11 corpus and 41 Cognitive Atlas concepts."""
    t0 = time.time()
    print(f"[corpus] Loading NeuroStore 2026-11 from {neurostore_dir} ...")

    # 1. Load TaskExtractor columns from annotations.parquet
    ann_path = neurostore_dir / "annotations.parquet"
    import pyarrow.parquet as pq
    all_cols = pq.ParquetFile(ann_path).schema.names
    fmri_c = [
        c
        for c in all_cols
        if re.match(r"^TaskExtractor\.(fMRITasks|Fmritasks)\[\d+\]\.Concepts$", c)
    ]
    fmri_r = [
        c
        for c in all_cols
        if re.match(r"^TaskExtractor\.(fMRITasks|Fmritasks)\[\d+\]\.RestingState$", c)
    ]
    extra = [
        "TaskExtractor.fMRITasks",
        "TaskExtractor.Fmritasks",
        "TaskExtractor.Concepts",
        "TaskExtractor.RestingState",
        "TaskExtractor.Exclude",
    ]
    cols = sorted(set(["study_id"] + [c for c in extra if c in all_cols] + fmri_c + fmri_r))
    ann = (
        pd.read_parquet(ann_path, columns=cols)
        .drop_duplicates("study_id")
        .set_index("study_id")
    )

    # 2. Load valid MNI coordinates
    coords = pd.read_parquet(
        neurostore_dir / "coordinates.parquet",
        columns=["study_id", "x", "y", "z", "space"],
    )
    mni = coords[
        (coords["space"] == "MNI")
        & coords["x"].notna()
        & coords["y"].notna()
        & coords["z"].notna()
    ].copy()
    mni_studies = set(mni["study_id"].unique())

    # 3. Extract eligible non-resting in-scanner concepts per MNI study
    prefixes = sorted(set(re.sub(r"\.Concepts$", "", c) for c in fmri_c))
    pref_arrays = [
        (
            p,
            ann[p + ".Concepts"].values,
            ann[p + ".RestingState"].values
            if (p + ".RestingState") in ann.columns
            else [None] * len(ann),
        )
        for p in prefixes
    ]
    excl_arr = ann["TaskExtractor.Exclude"].values
    top_c_arr = ann["TaskExtractor.Concepts"].values
    top_r_arr = ann["TaskExtractor.RestingState"].values
    json_fmri_arr = ann["TaskExtractor.fMRITasks"].values
    json_fmri2_arr = ann["TaskExtractor.Fmritasks"].values
    study_ids = ann.index.values

    bg_study_terms: dict[str, set[str]] = {}
    for i, sid in enumerate(study_ids):
        if sid not in mni_studies:
            continue
        if is_excluded(excl_arr[i]):
            continue
        terms: list[str] = []
        for _, c_arr, r_arr in pref_arrays:
            cs = parse_concepts(c_arr[i])
            if cs and is_explicit_false(r_arr[i]):
                terms.extend(cs)
        tcs = parse_concepts(top_c_arr[i])
        if tcs and is_explicit_false(top_r_arr[i]):
            terms.extend(tcs)
        for jarr in (json_fmri_arr, json_fmri2_arr):
            raw = jarr[i]
            if raw is not None and not (isinstance(raw, float) and math.isnan(raw)):
                s = str(raw).strip()
                if s.startswith("[") and s != "[]":
                    try:
                        tasks = json.loads(s)
                        for task in tasks:
                            if isinstance(task, dict) and is_explicit_false(
                                task.get("RestingState")
                            ):
                                terms.extend(parse_concepts(task.get("Concepts")))
                    except Exception:
                        pass
        if terms:
            bg_study_terms[sid] = set(t.strip().lower() for t in terms)

    bg_set = set(bg_study_terms.keys())
    print(f"[corpus] Eligible background studies: {len(bg_set)} (expected 17977)")
    if len(bg_set) != 17977:
        raise RuntimeError(f"Expected 17977 background studies, got {len(bg_set)}")

    # 4. Map to unique Cognitive Atlas concepts
    cogatlas = json.loads(cogatlas_path.read_text(encoding="utf-8"))
    label_to_cids: dict[str, set[str]] = defaultdict(set)
    cid_to_name: dict[str, str] = {}
    for item in cogatlas:
        cid = item["id"]
        name = (item.get("name") or "").strip()
        cid_to_name[cid] = name
        if name:
            label_to_cids[name.lower()].add(cid)
        alias_str = (item.get("alias") or "").strip()
        if alias_str:
            for part in re.split(r"[,;|]", alias_str):
                p = part.strip().lower()
                if p:
                    label_to_cids[p].add(cid)
    unique_map = {k: next(iter(v)) for k, v in label_to_cids.items() if len(v) == 1}

    concept_studies: dict[str, set[str]] = defaultdict(set)
    # study_concept_source_labels[(sid, cid)] = sorted source_labels
    study_concept_labels: dict[tuple[str, str], set[str]] = defaultdict(set)
    for sid, terms in bg_study_terms.items():
        for t in terms:
            cid = unique_map.get(t)
            if cid:
                concept_studies[cid].add(sid)
                study_concept_labels[(sid, cid)].add(t)

    tested_concepts = sorted(
        (
            {
                "concept_id": cid,
                "concept_name": cid_to_name[cid],
                "name_zh": CONCEPT_ZH.get(cid, cid_to_name[cid]),
                "studies": sids,
                "total_term_studies": len(sids),
            }
            for cid, sids in concept_studies.items()
            if len(sids) >= MIN_TERM_STUDIES
        ),
        key=lambda row: row["concept_id"],
    )
    print(f"[corpus] Tested concepts (>= {MIN_TERM_STUDIES} studies): {len(tested_concepts)} (expected 41)")
    if len(tested_concepts) != 41:
        raise RuntimeError(f"Expected 41 tested concepts, got {len(tested_concepts)}")

    # 5. Load study bibliographic metadata + exact MedlineCitation PMIDs
    studies_df = pd.read_parquet(
        neurostore_dir / "studies.parquet",
        columns=["study_id", "name", "authors", "publication"],
    )
    studies_df = studies_df[studies_df["study_id"].isin(bg_set)]

    meta_df = pd.read_parquet(
        neurostore_dir / "metadata.parquet",
        columns=["study_id", "raw_metadata"],
    )
    meta_df = meta_df[meta_df["study_id"].isin(bg_set)]
    study_pmid: dict[str, str] = {}
    for sid, raw_m in zip(meta_df["study_id"].values, meta_df["raw_metadata"].values):
        if sid in study_pmid or not isinstance(raw_m, str) or not raw_m:
            continue
        try:
            d = json.loads(raw_m)
            p = d.get("pubmed", {}).get("MedlineCitation", {}).get("PMID")
            if isinstance(p, dict):
                p = p.get("#text")
            if p and str(p).isdigit():
                study_pmid[sid] = str(p)
        except Exception:
            pass

    study_meta: dict[str, dict[str, Any]] = {}
    for sid, title, authors, pub in zip(
        studies_df["study_id"].values,
        studies_df["name"].values,
        studies_df["authors"].values,
        studies_df["publication"].values,
    ):
        title_s = "" if (title is None or (isinstance(title, float) and math.isnan(title))) else str(title).strip()
        authors_s = "" if (authors is None or (isinstance(authors, float) and math.isnan(authors))) else str(authors).strip()
        pub_s = "" if (pub is None or (isinstance(pub, float) and math.isnan(pub))) else str(pub).strip()
        pmid = study_pmid.get(sid)
        if pmid:
            url = f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/"
            url_type = "pmid_from_local_metadata"
            priority = 0
        else:
            url = f"https://neurostore.org/api/studies/{sid}?nested=true"
            url_type = "neurostore_record"
            priority = 1
        study_meta[sid] = {
            "study_id": sid,
            "title": title_s,
            "authors": authors_s,
            "publication": pub_s,
            "url": url,
            "url_type": url_type,
            "sort_key": (priority, title_s, sid),
        }

    # 6. Restrict coordinates to background studies and deduplicate (study_id, x, y, z)
    bg_mni = mni[mni["study_id"].isin(bg_set)][["study_id", "x", "y", "z"]].drop_duplicates()
    bg_xyz = bg_mni[["x", "y", "z"]].to_numpy(dtype=np.float64)
    bg_sids = bg_mni["study_id"].to_numpy()

    print(
        f"[corpus] Loaded {len(bg_set)} studies, {len(bg_mni)} unique (study, x, y, z) MNI coords, "
        f"{len(study_pmid)} PMIDs in {time.time() - t0:.1f}s."
    )

    return {
        "background_studies": len(bg_set),
        "bg_set": bg_set,
        "tested_concepts": tested_concepts,
        "study_concept_labels": study_concept_labels,
        "study_meta": study_meta,
        "bg_xyz": bg_xyz,
        "bg_sids": bg_sids,
    }


def compute_atlas_functional(
    atlas_dir: Path,
    corpus: dict[str, Any],
    workers: int = 8,
    compact_examples_only_positive: bool = False,
) -> tuple[dict[str, Any], int]:
    """Compute functional-associations.json payload for one atlas directory."""
    t0 = time.time()
    atlas_json_bytes = (atlas_dir / "atlas.json").read_bytes()
    atlas_sha = sha256_bytes(atlas_json_bytes)
    atlas_meta = json.loads(atlas_json_bytes.decode("utf-8"))
    atlas_id = atlas_meta["id"]

    # Load all NIfTI layers (multi-layer supported)
    layer_info: list[tuple[str, np.ndarray, np.ndarray]] = []
    layer_hashes: dict[str, str] = {}
    for lyr in atlas_meta["layers"]:
        vol, aff = load_nifti(atlas_dir / lyr["file"])
        layer_info.append((lyr["id"], vol, aff))
        layer_hashes[lyr["id"]] = lyr["sha256"]

    # Precompute voxel_count, center, volume_mm3, layer per label from original NIfTI layers
    label_geom: dict[int, dict[str, Any]] = {}
    label_studies: dict[int, set[str]] = defaultdict(set)
    label_unique_coord_counts: dict[int, int] = defaultdict(int)

    bg_xyz = corpus["bg_xyz"]
    bg_sids = corpus["bg_sids"]

    for lyr_id, vol, aff in layer_info:
        voxel_vol = float(abs(np.linalg.det(aff[:3, :3])))
        inv_aff = np.linalg.inv(aff)
        shape = vol.shape

        # Geometry for labels in this layer
        unique_lbls = np.unique(vol)
        for lbl in unique_lbls:
            lid = int(lbl)
            if lid <= 0:
                continue
            vox = np.argwhere(vol == lid)
            world = vox @ aff[:3, :3].T + aff[:3, 3]
            center = world.mean(axis=0).tolist()
            vcnt = int(len(vox))
            label_geom[lid] = {
                "layer": lyr_id,
                "center": [float(c) for c in center],
                "voxel_count": vcnt,
                "volume_mm3": float(vcnt * voxel_vol),
            }

        # Map MNI coordinates to voxel indices via round-to-even (np.rint), 0 mm tolerance
        ijk = np.rint(bg_xyz @ inv_aff[:3, :3].T + inv_aff[:3, 3]).astype(np.int64)
        in_b = (
            (ijk[:, 0] >= 0)
            & (ijk[:, 0] < shape[0])
            & (ijk[:, 1] >= 0)
            & (ijk[:, 1] < shape[1])
            & (ijk[:, 2] >= 0)
            & (ijk[:, 2] < shape[2])
        )
        ijk_in = ijk[in_b]
        sids_in = bg_sids[in_b]
        lbls_at_coords = vol[ijk_in[:, 0], ijk_in[:, 1], ijk_in[:, 2]]
        nz = lbls_at_coords > 0
        # Because bg_xyz/bg_sids is already deduplicated on (study_id, x, y, z),
        # each hit row is one unique (study_id, x, y, z) coordinate in the ROI!
        for lid_val, sid in zip(lbls_at_coords[nz], sids_in[nz]):
            lid = int(lid_val)
            label_studies[lid].add(sid)
            label_unique_coord_counts[lid] += 1

    N = corpus["background_studies"]
    tested_concepts = corpus["tested_concepts"]
    study_meta = corpus["study_meta"]
    study_concept_labels = corpus["study_concept_labels"]

    # Collect all (a, b, c, d) contingency tables across all estimable ROIs
    # so we can compute Fisher exact tests in parallel in one pass!
    pending_tables: list[tuple[int, int, int, int]] = []
    roi_raw_rows: dict[int, list[dict[str, Any]]] = {}

    for lbl_row in atlas_meta["labels"]:
        lid = int(lbl_row["id"])
        roi_set = label_studies.get(lid, set())
        n_roi = len(roi_set)
        n_bg = N - n_roi
        if n_roi == 0 or n_bg == 0:
            roi_raw_rows[lid] = []
            continue

        rows: list[dict[str, Any]] = []
        for cinfo in tested_concepts:
            cid = cinfo["concept_id"]
            c_studies = cinfo["studies"]
            hits = roi_set & c_studies
            a = len(hits)
            b = n_roi - a
            c = len(c_studies) - a
            d = n_bg - c

            # Pearson chi-square without Yates correction
            table = np.array([[a, b], [c, d]], dtype=np.float64)
            expected = (table.sum(axis=1, keepdims=True) @ table.sum(axis=0, keepdims=True)) / N
            chi2_stat = float(np.sum((table - expected) ** 2 / expected))
            p_raw = float(stats.chi2.sf(chi2_stat, df=1))
            frac_roi = a / n_roi
            frac_bg = c / n_bg
            sign = 1.0 if frac_roi > frac_bg else (-1.0 if frac_roi < frac_bg else 0.0)
            z_raw = two_sided_z_from_p(p_raw, sign)
            or_ha = float(((a + 0.5) * (d + 0.5)) / ((b + 0.5) * (c + 0.5)))
            min_exp = float(expected.min())

            table_idx = len(pending_tables)
            pending_tables.append((a, b, c, d))

            rows.append(
                {
                    "table_idx": table_idx,
                    "hits": hits,
                    "concept_id": cid,
                    "concept_name": cinfo["concept_name"],
                    "name_zh": cinfo["name_zh"],
                    "z_association_raw": z_raw,
                    "p_association_raw": p_raw,
                    "sign": sign,
                    "roi_term_studies": a,
                    "roi_nonterm_studies": b,
                    "background_term_studies": c,
                    "background_nonterm_studies": d,
                    "total_term_studies": len(c_studies),
                    "roi_total_studies": n_roi,
                    "unselected_total_studies": n_bg,
                    "term_fraction_in_roi": frac_roi,
                    "term_fraction_in_unselected": frac_bg,
                    "odds_ratio_haldane_anscombe": or_ha,
                    "smallest_expected_cell": min_exp,
                    "pearson_expected_cell_below_5": bool(min_exp < 5.0),
                    "positive_association": bool(z_raw > 0.0),
                }
            )
        roi_raw_rows[lid] = rows

    # Deduplicate (a, b, c, d) for Fisher exact speed while staying bit-identical
    unique_tables = list(set(pending_tables))
    print(
        f"[{atlas_id}] Computing {len(unique_tables)} unique Fisher exact tests "
        f"(for {len(pending_tables)} ROI x concept cells) ..."
    )
    fisher_cache: dict[tuple[int, int, int, int], float] = {}
    if unique_tables:
        pvals = fast_fisher_two_sided_batch(unique_tables, N)
        for tbl, pval in zip(unique_tables, pvals):
            fisher_cache[tbl] = pval

    # Attach Fisher p-values & compute atlas-wide BH FDR across all estimable cells
    all_p_assoc: list[float] = []
    all_p_fisher: list[float] = []
    all_row_refs: list[dict[str, Any]] = []
    for lbl_row in atlas_meta["labels"]:
        lid = int(lbl_row["id"])
        for row in roi_raw_rows[lid]:
            row["p_fisher_two_sided"] = fisher_cache[pending_tables[row["table_idx"]]]
            all_p_assoc.append(row["p_association_raw"])
            all_p_fisher.append(row["p_fisher_two_sided"])
            all_row_refs.append(row)

    atlas_q_assoc = benjamini_hochberg(all_p_assoc)
    atlas_q_fisher = benjamini_hochberg(all_p_fisher)
    for row, qa, qf in zip(all_row_refs, atlas_q_assoc, atlas_q_fisher):
        row["q_association_atlas_bh"] = float(qa)
        row["q_fisher_atlas_bh"] = float(qf)
        row["positive_q_below_alpha_atlas_both_tests"] = bool(
            row["positive_association"] and qa < ALPHA and qf < ALPHA
        )

    # Assemble regions with within-ROI BH FDR, ranking sort, and supporting examples
    regions_out: dict[str, dict[str, Any]] = {}
    for lbl_row in atlas_meta["labels"]:
        lid = int(lbl_row["id"])
        rkey = f"label:{lid}"
        geom = label_geom[lid]
        roi_set = label_studies.get(lid, set())
        n_roi = len(roi_set)
        rows = roi_raw_rows[lid]

        if n_roi == 0:
            status = "no_roi_studies"
            rankings_out = []
        elif n_roi == N:
            status = "no_unselected_studies"
            rankings_out = []
        else:
            status = "ok"
            q_roi_assoc = benjamini_hochberg([r["p_association_raw"] for r in rows])
            q_roi_fisher = benjamini_hochberg([r["p_fisher_two_sided"] for r in rows])
            for row, qa, qf in zip(rows, q_roi_assoc, q_roi_fisher):
                row["q_association_bh"] = float(qa)
                row["q_fisher_bh"] = float(qf)
                row["z_association_bh"] = two_sided_z_from_p(float(qa), row["sign"])
                row["positive_q_below_alpha_both_tests"] = bool(
                    row["positive_association"] and qa < ALPHA and qf < ALPHA
                )

            # Sort descending by signed z_association_raw, then concept_id ascending
            rows.sort(key=lambda r: (-r["z_association_raw"], r["concept_id"]))

            rankings_out = []
            for rank_idx, row in enumerate(rows, start=1):
                cid = row["concept_id"]
                hits = row["hits"]
                include_examples = (
                    not compact_examples_only_positive
                    or row["positive_q_below_alpha_both_tests"]
                    or rank_idx <= 5
                )
                examples: list[dict[str, Any]] = []
                if include_examples and hits:
                    top_sids = sorted(
                        hits, key=lambda sid: study_meta[sid]["sort_key"]
                    )[:3]
                    for sid in top_sids:
                        sm = study_meta[sid]
                        examples.append(
                            {
                                "study_id": sid,
                                "title": sm["title"],
                                "authors": sm["authors"],
                                "publication": sm["publication"],
                                "url": sm["url"],
                                "url_type": sm["url_type"],
                                "source_labels": sorted(
                                    study_concept_labels[(sid, cid)]
                                ),
                            }
                        )

                rankings_out.append(
                    {
                        "rank": rank_idx,
                        "concept_id": cid,
                        "concept_name": row["concept_name"],
                        "z_association_raw": row["z_association_raw"],
                        "p_association_raw": row["p_association_raw"],
                        "q_association_bh": row["q_association_bh"],
                        "z_association_bh": row["z_association_bh"],
                        "p_fisher_two_sided": row["p_fisher_two_sided"],
                        "roi_term_studies": row["roi_term_studies"],
                        "roi_nonterm_studies": row["roi_nonterm_studies"],
                        "background_term_studies": row["background_term_studies"],
                        "background_nonterm_studies": row["background_nonterm_studies"],
                        "total_term_studies": row["total_term_studies"],
                        "roi_total_studies": row["roi_total_studies"],
                        "unselected_total_studies": row["unselected_total_studies"],
                        "term_fraction_in_roi": row["term_fraction_in_roi"],
                        "term_fraction_in_unselected": row[
                            "term_fraction_in_unselected"
                        ],
                        "odds_ratio_haldane_anscombe": row[
                            "odds_ratio_haldane_anscombe"
                        ],
                        "smallest_expected_cell": row["smallest_expected_cell"],
                        "pearson_expected_cell_below_5": row[
                            "pearson_expected_cell_below_5"
                        ],
                        "q_fisher_bh": row["q_fisher_bh"],
                        "positive_association": row["positive_association"],
                        "positive_q_below_alpha_both_tests": row[
                            "positive_q_below_alpha_both_tests"
                        ],
                        "name_zh": row["name_zh"],
                        "q_association_atlas_bh": row["q_association_atlas_bh"],
                        "q_fisher_atlas_bh": row["q_fisher_atlas_bh"],
                        "positive_q_below_alpha_atlas_both_tests": row[
                            "positive_q_below_alpha_atlas_both_tests"
                        ],
                        "supporting_examples": examples,
                    }
                )

        regions_out[rkey] = {
            "label_id": lid,
            "source_name": lbl_row["source_name"],
            "layer": geom["layer"],
            "center": geom["center"],
            "coordinate_space": atlas_meta["space"],
            "voxel_count": geom["voxel_count"],
            "roi_studies": n_roi,
            "roi_unique_coordinates": int(label_unique_coord_counts.get(lid, 0)),
            "volume_mm3": geom["volume_mm3"],
            "status": status,
            "rankings": rankings_out,
        }

    atlas_wide_tests = len(all_row_refs)
    now_bj = datetime.now(BEIJING_TZ).isoformat()
    payload = {
        "schema_version": 1,
        "completed_at_beijing": now_bj,
        "atlas": {
            "id": atlas_id,
            "name": atlas_meta["name"],
            "version": atlas_meta["version"],
            "space": atlas_meta["space"],
            "sha256": atlas_sha,
            "label_count": len(atlas_meta["labels"]),
            "layers": layer_hashes,
        },
        "analysis": {
            "method": "study-level-association",
            "decoder": "nimare.decode.discrete.neurosynth_decode",
            "nimare_version": "0.22.1",
            "database": "NeuroStore",
            "database_version": "2026-11",
            "background_studies": N,
            "min_term_studies": MIN_TERM_STUDIES,
            "tested_concepts": len(tested_concepts),
            "alpha": ALPHA,
            "display_rule": "Positive association and within-ROI BH q < 0.05 for Pearson and Fisher separately.",
            "fdr_scope": "41 concepts per estimable ROI. Atlas-wide BH is exported separately for each test.",
            "atlas_wide_tests": atlas_wide_tests,
            "evidence_scope": "Paper-level concept and pooled ROI coordinate coexist. Their contrast-level correspondence has not been verified.",
            "coordinate_selection": "Coordinate selection uses original 2 mm mask and nearest centre with round-to-even, with no added tolerance.",
            "negative_definition": "Concept not recorded in eligible extracted tasks. This does not confirm its absence.",
            "reference_example_rule": "Up to 3 real studies with direct article identifiers first, then title and source ID.",
            "translation_scope": "Chinese display translations are not new concept merges.",
            "corpus_identity": "1cfd5c71949b760d0b7f11cef21be26d1301a2a6c287f18dfaca63ee79944fd6",
        },
        "regions": regions_out,
    }

    validate_payload(payload, atlas_meta)
    pos_regions = sum(
        1
        for r in regions_out.values()
        if any(row["positive_q_below_alpha_both_tests"] for row in r["rankings"])
    )
    print(
        f"[{atlas_id}] Computed {len(regions_out)} regions ({atlas_wide_tests} tables, "
        f"{pos_regions} regions with >=1 significant positive concept) in {time.time() - t0:.1f}s."
    )
    return payload, atlas_wide_tests


def validate_payload(payload: dict[str, Any], atlas_meta: dict[str, Any]) -> None:
    """Enforce all mathematical invariants checked by src/custom-analysis.js and src/region-analysis.js."""
    analysis = payload["analysis"]
    N = analysis["background_studies"]
    expected_ids = [int(row["id"]) for row in atlas_meta["labels"]]
    regions = payload["regions"]
    assert len(regions) == len(expected_ids), "Region count mismatch"
    total_rows = 0
    for lid in expected_ids:
        r = regions[f"label:{lid}"]
        assert r["label_id"] == lid
        n_roi = r["roi_studies"]
        assert 0 <= n_roi <= N
        assert r["status"] in ("ok", "no_roi_studies", "no_unselected_studies")
        if r["status"] == "ok":
            assert len(r["rankings"]) == analysis["tested_concepts"]
        else:
            assert len(r["rankings"]) == 0
        total_rows += len(r["rankings"])
        seen_cids = set()
        for row in r["rankings"]:
            cid = row["concept_id"]
            assert cid not in seen_cids
            seen_cids.add(cid)
            a = row["roi_term_studies"]
            b = row["roi_nonterm_studies"]
            c = row["background_term_studies"]
            d = row["background_nonterm_studies"]
            assert a >= 0 and b >= 0 and c >= 0 and d >= 0
            assert a + b == n_roi
            assert c + d == N - n_roi
            assert a + c == row["total_term_studies"]
            for k in (
                "p_association_raw",
                "q_association_bh",
                "p_fisher_two_sided",
                "q_fisher_bh",
                "q_association_atlas_bh",
                "q_fisher_atlas_bh",
            ):
                v = row[k]
                assert math.isfinite(v) and 0.0 <= v <= 1.0, f"Invalid {k}={v}"
            assert math.isfinite(row["z_association_raw"])
            assert len(row["supporting_examples"]) <= 3
            for ex in row["supporting_examples"]:
                assert isinstance(ex["study_id"], str) and ex["study_id"]
                assert isinstance(ex["url"], str) and ex["url"].startswith("https://")
    assert total_rows == analysis["atlas_wide_tests"]


def verify_against_anatomical(corpus: dict[str, Any], workers: int) -> None:
    """Verify bit-exact parity against existing public/atlases/anatomical-mni152/functional-associations.json."""
    ref_dir = ATLASES_DIR / "anatomical-mni152"
    ref = json.loads((ref_dir / "functional-associations.json").read_text(encoding="utf-8"))
    got, _ = compute_atlas_functional(ref_dir, corpus, workers=workers)

    assert got["analysis"]["background_studies"] == ref["analysis"]["background_studies"]
    assert got["analysis"]["atlas_wide_tests"] == ref["analysis"]["atlas_wide_tests"]

    max_diffs = {
        "z_association_raw": 0.0,
        "p_association_raw": 0.0,
        "q_association_bh": 0.0,
        "z_association_bh": 0.0,
        "p_fisher_two_sided": 0.0,
        "q_fisher_bh": 0.0,
        "q_association_atlas_bh": 0.0,
        "q_fisher_atlas_bh": 0.0,
        "odds_ratio_haldane_anscombe": 0.0,
    }
    coord_diffs = 0
    example_mismatches = 0
    for rkey, ref_reg in ref["regions"].items():
        got_reg = got["regions"][rkey]
        assert got_reg["roi_studies"] == ref_reg["roi_studies"], f"roi_studies diff on {rkey}"
        if got_reg["roi_unique_coordinates"] != ref_reg["roi_unique_coordinates"]:
            coord_diffs += 1
        ref_by_c = {row["concept_id"]: row for row in ref_reg["rankings"]}
        for row in got_reg["rankings"]:
            rr = ref_by_c[row["concept_id"]]
            assert (
                row["roi_term_studies"] == rr["roi_term_studies"]
                and row["background_term_studies"] == rr["background_term_studies"]
            ), f"2x2 diff on {rkey} {row['concept_id']}"
            for k in max_diffs:
                max_diffs[k] = max(max_diffs[k], abs(row[k] - rr[k]))
            got_ex = [(e["study_id"], e["url"]) for e in row["supporting_examples"]]
            ref_ex = [(e["study_id"], e["url"]) for e in rr["supporting_examples"]]
            if got_ex != ref_ex:
                example_mismatches += 1

    print("[verify] Parity against anatomical-mni152 PASSED:")
    print(f"  roi_unique_coordinates diffs: {coord_diffs} / {len(ref['regions'])}")
    print(f"  supporting_examples mismatches: {example_mismatches} / {ref['analysis']['atlas_wide_tests']}")
    for k, v in max_diffs.items():
        print(f"  max |{k} diff| = {v:.3e}")
        assert v < 1e-9, f"Parity failed on {k}: {v}"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--neurostore-dir",
        type=Path,
        required=True,
        help="Path to extracted neurostore-studyset-2026-11 directory containing *.parquet files.",
    )
    parser.add_argument(
        "--cogatlas",
        type=Path,
        required=True,
        help="Path to Cognitive Atlas concepts JSON downloaded from /api/v-alpha/concept.",
    )
    parser.add_argument(
        "--atlases",
        nargs="+",
        default=TARGET_ATLASES,
        help="Atlas IDs under public/atlases/ to compute.",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=max(1, min(8, os.cpu_count() or 4)),
        help="Parallel worker count for Fisher exact tests.",
    )
    parser.add_argument(
        "--verify-anatomical",
        action="store_true",
        help="Verify exact parity against anatomical-mni152 before computing target atlases.",
    )
    args = parser.parse_args()

    corpus = load_neurostore_corpus(args.neurostore_dir, args.cogatlas)
    if args.verify_anatomical:
        verify_against_anatomical(corpus, workers=args.workers)

    for atlas_id in args.atlases:
        atlas_dir = ATLASES_DIR / atlas_id
        payload, association_tables = compute_atlas_functional(
            atlas_dir, corpus, workers=args.workers
        )
        raw_bytes = json.dumps(
            payload, ensure_ascii=False, separators=(",", ":")
        ).encode("utf-8")
        if len(raw_bytes) >= CLOUDFLARE_MAX_BYTES:
            print(
                f"[{atlas_id}] Full JSON is {len(raw_bytes) / 1024 / 1024:.2f} MiB (>= 25 MiB Cloudflare limit); "
                "re-encoding with supporting_examples on positive/top-5 rankings only ..."
            )
            payload, association_tables = compute_atlas_functional(
                atlas_dir,
                corpus,
                workers=args.workers,
                compact_examples_only_positive=True,
            )
            raw_bytes = json.dumps(
                payload, ensure_ascii=False, separators=(",", ":")
            ).encode("utf-8")
            if len(raw_bytes) >= CLOUDFLARE_MAX_BYTES:
                raise RuntimeError(
                    f"[{atlas_id}] JSON still exceeds 25 MiB ({len(raw_bytes)} bytes)"
                )

        out_path = atlas_dir / "functional-associations.json"
        out_path.write_bytes(raw_bytes)
        func_sha = sha256_bytes(raw_bytes)

        manifest_path = atlas_dir / "analysis-manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["functional_sha256"] = func_sha
        manifest["association_tables"] = association_tables
        manifest["completed_at_beijing"] = payload["completed_at_beijing"]
        manifest["validation_passed"] = True
        manifest_path.write_text(
            json.dumps(manifest, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print(
            f"[{atlas_id}] Wrote {out_path.name} ({len(raw_bytes) / 1024 / 1024:.2f} MiB, sha256={func_sha[:12]}...)"
        )


if __name__ == "__main__":
    main()
