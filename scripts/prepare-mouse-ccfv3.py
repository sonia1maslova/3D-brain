#!/usr/bin/env python3
"""
Build the Mouse Allen CCFv3 (2017, 100 um) 3D volumetric atlas for 3D_brain Animal Edition.

Official upstream inputs (cached in .cache/raw_atlases/allen_ccfv3/):
  - annotation_100.nrrd
    https://download.alleninstitute.org/informatics-archive/current-release/mouse_ccf/annotation/ccf_2017/annotation_100.nrrd
  - structure_graph_1.json
    https://api.brain-map.org/api/v2/structure_graph_download/1.json

Coordinate convention:
  Canonical RAS+ NIfTI (0.1 mm isotropic = 100 um) referenced to mouse Bregma
  following Allen CCFv3 / IBL stereotaxic calibration:
    +X = Right (ML mm, midline i2 = 57.0)
    +Y = Anterior (AP mm, Bregma i0 = 54.0)
    +Z = Superior/Dorsal (DV mm, Bregma skull surface i1 = 3.32; negative = ventral depth)
"""

import gzip
import hashlib
import json
import struct
from pathlib import Path
import numpy as np
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / ".cache" / "raw_atlases" / "allen_ccfv3"
OUT_DIR = ROOT / "public" / "atlases" / "mouse-ccfv3"

# Allen CCFv3 100 um Bregma voxel calibration (IBL / Wang et al. 2020)
BREGMA_AP_VOX = 54.0
BREGMA_DV_VOX = 3.32
BREGMA_ML_VOX = 57.0
VOXEL_MM = 0.1

REGION_GROUPS = [
    {
        "id": "isocortex",
        "name_zh": "大脑皮层",
        "name_en": "Isocortex",
        "color": "#5f8db5",
        "desc_zh": "新皮层感觉、运动与前额叶联合皮层分区",
        "desc_en": "Neocortical sensory, motor, and prefrontal association areas",
    },
    {
        "id": "olfactory",
        "name_zh": "嗅觉区",
        "name_en": "Olfactory Areas",
        "color": "#6ea393",
        "desc_zh": "嗅球、前嗅核与梨状皮层等嗅觉通路结构",
        "desc_en": "Olfactory bulb, anterior olfactory nucleus, and piriform cortex",
    },
    {
        "id": "hippocampus",
        "name_zh": "海马结构",
        "name_en": "Hippocampal Formation",
        "color": "#4f9c8a",
        "desc_zh": "CA1–CA3、齿状回、下托与内嗅皮层（记忆与空间导航核心）",
        "desc_en": "CA1-CA3, dentate gyrus, subiculum, and entorhinal cortex",
    },
    {
        "id": "striatum_amygdala",
        "name_zh": "基底节与杏仁核",
        "name_en": "Striatum, Pallidum & Amygdala",
        "color": "#c47e62",
        "desc_zh": "尾壳核、伏隔核、苍白球、终纹床核与基底外侧/中央杏仁核",
        "desc_en": "Striatum, nucleus accumbens, pallidum, BNST, and amygdala nuclei",
    },
    {
        "id": "diencephalon",
        "name_zh": "丘脑与下丘脑",
        "name_en": "Thalamus & Hypothalamus",
        "color": "#9474b4",
        "desc_zh": "感觉运动与联合丘脑核团、网状核、缰核及下丘脑各区",
        "desc_en": "Sensory/association thalamus, reticular nucleus, habenula, and hypothalamus",
    },
    {
        "id": "brainstem",
        "name_zh": "中脑与脑干",
        "name_en": "Midbrain, Pons & Medulla",
        "color": "#b89658",
        "desc_zh": "上下丘、导水管周围灰质、VTA、黑质、中缝核、脑桥与延髓",
        "desc_en": "Colliculi, PAG, VTA, substantia nigra, raphe, pons, and medulla",
    },
    {
        "id": "cerebellum",
        "name_zh": "小脑",
        "name_en": "Cerebellum",
        "color": "#5c9678",
        "desc_zh": "小脑蚓部、小脑半球皮层与深部小脑核团",
        "desc_en": "Cerebellar vermis, hemispheres, and deep cerebellar nuclei",
    },
]

# Curated major Allen CCFv3 target regions (evaluated most-specific first;
# any remaining voxels inside a parent division fall back to that division's residual target).
# Tuple: (key, allen_acronyms, group, is_deep, name_en, name_zh, aliases, desc_en, desc_zh)
CURATED_REGIONS = [
    # --- Isocortex ---
    ("FRP", ["FRP"], "isocortex", False, "Frontal Pole", "额极皮层",
     ["FRP", "frontal pole"], "Rostral-most pole of mouse frontal cortex.", "小鼠额叶最前端皮层区域。"),
    ("MOp", ["MOp"], "isocortex", False, "Primary Motor Area", "初级运动皮层",
     ["MOp", "M1", "primary motor cortex"], "Primary motor cortex controlling voluntary movement.", "控制随意运动的初级运动皮层（M1）。"),
    ("MOs", ["MOs"], "isocortex", False, "Secondary Motor Area", "次级运动皮层",
     ["MOs", "M2", "ALM", "secondary motor cortex"], "Secondary motor cortex (includes anterior lateral motor cortex ALM).", "次级运动皮层（含前外侧运动区 ALM），参与运动规划与决策。"),
    ("SSp", ["SSp"], "isocortex", False, "Primary Somatosensory Area", "初级躯体感觉皮层",
     ["SSp", "S1", "SSp-bfd", "barrel cortex", "桶状皮层"], "Primary somatosensory cortex including whisker barrel field (SSp-bfd).", "初级躯体感觉皮层（含胡须桶状皮层 SSp-bfd）。"),
    ("SSs", ["SSs"], "isocortex", False, "Supplemental Somatosensory Area", "辅助躯体感觉皮层",
     ["SSs", "S2", "secondary somatosensory"], "Secondary/supplemental somatosensory cortex lateral to SSp.", "位于 SSp 外侧的辅助躯体感觉皮层（S2）。"),
    ("GU", ["GU"], "isocortex", False, "Gustatory Areas", "味觉皮层",
     ["GU", "gustatory cortex"], "Cortical taste processing region adjacent to agranular insula.", "邻近岛叶的味觉处理皮层区。"),
    ("VISC", ["VISC"], "isocortex", False, "Visceral Area", "内脏皮层",
     ["VISC", "visceral cortex"], "Interoceptive and visceral sensory cortical area.", "负责内脏感觉与内感受整合的皮层区。"),
    ("AUDp", ["AUDp"], "isocortex", False, "Primary Auditory Area", "初级听觉皮层",
     ["AUDp", "A1", "primary auditory cortex"], "Primary tonotopic auditory cortex on lateral temporal surface.", "位于颞叶外侧表面的初级听觉皮层（A1）。"),
    ("AUDs", ["AUDd", "AUDpo", "AUDv", "AUD"], "isocortex", False, "Secondary Auditory Areas", "次级听觉皮层",
     ["AUDd", "AUDv", "AUDpo", "auditory belt"], "Dorsal, ventral, and posterior higher-order auditory areas.", "背侧、腹侧及后侧高级听觉皮层区。"),
    ("VISp", ["VISp"], "isocortex", False, "Primary Visual Area", "初级视觉皮层",
     ["VISp", "V1", "primary visual cortex"], "Primary visual cortex (V1) on caudal dorsal cortex.", "位于后部背侧皮层的初级视觉皮层（V1）。"),
    ("VISh", ["VISal", "VISam", "VISl", "VISpl", "VISpm", "VISli", "VISpor", "VIS"], "isocortex", False, "Higher Visual Areas", "高级视觉皮层",
     ["VISl", "VISal", "VISam", "VISpm", "VISpor", "LM", "AL", "PM"], "Extrastriate visual areas surrounding V1 (LM, AL, PM, AM, POR).", "环绕 V1 的纹外高级视觉联合皮层区。"),
    ("ACA", ["ACA"], "isocortex", False, "Anterior Cingulate Area", "前扣带皮层",
     ["ACA", "ACAd", "ACAv", "ACC", "Cg1", "Cg2"], "Medial frontal cingulate cortex involved in attention and value.", "内侧额叶前扣带皮层，参与注意、冲突监控与情绪调节。"),
    ("PL", ["PL"], "isocortex", False, "Prelimbic Area", "前边缘皮层",
     ["PL", "PrL", "mPFC", "medial prefrontal"], "Dorsal medial prefrontal cortex (mPFC) hub for fear expression and cognition.", "背侧内侧前额叶（mPFC）核心区，参与工作记忆与恐惧表达。"),
    ("ILA", ["ILA"], "isocortex", False, "Infralimbic Area", "下边缘皮层",
     ["ILA", "IL", "mPFC", "medial prefrontal"], "Ventral medial prefrontal cortex regulating fear extinction and autonomic tone.", "腹侧内侧前额叶，关键参与恐惧消退与自主神经调控。"),
    ("ORB", ["ORB"], "isocortex", False, "Orbital Area", "眶额皮层",
     ["ORB", "OFC", "ORBl", "ORBm", "ORBvl", "orbitofrontal"], "Orbitofrontal cortex encoding outcome value and reversal learning.", "眶额皮层（OFC），编码奖赏预期价值与反转学习。"),
    ("AI", ["AI"], "isocortex", False, "Agranular Insular Area", "无颗粒岛叶皮层",
     ["AI", "AId", "AIv", "AIp", "insula", "insular cortex"], "Insular cortex integrating salience, interoception, and valence.", "岛叶皮层，整合显著性、内感受与情绪效价信息。"),
    ("RSP", ["RSP"], "isocortex", False, "Retrosplenial Area", "压后皮层",
     ["RSP", "RSC", "RSPd", "RSPv", "RSPagl", "retrosplenial"], "Midline posterior cortex linking visual cortex and hippocampus for spatial navigation.", "连接视觉皮层与海马结构的后部内侧皮层，参与空间导航与情景记忆。"),
    ("PTLp", ["PTLp"], "isocortex", False, "Posterior Parietal Association Areas", "后顶叶联合皮层",
     ["PTLp", "PPC", "VISa", "VISrl", "posterior parietal"], "Posterior parietal cortex (PPC) integrating multisensory cues for decision-making.", "后顶叶联合皮层（PPC），整合多模态感觉信息参与空间决策。"),
    ("TEa", ["TEa"], "isocortex", False, "Temporal Association Areas", "颞叶联合皮层",
     ["TEa", "temporal association"], "Lateral temporal association cortex involved in auditory/visual memory.", "颞叶外侧联合皮层，参与听视觉联合记忆。"),
    ("PERI", ["PERI"], "isocortex", False, "Perirhinal Area", "嗅周皮层",
     ["PERI", "PRh", "perirhinal cortex"], "Rhinal cortex crucial for object recognition memory.", "围绕鼻沟的嗅周皮层，在物体识别记忆中起核心作用。"),
    ("ECT", ["ECT"], "isocortex", False, "Ectorhinal Area", "外嗅皮层",
     ["ECT", "Ect", "ectorhinal cortex"], "Cortex dorsal to perirhinal area bridging neocortex and medial temporal lobe.", "位于嗅周皮层背侧，衔接新皮层与内侧颞叶。"),

    # --- Olfactory areas ---
    ("MOB", ["MOB"], "olfactory", False, "Main Olfactory Bulb", "主嗅球",
     ["MOB", "OB", "olfactory bulb"], "Primary relay for volatile odorants from olfactory epithelium.", "接收鼻腔嗅上皮输入的主嗅球。"),
    ("AOB", ["AOB"], "olfactory", False, "Accessory Olfactory Bulb", "副嗅球",
     ["AOB", "vomeronasal"], "Relay for vomeronasal pheromone signals on dorsocaudal olfactory bulb.", "位于嗅球背尾侧，处理犁鼻器信息素信号。"),
    ("AON", ["AON"], "olfactory", False, "Anterior Olfactory Nucleus", "前嗅核",
     ["AON"], "First cortical relay caudal to olfactory bulb with strong bilateral projections.", "紧邻嗅球后方的皮层中继核团，具有广泛双侧投射。"),
    ("PIR", ["PIR"], "olfactory", False, "Piriform Area", "梨状皮层",
     ["PIR", "Pir", "piriform cortex"], "Primary olfactory cortex encoding odor identity and associations.", "初级嗅觉皮层，负责气味识别与嗅觉联想学习。"),
    ("COA", ["COA", "PAA", "TR", "NLOT"], "olfactory", False, "Cortical Amygdalar & Transition Areas", "皮层杏仁核与嗅过渡区",
     ["COA", "COAa", "COAp", "PAA", "TR"], "Cortical amygdalar and postpiriform olfactory transition regions.", "皮层杏仁核及后梨状嗅觉过渡区域。"),
    ("TT_DP", ["TT", "DP"], "olfactory", False, "Taenia Tecta & Dorsal Peduncular Area", "带状区与背脚皮层",
     ["TT", "DP", "TTd", "TTv"], "Medial olfactory cortical areas ventral to infralimbic cortex.", "位于下边缘皮层腹侧的内侧嗅觉皮层区。"),

    # --- Hippocampal formation ---
    ("CA1", ["CA1"], "hippocampus", True, "Hippocampal Field CA1", "海马 CA1 区",
     ["CA1", "dCA1", "vCA1", "hippocampus"], "Primary output subfield of hippocampus proper containing place cells.", "海马主体核心输出亚区，富含位置细胞，支持空间与情景记忆。"),
    ("CA2", ["CA2"], "hippocampus", True, "Hippocampal Field CA2", "海马 CA2 区",
     ["CA2", "hippocampus"], "Specialized hippocampal subfield between CA1 and CA3 essential for social memory.", "介于 CA1 与 CA3 之间，与社会记忆密切相关。"),
    ("CA3", ["CA3"], "hippocampus", True, "Hippocampal Field CA3", "海马 CA3 区",
     ["CA3", "hippocampus"], "Recurrent autoassociative hippocampal subfield supporting pattern completion.", "具有丰富递归侧支连接的海马亚区，支持模式补全。"),
    ("DG", ["DG", "FC"], "hippocampus", True, "Dentate Gyrus", "齿状回",
     ["DG", "dentate gyrus", "hippocampus"], "Hippocampal input gateway supporting pattern separation and adult neurogenesis.", "海马三突触环路输入门户，参与模式分离与成体神经发生。"),
    ("SUB", ["SUB", "ProS"], "hippocampus", True, "Subiculum", "下托",
     ["SUB", "ProS", "subiculum"], "Major output relay from CA1 to cortical and subcortical targets.", "承接 CA1 并向皮层及皮层下广泛投射的主要海马输出结构。"),
    ("ENT", ["ENT"], "hippocampus", False, "Entorhinal Area", "内嗅皮层",
     ["ENT", "EC", "MEC", "LEC", "ENTm", "ENTl"], "Medial and lateral entorhinal cortex (grid cells and cortical-hippocampal interface).", "内侧与外侧内嗅皮层（网格细胞所在，皮层与海马间主通道）。"),
    ("RHP_sub", ["PAR", "POST", "PRE", "HATA", "APr"], "hippocampus", True, "Pre-, Post- & Parasubiculum", "前/后/旁下托区",
     ["PRE", "POST", "PAR", "presubiculum", "postsubiculum"], "Retrohippocampal subicular complex encoding head direction and spatial context.", "包含前下托、后下托与旁下托，参与头朝向与空间情境表征。"),

    # --- Striatum, Pallidum & Amygdala ---
    ("CLA", ["CLA"], "striatum_amygdala", True, "Claustrum", "屏状核",
     ["CLA", "claustrum"], "Thin subplate sheet reciprocally connected with nearly all neocortex.", "位于岛叶深面的薄层灰质核团，与几乎所有新皮层广泛双向连接。"),
    ("EP", ["EP"], "striatum_amygdala", True, "Endopiriform Nucleus", "梨状内核",
     ["EP", "EPd", "EPv"], "Deep subplate nucleus underlying piriform cortex.", "位于梨状皮层深面的皮层下板核团。"),
    ("LA", ["LA"], "striatum_amygdala", True, "Lateral Amygdalar Nucleus", "外侧杏仁核",
     ["LA", "lateral amygdala"], "Primary sensory input nucleus of the amygdala in fear conditioning.", "杏仁核接收感觉信息的主要输入核团，关键参与恐惧条件化。"),
    ("BLA", ["BLA"], "striatum_amygdala", True, "Basolateral Amygdalar Nucleus", "基底外侧杏仁核",
     ["BLA", "BLAa", "BLAp", "basolateral amygdala"], "Basolateral amygdala hub for emotional valence and associative learning.", "基底外侧杏仁核，负责情绪效价编码与联想学习。"),
    ("BMA", ["BMA", "PA"], "striatum_amygdala", True, "Basomedial & Posterior Amygdala", "基底内侧与后杏仁核",
     ["BMA", "PA", "basomedial amygdala"], "Basomedial and posterior amygdalar nuclei modulating anxiety and social behavior.", "参与焦虑调节与社会行为的基底内侧及后杏仁核。"),
    ("CEA", ["CEA"], "striatum_amygdala", True, "Central Amygdalar Nucleus", "中央杏仁核",
     ["CEA", "CeA", "CeL", "CeM", "central amygdala"], "Major GABAergic output nucleus of amygdala driving defensive and autonomic responses.", "杏仁核主要 GABA 能输出核团，驱动防御反应与自主神经输出。"),
    ("MEA", ["MEA", "AAA", "BA", "IA", "sAMY"], "striatum_amygdala", True, "Medial Amygdalar Nucleus", "内侧杏仁核",
     ["MEA", "MeA", "medial amygdala"], "Vomeronasal-recipient amygdala regulating innate social and defensive behaviors.", "接收犁鼻通路输入，调控先天社会与防御行为。"),
    ("CP", ["CP", "STRd", "FS", "LSS"], "striatum_amygdala", True, "Caudoputamen (Dorsal Striatum)", "尾壳核（背侧纹状体）",
     ["CP", "CPu", "DMS", "DLS", "dorsal striatum", "striatum"], "Dorsal striatum integrating cortical motor and associative inputs for action selection.", "背侧纹状体（小鼠尾状核与壳核融合为尾壳核），负责动作选择与习惯学习。"),
    ("ACB", ["ACB"], "striatum_amygdala", True, "Nucleus Accumbens", "伏隔核",
     ["ACB", "NAc", "NAcc", "ventral striatum"], "Ventral striatal reward and motivation hub receiving VTA dopamine.", "腹侧纹状体奖赏与动机中枢，接收 VTA 多巴胺投射。"),
    ("LS", ["LS", "SF", "SH", "LSX"], "striatum_amygdala", True, "Lateral Septal Nucleus", "外侧隔核",
     ["LS", "LSd", "LSi", "LSv", "lateral septum"], "Limbic relay connecting hippocampus to hypothalamus and VTA.", "连接海马与下丘脑/中脑的边缘系统关键中继核团。"),
    ("OT", ["OT"], "striatum_amygdala", True, "Olfactory Tubercle", "嗅结节",
     ["OT", "Tu", "olfactory tubercle"], "Ventral striatal olfactory-reward interface on the ventral brain surface.", "位于脑底面的腹侧纹状体结构，衔接嗅觉与奖赏系统。"),
    ("GPe", ["GPe"], "striatum_amygdala", True, "Globus Pallidus, External Segment", "外侧苍白球",
     ["GPe", "GP", "external globus pallidus"], "Indirect-pathway basal ganglia nucleus modulating movement.", "基底节间接通路核心核团，调控运动抑制与节律。"),
    ("GPi", ["GPi", "PALd"], "striatum_amygdala", True, "Globus Pallidus, Internal Segment", "内侧苍白球（脚内核）",
     ["GPi", "EPN", "entopeduncular nucleus"], "Basal ganglia output nucleus (entopeduncular nucleus in rodents) projecting to thalamus.", "啮齿类又称脚内核（EPN），基底节向丘脑的主要输出核团。"),
    ("SI", ["SI", "MA", "PALv"], "striatum_amygdala", True, "Substantia Innominata & Ventral Pallidum", "无名质与腹侧苍白球",
     ["SI", "VP", "NBM", "basal forebrain"], "Ventral pallidum and cholinergic basal forebrain nuclei.", "腹侧苍白球与胆碱能基底前脑核团。"),
    ("MSC", ["MSC", "TRS", "PALm"], "striatum_amygdala", True, "Medial Septal Complex", "内侧隔核复合体",
     ["MSC", "MS", "NDB", "medial septum"], "Cholinergic/GABAergic pacemaker driving hippocampal theta oscillations.", "驱动海马 theta 节律的基底前脑起搏核团（含斜角带核）。"),
    ("BST", ["BST", "BAC"], "striatum_amygdala", True, "Bed Nuclei of the Stria Terminalis", "终纹床核",
     ["BST", "BNST", "extended amygdala"], "Extended amygdala hub mediating sustained anxiety and stress responses.", "终纹床核（BNST），介导持续性焦虑与应激反应。"),

    # --- Thalamus & Hypothalamus ---
    ("RT", ["RT"], "diencephalon", True, "Reticular Nucleus of the Thalamus", "丘脑网状核",
     ["RT", "TRN", "thalamic reticular"], "GABAergic shell gating thalamocortical transmission and sleep spindles.", "包裹丘脑外侧的 GABA 能壳层核团，门控丘脑-皮层信息流与睡眠纺锤波。"),
    ("EPI", ["EPI"], "diencephalon", True, "Epithalamus (Habenula)", "上丘脑（含外侧/内侧缰核）",
     ["EPI", "LH", "LHb", "MH", "MHb", "habenula", "缰核"], "Medial and lateral habenula regulating aversion and monoaminergic systems.", "包含外侧缰核（LHb）与内侧缰核（MHb），调控厌恶信号与单胺系统。"),
    ("DORsm", ["DORsm"], "diencephalon", True, "Sensory-Motor Thalamus", "感觉运动丘脑核团",
     ["DORsm", "VPM", "VPL", "VAL", "VM", "LGd", "MG", "thalamus"], "First-order sensory and motor thalamic relays (VPM/VPL, VAL/VM, LGN, MGN).", "一级感觉与运动丘脑中继核群（含 VPM/VPL、外侧膝状体、内侧膝状体）。"),
    ("DORpm", ["DORpm"], "diencephalon", True, "Polymodal Association Thalamus", "多模态联合丘脑核团",
     ["DORpm", "MD", "LP", "PO", "PVT", "RE", "ATN", "thalamus"], "Higher-order thalamic nuclei (MD, LP/pulvinar, PO, PVT, Reuniens).", "高阶联合与中线丘脑核群（含背内侧核 MD、室旁丘脑核 PVT、连接核 RE）。"),
    ("PVH", ["PVH", "PVZ"], "diencephalon", True, "Paraventricular & Periventricular Hypothalamus", "下丘脑室旁核与脑室周区",
     ["PVH", "PVN", "ARH", "ARC", "SO", "paraventricular hypothalamus"], "Neuroendocrine hypothalamus (PVN, arcuate nucleus ARH, supraoptic SO).", "神经内分泌与稳态核心（含室旁核 PVN、弓状核 ARC/ARH）。"),
    ("MPO", ["MPO", "PVR"], "diencephalon", True, "Medial Preoptic & Periventricular Region", "内侧视前区与下丘脑室周核",
     ["MPO", "MPOA", "SCH", "SCN", "DMH", "VLPO"], "Preoptic and periventricular hypothalamus (MPOA, SCN, DMH, VLPO).", "调控体温、睡眠（VLPO）、昼夜节律（SCN）与育幼行为（MPOA）。"),
    ("VMH", ["VMH"], "diencephalon", True, "Ventromedial Hypothalamic Nucleus", "腹内侧下丘脑核",
     ["VMH", "VMHvl", "VMHdm", "ventromedial hypothalamus"], "Hypothalamic hub regulating aggression, defensive behavior, and energy balance.", "调控攻击、防御、代谢与进食平衡的经典下丘脑核团。"),
    ("MEZ_other", ["MEZ", "ME"], "diencephalon", True, "Medial Hypothalamic Zone", "下丘脑内侧区（含乳头体）",
     ["MEZ", "AHN", "MBO", "PMd", "PMv", "PH"], "Medial hypothalamic nuclei including anterior nucleus and mammillary body.", "包含前下丘脑核、后下丘脑核及乳头体等内侧区核团。"),
    ("LHA", ["LHA", "LPO", "PeF", "TU", "RCH"], "diencephalon", True, "Lateral Hypothalamic Area", "外侧下丘脑区",
     ["LHA", "LH", "LPO", "lateral hypothalamus", "orexin"], "Feeding, arousal, and motivation center containing orexin and MCH neurons.", "含食欲素（Orexin）与 MCH 神经元，调控摄食、觉醒与动机（含外侧视前区与穹窿周核）。"),
    ("ZI", ["ZI", "STN", "PSTN", "PST"], "diencephalon", True, "Zona Incerta & Subthalamic Nucleus", "未定带与丘脑底核",
     ["ZI", "STN", "zona incerta", "subthalamic"], "Inhibitory subthalamic hub integrating sensory, motor, and arousal states.", "整合感觉、运动与觉醒调控的核团（含未定带 ZI 与丘脑底核 STN）。"),

    # --- Midbrain, Pons & Medulla ---
    ("SC", ["SCs", "SCm"], "brainstem", True, "Superior Colliculus", "上丘",
     ["SC", "SCs", "SCm", "superior colliculus"], "Midbrain sensorimotor hub for orienting, saccades, and innate looming defense.", "中脑多感觉运动整合中枢，主导视觉定向与天敌逃逸反应。"),
    ("IC", ["IC"], "brainstem", True, "Inferior Colliculus", "下丘",
     ["IC", "ICc", "ICd", "ICe", "inferior colliculus"], "Principal midbrain auditory integration hub.", "中脑核心听觉中继与整合核团。"),
    ("PAG", ["PAG"], "brainstem", True, "Periaqueductal Gray", "导水管周围灰质",
     ["PAG", "dPAG", "vlPAG", "lPAG", "periaqueductal gray"], "Midbrain column coordinating pain modulation, freezing, flight, and vocalization.", "协调镇痛、僵直/逃跑防御行为与发声的中脑关键灰质柱。"),
    ("VTA", ["VTA", "PN"], "brainstem", True, "Ventral Tegmental Area", "腹侧被盖区",
     ["VTA", "ventral tegmental area", "dopamine"], "Mesolimbic/mesocortical dopaminergic center for reward prediction error.", "中脑边缘/皮层多巴胺能投射起源，核心编码奖赏预测误差。"),
    ("SNr", ["SNr", "SNl"], "brainstem", True, "Substantia Nigra, Reticular Part", "黑质网状部",
     ["SNr", "substantia nigra reticulata"], "Major GABAergic basal ganglia output nucleus projecting to thalamus and SC.", "基底节主要 GABA 能输出核团，投射至丘脑与上丘。"),
    ("SNc", ["SNc"], "brainstem", True, "Substantia Nigra, Compact Part", "黑质致密部",
     ["SNc", "substantia nigra compacta"], "Nigrostriatal dopaminergic neurons innervating dorsal striatum (CP).", "向背侧纹状体（CP）投射黑质纹状体多巴胺通路。"),
    ("RAmb", ["RAmb"], "brainstem", True, "Midbrain Raphe Nuclei (Dorsal & Median)", "中脑中缝核群（含背侧中缝核）",
     ["RAmb", "DR", "DRN", "MR", "CS", "dorsal raphe", "serotonin"], "Primary serotonergic source (dorsal raphe DR and median raphe).", "全脑 5-羟色胺（血清素）主要起源核群（含背侧中缝核 DRN）。"),
    ("MB_other", ["MB"], "brainstem", True, "Midbrain Reticular & Tegmental Nuclei", "中脑网状与被盖核群",
     ["MRN", "RN", "PPN", "CUN", "PRT", "midbrain"], "Midbrain reticular nucleus, red nucleus, pedunculopontine, and pretectal nuclei.", "包含中脑网状核、红核、脚桥核（PPN）与顶盖前区。"),
    ("P", ["P"], "brainstem", True, "Pons", "脑桥（含蓝斑核与臂旁核）",
     ["P", "pons", "LC", "PB", "PBN", "locus coeruleus", "parabrachial"], "Pontine sensory, motor, and arousal nuclei (including locus coeruleus LC and PBN).", "脑桥核群（含去甲肾上腺素能蓝斑核 LC 与内脏/痛觉中继臂旁核 PBN）。"),
    ("MY", ["MY"], "brainstem", True, "Medulla", "延髓",
     ["MY", "medulla", "NTS", "VN", "brainstem"], "Hindbrain autonomic and cranial nerve nuclei (including solitary tract nucleus NTS).", "维持呼吸循环及颅神经反射的延髓核群（含孤束核 NTS）。"),

    # --- Cerebellum ---
    ("VERM", ["VERM"], "cerebellum", False, "Cerebellar Vermis", "小脑蚓部",
     ["VERM", "vermis", "CUL", "DEC", "PYR", "UVU", "NOD"], "Midline cerebellar cortex regulating posture, balance, and oculomotor control.", "调控躯干姿势、平衡与眼球运动的小脑中线皮层。"),
    ("HEM", ["HEM", "CBX"], "cerebellum", False, "Cerebellar Hemispheres", "小脑半球皮层",
     ["HEM", "SIM", "AN", "Crus1", "Crus2", "PRM", "PFL", "FL", "cerebellum"], "Lateral cerebellar lobules (Simplex, Crus I/II, Paramedian, Paraflocculus).", "小脑外侧半球各小叶（含单纯小叶、Crus I/II、旁绒球）。"),
    ("CBN", ["CBN"], "cerebellum", True, "Deep Cerebellar Nuclei", "小脑深部核团",
     ["CBN", "FN", "IP", "DN", "fastigial", "interposed", "dentate"], "Fastigial, interposed, and dentate nuclei — sole output stations of cerebellum.", "顶核、间位核与齿状核，构成小脑唯一的主要输出核团。"),
]


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def encode_nii_gz(arr: np.ndarray, affine: np.ndarray, descrip: str) -> bytes:
    """Encode a 3D integer volume into canonical NIfTI-1 (.nii.gz) with aligned sform."""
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
    struct.pack_into("<f", hdr, 108, 352.0)
    struct.pack_into("<2f", hdr, 112, 1.0, 0.0)
    hdr[123] = 2  # NIFTI_UNITS_MM
    desc_bytes = descrip.encode("ascii", "ignore")[:79]
    hdr[148:148 + len(desc_bytes)] = desc_bytes
    struct.pack_into("<2h", hdr, 252, 0, 2)  # sform=2 (NIFTI_XFORM_ALIGNED_ANAT)
    struct.pack_into(
        "<12f",
        hdr,
        280,
        *[float(x) for x in affine[0]],
        *[float(x) for x in affine[1]],
        *[float(x) for x in affine[2]],
    )
    hdr[344:348] = b"n+1\x00"
    payload = bytes(hdr) + np.asfortranarray(arr, dtype=np_dt).tobytes(order="F")
    return gzip.compress(payload, compresslevel=9, mtime=0)


def load_ccfv3_nrrd(path: Path) -> np.ndarray:
    raw = path.read_bytes()
    sep = raw.index(b"\n\n")
    body = gzip.decompress(raw[sep + 2:])
    return np.frombuffer(body, dtype="<u4").reshape((132, 80, 114), order="F")


def build_ontology_index(graph_path: Path):
    graph = json.loads(graph_path.read_text(encoding="utf-8"))
    nodes = {}
    acronym_to_id = {}

    def walk(node):
        nid = int(node["id"])
        nodes[nid] = node
        acronym_to_id[node["acronym"]] = nid
        for child in node.get("children", []):
            walk(child)

    walk(graph["msg"][0])

    def subtree_ids(root_id: int) -> set[int]:
        out = set()
        stack = [root_id]
        while stack:
            cur = stack.pop()
            out.add(cur)
            for child in nodes[cur].get("children", []):
                stack.append(int(child["id"]))
        return out

    return nodes, acronym_to_id, subtree_ids


def soften_allen_hex(hex_triplet: str, fallback: str) -> str:
    """Slightly temper raw Allen saturated LUT hex colors into clean mineral tones."""
    clean = str(hex_triplet or "").strip().lstrip("#")
    if len(clean) != 6:
        return fallback
    r = int(clean[0:2], 16)
    g = int(clean[2:4], 16)
    b = int(clean[4:6], 16)
    # Blend 62% source Allen color + 38% neutral slate-stone (#8e98a0) so it stays recognizable yet refined.
    sr = int(round(r * 0.62 + 142 * 0.38))
    sg = int(round(g * 0.62 + 152 * 0.38))
    sb = int(round(b * 0.62 + 160 * 0.38))
    return f"#{sr:02x}{sg:02x}{sb:02x}"


def main():
    nrrd_path = RAW_DIR / "annotation_100.nrrd"
    graph_path = RAW_DIR / "structure_graph_1.json"
    if not nrrd_path.exists() or not graph_path.exists():
        raise FileNotFoundError(f"Missing Allen CCFv3 inputs in {RAW_DIR}")

    vol_ccf = load_ccfv3_nrrd(nrrd_path)
    nodes, acronym_to_id, subtree_ids = build_ontology_index(graph_path)
    present_ids = set(np.unique(vol_ccf).tolist()) - {0}

    # Exclude coarse division-level "unassigned parenchyma" IDs in CCFv3 (e.g., OLF=698
    # anterior olfactory bulb edge slab, CB=512, STR=477, PAL=803, TH=549, HY=1097,
    # HPF=1089, CTXsp=703) plus vestigial supracallosal IG so they never contaminate
    # specific named sub-regions with detached boundary slabs or scattered crumbs.
    excluded_generic_acronyms = {"OLF", "HPF", "CTXsp", "STR", "PAL", "TH", "HY", "CB", "IG"}
    excluded_generic_ids = {acronym_to_id[acr] for acr in excluded_generic_acronyms}

    # Map every named grey-matter Allen voxel ID to one curated region index (1..N_base).
    # Order matters: more specific targets appear earlier in CURATED_REGIONS.
    allen_id_to_base = {}
    base_allen_color = {}
    base_source_id = {}
    for base_idx, spec in enumerate(CURATED_REGIONS, start=1):
        key, acronyms, group, is_deep, name_en, name_zh, aliases, desc_en, desc_zh = spec
        primary_node = nodes[acronym_to_id[acronyms[0]]]
        base_source_id[base_idx] = int(primary_node["id"])
        group_color = next(g["color"] for g in REGION_GROUPS if g["id"] == group)
        base_allen_color[base_idx] = soften_allen_hex(
            primary_node.get("color_hex_triplet", ""),
            group_color,
        )
        for acr in acronyms:
            if acr not in acronym_to_id:
                raise KeyError(f"Unknown Allen CCFv3 acronym: {acr}")
            for nid in subtree_ids(acronym_to_id[acr]):
                if nid in excluded_generic_ids:
                    continue
                if nid in present_ids and nid not in allen_id_to_base:
                    allen_id_to_base[nid] = base_idx

    grey_all = (subtree_ids(acronym_to_id["grey"]) & present_ids) - excluded_generic_ids
    unmapped_grey = grey_all - set(allen_id_to_base.keys())
    print(f"Named grey Allen IDs present: {len(grey_all)}, mapped: {len(allen_id_to_base)}, unmapped: {len(unmapped_grey)}")
    if unmapped_grey:
        for uid in sorted(unmapped_grey)[:15]:
            print("  unmapped:", uid, nodes[uid]["acronym"], nodes[uid]["name"])
        raise RuntimeError(f"Found {len(unmapped_grey)} unmapped named grey Allen IDs")

    # Convert CCFv3 (i0=AP[0..131], i1=DV[0..79], i2=ML[0..113]) to canonical RAS+ (x=ML, y=AP, z=DV)
    # x = i2 (0..113), y = 131 - i0 (0..131), z = 79 - i1 (0..79)
    ras_allen = np.transpose(vol_ccf, (2, 0, 1))[:, ::-1, ::-1].copy()
    affine = np.array([
        [VOXEL_MM, 0.0, 0.0, -BREGMA_ML_VOX * VOXEL_MM],
        [0.0, VOXEL_MM, 0.0, -(131.0 - BREGMA_AP_VOX) * VOXEL_MM],
        [0.0, 0.0, VOXEL_MM, -(79.0 - BREGMA_DV_VOX) * VOXEL_MM],
        [0.0, 0.0, 0.0, 1.0],
    ], dtype=np.float64)

    # Vectorized remapping into base_vol (uint16)
    max_allen = int(ras_allen.max())
    # Since Allen IDs can be > 500M, map via unique values cleanly
    base_vol = np.zeros(ras_allen.shape, dtype=np.uint16)
    for aid, bidx in allen_id_to_base.items():
        base_vol[ras_allen == aid] = bidx

    # Lateralize into Left (x < 57, ML < 0) and Right (x >= 57, ML >= 0)
    # Keep midline column x == 57 cleanly assigned by mirroring neighbor or right/left consistently:
    # For smooth symmetric 3D splits, x < 57 -> Left, x >= 57 -> Right.
    out_vol = np.zeros(ras_allen.shape, dtype=np.uint16)
    labels = []
    next_id = 1
    mid_x = int(BREGMA_ML_VOX)  # 57

    for base_idx, spec in enumerate(CURATED_REGIONS, start=1):
        key, acronyms, group, is_deep, name_en, name_zh, aliases, desc_en, desc_zh = spec
        mask = base_vol == base_idx
        if not np.any(mask):
            raise RuntimeError(f"Curated region {key} matched 0 voxels!")

        left_mask = mask.copy()
        left_mask[mid_x:, :, :] = False
        right_mask = mask.copy()
        right_mask[:mid_x, :, :] = False

        struct26 = np.ones((3, 3, 3), dtype=int)
        for side, side_mask in [("left", left_mask), ("right", right_mask)]:
            count = int(side_mask.sum())
            if count < 5:
                continue
            # Remove tiny isolated 1-4 voxel discretization specks on large regions
            # without touching compact/thin nuclei such as CA2 or SNc.
            if count >= 200:
                comp_labels, n_comp = ndimage.label(side_mask, structure=struct26)
                if n_comp > 1:
                    comp_counts = np.bincount(comp_labels.ravel())
                    keep = np.zeros(n_comp + 1, dtype=bool)
                    for ci in range(1, n_comp + 1):
                        if comp_counts[ci] >= 5:
                            keep[ci] = True
                    cleaned = keep[comp_labels]
                    if int(cleaned.sum()) >= 5:
                        side_mask = cleaned
                        count = int(side_mask.sum())
            _, final_n26 = ndimage.label(side_mask, structure=struct26)
            assert final_n26 <= 4, f"Expected compact geometry for {side}_{key}, got {final_n26} 26-connected components"
            rid = next_id
            next_id += 1
            out_vol[side_mask] = rid

            xs, ys, zs = np.where(side_mask)
            cx = float(xs.mean() * affine[0, 0] + affine[0, 3])
            cy = float(ys.mean() * affine[1, 1] + affine[1, 3])
            cz = float(zs.mean() * affine[2, 2] + affine[2, 3])
            if side == "left":
                assert cx < 0.0, f"Expected left {key} cx < 0, got {cx:.2f}"
            else:
                assert cx >= 0.0, f"Expected right {key} cx >= 0, got {cx:.2f}"

            side_en = "Left" if side == "left" else "Right"
            side_zh = "左侧" if side == "left" else "右侧"
            side_tag = "L" if side == "left" else "R"
            source_name = f"{side_tag}_{key}"
            full_aliases = list(dict.fromkeys([
                key,
                source_name,
                f"{side_tag}-{key}",
                *aliases,
                name_en,
                name_zh,
            ]))

            labels.append({
                "id": rid,
                "source_id": base_source_id[base_idx],
                "source_name": source_name,
                "layer": "atlas",
                "name_en": f"{side_en} {name_en}",
                "name_zh": f"{side_zh}{name_zh}",
                "hemisphere": side,
                "group": group,
                "deep": bool(is_deep),
                "aliases": full_aliases,
                "pathway_en": desc_en,
                "pathway_zh": desc_zh,
                "related_terms": [group, "Mouse", "Allen CCFv3", "小鼠"],
                "color": base_allen_color[base_idx],
                "mni": [round(cx, 2), round(cy, 2), round(cz, 2)],
            })

    # Sanity-check landmark stereotaxic Bregma coordinates & spatial purity
    by_src = {row["source_name"]: row for row in labels}
    assert by_src["L_MOB"]["mni"][1] > 3.0, f"Expected MOB anterior (+Y > 3 mm), got {by_src['L_MOB']['mni']}"
    assert by_src["L_CA1"]["mni"][1] < -1.5, f"Expected CA1 posterior (-Y < -1.5 mm), got {by_src['L_CA1']['mni']}"
    assert by_src["L_VERM"]["mni"][1] < -5.0, f"Expected VERM posterior (-Y < -5 mm), got {by_src['L_VERM']['mni']}"
    assert by_src["L_VISp"]["mni"][2] > by_src["L_LHA"]["mni"][2], "Expected VISp dorsal to LHA"
    tt_ys = np.where(out_vol == by_src["L_TT_DP"]["id"])[1]
    assert int(tt_ys.max()) < 110, f"L_TT_DP must not bleed into anterior olfactory bulb tip (max_y={int(tt_ys.max())})"
    cbn_ys = np.where(out_vol == by_src["L_CBN"]["id"])[1]
    assert int(cbn_ys.max()) < 30, f"L_CBN must stay within deep cerebellum (max_y={int(cbn_ys.max())})"

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    nii_bytes = encode_nii_gz(out_vol, affine, "Allen Mouse CCFv3 (2017, 100 um, Bregma RAS mm)")
    nii_path = OUT_DIR / "atlas.nii.gz"
    nii_path.write_bytes(nii_bytes)

    manifest = {
        "schema_version": 1,
        "id": "mouse-ccfv3",
        "species": "mouse",
        "anatomy_only": True,
        "tissue": "gray-matter",
        "name": f"小鼠 Allen CCFv3 ({len(labels)}区)",
        "name_en": f"Mouse Allen CCFv3 ({len(labels)} Regions)",
        "version": "2017 · 100 μm · Bregma 立体定位",
        "space": "AllenCCFv3-Bregma",
        "space_label_zh": "Bregma 立体定位 mm (ML, AP, DV)",
        "space_label_en": "Bregma Stereotaxic mm (ML, AP, DV)",
        "tract_families": REGION_GROUPS,
        "layers": [
            {
                "id": "atlas",
                "file": "atlas.nii.gz",
                "sha256": sha256_bytes(nii_bytes),
                "label_ids": [row["id"] for row in labels],
            }
        ],
        "labels": labels,
    }
    (OUT_DIR / "atlas.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    sources_md = """# Mouse Allen Brain Common Coordinate Framework v3 (CCFv3)

## Upstream Official Source
- **Annotation Volume (100 μm)**: Allen Institute for Brain Science — `annotation_100.nrrd` (`ccf_2017`)
  `https://download.alleninstitute.org/informatics-archive/current-release/mouse_ccf/annotation/ccf_2017/annotation_100.nrrd`
- **Structure Ontology Graph**: Allen Brain Atlas API — `structure_graph_download/1.json`
  `https://api.brain-map.org/api/v2/structure_graph_download/1.json`

## Parcellation & Coordinate Calibration
- The named gray-matter leaf structures in CCFv3 `annotation_100.nrrd` are aggregated along the official Allen ontology hierarchy into 73 canonical bilateral neuroanatomical structures (146 left/right regions covering Isocortex, Olfactory Areas, Hippocampal Formation, Striatum/Pallidum/Amygdala, Thalamus/Hypothalamus, Midbrain/Pons/Medulla, and Cerebellum). Coarse division-level unassigned parenchyma IDs (`OLF`, `HPF`, `CTXsp`, `STR`, `PAL`, `TH`, `HY`, `CB`) are excluded so they do not contaminate specific named nuclei with detached boundary voxels.
- Axes are reoriented into canonical RAS+ NIfTI (`0.1 mm` isotropic, shape `114 × 132 × 80`) referenced to Mouse Bregma following the CCFv3 / International Brain Laboratory calibration (`ML = 5.70 mm`, `AP = 5.40 mm`, `DV = 0.332 mm` from anterior-dorsal-left CCF origin):
  - `+X` = Right (ML mm)
  - `+Y` = Anterior relative to Bregma (AP mm)
  - `+Z` = Dorsal/Superior relative to Bregma skull surface (DV mm; ventral depth is negative)

## Primary Citation
- Wang, Q., Ding, S.-L., Li, Y., Royall, J., Feng, D., Lesnar, P., Graddis, N., Naeemi, M., Facer, B., Ho, A., Dolbeare, T., Blanchard, B., Dee, N., Wakeman, W., Hirokawa, K. E., Szafer, A., Sunkin, S. M., Oh, S. W., Bernard, A., ... Ng, L. (2020). *The Allen Mouse Brain Common Coordinate Framework: A 3D Reference Atlas.* Cell, 181(4), 936–953.e20. https://doi.org/10.1016/j.cell.2020.04.007
"""
    (OUT_DIR / "SOURCES.md").write_text(sources_md, encoding="utf-8")

    license_txt = """Allen Mouse Brain Common Coordinate Framework v3 (CCFv3)
© Allen Institute for Brain Science.
Distributed under the Allen Institute Terms of Use (free for non-commercial and academic research with attribution):
https://alleninstitute.org/terms-of-use/
Primary citation: Wang et al., Cell 181(4):936-953.e20 (2020).
"""
    (OUT_DIR / "LICENSE.txt").write_text(license_txt, encoding="utf-8")

    print(f"Built Mouse CCFv3 atlas: {len(labels)} regions, atlas.nii.gz = {len(nii_bytes)/1024:.1f} KiB")
    for sample in ["L_MOB", "L_MOp", "L_PL", "L_CA1", "L_BLA", "L_CP", "L_VTA", "L_VERM"]:
        row = by_src[sample]
        print(f"  {sample:8s} ({row['name_zh']}): Bregma ML,AP,DV = {row['mni']}")


if __name__ == "__main__":
    main()
