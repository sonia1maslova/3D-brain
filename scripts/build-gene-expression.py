"""Build precomputed Allen Human Brain Atlas (AHBA) gene expression binary assets
using abagen (Markello et al., 2021) + ENIGMA Toolbox GWAS risk gene sets.

Binary format BGEX01 (gzip-compressed):
  - Bytes 0..6: ASCII magic b"BGEX01"
  - Bytes 6..8: uint16 LE header_version = 1
  - Bytes 8..12: uint32 LE header_json_length
  - Bytes 12..(12+len): UTF-8 JSON metadata {
      atlasId, regionIds, rawSampleCounts, rawDonorCounts, mirroredDonorCounts,
      nRegions, nGenes, scaleMax: 250, missingByte: 255
    }
  - Zero-padded to 4-byte alignment
  - Payload: uint8[nGenes * nRegions] in gene-major order
    where 0..250 linearly encodes SRS normalized expression [0.0, 1.0], and 255 = missing (NaN).

Outputs:
  - public/multimodal/genes-index.json
  - public/multimodal/genes/<atlasId>.bin.gz
"""
from __future__ import annotations

import argparse
import gc
import gzip
import hashlib
import json
import os
import re
import struct
import subprocess
import sys
from pathlib import Path
from typing import Any

import nibabel as nib
import numpy as np
import pandas as pd

# Pandas 2.x compatibility shim for abagen 0.1.3 (set_axis inplace=False & DataFrame/Series.append)
_orig_set_axis = pd.DataFrame.set_axis


def _compat_set_axis(self, labels, *, axis=0, copy=None, inplace=False):
    res = _orig_set_axis(self, labels, axis=axis)
    if inplace:
        self._update_inplace(res)
        return None
    return res


pd.DataFrame.set_axis = _compat_set_axis
if not hasattr(pd.DataFrame, "append"):
    def _compat_df_append(self, other, ignore_index=False, sort=False):
        objs = [self] + (list(other) if isinstance(other, (list, tuple)) else [other])
        return pd.concat(objs, ignore_index=ignore_index, sort=sort)

    pd.DataFrame.append = _compat_df_append
if not hasattr(pd.Series, "append"):
    def _compat_s_append(self, to_append, ignore_index=False, verify_integrity=False):
        objs = [self] + (list(to_append) if isinstance(to_append, (list, tuple)) else [to_append])
        return pd.concat(objs, ignore_index=ignore_index, verify_integrity=verify_integrity)

    pd.Series.append = _compat_s_append

ROOT = Path(__file__).resolve().parents[1]
PYLIB = ROOT / ".cache" / "pylib"
if PYLIB.exists():
    sys.path.insert(0, str(PYLIB))

import abagen  # noqa: E402

PUBLIC = ROOT / "public"
OUT_DIR = PUBLIC / "multimodal"
GENES_DIR = OUT_DIR / "genes"
ABAGEN_CACHE = ROOT / ".cache" / "abagen-data"
ENIGMA_BASE_PY = Path(
    r"D:\Anaconda\envs\DiversityMaping\Lib\site-packages\enigmatoolbox-2.0.3-py3.11.egg\enigmatoolbox\datasets\base.py"
)

HUMAN_ATLAS_IDS = [
    "aal3",
    "anatomical-mni152",
    "brainnetome246",
    "glasser360",
    "brodmann",
    "schaefer100",
    "schaefer200",
    "desikan-killiany",
    "destrieux2009",
]

CURATED_NEURO_SETS: list[dict[str, Any]] = [
    {
        "id": "set_dopamine",
        "group": "neurotransmitter",
        "nameZh": "多巴胺通路核心基因",
        "nameEn": "Dopamine Signaling Core",
        "genes": ["DRD1", "DRD2", "DRD3", "DRD4", "DRD5", "SLC6A3", "TH", "DDC", "COMT", "MAOA", "MAOB"],
        "noteZh": "多巴胺受体 (D1–D5)、转运体 (DAT/SLC6A3) 与合成代谢酶。",
        "noteEn": "Dopamine receptors (D1–D5), transporter (SLC6A3), and synthesis/metabolism enzymes.",
    },
    {
        "id": "set_serotonin",
        "group": "neurotransmitter",
        "nameZh": "血清素系统核心基因",
        "nameEn": "Serotonin System Core",
        "genes": ["HTR1A", "HTR1B", "HTR2A", "HTR2C", "HTR4", "HTR6", "HTR7", "SLC6A4", "TPH2"],
        "noteZh": "血清素主要受体家族与转运体 (5-HTT/SLC6A4)。",
        "noteEn": "Major serotonin receptor family and serotonin transporter (SLC6A4).",
    },
    {
        "id": "set_interneurons",
        "group": "celltype",
        "nameZh": "GABA 抑制性中间神经元标志",
        "nameEn": "GABAergic Interneuron Markers",
        "genes": ["PVALB", "SST", "VIP", "GAD1", "GAD2", "SLC32A1", "GABRA1", "GABRB2", "GABRG2"],
        "noteZh": "经典皮层抑制性中间神经元亚型标志物 (PVALB/SST/VIP) 与 GABA 受体。",
        "noteEn": "Canonical cortical interneuron markers (PVALB, SST, VIP) and GABA-A subunits.",
    },
    {
        "id": "set_glutamate",
        "group": "neurotransmitter",
        "nameZh": "谷氨酸突触与可塑性",
        "nameEn": "Glutamate & Synaptic Plasticity",
        "genes": ["GRIN1", "GRIN2A", "GRIN2B", "GRIA1", "GRIA2", "GRM5", "SLC17A7", "BDNF", "NTRK2"],
        "noteZh": "NMDA/AMPA/mGluR5 谷氨酸受体、VGLUT1 与 BDNF 突触可塑性通路。",
        "noteEn": "NMDA, AMPA, mGluR5 glutamate receptors, VGLUT1, and BDNF plasticity pathway.",
    },
    {
        "id": "set_cholinergic",
        "group": "neurotransmitter",
        "nameZh": "乙酰胆碱神经调质系统",
        "nameEn": "Cholinergic Neuromodulation",
        "genes": ["CHRM1", "CHRM2", "CHRNA4", "CHRNB2", "CHRNA7", "SLC18A3", "CHAT", "ACHE"],
        "noteZh": "毒蕈碱/烟碱型乙酰胆碱受体与胆碱能合成转运基因。",
        "noteEn": "Muscarinic and nicotinic acetylcholine receptors plus cholinergic synthesis/transport.",
    },
    {
        "id": "set_neurodegen",
        "group": "clinical",
        "nameZh": "阿尔茨海默与神经退行核心基因",
        "nameEn": "Alzheimer & Neurodegeneration",
        "genes": ["APOE", "APP", "MAPT", "PSEN1", "PSEN2", "TREM2", "CLU", "SNCA", "LRRK2"],
        "noteZh": "淀粉样前体、Tau (MAPT)、APOE、TREM2 及帕金森相关核心基因。",
        "noteEn": "Amyloid precursor, Tau (MAPT), APOE, TREM2, and alpha-synuclein (SNCA).",
    },
    {
        "id": "set_language_plasticity",
        "group": "cognition",
        "nameZh": "语言与人脑演化相关基因",
        "nameEn": "Language & Human Brain Evolution",
        "genes": ["FOXP2", "CNTNAP2", "ROBO1", "DCDC2", "KIAA0319", "SRGAP2", "NOTCH2NL", "ARHGAP11B"],
        "noteZh": "经典言语语言发育相关基因 (FOXP2/CNTNAP2) 与皮层演化线索。",
        "noteEn": "Speech/language development genes (FOXP2, CNTNAP2) and cortical evolution markers.",
    },
]

CURATED_FEATURED_GENES = [
    {"symbol": "DRD2", "tagZh": "多巴胺 D2 受体", "tagEn": "Dopamine D2 receptor"},
    {"symbol": "HTR2A", "tagZh": "5-HT2a 血清素受体", "tagEn": "Serotonin 2A receptor"},
    {"symbol": "PVALB", "tagZh": "小清蛋白中间神经元", "tagEn": "Parvalbumin interneurons"},
    {"symbol": "SST", "tagZh": "生长抑素中间神经元", "tagEn": "Somatostatin interneurons"},
    {"symbol": "APOE", "tagZh": "载脂蛋白 E (AD)", "tagEn": "Apolipoprotein E (AD)"},
    {"symbol": "MAPT", "tagZh": "微管相关蛋白 Tau", "tagEn": "Microtubule Tau"},
    {"symbol": "BDNF", "tagZh": "脑源性神经营养因子", "tagEn": "Brain-derived neurotrophic factor"},
    {"symbol": "FOXP2", "tagZh": "语言发育转录因子", "tagEn": "Speech & language factor"},
    {"symbol": "GABRA1", "tagZh": "GABAa α1 亚基", "tagEn": "GABA-A alpha-1 subunit"},
    {"symbol": "GRM5", "tagZh": "mGluR5 谷氨酸受体", "tagEn": "Metabotropic glutamate 5"},
    {"symbol": "CNR1", "tagZh": "CB1 大麻素受体", "tagEn": "Cannabinoid CB1 receptor"},
    {"symbol": "OPRM1", "tagZh": "μ-阿片受体", "tagEn": "Mu-opioid receptor"},
]

ENIGMA_RISK_META = {
    "schizophrenia": ("精神分裂症 GWAS 风险基因集", "Schizophrenia GWAS Risk Genes", "ENIGMA / PGC-SCZ"),
    "depression": ("抑郁症 GWAS 风险基因集", "Major Depression GWAS Risk Genes", "ENIGMA / PGC-MDD"),
    "bipolar": ("双相障碍 GWAS 风险基因集", "Bipolar Disorder GWAS Risk Genes", "ENIGMA / PGC-BD"),
    "adhd": ("多动症 ADHD 风险基因集", "ADHD GWAS Risk Genes", "ENIGMA / PGC-ADHD"),
    "asd": ("孤独症 ASD 风险基因集", "Autism (ASD) GWAS Risk Genes", "ENIGMA / PGC-ASD"),
    "ocd": ("强迫症 OCD 风险基因集", "OCD GWAS Risk Genes", "ENIGMA / PGC-OCD"),
    "epilepsy": ("癫痫 GWAS 风险基因集", "Epilepsy GWAS Risk Genes", "ENIGMA / ILAE"),
    "hippocampal_volume": ("海马体积遗传关联基因集", "Hippocampal Volume GWAS Genes", "ENIGMA-Hippocampus"),
    "tourette": ("抽动障碍 GWAS 风险基因集", "Tourette Syndrome GWAS Genes", "ENIGMA / TS"),
}


def extract_enigma_risk_genes() -> list[dict[str, Any]]:
    """Safely parse ENIGMA Toolbox risk_genes() sets directly from base.py without importing vtk."""
    src = ENIGMA_BASE_PY.read_text(encoding="utf8")
    m = re.search(r"def risk_genes\(.*?\n(?=\ndef |\Z)", src, flags=re.S)
    if not m:
        return []
    body = m.group(0)
    out = []
    for key, (name_zh, name_en, ref) in ENIGMA_RISK_META.items():
        pat = rf'disorder\s*==\s*["\']{re.escape(key)}["\']:\s*return\s*(\{{[^}}]+\}})'
        hit = re.search(pat, body, flags=re.S)
        if not hit:
            continue
        genes = sorted(set(re.findall(r"['\"]([A-Za-z0-9._-]+)['\"]", hit.group(1))))
        out.append({
            "id": f"enigma_risk_{key}",
            "group": "enigma_gwas",
            "disorder": key,
            "nameZh": name_zh,
            "nameEn": name_en,
            "genes": genes,
            "noteZh": f"来源：ENIGMA Toolbox ({ref}) 收录的 {len(genes)} 个 GWAS 风险基因。",
            "noteEn": f"Source: {len(genes)} GWAS risk genes curated in ENIGMA Toolbox ({ref}).",
        })
    return out


def build_atlas_nifti_and_info(atlas_id: str, temp_dir: Path) -> tuple[nib.Nifti1Image, pd.DataFrame, list[int]]:
    """Build a single-volume NIfTI1Image + abagen atlas_info DataFrame for an atlas."""
    if atlas_id == "schaefer100":
        nii = nib.load(str(PUBLIC / "demo" / "Schaefer100_2mm.nii.gz"))
        labels_txt = (PUBLIC / "demo" / "Schaefer100_labels.txt").read_text(encoding="utf8")
        rows = []
        ids = []
        for line in labels_txt.splitlines():
            parts = line.strip().split()
            if len(parts) >= 2 and parts[0].isdigit():
                rid = int(parts[0])
                name = parts[1]
                hemi = "L" if "_LH_" in name else ("R" if "_RH_" in name else "B")
                ids.append(rid)
                rows.append({"id": rid, "label": name, "hemisphere": hemi, "structure": "cortex"})
        return nii, pd.DataFrame(rows), sorted(ids)

    atlas_dir = PUBLIC / "atlases" / atlas_id
    meta = json.loads((atlas_dir / "atlas.json").read_text(encoding="utf8"))
    labels = meta["labels"]
    layers = meta["layers"]

    if len(layers) == 1:
        nii = nib.load(str(atlas_dir / layers[0]["file"]))
    else:
        combined = None
        affine = None
        for layer in layers:
            layer_nii = nib.load(str(atlas_dir / layer["file"]))
            arr = np.asarray(layer_nii.get_fdata(), dtype=np.int32)
            if combined is None:
                combined = np.zeros_like(arr, dtype=np.int32)
                affine = layer_nii.affine
            layer_ids = [int(x) for x in layer.get("label_ids", [])]
            mask = (np.isin(arr, layer_ids) if layer_ids else (arr > 0)) & (combined == 0)
            combined[mask] = arr[mask]
        nii = nib.Nifti1Image(combined, affine)

    rows = []
    ids = []
    for r in labels:
        rid = int(r["id"])
        ids.append(rid)
        hemi_raw = str(r.get("hemisphere", "")).lower()
        hemi = "L" if hemi_raw == "left" else ("R" if hemi_raw == "right" else "B")
        grp = str(r.get("group", "cortex")).lower()
        if grp in ("subcortex", "subcortical"):
            struct = "subcortex/brainstem"
        elif grp == "cerebellum":
            struct = "cerebellum"
        elif grp == "brainstem":
            struct = "brainstem"
        else:
            struct = "cortex"
        rows.append({"id": rid, "label": str(r.get("source_name", rid)), "hemisphere": hemi, "structure": struct})
    return nii, pd.DataFrame(rows), sorted(ids)


def prepare_ahba_collapsed(files: dict[str, Any]) -> tuple[dict[str, pd.DataFrame], dict[str, pd.DataFrame], dict[str, pd.DataFrame]]:
    """Run abagen's exact atlas-independent preprocessing once across all 6 AHBA donors."""
    from abagen import io as ab_io, probes_, samples_
    from abagen.utils import first_entry, flatten_dict

    probe_info = ab_io.read_probes(first_entry(files, "probes"))
    probe_info = probes_.reannotate_probes(probe_info)
    probe_info = probe_info.dropna(subset=["entrez_id"])

    mir_annot: dict[str, pd.DataFrame] = {}
    raw_annot: dict[str, pd.DataFrame] = {}
    for donor, data in files.items():
        annot_raw = samples_.update_coords(data["annotation"], corrected_mni=True, native_space=None)
        raw_annot[donor] = samples_.drop_mismatch_samples(annot_raw, data["ontology"])

        annot_mir = samples_.mirror_samples(annot_raw, data["ontology"], swap="bidirectional")
        annot_mir = samples_.drop_mismatch_samples(annot_mir, data["ontology"])
        mir_annot[donor] = annot_mir

    probe_info = probes_.filter_probes(
        flatten_dict(files, "pacall"),
        mir_annot,
        probe_info,
        threshold=0.5,
    )
    collapsed = probes_.collapse_probes(
        flatten_dict(files, "microarray"),
        mir_annot,
        probe_info,
        method="diff_stability",
        donor_probes="aggregate",
    )
    # Reset mirrored sample indices to match abagen.get_expression_data & cast to float32 to cut RAM 50%
    for donor in list(collapsed.keys()):
        idx = pd.Series(range(1, len(collapsed[donor]) + 1), name="sample_id")
        collapsed[donor] = collapsed[donor].astype(np.float32)
        collapsed[donor].index = idx.copy()
        mir_annot[donor] = mir_annot[donor].copy()
        mir_annot[donor].index = idx.copy()
    gc.collect()
    return collapsed, mir_annot, raw_annot


def parcellate_atlas_expression(
    nii: nib.Nifti1Image,
    info_df: pd.DataFrame,
    region_ids: list[int],
    base_micro: dict[str, pd.DataFrame],
    mir_annot: dict[str, pd.DataFrame],
    raw_annot: dict[str, pd.DataFrame],
) -> tuple[pd.DataFrame, list[int], list[int], list[int]]:
    """Run exact abagen per-atlas labeling, SRS sample/gene normalization, and donor aggregation."""
    from abagen import correct, images, samples_

    atlas = images.check_atlas(nii, info_df)
    all_labels = atlas.labels
    donor_keys = sorted(base_micro.keys())
    id_to_pos = {rid: idx for idx, rid in enumerate(region_ids)}

    mir_counts = np.zeros((len(region_ids), len(donor_keys)), dtype=np.int32)
    raw_counts = np.zeros((len(region_ids), len(donor_keys)), dtype=np.int32)
    per_donor: dict[str, pd.DataFrame] = {}

    for d_idx, donor in enumerate(donor_keys):
        # Raw unmirrored donor/sample counts (honest 6 left / 2 right reporting)
        raw_labels = atlas.label_samples(raw_annot[donor], tolerance=2)
        r_labs, r_num = np.unique(raw_labels["label"], return_counts=True)
        for rid, cnt in zip(r_labs, r_num):
            pos = id_to_pos.get(int(rid))
            if pos is not None:
                raw_counts[pos, d_idx] = int(cnt)

        # Mirrored expression pipeline (identical to abagen.get_expression_data defaults)
        labels = atlas.label_samples(mir_annot[donor], tolerance=2)
        nz = np.asarray(labels != 0).squeeze()
        if nz.sum() == 0:
            continue
        sub_micro = base_micro[donor].loc[nz].astype(np.float64)
        sub_labels = labels.loc[nz]

        # Sample normalization (SRS) then Gene normalization (SRS)
        sub_micro = correct.normalize_expression(sub_micro.T, norm="srs", ignore_warn=True).T
        sub_micro = correct.normalize_expression(sub_micro, norm="srs", structures=None, ignore_warn=True)

        m_labs, m_num = np.unique(sub_labels["label"], return_counts=True)
        for rid, cnt in zip(m_labs, m_num):
            pos = id_to_pos.get(int(rid))
            if pos is not None:
                mir_counts[pos, d_idx] = int(cnt)

        merged = (
            pd.merge(sub_micro, sub_labels, on="sample_id")
            .set_index("label")
            .rename_axis("gene_symbol", axis=1)
        )
        per_donor[donor] = merged

    expr = samples_.aggregate_samples(
        per_donor,
        labels=all_labels,
        region_agg="donors",
        agg_metric="mean",
        return_donors=False,
    )
    raw_samples = [int(x) for x in raw_counts.sum(axis=1)]
    raw_donors = [int(x) for x in (raw_counts > 0).sum(axis=1)]
    mir_donors = [int(x) for x in (mir_counts > 0).sum(axis=1)]
    del per_donor
    gc.collect()
    return expr, raw_samples, raw_donors, mir_donors


def pack_bgex01(
    atlas_id: str,
    region_ids: list[int],
    genes: list[str],
    expr_df: pd.DataFrame,
    raw_samples: list[int],
    raw_donors: list[int],
    mir_donors: list[int],
) -> bytes:
    """Encode gene-major BGEX01 gzipped binary payload."""
    aligned = expr_df.reindex(index=region_ids, columns=genes)
    mat = aligned.to_numpy(dtype=np.float64)
    mat_t = mat.T

    q = np.full(mat_t.shape, 255, dtype=np.uint8)
    valid = np.isfinite(mat_t)
    clipped = np.clip(mat_t[valid], 0.0, 1.0)
    q[valid] = np.rint(clipped * 250.0).astype(np.uint8)

    header_obj = {
        "atlasId": atlas_id,
        "nRegions": len(region_ids),
        "nGenes": len(genes),
        "scaleMax": 250,
        "missingByte": 255,
        "regionIds": region_ids,
        "rawSampleCounts": raw_samples,
        "rawDonorCounts": raw_donors,
        "mirroredDonorCounts": mir_donors,
    }
    header_bytes = json.dumps(header_obj, separators=(",", ":")).encode("utf8")
    prefix = b"BGEX01" + struct.pack("<HI", 1, len(header_bytes))
    pad_len = (4 - ((len(prefix) + len(header_bytes)) % 4)) % 4
    raw_blob = prefix + header_bytes + (b"\x00" * pad_len) + q.tobytes(order="C")
    return gzip.compress(raw_blob, compresslevel=6, mtime=0)


def main() -> None:
    only_ids = [arg for arg in sys.argv[1:] if arg in HUMAN_ATLAS_IDS]
    target_ids = only_ids if only_ids else HUMAN_ATLAS_IDS

    ABAGEN_CACHE.mkdir(parents=True, exist_ok=True)
    GENES_DIR.mkdir(parents=True, exist_ok=True)

    print("1/3 Verifying official 6-donor Allen Human Brain Atlas cache...", flush=True)
    files = abagen.fetch_microarray(data_dir=str(ABAGEN_CACHE), donors="all", verbose=1)
    print(f"    AHBA donors cached: {sorted(files.keys())}", flush=True)

    print("2/3 Collapsing AHBA probes once across all 6 donors (Arnatkeviciute 2019 + diff_stability)...", flush=True)
    base_micro, mir_annot, raw_annot = prepare_ahba_collapsed(files)
    canonical_genes = sorted(str(g) for g in next(iter(base_micro.values())).columns)
    print(f"    Canonical AHBA genes: {len(canonical_genes)}", flush=True)

    existing_index_path = OUT_DIR / "genes-index.json"
    existing_index = (
        json.loads(existing_index_path.read_text(encoding="utf8"))
        if only_ids and existing_index_path.is_file()
        else None
    )
    atlas_manifest: dict[str, dict[str, Any]] = dict(existing_index["atlases"]) if existing_index else {}
    stability_accum: dict[str, list[float]] = {}

    for idx, aid in enumerate(target_ids, 1):
        print(f"3/3 [{idx}/{len(target_ids)}] Parcellating {aid}...", flush=True)
        nii, info_df, region_ids = build_atlas_nifti_and_info(aid, ABAGEN_CACHE)
        expr, raw_samples, raw_donors, mir_donors = parcellate_atlas_expression(
            nii, info_df, region_ids, base_micro, mir_annot, raw_annot
        )
        if aid in ("aal3", "desikan-killiany"):
            stds = expr.reindex(columns=canonical_genes).std(axis=0, skipna=True)
            for g, s in stds.dropna().items():
                stability_accum.setdefault(str(g), []).append(float(s))

        blob = pack_bgex01(aid, region_ids, canonical_genes, expr, raw_samples, raw_donors, mir_donors)
        out_path = GENES_DIR / f"{aid}.bin.gz"
        out_path.write_bytes(blob)

        covered = int(expr.notna().any(axis=1).sum())
        raw_covered = sum(1 for x in raw_samples if x > 0)
        atlas_manifest[aid] = {
            "file": f"genes/{aid}.bin.gz",
            "bytes": len(blob),
            "sha256": hashlib.sha256(blob).hexdigest(),
            "nRegions": len(region_ids),
            "coveredRegions": covered,
            "rawCoveredRegions": raw_covered,
        }
        print(
            f"    -> {out_path.name}: {len(blob)/1024/1024:.2f} MiB, "
            f"covered={covered}/{len(region_ids)} (raw unmirrored={raw_covered})",
            flush=True,
        )
        del expr
        gc.collect()

    gene_set_lookup = set(canonical_genes)
    all_sets = []
    for raw_set in CURATED_NEURO_SETS + extract_enigma_risk_genes():
        matched = [g for g in raw_set["genes"] if g in gene_set_lookup]
        if matched:
            all_sets.append({**raw_set, "genes": matched, "totalDeclared": len(raw_set["genes"])})

    featured = [g for g in CURATED_FEATURED_GENES if g["symbol"] in gene_set_lookup]
    high_var = (
        existing_index["highVarianceSample"]
        if existing_index and not stability_accum
        else [g for g, _ in sorted(((g, float(np.mean(v))) for g, v in stability_accum.items() if v), key=lambda kv: -kv[1])[:24]]
    )

    index_obj = {
        "schema_version": 1,
        "format": "BGEX01",
        "source": "Allen Human Brain Atlas (Hawrylycz et al., 2012, Nature) via abagen v0.1.3 (Markello et al., 2021, eLife)",
        "pipeline": {
            "ibf_threshold": 0.5,
            "probe_selection": "diff_stability",
            "reannotated": "Arnatkeviciute et al. (2019)",
            "sample_norm": "srs",
            "gene_norm": "srs",
            "lr_mirror": "bidirectional",
            "donors": {"total": 6, "leftHemisphere": 6, "rightHemisphere": 2},
        },
        "nGenes": len(canonical_genes),
        "genes": canonical_genes,
        "featuredGenes": featured,
        "geneSets": all_sets,
        "highVarianceSample": high_var,
        "atlases": atlas_manifest,
    }
    idx_bytes = (json.dumps(index_obj, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf8")
    (OUT_DIR / "genes-index.json").write_bytes(idx_bytes)
    print(
        f"Done! genes-index.json ({len(idx_bytes)/1024:.1f} KiB) with "
        f"{len(canonical_genes)} genes & {len(all_sets)} gene sets across {len(atlas_manifest)} atlases.",
        flush=True,
    )


if __name__ == "__main__":
    main()
