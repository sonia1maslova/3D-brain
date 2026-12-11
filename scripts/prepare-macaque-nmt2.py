#!/usr/bin/env python3
"""
Build the Rhesus Macaque NMT v2.1 Symmetric (CHARM Level 4 + SARM Level 3, 0.5 mm)
whole-brain 3D volumetric atlas for 3D_brain Animal Edition.

Official upstream input (cached in .cache/raw_atlases/nmt_v2_1/NMT_v2.1_sym.tgz):
  https://afni.nimh.nih.gov/pub/dist/atlases/macaque/nmt/NMT_v2.1_sym.tgz

Coordinate convention:
  Canonical RAS+ NIfTI (0.5 mm isotropic) in NMT v2.1 stereotaxic space
  (Horsley-Clarke plane, origin at Ear Bar Zero / EBZ in mm).
"""

import gzip
import hashlib
import json
import struct
import tarfile
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
TGZ_PATH = ROOT / ".cache" / "raw_atlases" / "nmt_v2_1" / "NMT_v2.1_sym.tgz"
OUT_DIR = ROOT / "public" / "atlases" / "macaque-nmt2"

REGION_GROUPS = [
    {
        "id": "frontal",
        "name_zh": "额叶皮层",
        "name_en": "Frontal Cortex",
        "color": "#5f8db5",
        "desc_zh": "前额叶（dlPFC、vlPFC、OFC、FEF）、前扣带与运动皮层（M1、PM、SMA）",
        "desc_en": "Prefrontal (dlPFC, vlPFC, OFC, FEF), cingulate, and motor cortex (M1, PM, SMA)",
    },
    {
        "id": "parietal",
        "name_zh": "顶叶皮层",
        "name_en": "Parietal Cortex",
        "color": "#6ea393",
        "desc_zh": "躯体感觉皮层（SI/SII）、顶内沟（IPS/LIP）、顶下小叶与后扣带/压后皮层",
        "desc_en": "Somatosensory (SI/SII), intraparietal sulcus (IPS), IPL, PCC, and RSC",
    },
    {
        "id": "temporal",
        "name_zh": "颞叶与岛叶皮层",
        "name_en": "Temporal & Insular Cortex",
        "color": "#c47e62",
        "desc_zh": "颞下视觉通路（TE/TEO）、颞上沟（STS）、听觉核心/带区、内嗅/海马旁与岛叶",
        "desc_en": "Inferior temporal (TE/TEO), STS, auditory core/belt, entorhinal/parahippocampal, and insula",
    },
    {
        "id": "occipital",
        "name_zh": "枕叶视觉皮层",
        "name_en": "Occipital Visual Cortex",
        "color": "#7b8ec4",
        "desc_zh": "初级与高级视觉皮层（V1、V2、V3、V4 及中颞运动区 MT）",
        "desc_en": "Primary and extrastriate visual areas (V1, V2, V3, V4, and motion area MT)",
    },
    {
        "id": "limbic_basal",
        "name_zh": "海马、杏仁核与基底节",
        "name_en": "Hippocampus, Amygdala & Basal Ganglia",
        "color": "#4f9c8a",
        "desc_zh": "海马结构、穹窿、杏仁核、纹状体、苍白球及基底前脑结构",
        "desc_en": "Hippocampal formation, fornix, amygdala, striatum, pallidum, and basal forebrain",
    },
    {
        "id": "diencephalon",
        "name_zh": "丘脑与下丘脑",
        "name_en": "Thalamus & Hypothalamus",
        "color": "#9474b4",
        "desc_zh": "背侧丘脑（内侧、腹侧、枕核、膝状体）、网状核、缰核、未定带与下丘脑",
        "desc_en": "Thalamic groups (medial, ventral, posterior/pulvinar, geniculate), RT, habenula, and hypothalamus",
    },
    {
        "id": "brainstem_cerebellum",
        "name_zh": "中脑、脑干与小脑",
        "name_en": "Midbrain, Brainstem & Cerebellum",
        "color": "#b89658",
        "desc_zh": "中脑上下丘与腹侧被盖/黑质、脑桥、延髓、小脑皮层与深部小脑核团",
        "desc_en": "Midbrain (tectum/tegmentum), pons, medulla, cerebellar cortex, and deep nuclei",
    },
]

# Bilingual metadata keyed by base abbreviation (stripped of CL_/CR_/SL_/SR_).
# Tuple: (group, is_deep, name_en, name_zh, extra_aliases, desc_en, desc_zh)
MACAQUE_META = {
    # --- CHARM Level 4: Frontal ---
    "area_32": ("frontal", False, "Area 32 (Pregenual ACC)", "前额叶内侧 32 区（膝前 ACC）",
                ["area 32", "A32", "pgACC", "mPFC"], "Pregenual medial prefrontal cortex involved in value and emotion.", "位于胼胝体膝部前方的内侧前额叶区，参与情绪与价值评估。"),
    "area_25": ("frontal", False, "Area 25 (Subgenual Cortex)", "膝下前扣带皮层 (25区)",
                ["area 25", "A25", "sgACC", "subgenual"], "Subgenual cingulate cortex regulating visceral and affective states.", "膝下扣带回皮层，调控自主神经与负性情绪状态。"),
    "area_24": ("frontal", False, "Area 24 (Anterior Cingulate)", "前扣带皮层 24 区",
                ["area 24", "A24", "ACC", "dACC"], "Anterior cingulate cortex integrating reward history and action selection.", "前扣带皮层核心区，整合奖赏历史与行为选择。"),
    "MCC": ("frontal", False, "Midcingulate Cortex", "中扣带皮层",
            ["MCC", "cingulate motor"], "Midcingulate cortex containing cingulate motor areas.", "含扣带运动区的中扣带皮层。"),
    "area_10": ("frontal", False, "Area 10 (Frontal Pole)", "额极皮层 (10区)",
                ["area 10", "A10", "frontopolar", "FP"], "Rostral-most prefrontal pole supporting goal switching and exploration.", "猕猴前额叶最前端额极区，参与目标切换与探索决策。"),
    "area_14": ("frontal", False, "Area 14 (Gyrus Rectus / Medial OFC)", "直回 / 内侧眶额皮层 (14区)",
                ["area 14", "A14", "mOFC", "gyrus rectus"], "Ventromedial prefrontal / medial orbital cortex encoding subjective value.", "腹内侧前额叶与内侧眶额区，编码主观价值。"),
    "areas_11/13": ("frontal", False, "Areas 11 & 13 (Central OFC)", "中央眶额皮层 (11/13区)",
                    ["area 11", "area 13", "OFC", "orbitofrontal"], "Central orbitofrontal cortex encoding specific outcome identity and value.", "中央眶额皮层核心区，编码具体奖赏属性与价值。"),
    "area_12m/o": ("frontal", False, "Area 12m/o (Lateral OFC)", "外侧眶额皮层 (12m/o区)",
                   ["area 12", "12m", "12o", "lOFC", "OFC"], "Lateral orbital frontal area tracking credit assignment and reversal.", "外侧眶额区，负责奖赏归因与反转学习。"),
    "OFa-p": ("frontal", False, "Agranular Orbitofrontal Cortex", "无颗粒眶额皮层",
              ["OFa-p", "Ia", "caudal OFC"], "Caudal agranular orbital cortex linking olfactory, gustatory, and visceral inputs.", "后部无颗粒眶额皮层，整合嗅觉、味觉与内脏信号。"),
    "OLF": ("frontal", False, "Primary Olfactory Cortex", "初级嗅觉皮层",
            ["OLF", "piriform", "olfactory"], "Basal frontal olfactory / piriform cortical region.", "位于眶额基底部后缘的初级嗅觉皮层。"),
    "cl_OFC": ("frontal", False, "Caudolateral Orbitofrontal Cortex", "后外侧眶额皮层",
               ["cl_OFC", "12l", "OFC"], "Caudolateral orbital cortex bridging lateral OFC and anterior insula.", "连接外侧眶额与前岛叶的后外侧眶额区。"),
    "area_8A": ("frontal", False, "Area 8A (Frontal Eye Fields)", "额叶眼动区 (8A / FEF)",
                ["area 8A", "8A", "FEF", "frontal eye field"], "Periarcuate frontal eye field driving visual attention and saccades.", "弓状沟前壁额叶眼动区（FEF），控制扫视与视觉空间注意。"),
    "area_8B": ("frontal", False, "Area 8B (Dorsomedial Frontal)", "背内侧额叶 8B 区",
                ["area 8B", "8B", "SEF"], "Dorsal premotor/prefrontal transitional zone medial to FEF.", "位于 FEF 内侧的背侧额叶过渡区，参与眼-头协调。"),
    "rostral_dlPFC": ("frontal", False, "Rostral Dorsolateral Prefrontal Cortex", "喙侧背外侧前额叶 (dlPFC / 46区)",
                      ["dlPFC", "area 46", "area 9", "9/46", "principal sulcus"], "Principal-sulcus dlPFC (areas 46, 9) supporting working memory and executive control.", "主沟周围背外侧前额叶（含 46/9 区），灵长类工作记忆与执行控制核心。"),
    "rostral_vlPFC": ("frontal", False, "Rostral Ventrolateral Prefrontal Cortex", "喙侧腹外侧前额叶 (vlPFC / 45/12r)",
                      ["vlPFC", "area 45", "12r", "46v"], "Rostral vlPFC integrating object identity and behavioral rules.", "喙侧腹外侧前额叶，整合视觉物体信息与行为规则。"),
    "caudal_vlPFC": ("frontal", False, "Caudal Ventrolateral Prefrontal Cortex", "尾侧腹外侧前额叶 (44/45区)",
                     ["vlPFC", "area 44", "45B", "F5"], "Caudal inferior frontal convexity homologous to human Broca region.", "弓状沟下支周围的尾侧腹外侧前额叶（含 44/45B 区）。"),
    "M1": ("frontal", False, "Primary Motor Cortex (M1 / F1)", "初级运动皮层 (M1 / F1)",
           ["M1", "F1", "area 4", "primary motor"], "Precentral primary motor cortex executing fine limb and hand movements.", "中央前回初级运动皮层（F1），精细控制灵长类手指与肢体运动。"),
    "PM": ("frontal", False, "Premotor Cortex (PMd / PMv)", "运动前皮层 (PMd / PMv)",
           ["PM", "PMd", "PMv", "F2", "F4", "F5", "F7"], "Dorsal and ventral premotor cortex (F2–F7) planning reaching and grasping.", "背侧与腹侧运动前皮层（F2–F7），参与伸手抓取与镜像神经元功能。"),
    "SMA/preSMA": ("frontal", False, "Supplementary Motor Areas (SMA / pre-SMA)", "辅助运动区 (SMA / pre-SMA)",
                   ["SMA", "preSMA", "F3", "F6"], "Medial wall supplementary motor cortex sequencing internally guided movements.", "额叶内侧面辅助运动区（F3/F6），负责自主运动序列规划。"),

    # --- CHARM Level 4: Parietal ---
    "SI": ("parietal", False, "Primary Somatosensory Cortex (SI)", "初级躯体感觉皮层 (SI)",
           ["SI", "S1", "area 3a", "area 3b", "area 1", "area 2"], "Postcentral somatosensory strip (areas 3a/3b/1/2) processing touch and proprioception.", "中央后回初级躯体感觉皮层（3a/3b/1/2区），处理触觉与本体感觉。"),
    "SII": ("parietal", False, "Secondary Somatosensory Cortex (SII)", "次级躯体感觉皮层 (SII)",
            ["SII", "S2", "parietal operculum"], "Parietal opercular somatosensory area integrating bilateral tactile input.", "顶盖部次级躯体感觉皮层，整合双侧精细触觉与材质识别。"),
    "V6": ("parietal", False, "Visual Area V6", "视觉 V6 区",
           ["V6", "PO", "parieto-occipital"], "Medial parieto-occipital visual motion area sensitive to self-motion flow.", "顶枕沟前壁视觉区，对大视野光流与自身运动敏感。"),
    "V6A": ("parietal", False, "Visuomotor Area V6A", "视运动 V6A 区",
            ["V6A", "dorsal stream"], "Dorsal parieto-occipital visuomotor hub guiding reaching movements.", "背侧视觉通路重要节点，引导手部空间伸取动作。"),
    "area_5": ("parietal", False, "Superior Parietal Area 5 (PE / PEc)", "顶上小叶 5 区",
               ["area 5", "PE", "PEc", "SPL"], "Superior parietal somatomotor association cortex tracking limb posture.", "顶上小叶躯体感觉运动联合区，实时表征肢体空间姿态。"),
    "vm_IPS": ("parietal", False, "Ventromedial Intraparietal Sulcus (MIP / VIP)", "腹内侧顶内沟 (MIP / VIP)",
               ["vm_IPS", "IPS", "MIP", "VIP", "PRR"], "Medial/ventral IPS banks containing parietal reach region (MIP) and multisensory VIP.", "顶内沟内侧与沟底区（含伸取区 MIP 与多感觉区 VIP）。"),
    "lat_IPS": ("parietal", False, "Lateral Intraparietal Sulcus (LIP / AIP)", "外侧顶内沟 (LIP / AIP)",
                ["lat_IPS", "LIP", "AIP", "IPS"], "Lateral IPS housing eye-movement/attention area LIP and grasp area AIP.", "顶内沟外侧壁，包含著名的扫视注意区 LIP 与抓握区 AIP。"),
    "MST": ("parietal", False, "Medial Superior Temporal Area (MST)", "内侧颞上运动区 (MST)",
            ["MST", "MSTd", "MSTl"], "Higher optic-flow visual motion area downstream of MT.", "承接 MT 的高阶光流与大范围视觉运动分析区。"),
    "area_7_in_IPL": ("parietal", False, "Inferior Parietal Area 7 (PF / PFG / PG)", "顶下小叶 7 区 (IPL)",
                      ["area 7", "IPL", "PF", "PFG", "PG", "7a", "7b"], "Inferior parietal lobule integrating visuospatial attention and tool action.", "顶下小叶皮层（7a/7b），参与空间注意与动作理解。"),
    "area_7m": ("parietal", False, "Medial Parietal Area 7m (Precuneus)", "楔前叶 / 7m 区",
                ["7m", "PGm", "precuneus"], "Medial parietal cortex (precuneus) linked with visuospatial navigation.", "顶叶内侧楔前叶区（PGm），参与空间导航与默认网络。"),
    "PCC": ("parietal", False, "Posterior Cingulate Cortex (Area 23/31)", "后扣带皮层 (PCC)",
            ["PCC", "area 23", "area 31"], "Posterior cingulate hub of primate default mode and spatial memory networks.", "后扣带皮层（23/31区），默认网络与情景记忆关键枢纽。"),
    "RSC": ("parietal", False, "Retrosplenial Cortex (Area 29/30)", "压后皮层 (RSC)",
            ["RSC", "area 29", "area 30", "retrosplenial"], "Retrosplenial cortex bridging medial parietal and hippocampal memory circuits.", "压后皮层（29/30区），连接后顶叶与海马记忆环路。"),

    # --- CHARM Level 4: Temporal & Insular ---
    "paraHipp": ("temporal", False, "Parahippocampal Cortex (TH / TF)", "海马旁皮层 (TH / TF)",
                 ["paraHipp", "PHC", "TH", "TF"], "Ventromedial temporal cortex processing scenes and spatial context.", "海马旁回皮层（TH/TF），处理视觉场景与空间背景信息。"),
    "ERh": ("temporal", False, "Entorhinal Cortex", "内嗅皮层",
            ["ERh", "EC", "area 28", "entorhinal"], "Primary cortical gateway to the macaque hippocampus.", "连接新皮层与海马结构的主要门户皮层（28区）。"),
    "PRh": ("temporal", False, "Perirhinal Cortex (Areas 35/36)", "嗅周皮层 (35/36区)",
            ["PRh", "area 35", "area 36", "perirhinal"], "Medial temporal cortex essential for visual object recognition memory.", "内侧颞叶嗅周皮层，在灵长类物体识别记忆中至关重要。"),
    "TGa": ("temporal", False, "Agranular Temporal Pole", "无颗粒颞极皮层",
            ["TGa", "temporal pole", "TG"], "Medial agranular temporal pole closely connected with amygdala and OFC.", "内侧无颗粒颞极，与杏仁核及眶额叶联系紧密。"),
    "TGg/TGd": ("temporal", False, "Granular & Dysgranular Temporal Pole", "颗粒/异颗粒颞极皮层",
                ["TGg", "TGd", "temporal pole"], "Lateral/dorsal temporal pole integrating high-level social and semantic cues.", "颞极外背侧皮层，整合高级社会与跨模态信息。"),
    "TEO": ("temporal", False, "Posterior Inferior Temporal Area TEO", "后颞下皮层 (TEO)",
            ["TEO", "PIT", "IT cortex"], "Posterior inferotemporal cortex bridging V4 and anterior IT (TE).", "后颞下视觉皮层，衔接 V4 与前颞下物体识别区 TE。"),
    "gyral_TE": ("temporal", False, "Gyral Inferior Temporal Area TE", "颞下回皮层 (TE / IT)",
                 ["TE", "IT", "AIT", "CIT", "inferior temporal"], "Classic primate object and face-patch recognition cortex on inferior temporal gyrus.", "灵长类视觉物体与面孔识别（Face Patches）核心皮层区。"),
    "TE_in_STSv": ("temporal", False, "Area TE in Ventral STS", "颞上沟腹侧壁 TE 区",
                   ["TE_in_STSv", "STSv", "TEa", "TEm", "face patch"], "Ventral bank of STS housing major macaque face-selective patches (ML/AL).", "颞上沟腹侧壁，包含猕猴经典面孔选择性皮层区。"),
    "STSf": ("temporal", False, "Fundus of Superior Temporal Sulcus (FST / IPa / PGa)", "颞上沟沟底区",
             ["STSf", "FST", "IPa", "PGa", "STS"], "STS fundus integrating visual motion, form, and social gaze cues.", "颞上沟沟底区，整合动态视觉与社会注视线索。"),
    "STSd": ("temporal", False, "Dorsal Bank of Superior Temporal Sulcus (TPO / TAa)", "颞上沟背侧壁 (TPO / TAa)",
             ["STSd", "TPO", "TAa", "STS"], "Polysensory dorsal STS integrating auditory, visual, and social vocalization cues.", "颞上沟背侧多感觉整合皮层，响应声视与社会交流信号。"),
    "STGr": ("temporal", False, "Rostral Superior Temporal Gyrus", "喙侧颞上回",
             ["STGr", "STG", "parabelt"], "Rostral auditory association cortex processing conspecific vocalizations.", "喙侧听觉联合皮层，处理同类叫声等高级听觉语义信息。"),
    "STGc": ("temporal", False, "Caudal Superior Temporal Gyrus", "尾侧颞上回",
             ["STGc", "STG", "Tpt"], "Caudal auditory association cortex involved in sound localization.", "尾侧颞上回听觉联合区，参与声源空间定位。"),
    "lat_belt": ("temporal", False, "Lateral Auditory Belt", "外侧听觉带区",
                 ["lat_belt", "AL", "ML", "CL", "auditory belt"], "Lateral secondary auditory cortex surrounding primary core.", "环绕听觉核心的外侧次级听觉皮层（AL/ML/CL）。"),
    "med_belt": ("temporal", False, "Medial Auditory Belt", "内侧听觉带区",
                 ["med_belt", "RM", "MM", "CM", "auditory belt"], "Medial secondary auditory belt along superior temporal plane.", "颞上平面内侧次级听觉带区（RM/MM/CM）。"),
    "RTp": ("temporal", False, "Rostrotemporal Polar Area", "喙颞极听觉区 (RTp)",
            ["RTp"], "Rostral-most auditory field on the superior temporal plane.", "颞上平面最前端的听觉皮层分区。"),
    "core": ("temporal", False, "Primary Auditory Core (A1 / R / RT)", "初级听觉核心皮层 (A1 / R)",
             ["core", "A1", "R", "RT", "primary auditory"], "Tonotopic primary auditory cortex on superior temporal plane.", "具有精细频率拓扑组织的猕猴初级听觉核心区（A1/R/RT）。"),
    "Ins/Pi": ("temporal", False, "Insula & Parainsula", "岛叶与岛旁皮层",
               ["Ins", "Pi", "insula", "Ig", "Id", "Ia"], "Granular, dysgranular, and agranular insula processing interoception and taste.", "猕猴岛叶及岛旁皮层，处理内感受、痛觉与味觉信息。"),
    "Ri": ("temporal", False, "Retroinsular Cortex", "岛后皮层",
           ["Ri", "retroinsula"], "Caudal insular-opercular somatosensory/vestibular transitional area.", "岛叶后部过渡皮层，参与躯体感觉与前庭信息整合。"),

    # --- CHARM Level 4: Occipital ---
    "MT": ("occipital", False, "Middle Temporal Visual Area (MT / V5)", "中颞视觉运动区 (MT / V5)",
           ["MT", "V5", "middle temporal"], "Classic direction-selective visual motion area in caudal STS.", "颞上沟尾侧经典的视觉运动方向选择性皮层区（MT/V5）。"),
    "V4": ("occipital", False, "Visual Area V4", "视觉 V4 区",
           ["V4", "V4t", "visual area 4"], "Ventral visual stream hub encoding color, curvature, and attentional selection.", "腹侧视觉通路核心区，编码颜色、形状曲率与视觉注意。"),
    "V3": ("occipital", False, "Visual Area V3 (V3d / V3v / V3A)", "视觉 V3 区",
           ["V3", "V3A", "V3d", "V3v"], "Third visual tier processing global form, disparity, and motion.", "第三级视觉皮层，参与立体视差、全局形态与运动分析。"),
    "V2": ("occipital", False, "Secondary Visual Cortex (V2)", "次级视觉皮层 (V2)",
           ["V2", "area 18"], "Second visual area relaying V1 signals into ventral and dorsal streams.", "次级视觉皮层，将 V1 信息分流至背侧与腹侧视觉通路。"),
    "V1": ("occipital", False, "Primary Visual Cortex (V1 / Striate)", "初级视觉皮层 (V1 / 纹状皮层)",
           ["V1", "area 17", "striate cortex", "calcarine"], "Calcarine and opercular primary visual cortex with high-resolution retinotopy.", "覆盖枕叶外侧盖部与距状沟的猕猴初级视觉皮层（V1）。"),

    # --- SARM Level 3: Limbic, Basal Ganglia, Diencephalon, Brainstem & Cerebellum ---
    "LPal": ("limbic_basal", True, "Lateral Pallium (Claustrum)", "外侧外套（屏状核）",
             ["LPal", "Cl", "claustrum"], "Macaque claustrum sheet underlying insular cortex.", "位于岛叶深面的屏状核结构。"),
    "VPal": ("limbic_basal", True, "Ventral Pallium (Endopiriform)", "腹侧外套（梨状内核）",
             ["VPal", "endopiriform"], "Deep subcortical pallial nuclei adjacent to piriform cortex.", "邻近梨状皮层深面的腹侧外套核团。"),
    "HF": ("limbic_basal", True, "Hippocampal Formation", "海马结构（CA1–CA3 / 齿状回 / 下托）",
           ["HF", "hippocampus", "CA1", "CA3", "DG", "subiculum"], "Macaque hippocampus proper (CA1–CA3, dentate gyrus) and subicular complex.", "猕猴海马主体（CA1–CA3、齿状回）与下托复合体。"),
    "f": ("limbic_basal", True, "Fornix", "穹窿",
          ["f", "fornix"], "Principal white-matter output tract of the hippocampal formation.", "海马结构的主要输出纤维束（穹窿）。"),
    "pAmy": ("limbic_basal", True, "Pallial Amygdala (BLA / LA / BM)", "基底外侧杏仁核群",
             ["pAmy", "BLA", "LA", "amygdala"], "Basolateral, lateral, and basomedial amygdalar nuclei.", "包含外侧核、基底外侧核与基底内侧核的杏仁核主体。"),
    "spAmy": ("limbic_basal", True, "Subpallial Amygdala (CeA / MeA / BNST)", "中央/内侧杏仁核与扩展杏仁核",
              ["spAmy", "CeA", "MeA", "BNST", "amygdala"], "Central and medial amygdala plus extended amygdalar continuum.", "包含中央杏仁核、内侧杏仁核及终纹床核等输出核团。"),
    "Str": ("limbic_basal", True, "Striatum (Caudate, Putamen & NAc)", "纹状体（尾状核、壳核与伏隔核）",
            ["Str", "Cd", "Pu", "NAc", "striatum", "caudate", "putamen"], "Caudate nucleus, putamen, and nucleus accumbens.", "基底节输入中枢，包含尾状核、壳核与伏隔核。"),
    "Pd": ("limbic_basal", True, "Pallidum (GPe / GPi / VP)", "苍白球（外/内苍白球与腹侧苍白球）",
           ["Pd", "GPe", "GPi", "VP", "globus pallidus"], "External/internal globus pallidus and ventral pallidum.", "基底节中继与输出核团（外侧苍白球、内侧苍白球及腹侧苍白球）。"),
    "DSP": ("limbic_basal", True, "Diagonal Subpallium (Septum & Basal Forebrain)", "基底前脑与隔核区",
            ["DSP", "septum", "NBM", "basal forebrain"], "Septal nuclei and cholinergic basal forebrain (nucleus basalis of Meynert).", "包含隔核与胆碱能迈纳特基底核等基底前脑结构。"),
    "POC": ("diencephalon", True, "Preoptic Complex", "视前区核团",
            ["POC", "preoptic", "MPOA"], "Preoptic hypothalamic nuclei regulating homeostasis and sleep.", "下丘脑前端视前区，调控体温、睡眠与内分泌稳态。"),
    "THy": ("diencephalon", True, "Tuberal Hypothalamus", "结节部下丘脑",
            ["THy", "hypothalamus", "PVN", "VMH", "LHA"], "Tuberal and lateral hypothalamic nuclei controlling feeding and neuroendocrine tone.", "下丘脑主体核群（含室旁核、腹内侧核与外侧下丘脑）。"),
    "PHy": ("diencephalon", True, "Posterior Hypothalamus (Mammillary)", "后部下丘脑（含乳头体）",
            ["PHy", "mammillary", "hypothalamus"], "Posterior hypothalamic and mammillary nuclei linked to Papez memory circuit.", "后部下丘脑与乳头体，连接海马记忆环路。"),
    "ZI-H": ("diencephalon", True, "Zona Incerta & Subthalamic Fields", "未定带与丘脑底区",
             ["ZI-H", "ZI", "STN", "zona incerta"], "Prethalamic zona incerta and Forel fields adjacent to subthalamic nucleus.", "位于丘脑底部的未定带与福雷尔区。"),
    "Rt": ("diencephalon", True, "Reticular Thalamic Nucleus", "丘脑网状核",
           ["Rt", "TRN", "reticular thalamus"], "GABAergic reticular shell gating thalamocortical loops.", "包绕丘脑外侧的抑制性门控核团。"),
    "MThal": ("diencephalon", True, "Medial Thalamus (MD / Anterior Nuclei)", "内侧丘脑（含背内侧核 MD）",
              ["MThal", "MD", "anterior thalamus", "thalamus"], "Mediodorsal and anterior thalamic nuclei reciprocally linked with prefrontal cortex.", "与前额叶高度双向连接的背内侧丘脑核（MD）及前核群。"),
    "MLThal": ("diencephalon", True, "Midline & Intralaminar Thalamus", "中线与板内核丘脑",
               ["MLThal", "PVT", "CM", "Pf", "intralaminar"], "Midline and intralaminar nuclei (PVT, CM-Pf) mediating arousal and striatal drive.", "中线及板内丘脑核团（含室旁丘脑核与中央中核）。"),
    "VThal": ("diencephalon", True, "Ventral Thalamus (VA / VL / VP)", "腹侧丘脑（运动与体感中继核）",
              ["VThal", "VA", "VL", "VPL", "VPM", "thalamus"], "Motor (VA/VL) and somatosensory (VPL/VPM) thalamic relay nuclei.", "腹前/腹外侧运动丘脑与腹后侧躯体感觉中继核群。"),
    "PThal": ("diencephalon", True, "Posterior Thalamus (Pulvinar & LP)", "后部丘脑（丘脑枕 Pulvinar）",
              ["PThal", "Pul", "pulvinar", "LP", "thalamus"], "Primate pulvinar complex coordinating visual attention across cortex.", "灵长类高度发达的丘脑枕（Pulvinar），协调跨皮层视觉注意。"),
    "GThal": ("diencephalon", True, "Geniculate Thalamus (LGN & MGN)", "膝状体（外侧与内侧膝状体）",
              ["GThal", "LGN", "MGN", "geniculate"], "Lateral (visual) and medial (auditory) geniculate nuclei.", "视觉外侧膝状体（LGN）与听觉内侧膝状体（MGN）。"),
    "EpiThal": ("diencephalon", True, "Epithalamus (Habenula)", "上丘脑（缰核）",
                ["EpiThal", "Hb", "LHb", "habenula"], "Habenular complex signaling negative reward prediction and aversion.", "包含外侧与内侧缰核，编码负性奖赏与厌恶信号。"),
    "PrT": ("diencephalon", True, "Pretectum", "顶盖前区",
            ["PrT", "pretectum"], "Pretectal nuclei mediating pupillary light reflex and optokinetic responses.", "调控瞳孔对光反射与视动眼球震颤的顶盖前区核团。"),
    "DMid": ("brainstem_cerebellum", True, "Dorsal Midbrain (Superior & Inferior Colliculi)", "背侧中脑（上丘与下丘）",
             ["DMid", "SC", "IC", "tectum", "colliculus"], "Midbrain tectum housing superior (visuomotor) and inferior (auditory) colliculi.", "中脑顶盖，包含视觉扫视上丘（SC）与听觉下丘（IC）。"),
    "LMid": ("brainstem_cerebellum", True, "Lateral Midbrain Tegmentum", "外侧中脑被盖",
             ["LMid", "midbrain"], "Lateral tegmental nuclei and lemniscal pathways of midbrain.", "中脑外侧被盖核群与丘系纤维通道。"),
    "MMid": ("brainstem_cerebellum", True, "Medial Midbrain (PAG & Raphe)", "内侧中脑（导水管周围灰质与中缝核）",
             ["MMid", "PAG", "DR", "raphe"], "Periaqueductal gray (PAG), oculomotor complex, and dorsal raphe.", "包含导水管周围灰质（PAG）、动眼神经核及背侧中缝核。"),
    "VMid": ("brainstem_cerebellum", True, "Ventral Midbrain (SN / VTA / Red Nucleus)", "腹侧中脑（黑质、VTA 与红核）",
             ["VMid", "SN", "SNc", "SNr", "VTA", "RN"], "Substantia nigra (SNc/SNr), ventral tegmental area (VTA), and red nucleus.", "包含黑质（SNc/SNr）、腹侧被盖区（VTA）与红核。"),
    "DPons": ("brainstem_cerebellum", True, "Dorsal Pons (LC & Parabrachial)", "背侧脑桥（含蓝斑核与臂旁核）",
              ["DPons", "LC", "PBN", "pons"], "Dorsal pontine tegmentum including locus coeruleus (LC) and parabrachial nuclei.", "背侧脑桥被盖（含蓝斑核 LC 与臂旁核）。"),
    "LPons": ("brainstem_cerebellum", True, "Lateral Pons", "外侧脑桥",
              ["LPons", "pons"], "Lateral pontine sensory nuclei and cerebellar peduncle interface.", "外侧脑桥感觉核群与小脑脚连接区。"),
    "VPons": ("brainstem_cerebellum", True, "Ventral Pons (Pontine Nuclei)", "腹侧脑桥（脑桥核）",
              ["VPons", "pons", "pontine nuclei"], "Basilar pons relaying cerebral cortical signals to cerebellum.", "腹侧脑桥基底部，负责大脑皮层向小脑的庞大中继投射。"),
    "wmCB": ("brainstem_cerebellum", True, "Cerebellar White Matter", "小脑白质",
             ["wmCB", "cerebellum"], "Arbor vitae white-matter core of the macaque cerebellum.", "小脑髓质白质树干结构。"),
    "DCb": ("brainstem_cerebellum", True, "Deep Cerebellar Nuclei (Dentate / Interposed / Fastigial)", "小脑深部核团（齿状核等）",
            ["DCb", "DN", "FN", "IP", "cerebellar nuclei"], "Dentate, interposed, and fastigial cerebellar output nuclei.", "齿状核、间位核与顶核，小脑向丘脑与脑干的主要输出核团。"),
    "CbCx": ("brainstem_cerebellum", False, "Cerebellar Cortex", "小脑皮层",
             ["CbCx", "cerebellum"], "Foliated macaque cerebellar cortex supporting motor learning and cognition.", "猕猴小脑皮层，参与运动协调、预测与认知调节。"),
    "DMed": ("brainstem_cerebellum", True, "Dorsal Medulla", "背侧延髓",
             ["DMed", "medulla", "NTS"], "Dorsal medullary sensory and autonomic nuclei (vestibular, solitary tract).", "背侧延髓感觉与自主神经核群（含前庭核与孤束核）。"),
    "IMed": ("brainstem_cerebellum", True, "Intermediate Medulla", "中间延髓网状区",
             ["IMed", "medulla"], "Intermediate medullary reticular formation coordinating breathing and swallowing.", "延髓中间网状结构，协调呼吸与吞咽等节律活动。"),
    "VMed": ("brainstem_cerebellum", True, "Ventral Medulla (Inferior Olive & Pyramids)", "腹侧延髓（下橄榄核与锥体）",
             ["VMed", "medulla", "inferior olive"], "Ventral medulla including inferior olivary complex and corticospinal pyramids.", "腹侧延髓结构，包含下橄榄核复合体与锥体束。"),
}

GROUP_PALETTES = {
    "frontal": ["#5d86b2", "#6c97c2", "#5278a2", "#7aa3cc", "#648eb8"],
    "parietal": ["#5fa18f", "#73b29f", "#4f8d7c", "#82bda9", "#69a896"],
    "temporal": ["#c47e62", "#d08e73", "#b26f55", "#d89e84", "#be7a60"],
    "occipital": ["#778bc2", "#8a9dcf", "#6679b0", "#99aad8", "#7083ba"],
    "limbic_basal": ["#4d9786", "#5ea897", "#3f8474", "#70b5a4", "#559f8f"],
    "diencephalon": ["#9274b4", "#a487c4", "#8164a3", "#b196cf", "#8b6ead"],
    "brainstem_cerebellum": ["#b89658", "#c6a569", "#a48449", "#d0b37a", "#b08e51"],
}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_nii_bytes(raw_bytes: bytes):
    data_bytes = gzip.decompress(raw_bytes) if raw_bytes[:2] == b"\x1f\x8b" else raw_bytes
    dims = struct.unpack("<8h", data_bytes[40:56])[1:4]
    datatype = struct.unpack("<h", data_bytes[70:72])[0]
    vox_offset = int(struct.unpack("<f", data_bytes[108:112])[0])
    srow = struct.unpack("<12f", data_bytes[280:328])
    aff = np.eye(4, dtype=np.float64)
    aff[0] = srow[0:4]
    aff[1] = srow[4:8]
    aff[2] = srow[8:12]
    dmap = {2: "<u1", 4: "<i2", 8: "<i4", 16: "<f4", 512: "<u2"}
    arr = np.frombuffer(
        data_bytes,
        dtype=dmap[datatype],
        offset=vox_offset,
        count=int(np.prod(dims)),
    ).reshape(dims, order="F").astype(np.int32)
    return arr, aff


def encode_nii_gz(arr: np.ndarray, affine: np.ndarray, descrip: str) -> bytes:
    max_val = int(arr.max())
    if max_val <= 255 and int(arr.min()) >= 0:
        dt_code, bitpix, np_dt = 2, 8, "<u1"
    else:
        dt_code, bitpix, np_dt = 512, 16, "<u2"
    dims = arr.shape
    hdr = bytearray(352)
    struct.pack_into("<i", hdr, 0, 348)
    struct.pack_into("<8h", hdr, 40, 3, dims[0], dims[1], dims[2], 1, 1, 1, 1)
    struct.pack_into("<h", hdr, 68, 1002)
    struct.pack_into("<2h", hdr, 70, dt_code, bitpix)
    sx = float(np.linalg.norm(affine[:3, 0]))
    sy = float(np.linalg.norm(affine[:3, 1]))
    sz = float(np.linalg.norm(affine[:3, 2]))
    qfac = -1.0 if np.linalg.det(affine[:3, :3]) < 0 else 1.0
    struct.pack_into("<8f", hdr, 76, qfac, sx, sy, sz, 0.0, 0.0, 0.0, 0.0)
    struct.pack_into("<f", hdr, 108, 352.0)
    struct.pack_into("<2f", hdr, 112, 1.0, 0.0)
    hdr[123] = 2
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


def parse_key_table(text: str):
    rows = []
    for line in text.splitlines()[1:]:
        parts = line.strip().split("\t")
        if len(parts) < 3:
            continue
        rows.append((int(parts[0]), parts[1].strip(), parts[2].strip()))
    return rows


def main():
    if not TGZ_PATH.exists():
        raise FileNotFoundError(f"Missing NMT v2.1 archive: {TGZ_PATH}")

    with tarfile.open(TGZ_PATH, "r:gz") as tf:
        c4_arr, c4_aff = load_nii_bytes(
            tf.extractfile("NMT_v2.1_sym/NMT_v2.1_sym_05mm/supplemental_CHARM/CHARM_4_in_NMT_v2.1_sym_05mm.nii.gz").read()
        )
        s3_arr, s3_aff = load_nii_bytes(
            tf.extractfile("NMT_v2.1_sym/NMT_v2.1_sym_05mm/supplemental_SARM/SARM_3_in_NMT_v2.1_sym_05mm.nii.gz").read()
        )
        c4_rows = parse_key_table(
            tf.extractfile("NMT_v2.1_sym/tables_CHARM/CHARM_key_4.txt").read().decode("utf-8")
        )
        s3_rows = parse_key_table(
            tf.extractfile("NMT_v2.1_sym/tables_SARM/SARM_key_3.txt").read().decode("utf-8")
        )

    assert c4_arr.shape == s3_arr.shape
    assert np.allclose(c4_aff, s3_aff), "CHARM and SARM affines must match"
    assert not np.any((c4_arr > 0) & (s3_arr > 0)), "Expected zero overlap between CHARM and SARM"

    combined_raw = c4_arr + s3_arr

    # Crop tightly with a 1-voxel zero margin while updating the affine origin exactly.
    nz = np.argwhere(combined_raw > 0)
    lo = np.maximum(0, nz.min(axis=0) - 1)
    hi = np.minimum(np.array(combined_raw.shape), nz.max(axis=0) + 2)
    cropped = combined_raw[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]]
    affine = c4_aff.copy()
    affine[:3, 3] = (c4_aff @ np.array([lo[0], lo[1], lo[2], 1.0]))[:3]

    present = set(np.unique(cropped).tolist()) - {0}
    out_vol = np.zeros(cropped.shape, dtype=np.uint16)
    labels = []
    next_id = 1
    group_counter = {}

    for source_id, abbr, full_name in [*c4_rows, *s3_rows]:
        if source_id not in present:
            continue
        if abbr.startswith(("CL_", "SL_")):
            side = "left"
            base_abbr = abbr[3:]
            full_clean = full_name[3:]
        elif abbr.startswith(("CR_", "SR_")):
            side = "right"
            base_abbr = abbr[3:]
            full_clean = full_name[3:]
        else:
            raise ValueError(f"Unexpected hemisphere prefix in {abbr}")

        if base_abbr not in MACAQUE_META:
            raise KeyError(f"Missing MACAQUE_META entry for {base_abbr}")

        group, is_deep, name_en, name_zh, extra_aliases, desc_en, desc_zh = MACAQUE_META[base_abbr]
        mask = cropped == source_id
        rid = next_id
        next_id += 1
        out_vol[mask] = rid

        xs, ys, zs = np.where(mask)
        cx = float(xs.mean() * affine[0, 0] + affine[0, 3])
        cy = float(ys.mean() * affine[1, 1] + affine[1, 3])
        cz = float(zs.mean() * affine[2, 2] + affine[2, 3])
        if side == "left":
            assert cx < 0.0, f"Expected left {abbr} cx < 0, got {cx:.2f}"
        else:
            assert cx > 0.0, f"Expected right {abbr} cx > 0, got {cx:.2f}"

        side_en = "Left" if side == "left" else "Right"
        side_zh = "左侧" if side == "left" else "右侧"
        palette = GROUP_PALETTES[group]
        color_idx = group_counter.get(base_abbr)
        if color_idx is None:
            color_idx = sum(1 for k in group_counter if MACAQUE_META[k][0] == group)
            group_counter[base_abbr] = color_idx
        color_hex = palette[color_idx % len(palette)]

        aliases = list(dict.fromkeys([
            base_abbr,
            abbr,
            full_clean.replace("_", " "),
            *extra_aliases,
            name_en,
            name_zh,
        ]))

        labels.append({
            "id": rid,
            "source_id": source_id,
            "source_name": abbr,
            "layer": "atlas",
            "name_en": f"{side_en} {name_en}",
            "name_zh": f"{side_zh}{name_zh}",
            "hemisphere": side,
            "group": group,
            "deep": bool(is_deep),
            "aliases": aliases,
            "pathway_en": desc_en,
            "pathway_zh": desc_zh,
            "related_terms": [group, "Macaque", "NMT v2.1", "CHARM", "SARM", "猕猴"],
            "color": color_hex,
            "mni": [round(cx, 2), round(cy, 2), round(cz, 2)],
        })

    # Verify landmark orientation in NMT v2.1 RAS stereotaxic space
    by_src = {row["source_name"]: row for row in labels}
    assert by_src["CL_area_10"]["mni"][1] > by_src["CL_V1"]["mni"][1] + 40.0, "Frontal pole must be >40 mm anterior to V1"
    assert by_src["CL_M1"]["mni"][2] > by_src["SL_VMed"]["mni"][2] + 20.0, "M1 must be >20 mm superior to ventral medulla"
    assert by_src["CL_V1"]["mni"][0] < 0 and by_src["CR_V1"]["mni"][0] > 0, "Left/Right V1 must straddle midline"

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    nii_bytes = encode_nii_gz(out_vol, affine, "NMT v2.1 sym CHARM4+SARM3 (0.5 mm, EBZ RAS mm)")
    (OUT_DIR / "atlas.nii.gz").write_bytes(nii_bytes)

    manifest = {
        "schema_version": 1,
        "id": "macaque-nmt2",
        "species": "macaque",
        "anatomy_only": True,
        "tissue": "gray-matter",
        "name": f"猕猴 NMT v2.1 · CHARM+SARM ({len(labels)}区)",
        "name_en": f"Macaque NMT v2.1 · CHARM+SARM ({len(labels)} Regions)",
        "version": "NMT v2.1 · 0.5 mm · CHARM L4 + SARM L3",
        "space": "NMTv2.1-EBZ",
        "space_label_zh": "NMT v2.1 立体定位 mm (耳杆零点 EBZ)",
        "space_label_en": "NMT v2.1 Stereotaxic mm (Ear Bar Zero)",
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

    sources_md = """# Rhesus Macaque NMT v2.1 Symmetric (CHARM Level 4 + SARM Level 3)

## Upstream Official Source
- **NIMH Macaque Template v2.1 Symmetric (`NMT_v2.1_sym.tgz`, 0.5 mm isotropic)**:
  `https://afni.nimh.nih.gov/pub/dist/atlases/macaque/nmt/NMT_v2.1_sym.tgz`
- **Cortical Parcellation**: `CHARM_4_in_NMT_v2.1_sym_05mm.nii.gz` (108 bilateral cortical parcels)
- **Subcortical & Brainstem/Cerebellar Parcellation**: `SARM_3_in_NMT_v2.1_sym_05mm.nii.gz` (68 bilateral parcels)

## Coordinate Space
- Canonical RAS+ NIfTI (`0.5 mm` isotropic) in the **NMT v2.1 Horsley–Clarke stereotaxic space** measured in millimetres from **Ear Bar Zero (EBZ)**:
  - `+X` = Right (mm)
  - `+Y` = Anterior from EBZ (mm)
  - `+Z` = Superior / Dorsal from EBZ (mm)

## Primary Citations
- Jung, B., Taylor, P. A., Seidlitz, J., Sponheim, C., Perkins, P., Ungerleider, L. G., Glen, D., & Messinger, A. (2021). *A comprehensive macaque fMRI pipeline and hierarchical atlas.* NeuroImage, 235, 117997. https://doi.org/10.1016/j.neuroimage.2021.117997
- Hartig, R., Glen, D., Jung, B., Logothetis, N. K., Paxinos, G., Garza-Villarreal, E. A., Messinger, A., & Evrard, H. C. (2021). *The Subcortical Atlas of the Rhesus Macaque (SARM) for neuroimaging.* NeuroImage, 235, 117996. https://doi.org/10.1016/j.neuroimage.2021.117996
"""
    (OUT_DIR / "SOURCES.md").write_text(sources_md, encoding="utf-8")

    license_txt = """NIMH Macaque Template (NMT v2.1), CHARM & SARM Atlases
Produced by the National Institute of Mental Health (NIH / NIMH) and collaborating institutions.
Publicly distributed for open scientific research with citation attribution:
https://afni.nimh.nih.gov/pub/dist/atlases/macaque/nmt/README.md
Citations: Jung et al., NeuroImage 235:117997 (2021); Hartig et al., NeuroImage 235:117996 (2021).
"""
    (OUT_DIR / "LICENSE.txt").write_text(license_txt, encoding="utf-8")

    print(f"Built Macaque NMT v2.1 atlas: {len(labels)} regions, shape={out_vol.shape}, atlas.nii.gz = {len(nii_bytes)/1024:.1f} KiB")
    for sample in ["CL_area_10", "CL_rostral_dlPFC", "CL_M1", "CL_V1", "SL_HF", "SL_pAmy", "SL_Str", "SL_PThal", "SL_CbCx"]:
        row = by_src[sample]
        print(f"  {sample:18s} ({row['name_zh']}): NMT EBZ = {row['mni']}")


if __name__ == "__main__":
    main()
