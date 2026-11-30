#!/usr/bin/env python3
"""
Prepare additional MNI152 2mm volumetric brain atlases and precompute exact
Yeo 7 / Yeo 17 spatial network coverage using the official Yeo2011 1mm
LiberalMask reference volumes (same method as anatomical-mni152).

Atlases prepared:
  - aal3              (AAL3v1, Rolls et al. 2020, 166 active parcels, 2mm)
  - brainnetome246    (Human Brainnetome Atlas, Fan et al. 2016, 246 parcels, 2mm)
  - schaefer200       (Schaefer 2018 200 parcels, 7 networks, FSL MNI152 2mm)
  - desikan-killiany  (FreeSurfer Desikan-Killiany aparc+aseg, 83 parcels, 2mm)
  - destrieux2009     (FreeSurfer Destrieux 2009 a2009s lateralized, 148 parcels, 2mm)
"""

import csv
import datetime
import gzip
import hashlib
import json
import os
import re
import struct
import sys
import tarfile
import zipfile
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
RAW = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / ".cache" / "raw_atlases"
OUT_ROOT = ROOT / "public" / "atlases"

FSL_2MM_SHAPE = (91, 109, 91)
FSL_2MM_AFFINE = np.array([
    [-2.0, 0.0, 0.0, 90.0],
    [0.0, 2.0, 0.0, -126.0],
    [0.0, 0.0, 2.0, -72.0],
    [0.0, 0.0, 0.0, 1.0],
], dtype=np.float64)

# Curated soft-mineral palette for atlases without a source LUT color
PALETTE = [
    "#6d8fb3", "#c97d6b", "#5fa390", "#8e7ab8", "#cfa054", "#5ea4bc",
    "#be7299", "#7ca368", "#b98763", "#6489a3", "#a87687", "#769d8a",
    "#9c885c", "#747fb2", "#bc7f74", "#5c978d",
]

def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()

def load_nii_bytes(raw_bytes: bytes):
    data_bytes = gzip.decompress(raw_bytes) if raw_bytes[:2] == b"\x1f\x8b" else raw_bytes
    endian = "<" if struct.unpack("<i", data_bytes[:4])[0] == 348 else ">"
    dims = struct.unpack(endian + "8h", data_bytes[40:56])[1:4]
    datatype = struct.unpack(endian + "h", data_bytes[70:72])[0]
    pixdim = struct.unpack(endian + "8f", data_bytes[76:108])
    vox_offset = int(struct.unpack(endian + "f", data_bytes[108:112])[0])
    scl_slope, scl_inter = struct.unpack(endian + "2f", data_bytes[112:120])
    qform, sform = struct.unpack(endian + "2h", data_bytes[252:256])
    srow = struct.unpack(endian + "12f", data_bytes[280:328])
    aff = np.eye(4, dtype=np.float64)
    if sform > 0:
        aff[0] = srow[0:4]
        aff[1] = srow[4:8]
        aff[2] = srow[8:12]
    else:
        raise ValueError("Expected sform > 0 in source NIfTI")
    dmap = {2: "u1", 4: "i2", 8: "i4", 16: "f4", 64: "f8", 256: "i1", 512: "u2", 768: "u4", 1024: "i8"}
    arr = np.frombuffer(
        data_bytes, dtype=endian + dmap[datatype], offset=vox_offset,
        count=dims[0] * dims[1] * dims[2]
    ).reshape(dims, order="F")
    if scl_slope not in (0.0, 1.0) or scl_inter != 0.0:
        arr = np.rint(arr.astype(np.float64) * (scl_slope if scl_slope != 0 else 1.0) + scl_inter).astype(np.int32)
    else:
        arr = arr.astype(np.int32)
    return arr, aff, tuple(abs(float(x)) for x in pixdim[1:4])

def encode_nii_gz(arr: np.ndarray, affine: np.ndarray, descrip: str = "3D_brain label atlas") -> bytes:
    """Write a clean uncompressed NIfTI-1 (uint16 or uint8) and gzip it deterministically."""
    max_val = int(arr.max())
    if max_val <= 255 and int(arr.min()) >= 0:
        dt_code, bitpix, np_dt = 2, 8, "<u1"
    else:
        dt_code, bitpix, np_dt = 512, 16, "<u2"
    dims = arr.shape
    hdr = bytearray(352)
    struct.pack_into("<i", hdr, 0, 348)
    struct.pack_into("<8h", hdr, 40, 3, dims[0], dims[1], dims[2], 1, 1, 1, 1)
    struct.pack_into("<h", hdr, 68, 1002)  # NIFTI_INTENT_LABEL
    struct.pack_into("<2h", hdr, 70, dt_code, bitpix)
    sx = float(np.linalg.norm(affine[:3, 0]))
    sy = float(np.linalg.norm(affine[:3, 1]))
    sz = float(np.linalg.norm(affine[:3, 2]))
    qfac = -1.0 if np.linalg.det(affine[:3, :3]) < 0 else 1.0
    struct.pack_into("<8f", hdr, 76, qfac, sx, sy, sz, 0.0, 0.0, 0.0, 0.0)
    struct.pack_into("<f", hdr, 108, 352.0)  # vox_offset
    struct.pack_into("<2f", hdr, 112, 1.0, 0.0)  # scl_slope, scl_inter
    hdr[123] = 2  # NIFTI_UNITS_MM
    desc_bytes = descrip.encode("ascii", "ignore")[:79]
    hdr[148:148 + len(desc_bytes)] = desc_bytes
    struct.pack_into("<2h", hdr, 252, 0, 4)  # qform=0, sform=4 (MNI152)
    struct.pack_into("<12f", hdr, 280,
                     *[float(x) for x in affine[0]],
                     *[float(x) for x in affine[1]],
                     *[float(x) for x in affine[2]])
    hdr[344:348] = b"n+1\x00"
    payload = bytes(hdr) + np.asfortranarray(arr, dtype=np_dt).tobytes(order="F")
    return gzip.compress(payload, compresslevel=9, mtime=0)

def resample_nearest(src_arr: np.ndarray, src_aff: np.ndarray, dst_shape=FSL_2MM_SHAPE, dst_aff=FSL_2MM_AFFINE, max_label=None):
    inv_src = np.linalg.inv(src_aff)
    I, J, K = np.meshgrid(
        np.arange(dst_shape[0]), np.arange(dst_shape[1]), np.arange(dst_shape[2]), indexing="ij"
    )
    pts = np.stack([I, J, K, np.ones_like(I)], axis=-1) @ dst_aff.T
    src_ijk = np.rint(pts @ inv_src.T)[..., :3].astype(np.int32)
    valid = (
        (src_ijk[..., 0] >= 0) & (src_ijk[..., 0] < src_arr.shape[0]) &
        (src_ijk[..., 1] >= 0) & (src_ijk[..., 1] < src_arr.shape[1]) &
        (src_ijk[..., 2] >= 0) & (src_ijk[..., 2] < src_arr.shape[2])
    )
    out = np.zeros(dst_shape, dtype=np.int32)
    out[valid] = src_arr[src_ijk[valid, 0], src_ijk[valid, 1], src_ijk[valid, 2]]
    if max_label is not None:
        out[out > max_label] = 0
    return out

def compute_yeo_overlap(arr: np.ndarray, aff: np.ndarray, labels_meta: list, atlas_info: dict,
                        yeo_refs: dict, yeo7_arr, yeo7_aff, yeo17_arr, yeo17_aff):
    inv_y7 = np.linalg.inv(yeo7_aff)
    inv_y17 = np.linalg.inv(yeo17_aff)
    voxel_vol = float(abs(np.linalg.det(aff[:3, :3])))
    regions_out = {}

    for row in labels_meta:
        rid = int(row["id"])
        coords = np.argwhere(arr == rid)
        if len(coords) == 0:
            raise ValueError(f"Empty label {rid} ({row['source_name']}) in {atlas_info['id']}")
        pts = np.c_[coords, np.ones(len(coords), dtype=np.float64)] @ aff.T
        center = pts[:, :3].mean(axis=0).tolist()
        n_vox = int(len(coords))
        total_measure = n_vox * voxel_vol

        def calc_scheme(y_arr, inv_y):
            y_ijk = np.rint(pts @ inv_y.T)[:, :3].astype(np.int32)
            in_b = (
                (y_ijk[:, 0] >= 0) & (y_ijk[:, 0] < y_arr.shape[0]) &
                (y_ijk[:, 1] >= 0) & (y_ijk[:, 1] < y_arr.shape[1]) &
                (y_ijk[:, 2] >= 0) & (y_ijk[:, 2] < y_arr.shape[2])
            )
            vals = np.zeros(n_vox, dtype=np.int32)
            vals[in_b] = y_arr[y_ijk[in_b, 0], y_ijk[in_b, 1], y_ijk[in_b, 2]]
            overlaps = []
            covered_count = 0
            for nid in np.unique(vals):
                if nid <= 0:
                    continue
                cnt = int(np.sum(vals == nid))
                covered_count += cnt
                overlaps.append({
                    "id": int(nid),
                    "fraction": cnt / n_vox,
                    "measure": cnt * voxel_vol,
                })
            overlaps.sort(key=lambda x: (-x["fraction"], x["id"]))
            uncovered_count = n_vox - covered_count
            return {
                "overlaps": overlaps,
                "covered_fraction": covered_count / n_vox,
                "uncovered_fraction": uncovered_count / n_vox,
                "uncovered_measure": uncovered_count * voxel_vol,
            }

        regions_out[f"label:{rid}"] = {
            "label_id": rid,
            "source_name": row["source_name"],
            "layer": row.get("layer", "atlas"),
            "center": center,
            "coordinate_space": atlas_info["space"],
            "voxel_count": n_vox,
            "total_measure": total_measure,
            "center_definition": "Mean of original ROI voxel centres in world mm",
            "networks": {
                "yeo7": calc_scheme(yeo7_arr, inv_y7),
                "yeo17": calc_scheme(yeo17_arr, inv_y17),
            },
        }

    return {
        "schema_version": 1,
        "references": yeo_refs,
        "atlas": atlas_info,
        "atlases": {
            "volume": {
                "coordinate_space": atlas_info["space"],
                "measure_unit": "mm3",
                "label_file_sha256": atlas_info["sha256"],
                "reference_variant": "Original Yeo2011 MNI152 LiberalMask",
                "sampling": "Nearest original 1 mm Yeo voxel at each 2 mm atlas voxel centre.",
                "regions": regions_out,
            }
        },
    }

# =============================================================================
# 1. AAL3 Bilingual Dictionary (all 166 active parcels)
# =============================================================================
AAL3_BASES = {
    "Precentral": ("中央前回", "Precentral gyrus", ["M1", "初级运动皮层"]),
    "Frontal_Sup_2": ("额上回背外侧部", "Superior frontal gyrus, dorsolateral", ["SFG", "额上回"]),
    "Frontal_Mid_2": ("额中回", "Middle frontal gyrus", ["MFG", "背外侧前额叶", "DLPFC"]),
    "Frontal_Inf_Oper": ("额下回岛盖部", "Inferior frontal gyrus, opercular part", ["IFG", "布洛卡区", "Broca"]),
    "Frontal_Inf_Tri": ("额下回三角部", "Inferior frontal gyrus, triangular part", ["IFG", "布洛卡区", "Broca"]),
    "Frontal_Inf_Orb_2": ("额下回眶部", "Inferior frontal gyrus, orbital part", ["IFG", "眶额皮层", "OFC"]),
    "Rolandic_Oper": ("中央沟盖", "Rolandic operculum", ["岛盖"]),
    "Supp_Motor_Area": ("辅助运动区", "Supplementary motor area", ["SMA"]),
    "Olfactory": ("嗅皮层", "Olfactory cortex", ["嗅回"]),
    "Frontal_Sup_Medial": ("内侧额上回", "Superior frontal gyrus, medial", ["mPFC", "内侧前额叶", "SFG"]),
    "Frontal_Med_Orb": ("额内侧眶回", "Superior frontal gyrus, medial orbital", ["vmPFC", "腹内侧前额叶", "OFC"]),
    "Rectus": ("直回", "Gyrus rectus", ["眶额", "OFC"]),
    "OFCmed": ("内侧眶回", "Medial orbital gyrus", ["眶额皮层", "OFC"]),
    "OFCant": ("前眶回", "Anterior orbital gyrus", ["眶额皮层", "OFC"]),
    "OFCpost": ("后眶回", "Posterior orbital gyrus", ["眶额皮层", "OFC"]),
    "OFClat": ("外侧眶回", "Lateral orbital gyrus", ["眶额皮层", "OFC"]),
    "Insula": ("脑岛", "Insula", ["岛叶", "岛叶皮层"]),
    "Cingulate_Mid": ("中扣带与旁扣带回", "Middle cingulate & paracingulate gyri", ["MCC", "中扣带皮层"]),
    "Cingulate_Post": ("后扣带回", "Posterior cingulate gyrus", ["PCC", "后扣带皮层"]),
    "Hippocampus": ("海马", "Hippocampus", ["海马体"]),
    "ParaHippocampal": ("海马旁回", "Parahippocampal gyrus", ["PHG"]),
    "Amygdala": ("杏仁核", "Amygdala", ["杏仁体"]),
    "Calcarine": ("距状裂周围皮层", "Calcarine fissure and surrounding cortex", ["V1", "初级视觉皮层", "距状沟"]),
    "Cuneus": ("楔叶", "Cuneus", ["枕叶"]),
    "Lingual": ("舌回", "Lingual gyrus", ["枕叶", "视觉皮层"]),
    "Occipital_Sup": ("枕上回", "Superior occipital gyrus", ["SOG", "枕叶"]),
    "Occipital_Mid": ("枕中回", "Middle occipital gyrus", ["MOG", "枕叶"]),
    "Occipital_Inf": ("枕下回", "Inferior occipital gyrus", ["IOG", "枕叶"]),
    "Fusiform": ("梭状回", "Fusiform gyrus", ["FFA", "枕颞外侧回"]),
    "Postcentral": ("中央后回", "Postcentral gyrus", ["S1", "初级躯体感觉皮层"]),
    "Parietal_Sup": ("顶上回", "Superior parietal gyrus", ["SPL", "顶上小叶"]),
    "Parietal_Inf": ("顶下回", "Inferior parietal gyrus", ["IPL", "顶下小叶"]),
    "SupraMarginal": ("缘上回", "Supramarginal gyrus", ["SMG", "顶下小叶"]),
    "Angular": ("角回", "Angular gyrus", ["AG", "顶下小叶"]),
    "Precuneus": ("楔前叶", "Precuneus", ["PCun"]),
    "Paracentral_Lobule": ("中央旁小叶", "Paracentral lobule", ["PCL"]),
    "Caudate": ("尾状核", "Caudate nucleus", ["纹状体", "基底节"]),
    "Putamen": ("壳核", "Putamen", ["纹状体", "基底节"]),
    "Pallidum": ("苍白球", "Pallidum", ["豆状核", "基底节"]),
    "Heschl": ("颞横回", "Heschl gyrus", ["A1", "初级听觉皮层"]),
    "Temporal_Sup": ("颞上回", "Superior temporal gyrus", ["STG"]),
    "Temporal_Pole_Sup": ("颞极：颞上回", "Temporal pole: superior temporal gyrus", ["颞极", "TP"]),
    "Temporal_Mid": ("颞中回", "Middle temporal gyrus", ["MTG"]),
    "Temporal_Pole_Mid": ("颞极：颞中回", "Temporal pole: middle temporal gyrus", ["颞极", "TP"]),
    "Temporal_Inf": ("颞下回", "Inferior temporal gyrus", ["ITG"]),
    "Cerebellum_Crus1": ("小脑脚 I", "Cerebellum Crus I", ["小脑"]),
    "Cerebellum_Crus2": ("小脑脚 II", "Cerebellum Crus II", ["小脑"]),
    "Cerebellum_3": ("小脑 III 小叶", "Cerebellum lobule III", ["小脑"]),
    "Cerebellum_4_5": ("小脑 IV-V 小叶", "Cerebellum lobules IV-V", ["小脑"]),
    "Cerebellum_6": ("小脑 VI 小叶", "Cerebellum lobule VI", ["小脑"]),
    "Cerebellum_7b": ("小脑 VIIb 小叶", "Cerebellum lobule VIIb", ["小脑"]),
    "Cerebellum_8": ("小脑 VIII 小叶", "Cerebellum lobule VIII", ["小脑"]),
    "Cerebellum_9": ("小脑 IX 小叶", "Cerebellum lobule IX", ["小脑"]),
    "Cerebellum_10": ("小脑 X 小叶", "Cerebellum lobule X", ["小脑"]),
    "Thal_AV": ("丘脑前腹核", "Thalamus, anteroventral", ["丘脑", "Thalamus"]),
    "Thal_LP": ("丘脑外侧后核", "Thalamus, lateral posterior", ["丘脑", "Thalamus"]),
    "Thal_VA": ("丘脑腹前核", "Thalamus, ventral anterior", ["丘脑", "Thalamus"]),
    "Thal_VL": ("丘脑腹外侧核", "Thalamus, ventral lateral", ["丘脑", "Thalamus"]),
    "Thal_VPL": ("丘脑腹后外侧核", "Thalamus, ventral posterolateral", ["丘脑", "Thalamus"]),
    "Thal_IL": ("丘脑板内核", "Thalamus, intralaminar", ["丘脑", "Thalamus"]),
    "Thal_Re": ("丘脑连结核", "Thalamus, reuniens", ["丘脑", "Thalamus"]),
    "Thal_MDm": ("丘脑背内侧核内侧大细胞部", "Thalamus, mediodorsal medial magnocellular", ["丘脑", "MD", "Thalamus"]),
    "Thal_MDl": ("丘脑背内侧核外侧小细胞部", "Thalamus, mediodorsal lateral parvocellular", ["丘脑", "MD", "Thalamus"]),
    "Thal_LGN": ("丘脑外侧膝状体", "Thalamus, lateral geniculate", ["丘脑", "LGN", "视觉通路"]),
    "Thal_MGN": ("丘脑内侧膝状体", "Thalamus, medial geniculate", ["丘脑", "MGN", "听觉通路"]),
    "Thal_PuI": ("丘脑枕下核", "Thalamus, pulvinar inferior", ["丘脑", "丘脑枕", "Pulvinar"]),
    "Thal_PuM": ("丘脑枕内侧核", "Thalamus, pulvinar medial", ["丘脑", "丘脑枕", "Pulvinar"]),
    "Thal_PuA": ("丘脑枕前核", "Thalamus, pulvinar anterior", ["丘脑", "丘脑枕", "Pulvinar"]),
    "Thal_PuL": ("丘脑枕外侧核", "Thalamus, pulvinar lateral", ["丘脑", "丘脑枕", "Pulvinar"]),
    "ACC_sub": ("膝下前扣带皮层", "Anterior cingulate cortex, subgenual", ["sgACC", "ACC", "前扣带"]),
    "ACC_pre": ("膝前前扣带皮层", "Anterior cingulate cortex, pregenual", ["pgACC", "ACC", "前扣带"]),
    "ACC_sup": ("膝上前扣带皮层", "Anterior cingulate cortex, supracallosal", ["dACC", "ACC", "前扣带"]),
    "N_Acc": ("伏隔核", "Nucleus accumbens", ["NAc", "NAcc", "腹侧纹状体", "奖赏"]),
    "VTA": ("腹侧被盖区", "Ventral tegmental area", ["中脑", "多巴胺"]),
    "SN_pc": ("黑质致密部", "Substantia nigra, pars compacta", ["黑质", "SNc", "中脑"]),
    "SN_pr": ("黑质网状部", "Substantia nigra, pars reticulata", ["黑质", "SNr", "中脑"]),
    "Red_N": ("红核", "Red nucleus", ["中脑"]),
    "LC": ("蓝斑核", "Locus coeruleus", ["脑干", "脑桥", "去甲肾上腺素"]),
}
AAL3_MIDLINE = {
    "Vermis_1_2": ("小脑蚓部 I-II", "Cerebellar vermis I-II", "cerebellum", ["小脑蚓部", "小脑"]),
    "Vermis_3": ("小脑蚓部 III", "Cerebellar vermis III", "cerebellum", ["小脑蚓部", "小脑"]),
    "Vermis_4_5": ("小脑蚓部 IV-V", "Cerebellar vermis IV-V", "cerebellum", ["小脑蚓部", "小脑"]),
    "Vermis_6": ("小脑蚓部 VI", "Cerebellar vermis VI", "cerebellum", ["小脑蚓部", "小脑"]),
    "Vermis_7": ("小脑蚓部 VII", "Cerebellar vermis VII", "cerebellum", ["小脑蚓部", "小脑"]),
    "Vermis_8": ("小脑蚓部 VIII", "Cerebellar vermis VIII", "cerebellum", ["小脑蚓部", "小脑"]),
    "Vermis_9": ("小脑蚓部 IX", "Cerebellar vermis IX", "cerebellum", ["小脑蚓部", "小脑"]),
    "Vermis_10": ("小脑蚓部 X", "Cerebellar vermis X", "cerebellum", ["小脑蚓部", "小脑"]),
    "Raphe_D": ("中缝背核", "Raphe nucleus, dorsal", "brainstem", ["DRN", "中缝核", "脑干", "血清素"]),
    "Raphe_M": ("中缝正中核", "Raphe nucleus, median", "brainstem", ["MRN", "中缝核", "脑干", "血清素"]),
}
AAL3_DEEP_BASES = {
    "Hippocampus", "Amygdala", "Caudate", "Putamen", "Pallidum", "N_Acc",
    "VTA", "SN_pc", "SN_pr", "Red_N", "LC",
}

def build_aal3(yeo_refs, yeo7_arr, yeo7_aff, yeo17_arr, yeo17_aff):
    zpath = RAW / "AAL3v1_for_SPM12.zip"
    with zipfile.ZipFile(zpath) as z:
        nii_raw = z.read("AAL3/AAL3v1.nii.gz")
        txt_raw = z.read("AAL3/AAL3v1.nii.txt").decode("utf-8")
    arr, aff, _ = load_nii_bytes(nii_raw)
    present_ids = set(np.unique(arr).tolist()) - {0}

    labels_meta = []
    for line in txt_raw.splitlines():
        parts = line.strip().split()
        if len(parts) < 2:
            continue
        rid = int(parts[0])
        sname = parts[1]
        if rid not in present_ids:
            continue
        if sname in AAL3_MIDLINE:
            zh, en, grp, rel = AAL3_MIDLINE[sname]
            hemi = "midline"
            aliases = [sname, zh, en]
        else:
            hemi = "left" if sname.endswith("_L") else "right" if sname.endswith("_R") else "midline"
            base = sname[:-2] if hemi in ("left", "right") else sname
            zh_base, en_base, rel = AAL3_BASES[base]
            prefix_zh = "左侧" if hemi == "left" else "右侧"
            prefix_en = "Left " if hemi == "left" else "Right "
            zh = f"{prefix_zh}{zh_base}"
            en = f"{prefix_en}{en_base}"
            aliases = [sname, zh_base, en_base]
            if base.startswith("Cerebellum"):
                grp = "cerebellum"
            elif base.startswith("Thal_") or base in AAL3_DEEP_BASES:
                grp = "brainstem" if base in ("VTA", "SN_pc", "SN_pr", "Red_N", "LC") else "subcortex"
            else:
                grp = "cortex"
        labels_meta.append({
            "id": rid,
            "source_id": rid,
            "source_name": sname,
            "layer": "atlas",
            "name_en": en,
            "name_zh": zh,
            "aliases": list(dict.fromkeys(aliases)),
            "related_terms": rel,
            "hemisphere": hemi,
            "group": grp,
            "color": PALETTE[(rid - 1) % len(PALETTE)],
        })

    # Re-encode deterministically with explicit mm units and MNI152 sform_code=4
    nii_bytes = encode_nii_gz(arr, aff, "AAL3v1 (Rolls et al. 2020) MNI152 2mm")
    arr_check, aff_check, _ = load_nii_bytes(nii_bytes)
    assert np.array_equal(arr, arr_check)
    nii_sha = sha256_bytes(nii_bytes)

    sources_md = f"""# AAL3 解剖图谱（v1 · 2 mm）

AAL3（Automated Anatomical Labeling Atlas 3, v1）包含 **166 个**有效离散解剖脑区（编号 1–170 中，35/36 原前扣带回与 81/82 原丘脑槽位由官方置空，细分为膝下/膝前/膝上前扣带皮层及 15 对丘脑亚核，并新增伏隔核、腹侧被盖区、黑质致密部/网状部、红核、蓝斑核与中缝核）。

- **空间网格**：MNI152 (`91 × 109 × 91`，体素边长 `2 mm`，仿射矩阵与 FSL MNI152 2 mm 对齐)
- **原始来源**：Oxford Centre for Computational Neuroscience (OXCNS) / GIN-IMN CNRS 官方发布包 [`AAL3v1_for_SPM12.zip`](https://www.oxcns.org/AAL3v1_for_SPM12.zip) 中的 `AAL3/AAL3v1.nii.gz` 与 `AAL3/AAL3v1.nii.txt`
- **原始包 SHA-256**：`{sha256_bytes(zpath.read_bytes())}`
- **原始体素说明**：保留全部 166 个非空标签的原始 2 mm 体素值，仅标准化 NIfTI 头部的空间单位代码（毫米）与 `sform_code=4`；Yeo 7 / Yeo 17 网络覆盖使用官方 Yeo 2011 1 mm LiberalMask 按体素中心最近邻计算。

## 参考文献与许可

- Rolls, E. T., Huang, C. C., Lin, C. P., Feng, J., & Joliot, M. (2020). Automated anatomical labelling atlas 3. *NeuroImage*, 206, 116189. https://doi.org/10.1016/j.neuroimage.2019.116189
- Tzourio-Mazoyer, N., et al. (2002). Automated anatomical labeling of activations in SPM using a macroscopic anatomical parcellation of the MNI MRI single-subject brain. *NeuroImage*, 15(1), 273–289.
- AAL3 图谱由原作者公开发布供科研与教学使用，引用时请注明上述文献。中文名称与别名由 3D_brain 添加作为阅读辅助。
"""
    license_txt = """AAL3 (Automated Anatomical Labeling Atlas 3, version 1)
Source: https://www.oxcns.org/ (AAL3v1_for_SPM12.zip) and https://www.gin.cnrs.fr/en/tools/aal/
Citation: Rolls, E. T., Huang, C. C., Lin, C. P., Feng, J., & Joliot, M. (2020).
Automated anatomical labelling atlas 3. NeuroImage, 206, 116189.
https://doi.org/10.1016/j.neuroimage.2019.116189

Distributed for research and educational use with attribution to the original authors.
"""
    write_atlas_bundle(
        atlas_id="aal3",
        name="AAL3 解剖图谱",
        name_en="AAL3 Anatomical Atlas",
        version="v1 · 166 区 · 2 mm",
        license_name="Academic / Research (Rolls et al. 2020)",
        license_url="https://www.oxcns.org/",
        nii_filename="aal3.nii.gz",
        nii_bytes=nii_bytes,
        arr=arr,
        aff=aff,
        labels_meta=labels_meta,
        sources_md=sources_md,
        license_txt=license_txt,
        yeo_refs=yeo_refs,
        yeo7_arr=yeo7_arr, yeo7_aff=yeo7_aff,
        yeo17_arr=yeo17_arr, yeo17_aff=yeo17_aff,
    )

# =============================================================================
# 2. Brainnetome 246 (Fan et al. 2016)
# =============================================================================
BNA_GYRUS_ZH = {
    "SFG": ("额上回", "Superior Frontal Gyrus", ["额叶", "SFG"]),
    "MFG": ("额中回", "Middle Frontal Gyrus", ["额叶", "MFG", "背外侧前额叶", "DLPFC"]),
    "IFG": ("额下回", "Inferior Frontal Gyrus", ["额叶", "IFG", "布洛卡区"]),
    "OrG": ("眶回", "Orbital Gyrus", ["眶额皮层", "OFC", "额叶"]),
    "PrG": ("中央前回", "Precentral Gyrus", ["运动皮层", "M1", "额叶"]),
    "PCL": ("中央旁小叶", "Paracentral Lobule", ["PCL", "运动感觉"]),
    "STG": ("颞上回", "Superior Temporal Gyrus", ["颞叶", "STG"]),
    "MTG": ("颞中回", "Middle Temporal Gyrus", ["颞叶", "MTG"]),
    "ITG": ("颞下回", "Inferior Temporal Gyrus", ["颞叶", "ITG"]),
    "FuG": ("梭状回", "Fusiform Gyrus", ["颞叶", "FuG", "枕颞叶"]),
    "PhG": ("海马旁回", "Parahippocampal Gyrus", ["颞叶", "PhG", "内侧颞叶"]),
    "pSTS": ("颞上沟后部", "Posterior Superior Temporal Sulcus", ["颞叶", "pSTS"]),
    "SPL": ("顶上小叶", "Superior Parietal Lobule", ["顶叶", "SPL"]),
    "IPL": ("顶下小叶", "Inferior Parietal Lobule", ["顶叶", "IPL"]),
    "PCun": ("楔前叶", "Precuneus", ["顶叶", "PCun"]),
    "PoG": ("中央后回", "Postcentral Gyrus", ["躯体感觉皮层", "S1", "顶叶"]),
    "INS": ("脑岛", "Insular Gyrus", ["岛叶", "INS"]),
    "CG": ("扣带回", "Cingulate Gyrus", ["扣带皮层", "CG"]),
    "MVOcC": ("内侧腹侧枕叶皮层", "Mediomedial/Ventral Occipital Cortex", ["枕叶", "楔叶", "舌回"]),
    "Cun": ("内侧枕叶皮层", "Medial Occipital Cortex (Cuneus / Lingual)", ["枕叶", "楔叶", "舌回"]),
    "LOcC": ("外侧枕叶皮层", "Lateral Occipital Cortex", ["枕叶"]),
    "OcG": ("外侧枕回", "Lateral Occipital Gyrus", ["枕叶"]),
    "sOcG": ("枕上回", "Superior Occipital Gyrus", ["枕叶", "SOG"]),
    "Amyg": ("杏仁核", "Amygdala", ["皮层下", "边缘系统"]),
    "Hipp": ("海马", "Hippocampus", ["皮层下", "海马体", "记忆"]),
    "Str": ("基底节", "Basal Ganglia / Striatum", ["皮层下", "纹状体"]),
    "Tha": ("丘脑", "Thalamus", ["皮层下", "丘脑"]),
}

BNA_SUB_DESC_ZH = {
    "8m": "内侧8区", "8dl": "背外侧8区", "9l": "外侧9区", "6dl": "背外侧6区",
    "6m": "内侧6区", "9m": "内侧9区", "10m": "内侧10区",
    "9/46d": "背侧9/46区", "IFJ": "额下交界区", "46": "46区", "9/46v": "腹侧9/46区",
    "8vl": "腹外侧8区", "6vl": "腹外侧6区", "10l": "外侧10区",
    "44d": "背侧44区", "IFS": "额下沟", "45c": "尾侧45区", "45r": "吻侧45区",
    "44op": "岛盖44区", "44v": "腹侧44区",
    "14m": "内侧14区", "12/47o": "眶部12/47区", "11l": "外侧11区", "11m": "内侧11区",
    "13": "13区", "12/47l": "外侧12/47区",
    "4hf": "头面部4区", "6cdl": "尾背外侧6区", "4ul": "上肢4区", "4t": "躯干4区",
    "4tl": "舌喉部4区", "6cvl": "尾腹外侧6区",
    "1/2/3ll": "下肢1/2/3区", "4ll": "下肢4区",
    "38m": "内侧38区", "41/42": "初级听觉41/42区", "TE1.0/TE1.2": "听觉TE1.0/1.2区",
    "22c": "尾侧22区", "38l": "外侧38区", "22r": "吻侧22区",
    "21c": "尾侧21区", "21r": "吻侧21区", "37dl": "背外侧37区", "aSTS": "颞上沟前部",
    "20iv": "中间腹侧20区", "37elv": "极外腹侧37区", "20r": "吻侧20区", "20il": "中间外侧20区",
    "37vl": "腹外侧37区", "20cl": "尾外侧20区", "20cv": "尾腹侧20区",
    "20rv": "吻腹侧20区", "37mv": "内腹侧37区", "37lv": "外腹侧37区",
    "35/36r": "吻侧35/36区", "35/36c": "尾侧35/36区", "TL": "TL区(外侧海马旁回)",
    "28/34": "内嗅皮层28/34区", "TI": "TI区(颞岛区)", "TH": "TH区(后海马旁回)",
    "rpSTS": "吻后颞上沟", "cpSTS": "尾后颞上沟",
    "7r": "吻侧7区", "7c": "尾侧7区", "5l": "外侧5区", "7pc": "中央后7区", "7ip": "顶内7区",
    "39c": "尾侧39区(角回)", "39rd": "吻背侧39区(角回)", "40rd": "吻背侧40区(缘上回)",
    "40c": "尾侧40区(缘上回)", "39rv": "吻腹侧39区(角回)", "40rv": "吻腹侧40区(缘上回)",
    "7m": "内侧7区", "5m": "内侧5区", "dmPOS": "背内侧顶枕沟", "31": "31区",
    "1/2/3ulhf": "上肢与头面部1/2/3区", "1/2/3tonIa": "舌喉部1/2/3区", "2": "2区", "1/2/3tru": "躯干1/2/3区",
    "G": "超颗粒脑岛", "vIa": "腹侧无颗粒脑岛", "dIa": "背侧无颗粒脑岛",
    "vId/vIg": "腹侧异颗粒/颗粒脑岛", "dIg": "背侧颗粒脑岛", "dId": "背侧异颗粒脑岛",
    "23d": "背侧23区(后扣带)", "24rv": "吻腹侧24区(前扣带)", "32p": "膝前32区(前扣带)",
    "23v": "腹侧23区(后扣带)", "24cd": "尾背侧24区(中扣带)", "23c": "尾侧23区(后扣带)",
    "32sg": "膝下32区(前扣带)",
    "cLinG": "尾侧舌回", "rCunG": "吻侧楔叶", "cCunG": "尾侧楔叶", "rLinG": "吻侧舌回",
    "vmPOS": "腹内侧顶枕沟",
    "mOccG": "枕中回", "V5/MT+": "视觉运动V5/MT+区", "OPC": "枕极皮层", "iOccG": "枕下回",
    "msOccG": "内侧枕上回", "lsOccG": "外侧枕上回",
    "mAmyg": "内侧杏仁核", "lAmyg": "外侧杏仁核",
    "rHipp": "吻侧海马", "cHipp": "尾侧海马",
    "vCa": "腹侧尾状核", "GP": "苍白球", "NAC": "伏隔核",
    "vmPu": "腹内侧壳核", "dCa": "背侧尾状核", "dlPu": "背外侧壳核",
    "mPFtha": "内侧前额叶丘脑", "mPMtha": "内侧前运动丘脑", "Stha": "感觉丘脑",
    "rTtha": "吻侧颞叶丘脑", "PPtha": "后顶叶丘脑", "Otha": "枕叶丘脑",
    "cTtha": "尾侧颞叶丘脑", "lPFtha": "外侧前额叶丘脑",
}

def build_brainnetome246(yeo_refs, yeo7_arr, yeo7_aff, yeo17_arr, yeo17_aff):
    src_nii = RAW / "SBA_BNA_noCb.nii.gz"
    lut_txt = (RAW / "BN_Atlas_246_LUT.txt").read_text(encoding="utf-8")
    acr2full = json.loads((RAW / "SBA_BNA_acr2full.json").read_text(encoding="utf-8"))

    # Build lookup from short LUT code + hemi -> full SBA key & description
    # SBA key format e.g.: "SFG_L_7_1 (8m)" -> short code "8m" or "A8m" + hemi "L"
    sba_by_code = {}
    for k, full_en in acr2full.items():
        m = re.match(r"^([A-Za-z]+)_(L|R)_(\d+)_(\d+)\s*\(([^)]+)\)$", k)
        if m:
            gyrus, hemi, total_p, part_i, inner = m.groups()
            sba_by_code[(inner.replace("+", ""), hemi)] = (gyrus, k, full_en)
            if inner == "1/2/3tl":
                sba_by_code[("1/2/3tonIa", hemi)] = (gyrus, k, full_en)
            if inner == "1/2/3t":
                sba_by_code[("1/2/3tru", hemi)] = (gyrus, k, full_en)

    bn_arr, bn_aff, _ = load_nii_bytes(src_nii.read_bytes())
    arr_2mm = resample_nearest(bn_arr, bn_aff, FSL_2MM_SHAPE, FSL_2MM_AFFINE, max_label=246)
    present_ids = set(np.unique(arr_2mm).tolist()) - {0}
    assert len(present_ids) == 246, f"Expected 246 BNA parcels, got {len(present_ids)}"

    labels_meta = []
    for line in lut_txt.splitlines():
        parts = line.strip().split()
        if len(parts) < 5:
            continue
        rid = int(parts[0])
        if rid == 0:
            continue
        code = parts[1]  # e.g. A8m_L
        r_c, g_c, b_c = int(parts[2]), int(parts[3]), int(parts[4])
        hex_color = f"#{r_c:02x}{g_c:02x}{b_c:02x}"
        hemi_char = "L" if code.endswith("_L") else "R"
        hemi = "left" if hemi_char == "L" else "right"
        short = code[:-2]
        # Strip leading 'A' for Brodmann lookup if needed
        key_clean = short[1:] if (short.startswith("A") and len(short) > 1 and short[1].isdigit()) else short
        sba = sba_by_code.get((key_clean.replace("+", ""), hemi_char))
        if not sba:
            raise ValueError(f"Unmatched BNA label {rid} {code} (key_clean={key_clean})")
        gyrus, sba_key, full_en = sba
        gyrus_zh, gyrus_en, rel = BNA_GYRUS_ZH[gyrus]
        sub_zh = BNA_SUB_DESC_ZH[key_clean]
        prefix_zh = "左侧" if hemi == "left" else "右侧"
        prefix_en = "Left " if hemi == "left" else "Right "

        # Clean up SBA English capitalization & minor typos
        en_clean = full_en.replace("dorsomeidal", "dorsomedial").replace("ventrolatral", "ventrolateral")
        en_clean = en_clean.replace("area1/2/3", "area 1/2/3").replace("amyg)", "amygdala)").replace("hipp)", "hippocampus)").replace(" )", ")")
        en_clean = re.sub(r",\s*(left|right)$", "", en_clean).strip()
        en_display = f"{prefix_en}{en_clean[0].upper()}{en_clean[1:]}"
        # For subcortex (Amyg/Hipp/Str/Tha) and distinct occipital gyri, avoid redundant gyrus repetition
        if gyrus in ("Amyg", "Hipp", "Str", "Tha", "Cun", "OcG", "sOcG"):
            zh_display = f"{prefix_zh}{sub_zh}"
        else:
            zh_display = f"{prefix_zh}{gyrus_zh} · {sub_zh}"
        grp = "subcortex" if rid >= 211 else "cortex"
        aliases = [code, sba_key, short, key_clean, sub_zh, gyrus_zh, gyrus_en]

        labels_meta.append({
            "id": rid,
            "source_id": rid,
            "source_name": sba_key,
            "layer": "atlas",
            "name_en": en_display,
            "name_zh": zh_display,
            "aliases": list(dict.fromkeys(aliases)),
            "related_terms": rel,
            "hemisphere": hemi,
            "group": grp,
            "color": hex_color,
        })

    nii_bytes = encode_nii_gz(arr_2mm, FSL_2MM_AFFINE, "Brainnetome Atlas 246 (Fan et al. 2016) MNI152 2mm")
    arr_check, _, _ = load_nii_bytes(nii_bytes)
    assert np.array_equal(arr_2mm, arr_check)

    sources_md = f"""# Brainnetome 246 脑网络组图谱（Fan et al., 2016 · 2 mm）

人类脑网络组图谱（Human Brainnetome Atlas, BNA）由中国科学院自动化研究所脑网络组研究中心基于连接组学构建，包含 **246 个**精细亚区（**210 个**皮层亚区 + **36 个**皮层下核团：杏仁核 4 区、海马 4 区、基底节 12 区、丘脑 16 区）。

- **空间网格**：MNI152 (`91 × 109 × 91`，体素边长 `2 mm`)
- **原始来源**：
  - 体积图谱：INCF Scalable Brain Atlas 官方镜像 [`BN_Atlas_274_noCb_uint16.nii.gz`](https://scalablebrainatlas.incf.org/templates/BNA/source/BN_Atlas_274_noCb_uint16.nii.gz)（原 1.25 mm MNI152，SHA-256：`{sha256_bytes(src_nii.read_bytes())}`）
  - 编号、配色与全称字典：`BN_Atlas_246_LUT.txt`（[脑网络组官方发布](http://atlas.brainnetome.org/download.html)）与 INCF Scalable Brain Atlas [`acr2full.json`](https://scalablebrainatlas.incf.org/templates/BNA/template/acr2full.json)
- **本项目处理说明**：从原图提取 1–246 号皮层与皮层下分区（不含 247–274 小脑附加标签），经 MNI152 仿射矩阵最近邻重采样至标准 2 mm 网格（不插值离散标签，246 个分区全部完整保留，且逐区校验奇数为左半球、偶数为右半球）；Yeo 7 / Yeo 17 覆盖由官方 Yeo 2011 1 mm LiberalMask 精确计算。

## 参考文献与许可

- Fan, L., Li, H., Zhuo, J., Zhang, Y., Wang, J., Chen, L., Yang, Z., Chu, C., Xie, S., Laird, A. R., Fox, P. T., Eickhoff, S. B., Yu, C., & Jiang, T. (2016). The Human Brainnetome Atlas: A New Brain Atlas Based on Connectional Architecture. *Cerebral Cortex*, 26(8), 3508–3526. https://doi.org/10.1093/cercor/bhw157
- 图谱公开发布供学术科研使用，详见 [atlas.brainnetome.org](http://atlas.brainnetome.org/)。中文译名与检索词由 3D_brain 补充。
"""
    license_txt = """Human Brainnetome Atlas (246 subregions)
Source: Brainnetome Center, Institute of Automation, Chinese Academy of Sciences
Portal: http://atlas.brainnetome.org/
INCF Scalable Brain Atlas mirror: https://scalablebrainatlas.incf.org/human/BNA
Citation: Fan, L., et al. (2016). The Human Brainnetome Atlas: A New Brain Atlas Based
on Connectional Architecture. Cerebral Cortex, 26(8), 3508-3526.
https://doi.org/10.1093/cercor/bhw157

Made freely available by the authors for academic research with proper citation.
"""
    write_atlas_bundle(
        atlas_id="brainnetome246",
        name="Brainnetome 246 脑网络组",
        name_en="Human Brainnetome Atlas (246)",
        version="Fan 2016 · 246 区 · 2 mm",
        license_name="Academic / Research (Fan et al. 2016)",
        license_url="http://atlas.brainnetome.org/",
        nii_filename="brainnetome246.nii.gz",
        nii_bytes=nii_bytes,
        arr=arr_2mm,
        aff=FSL_2MM_AFFINE,
        labels_meta=labels_meta,
        sources_md=sources_md,
        license_txt=license_txt,
        yeo_refs=yeo_refs,
        yeo7_arr=yeo7_arr, yeo7_aff=yeo7_aff,
        yeo17_arr=yeo17_arr, yeo17_aff=yeo17_aff,
    )

# =============================================================================
# 3. Schaefer 2018 · 200 Parcels (7 Networks, FSL MNI152 2mm)
# =============================================================================
SCHAEFER_NET_ZH = {
    "Vis": ("视觉网络", "Visual"),
    "SomMot": ("躯体运动网络", "Somatomotor"),
    "DorsAttn": ("背侧注意网络", "Dorsal attention"),
    "SalVentAttn": ("显著性 / 腹侧注意网络", "Salience / ventral attention"),
    "Limbic": ("边缘网络", "Limbic"),
    "Cont": ("控制网络", "Control"),
    "Default": ("默认网络", "Default mode"),
}

def build_schaefer200(yeo_refs, yeo7_arr, yeo7_aff, yeo17_arr, yeo17_aff):
    src_nii = RAW / "Schaefer200_2mm.nii.gz"
    src_lut = RAW / "Schaefer200_labels.txt"
    nii_bytes = src_nii.read_bytes()
    arr, aff, _ = load_nii_bytes(nii_bytes)
    present_ids = set(np.unique(arr).tolist()) - {0}
    assert len(present_ids) == 200

    labels_meta = []
    for line in src_lut.read_text(encoding="utf-8").splitlines():
        parts = line.strip().split()
        if len(parts) < 5:
            continue
        rid = int(parts[0])
        sname = parts[1]
        r_c, g_c, b_c = int(parts[2]), int(parts[3]), int(parts[4])
        hex_color = f"#{r_c:02x}{g_c:02x}{b_c:02x}"
        m = re.match(r"^7Networks_(LH|RH)_([^_]+)_(.+)$", sname)
        assert m, f"Unexpected Schaefer name {sname}"
        hemi = "left" if m.group(1) == "LH" else "right"
        net_zh, net_en = SCHAEFER_NET_ZH[m.group(2)]
        suffix = m.group(3)
        zh = f"{'左' if hemi == 'left' else '右'} · {net_zh} {suffix}"
        en = f"{'Left' if hemi == 'left' else 'Right'} · {net_en} {suffix}"
        labels_meta.append({
            "id": rid,
            "source_id": rid,
            "source_name": sname,
            "layer": "cortex",
            "name_en": en,
            "name_zh": zh,
            "aliases": [sname],
            "related_terms": [net_zh, net_en],
            "hemisphere": hemi,
            "group": "cortex",
            "color": hex_color,
        })

    sources_md = f"""# Schaefer 2018 · 200 皮层功能分区（7 网络 · FSL 2 mm）

Schaefer 2018 局部-全局梯度皮层功能图谱的 **200 分区（7 网络排序）**体素版本，覆盖大脑皮层，与现有 Schaefer 100 同源。

- **空间网格**：MNI152NLin6Asym (`91 × 109 × 91`，体素边长 `2 mm`)
- **固定来源**：CBIG 官方仓库固定提交 `634f676630929a71297852d01dd92a287103e861`
  - 原文件：`Schaefer2018_200Parcels_7Networks_order_FSLMNI152_2mm.nii.gz`（字节未修改，SHA-256：`{sha256_bytes(nii_bytes)}`）
  - 标签表：`freeview_lut/Schaefer2018_200Parcels_7Networks_order.txt`（SHA-256：`{sha256_bytes(src_lut.read_bytes())}`）
- **网络覆盖**：Yeo 7 / Yeo 17 覆盖由官方 Yeo 2011 1 mm LiberalMask 按体素中心最近邻计算。

## 参考文献与许可

- Schaefer, A., Kong, R., Gordon, E. M., Laumann, T. O., Zuo, X. N., Holmes, A. J., Eickhoff, S. B., & Yeo, B. T. T. (2018). Local-Global Parcellation of the Human Cerebral Cortex from Intrinsic Functional Connectivity MRI. *Cerebral Cortex*, 28(9), 3095–3114. https://doi.org/10.1093/cercor/bhx179
- CBIG 仓库遵循 MIT 许可。
"""
    license_txt = (ROOT / "public" / "demo" / "CBIG-LICENSE.txt").read_text(encoding="utf-8")
    write_atlas_bundle(
        atlas_id="schaefer200",
        name="Schaefer 200",
        name_en="Schaefer 2018 (200 Parcels · 7 Networks)",
        version="2018 · 7 网络 · FSL 2 mm",
        license_name="MIT",
        license_url="https://github.com/ThomasYeoLab/CBIG/blob/master/LICENSE.md",
        nii_filename="schaefer200.nii.gz",
        nii_bytes=nii_bytes,
        arr=arr,
        aff=aff,
        labels_meta=labels_meta,
        sources_md=sources_md,
        license_txt=license_txt,
        yeo_refs=yeo_refs,
        yeo7_arr=yeo7_arr, yeo7_aff=yeo7_aff,
        yeo17_arr=yeo17_arr, yeo17_aff=yeo17_aff,
    )

# =============================================================================
# 4. Desikan-Killiany (aparc 68 cortical + 15 subcortical/brainstem = 83 parcels)
# =============================================================================
DK_DICT = {
    "bankssts": ("颞上沟后壁", "Banks of the superior temporal sulcus", ["STS", "颞叶"]),
    "caudalanteriorcingulate": ("尾侧前扣带皮层", "Caudal anterior cingulate cortex", ["dACC", "前扣带", "ACC"]),
    "caudalmiddlefrontal": ("尾侧额中回", "Caudal middle frontal gyrus", ["MFG", "背外侧前额叶", "DLPFC"]),
    "cuneus": ("楔叶", "Cuneus", ["枕叶", "视觉皮层"]),
    "entorhinal": ("内嗅皮层", "Entorhinal cortex", ["内侧颞叶", "记忆"]),
    "fusiform": ("梭状回", "Fusiform gyrus", ["FFA", "枕颞叶"]),
    "inferiorparietal": ("顶下皮层", "Inferior parietal cortex", ["IPL", "顶下小叶", "角回"]),
    "inferiortemporal": ("颞下回", "Inferior temporal gyrus", ["ITG", "颞叶"]),
    "isthmuscingulate": ("扣带回峡部", "Isthmus of cingulate gyrus", ["后扣带", "PCC", "压后皮层"]),
    "lateraloccipital": ("外侧枕叶皮层", "Lateral occipital cortex", ["LOC", "枕叶"]),
    "lateralorbitofrontal": ("外侧眶额皮层", "Lateral orbitofrontal cortex", ["lOFC", "眶额", "OFC"]),
    "lingual": ("舌回", "Lingual gyrus", ["枕叶", "视觉皮层"]),
    "medialorbitofrontal": ("内侧眶额皮层", "Medial orbitofrontal cortex", ["mOFC", "vmPFC", "眶额"]),
    "middletemporal": ("颞中回", "Middle temporal gyrus", ["MTG", "颞叶"]),
    "parahippocampal": ("海马旁回", "Parahippocampal gyrus", ["PHG", "内侧颞叶"]),
    "paracentral": ("中央旁小叶", "Paracentral lobule", ["PCL"]),
    "parsopercularis": ("额下回岛盖部", "Pars opercularis", ["IFG", "布洛卡区", "Broca"]),
    "parsorbitalis": ("额下回眶部", "Pars orbitalis", ["IFG", "眶额"]),
    "parstriangularis": ("额下回三角部", "Pars triangularis", ["IFG", "布洛卡区", "Broca"]),
    "pericalcarine": ("距状沟周围皮层", "Pericalcarine cortex", ["V1", "初级视觉皮层"]),
    "postcentral": ("中央后回", "Postcentral gyrus", ["S1", "初级躯体感觉皮层"]),
    "posteriorcingulate": ("后扣带皮层", "Posterior cingulate cortex", ["PCC", "默认网络"]),
    "precentral": ("中央前回", "Precentral gyrus", ["M1", "初级运动皮层"]),
    "precuneus": ("楔前叶", "Precuneus", ["PCun", "默认网络"]),
    "rostralanteriorcingulate": ("吻侧前扣带皮层", "Rostral anterior cingulate cortex", ["rACC", "前扣带", "ACC"]),
    "rostralmiddlefrontal": ("吻侧额中回", "Rostral middle frontal gyrus", ["MFG", "前额叶", "DLPFC"]),
    "superiorfrontal": ("额上回", "Superior frontal gyrus", ["SFG", "前额叶"]),
    "superiorparietal": ("顶上皮层", "Superior parietal cortex", ["SPL", "顶上小叶"]),
    "superiortemporal": ("颞上回", "Superior temporal gyrus", ["STG", "听觉"]),
    "supramarginal": ("缘上回", "Supramarginal gyrus", ["SMG", "顶下小叶"]),
    "frontalpole": ("额极", "Frontal pole", ["前额叶", "BA10"]),
    "temporalpole": ("颞极", "Temporal pole", ["颞叶", "TP"]),
    "transversetemporal": ("颞横回", "Transverse temporal gyrus", ["Heschl", "A1", "初级听觉皮层"]),
    "insula": ("脑岛", "Insula", ["岛叶", "岛叶皮层"]),
    "thalamusproper": ("丘脑", "Thalamus", ["皮层下", "Thalamus"]),
    "caudate": ("尾状核", "Caudate", ["基底节", "纹状体"]),
    "putamen": ("壳核", "Putamen", ["基底节", "纹状体"]),
    "pallidum": ("苍白球", "Pallidum", ["基底节", "豆状核"]),
    "accumbensarea": ("伏隔核", "Nucleus accumbens", ["NAc", "腹侧纹状体"]),
    "hippocampus": ("海马", "Hippocampus", ["海马体", "内侧颞叶"]),
    "amygdala": ("杏仁核", "Amygdala", ["杏仁体", "边缘系统"]),
    "brainstem": ("脑干", "Brainstem", ["中脑", "脑桥", "延髓"]),
}

def build_desikan_killiany(yeo_refs, yeo7_arr, yeo7_aff, yeo17_arr, yeo17_aff):
    src_nii = RAW / "atlas-desikankilliany.nii.gz"
    src_csv = RAW / "atlas-desikankilliany.csv"
    dk_arr, dk_aff, _ = load_nii_bytes(src_nii.read_bytes())
    arr_2mm = resample_nearest(dk_arr, dk_aff, FSL_2MM_SHAPE, FSL_2MM_AFFINE)
    present_ids = set(np.unique(arr_2mm).tolist()) - {0}
    assert len(present_ids) == 83

    labels_meta = []
    with open(src_csv, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            rid = int(row["id"])
            slug = row["label"].strip()
            h_raw = row["hemisphere"].strip()
            struct_raw = row["structure"].strip()
            zh_base, en_base, rel = DK_DICT[slug]
            if h_raw == "B":
                hemi = "midline"
                zh, en = zh_base, en_base
                sname = slug
            else:
                hemi = "left" if h_raw == "L" else "right"
                zh = f"{'左侧' if hemi == 'left' else '右侧'}{zh_base}"
                en = f"{'Left' if hemi == 'left' else 'Right'} {en_base}"
                sname = f"{'lh' if hemi == 'left' else 'rh'}_{slug}" if struct_raw == "cortex" else f"{'Left' if hemi == 'left' else 'Right'}-{slug}"
            grp = "brainstem" if slug == "brainstem" else ("subcortex" if "subcortex" in struct_raw else "cortex")
            labels_meta.append({
                "id": rid,
                "source_id": rid,
                "source_name": sname,
                "layer": "atlas",
                "name_en": en,
                "name_zh": zh,
                "aliases": list(dict.fromkeys([sname, slug, zh_base, en_base])),
                "related_terms": rel,
                "hemisphere": hemi,
                "group": grp,
                "color": PALETTE[(rid - 1) % len(PALETTE)],
            })

    nii_bytes = encode_nii_gz(arr_2mm, FSL_2MM_AFFINE, "Desikan-Killiany 83 (FreeSurfer aparc+aseg) MNI152 2mm")
    arr_check, _, _ = load_nii_bytes(nii_bytes)
    assert np.array_equal(arr_2mm, arr_check)

    sources_md = f"""# Desikan–Killiany 解剖图谱（FreeSurfer aparc · 83 区 · 2 mm）

FreeSurfer 最经典的 Desikan–Killiany（2006）脑回解剖分区（**68 个**左右皮层脑区）与 FreeSurfer 标准皮层下/脑干分割（**15 个**深部结构：双侧丘脑、尾状核、壳核、苍白球、伏隔核、海马、杏仁核及脑干），合计 **83 个**纯净灰质解剖分区（不含脑白质与脑室）。

- **空间网格**：MNI152 (`91 × 109 × 91`，体素边长 `2 mm`)
- **原始来源**：`abagen`（Markello et al., 2021）公开发布的 MNI152 体积版 [`atlas-desikankilliany.nii.gz`](https://github.com/rmarkello/abagen/blob/main/abagen/data/atlas-desikankilliany.nii.gz) 与 [`atlas-desikankilliany.csv`](https://github.com/rmarkello/abagen/blob/main/abagen/data/atlas-desikankilliany.csv)（原 1 mm SHA-256：`{sha256_bytes(src_nii.read_bytes())}`）
- **本项目处理说明**：按 MNI152 仿射矩阵最近邻重采样至标准 2 mm 网格（不插值离散标签，83 个脑区完整保留）；Yeo 7 / Yeo 17 覆盖由官方 Yeo 2011 1 mm LiberalMask 精确计算。

## 参考文献与许可

- Desikan, R. S., Ségonne, F., Fischl, B., Quinn, B. T., Dickerson, B. C., Blacker, D., ... & Killiany, R. J. (2006). An automated labeling system for subdividing the human cerebral cortex on MRI scans into gyral based regions of interest. *NeuroImage*, 31(3), 968–980. https://doi.org/10.1016/j.neuroimage.2006.01.021
- Markello, R. D., et al. (2021). Standardizing workflows in imaging transcriptomics with the abagen toolbox. *eLife*, 10, e72129.（BSD-3-Clause 许可）
"""
    license_txt = """Desikan-Killiany Atlas (MNI152 volumetric parcellation via abagen)
Original atlas: Desikan et al. (2006), NeuroImage 31(3), 968-980.
Volumetric distribution: abagen (https://github.com/rmarkello/abagen), BSD-3-Clause License.
FreeSurfer license terms apply to upstream FreeSurfer parcellation definitions.
"""
    write_atlas_bundle(
        atlas_id="desikan-killiany",
        name="Desikan–Killiany 解剖图谱",
        name_en="Desikan–Killiany Atlas (83 Regions)",
        version="FreeSurfer · 83 区 · 2 mm",
        license_name="BSD-3-Clause / FreeSurfer",
        license_url="https://github.com/rmarkello/abagen/blob/main/LICENSE",
        nii_filename="desikan-killiany.nii.gz",
        nii_bytes=nii_bytes,
        arr=arr_2mm,
        aff=FSL_2MM_AFFINE,
        labels_meta=labels_meta,
        sources_md=sources_md,
        license_txt=license_txt,
        yeo_refs=yeo_refs,
        yeo7_arr=yeo7_arr, yeo7_aff=yeo7_aff,
        yeo17_arr=yeo17_arr, yeo17_aff=yeo17_aff,
    )

# =============================================================================
# 5. Destrieux 2009 (a2009s, 148 lateralized cortical gyri & sulci)
# =============================================================================
DESTRIEUX_DICT = {
    "G_and_S_frontomargin": ("额缘回与额缘沟", "Frontomarginal gyrus and sulcus", ["额极", "前额叶"]),
    "G_and_S_occipital_inf": ("枕下回与枕下沟", "Inferior occipital gyrus and sulcus", ["枕叶", "视觉"]),
    "G_and_S_paracentral": ("中央旁小叶与中央旁沟", "Paracentral lobule and sulcus", ["运动感觉"]),
    "G_and_S_subcentral": ("中央下回与中央下沟", "Subcentral gyrus and sulci", ["中央沟盖"]),
    "G_and_S_transv_frontopol": ("额极横回与横沟", "Transverse frontopolar gyri and sulci", ["额极", "前额叶"]),
    "G_and_S_cingul-Ant": ("前扣带回与前扣带沟", "Anterior part of cingulate gyrus and sulcus", ["ACC", "前扣带"]),
    "G_and_S_cingul-Mid-Ant": ("中前扣带回与沟", "Middle-anterior part of cingulate gyrus and sulcus", ["aMCC", "中扣带"]),
    "G_and_S_cingul-Mid-Post": ("中后扣带回与沟", "Middle-posterior part of cingulate gyrus and sulcus", ["pMCC", "中扣带"]),
    "G_cingul-Post-dorsal": ("背侧后扣带回", "Posterior-dorsal part of cingulate gyrus", ["dPCC", "后扣带"]),
    "G_cingul-Post-ventral": ("腹侧后扣带回", "Posterior-ventral part of cingulate gyrus", ["vPCC", "压后皮层", "后扣带"]),
    "G_cuneus": ("楔叶", "Cuneus", ["枕叶", "视觉"]),
    "G_front_inf-Opercular": ("额下回岛盖部", "Opercular part of inferior frontal gyrus", ["IFG", "布洛卡区"]),
    "G_front_inf-Orbital": ("额下回眶部", "Orbital part of inferior frontal gyrus", ["IFG", "眶额"]),
    "G_front_inf-Triangul": ("额下回三角部", "Triangular part of inferior frontal gyrus", ["IFG", "布洛卡区"]),
    "G_front_middle": ("额中回", "Middle frontal gyrus", ["MFG", "背外侧前额叶", "DLPFC"]),
    "G_front_sup": ("额上回", "Superior frontal gyrus", ["SFG", "前额叶"]),
    "G_Ins_lg_and_S_cent_ins": ("脑岛长回与岛中央沟", "Long insular gyrus and central sulcus of insula", ["脑岛", "岛叶"]),
    "G_insular_short": ("脑岛短回", "Short insular gyri", ["前脑岛", "岛叶"]),
    "G_occipital_middle": ("枕中回", "Middle occipital gyrus", ["MOG", "枕叶"]),
    "G_occipital_sup": ("枕上回", "Superior occipital gyrus", ["SOG", "枕叶"]),
    "G_oc-temp_lat-fusifor": ("枕颞外侧回（梭状回）", "Lateral occipito-temporal gyrus (fusiform gyrus)", ["梭状回", "FFA"]),
    "G_oc-temp_med-Lingual": ("枕颞内侧回（舌回）", "Lingual part of medial occipito-temporal gyrus", ["舌回", "枕叶"]),
    "G_oc-temp_med-Parahip": ("枕颞内侧回（海马旁回）", "Parahippocampal part of medial occipito-temporal gyrus", ["海马旁回", "PHG"]),
    "G_orbital": ("眶回", "Orbital gyri", ["眶额皮层", "OFC"]),
    "G_pariet_inf-Angular": ("角回", "Angular gyrus", ["AG", "顶下小叶"]),
    "G_pariet_inf-Supramar": ("缘上回", "Supramarginal gyrus", ["SMG", "顶下小叶"]),
    "G_parietal_sup": ("顶上小叶", "Superior parietal lobule", ["SPL", "顶叶"]),
    "G_postcentral": ("中央后回", "Postcentral gyrus", ["S1", "躯体感觉"]),
    "G_precentral": ("中央前回", "Precentral gyrus", ["M1", "运动皮层"]),
    "G_precuneus": ("楔前叶", "Precuneus", ["PCun", "默认网络"]),
    "G_rectus": ("直回", "Straight gyrus (gyrus rectus)", ["眶额", "OFC"]),
    "G_subcallosal": ("胼胝体下回", "Subcallosal gyrus", ["膝下前扣带", "sgACC"]),
    "G_temp_sup-G_T_transv": ("颞横回（Heschl回）", "Anterior transverse temporal gyrus (of Heschl)", ["Heschl", "A1", "听觉"]),
    "G_temp_sup-Lateral": ("颞上回外侧部", "Lateral aspect of superior temporal gyrus", ["STG", "颞上回"]),
    "G_temp_sup-Plan_polar": ("颞极平面", "Planum polare of superior temporal gyrus", ["STG", "听觉"]),
    "G_temp_sup-Plan_tempo": ("颞平面", "Planum temporale of superior temporal gyrus", ["STG", "韦尼克区", "听觉"]),
    "G_temporal_inf": ("颞下回", "Inferior temporal gyrus", ["ITG", "颞叶"]),
    "G_temporal_middle": ("颞中回", "Middle temporal gyrus", ["MTG", "颞叶"]),
    "Lat_Fis-ant-Horizont": ("外侧裂前水平支", "Horizontal ramus of anterior segment of lateral sulcus", ["外侧裂"]),
    "Lat_Fis-ant-Vertical": ("外侧裂前升支", "Vertical ramus of anterior segment of lateral sulcus", ["外侧裂"]),
    "Lat_Fis-post": ("外侧裂后段", "Posterior ramus of lateral sulcus", ["外侧裂"]),
    "Pole_occipital": ("枕极", "Occipital pole", ["V1", "枕叶"]),
    "Pole_temporal": ("颞极", "Temporal pole", ["TP", "颞叶"]),
    "S_calcarine": ("距状沟", "Calcarine sulcus", ["V1", "初级视觉皮层"]),
    "S_central": ("中央沟", "Central sulcus (Rolando's fissure)", ["运动感觉"]),
    "S_cingul-Marginalis": ("扣带沟边缘支", "Marginal branch of cingulate sulcus", ["扣带沟"]),
    "S_circular_insula_ant": ("岛环状沟前段", "Anterior segment of circular sulcus of insula", ["脑岛", "岛叶"]),
    "S_circular_insula_inf": ("岛环状沟下段", "Inferior segment of circular sulcus of insula", ["脑岛", "岛叶"]),
    "S_circular_insula_sup": ("岛环状沟上段", "Superior segment of circular sulcus of insula", ["脑岛", "岛叶"]),
    "S_collat_transv_ant": ("前横侧副沟", "Anterior transverse collateral sulcus", ["内侧颞叶"]),
    "S_collat_transv_post": ("后横侧副沟", "Posterior transverse collateral sulcus", ["枕颞叶"]),
    "S_front_inf": ("额下沟", "Inferior frontal sulcus", ["IFS", "额叶"]),
    "S_front_middle": ("额中沟", "Middle frontal sulcus", ["额叶"]),
    "S_front_sup": ("额上沟", "Superior frontal sulcus", ["SFS", "额叶"]),
    "S_interm_prim-Jensen": ("第一中间沟（Jensen沟）", "Sulcus intermedius primus (of Jensen)", ["顶下小叶"]),
    "S_intrapariet_and_P_trans": ("顶内沟与顶横沟", "Intraparietal sulcus and transverse parietal sulci", ["IPS", "顶叶", "背侧注意"]),
    "S_oc_middle_and_Lunatus": ("枕中沟与月状沟", "Middle occipital sulcus and lunatus sulcus", ["枕叶"]),
    "S_oc_sup_and_transversal": ("枕上沟与枕横沟", "Superior occipital sulcus and transverse occipital sulcus", ["枕叶"]),
    "S_occipital_ant": ("枕前沟", "Anterior occipital sulcus", ["枕叶"]),
    "S_oc-temp_lat": ("枕颞外侧沟", "Lateral occipito-temporal sulcus", ["枕颞叶"]),
    "S_oc-temp_med_and_Lingual": ("枕颞内侧沟与舌沟", "Medial occipito-temporal sulcus and lingual sulcus", ["侧副沟", "枕颞叶"]),
    "S_orbital_lateral": ("外侧眶沟", "Lateral orbital sulcus", ["眶额", "OFC"]),
    "S_orbital_med-olfact": ("内侧眶沟（嗅沟）", "Medial orbital sulcus (olfactory sulcus)", ["眶额", "嗅沟"]),
    "S_orbital-H_Shaped": ("H形眶沟", "Orbital sulci (H-shaped sulci)", ["眶额", "OFC"]),
    "S_parieto_occipital": ("顶枕沟", "Parieto-occipital sulcus", ["POS", "顶枕叶"]),
    "S_pericallosal": ("胼胝体沟", "Pericallosal sulcus", ["扣带"]),
    "S_postcentral": ("中央后沟", "Postcentral sulcus", ["顶叶", "躯体感觉"]),
    "S_precentral-inf-part": ("中央前沟下部", "Inferior part of precentral sulcus", ["额叶", "额眼区"]),
    "S_precentral-sup-part": ("中央前沟上部", "Superior part of precentral sulcus", ["额叶", "FEF"]),
    "S_suborbital": ("眶下沟", "Suborbital sulcus", ["内侧前额叶"]),
    "S_subparietal": ("顶下沟", "Subparietal sulcus", ["楔前叶", "后扣带"]),
    "S_temporal_inf": ("颞下沟", "Inferior temporal sulcus", ["颞叶"]),
    "S_temporal_sup": ("颞上沟", "Superior temporal sulcus", ["STS", "颞叶"]),
    "S_temporal_transverse": ("颞横沟", "Transverse temporal sulcus", ["听觉", "颞叶"]),
}

def build_destrieux2009(yeo_refs, yeo7_arr, yeo7_aff, yeo17_arr, yeo17_aff):
    tpath = RAW / "destrieux2009.tgz"
    with tarfile.open(tpath, "r:gz") as t:
        nii_raw = t.extractfile("destrieux2009_rois_lateralized.nii.gz").read()
        csv_raw = t.extractfile("destrieux2009_rois_labels_lateralized.csv").read().decode("utf-8")
    arr, aff, _ = load_nii_bytes(nii_raw)
    present_ids = set(np.unique(arr).tolist()) - {0}
    assert len(present_ids) == 148

    labels_meta = []
    for row in csv.DictReader(csv_raw.splitlines()):
        rid = int(row["index"])
        sname = row["name"].strip()
        if rid not in present_ids:
            continue
        hemi_char, base = sname.split(" ", 1)
        hemi = "left" if hemi_char == "L" else "right"
        zh_base, en_base, rel = DESTRIEUX_DICT[base]
        zh = f"{'左侧' if hemi == 'left' else '右侧'}{zh_base}"
        en = f"{'Left' if hemi == 'left' else 'Right'} {en_base}"
        labels_meta.append({
            "id": rid,
            "source_id": rid,
            "source_name": sname,
            "layer": "cortex",
            "name_en": en,
            "name_zh": zh,
            "aliases": list(dict.fromkeys([sname, base, zh_base, en_base])),
            "related_terms": rel,
            "hemisphere": hemi,
            "group": "cortex",
            "color": PALETTE[(rid - 1) % len(PALETTE)],
        })

    nii_bytes = encode_nii_gz(arr, aff, "Destrieux 2009 (a2009s lateralized 148) MNI152 2mm")
    arr_check, _, _ = load_nii_bytes(nii_bytes)
    assert np.array_equal(arr, arr_check)

    sources_md = f"""# Destrieux 2009 皮层脑沟脑回图谱（FreeSurfer a2009s · 148 区 · 2 mm）

Destrieux 2009（FreeSurfer `aparc.a2009s`）精细皮层解剖图谱，以皮层曲率为界系统划分全部脑回（Gyrus）与脑沟（Sulcus），每侧 74 区，共 **148 个**左右侧化皮层分区（不含内侧壁与白质）。

- **空间网格**：MNI152 (`76 × 93 × 76`，体素边长 `2 mm`)
- **原始来源**：NITRC / Nilearn 官方分发包 [`destrieux2009.tgz`](https://www.nitrc.org/frs/download.php/11942/destrieux2009.tgz) 中的 `destrieux2009_rois_lateralized.nii.gz` 与 `destrieux2009_rois_labels_lateralized.csv`（原包 SHA-256：`{sha256_bytes(tpath.read_bytes())}`）
- **本项目处理说明**：完整保留全部 148 个有效分区的原始 2 mm 体素值与仿射矩阵，仅标准化 NIfTI 头部的空间单位代码（毫米）与 `sform_code=4`；Yeo 7 / Yeo 17 网络覆盖由官方 Yeo 2011 1 mm LiberalMask 按体素中心最近邻计算。

## 参考文献与许可

- Destrieux, C., Fischl, B., Dale, A., & Halgren, E. (2010). Automatic parcellation of human cortical gyri and sulci using standard anatomical nomenclature. *NeuroImage*, 53(1), 1–15. https://doi.org/10.1016/j.neuroimage.2010.06.010
- 体积分发源自 NITRC / Nilearn，遵循上游 FreeSurfer / Destrieux 科研使用条款。中文译名由 3D_brain 补充。
"""
    license_txt = """Destrieux 2009 Cortical Atlas (FreeSurfer aparc.a2009s, lateralized 148 regions)
Source: NITRC / Nilearn (https://www.nitrc.org/frs/download.php/11942/destrieux2009.tgz)
Citation: Destrieux, C., Fischl, B., Dale, A., & Halgren, E. (2010). Automatic parcellation
of human cortical gyri and sulci using standard anatomical nomenclature. NeuroImage, 53(1), 1-15.
https://doi.org/10.1016/j.neuroimage.2010.06.010

Distributed for research and educational use under FreeSurfer / Destrieux attribution terms.
"""
    write_atlas_bundle(
        atlas_id="destrieux2009",
        name="Destrieux 2009 脑沟脑回",
        name_en="Destrieux 2009 Atlas (148 Cortical Regions)",
        version="a2009s · 148 区 · 2 mm",
        license_name="FreeSurfer / Research (Destrieux et al. 2010)",
        license_url="https://surfer.nmr.mgh.harvard.edu/fswiki/CorticalParcellation",
        nii_filename="destrieux2009.nii.gz",
        nii_bytes=nii_bytes,
        arr=arr,
        aff=aff,
        labels_meta=labels_meta,
        sources_md=sources_md,
        license_txt=license_txt,
        yeo_refs=yeo_refs,
        yeo7_arr=yeo7_arr, yeo7_aff=yeo7_aff,
        yeo17_arr=yeo17_arr, yeo17_aff=yeo17_aff,
    )

def write_atlas_bundle(
    atlas_id, name, name_en, version, license_name, license_url,
    nii_filename, nii_bytes, arr, aff, labels_meta, sources_md, license_txt,
    yeo_refs, yeo7_arr, yeo7_aff, yeo17_arr, yeo17_aff,
):
    out_dir = OUT_ROOT / atlas_id
    out_dir.mkdir(parents=True, exist_ok=True)
    nii_sha = sha256_bytes(nii_bytes)
    (out_dir / nii_filename).write_bytes(nii_bytes)

    label_ids = sorted(int(r["id"]) for r in labels_meta)
    labels_sorted = sorted(labels_meta, key=lambda r: int(r["id"]))

    atlas_manifest = {
        "schema_version": 1,
        "id": atlas_id,
        "space": "MNI152NLin6Asym",
        "name": name,
        "name_en": name_en,
        "version": version,
        "license": license_name,
        "license_url": license_url,
        "grid": {
            "shape": list(arr.shape),
            "affine": aff.tolist(),
            "voxel_size_mm": [float(np.linalg.norm(aff[:3, i])) for i in range(3)],
        },
        "layers": [
            {
                "id": "atlas",
                "file": nii_filename,
                "sha256": nii_sha,
                "label_ids": label_ids,
            }
        ],
        "labels": labels_sorted,
    }
    manifest_bytes = json.dumps(atlas_manifest, ensure_ascii=False, indent=2).encode("utf-8")
    (out_dir / "atlas.json").write_bytes(manifest_bytes)
    atlas_sha = sha256_bytes(manifest_bytes)

    atlas_info = {
        "id": atlas_id,
        "name": name,
        "version": version,
        "space": "MNI152NLin6Asym",
        "sha256": atlas_sha,
        "label_count": len(labels_sorted),
        "layers": {"atlas": nii_sha},
    }
    net_data = compute_yeo_overlap(
        arr, aff, labels_sorted, atlas_info, yeo_refs,
        yeo7_arr, yeo7_aff, yeo17_arr, yeo17_aff,
    )
    # Self-verify coverage denominators sum to 1
    for key, reg in net_data["atlases"]["volume"]["regions"].items():
        for sc in ("yeo7", "yeo17"):
            dist = reg["networks"][sc]
            total_f = dist["uncovered_fraction"] + sum(o["fraction"] for o in dist["overlaps"])
            assert abs(total_f - 1.0) < 1e-9, f"{atlas_id} {key} {sc} sum={total_f}"

    net_bytes = json.dumps(net_data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    (out_dir / "network-overlap.json").write_bytes(net_bytes)
    net_sha = sha256_bytes(net_bytes)

    analysis_manifest = {
        "schema_version": 1,
        "atlas_id": atlas_id,
        "atlas_sha256": atlas_sha,
        "functional_sha256": None,
        "network_sha256": net_sha,
        "completed_at_beijing": datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat(),
        "roi_count": len(labels_sorted),
        "validation_passed": True,
    }
    (out_dir / "analysis-manifest.json").write_bytes(
        json.dumps(analysis_manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    )
    (out_dir / "SOURCES.md").write_text(sources_md, encoding="utf-8")
    (out_dir / "LICENSE.txt").write_text(license_txt, encoding="utf-8")
    print(f"[OK] {atlas_id}: {len(labels_sorted)} regions, nii={len(nii_bytes)//1024} KB, net={len(net_bytes)//1024} KB")

def main():
    # Reuse canonical Yeo 7/17 reference definitions from existing anatomical-mni152
    existing_net = json.loads((OUT_ROOT / "anatomical-mni152" / "network-overlap.json").read_text(encoding="utf-8"))
    yeo_refs = existing_net["references"]
    yeo7_arr, yeo7_aff, _ = load_nii_bytes((RAW / "Yeo7_1mm_Liberal.nii.gz").read_bytes())
    yeo17_arr, yeo17_aff, _ = load_nii_bytes((RAW / "Yeo17_1mm_Liberal.nii.gz").read_bytes())

    build_aal3(yeo_refs, yeo7_arr, yeo7_aff, yeo17_arr, yeo17_aff)
    build_brainnetome246(yeo_refs, yeo7_arr, yeo7_aff, yeo17_arr, yeo17_aff)
    build_schaefer200(yeo_refs, yeo7_arr, yeo7_aff, yeo17_arr, yeo17_aff)
    build_desikan_killiany(yeo_refs, yeo7_arr, yeo7_aff, yeo17_arr, yeo17_aff)
    build_destrieux2009(yeo_refs, yeo7_arr, yeo7_aff, yeo17_arr, yeo17_aff)

if __name__ == "__main__":
    main()
