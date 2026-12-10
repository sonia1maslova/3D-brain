#!/usr/bin/env python3
"""
Build the HCP-1065 Population-Averaged White-Matter Tractography Streamline Atlas
(`public/atlases/hcp1065-tracts/`) in exact MNI152NLin6Asym world millimetres.

Source:
  - Official HCP-1065 Population-Averaged Tractography Atlas (Yeh, 2022, Nature Communications)
    https://github.com/data-others/atlas/releases/download/hcp1065/hcp1065_avg_tracts_tt.zip
    License: CC BY-SA 4.0 + WU-Minn HCP Consortium acknowledgment.
  - Nonlinear point transformation from ICBM152 2009a/c Asymmetric -> MNI152NLin6Asym using
    the official TemplateFlow composite transform cached by `scripts/atlas_data_io.py`.

Output binary format (`BRNTRK02`, gzipped):
  - Header (24 bytes):
      [0..7]   ASCII magic "BRNTRK02"
      [8..11]  uint32 LE bundleCount
      [12..15] uint32 LE streamlineCount
      [16..19] uint32 LE pointCount
      [20..23] float32 LE scaleMm (0.05 mm)
  - Streamline headers:
      uint16 LE[streamlineCount] bundleIds (1-based)
      uint16 LE[streamlineCount] pointCounts
  - Delta-quantized coordinates:
      int16 LE[pointCount * 3]
      For each streamline, point 0 is absolute quantized `round(xyz / scaleMm)`,
      and point i > 0 is signed delta `q[i] - q[i - 1]`.
  - Per-point volumetric Fiber Ambient Occlusion:
      uint8[pointCount] mapped linearly to [0.0, 1.0].
"""

import gzip
import hashlib
import io
import json
import struct
import sys
import zipfile
from pathlib import Path

import numpy as np
from scipy.io import loadmat
from scipy.ndimage import gaussian_filter, map_coordinates

from atlas_data_io import (
    FORWARD,
    PUBLIC,
    ROOT,
    WARP_INPUTS,
    cached,
    templateflow_input,
)

HCP_URL = "https://github.com/data-others/atlas/releases/download/hcp1065/hcp1065_avg_tracts_tt.zip"
HCP_SHA256 = "e4529821bbde7143f06832f41034deca2d3f83d62ba84bd6185b25e8bbaaa935"
HCP_CACHE = ROOT / ".cache" / "raw_atlases" / "hcp1065" / "hcp1065_avg_tracts_tt.zip"
OUT_DIR = PUBLIC / "atlases" / "hcp1065-tracts"
SCALE_MM = 0.05
DENSITY_SCALE = 3.4
EXTRA_CURVE_POINTS = 4

FAMILY_SPECS = {
    "association": {
        "id": "association",
        "name_zh": "联络纤维",
        "name_en": "Association",
        "color": "#5f8db5",
        "desc_zh": "连接同侧大脑半球内不同皮层脑区",
        "desc_en": "Connects cortical regions within the same cerebral hemisphere",
        "shades": [
            "#5f8db5",
            "#709bc0",
            "#4f7da6",
            "#7fa6c8",
            "#5b86ad",
            "#6892b8",
            "#4c7499",
            "#82aacb",
        ],
    },
    "projection": {
        "id": "projection",
        "name_zh": "投射纤维",
        "name_en": "Projection",
        "color": "#c47e62",
        "desc_zh": "连接大脑皮层与丘脑、脑干及脊髓等皮层下结构",
        "desc_en": "Connects cerebral cortex with thalamus, brainstem, and spinal cord",
        "shades": [
            "#c47e62",
            "#cf8f73",
            "#b46e54",
            "#d69e83",
            "#be785d",
            "#c9886c",
        ],
    },
    "commissural": {
        "id": "commissural",
        "name_zh": "连合纤维",
        "name_en": "Commissural",
        "color": "#649e8a",
        "desc_zh": "跨中线连接左右大脑半球对应皮层区域",
        "desc_en": "Crosses the midline to connect homologous regions across hemispheres",
        "shades": [
            "#649e8a",
            "#76ad99",
            "#548d7a",
        ],
    },
    "brainstem": {
        "id": "brainstem",
        "name_zh": "脑干与小脑纤维",
        "name_en": "Brainstem & Cerebellar",
        "color": "#947cb0",
        "desc_zh": "位于脑干及小脑脚内的传导束与联络通路",
        "desc_en": "Tracts and peduncles within the brainstem and cerebellum",
        "shades": [
            "#947cb0",
            "#a48dbf",
            "#826b9e",
            "#b09cc8",
        ],
    },
}

# Curated 46 iconic human white-matter fiber bundles from HCP-1065 (Yeh 2022).
# Each entry: (zip_path, group, hemisphere, abbr, en_base, zh_base, count, n_pts, aliases, related, pathway_zh, pathway_en)
BUNDLE_SPECS = [
    # --- Commissural (2) ---
    (
        "commissural/CC.tt.gz",
        "commissural",
        "midline",
        "CC",
        "Corpus Callosum",
        "胼胝体",
        240,
        28,
        ["CC", "corpus callosum", "callosal fibers", "胼胝体", "大脑连合"],
        ["genu", "body", "splenium", "forceps major", "forceps minor", "胼胝体膝", "胼胝体压部"],
        "人脑最大的半球间连合纤维束，经膝部、体部与压部横跨中线并呈扇形辐射连接左右大脑半球对应额、顶、枕、颞叶皮层。",
        "Largest interhemispheric commissural bundle, arching across the midline through the genu, body, and splenium to connect homologous bilateral frontal, parietal, occipital, and temporal cortices.",
    ),
    (
        "commissural/AC.tt.gz",
        "commissural",
        "midline",
        "AC",
        "Anterior Commissure",
        "前连合",
        48,
        24,
        ["AC", "anterior commissure", "前连合"],
        ["temporal lobe", "olfactory", "amygdala", "颞叶前部", "终板"],
        "位于穹窿柱前方横过中线的紧凑连合纤维束，向两侧延伸并连接双侧颞叶前部、颞极、杏仁核邻近白质及嗅脑结构。",
        "Compact midline commissural bundle crossing anterior to the columns of the fornix, linking bilateral anterior temporal lobes, temporal poles, and olfactory/amygdaloid regions.",
    ),
    # --- Association (24) ---
    (
        "association/AF_L.tt.gz",
        "association",
        "left",
        "AF",
        "Arcuate Fasciculus",
        "弓状束",
        85,
        26,
        ["AF", "arcuate fasciculus", "弓状束"],
        ["SLF", "Broca", "Wernicke", "Sylvian fissure", "额下回", "颞上回", "颞中回"],
        "绕外侧裂后缘呈弓形弯行的长程联络纤维束，连接额下回/额中回后部、前运动区与颞上回、颞中回后部皮层。",
        "Arch-shaped perisylvian association bundle curving around the posterior Sylvian fissure to connect posterior inferior/middle frontal cortex with posterior superior and middle temporal cortices.",
    ),
    (
        "association/AF_R.tt.gz",
        "association",
        "right",
        "AF",
        "Arcuate Fasciculus",
        "弓状束",
        75,
        26,
        ["AF", "arcuate fasciculus", "弓状束"],
        ["SLF", "Sylvian fissure", "额下回", "颞上回", "颞中回"],
        "绕外侧裂后缘呈弓形弯行的长程联络纤维束，连接额下回/额中回后部、前运动区与颞上回、颞中回后部皮层。",
        "Arch-shaped perisylvian association bundle curving around the posterior Sylvian fissure to connect posterior inferior/middle frontal cortex with posterior superior and middle temporal cortices.",
    ),
    (
        "association/SLF1_L.tt.gz",
        "association",
        "left",
        "SLF1",
        "Superior Longitudinal Fasciculus I",
        "上纵束第一支 (SLF I)",
        55,
        24,
        ["SLF1", "SLF I", "SLF", "superior longitudinal fasciculus 1", "上纵束第一支", "上纵束"],
        ["superior frontal gyrus", "superior parietal lobule", "precuneus", "额上回", "顶上小叶", "楔前叶"],
        "上纵束最背内侧分支，沿额上回深部向后走行，连接顶上小叶、楔前叶与额上回及辅助运动区皮层。",
        "Dorsomedial branch of the superior longitudinal fasciculus connecting the superior parietal lobule and precuneus with the superior frontal gyrus and supplementary motor area.",
    ),
    (
        "association/SLF1_R.tt.gz",
        "association",
        "right",
        "SLF1",
        "Superior Longitudinal Fasciculus I",
        "上纵束第一支 (SLF I)",
        55,
        24,
        ["SLF1", "SLF I", "SLF", "superior longitudinal fasciculus 1", "上纵束第一支", "上纵束"],
        ["superior frontal gyrus", "superior parietal lobule", "precuneus", "额上回", "顶上小叶", "楔前叶"],
        "上纵束最背内侧分支，沿额上回深部向后走行，连接顶上小叶、楔前叶与额上回及辅助运动区皮层。",
        "Dorsomedial branch of the superior longitudinal fasciculus connecting the superior parietal lobule and precuneus with the superior frontal gyrus and supplementary motor area.",
    ),
    (
        "association/SLF2_L.tt.gz",
        "association",
        "left",
        "SLF2",
        "Superior Longitudinal Fasciculus II",
        "上纵束第二支 (SLF II)",
        65,
        24,
        ["SLF2", "SLF II", "SLF", "superior longitudinal fasciculus 2", "上纵束第二支", "上纵束"],
        ["middle frontal gyrus", "angular gyrus", "额中回", "角回", "顶下小叶"],
        "位于岛叶背外侧与放射冠外侧的上纵束主干支，连接顶下小叶角回与背外侧额中回及额上回外侧皮层。",
        "Core dorsolateral branch of the superior longitudinal fasciculus running lateral to the corona radiata, connecting the angular gyrus with the middle and dorsolateral frontal gyri.",
    ),
    (
        "association/SLF2_R.tt.gz",
        "association",
        "right",
        "SLF2",
        "Superior Longitudinal Fasciculus II",
        "上纵束第二支 (SLF II)",
        65,
        24,
        ["SLF2", "SLF II", "SLF", "superior longitudinal fasciculus 2", "上纵束第二支", "上纵束"],
        ["middle frontal gyrus", "angular gyrus", "额中回", "角回", "顶下小叶"],
        "位于岛叶背外侧与放射冠外侧的上纵束主干支，连接顶下小叶角回与背外侧额中回及额上回外侧皮层。",
        "Core dorsolateral branch of the superior longitudinal fasciculus running lateral to the corona radiata, connecting the angular gyrus with the middle and dorsolateral frontal gyri.",
    ),
    (
        "association/SLF3_L.tt.gz",
        "association",
        "left",
        "SLF3",
        "Superior Longitudinal Fasciculus III",
        "上纵束第三支 (SLF III)",
        60,
        24,
        ["SLF3", "SLF III", "SLF", "superior longitudinal fasciculus 3", "上纵束第三支", "上纵束"],
        ["inferior frontal gyrus", "supramarginal gyrus", "额下回", "缘上回", "中央盖部"],
        "上纵束最腹外侧分支，沿外侧裂上方走行，连接顶下小叶缘上回与额下回盖部/三角部及腹侧前运动皮层。",
        "Ventrolateral branch of the superior longitudinal fasciculus above the Sylvian fissure, linking the supramarginal gyrus with the inferior frontal gyrus and ventral premotor cortex.",
    ),
    (
        "association/SLF3_R.tt.gz",
        "association",
        "right",
        "SLF3",
        "Superior Longitudinal Fasciculus III",
        "上纵束第三支 (SLF III)",
        60,
        24,
        ["SLF3", "SLF III", "SLF", "superior longitudinal fasciculus 3", "上纵束第三支", "上纵束"],
        ["inferior frontal gyrus", "supramarginal gyrus", "额下回", "缘上回", "中央盖部"],
        "上纵束最腹外侧分支，沿外侧裂上方走行，连接顶下小叶缘上回与额下回盖部/三角部及腹侧前运动皮层。",
        "Ventrolateral branch of the superior longitudinal fasciculus above the Sylvian fissure, linking the supramarginal gyrus with the inferior frontal gyrus and ventral premotor cortex.",
    ),
    (
        "association/IFOF_L.tt.gz",
        "association",
        "left",
        "IFOF",
        "Inferior Fronto-Occipital Fasciculus",
        "下额枕束",
        85,
        26,
        ["IFOF", "IFO", "inferior fronto-occipital fasciculus", "下额枕束", "额枕下束"],
        ["external capsule", "sagittal stratum", "occipital lobe", "frontal lobe", "外囊", "矢状层", "枕叶", "额下回"],
        "全脑最长的腹侧长程联络纤维束，自枕叶及顶枕叶向前经矢状层、颞干与外囊/最外囊腹侧，扇形止于眶额、额下回与前额叶皮层。",
        "Longest ventral association bundle, extending from occipital and parieto-occipital cortices through the sagittal stratum, temporal stem, and ventral external/extreme capsule into orbitofrontal and inferior/prefrontal cortices.",
    ),
    (
        "association/IFOF_R.tt.gz",
        "association",
        "right",
        "IFOF",
        "Inferior Fronto-Occipital Fasciculus",
        "下额枕束",
        85,
        26,
        ["IFOF", "IFO", "inferior fronto-occipital fasciculus", "下额枕束", "额枕下束"],
        ["external capsule", "sagittal stratum", "occipital lobe", "frontal lobe", "外囊", "矢状层", "枕叶", "额下回"],
        "全脑最长的腹侧长程联络纤维束，自枕叶及顶枕叶向前经矢状层、颞干与外囊/最外囊腹侧，扇形止于眶额、额下回与前额叶皮层。",
        "Longest ventral association bundle, extending from occipital and parieto-occipital cortices through the sagittal stratum, temporal stem, and ventral external/extreme capsule into orbitofrontal and inferior/prefrontal cortices.",
    ),
    (
        "association/ILF_L.tt.gz",
        "association",
        "left",
        "ILF",
        "Inferior Longitudinal Fasciculus",
        "下纵束",
        75,
        24,
        ["ILF", "inferior longitudinal fasciculus", "下纵束"],
        ["occipital lobe", "temporal pole", "fusiform gyrus", "枕叶", "颞极", "梭状回"],
        "沿侧脑室后角及下角外侧壁前行的腹侧枕颞联络纤维束，直接连接枕叶外侧与底面皮层至颞下回、梭状回及颞极。",
        "Ventral occipitotemporal association tract running along the lateral wall of the occipital and temporal ventricular horns, linking occipital cortex with inferior temporal, fusiform, and anterior temporal cortices.",
    ),
    (
        "association/ILF_R.tt.gz",
        "association",
        "right",
        "ILF",
        "Inferior Longitudinal Fasciculus",
        "下纵束",
        75,
        24,
        ["ILF", "inferior longitudinal fasciculus", "下纵束"],
        ["occipital lobe", "temporal pole", "fusiform gyrus", "枕叶", "颞极", "梭状回"],
        "沿侧脑室后角及下角外侧壁前行的腹侧枕颞联络纤维束，直接连接枕叶外侧与底面皮层至颞下回、梭状回及颞极。",
        "Ventral occipitotemporal association tract running along the lateral wall of the occipital and temporal ventricular horns, linking occipital cortex with inferior temporal, fusiform, and anterior temporal cortices.",
    ),
    (
        "association/MdLF_L.tt.gz",
        "association",
        "left",
        "MdLF",
        "Middle Longitudinal Fasciculus",
        "中纵束",
        55,
        24,
        ["MdLF", "MLF", "middle longitudinal fasciculus", "中纵束"],
        ["superior temporal gyrus", "angular gyrus", "superior parietal lobule", "颞上回", "角回", "顶上小叶"],
        "沿颞上回深部白质斜向后上方走行的长程联络纤维束，连接颞极与颞上回前中段至角回及顶上小叶皮层。",
        "Longitudinal association tract coursing within the superior temporal gyrus white matter, connecting the anterior and middle superior temporal gyrus with the angular gyrus and superior parietal lobule.",
    ),
    (
        "association/MdLF_R.tt.gz",
        "association",
        "right",
        "MdLF",
        "Middle Longitudinal Fasciculus",
        "中纵束",
        55,
        24,
        ["MdLF", "MLF", "middle longitudinal fasciculus", "中纵束"],
        ["superior temporal gyrus", "angular gyrus", "superior parietal lobule", "颞上回", "角回", "顶上小叶"],
        "沿颞上回深部白质斜向后上方走行的长程联络纤维束，连接颞极与颞上回前中段至角回及顶上小叶皮层。",
        "Longitudinal association tract coursing within the superior temporal gyrus white matter, connecting the anterior and middle superior temporal gyrus with the angular gyrus and superior parietal lobule.",
    ),
    (
        "association/UF_L.tt.gz",
        "association",
        "left",
        "UF",
        "Uncinate Fasciculus",
        "钩束",
        65,
        22,
        ["UF", "UNC", "uncinate fasciculus", "钩束"],
        ["temporal pole", "orbitofrontal cortex", "limen insulae", "颞极", "眶额皮层", "岛阈"],
        "呈 C 形钩状绕外侧裂底与岛阈前方弯行的腹侧联络束，连接颞极及颞叶前内侧与眶额及腹侧前额叶皮层。",
        "Hook-shaped ventral association bundle curving around the floor of the lateral fissure at the limen insulae to connect the anterior temporal lobe with orbitofrontal and ventral prefrontal cortices.",
    ),
    (
        "association/UF_R.tt.gz",
        "association",
        "right",
        "UF",
        "Uncinate Fasciculus",
        "钩束",
        65,
        22,
        ["UF", "UNC", "uncinate fasciculus", "钩束"],
        ["temporal pole", "orbitofrontal cortex", "limen insulae", "颞极", "眶额皮层", "岛阈"],
        "呈 C 形钩状绕外侧裂底与岛阈前方弯行的腹侧联络束，连接颞极及颞叶前内侧与眶额及腹侧前额叶皮层。",
        "Hook-shaped ventral association bundle curving around the floor of the lateral fissure at the limen insulae to connect the anterior temporal lobe with orbitofrontal and ventral prefrontal cortices.",
    ),
    (
        "association/FAT_L.tt.gz",
        "association",
        "left",
        "FAT",
        "Frontal Aslant Tract",
        "额叶斜束",
        55,
        22,
        ["FAT", "frontal aslant tract", "额叶斜束", "额斜束"],
        ["superior frontal gyrus", "SMA", "inferior frontal gyrus", "额上回", "辅助运动区", "额下回"],
        "在额叶内斜行上下的短中程联络纤维束，连接额上回内侧（含辅助运动区/前辅助运动区）与额下回盖部皮层。",
        "Oblique intralobar frontal association bundle connecting the medial superior frontal gyrus (SMA/pre-SMA) with the pars opercularis of the inferior frontal gyrus.",
    ),
    (
        "association/FAT_R.tt.gz",
        "association",
        "right",
        "FAT",
        "Frontal Aslant Tract",
        "额叶斜束",
        55,
        22,
        ["FAT", "frontal aslant tract", "额叶斜束", "额斜束"],
        ["superior frontal gyrus", "SMA", "inferior frontal gyrus", "额上回", "辅助运动区", "额下回"],
        "在额叶内斜行上下的短中程联络纤维束，连接额上回内侧（含辅助运动区/前辅助运动区）与额下回盖部皮层。",
        "Oblique intralobar frontal association bundle connecting the medial superior frontal gyrus (SMA/pre-SMA) with the pars opercularis of the inferior frontal gyrus.",
    ),
    (
        "association/VOF_L.tt.gz",
        "association",
        "left",
        "VOF",
        "Vertical Occipital Fasciculus",
        "垂直枕束",
        45,
        20,
        ["VOF", "vertical occipital fasciculus", "垂直枕束"],
        ["occipital lobe", "fusiform gyrus", "dorsal visual", "ventral visual", "枕叶", "梭状回"],
        "位于枕叶外侧、垂直上下走行的叶内联络纤维束，直接连接枕叶背侧（顶枕/枕上回）与腹侧枕颞（梭状回/枕下回）皮层。",
        "Vertically oriented association bundle in the lateral occipital lobe connecting dorsal occipital/parieto-occipital cortices with ventral occipitotemporal cortices.",
    ),
    (
        "association/VOF_R.tt.gz",
        "association",
        "right",
        "VOF",
        "Vertical Occipital Fasciculus",
        "垂直枕束",
        45,
        20,
        ["VOF", "vertical occipital fasciculus", "垂直枕束"],
        ["occipital lobe", "fusiform gyrus", "dorsal visual", "ventral visual", "枕叶", "梭状回"],
        "位于枕叶外侧、垂直上下走行的叶内联络纤维束，直接连接枕叶背侧（顶枕/枕上回）与腹侧枕颞（梭状回/枕下回）皮层。",
        "Vertically oriented association bundle in the lateral occipital lobe connecting dorsal occipital/parieto-occipital cortices with ventral occipitotemporal cortices.",
    ),
    (
        "association/C_FP_L.tt.gz",
        "association",
        "left",
        "CGC",
        "Cingulum (Frontal-Parietal)",
        "扣带束（额顶背侧部）",
        65,
        24,
        ["CGC", "C_FP", "CG", "dorsal cingulum", "cingulum bundle", "扣带束", "背侧扣带束"],
        ["cingulate gyrus", "corpus callosum", "precuneus", "扣带回", "胼胝体背侧", "楔前叶"],
        "紧贴胼胝体背侧沿扣带回前后走行的主干联络纤维，连接内侧前额叶、前扣带回、后扣带回与楔前叶。",
        "Dorsal longitudinal division of the cingulum running immediately superior to the corpus callosum, connecting medial prefrontal, anterior/posterior cingulate, and precuneus cortices.",
    ),
    (
        "association/C_FP_R.tt.gz",
        "association",
        "right",
        "CGC",
        "Cingulum (Frontal-Parietal)",
        "扣带束（额顶背侧部）",
        65,
        24,
        ["CGC", "C_FP", "CG", "dorsal cingulum", "cingulum bundle", "扣带束", "背侧扣带束"],
        ["cingulate gyrus", "corpus callosum", "precuneus", "扣带回", "胼胝体背侧", "楔前叶"],
        "紧贴胼胝体背侧沿扣带回前后走行的主干联络纤维，连接内侧前额叶、前扣带回、后扣带回与楔前叶。",
        "Dorsal longitudinal division of the cingulum running immediately superior to the corpus callosum, connecting medial prefrontal, anterior/posterior cingulate, and precuneus cortices.",
    ),
    (
        "association/C_PH_L.tt.gz",
        "association",
        "left",
        "CGH",
        "Cingulum (Parahippocampal)",
        "扣带束（海马旁部）",
        45,
        22,
        ["CGH", "C_PH", "parahippocampal cingulum", "ventral cingulum", "海马旁扣带束", "扣带束海马部"],
        ["hippocampus", "parahippocampal gyrus", "retrosplenial cortex", "海马", "海马旁回", "压后皮层"],
        "扣带束绕胼胝体压部折入颞叶内侧的腹侧分支，沿海马旁回走行并连接压后/后扣带皮层与海马结构。",
        "Ventral temporal division of the cingulum curving around the splenium into the parahippocampal gyrus to connect retrosplenial/posterior cingulate areas with the hippocampal formation.",
    ),
    (
        "association/C_PH_R.tt.gz",
        "association",
        "right",
        "CGH",
        "Cingulum (Parahippocampal)",
        "扣带束（海马旁部）",
        45,
        22,
        ["CGH", "C_PH", "parahippocampal cingulum", "ventral cingulum", "海马旁扣带束", "扣带束海马部"],
        ["hippocampus", "parahippocampal gyrus", "retrosplenial cortex", "海马", "海马旁回", "压后皮层"],
        "扣带束绕胼胝体压部折入颞叶内侧的腹侧分支，沿海马旁回走行并连接压后/后扣带皮层与海马结构。",
        "Ventral temporal division of the cingulum curving around the splenium into the parahippocampal gyrus to connect retrosplenial/posterior cingulate areas with the hippocampal formation.",
    ),
    # --- Projection (14) ---
    (
        "projection/CST_L.tt.gz",
        "projection",
        "left",
        "CST",
        "Corticospinal Tract",
        "皮质脊髓束",
        85,
        28,
        ["CST", "pyramidal tract", "corticospinal tract", "皮质脊髓束", "锥体束"],
        ["precentral gyrus", "corona radiata", "PLIC", "cerebral peduncle", "中央前回", "内囊后肢", "大脑脚"],
        "自中央前回与邻近感觉运动皮层扇形汇入放射冠、内囊后肢与大脑脚底，纵行下行穿过脑桥基底直达延髓锥体及脊髓。",
        "Major descending projection pathway converging from sensorimotor cortex through the corona radiata, posterior limb of the internal capsule, and cerebral peduncle into the pons and medullary pyramid.",
    ),
    (
        "projection/CST_R.tt.gz",
        "projection",
        "right",
        "CST",
        "Corticospinal Tract",
        "皮质脊髓束",
        85,
        28,
        ["CST", "pyramidal tract", "corticospinal tract", "皮质脊髓束", "锥体束"],
        ["precentral gyrus", "corona radiata", "PLIC", "cerebral peduncle", "中央前回", "内囊后肢", "大脑脚"],
        "自中央前回与邻近感觉运动皮层扇形汇入放射冠、内囊后肢与大脑脚底，纵行下行穿过脑桥基底直达延髓锥体及脊髓。",
        "Major descending projection pathway converging from sensorimotor cortex through the corona radiata, posterior limb of the internal capsule, and cerebral peduncle into the pons and medullary pyramid.",
    ),
    (
        "projection/TR_A_L.tt.gz",
        "projection",
        "left",
        "ATR",
        "Anterior Thalamic Radiation",
        "丘脑前辐射",
        65,
        24,
        ["ATR", "TR_A", "anterior thalamic radiation", "丘脑前辐射", "丘脑前放射"],
        ["thalamus", "ALIC", "prefrontal cortex", "丘脑", "内囊前肢", "前额叶"],
        "连接丘脑前核/背内侧核与前额叶皮层的双向投射纤维束，穿行于内囊前肢与前放射冠。",
        "Reciprocal thalamocortical projection bundle passing through the anterior limb of the internal capsule and anterior corona radiata to connect anterior/mediodorsal thalamus with prefrontal cortex.",
    ),
    (
        "projection/TR_A_R.tt.gz",
        "projection",
        "right",
        "ATR",
        "Anterior Thalamic Radiation",
        "丘脑前辐射",
        65,
        24,
        ["ATR", "TR_A", "anterior thalamic radiation", "丘脑前辐射", "丘脑前放射"],
        ["thalamus", "ALIC", "prefrontal cortex", "丘脑", "内囊前肢", "前额叶"],
        "连接丘脑前核/背内侧核与前额叶皮层的双向投射纤维束，穿行于内囊前肢与前放射冠。",
        "Reciprocal thalamocortical projection bundle passing through the anterior limb of the internal capsule and anterior corona radiata to connect anterior/mediodorsal thalamus with prefrontal cortex.",
    ),
    (
        "projection/TR_S_L.tt.gz",
        "projection",
        "left",
        "STR",
        "Superior Thalamic Radiation",
        "丘脑上辐射",
        60,
        24,
        ["STR", "TR_S", "superior thalamic radiation", "丘脑上辐射", "丘脑上放射"],
        ["thalamus", "PLIC", "corona radiata", "postcentral gyrus", "丘脑", "内囊后肢", "中央后回"],
        "自丘脑腹侧核团向上经内囊后肢及上放射冠扇形投射至中央前回、中央后回与顶叶前部皮层。",
        "Ascending and descending projection bundle radiating from ventral thalamic nuclei through the posterior internal capsule and superior corona radiata to precentral and postcentral cortices.",
    ),
    (
        "projection/TR_S_R.tt.gz",
        "projection",
        "right",
        "STR",
        "Superior Thalamic Radiation",
        "丘脑上辐射",
        60,
        24,
        ["STR", "TR_S", "superior thalamic radiation", "丘脑上辐射", "丘脑上放射"],
        ["thalamus", "PLIC", "corona radiata", "postcentral gyrus", "丘脑", "内囊后肢", "中央后回"],
        "自丘脑腹侧核团向上经内囊后肢及上放射冠扇形投射至中央前回、中央后回与顶叶前部皮层。",
        "Ascending and descending projection bundle radiating from ventral thalamic nuclei through the posterior internal capsule and superior corona radiata to precentral and postcentral cortices.",
    ),
    (
        "projection/TR_P_L.tt.gz",
        "projection",
        "left",
        "PTR",
        "Posterior Thalamic Radiation",
        "丘脑后辐射",
        60,
        24,
        ["PTR", "TR_P", "posterior thalamic radiation", "丘脑后辐射", "丘脑后放射"],
        ["pulvinar", "RLIC", "occipital lobe", "parietal lobe", "丘脑枕", "内囊豆状核后部", "顶枕叶"],
        "自丘脑枕与后丘脑核团经内囊豆状核后部向后投射至顶叶后部与枕叶皮层。",
        "Projection fibers extending posteriorly from the pulvinar and posterior thalamus through the retrolenticular internal capsule to posterior parietal and occipital cortices.",
    ),
    (
        "projection/TR_P_R.tt.gz",
        "projection",
        "right",
        "PTR",
        "Posterior Thalamic Radiation",
        "丘脑后辐射",
        60,
        24,
        ["PTR", "TR_P", "posterior thalamic radiation", "丘脑后辐射", "丘脑后放射"],
        ["pulvinar", "RLIC", "occipital lobe", "parietal lobe", "丘脑枕", "内囊豆状核后部", "顶枕叶"],
        "自丘脑枕与后丘脑核团经内囊豆状核后部向后投射至顶叶后部与枕叶皮层。",
        "Projection fibers extending posteriorly from the pulvinar and posterior thalamus through the retrolenticular internal capsule to posterior parietal and occipital cortices.",
    ),
    (
        "projection/OR_L.tt.gz",
        "projection",
        "left",
        "OR",
        "Optic Radiation",
        "视辐射",
        65,
        24,
        ["OR", "optic radiation", "geniculocalcarine tract", "Meyer loop", "视辐射", "膝距束", "迈耶襻"],
        ["LGN", "V1", "calcarine sulcus", "外侧膝状体", "距状沟", "枕叶"],
        "自丘脑外侧膝状体发出，部分前弯绕侧脑室下角形成 Meyer 襻后沿侧脑室后角外侧向后止于枕叶距状沟初级视觉皮层。",
        "Geniculocalcarine projection fibers arising from the lateral geniculate nucleus, sweeping around the temporal horn (Meyer's loop) and along the occipital horn to the calcarine cortex.",
    ),
    (
        "projection/OR_R.tt.gz",
        "projection",
        "right",
        "OR",
        "Optic Radiation",
        "视辐射",
        65,
        24,
        ["OR", "optic radiation", "geniculocalcarine tract", "Meyer loop", "视辐射", "膝距束", "迈耶襻"],
        ["LGN", "V1", "calcarine sulcus", "外侧膝状体", "距状沟", "枕叶"],
        "自丘脑外侧膝状体发出，部分前弯绕侧脑室下角形成 Meyer 襻后沿侧脑室后角外侧向后止于枕叶距状沟初级视觉皮层。",
        "Geniculocalcarine projection fibers arising from the lateral geniculate nucleus, sweeping around the temporal horn (Meyer's loop) and along the occipital horn to the calcarine cortex.",
    ),
    (
        "projection/AR_L.tt.gz",
        "projection",
        "left",
        "AR",
        "Acoustic Radiation",
        "听辐射",
        40,
        20,
        ["AR", "acoustic radiation", "auditory radiation", "听辐射"],
        ["MGN", "Heschl gyrus", "A1", "内侧膝状体", "颞横回"],
        "自丘脑内侧膝状体经内囊豆状核下部向外侧穿行，终止于颞上回背侧的颞横回（Heschl 回）初级听觉皮层。",
        "Projection tract originating from the medial geniculate nucleus, coursing through the sublenticular internal capsule to Heschl's gyrus in the superior temporal plane.",
    ),
    (
        "projection/AR_R.tt.gz",
        "projection",
        "right",
        "AR",
        "Acoustic Radiation",
        "听辐射",
        40,
        20,
        ["AR", "acoustic radiation", "auditory radiation", "听辐射"],
        ["MGN", "Heschl gyrus", "A1", "内侧膝状体", "颞横回"],
        "自丘脑内侧膝状体经内囊豆状核下部向外侧穿行，终止于颞上回背侧的颞横回（Heschl 回）初级听觉皮层。",
        "Projection tract originating from the medial geniculate nucleus, coursing through the sublenticular internal capsule to Heschl's gyrus in the superior temporal plane.",
    ),
    (
        "projection/F_L.tt.gz",
        "projection",
        "left",
        "FX",
        "Fornix",
        "穹窿",
        50,
        24,
        ["FX", "fornix", "穹窿", "海马伞"],
        ["hippocampus", "mammillary body", "corpus callosum", "海马", "乳头体", "透明隔"],
        "自海马伞向后上方绕丘脑后缘呈 C 形弓起形成穹窿脚与穹窿体，沿胼胝体腹侧前行并向下止于乳头体与隔区。",
        "C-shaped hippocampal projection arch rising from the fimbria around the posterior thalamus as the crus and body beneath the corpus callosum, descending via the column to the mammillary body and septum.",
    ),
    (
        "projection/F_R.tt.gz",
        "projection",
        "right",
        "FX",
        "Fornix",
        "穹窿",
        50,
        24,
        ["FX", "fornix", "穹窿", "海马伞"],
        ["hippocampus", "mammillary body", "corpus callosum", "海马", "乳头体", "透明隔"],
        "自海马伞向后上方绕丘脑后缘呈 C 形弓起形成穹窿脚与穹窿体，沿胼胝体腹侧前行并向下止于乳头体与隔区。",
        "C-shaped hippocampal projection arch rising from the fimbria around the posterior thalamus as the crus and body beneath the corpus callosum, descending via the column to the mammillary body and septum.",
    ),
    # --- Brainstem & Cerebellar (6) ---
    (
        "cerebellum/MCP.tt.gz",
        "brainstem",
        "midline",
        "MCP",
        "Middle Cerebellar Peduncle",
        "小脑中脚",
        75,
        24,
        ["MCP", "middle cerebellar peduncle", "brachium pontis", "小脑中脚", "脑桥臂"],
        ["pons", "cerebellum", "脑桥", "小脑半球"],
        "横越脑桥基底并向两侧粗壮弧形伸入小脑半球的最大小脑传入纤维束（脑桥小脑纤维）。",
        "Largest cerebellar afferent pathway crossing the ventral pons and sweeping laterally into both cerebellar hemispheres.",
    ),
    (
        "cerebellum/SCP.tt.gz",
        "brainstem",
        "midline",
        "SCP",
        "Superior Cerebellar Peduncle",
        "小脑上脚",
        60,
        24,
        ["SCP", "superior cerebellar peduncle", "brachium conjunctivum", "小脑上脚", "结合臂"],
        ["cerebellum", "midbrain", "red nucleus", "thalamus", "小脑深部核团", "中脑", "红核"],
        "小脑深部核团的主要传出纤维束，沿第四脑室上外侧壁上行入中脑被盖交叉，投射至对侧红核与丘脑。",
        "Primary cerebellar efferent pathway ascending along the upper fourth ventricle into the midbrain tegmentum, decussating toward the contralateral red nucleus and thalamus.",
    ),
    (
        "cerebellum/ICP_L.tt.gz",
        "brainstem",
        "left",
        "ICP",
        "Inferior Cerebellar Peduncle",
        "小脑下脚",
        45,
        22,
        ["ICP", "inferior cerebellar peduncle", "restiform body", "小脑下脚", "绳状体"],
        ["medulla", "cerebellum", "延髓", "小脑"],
        "沿延髓背外侧壁上行并弯入小脑的传入/传出纤维束，连接脊髓、延髓核团与小脑。",
        "Courses along the dorsolateral medulla into the cerebellum, carrying spinal, olivary, and vestibular pathways.",
    ),
    (
        "cerebellum/ICP_R.tt.gz",
        "brainstem",
        "right",
        "ICP",
        "Inferior Cerebellar Peduncle",
        "小脑下脚",
        45,
        22,
        ["ICP", "inferior cerebellar peduncle", "restiform body", "小脑下脚", "绳状体"],
        ["medulla", "cerebellum", "延髓", "小脑"],
        "沿延髓背外侧壁上行并弯入小脑的传入/传出纤维束，连接脊髓、延髓核团与小脑。",
        "Courses along the dorsolateral medulla into the cerebellum, carrying spinal, olivary, and vestibular pathways.",
    ),
    (
        "projection/ML_L.tt.gz",
        "brainstem",
        "left",
        "ML",
        "Medial Lemniscus",
        "内侧丘系",
        50,
        24,
        ["ML", "medial lemniscus", "内侧丘系"],
        ["brainstem", "pons", "midbrain", "thalamus", "脑干", "脑桥", "中脑", "丘脑"],
        "位于脑干被盖腹侧的上行纤维束，自延髓薄束核/楔束核交叉后纵行经脑桥与中脑直达丘脑腹后外侧核。",
        "Ascending brainstem tract running through the ventral tegmentum of medulla, pons, and midbrain to the ventral posterolateral thalamus.",
    ),
    (
        "projection/ML_R.tt.gz",
        "brainstem",
        "right",
        "ML",
        "Medial Lemniscus",
        "内侧丘系",
        50,
        24,
        ["ML", "medial lemniscus", "内侧丘系"],
        ["brainstem", "pons", "midbrain", "thalamus", "脑干", "脑桥", "中脑", "丘脑"],
        "位于脑干被盖腹侧的上行纤维束，自延髓薄束核/楔束核交叉后纵行经脑桥与中脑直达丘脑腹后外侧核。",
        "Ascending brainstem tract running through the ventral tegmentum of medulla, pons, and midbrain to the ventral posterolateral thalamus.",
    ),
]


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_2009_to_nlin6_forward():
    itk_dir = ROOT / ".cache" / "itk"
    if itk_dir.is_dir() and str(itk_dir) not in sys.path:
        sys.path.insert(0, str(itk_dir))
    import SimpleITK as sitk

    xfm_path = templateflow_input(FORWARD, WARP_INPUTS[FORWARD])
    return sitk.ReadTransform(str(xfm_path))


def read_tt_gz(raw_gz: bytes) -> list[np.ndarray]:
    """Decode a DSI Studio TinyTrack (.tt.gz) file into world ICBM-2009a RAS mm polylines."""
    mat = loadmat(io.BytesIO(gzip.decompress(raw_gz)))
    trans = mat["trans_to_mni"].reshape(4, 4).astype(np.float64)
    buf = mat["track"].ravel().view(np.uint8)
    total_bytes = len(buf)
    pos = 0
    streamlines: list[np.ndarray] = []

    while pos + 16 <= total_bytes:
        byte_len = struct.unpack_from("<I", buf, pos)[0]
        pos += 4
        if byte_len < 3 or byte_len % 3 != 0:
            raise ValueError(f"Malformed TinyTrack record length {byte_len} at offset {pos}")
        n_pts = byte_len // 3
        x0, y0, z0 = struct.unpack_from("<iii", buf, pos)
        pos += 12
        delta_len = (n_pts - 1) * 3
        deltas = buf[pos : pos + delta_len].view(np.int8).reshape(-1, 3).astype(np.int32)
        pos += delta_len
        pts_q = np.empty((n_pts, 3), dtype=np.int32)
        pts_q[0] = (x0, y0, z0)
        if n_pts > 1:
            pts_q[1:] = pts_q[0] + np.cumsum(deltas, axis=0)
        pts_mni = (pts_q.astype(np.float64) / 32.0) @ trans[:3, :3].T + trans[:3, 3]
        streamlines.append(pts_mni)

    if pos != total_bytes:
        raise ValueError(f"Unexpected trailing TinyTrack bytes: {total_bytes - pos}")
    return streamlines


def resample_polyline(pts: np.ndarray, n_out: int) -> np.ndarray:
    """Arc-length resample a 3D polyline cleanly to n_out evenly spaced vertices."""
    diffs = np.diff(pts, axis=0)
    seg_lens = np.linalg.norm(diffs, axis=1)
    cum = np.concatenate([[0.0], np.cumsum(seg_lens)])
    total = cum[-1]
    if total <= 1e-6:
        return np.repeat(pts[:1], n_out, axis=0)
    targets = np.linspace(0.0, total, n_out)
    out = np.empty((n_out, 3), dtype=np.float64)
    for axis in range(3):
        out[:, axis] = np.interp(targets, cum, pts[:, axis])
    return out


def canonical_orient(pts: np.ndarray) -> np.ndarray:
    """Orient polyline consistently so symmetric distance comparisons never mismatch flipped curves."""
    delta = pts[-1] - pts[0]
    axis = int(np.argmax(np.abs(delta)))
    if delta[axis] < 0:
        return pts[::-1].copy()
    return pts


def select_representative_streamlines(
    streamlines: list[np.ndarray],
    target_count: int,
    n_points: int,
    seed: int = 42,
) -> tuple[list[np.ndarray], float]:
    """
    Draw an unbiased deterministic uniform subsample from the complete expert-curated
    HCP-1065 bundle (matching DSI Studio render subsampling / MRtrix3 tckedit -number)
    with zero outlier clipping and zero geometric smoothing shrinkage (pure arc-length
    resampling strictly along the original 0.5 mm QSDR trajectories).
    """
    scaled_target = max(int(round(target_count * DENSITY_SCALE)), target_count)
    out_points = n_points + EXTRA_CURVE_POINTS

    valid_indices = [i for i, sl in enumerate(streamlines) if len(sl) >= 2]
    lengths = np.array(
        [np.linalg.norm(np.diff(streamlines[i], axis=0), axis=1).sum() for i in valid_indices]
    )
    mean_length_mm = float(np.median(lengths))

    count = min(scaled_target, len(valid_indices))
    rng = np.random.default_rng(seed)
    if len(valid_indices) > count:
        picked_pos = rng.choice(len(valid_indices), size=count, replace=False)
        chosen_indices = [valid_indices[int(pos)] for pos in picked_pos]
    else:
        chosen_indices = list(valid_indices)

    selected = []
    signatures = np.empty((len(chosen_indices), 9 * 3), dtype=np.float64)
    for idx, sl_idx in enumerate(chosen_indices):
        raw_sl = canonical_orient(streamlines[sl_idx])
        resampled = resample_polyline(raw_sl, out_points)
        selected.append(resampled)
        signatures[idx] = resample_polyline(raw_sl, 9).ravel()

    # Place the geometric medoid at index 0 purely to anchor the representative MNI label center.
    median_sig = np.median(signatures, axis=0)
    medoid_idx = int(np.argmin(np.linalg.norm(signatures - median_sig, axis=1)))
    if medoid_idx != 0:
        selected[0], selected[medoid_idx] = selected[medoid_idx], selected[0]

    return selected, mean_length_mm


def compute_fiber_ao(bundle_streamlines: list[tuple[int, list[np.ndarray]]]) -> list[list[np.ndarray]]:
    """
    Bake volumetric 3D LineAO / depth-crevice ambient occlusion in MNI152 space.
    Outer cortical-facing fibers stay luminous while deep interior crevices darken softly.
    """
    origin = np.array([-84.0, -116.0, -78.0], dtype=np.float64)
    spacing = 2.0
    shape = (85, 101, 83)  # Covers X[-84..84], Y[-116..84], Z[-78..86] mm
    density = np.zeros(shape, dtype=np.float32)

    all_coords = np.vstack([sl for _, sls in bundle_streamlines for sl in sls])
    vox = (all_coords - origin) / spacing
    ivox = np.rint(vox).astype(np.int32)
    valid = (
        (ivox[:, 0] >= 0) & (ivox[:, 0] < shape[0]) &
        (ivox[:, 1] >= 0) & (ivox[:, 1] < shape[1]) &
        (ivox[:, 2] >= 0) & (ivox[:, 2] < shape[2])
    )
    np.add.at(density, (ivox[valid, 0], ivox[valid, 1], ivox[valid, 2]), 1.0)

    # Saturate gently so local fascicle cores cast soft shadows without blowing out hubs.
    occ = np.clip(density / 2.2, 0.0, 1.0)
    near_occ = gaussian_filter(occ, sigma=1.5)
    mid_occ = gaussian_filter(occ, sigma=4.2)
    wide_occ = gaussian_filter(occ, sigma=8.5)

    # Trilinear sample at every streamline point + upper-anterior sky probe (+6 mm Z, +2 mm Y).
    sample_pts = vox.T  # shape (3, N)
    sky_pts = sample_pts.copy()
    sky_pts[1] += 1.0
    sky_pts[2] += 3.0

    v_near = map_coordinates(near_occ, sample_pts, order=1, mode="nearest")
    v_mid = map_coordinates(mid_occ, sample_pts, order=1, mode="nearest")
    v_wide = map_coordinates(wide_occ, sample_pts, order=1, mode="nearest")
    v_sky = map_coordinates(mid_occ, sky_pts, order=1, mode="nearest")

    raw_exposure = 1.0 - (0.34 * v_near + 0.34 * v_mid + 0.18 * v_wide + 0.14 * v_sky)
    p_lo = float(np.percentile(raw_exposure, 2))
    p_hi = float(np.percentile(raw_exposure, 98))
    span = max(p_hi - p_lo, 1e-5)
    norm_ao = np.clip((raw_exposure - p_lo) / span, 0.0, 1.0)
    ao_flat = 0.34 + 0.66 * np.power(norm_ao, 0.85)
    ao_u8 = np.rint(ao_flat * 255.0).astype(np.uint8)

    result: list[list[np.ndarray]] = []
    cursor = 0
    for _, sls in bundle_streamlines:
        bundle_ao = []
        for sl in sls:
            n = len(sl)
            bundle_ao.append(ao_u8[cursor : cursor + n])
            cursor += n
        result.append(bundle_ao)
    return result


def warp_streamlines_to_nlin6(streamlines: list[np.ndarray], fwd_transform) -> list[np.ndarray]:
    """Transform ICBM-2009a/c RAS mm coordinates into MNI152NLin6Asym RAS mm via ITK LPS."""
    warped_list = []
    for sl in streamlines:
        out = np.empty_like(sl)
        for idx, (x, y, z) in enumerate(sl):
            lx, ly, lz = fwd_transform.TransformPoint((-float(x), -float(y), float(z)))
            out[idx, 0] = -lx
            out[idx, 1] = -ly
            out[idx, 2] = lz
        warped_list.append(out)
    return warped_list


def encode_brntrk02_gzip(
    bundle_streamlines: list[tuple[int, list[np.ndarray]]],
    bundle_ao_list: list[list[np.ndarray]],
) -> tuple[bytes, int, int]:
    """Encode all selected bundles + baked volumetric AO into compact BRNTRK02 gzip bytes."""
    bundle_ids = []
    point_counts = []
    encoded_coords = []
    encoded_ao = []

    for (bundle_id, streamlines), ao_per_sl in zip(bundle_streamlines, bundle_ao_list):
        for sl, ao_arr in zip(streamlines, ao_per_sl):
            quant = np.rint(sl / SCALE_MM).astype(np.int32)
            if np.any(np.abs(quant[0]) > 32767):
                raise ValueError(f"Coordinate exceeds int16 range in bundle {bundle_id}")
            deltas = np.diff(quant, axis=0)
            if len(deltas) and np.any(np.abs(deltas) > 32767):
                raise ValueError(f"Delta exceeds int16 range in bundle {bundle_id}")
            packed = np.vstack([quant[:1], deltas]).astype("<i2")
            bundle_ids.append(bundle_id)
            point_counts.append(len(sl))
            encoded_coords.append(packed)
            encoded_ao.append(ao_arr.astype(np.uint8))

    streamline_count = len(bundle_ids)
    all_coords = np.vstack(encoded_coords)
    all_ao = np.concatenate(encoded_ao)
    point_count = len(all_coords)
    bundle_count = len(bundle_streamlines)

    header = struct.pack(
        "<8sIIIf",
        b"BRNTRK02",
        bundle_count,
        streamline_count,
        point_count,
        float(SCALE_MM),
    )
    bundle_id_bytes = np.asarray(bundle_ids, dtype="<u2").tobytes()
    point_count_bytes = np.asarray(point_counts, dtype="<u2").tobytes()
    coord_bytes = all_coords.tobytes()
    ao_bytes = all_ao.tobytes()

    payload = header + bundle_id_bytes + point_count_bytes + coord_bytes + ao_bytes
    gzipped = bytearray(gzip.compress(payload, compresslevel=9, mtime=0))
    gzipped[9] = 3  # Unix OS byte for deterministic cross-platform builds
    return bytes(gzipped), streamline_count, point_count


def build_label_row(app_id: int, spec, shade_cursor: dict[str, int], mni_center: list[float], sl_count: int, mean_len: float) -> dict:
    zip_path, group, hemisphere, abbr, en_base, zh_base, _, _, base_aliases, related, pathway_zh, pathway_en = spec
    stem = Path(zip_path).name.replace(".tt.gz", "")
    family = FAMILY_SPECS[group]
    shades = family["shades"]
    idx = shade_cursor.get(group, 0)
    shade_cursor[group] = idx + 1
    color = shades[idx % len(shades)]

    if hemisphere == "left":
        name_en = f"Left {en_base}"
        name_zh = f"左侧{zh_base}"
        side_aliases = [f"L-{abbr}", f"L {abbr}", f"Left {abbr}", f"{abbr} L", f"左侧{abbr}"]
    elif hemisphere == "right":
        name_en = f"Right {en_base}"
        name_zh = f"右侧{zh_base}"
        side_aliases = [f"R-{abbr}", f"R {abbr}", f"Right {abbr}", f"{abbr} R", f"右侧{abbr}"]
    else:
        name_en = en_base
        name_zh = zh_base
        side_aliases = [abbr]

    aliases = list(dict.fromkeys([stem, en_base, zh_base, *side_aliases, *base_aliases]))
    related_terms = list(
        dict.fromkeys([*related, family["name_zh"], family["name_en"].lower(), "white matter", "白质", "HCP1065", "tractography"])
    )

    return {
        "id": app_id,
        "source_id": app_id,
        "source_name": stem,
        "name_en": name_en,
        "name_zh": name_zh,
        "hemisphere": hemisphere,
        "group": group,
        "aliases": aliases,
        "related_terms": related_terms,
        "pathway_zh": pathway_zh,
        "pathway_en": pathway_en,
        "color": color,
        "mni": [round(float(v), 1) for v in mni_center],
        "streamline_count": sl_count,
        "mean_length_mm": round(mean_len, 1),
    }


def main():
    archive_path = cached(HCP_CACHE, HCP_URL, HCP_SHA256)
    fwd_transform = load_2009_to_nlin6_forward()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    shade_cursor: dict[str, int] = {}
    bundle_streamlines: list[tuple[int, list[np.ndarray]]] = []
    labels_manifest: list[dict] = []

    with zipfile.ZipFile(archive_path) as zf:
        for app_id, spec in enumerate(BUNDLE_SPECS, start=1):
            zip_path, group, hemisphere, abbr, _, _, target_count, n_pts, *_ = spec
            raw_sls = read_tt_gz(zf.read(zip_path))
            sampled_2009, mean_len = select_representative_streamlines(
                raw_sls, target_count, n_pts, seed=20260410 + app_id
            )
            warped_nlin6 = warp_streamlines_to_nlin6(sampled_2009, fwd_transform)

            all_pts = np.vstack(warped_nlin6)
            mean_x = float(all_pts[:, 0].mean())
            if hemisphere == "left" and mean_x >= 0.0:
                raise AssertionError(f"Left bundle {zip_path} has mean MNI X={mean_x:.2f}")
            if hemisphere == "right" and mean_x <= 0.0:
                raise AssertionError(f"Right bundle {zip_path} has mean MNI X={mean_x:.2f}")
            if hemisphere == "midline" and abs(mean_x) >= 10.0:
                raise AssertionError(f"Midline bundle {zip_path} has mean MNI X={mean_x:.2f}")

            # Representative MNI center: midpoint of the bundle's medoid streamline (index 0).
            medoid_sl = warped_nlin6[0]
            center_pt = medoid_sl[len(medoid_sl) // 2].tolist()
            bundle_streamlines.append((app_id, warped_nlin6))
            labels_manifest.append(
                build_label_row(app_id, spec, shade_cursor, center_pt, len(warped_nlin6), mean_len)
            )

    bundle_ao_list = compute_fiber_ao(bundle_streamlines)
    trk_bytes, streamline_count, point_count = encode_brntrk02_gzip(bundle_streamlines, bundle_ao_list)
    trk_file = "tracts.bin.gz"
    (OUT_DIR / trk_file).write_bytes(trk_bytes)
    trk_sha = sha256_bytes(trk_bytes)

    families = [
        {
            "id": spec["id"],
            "name_zh": spec["name_zh"],
            "name_en": spec["name_en"],
            "color": spec["color"],
            "desc_zh": spec["desc_zh"],
            "desc_en": spec["desc_en"],
        }
        for spec in (
            FAMILY_SPECS["association"],
            FAMILY_SPECS["projection"],
            FAMILY_SPECS["commissural"],
            FAMILY_SPECS["brainstem"],
        )
    ]

    manifest = {
        "schema_version": 1,
        "id": "hcp1065-tracts",
        "format": "streamlines",
        "tissue": "white-matter",
        "space": "MNI152NLin6Asym",
        "name": "HCP-1065 白质纤维束 · 流线 (46束)",
        "name_en": "HCP-1065 WM Tractography (46)",
        "version": "Yeh 2022 · 3D 纤维流线 · MNI152",
        "license": "CC-BY-SA-4.0",
        "license_url": "https://creativecommons.org/licenses/by-sa/4.0/",
        "tract_families": families,
        "streamlines": {
            "file": trk_file,
            "sha256": trk_sha,
            "format_version": 2,
            "has_ao": True,
            "bundle_count": len(labels_manifest),
            "streamline_count": streamline_count,
            "point_count": point_count,
            "scale_mm": SCALE_MM,
        },
        "layers": [],
        "labels": labels_manifest,
        "sources": {
            "archive_url": HCP_URL,
            "archive_sha256": HCP_SHA256,
            "paper_doi": "https://doi.org/10.1038/s41467-022-32595-4",
            "source_space": "ICBM152NLin2009aAsym",
            "target_space": "MNI152NLin6Asym",
            "warp_transform": FORWARD,
        },
    }
    (OUT_DIR / "atlas.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    sources_md = f"""# HCP-1065 人脑白质纤维束流线图谱（46 束 · Population-Averaged Tractography）

本图谱呈现 46 条经典人脑白质纤维束的真实三维弥散磁共振（dMRI）群体平均纤维流线（共 `{streamline_count:,}` 条代表性流线、`{point_count:,}` 个三维坐标点），来源为 1,065 例人类连接组计划（HCP Young Adult）被试的官方群体平均追踪图谱：

- **原始官方数据**：[`hcp1065_avg_tracts_tt.zip`]({HCP_URL})（SHA-256: `{HCP_SHA256}`）
- **图谱官网**：[Fiber Data Hub / HCP-1065 Tractography Atlas](https://brain.labsolver.org/hcp_trk_atlas.html)
- **原始论文**：Yeh, F.-C. (2022). *Population-based tract-to-region connectome of the human brain and its hierarchical topology*. Nature Communications, 13, 4933. https://doi.org/10.1038/s41467-022-32595-4

## 空间变换与流线轻量化处理

1. **严格配准至 `MNI152NLin6Asym`**：HCP-1065 原始流线位于 `ICBM 2009a Nonlinear Asymmetric` 空间。本项目使用已校验的官方 TemplateFlow 非线性复合变换（`{FORWARD}`）逐点将流线坐标精确映射到 `MNI152NLin6Asym` 世界毫米空间，确保全部纤维束与站内 MNI152 玻璃脑外壳及灰质图谱严密对齐。
2. **无偏均匀抽样与零平滑几何保真**：HCP-1065 原始流线已是经解剖专家质控的 `0.50 mm` 连续 QSDR 曲线。本项目不裁剪边缘扇面、不做拉普拉斯坐标平滑（平滑几何偏移 `0.000 mm`），直接参照 DSI Studio / MRtrix3 `tckedit` 的无偏确定性均匀抽样与纯弧长重采样，随后在 `MNI152` 空间离线烘焙三维体积纤维环境光遮蔽（Fiber AO，仅用于明暗着色、不改坐标），以 `0.05 mm` 增量量化编码保存为 `BRNTRK02` 格式 `tracts.bin.gz`（`{len(trk_bytes) / 1024:.1f} KB`）。
3. **着色与渲染说明**：前端采用 MRtrix3 同款面向相机圆柱冒名顶替着色器（Pseudotubes）解析计算圆柱法线与光照，默认严格采用 **Pajevic & Pierpaoli (1999)** 标准 DTI 方向编码色 `(|tx|, |ty|, |tz|)`（红 = 左右 X、绿 = 前后 Y、蓝 = 上下 Z），亦可在显示设置中实时调节纤维粗细或切换「按纤维分类柔和色 / 素白高亮」。

## 署名、HCP 致谢与许可

原图谱与本改编版本均按 **CC BY-SA 4.0** 许可分发，并遵循 WU-Minn HCP 联盟数据使用致谢要求，详见 [LICENSE.txt](LICENSE.txt)。
"""
    (OUT_DIR / "SOURCES.md").write_text(sources_md, encoding="utf-8")

    license_txt = f"""3D_brain HCP-1065 White-Matter Tractography Atlas License and Attribution

This atlas adaptation is licensed under Creative Commons
Attribution-ShareAlike 4.0 International (CC BY-SA 4.0).
https://creativecommons.org/licenses/by-sa/4.0/
https://creativecommons.org/licenses/by-sa/4.0/legalcode

Source data: HCP-1065 Population-Averaged Tractography Atlas (Yeh, 2022)
https://brain.labsolver.org/hcp_trk_atlas.html
{HCP_URL}

Required citation:
- Yeh, F.-C. (2022). Population-based tract-to-region connectome of the human brain
  and its hierarchical topology. Nature Communications, 13, 4933.
  https://doi.org/10.1038/s41467-022-32595-4
- Yeh, F.-C. et al. (2018). Population-averaged atlas of the macroscale human
  structural connectome and its network topology. NeuroImage, 178, 57-68.
  https://doi.org/10.1016/j.neuroimage.2018.05.027

Human Connectome Project Acknowledgment:
Data were provided in part by the Human Connectome Project, WU-Minn Consortium
(Principal Investigators: David Van Essen and Kamil Ugurbil; 1U54MH091657) funded
by the 16 NIH Institutes and Centers that support the NIH Blueprint for Neuroscience
Research; and by the McDonnell Center for Systems Neuroscience at Washington University.

Modifications by 3D_brain: Selected 46 major canonical bundles, applied unbiased
deterministic uniform subsampling and pure arc-length resampling (no geometric smoothing or
outlier clipping), transformed streamline coordinates from ICBM 2009a Nonlinear Asymmetric
to MNI152NLin6Asym using the official TemplateFlow composite transform ({FORWARD}), baked
volumetric 3D fiber ambient occlusion for shading only into BRNTRK02 binary format, and
added bilingual anatomical names, abbreviations, fiber families, and course descriptions.
"""
    (OUT_DIR / "LICENSE.txt").write_text(license_txt, encoding="utf-8")
    print(
        f"[hcp1065-tracts] {len(labels_manifest)} bundles, {streamline_count} streamlines, "
        f"{point_count} points -> {trk_file} ({len(trk_bytes) / 1024:.1f} KB, sha256={trk_sha[:12]})"
    )


if __name__ == "__main__":
    main()
