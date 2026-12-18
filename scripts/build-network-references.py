#!/usr/bin/env python3
"""Fetch pinned Network Correspondence Toolbox (NCT) v1.1.0 atlases and precompute
8-scheme functional network overlaps for all 9 built-in human gray-matter atlases.

Schemes produced (in canonical display order):
  1. yeo7      - Yeo et al., 2011 (7 cortical networks, 1 mm LiberalMask, preserved)
  2. yeo17     - Yeo et al., 2011 (17 cortical networks, 1 mm LiberalMask, preserved)
  3. du15      - Du et al., 2024 (DU15NET, 15 cortical networks; label 16 NONE -> 0)
  4. cabnp12   - Ji et al., 2019 (CAB-NP 12 cortical networks on Glasser 360)
  5. kong17    - Kong et al., 2021 (17 cortical networks via AS400K17 assignment)
  6. gordon17  - Gordon et al., 2017 MSC (17 cortical networks via EG17)
  7. shen8     - Shen et al., 2013 / Finn et al., 2015 (8 whole-brain networks,
                 unmasked to retain subcortex & cerebellum)
  8. shirer13  - Shirer et al., 2012 Stanford FIND Lab (13 cortical networks in NCT
                 WS90_14; raw label 3 Basal Ganglia absent in NCT, compacted 1..13)

Outputs:
  - public/analysis/decoder/{du15,cabnp12,kong17,gordon17,shen8,shirer13}-2mm.nii.gz
  - public/analysis/network-overlap.json        (Schaefer 100: volume + fsLR32k + fsaverage5)
  - public/analysis/precompute-manifest.json    (updated network_sha256)
  - public/atlases/<id>/network-overlap.json    (8 extra human gray-matter atlases)
  - public/atlases/<id>/analysis-manifest.json  (updated network_sha256)
  - public/analysis/NCT-LICENSE.txt
  - public/analysis/NCT-SOURCES.txt
"""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import urllib.request
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy.io import loadmat


REPO_ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = REPO_ROOT / ".cache" / "nct-v1.1.0"
PUBLIC_DIR = REPO_ROOT / "public"
ANALYSIS_DIR = PUBLIC_DIR / "analysis"
DECODER_DIR = ANALYSIS_DIR / "decoder"
SURFACE_DIR = PUBLIC_DIR / "surface"
ATLASES_DIR = PUBLIC_DIR / "atlases"

NCT_DATA_TAG = "v1.1.0"
NCT_DATA_BASE = (
    f"https://raw.githubusercontent.com/rubykong/cbig_network_correspondence_data/{NCT_DATA_TAG}/"
)
NCT_CODE_LICENCE_URL = (
    "https://raw.githubusercontent.com/rubykong/cbig_network_correspondence/master/LICENCE"
)
CBIG_FSAVG5_BASE = (
    "https://raw.githubusercontent.com/ThomasYeoLab/CBIG/master/"
    "stable_projects/brain_parcellation/Schaefer2018_LocalGlobal/"
    "Parcellations/FreeSurfer5.3/fsaverage5/surf/"
)

EXTRA_HUMAN_ATLAS_IDS = [
    "anatomical-mni152",
    "aal3",
    "brainnetome246",
    "glasser360",
    "brodmann",
    "schaefer200",
    "desikan-killiany",
    "destrieux2009",
]

YEO_SHORT_LABELS = {
    "yeo7": {
        1: ("Vis", "视觉"),
        2: ("SM", "躯体运动"),
        3: ("DAN", "背侧注意"),
        4: ("SVAN", "显著/腹侧"),
        5: ("Limbic", "边缘"),
        6: ("Control", "控制"),
        7: ("Default", "默认"),
    },
    "yeo17": {
        1: ("Vis A", "视觉 A"),
        2: ("Vis B", "视觉 B"),
        3: ("SM A", "躯体运动 A"),
        4: ("SM B", "躯体运动 B"),
        5: ("DAN A", "背侧注意 A"),
        6: ("DAN B", "背侧注意 B"),
        7: ("SVAN A", "显著/腹侧 A"),
        8: ("SVAN B", "显著/腹侧 B"),
        9: ("Limbic A", "边缘 A"),
        10: ("Limbic B", "边缘 B"),
        11: ("Ctrl C", "控制 C"),
        12: ("Ctrl A", "控制 A"),
        13: ("Ctrl B", "控制 B"),
        14: ("TempPar", "颞顶"),
        15: ("DMN C", "默认 C"),
        16: ("DMN A", "默认 A"),
        17: ("DMN B", "默认 B"),
    },
}

NCT_SCHEME_SPECS = [
    {
        "key": "du15",
        "name": "DU15NET",
        "year": 2024,
        "scope": "cortical",
        "nct_name": "DU15NET",
        "nct_category": "Du",
        "has_assignment": False,
        "drop_labels": {16},
        "decoder_file": "du15-2mm.nii.gz",
        "citation": "Du et al. (2024), Journal of Neurophysiology (Buckner Lab)",
        "source_url": "https://github.com/Buckner-Lab/PrecisionNetworkMapping",
        "resolution_note_zh": "NCT v1.1.0 FSLMNI2mm（2 mm 体素参照，标签 16 NONE 归入未覆盖低信噪比皮层）",
        "resolution_note_en": "NCT v1.1.0 FSLMNI2mm (2 mm volumetric; label 16 NONE mapped to uncovered low-SNR cortex)",
        # Official RGB from Buckner-Lab/PrecisionNetworkMapping MSHBM/ColorMap_15.txt
        "networks": [
            (1, "Visual Peripheral (VIS-P)", "周边视觉 (VIS-P)", "VIS-P", "周边视觉", "#aa467d", "VIS-P"),
            (2, "Cingulo-Opercular (CG-OP)", "扣带-岛盖 (CG-OP)", "CG-OP", "扣带-岛盖", "#b859fb", "CG-OP"),
            (3, "Default Network B (DN-B)", "默认网络 B (DN-B)", "DN-B", "默认 B", "#cd3d4d", "DN-B"),
            (4, "Somatomotor B (SMOT-B)", "躯体运动 B (SMOT-B)", "SMOT-B", "运动 B", "#1bb3f2", "SMOT-B"),
            (5, "Auditory (AUD)", "听觉网络 (AUD)", "AUD", "听觉", "#d2b86f", "AUD"),
            (6, "Premotor-Posterior Parietal Rostral (PM-PPr)", "前运动-后顶叶吻侧 (PM-PPr)", "PM-PPr", "前运动-顶", "#42e7ce", "PM-PPr"),
            (7, "Dorsal Attention B (dATN-B)", "背侧注意 B (dATN-B)", "dATN-B", "背注意 B", "#62ce3d", "dATN-B"),
            (8, "Somatomotor A (SMOT-A)", "躯体运动 A (SMOT-A)", "SMOT-A", "运动 A", "#4991af", "SMOT-A"),
            (9, "Language (LANG)", "语言网络 (LANG)", "LANG", "语言", "#0b2fff", "LANG"),
            (10, "Frontoparietal B (FPN-B)", "额顶控制 B (FPN-B)", "FPN-B", "额顶 B", "#d6cc00", "FPN-B"),
            (11, "Frontoparietal A (FPN-A)", "额顶控制 A (FPN-A)", "FPN-A", "额顶 A", "#f09321", "FPN-A"),
            (12, "Dorsal Attention A (dATN-A)", "背侧注意 A (dATN-A)", "dATN-A", "背注意 A", "#0a7021", "dATN-A"),
            (13, "Visual Central (VIS-C)", "中央视觉 (VIS-C)", "VIS-C", "中央视觉", "#771185", "VIS-C"),
            (14, "Salience / Parietal Memory (SAL/PMN)", "显著/顶叶记忆 (SAL/PMN)", "SAL/PMN", "显著/记忆", "#eb8fd1", "SAL/PMN"),
            (15, "Default Network A (DN-A)", "默认网络 A (DN-A)", "DN-A", "默认 A", "#643149", "DN-A"),
        ],
    },
    {
        "key": "cabnp12",
        "name": "CAB-NP 12",
        "year": 2019,
        "scope": "cortical",
        "nct_name": "MG360J12",
        "nct_category": "Glasser",
        "has_assignment": False,
        "drop_labels": set(),
        "decoder_file": "cabnp12-2mm.nii.gz",
        "citation": "Ji et al. (2019), NeuroImage (Cole–Anticevic on Glasser 360)",
        "source_url": "https://github.com/ColeLab/ColeAnticevicNetPartition",
        "resolution_note_zh": "NCT v1.1.0 FSLMNI2mm（2 mm，Glasser 360 皮层分区映射，仅覆盖大脑皮层）",
        "resolution_note_en": "NCT v1.1.0 FSLMNI2mm (2 mm; cortical-only Glasser 360 projection)",
        # Official RGB from ColeLab/ColeAnticevicNetPartition LabelKey.txt
        "networks": [
            (1, "Primary Visual (Visual1)", "初级视觉 (Visual1)", "Vis1", "视觉 1", "#0000ff", "Visual1"),
            (2, "Secondary Visual (Visual2)", "次级视觉 (Visual2)", "Vis2", "视觉 2", "#6400ff", "Visual2"),
            (3, "Somatomotor", "躯体运动网络", "SM", "躯体运动", "#00b8c8", "Somatomotor"),
            (4, "Cingulo-Opercular", "扣带-岛盖网络", "CO", "扣带-岛盖", "#990099", "CingOperc"),
            (5, "Dorsal Attention", "背侧注意网络", "DAN", "背侧注意", "#18b830", "DorsAttn"),
            (6, "Language", "语言网络", "Lang", "语言", "#009b9b", "Language"),
            (7, "Frontoparietal", "额顶控制网络", "FPN", "额顶控制", "#d9c300", "FrontPar"),
            (8, "Auditory", "听觉网络", "Aud", "听觉", "#e03ce0", "Auditory"),
            (9, "Default", "默认网络", "DMN", "默认", "#e62424", "Default"),
            (10, "Posterior Multimodal", "后部多模态网络", "PostMulti", "后多模态", "#b15928", "PostMulti"),
            (11, "Ventral Multimodal", "腹侧多模态网络", "VentMulti", "腹多模态", "#ff9d00", "VentMulti"),
            (12, "Orbito-Affective", "眶额情感网络", "OrbAff", "眶额情感", "#417d00", "OrbitAffective"),
        ],
    },
    {
        "key": "kong17",
        "name": "Kong 17",
        "year": 2021,
        "scope": "cortical",
        "nct_name": "AS400K17",
        "nct_category": "YeoLab",
        "has_assignment": True,
        "drop_labels": set(),
        "decoder_file": "kong17-2mm.nii.gz",
        "citation": "Kong et al. (2021), Cerebral Cortex (Schaefer 400 + Kong 17)",
        "source_url": "https://github.com/ThomasYeoLab/CBIG/tree/master/stable_projects/brain_parcellation/Kong2022_ArealMSHBM",
        "resolution_note_zh": "NCT v1.1.0 FSLMNI2mm（2 mm，Schaefer 400 映射至 Kong 17 皮层网络；拆分语言与听觉，不单设边缘网络）",
        "resolution_note_en": "NCT v1.1.0 FSLMNI2mm (2 mm; Schaefer 400 assigned to Kong 17 cortical networks with Language & Auditory, no separate Limbic network)",
        "networks": [
            (1, "Default A", "默认网络 A", "DMN A", "默认 A", "#d9b800", "DefaultA"),
            (2, "Default B", "默认网络 B", "DMN B", "默认 B", "#cd3e4e", "DefaultB"),
            (3, "Default C", "默认网络 C", "DMN C", "默认 C", "#1c2899", "DefaultC"),
            (4, "Language", "语言网络", "Lang", "语言", "#0c42ff", "Language"),
            (5, "Control A", "控制网络 A", "Ctrl A", "控制 A", "#e69422", "ControlA"),
            (6, "Control B", "控制网络 B", "Ctrl B", "控制 B", "#87324a", "ControlB"),
            (7, "Control C", "控制网络 C", "Ctrl C", "控制 C", "#778cb0", "ControlC"),
            (8, "Salience / Ventral Attention A", "显著 / 腹侧注意 A", "SVAN A", "显著 A", "#c43afa", "Sal/VenAttnA"),
            (9, "Salience / Ventral Attention B", "显著 / 腹侧注意 B", "SVAN B", "显著 B", "#f27cc8", "Sal/VenAttnB"),
            (10, "Dorsal Attention A", "背侧注意网络 A", "DAN A", "背注意 A", "#4a9b3c", "DorsAttnA"),
            (11, "Dorsal Attention B", "背侧注意网络 B", "DAN B", "背注意 B", "#00760e", "DorsAttnB"),
            (12, "Auditory", "听觉网络", "Aud", "听觉", "#c79e4a", "Auditory"),
            (13, "Somatomotor A", "躯体运动网络 A", "SM A", "运动 A", "#4682b4", "SomatomotorA"),
            (14, "Somatomotor B", "躯体运动网络 B", "SM B", "运动 B", "#2acca4", "SomatomotorB"),
            (15, "Visual A", "视觉网络 A", "Vis A", "视觉 A", "#781286", "VisualA"),
            (16, "Visual B", "视觉网络 B", "Vis B", "视觉 B", "#e02b2b", "VisualB"),
            (17, "Visual C", "视觉网络 C", "Vis C", "视觉 C", "#9b56a8", "VisualC"),
        ],
    },
    {
        "key": "gordon17",
        "name": "Gordon 17",
        "year": 2017,
        "scope": "cortical",
        "nct_name": "EG17",
        "nct_category": "WashU",
        "has_assignment": False,
        "drop_labels": set(),
        "decoder_file": "gordon17-2mm.nii.gz",
        "citation": "Gordon et al. (2017), Neuron (Midnight Scan Club 17 Networks)",
        "source_url": "https://github.com/rubykong/cbig_network_correspondence",
        "resolution_note_zh": "NCT v1.1.0 FSLMNI2mm（2 mm，Gordon 2017 MSC 17 套皮层网络）",
        "resolution_note_en": "NCT v1.1.0 FSLMNI2mm (2 mm; Gordon 2017 Midnight Scan Club 17 cortical networks)",
        "networks": [
            (1, "Default", "默认网络", "DMN", "默认", "#dc2626", "Default"),
            (2, "Lateral Visual", "外侧视觉网络", "LatVis", "外侧视觉", "#2563eb", "LatVis"),
            (3, "Frontoparietal", "额顶控制网络", "FPN", "额顶控制", "#eab308", "FrontPar"),
            (4, "Medial Visual", "内侧视觉网络", "MedVis", "内侧视觉", "#6d28d9", "MedVis"),
            (5, "Dorsal Attention", "背侧注意网络", "DAN", "背侧注意", "#16a34a", "DorsAttn"),
            (6, "Premotor", "前运动网络", "Premotor", "前运动", "#ec4899", "Premotor"),
            (7, "Language", "语言网络", "Lang", "语言", "#0d9488", "Language"),
            (8, "Salience", "显著性网络", "Salience", "显著性", "#1f2937", "Salience"),
            (9, "Cingulo-Opercular", "扣带-岛盖网络", "CO", "扣带-岛盖", "#7c3aed", "CingOperc"),
            (10, "Hand Somatomotor", "手部躯体运动", "HandSM", "手运动", "#06b6d4", "HandSM"),
            (11, "Face Somatomotor", "面部躯体运动", "FaceSM", "面运动", "#f97316", "FaceSM"),
            (12, "Auditory", "听觉网络", "Aud", "听觉", "#a855f7", "Auditory"),
            (13, "Anterior MTL", "前内侧颞叶网络", "AntMTL", "前颞内侧", "#78716c", "AntMTL"),
            (14, "Posterior MTL", "后内侧颞叶网络", "PostMTL", "后颞内侧", "#92400e", "PostMTL"),
            (15, "Parietal Memory", "顶叶记忆网络", "PMN", "顶叶记忆", "#0284c7", "ParMemory"),
            (16, "Contextual Association", "情景联结网络", "Context", "情景联结", "#4f46e5", "Context"),
            (17, "Foot Somatomotor", "足部躯体运动", "FootSM", "足运动", "#65a30d", "FootSM"),
        ],
    },
    {
        "key": "shen8",
        "name": "Shen 8",
        "year": 2013,
        "scope": "whole-brain",
        "nct_name": "XS268_8",
        "nct_category": "Shen",
        "has_assignment": True,
        "drop_labels": set(),
        "decoder_file": "shen8-2mm.nii.gz",
        "citation": "Shen et al. (2013), NeuroImage; Finn et al. (2015), Nature Neuroscience",
        "source_url": "https://github.com/rubykong/cbig_network_correspondence",
        "resolution_note_zh": "NCT v1.1.0 FSLMNI2mm（2 mm，保留未裁切全脑范围；其中第 8 网络 SalSubcor 合并了 Shen 10 的显著性皮层、皮层下核团与小脑共 90 个分区）",
        "resolution_note_en": "NCT v1.1.0 FSLMNI2mm (2 mm; unmasked whole-brain reference; network #8 SalSubcor combines Shen 10's salience cortex, subcortex, and cerebellum — 90/268 parcels)",
        "networks": [
            (1, "Medial Frontal", "内侧额叶网络", "MedFront", "内侧额叶", "#e11d48", "MedFront"),
            (2, "Frontoparietal", "额顶控制网络", "FPN", "额顶控制", "#f59e0b", "FrontPar"),
            (3, "Default Mode", "默认模式网络", "DMN", "默认", "#dc2626", "Default"),
            (4, "Motor", "运动网络", "Motor", "运动", "#0284c7", "Motor"),
            (5, "Visual I (Visual A)", "视觉网络 I", "Vis A", "视觉 I", "#7c3aed", "VisualA"),
            (6, "Visual II (Visual B)", "视觉网络 II", "Vis B", "视觉 II", "#4f46e5", "VisualB"),
            (7, "Visual Association", "视觉联合网络", "VisAssoc", "视觉联合", "#9333ea", "VisAssoc"),
            (8, "Salience / Subcortical-Cerebellum (SalSubcor)", "显著 / 皮层下-小脑网络", "Sal/Subcor", "显著/皮层下", "#0d9488", "SalSubcor"),
        ],
    },
    {
        "key": "shirer13",
        "name": "Shirer 13",
        "year": 2012,
        "scope": "cortico-cerebellar",
        "nct_name": "WS90_14",
        "nct_category": "Shirer",
        "has_assignment": False,
        "drop_labels": set(),
        "compact_raw_labels": [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
        "decoder_file": "shirer13-2mm.nii.gz",
        "citation": "Shirer et al. (2012), Cerebral Cortex (Stanford FIND Lab; 13 networks in NCT)",
        "source_url": "https://findlab.stanford.edu/functional_ROIs.html",
        "resolution_note_zh": "NCT v1.1.0 FSLMNI2mm（2 mm；NCT 整理版含 13 个 FIND 网络，覆盖皮层及部分小脑/丘脑节点，不含原第 14 基底节网络）",
        "resolution_note_en": "NCT v1.1.0 FSLMNI2mm (2 mm; NCT distribution contains 13 FIND networks covering cortex plus cerebellar/thalamic ROIs, omitting Basal Ganglia)",
        "networks": [
            (1, "Anterior Salience", "前显著性网络", "AntSal", "前显著", "#c026d3", "AntSal"),
            (2, "Auditory", "听觉网络", "Aud", "听觉", "#ca8a04", "Auditory"),
            (3, "Dorsal DMN", "背侧默认网络", "dDMN", "背默认", "#dc2626", "DorsalDMN"),
            (4, "Higher Visual", "高级视觉网络", "HighVis", "高视觉", "#7c3aed", "HighVisual"),
            (5, "Language", "语言网络", "Lang", "语言", "#2563eb", "Language"),
            (6, "Left Executive Control (LECN)", "左执行控制 (LECN)", "LECN", "左执控", "#ea580c", "LECN"),
            (7, "Posterior Salience", "后显著性网络", "PostSal", "后显著", "#ec4899", "PostSal"),
            (8, "Precuneus", "楔前叶网络", "Precun", "楔前叶", "#b91c1c", "Precuneus"),
            (9, "Primary Visual", "初级视觉网络", "PrimVis", "初视觉", "#4f46e5", "PrimVisual"),
            (10, "Right Executive Control (RECN)", "右执行控制 (RECN)", "RECN", "右执控", "#d97706", "RECN"),
            (11, "Sensorimotor", "感觉运动网络", "SM", "感觉运动", "#0284c7", "Sensorimotor"),
            (12, "Ventral DMN", "腹侧默认网络", "vDMN", "腹默认", "#9f1239", "VentralDMN"),
            (13, "Visuospatial", "视空间注意网络", "VisSpat", "视空间", "#16a34a", "Visuospatial"),
        ],
    },
]


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def ensure_downloaded(url: str, dst: Path) -> Path:
    if not dst.exists():
        dst.parent.mkdir(parents=True, exist_ok=True)
        print(f"[download] {url} -> {dst.relative_to(REPO_ROOT)}")
        urllib.request.urlretrieve(url, dst)
    return dst


def fetch_all_inputs() -> None:
    ensure_downloaded(NCT_CODE_LICENCE_URL, CACHE_DIR / "NCT-LICENCE.txt")
    for side in ("lh", "rh"):
        ensure_downloaded(f"{CBIG_FSAVG5_BASE}{side}.white", CACHE_DIR / "fsavg5" / f"{side}.white")
    for spec in NCT_SCHEME_SPECS:
        cat = spec["nct_category"]
        name = spec["nct_name"]
        for rel in (
            f"atlases/FSLMNI2mm/{cat}/{name}.nii.gz",
            f"atlases/fs_LR_32k/{cat}/{name}.mat",
            f"atlases/fsaverage6/{cat}/{name}.mat",
            f"network_names/{name}",
        ):
            ensure_downloaded(NCT_DATA_BASE + rel, CACHE_DIR / rel)
        if spec["has_assignment"]:
            rel = f"network_assignment/{name}.mat"
            ensure_downloaded(NCT_DATA_BASE + rel, CACHE_DIR / rel)


def remap_label_array(raw: np.ndarray, spec: dict, mapping: np.ndarray | None) -> np.ndarray:
    arr = np.rint(np.asarray(raw, dtype=np.float64)).astype(np.int32)
    out = np.zeros(arr.shape, dtype=np.uint8)
    if mapping is not None:
        lut = np.zeros(int(len(mapping)) + 1, dtype=np.uint8)
        lut[1:] = mapping.astype(np.uint8)
        valid = (arr >= 0) & (arr <= len(mapping))
        out[valid] = lut[arr[valid]]
    elif spec.get("compact_raw_labels"):
        raw_list = spec["compact_raw_labels"]
        max_raw = max(raw_list)
        lut = np.zeros(max_raw + 1, dtype=np.uint8)
        for compact_id, raw_id in enumerate(raw_list, start=1):
            lut[raw_id] = compact_id
        valid = (arr >= 0) & (arr <= max_raw)
        out[valid] = lut[arr[valid]]
    else:
        max_id = len(spec["networks"])
        valid = (arr >= 1) & (arr <= max_id)
        for dropped in spec.get("drop_labels", set()):
            valid &= arr != dropped
        out[valid] = arr[valid].astype(np.uint8)
    return out


def save_deterministic_nifti_gz(data_u8: np.ndarray, affine: np.ndarray, out_path: Path) -> bytes:
    img = nib.Nifti1Image(np.ascontiguousarray(data_u8, dtype=np.uint8), affine)
    img.header.set_data_dtype(np.uint8)
    img.set_qform(affine, code=4)
    img.set_sform(affine, code=4)
    bio = io.BytesIO()
    file_map = img.make_file_map({"image": bio, "header": bio})
    img.to_file_map(file_map)
    raw_nii = bio.getvalue()
    gz_bytes = gzip.compress(raw_nii, compresslevel=9, mtime=0)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(gz_bytes)
    return gz_bytes


def build_reference_metadata(spec: dict) -> dict:
    return {
        "name": spec["name"],
        "year": spec["year"],
        "scope": spec["scope"],
        "nct_name": spec["nct_name"],
        "citation": spec["citation"],
        "source_url": spec["source_url"],
        "resolution_note_zh": spec["resolution_note_zh"],
        "resolution_note_en": spec["resolution_note_en"],
        "networks": [
            {
                "id": nid,
                "name_en": name_en,
                "name_zh": name_zh,
                "short_en": short_en,
                "short_zh": short_zh,
                "color": hex_color,
                "source_label": source_label,
            }
            for (nid, name_en, name_zh, short_en, short_zh, hex_color, source_label) in spec["networks"]
        ],
    }


def enrich_yeo_references(existing_refs: dict) -> dict:
    refs = {}
    for key in ("yeo7", "yeo17"):
        base = json.loads(json.dumps(existing_refs[key]))
        base["scope"] = "cortical"
        base["citation"] = "Yeo et al. (2011), Journal of Neurophysiology (CBIG 1 mm LiberalMask)"
        base["source_url"] = (
            "https://github.com/ThomasYeoLab/CBIG/tree/master/"
            "stable_projects/brain_parcellation/Yeo2011_fcMRI_clustering"
        )
        base["resolution_note_zh"] = "Yeo 2011 原始 1 mm LiberalMask（皮层扩张掩码）"
        base["resolution_note_en"] = "Original Yeo 2011 1 mm LiberalMask (dilated cortical mask)"
        for row in base["networks"]:
            short_en, short_zh = YEO_SHORT_LABELS[key][int(row["id"])]
            row["short_en"] = short_en
            row["short_zh"] = short_zh
        refs[key] = base
    for spec in NCT_SCHEME_SPECS:
        refs[spec["key"]] = build_reference_metadata(spec)
    return refs


def load_nct_references() -> tuple[dict, dict, dict, dict]:
    """Return (vol_refs, fslr_refs, fsavg5_refs, source_hashes)."""
    vol_refs: dict[str, dict] = {}
    fslr_refs: dict[str, dict] = {}
    fsavg5_refs: dict[str, dict] = {}
    source_hashes: dict[str, str] = {}

    for spec in NCT_SCHEME_SPECS:
        key = spec["key"]
        cat = spec["nct_category"]
        name = spec["nct_name"]
        expected_n = len(spec["networks"])

        mapping = None
        if spec["has_assignment"]:
            assign_path = CACHE_DIR / f"network_assignment/{name}.mat"
            source_hashes[f"network_assignment/{name}.mat"] = sha256_bytes(assign_path.read_bytes())
            mapping = loadmat(assign_path)["mapping"].ravel().astype(np.int32)

        # Verify NCT network_names matches our definition count & source_label order
        names_path = CACHE_DIR / f"network_names/{name}"
        nct_names = [line.strip() for line in names_path.read_text(encoding="utf-8").splitlines() if line.strip()]
        if spec.get("drop_labels"):
            nct_names = [nm for idx, nm in enumerate(nct_names, start=1) if idx not in spec["drop_labels"]]
        expected_source_labels = [row[6] for row in spec["networks"]]
        assert nct_names == expected_source_labels, (
            f"NCT network_names mismatch for {name}: got {nct_names}, expected {expected_source_labels}"
        )

        # 1. Volumetric FSLMNI2mm
        vol_rel = f"atlases/FSLMNI2mm/{cat}/{name}.nii.gz"
        vol_path = CACHE_DIR / vol_rel
        source_hashes[vol_rel] = sha256_bytes(vol_path.read_bytes())
        img = nib.load(vol_path)
        raw_vol = np.squeeze(np.asarray(img.dataobj))
        assert raw_vol.ndim == 3, f"Expected 3D volume for {name}, got {raw_vol.shape}"
        remapped_vol = remap_label_array(raw_vol, spec, mapping)
        unique_vol = set(int(v) for v in np.unique(remapped_vol))
        assert unique_vol == set(range(expected_n + 1)), (
            f"Unexpected remapped volume labels for {key}: {sorted(unique_vol)}"
        )

        decoder_out = DECODER_DIR / spec["decoder_file"]
        gz_bytes = save_deterministic_nifti_gz(remapped_vol, img.affine, decoder_out)
        vol_refs[key] = {
            "data": remapped_vol,
            "affine": np.asarray(img.affine, dtype=np.float64),
            "inv_affine": np.linalg.inv(np.asarray(img.affine, dtype=np.float64)),
            "count": expected_n,
            "decoder_file": spec["decoder_file"],
            "decoder_sha256": sha256_bytes(gz_bytes),
            "decoder_bytes": len(gz_bytes),
        }
        print(
            f"[nct-vol] {key:8s} ({name:8s}) -> {spec['decoder_file']} "
            f"({len(gz_bytes)/1024:.1f} KiB, labels=1..{expected_n})"
        )

        # 2. Surface fs_LR_32k (32,492 verts/hemi)
        fslr_rel = f"atlases/fs_LR_32k/{cat}/{name}.mat"
        fslr_path = CACHE_DIR / fslr_rel
        source_hashes[fslr_rel] = sha256_bytes(fslr_path.read_bytes())
        mat_32k = loadmat(fslr_path)
        lh_32k = remap_label_array(mat_32k["lh_labels"].ravel(), spec, mapping)
        rh_32k = remap_label_array(mat_32k["rh_labels"].ravel(), spec, mapping)
        assert len(lh_32k) == 32492 and len(rh_32k) == 32492
        fslr_refs[key] = {"left": lh_32k, "right": rh_32k, "count": expected_n}

        # 3. Surface fsaverage5 (first 10,242 verts of fsaverage6 40,962)
        fs6_rel = f"atlases/fsaverage6/{cat}/{name}.mat"
        fs6_path = CACHE_DIR / fs6_rel
        source_hashes[fs6_rel] = sha256_bytes(fs6_path.read_bytes())
        mat_fs6 = loadmat(fs6_path)
        lh_fs5 = remap_label_array(mat_fs6["lh_labels"].ravel()[:10242], spec, mapping)
        rh_fs5 = remap_label_array(mat_fs6["rh_labels"].ravel()[:10242], spec, mapping)
        assert len(lh_fs5) == 10242 and len(rh_fs5) == 10242
        fsavg5_refs[key] = {"left": lh_fs5, "right": rh_fs5, "count": expected_n}

    return vol_refs, fslr_refs, fsavg5_refs, source_hashes


def sample_volume_overlap(
    world_xyz: np.ndarray,
    voxel_vol: float,
    ref: dict,
) -> dict:
    """Sample reference 2 mm grid at native ROI voxel centres using IEEE rint."""
    n_vox = len(world_xyz)
    inv_aff = ref["inv_affine"]
    ref_data = ref["data"]
    rx, ry, rz = ref_data.shape
    net_count = ref["count"]

    ijk = np.rint(world_xyz @ inv_aff[:3, :3].T + inv_aff[:3, 3]).astype(np.int64)
    in_bounds = (
        (ijk[:, 0] >= 0) & (ijk[:, 0] < rx) &
        (ijk[:, 1] >= 0) & (ijk[:, 1] < ry) &
        (ijk[:, 2] >= 0) & (ijk[:, 2] < rz)
    )
    sampled = np.zeros(n_vox, dtype=np.uint8)
    if np.any(in_bounds):
        ib = ijk[in_bounds]
        sampled[in_bounds] = ref_data[ib[:, 0], ib[:, 1], ib[:, 2]]

    counts = np.bincount(sampled, minlength=net_count + 1)
    overlaps = []
    for nid in range(1, net_count + 1):
        cnt = int(counts[nid])
        if cnt > 0:
            overlaps.append({
                "id": nid,
                "fraction": float(cnt / n_vox),
                "measure": float(cnt * voxel_vol),
            })
    overlaps.sort(key=lambda item: (-item["fraction"], item["id"]))
    uncovered_cnt = int(counts[0])
    uncovered_frac = float(uncovered_cnt / n_vox)
    return {
        "overlaps": overlaps,
        "covered_fraction": float(1.0 - uncovered_frac),
        "uncovered_fraction": uncovered_frac,
        "uncovered_measure": float(uncovered_cnt * voxel_vol),
    }


def compute_vertex_areas(coords: np.ndarray, faces: np.ndarray) -> np.ndarray:
    v0 = coords[faces[:, 0]]
    v1 = coords[faces[:, 1]]
    v2 = coords[faces[:, 2]]
    tri_areas = 0.5 * np.linalg.norm(np.cross(v1 - v0, v2 - v0), axis=1)
    vertex_areas = np.zeros(len(coords), dtype=np.float64)
    np.add.at(vertex_areas, faces[:, 0], tri_areas / 3.0)
    np.add.at(vertex_areas, faces[:, 1], tri_areas / 3.0)
    np.add.at(vertex_areas, faces[:, 2], tri_areas / 3.0)
    return vertex_areas


def sample_surface_overlap(
    roi_mask: np.ndarray,
    vertex_areas: np.ndarray,
    ref_labels: np.ndarray,
    net_count: int,
) -> dict:
    areas = vertex_areas[roi_mask]
    total_area = float(areas.sum())
    labels = ref_labels[roi_mask]
    weighted = np.bincount(labels, weights=areas, minlength=net_count + 1)

    overlaps = []
    for nid in range(1, net_count + 1):
        area = float(weighted[nid])
        if area > 0.0:
            overlaps.append({
                "id": nid,
                "fraction": float(area / total_area),
                "measure": area,
            })
    overlaps.sort(key=lambda item: (-item["fraction"], item["id"]))
    uncovered_area = float(weighted[0])
    uncovered_frac = float(uncovered_area / total_area)
    return {
        "overlaps": overlaps,
        "covered_fraction": float(1.0 - uncovered_frac),
        "uncovered_fraction": uncovered_frac,
        "uncovered_measure": uncovered_area,
    }


def validate_distribution(dist: dict, expected_count: int, context: str) -> None:
    overlaps = dist["overlaps"]
    seen = set()
    total = dist["uncovered_fraction"]
    for row in overlaps:
        nid = row["id"]
        assert 1 <= nid <= expected_count and nid not in seen, f"Invalid network id on {context}: {nid}"
        assert row["fraction"] > 0.0, f"Non-positive overlap on {context}"
        seen.add(nid)
        total += row["fraction"]
    assert abs(total - 1.0) < 1e-11, f"Overlap fractions do not sum to 1 on {context}: {total}"


def update_schaefer100(vol_refs: dict, fslr_refs: dict, fsavg5_refs: dict) -> dict:
    net_path = ANALYSIS_DIR / "network-overlap.json"
    data = json.loads(net_path.read_text(encoding="utf-8"))
    data["references"] = enrich_yeo_references(data["references"])

    # 1. Volume space
    demo_img = nib.load(PUBLIC_DIR / "demo" / "Schaefer100_2mm.nii.gz")
    demo_arr = np.rint(np.squeeze(np.asarray(demo_img.dataobj))).astype(np.int32)
    demo_aff = np.asarray(demo_img.affine, dtype=np.float64)
    demo_vox_vol = float(abs(np.linalg.det(demo_aff[:3, :3])))
    vol_regions = data["atlases"]["volume"]["regions"]

    for rkey, reg in vol_regions.items():
        lid = int(reg["label_id"])
        coords = np.argwhere(demo_arr == lid)
        assert len(coords) == int(reg["voxel_count"]), (
            f"Schaefer 100 voxel_count mismatch on {rkey}: {len(coords)} vs {reg['voxel_count']}"
        )
        world_xyz = coords @ demo_aff[:3, :3].T + demo_aff[:3, 3]
        for spec in NCT_SCHEME_SPECS:
            sk = spec["key"]
            dist = sample_volume_overlap(world_xyz, demo_vox_vol, vol_refs[sk])
            validate_distribution(dist, len(spec["networks"]), f"schaefer100:vol:{rkey}:{sk}")
            reg["networks"][sk] = dist

    data["atlases"]["volume"]["reference_variant"] = (
        "Yeo2011 1 mm LiberalMask + NCT v1.1.0 FSLMNI2mm (DU15NET, CAB-NP 12, Kong 17, Gordon 17, Shen 8, Shirer 13)"
    )

    # 2. fsLR32k surface space
    fslr_regions = data["atlases"]["fsLR32k"]["regions"]
    fslr_hemi_data = {}
    for hemi, side_code in (("left", "L"), ("right", "R")):
        lbl_img = nib.load(SURFACE_DIR / f"Schaefer100_fsLR32k-{hemi}.label.gii")
        lbl_arr = np.asarray(lbl_img.darrays[0].data).ravel().astype(np.int32)
        name_to_key = {entry.label: int(entry.key) for entry in lbl_img.labeltable.labels}
        surf_img = nib.load(
            SURFACE_DIR / "source-files" / f"fsaverage.{side_code}.midthickness_orig.32k_fs_LR.surf.gii"
        )
        va = compute_vertex_areas(
            surf_img.darrays[0].data.astype(np.float64),
            surf_img.darrays[1].data.astype(np.int64),
        )
        fslr_hemi_data[hemi] = (lbl_arr, name_to_key, va)

    for rkey, reg in fslr_regions.items():
        hemi = reg["hemisphere"]
        lbl_arr, name_to_key, va = fslr_hemi_data[hemi]
        mask = lbl_arr == name_to_key[rkey]
        assert int(mask.sum()) == int(reg["vertex_count"])
        assert abs(float(va[mask].sum()) - float(reg["total_measure"])) < 1e-8
        for spec in NCT_SCHEME_SPECS:
            sk = spec["key"]
            dist = sample_surface_overlap(mask, va, fslr_refs[sk][hemi], fslr_refs[sk]["count"])
            validate_distribution(dist, len(spec["networks"]), f"schaefer100:fsLR32k:{rkey}:{sk}")
            reg["networks"][sk] = dist

    data["atlases"]["fsLR32k"]["reference_variant"] = (
        "Author Yeo2011 N1000 + NCT v1.1.0 fs_LR_32k native vertex labels (area-weighted on midthickness)"
    )

    # 3. fsaverage5 surface space (midthickness = 0.5 * (pial + white), exact parity with existing total_measure)
    fs5_regions = data["atlases"]["fsaverage5"]["regions"]
    fs5_hemi_data = {}
    for hemi, fs_side in (("left", "lh"), ("right", "rh")):
        lbl_img = nib.load(SURFACE_DIR / f"Schaefer100_fsaverage5-{hemi}.label.gii")
        lbl_arr = np.asarray(lbl_img.darrays[0].data).ravel().astype(np.int32)
        name_to_key = {entry.label: int(entry.key) for entry in lbl_img.labeltable.labels}
        pial_c, faces = nib.freesurfer.read_geometry(
            SURFACE_DIR / "source-files" / f"fsaverage5_{fs_side}.pial"
        )
        white_c, _ = nib.freesurfer.read_geometry(CACHE_DIR / "fsavg5" / f"{fs_side}.white")
        mid_c = 0.5 * (pial_c.astype(np.float64) + white_c.astype(np.float64))
        va = compute_vertex_areas(mid_c, faces.astype(np.int64))
        fs5_hemi_data[hemi] = (lbl_arr, name_to_key, va)

    for rkey, reg in fs5_regions.items():
        hemi = reg["hemisphere"]
        lbl_arr, name_to_key, va = fs5_hemi_data[hemi]
        mask = lbl_arr == name_to_key[rkey]
        assert int(mask.sum()) == int(reg["vertex_count"])
        assert abs(float(va[mask].sum()) - float(reg["total_measure"])) < 1e-8
        for spec in NCT_SCHEME_SPECS:
            sk = spec["key"]
            dist = sample_surface_overlap(mask, va, fsavg5_refs[sk][hemi], fsavg5_refs[sk]["count"])
            validate_distribution(dist, len(spec["networks"]), f"schaefer100:fsaverage5:{rkey}:{sk}")
            reg["networks"][sk] = dist

    data["atlases"]["fsaverage5"]["reference_variant"] = (
        "Author Yeo2011 N1000 + NCT v1.1.0 fsaverage6 prefix (10,242 verts/hemi, midthickness area-weighted)"
    )

    out_bytes = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    net_path.write_bytes(out_bytes)
    net_sha = sha256_bytes(out_bytes)

    manifest_path = ANALYSIS_DIR / "precompute-manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["network_sha256"] = net_sha
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        f"[atlas] schaefer100: updated 3 spaces x 8 schemes -> {len(out_bytes)/1024:.1f} KiB "
        f"(sha256={net_sha[:12]}...)"
    )
    return data["references"]


def update_extra_atlas(atlas_id: str, vol_refs: dict, full_references: dict) -> None:
    atlas_dir = ATLASES_DIR / atlas_id
    atlas_meta = json.loads((atlas_dir / "atlas.json").read_text(encoding="utf-8"))
    net_path = atlas_dir / "network-overlap.json"
    net_data = json.loads(net_path.read_text(encoding="utf-8"))
    net_data["references"] = full_references

    regions = net_data["atlases"]["volume"]["regions"]
    covered_keys = set()

    for layer in atlas_meta["layers"]:
        nii_path = atlas_dir / layer["file"]
        img = nib.load(nii_path)
        arr = np.rint(np.squeeze(np.asarray(img.dataobj))).astype(np.int32)
        aff = np.asarray(img.affine, dtype=np.float64)
        vox_vol = float(abs(np.linalg.det(aff[:3, :3])))

        # Vectorized ROI grouping: extract all nonzero voxels in a single pass
        nz_coords = np.argwhere(arr != 0)
        nz_labels = arr[nz_coords[:, 0], nz_coords[:, 1], nz_coords[:, 2]]
        nz_world = nz_coords @ aff[:3, :3].T + aff[:3, 3]
        order = np.argsort(nz_labels, kind="mergesort")
        sorted_labels = nz_labels[order]
        sorted_world = nz_world[order]
        unique_ids, starts, counts = np.unique(
            sorted_labels, return_index=True, return_counts=True
        )

        for lid, start, cnt in zip(unique_ids.tolist(), starts.tolist(), counts.tolist()):
            rkey = f"label:{lid}"
            if rkey not in regions:
                continue
            reg = regions[rkey]
            assert cnt == int(reg["voxel_count"]), (
                f"{atlas_id}:{rkey} voxel_count mismatch ({cnt} vs {reg['voxel_count']})"
            )
            world_xyz = sorted_world[start : start + cnt]
            for spec in NCT_SCHEME_SPECS:
                sk = spec["key"]
                dist = sample_volume_overlap(world_xyz, vox_vol, vol_refs[sk])
                validate_distribution(dist, len(spec["networks"]), f"{atlas_id}:{rkey}:{sk}")
                reg["networks"][sk] = dist
            covered_keys.add(rkey)

    assert covered_keys == set(regions.keys()), (
        f"{atlas_id}: missed regions {set(regions.keys()) - covered_keys}"
    )

    net_data["atlases"]["volume"]["reference_variant"] = (
        "Yeo2011 1 mm LiberalMask + NCT v1.1.0 FSLMNI2mm (DU15NET, CAB-NP 12, Kong 17, Gordon 17, Shen 8, Shirer 13)"
    )

    out_bytes = json.dumps(net_data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    net_path.write_bytes(out_bytes)
    net_sha = sha256_bytes(out_bytes)

    am_path = atlas_dir / "analysis-manifest.json"
    am = json.loads(am_path.read_text(encoding="utf-8"))
    am["network_sha256"] = net_sha
    am_path.write_bytes(json.dumps(am, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    print(
        f"[atlas] {atlas_id:18s}: {len(regions):3d} regions x 8 schemes -> "
        f"{len(out_bytes)/1024:.1f} KiB (sha256={net_sha[:12]}...)"
    )


def write_nct_provenance(vol_refs: dict, source_hashes: dict) -> None:
    lic_src = CACHE_DIR / "NCT-LICENCE.txt"
    (ANALYSIS_DIR / "NCT-LICENSE.txt").write_text(
        lic_src.read_text(encoding="utf-8").strip() + "\n",
        encoding="utf-8",
    )

    lines = [
        "Network Correspondence Toolbox (NCT) Functional Network References",
        "==================================================================",
        "",
        f"Pinned data release: rubykong/cbig_network_correspondence_data @ {NCT_DATA_TAG}",
        "Toolbox repository: https://github.com/rubykong/cbig_network_correspondence (MIT License)",
        "Reference: Kong et al. (2025), Nature Methods (CBIG Network Correspondence Toolbox).",
        "",
        "Included discrete network reference taxonomies (in addition to Yeo 2011 7/17):",
    ]
    for spec in NCT_SCHEME_SPECS:
        key = spec["key"]
        vr = vol_refs[key]
        lines.extend([
            f"- {spec['name']} ({key}, {len(spec['networks'])} networks, scope={spec['scope']}):",
            f"  NCT asset: {spec['nct_category']}/{spec['nct_name']} ({NCT_DATA_TAG})",
            f"  Citation:  {spec['citation']}",
            f"  URL:       {spec['source_url']}",
            f"  Decoder:   public/analysis/decoder/{vr['decoder_file']} (sha256={vr['decoder_sha256']})",
        ])
    lines.extend(["", "Pinned NCT upstream file SHA-256 checksums:"])
    for rel in sorted(source_hashes):
        lines.append(f"  {source_hashes[rel]}  {rel}")
    lines.append("")
    (ANALYSIS_DIR / "NCT-SOURCES.txt").write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    fetch_all_inputs()
    vol_refs, fslr_refs, fsavg5_refs, source_hashes = load_nct_references()
    full_references = update_schaefer100(vol_refs, fslr_refs, fsavg5_refs)
    for atlas_id in EXTRA_HUMAN_ATLAS_IDS:
        update_extra_atlas(atlas_id, vol_refs, full_references)
    write_nct_provenance(vol_refs, source_hashes)
    print("[done] All 9 human gray-matter atlases and 6 browser decoder masks built & validated.")


if __name__ == "__main__":
    main()
