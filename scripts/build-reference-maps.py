"""Build precomputed Neuromaps (PET receptors, microstructure, metabolism, MEG, gradients)
and ENIGMA Toolbox (case-control disorder Cohen's d) reference map assets for 3D_brain.

Outputs:
  - public/multimodal/reference-maps-catalog.json
  - public/multimodal/maps/<atlasId>.json
  - public/multimodal/LICENSES.txt
"""
from __future__ import annotations

import hashlib
import json
import os
import re
from pathlib import Path
from typing import Any

import nibabel as nib
import numpy as np
import pandas as pd
from scipy.ndimage import map_coordinates
from scipy.spatial import cKDTree

import neuromaps.datasets as nd
import neuromaps.transforms as nt

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
OUT_DIR = PUBLIC / "multimodal"
MAPS_DIR = OUT_DIR / "maps"
NEUROMAPS_CACHE = ROOT / ".cache" / "neuromaps-data"
ENIGMA_ROOT = Path(
    r"D:\Anaconda\envs\DiversityMaping\Lib\site-packages\enigmatoolbox-2.0.3-py3.11.egg\enigmatoolbox\datasets"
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

# 36 flagship zero-duplicate neuromaps annotations across 5 categories
NEUROMAPS_SPECS: list[dict[str, Any]] = [
    # 1. Neurotransmitter Receptors & Transporters (20 PET maps, native MNI152)
    {"id": "pet_5ht1a", "category": "receptors", "source": "beliveau2017", "desc": "cumi101", "space": "MNI152", "res": "1mm",
     "nameZh": "5-HT1a 血清素受体", "nameEn": "5-HT1a Serotonin Receptor", "tracer": "[11C]CUMI-101 · PET", "unit": "Bmax (pmol/mL)",
     "scale": "sequential", "citation": "Beliveau et al. (2017) J Neurosci", "doi": "10.1523/JNEUROSCI.2830-16.2016",
     "noteZh": "高表达于海马、中缝核与前扣带皮层，参与情绪调节与抗抑郁机制。", "noteEn": "Enriched in hippocampus, raphe nuclei, and anterior cingulate; regulates mood and anxiety."},
    {"id": "pet_5ht1b", "category": "receptors", "source": "beliveau2017", "desc": "az10419369", "space": "MNI152", "res": "1mm",
     "nameZh": "5-HT1b 血清素受体", "nameEn": "5-HT1b Serotonin Receptor", "tracer": "[11C]AZ10419369 · PET", "unit": "Bmax (pmol/mL)",
     "scale": "sequential", "citation": "Beliveau et al. (2017) J Neurosci", "doi": "10.1523/JNEUROSCI.2830-16.2016",
     "noteZh": "广泛分布于枕叶视皮层与基底节，调节突触前递质释放。", "noteEn": "Dense in occipital visual cortex and basal ganglia; modulates presynaptic transmitter release."},
    {"id": "pet_5ht2a", "category": "receptors", "source": "beliveau2017", "desc": "cimbi36", "space": "MNI152", "res": "1mm",
     "nameZh": "5-HT2a 血清素受体", "nameEn": "5-HT2a Serotonin Receptor", "tracer": "[11C]Cimbi-36 · PET", "unit": "Bmax (pmol/mL)",
     "scale": "sequential", "citation": "Beliveau et al. (2017) J Neurosci", "doi": "10.1523/JNEUROSCI.2830-16.2016",
     "noteZh": "富集于高级联合皮层，是认知灵活性与经典致幻剂/非典型抗精神病药核心靶点。", "noteEn": "Enriched in transmodal association cortex; key target of atypical antipsychotics and psychedelics."},
    {"id": "pet_5ht4", "category": "receptors", "source": "beliveau2017", "desc": "sb207145", "space": "MNI152", "res": "1mm",
     "nameZh": "5-HT4 血清素受体", "nameEn": "5-HT4 Serotonin Receptor", "tracer": "[11C]SB207145 · PET", "unit": "Bmax (pmol/mL)",
     "scale": "sequential", "citation": "Beliveau et al. (2017) J Neurosci", "doi": "10.1523/JNEUROSCI.2830-16.2016",
     "noteZh": "高度集中于纹状体与海马，参与记忆巩固与情绪加工。", "noteEn": "Concentrated in striatum and hippocampus; involved in memory consolidation and affect."},
    {"id": "pet_5ht6", "category": "receptors", "source": "radnakrishnan2018", "desc": "gsk215083", "space": "MNI152", "res": "1mm",
     "nameZh": "5-HT6 血清素受体", "nameEn": "5-HT6 Serotonin Receptor", "tracer": "[11C]GSK215083 · PET", "unit": "BPnd",
     "scale": "sequential", "citation": "Radhakrishnan et al. (2018) J Nucl Med", "doi": "10.2967/jnumed.117.204107",
     "noteZh": "主要表达于纹状体与部分额顶皮层，与学习记忆及认知增强研究相关。", "noteEn": "Predominantly expressed in striatum and frontoparietal cortex; studied in cognitive enhancement."},
    {"id": "pet_5htt", "category": "receptors", "source": "beliveau2017", "desc": "dasb", "space": "MNI152", "res": "1mm",
     "nameZh": "5-HTT 血清素转运体", "nameEn": "5-HTT Serotonin Transporter", "tracer": "[11C]DASB · PET", "unit": "Bmax (pmol/mL)",
     "scale": "sequential", "citation": "Beliveau et al. (2017) J Neurosci", "doi": "10.1523/JNEUROSCI.2830-16.2016",
     "noteZh": "SSRI 类抗抑郁药核心作用靶点，在中缝核、丘脑与纹状体高度富集。", "noteEn": "Primary target of SSRI antidepressants; dense in raphe, thalamus, and striatum."},
    {"id": "pet_d1", "category": "receptors", "source": "kaller2017", "desc": "sch23390", "space": "MNI152", "res": "3mm",
     "nameZh": "D1 多巴胺受体", "nameEn": "D1 Dopamine Receptor", "tracer": "[11C]SCH23390 · PET", "unit": "BPnd",
     "scale": "sequential", "citation": "Kaller et al. (2017) Hum Brain Mapp", "doi": "10.1002/hbm.23670",
     "noteZh": "纹状体与前额叶核心多巴胺受体，驱动工作记忆维持与动机行为。", "noteEn": "Key striatal and prefrontal dopamine receptor supporting working memory and motivation."},
    {"id": "pet_d2", "category": "receptors", "source": "jaworska2020", "desc": "fallypride", "space": "MNI152", "res": "1mm",
     "nameZh": "D2/D3 多巴胺受体", "nameEn": "D2/D3 Dopamine Receptor", "tracer": "[18F]Fallypride · PET", "unit": "BPnd",
     "scale": "sequential", "citation": "Jaworska et al. (2020) Neuropsychopharmacology", "doi": "10.1038/s41386-020-0623-z",
     "noteZh": "同时覆盖纹状体与皮层外 D2/D3 受体，与奖赏学习及抗精神病药效密切相关。", "noteEn": "Captures both striatal and extrastriatal D2/D3 binding; central to reward learning and psychosis."},
    {"id": "pet_dat", "category": "receptors", "source": "dukart2018", "desc": "fpcit", "space": "MNI152", "res": "3mm",
     "nameZh": "DAT 多巴胺转运体", "nameEn": "DAT Dopamine Transporter", "tracer": "[123I]FP-CIT · SPECT", "unit": "SUVr",
     "scale": "sequential", "citation": "Dukart et al. (2018) Sci Rep", "doi": "10.1038/s41598-018-22444-0",
     "noteZh": "高度特异集中于尾状核与壳核，是帕金森病多巴胺能通路受损的经典影像标志。", "noteEn": "Highly localized to caudate and putamen; classic clinical imaging marker of nigrostriatal integrity."},
    {"id": "pet_gabaa", "category": "receptors", "source": "norgaard2021", "desc": "flumazenil", "space": "MNI152", "res": "1mm",
     "nameZh": "GABAa 抑制性受体", "nameEn": "GABAa Receptor", "tracer": "[11C]Flumazenil · PET", "unit": "Bmax (pmol/mL)",
     "scale": "sequential", "citation": "Norgaard et al. (2021) NeuroImage", "doi": "10.1016/j.neuroimage.2021.117878",
     "noteZh": "中枢主要快速抑制性受体，广泛分布于新皮层尤其视觉与联合皮层。", "noteEn": "Primary fast inhibitory receptor across neocortex, peaking in occipital and association areas."},
    {"id": "pet_mglur5", "category": "receptors", "source": "smart2019", "desc": "abp688", "space": "MNI152", "res": "1mm",
     "nameZh": "mGluR5 代谢型谷氨酸受体", "nameEn": "mGluR5 Glutamate Receptor", "tracer": "[11C]ABP688 · PET", "unit": "BPnd",
     "scale": "sequential", "citation": "Smart et al. (2019) NeuroImage", "doi": "10.1016/j.neuroimage.2019.01.031",
     "noteZh": "广泛分布于前额叶、岛叶、扣带回与纹状体，调控突触可塑性。", "noteEn": "Dense in prefrontal, insular, cingulate, and striatal regions; regulates synaptic plasticity."},
    {"id": "pet_m1", "category": "receptors", "source": "naganawa2020", "desc": "lsn3172176", "space": "MNI152", "res": "1mm",
     "nameZh": "M1 毒蕈碱型乙酰胆碱受体", "nameEn": "M1 Muscarinic ACh Receptor", "tracer": "[11C]LSN3172176 · PET", "unit": "BPnd",
     "scale": "sequential", "citation": "Naganawa et al. (2020) J Nucl Med", "doi": "10.2967/jnumed.120.244970",
     "noteZh": "在新皮层、纹状体与海马高表达，支撑注意觉醒与情景记忆。", "noteEn": "High across neocortex, striatum, and hippocampus; supports attention and episodic memory."},
    {"id": "pet_vacht", "category": "receptors", "source": "aghourian2017", "desc": "feobv", "space": "MNI152", "res": "1mm",
     "nameZh": "VAChT 囊泡乙酰胆碱转运体", "nameEn": "VAChT Cholinergic Transporter", "tracer": "[18F]FEOBV · PET", "unit": "SUVr",
     "scale": "sequential", "citation": "Aghourian et al. (2017) Mol Psychiatry", "doi": "10.1038/mp.2017.183",
     "noteZh": "标记胆碱能神经末梢密度，在纹状体与基底前脑投射区尤为显著。", "noteEn": "Indexes presynaptic cholinergic terminal density, strongest in striatum and basal forebrain targets."},
    {"id": "pet_a4b2", "category": "receptors", "source": "hillmer2016", "desc": "flubatine", "space": "MNI152", "res": "1mm",
     "nameZh": "α4β2 烟碱型乙酰胆碱受体", "nameEn": "α4β2 Nicotinic ACh Receptor", "tracer": "[18F]Flubatine · PET", "unit": "Vt",
     "scale": "sequential", "citation": "Hillmer et al. (2016) J Nucl Med", "doi": "10.2967/jnumed.115.166959",
     "noteZh": "在丘脑高度富集，调控警觉、感觉门控与尼古丁成瘾环路。", "noteEn": "Strongly enriched in thalamus; modulates arousal, sensory gating, and nicotine circuitry."},
    {"id": "pet_nat", "category": "receptors", "source": "ding2010", "desc": "mrb", "space": "MNI152", "res": "1mm",
     "nameZh": "NAT 去甲肾上腺素转运体", "nameEn": "NAT Norepinephrine Transporter", "tracer": "[11C]MRB · PET", "unit": "BPnd",
     "scale": "sequential", "citation": "Ding et al. (2010) Synapse", "doi": "10.1002/syn.20732",
     "noteZh": "集中于蓝斑投射的丘脑、脑干与感觉运动区，参与应激与唤醒调节。", "noteEn": "Highest in thalamus, brainstem, and sensorimotor cortex; linked to arousal and stress response."},
    {"id": "pet_mor", "category": "receptors", "source": "turtonen2020", "desc": "carfentanil", "space": "MNI152", "res": "1mm",
     "nameZh": "MOR μ-阿片受体", "nameEn": "MOR μ-Opioid Receptor", "tracer": "[11C]Carfentanil · PET", "unit": "BPnd",
     "scale": "sequential", "citation": "Turtonen et al. (2020) Eur J Nucl Med Mol Imaging", "doi": "10.1007/s00259-020-04833-2",
     "noteZh": "高表达于丘脑、伏隔核、杏仁核与前扣带回，主导镇痛与社会奖赏。", "noteEn": "Dense in thalamus, nucleus accumbens, amygdala, and ACC; mediates analgesia and social reward."},
    {"id": "pet_kor", "category": "receptors", "source": "vijay2018", "desc": "ly2795050", "space": "MNI152", "res": "2mm",
     "nameZh": "KOR κ-阿片受体", "nameEn": "KOR κ-Opioid Receptor", "tracer": "[11C]LY2795050 · PET", "unit": "Vt",
     "scale": "sequential", "citation": "Vijay et al. (2018) NeuroImage", "doi": "10.1016/j.neuroimage.2018.01.028",
     "noteZh": "富集于岛叶、杏仁核、腹侧纹状体与前扣带，与应激与厌恶情绪相关。", "noteEn": "Enriched in insula, amygdala, ventral striatum, and cingulate; linked to stress and aversion."},
    {"id": "pet_cb1", "category": "receptors", "source": "laurikainen2018", "desc": "fmpepd2", "space": "MNI152", "res": "1mm",
     "nameZh": "CB1 大麻素受体", "nameEn": "CB1 Cannabinoid Receptor", "tracer": "[18F]FMPEP-d2 · PET", "unit": "Vt",
     "scale": "sequential", "citation": "Laurikainen et al. (2018) NeuroImage", "doi": "10.1016/j.neuroimage.2018.10.013",
     "noteZh": "广泛高表达于大脑皮层、海马与纹状体，通过逆向信号调节突触传递。", "noteEn": "Broadly abundant across cortex, hippocampus, and striatum; mediates retrograde synaptic signaling."},
    {"id": "pet_h3", "category": "receptors", "source": "gallezot2017", "desc": "gsk189254", "space": "MNI152", "res": "1mm",
     "nameZh": "H3 组胺受体", "nameEn": "H3 Histamine Receptor", "tracer": "[11C]GSK189254 · PET", "unit": "Vt",
     "scale": "sequential", "citation": "Gallezot et al. (2017) J Cereb Blood Flow Metab", "doi": "10.1177/0271678X16641126",
     "noteZh": "高表达于纹状体与前扣带皮层，参与睡眠-觉醒周期与多种递质调控。", "noteEn": "Enriched in striatum and cingulate cortex; modulates sleep-wake cycles and neurotransmitter release."},
    {"id": "pet_sv2a", "category": "receptors", "source": "finnema2016", "desc": "ucbj", "space": "MNI152", "res": "1mm",
     "nameZh": "SV2A 突触囊泡密度", "nameEn": "SV2A Synaptic Density", "tracer": "[11C]UCB-J · PET", "unit": "BPnd",
     "scale": "sequential", "citation": "Finnema et al. (2016) Sci Transl Med", "doi": "10.1126/scitranslmed.aaf6667",
     "noteZh": "活体反映全脑灰质突触密度，广泛用于神经退行性疾病与发育研究。", "noteEn": "In-vivo index of gray-matter synaptic density widely used in neurodegeneration research."},

    # 2. Microstructure (2 cortical fsLR 32k maps)
    {"id": "micro_myelin", "category": "microstructure", "source": "hcps1200", "desc": "myelinmap", "space": "fsLR", "den": "32k",
     "nameZh": "T1w/T2w 皮层髓鞘图", "nameEn": "Cortical Myelin (T1w/T2w)", "tracer": "HCP-S1200 · MRI", "unit": "T1w/T2w ratio",
     "scale": "sequential", "corticalOnly": True, "citation": "Glasser & Van Essen (2011) J Neurosci", "doi": "10.1523/JNEUROSCI.2180-11.2011",
     "noteZh": "初级感觉运动与视觉皮层髓鞘化最高，联合皮层较低（仅覆盖大脑皮层）。", "noteEn": "Peaks in primary sensorimotor, auditory, and visual cortex; lowest in transmodal cortex (cortical-only)."},
    {"id": "micro_thickness", "category": "microstructure", "source": "hcps1200", "desc": "thickness", "space": "fsLR", "den": "32k",
     "nameZh": "正常成人皮层厚度", "nameEn": "Cortical Thickness (HCP)", "tracer": "HCP-S1200 · MRI", "unit": "mm",
     "scale": "sequential", "corticalOnly": True, "citation": "Van Essen et al. (2013) NeuroImage", "doi": "10.1016/j.neuroimage.2013.05.041",
     "noteZh": "岛叶、颞极与前额叶皮层较厚，初级视皮层最薄（仅覆盖大脑皮层）。", "noteEn": "Thickest in insula, temporal pole, and frontal association cortex; thinnest in primary visual cortex."},

    # 3. Metabolism & Perfusion (4 maps)
    {"id": "metab_asl_cbf", "category": "metabolism", "source": "satterthwaite2014", "desc": "meancbf", "space": "MNI152", "res": "1mm",
     "nameZh": "脑血流量 ASL-CBF", "nameEn": "Cerebral Blood Flow (ASL-CBF)", "tracer": "PNC · ASL MRI", "unit": "mL/100g/min",
     "scale": "sequential", "citation": "Satterthwaite et al. (2014) PNAS", "doi": "10.1073/pnas.1400178111",
     "noteZh": "大样本动脉自旋标记脑灌注图，后扣带、楔前叶与枕叶血流最旺盛。", "noteEn": "Large-cohort ASL perfusion map showing peak blood flow in posterior cingulate and precuneus."},
    {"id": "metab_cmrglc", "category": "metabolism", "source": "raichle", "desc": "cmrglc", "space": "fsLR", "den": "164k",
     "nameZh": "皮层葡萄糖代谢 CMRGlu", "nameEn": "Glucose Metabolism (CMRGlu)", "tracer": "[18F]FDG · PET", "unit": "Relative CMRGlu",
     "scale": "sequential", "corticalOnly": True, "citation": "Vaishnavi et al. (2010) PNAS", "doi": "10.1073/pnas.1010459107",
     "noteZh": "默认网络核心与顶枕皮层静息态葡萄糖消耗最高（仅覆盖大脑皮层）。", "noteEn": "Resting-state glucose consumption peaks in default-mode and parieto-occipital cortices."},
    {"id": "metab_cmro2", "category": "metabolism", "source": "raichle", "desc": "cmr02", "space": "fsLR", "den": "164k",
     "nameZh": "皮层氧代谢率 CMRO2", "nameEn": "Oxygen Metabolism (CMRO2)", "tracer": "[15O]O2 · PET", "unit": "Relative CMRO2",
     "scale": "sequential", "corticalOnly": True, "citation": "Vaishnavi et al. (2010) PNAS", "doi": "10.1073/pnas.1010459107",
     "noteZh": "反映皮层氧化磷酸化耗氧水平，在视觉与后扣带皮层尤为突出。", "noteEn": "Reflects cortical oxidative metabolism, peaking in visual and posterior cingulate regions."},
    {"id": "metab_cbv", "category": "metabolism", "source": "raichle", "desc": "cbv", "space": "fsLR", "den": "164k",
     "nameZh": "皮层脑血容量 CBV", "nameEn": "Cerebral Blood Volume (CBV)", "tracer": "[15O]CO · PET", "unit": "Relative CBV",
     "scale": "sequential", "corticalOnly": True, "citation": "Vaishnavi et al. (2010) PNAS", "doi": "10.1073/pnas.1010459107",
     "noteZh": "刻画皮层微血管血容量分布（仅覆盖大脑皮层）。", "noteEn": "Cortical microvascular blood volume distribution derived from 15O-CO PET."},

    # 4. Electrophysiology — MEG (7 fsLR 4k maps)
    {"id": "meg_delta", "category": "electrophysiology", "source": "hcps1200", "desc": "megdelta", "space": "fsLR", "den": "4k",
     "nameZh": "MEG Delta 频段功率 (2–4 Hz)", "nameEn": "MEG Delta Power (2–4 Hz)", "tracer": "HCP-S1200 · MEG", "unit": "Relative power",
     "scale": "sequential", "corticalOnly": True, "citation": "Shafiei et al. (2022) PLoS Biol", "doi": "10.1371/journal.pbio.3001735",
     "noteZh": "低频 Delta 节律主要富集于前额叶与内侧联合皮层。", "noteEn": "Slow delta power concentrates in prefrontal and medial association cortex."},
    {"id": "meg_theta", "category": "electrophysiology", "source": "hcps1200", "desc": "megtheta", "space": "fsLR", "den": "4k",
     "nameZh": "MEG Theta 频段功率 (5–7 Hz)", "nameEn": "MEG Theta Power (5–7 Hz)", "tracer": "HCP-S1200 · MEG", "unit": "Relative power",
     "scale": "sequential", "corticalOnly": True, "citation": "Shafiei et al. (2022) PLoS Biol", "doi": "10.1371/journal.pbio.3001735",
     "noteZh": "Theta 节律在前额叶与颞叶内侧/扣带区相对占优。", "noteEn": "Theta power is prominent in medial frontal, cingulate, and temporal regions."},
    {"id": "meg_alpha", "category": "electrophysiology", "source": "hcps1200", "desc": "megalpha", "space": "fsLR", "den": "4k",
     "nameZh": "MEG Alpha 频段功率 (8–12 Hz)", "nameEn": "MEG Alpha Power (8–12 Hz)", "tracer": "HCP-S1200 · MEG", "unit": "Relative power",
     "scale": "sequential", "corticalOnly": True, "citation": "Shafiei et al. (2022) PLoS Biol", "doi": "10.1371/journal.pbio.3001735",
     "noteZh": "经典枕顶后部优势节律，静息态视觉皮层与楔前叶功率最强。", "noteEn": "Classic posterior-dominant rhythm peaking over occipital and parietal cortex."},
    {"id": "meg_beta", "category": "electrophysiology", "source": "hcps1200", "desc": "megbeta", "space": "fsLR", "den": "4k",
     "nameZh": "MEG Beta 频段功率 (15–29 Hz)", "nameEn": "MEG Beta Power (15–29 Hz)", "tracer": "HCP-S1200 · MEG", "unit": "Relative power",
     "scale": "sequential", "corticalOnly": True, "citation": "Shafiei et al. (2022) PLoS Biol", "doi": "10.1371/journal.pbio.3001735",
     "noteZh": "感觉运动皮层（中央前后回）Beta 节律最为突出。", "noteEn": "Strongly concentrated over sensorimotor (precentral and postcentral) cortex."},
    {"id": "meg_gamma1", "category": "electrophysiology", "source": "hcps1200", "desc": "meggamma1", "space": "fsLR", "den": "4k",
     "nameZh": "MEG 低 Gamma 功率 (30–59 Hz)", "nameEn": "MEG Low-Gamma Power (30–59 Hz)", "tracer": "HCP-S1200 · MEG", "unit": "Relative power",
     "scale": "sequential", "corticalOnly": True, "citation": "Shafiei et al. (2022) PLoS Biol", "doi": "10.1371/journal.pbio.3001735",
     "noteZh": "反映局部皮层快频兴奋-抑制微环路活动。", "noteEn": "Reflects fast local cortical excitation-inhibition circuit dynamics."},
    {"id": "meg_gamma2", "category": "electrophysiology", "source": "hcps1200", "desc": "meggamma2", "space": "fsLR", "den": "4k",
     "nameZh": "MEG 高 Gamma 功率 (60–90 Hz)", "nameEn": "MEG High-Gamma Power (60–90 Hz)", "tracer": "HCP-S1200 · MEG", "unit": "Relative power",
     "scale": "sequential", "corticalOnly": True, "citation": "Shafiei et al. (2022) PLoS Biol", "doi": "10.1371/journal.pbio.3001735",
     "noteZh": "高频皮层功率分布，与局部群体神经元发放高度相关。", "noteEn": "High-frequency power distribution closely coupled to local neural population activity."},
    {"id": "meg_timescale", "category": "electrophysiology", "source": "hcps1200", "desc": "megtimescale", "space": "fsLR", "den": "4k",
     "nameZh": "内在神经时间尺度 (MEG Timescale)", "nameEn": "Intrinsic Neural Timescale (MEG)", "tracer": "HCP-S1200 · MEG", "unit": "ms / tau",
     "scale": "sequential", "corticalOnly": True, "citation": "Shafiei et al. (2022) PLoS Biol", "doi": "10.1371/journal.pbio.3001735",
     "noteZh": "感觉区时间窗口短、反应快；前额叶与联合皮层时间窗口长、整合历史信息。", "noteEn": "Short timescales in sensory areas vs. longer integration windows in transmodal cortex."},

    # 5. Functional Organization, Hierarchy & Evolution (7 maps)
    {"id": "org_sa_axis", "category": "organization", "source": "sydnor2021", "desc": "SAaxis", "space": "fsLR", "den": "32k",
     "nameZh": "感觉运动–联合皮层主轴 (S-A Axis)", "nameEn": "Sensorimotor–Association (S-A) Axis", "tracer": "Multimodal · Sydnor 2021", "unit": "Axis rank",
     "scale": "diverging", "corticalOnly": True, "citation": "Sydnor et al. (2021) Neuron", "doi": "10.1016/j.neuron.2021.06.016",
     "noteZh": "人脑皮层从初级感觉运动区到高级联合皮层的综合层级主轴。", "noteEn": "Composite cortical hierarchy axis spanning primary sensorimotor to transmodal association cortex."},
    {"id": "org_fc_grad1", "category": "organization", "source": "margulies2016", "desc": "fcgradient01", "space": "fsLR", "den": "32k",
     "nameZh": "功能连接第一主梯度 (FC Gradient 1)", "nameEn": "Principal Functional Gradient (G1)", "tracer": "HCP · rs-fMRI", "unit": "Gradient score",
     "scale": "diverging", "corticalOnly": True, "citation": "Margulies et al. (2016) PNAS", "doi": "10.1073/pnas.1608282113",
     "noteZh": "区分初级感觉运动皮层（负端）与默认模式网络（正端）的经典主梯度。", "noteEn": "Principal macroscale functional gradient separating unimodal sensory from default-mode cortex."},
    {"id": "org_fc_grad2", "category": "organization", "source": "margulies2016", "desc": "fcgradient02", "space": "fsLR", "den": "32k",
     "nameZh": "功能连接第二梯度 (FC Gradient 2)", "nameEn": "Second Functional Gradient (G2)", "tracer": "HCP · rs-fMRI", "unit": "Gradient score",
     "scale": "diverging", "corticalOnly": True, "citation": "Margulies et al. (2016) PNAS", "doi": "10.1073/pnas.1608282113",
     "noteZh": "区分视觉皮层与躯体运动/听觉皮层的第二大功能连接轴。", "noteEn": "Second functional gradient dissociating visual cortex from somatomotor and auditory cortex."},
    {"id": "org_neurosynth_pc1", "category": "organization", "source": "neurosynth", "desc": "cogpc1", "space": "MNI152", "res": "2mm",
     "nameZh": "Neurosynth 认知第一主成分", "nameEn": "Neurosynth Cognitive PC1", "tracer": "Neurosynth · Meta-analysis", "unit": "PC1 score",
     "scale": "diverging", "citation": "Yarkoni et al. (2011) Nat Methods", "doi": "10.1038/nmeth.1635",
     "noteZh": "汇总上万项任务态 fMRI 文献提取的首要认知功能分化主轴。", "noteEn": "First principal component across task fMRI meta-analytic functional terms."},
    {"id": "org_gene_pc1", "category": "organization", "source": "abagen", "desc": "genepc1", "space": "fsaverage", "den": "10k",
     "nameZh": "全脑基因表达第一主成分 (Gene PC1)", "nameEn": "Transcriptomic PC1 (AHBA)", "tracer": "AHBA · abagen", "unit": "PC1 score",
     "scale": "diverging", "corticalOnly": True, "citation": "Burt et al. (2018) Nat Neurosci / Markello (2021)", "doi": "10.1038/s41593-018-0195-0",
     "noteZh": "人脑皮层转录组变异的第一主轴，与髓鞘及功能层级高度共变。", "noteEn": "Dominant axis of cortical gene expression strongly aligned with myelin and hierarchy."},
    {"id": "org_evoexp", "category": "organization", "source": "hill2010", "desc": "evoexp", "space": "fsLR", "den": "164k",
     "nameZh": "人-猕猴进化皮层扩张图（右半球）", "nameEn": "Evolutionary Expansion (Right Hemi)", "tracer": "Human vs Macaque · Hill 2010", "unit": "Expansion ratio",
     "scale": "sequential", "corticalOnly": True, "citation": "Hill et al. (2010) PNAS", "doi": "10.1073/pnas.1001229107",
     "noteZh": "Hill 2010 原图谱仅覆盖右半球皮层，显示相对猕猴扩张最显著的前额/顶下/颞外侧联合皮层。", "noteEn": "Hill 2010 right-hemisphere-only map showing lateral prefrontal, parietal, and temporal expansion."},
    {"id": "org_devexp", "category": "organization", "source": "hill2010", "desc": "devexp", "space": "fsLR", "den": "164k",
     "nameZh": "产后发育皮层扩张图（右半球）", "nameEn": "Postnatal Expansion (Right Hemi)", "tracer": "Infant to Adult · Hill 2010", "unit": "Expansion ratio",
     "scale": "sequential", "corticalOnly": True, "citation": "Hill et al. (2010) PNAS", "doi": "10.1073/pnas.1001229107",
     "noteZh": "Hill 2010 原图谱仅覆盖右半球皮层，展示婴儿至成人阶段扩张最快的高级联合皮层。", "noteEn": "Hill 2010 right-hemisphere-only map of postnatal surface expansion from infancy to adulthood."},
]

# 18 ENIGMA Toolbox Disorder Case-Control Cohen's d maps (native Desikan-Killiany 68 cortex + 14 subcortex)
ENIGMA_SPECS: list[dict[str, Any]] = [
    {"id": "enigma_scz_ct", "disorder": "schizophrenia", "metric": "CortThick", "csv": "scz_case-controls_CortThick.csv",
     "nameZh": "精神分裂症 SCZ · 皮层厚度", "nameEn": "Schizophrenia (SCZ) · Cortical Thickness",
     "citation": "van Erp et al. (2018) Biol Psychiatry (ENIGMA)", "doi": "10.1016/j.biopsych.2018.04.023",
     "noteZh": "ENIGMA 大样本病例对照效应量（Cohen's d）：负值表示患者皮层变薄，集中于额颞与岛叶。", "noteEn": "ENIGMA case-control Cohen's d: negative values indicate cortical thinning in patients (frontal, temporal, insula)."},
    {"id": "enigma_scz_sv", "disorder": "schizophrenia", "metric": "SubVol", "csv": "scz_case-controls_SubVol.csv",
     "nameZh": "精神分裂症 SCZ · 皮层下体积", "nameEn": "Schizophrenia (SCZ) · Subcortical Volume",
     "citation": "van Erp et al. (2016) Mol Psychiatry (ENIGMA)", "doi": "10.1038/mp.2015.63",
     "noteZh": "海马、杏仁核、丘脑体积显著缩小（负 d），苍白球略增大（正 d）。", "noteEn": "Smaller hippocampus, amygdala, and thalamus (negative d) with larger pallidum (positive d)."},
    {"id": "enigma_mdd_ct", "disorder": "depression", "metric": "CortThick", "csv": "mddadult_case-controls_CortThick.csv",
     "nameZh": "重度抑郁症 MDD · 成人皮层厚度", "nameEn": "Major Depression (MDD Adult) · Cortical Thickness",
     "citation": "Schmaal et al. (2017) Mol Psychiatry (ENIGMA)", "doi": "10.1038/mp.2016.60",
     "noteZh": "成人重度抑郁症在眶额叶、前扣带与岛叶呈现皮层变薄趋势。", "noteEn": "Adult MDD shows cortical thinning in orbitofrontal, anterior cingulate, and insular cortices."},
    {"id": "enigma_mdd_sv", "disorder": "depression", "metric": "SubVol", "csv": "mdd_case-controls_SubVol.csv",
     "nameZh": "重度抑郁症 MDD · 皮层下体积", "nameEn": "Major Depression (MDD) · Subcortical Volume",
     "citation": "Schmaal et al. (2016) Mol Psychiatry (ENIGMA)", "doi": "10.1038/mp.2015.69",
     "noteZh": "双侧海马体积在重度抑郁症患者中呈最稳健的缩小效应。", "noteEn": "Bilateral hippocampus shows the most robust subcortical volume reduction in MDD."},
    {"id": "enigma_bd_ct", "disorder": "bipolar", "metric": "CortThick", "csv": "bd_case-controls_CortThick_adult.csv",
     "nameZh": "双相障碍 BD · 成人皮层厚度", "nameEn": "Bipolar Disorder (BD Adult) · Cortical Thickness",
     "citation": "Hibar et al. (2018) Mol Psychiatry (ENIGMA)", "doi": "10.1038/mp.2017.73",
     "noteZh": "双相障碍患者额下回、梭状回与吻侧额中回皮层显著变薄。", "noteEn": "Widespread frontal, fusiform, and temporal cortical thinning in adult bipolar disorder."},
    {"id": "enigma_bd_sv", "disorder": "bipolar", "metric": "SubVol", "csv": "bd_case-controls_SubVol_typeI.csv",
     "nameZh": "双相障碍 BD-I · 皮层下体积", "nameEn": "Bipolar Disorder (Type I) · Subcortical Volume",
     "citation": "Hibar et al. (2016) Mol Psychiatry (ENIGMA)", "doi": "10.1038/mp.2015.227",
     "noteZh": "双相 I 型患者海马与丘脑体积缩小。", "noteEn": "Reduced hippocampal and thalamic volumes in Bipolar Type I disorder."},
    {"id": "enigma_adhd_ct", "disorder": "adhd", "metric": "CortThick", "csv": "adhdallages_case-controls_CortThick.csv",
     "nameZh": "多动症 ADHD · 皮层厚度", "nameEn": "ADHD (All Ages) · Cortical Thickness",
     "citation": "Hoogman et al. (2019) Am J Psychiatry (ENIGMA)", "doi": "10.1176/appi.ajp.2019.18091033",
     "noteZh": "ADHD 患者梭状回与颞极等处呈现轻度皮层变薄效应。", "noteEn": "Subtle cortical thinning in fusiform and temporal pole regions across ADHD cohorts."},
    {"id": "enigma_adhd_sv", "disorder": "adhd", "metric": "SubVol", "csv": "adhdallages_case-controls_SubVol.csv",
     "nameZh": "多动症 ADHD · 皮层下体积", "nameEn": "ADHD (All Ages) · Subcortical Volume",
     "citation": "Hoogman et al. (2017) Lancet Psychiatry (ENIGMA)", "doi": "10.1016/S2215-0366(17)30049-4",
     "noteZh": "伏隔核、杏仁核、尾状核、海马与壳核体积呈轻度缩小。", "noteEn": "Smaller accumbens, amygdala, caudate, hippocampus, and putamen in ADHD."},
    {"id": "enigma_asd_ct", "disorder": "asd", "metric": "CortThick", "csv": "asd_meta-analysis_case-controls_CortThick.csv",
     "nameZh": "孤独症 ASD · 皮层厚度", "nameEn": "Autism (ASD) · Cortical Thickness",
     "citation": "van Rooij et al. (2018) Am J Psychiatry (ENIGMA)", "doi": "10.1176/appi.ajp.2017.17010100",
     "noteZh": "孤独症同时呈现额叶皮层增厚（正 d）与颞叶皮层变薄（负 d）的双向分化。", "noteEn": "Bidirectional pattern: thicker frontal cortex (positive d) alongside thinner temporal cortex (negative d)."},
    {"id": "enigma_asd_sv", "disorder": "asd", "metric": "SubVol", "csv": "asd_meta-analysis_case-controls_SubVol.csv",
     "nameZh": "孤独症 ASD · 皮层下体积", "nameEn": "Autism (ASD) · Subcortical Volume",
     "citation": "van Rooij et al. (2018) Am J Psychiatry (ENIGMA)", "doi": "10.1176/appi.ajp.2017.17010100",
     "noteZh": "苍白球、壳核、杏仁核与伏隔核体积呈轻度缩小趋势。", "noteEn": "Modest subcortical reductions in pallidum, putamen, amygdala, and nucleus accumbens."},
    {"id": "enigma_ocd_ct", "disorder": "ocd", "metric": "CortThick", "csv": "ocdadults_case-controls_CortThick.csv",
     "nameZh": "强迫症 OCD · 成人皮层厚度", "nameEn": "OCD (Adults) · Cortical Thickness",
     "citation": "Boedhoe et al. (2018) Am J Psychiatry (ENIGMA)", "doi": "10.1176/appi.ajp.2017.17050485",
     "noteZh": "成人强迫症在顶下小叶呈现最显著的皮层变薄效应。", "noteEn": "Adult OCD exhibits lower cortical thickness most prominently in inferior parietal cortex."},
    {"id": "enigma_ocd_sv", "disorder": "ocd", "metric": "SubVol", "csv": "ocdadult_case-controls_SubVol.csv",
     "nameZh": "强迫症 OCD · 成人皮层下体积", "nameEn": "OCD (Adults) · Subcortical Volume",
     "citation": "Boedhoe et al. (2017) Am J Psychiatry (ENIGMA)", "doi": "10.1176/appi.ajp.2016.16020201",
     "noteZh": "成人强迫症海马体积缩小、苍白球体积略增。", "noteEn": "Smaller hippocampal volume and larger pallidum in adult OCD."},
    {"id": "enigma_epi_ct", "disorder": "epilepsy", "metric": "CortThick", "csv": "allepi_case-controls_CortThick.csv",
     "nameZh": "癫痫 All Epilepsies · 皮层厚度", "nameEn": "All Epilepsies · Cortical Thickness",
     "citation": "Whelan et al. (2018) Brain (ENIGMA)", "doi": "10.1093/brain/awx341",
     "noteZh": "全类型癫痫在双侧中央前回、旁中央小叶与额上回呈现广泛皮层变薄。", "noteEn": "Shared bilateral thinning in precentral, paracentral, and superior frontal gyri across epilepsies."},
    {"id": "enigma_epi_sv", "disorder": "epilepsy", "metric": "SubVol", "csv": "allepi_case-controls_SubVol.csv",
     "nameZh": "癫痫 All Epilepsies · 皮层下体积", "nameEn": "All Epilepsies · Subcortical Volume",
     "citation": "Whelan et al. (2018) Brain (ENIGMA)", "doi": "10.1093/brain/awx341",
     "noteZh": "双侧海马、右侧丘脑与苍白球体积显著缩小。", "noteEn": "Marked bilateral hippocampal and right thalamic/pallidal volume reductions."},
    {"id": "enigma_tlel_ct", "disorder": "epilepsy", "metric": "CortThick", "csv": "tlemtsl_case-controls_CortThick.csv",
     "nameZh": "左侧颞叶癫痫 TLE-MTS · 皮层厚度", "nameEn": "Left Temporal Lobe Epilepsy · Cortical Thickness",
     "citation": "Whelan et al. (2018) Brain (ENIGMA)", "doi": "10.1093/brain/awx341",
     "noteZh": "伴左海马硬化的颞叶癫痫表现为双侧运动与颞顶皮层明显变薄。", "noteEn": "Left mesial temporal sclerosis shows pronounced precentral, paracentral, and temporal thinning."},
    {"id": "enigma_tlel_sv", "disorder": "epilepsy", "metric": "SubVol", "csv": "tlemtsl_case-controls_SubVol.csv",
     "nameZh": "左侧颞叶癫痫 TLE-MTS · 皮层下体积", "nameEn": "Left Temporal Lobe Epilepsy · Subcortical Volume",
     "citation": "Whelan et al. (2018) Brain (ENIGMA)", "doi": "10.1093/brain/awx341",
     "noteZh": "左侧海马出现极强体积萎缩（经典侧化效应，d < -1.5）。", "noteEn": "Strong lateralized atrophy of left hippocampus (d < -1.5) and left thalamus."},
    {"id": "enigma_22q_ct", "disorder": "22q", "metric": "CortThick", "csv": "22q_case-controls_CortThick.csv",
     "nameZh": "22q11.2 缺失综合征 · 皮层厚度", "nameEn": "22q11.2 Deletion · Cortical Thickness",
     "citation": "Sun et al. (2020) Mol Psychiatry (ENIGMA)", "doi": "10.1038/s41380-018-0078-5",
     "noteZh": "22q11.2 缺失同时伴随广泛皮层增厚与颞极/扣带局部变薄。", "noteEn": "Widespread cortical thickening paired with localized temporal and cingulate thinning."},
    {"id": "enigma_22q_sv", "disorder": "22q", "metric": "SubVol", "csv": "22q_case-controls_SubVol.csv",
     "nameZh": "22q11.2 缺失综合征 · 皮层下体积", "nameEn": "22q11.2 Deletion · Subcortical Volume",
     "citation": "Ching et al. (2020) Am J Psychiatry (ENIGMA)", "doi": "10.1176/appi.ajp.2019.19060583",
     "noteZh": "海马、丘脑、杏仁核缩小而尾状核、伏隔核增大。", "noteEn": "Smaller hippocampus, thalamus, and amygdala alongside larger caudate and accumbens."},
]

ENIGMA_SUBVOL_TO_DK_SOURCE = {
    "Lthal": "Left-thalamusproper",
    "Lcaud": "Left-caudate",
    "Lput": "Left-putamen",
    "Lpal": "Left-pallidum",
    "Laccumb": "Left-accumbensarea",
    "Lhippo": "Left-hippocampus",
    "Lamyg": "Left-amygdala",
    "Rthal": "Right-thalamusproper",
    "Rcaud": "Right-caudate",
    "Rput": "Right-putamen",
    "Rpal": "Right-pallidum",
    "Raccumb": "Right-accumbensarea",
    "Rhippo": "Right-hippocampus",
    "Ramyg": "Right-amygdala",
}


def load_atlas_volume(atlas_id: str) -> dict[str, Any]:
    """Load an atlas NIfTI volume (combining layers for multi-layer atlases like Harvard-Oxford)."""
    if atlas_id == "schaefer100":
        nii = nib.load(str(PUBLIC / "demo" / "Schaefer100_2mm.nii.gz"))
        data = np.asarray(nii.get_fdata(), dtype=np.int32)
        labels_txt = (PUBLIC / "demo" / "Schaefer100_labels.txt").read_text(encoding="utf8")
        labels = []
        for line in labels_txt.splitlines():
            parts = line.strip().split()
            if len(parts) >= 2 and parts[0].isdigit():
                labels.append({"id": int(parts[0]), "source_name": parts[1], "group": "cortex"})
        return {"id": atlas_id, "data": data, "affine": nii.affine, "labels": labels}

    atlas_dir = PUBLIC / "atlases" / atlas_id
    meta = json.loads((atlas_dir / "atlas.json").read_text(encoding="utf8"))
    labels = meta["labels"]
    layers = meta["layers"]

    if len(layers) == 1:
        nii = nib.load(str(atlas_dir / layers[0]["file"]))
        data = np.asarray(nii.get_fdata(), dtype=np.int32)
        return {"id": atlas_id, "data": data, "affine": nii.affine, "labels": labels}

    # Multi-layer atlas (e.g. anatomical-mni152): NIfTI voxels already store global label IDs!
    combined = None
    affine = None
    for layer in layers:
        nii = nib.load(str(atlas_dir / layer["file"]))
        arr = np.asarray(nii.get_fdata(), dtype=np.int32)
        if combined is None:
            combined = np.zeros_like(arr, dtype=np.int32)
            affine = nii.affine
        layer_ids = [int(x) for x in layer.get("label_ids", [])]
        mask = (np.isin(arr, layer_ids) if layer_ids else (arr > 0)) & (combined == 0)
        combined[mask] = arr[mask]
    return {"id": atlas_id, "data": combined, "affine": affine, "labels": labels}


def build_surface_to_atlas_indices(atlas: dict[str, Any], surf_coords: np.ndarray, max_dist_mm: float = 3.5) -> np.ndarray:
    """Assign each fsLR 32k MNI152 cortical vertex to its nearest cortical parcel within max_dist_mm."""
    cortical_ids = {
        int(row["id"])
        for row in atlas["labels"]
        if str(row.get("group", "cortex")).lower() in ("cortex", "")
    }
    data = atlas["data"]
    affine = atlas["affine"]
    inv_affine = np.linalg.inv(affine)

    # First try exact nearest voxel lookup
    ijk = np.rint(nib.affines.apply_affine(inv_affine, surf_coords)).astype(np.int32)
    shape = data.shape
    in_bounds = (
        (ijk[:, 0] >= 0) & (ijk[:, 0] < shape[0])
        & (ijk[:, 1] >= 0) & (ijk[:, 1] < shape[1])
        & (ijk[:, 2] >= 0) & (ijk[:, 2] < shape[2])
    )
    assigned = np.zeros(len(surf_coords), dtype=np.int32)
    valid_idx = np.where(in_bounds)[0]
    sampled = data[ijk[valid_idx, 0], ijk[valid_idx, 1], ijk[valid_idx, 2]]
    is_cort = np.isin(sampled, list(cortical_ids))
    assigned[valid_idx[is_cort]] = sampled[is_cort]

    # For surface vertices slightly outside the 2 mm voxel cortical ribbon, snap within max_dist_mm
    missing = np.where(assigned == 0)[0]
    if len(missing) > 0:
        cort_mask = np.isin(data, list(cortical_ids))
        vox_ijk = np.argwhere(cort_mask)
        vox_xyz = nib.affines.apply_affine(affine, vox_ijk)
        vox_labels = data[cort_mask]
        tree = cKDTree(vox_xyz)
        dists, nn = tree.query(surf_coords[missing], distance_upper_bound=max_dist_mm)
        ok = np.isfinite(dists) & (nn < len(vox_labels))
        assigned[missing[ok]] = vox_labels[nn[ok]]
    return assigned


def sample_mni152_map(map_path: str, atlas: dict[str, Any]) -> dict[str, float]:
    """Sample an MNI152 NIfTI map into every atlas parcel via exact physical-coordinate trilinear lookup."""
    img = nib.load(map_path)
    vol = np.asarray(img.get_fdata(), dtype=np.float64)
    if vol.ndim == 4:
        vol = vol[..., 0]
    inv_map_aff = np.linalg.inv(img.affine)

    data = atlas["data"]
    affine = atlas["affine"]
    nonzero = np.argwhere(data > 0)
    labels_at_vox = data[nonzero[:, 0], nonzero[:, 1], nonzero[:, 2]]
    world_xyz = nib.affines.apply_affine(affine, nonzero)
    map_ijk = nib.affines.apply_affine(inv_map_aff, world_xyz)

    # Check bounds and finite values
    in_b = (
        (map_ijk[:, 0] >= 0) & (map_ijk[:, 0] <= vol.shape[0] - 1)
        & (map_ijk[:, 1] >= 0) & (map_ijk[:, 1] <= vol.shape[1] - 1)
        & (map_ijk[:, 2] >= 0) & (map_ijk[:, 2] <= vol.shape[2] - 1)
    )
    vals = np.full(len(nonzero), np.nan, dtype=np.float64)
    if np.any(in_b):
        # Replace NaNs in volume before linear interpolation; also check nearest neighbor mask
        nan_mask = ~np.isfinite(vol)
        clean_vol = np.where(nan_mask, 0.0, vol)
        interp = map_coordinates(clean_vol, map_ijk[in_b].T, order=1, mode="nearest")
        if np.any(nan_mask):
            nn_ijk = np.rint(map_ijk[in_b]).astype(np.int32)
            bad = nan_mask[nn_ijk[:, 0], nn_ijk[:, 1], nn_ijk[:, 2]]
            interp[bad] = np.nan
        vals[in_b] = interp

    out: dict[str, float] = {}
    valid_ids = {int(r["id"]) for r in atlas["labels"]}
    for rid in sorted(valid_ids):
        m = labels_at_vox == rid
        if not np.any(m):
            continue
        sub = vals[m]
        sub = sub[np.isfinite(sub)]
        # Exclude exact-zero background padding outside PET/fMRI coverage masks
        nonzero_sub = sub[sub != 0.0]
        if len(nonzero_sub) >= max(3, int(0.15 * len(sub))):
            out[str(rid)] = round(float(np.mean(nonzero_sub)), 4)
        elif len(sub) > 0 and np.any(sub != 0.0):
            out[str(rid)] = round(float(np.mean(sub)), 4)
    return out


def fetch_surface_32k_values(spec: dict[str, Any]) -> np.ndarray:
    """Fetch a surface neuromaps annotation and return concatenated (LH 32492 + RH 32492) fsLR 32k vector."""
    space = spec["space"]
    den = spec["den"]
    fetched = nd.fetch_annotation(
        source=spec["source"],
        desc=spec["desc"],
        space=space,
        den=den,
        data_dir=str(NEUROMAPS_CACHE),
    )
    # Handle single-hemisphere maps (e.g., hill2010 evoexp/devexp are right-hemisphere only)
    if isinstance(fetched, (str, Path)) or (isinstance(fetched, (list, tuple)) and len(fetched) == 1):
        single = str(fetched[0] if isinstance(fetched, (list, tuple)) else fetched)
        hemi = "R" if "hemi-R" in single else "L"
        if space == "fsLR" and den == "32k":
            arr = np.asarray(nib.load(single).darrays[0].data, dtype=np.float64)
        elif space == "fsLR":
            res = nt.fslr_to_fslr(single, target_density="32k", hemi=hemi)
            img = res[0] if isinstance(res, (list, tuple)) else res
            arr = np.asarray(img.darrays[0].data, dtype=np.float64)
        elif space == "fsaverage":
            res = nt.fsaverage_to_fslr(single, target_density="32k", hemi=hemi)
            img = res[0] if isinstance(res, (list, tuple)) else res
            arr = np.asarray(img.darrays[0].data, dtype=np.float64)
        else:
            raise ValueError(f"Unsupported single-hemi surface space: {space} {den}")
        empty = np.full(32492, np.nan, dtype=np.float64)
        return np.concatenate([empty, arr] if hemi == "R" else [arr, empty])

    if space == "fsLR" and den == "32k":
        lh_data = np.asarray(nib.load(fetched[0]).darrays[0].data, dtype=np.float64)
        rh_data = np.asarray(nib.load(fetched[1]).darrays[0].data, dtype=np.float64)
        return np.concatenate([lh_data, rh_data])
    if space == "fsLR":
        imgs = nt.fslr_to_fslr(fetched, target_density="32k")
        return np.concatenate([
            np.asarray(imgs[0].darrays[0].data, dtype=np.float64),
            np.asarray(imgs[1].darrays[0].data, dtype=np.float64),
        ])
    if space == "fsaverage":
        imgs = nt.fsaverage_to_fslr(fetched, target_density="32k")
        return np.concatenate([
            np.asarray(imgs[0].darrays[0].data, dtype=np.float64),
            np.asarray(imgs[1].darrays[0].data, dtype=np.float64),
        ])
    raise ValueError(f"Unsupported surface space: {space} {den}")


def sample_surface_map(surf_vals: np.ndarray, vert_to_parcel: np.ndarray, valid_ids: set[int]) -> dict[str, float]:
    out: dict[str, float] = {}
    for rid in sorted(valid_ids):
        m = vert_to_parcel == rid
        if not np.any(m):
            continue
        sub = surf_vals[m]
        sub = sub[np.isfinite(sub)]
        # Exclude medial-wall zeros
        nz = sub[sub != 0.0]
        if len(nz) >= 3:
            out[str(rid)] = round(float(np.mean(nz)), 4)
        elif len(sub) >= 3:
            out[str(rid)] = round(float(np.mean(sub)), 4)
    return out


def parse_number(val: Any) -> float | None:
    if pd.isna(val):
        return None
    if isinstance(val, (int, float, np.number)):
        f = float(val)
        return f if np.isfinite(f) else None
    s = str(val).replace(",", "").strip()
    if not s:
        return None
    try:
        f = float(s)
        return f if np.isfinite(f) else None
    except ValueError:
        return None


def parse_enigma_map(spec: dict[str, Any], dk_source_to_id: dict[str, int]) -> tuple[dict[str, float], dict[str, dict[str, Any]]]:
    csv_path = ENIGMA_ROOT / "summary_statistics" / spec["csv"]
    df = pd.read_csv(csv_path)
    values: dict[str, float] = {}
    details: dict[str, dict[str, Any]] = {}

    patient_col = next((c for c in df.columns if c.startswith("n_") and c != "n_controls"), "n_patients")

    for _, row in df.iterrows():
        struct = str(row["Structure"]).strip()
        if spec["metric"] == "CortThick":
            if struct.startswith("L_"):
                dk_key = "lh_" + struct[2:].lower()
            elif struct.startswith("R_"):
                dk_key = "rh_" + struct[2:].lower()
            else:
                continue
        else:
            dk_key = ENIGMA_SUBVOL_TO_DK_SOURCE.get(struct)
            if not dk_key:
                continue

        rid = dk_source_to_id.get(dk_key.lower())
        if rid is None:
            continue
        d_val = parse_number(row.get("d_icv"))
        if d_val is None:
            continue
        key = str(rid)
        values[key] = round(d_val, 4)
        entry: dict[str, Any] = {"d": round(d_val, 4)}
        se = parse_number(row.get("se_icv"))
        if se is not None:
            entry["se"] = round(se, 4)
        pobs = parse_number(row.get("pobs"))
        if pobs is not None:
            entry["p"] = float(f"{pobs:.3e}")
        fdr = parse_number(row.get("fdr_p"))
        if fdr is not None:
            entry["fdr"] = float(f"{fdr:.3e}")
        nc = parse_number(row.get("n_controls"))
        np_cnt = parse_number(row.get(patient_col))
        if nc is not None:
            entry["nControls"] = int(round(nc))
        if np_cnt is not None:
            entry["nPatients"] = int(round(np_cnt))
        details[key] = entry
    return values, details


def write_licenses():
    text = """3D_brain Multimodal Reference Maps & Transcriptomics Attribution / Licenses
===========================================================================

1. Allen Human Brain Atlas (AHBA) & abagen
   - Data: Allen Institute for Brain Science (Hawrylycz et al., 2012, Nature 489:391-399; doi:10.1038/nature11405).
   - Terms: Non-commercial academic and research use per Allen Institute Terms of Use (https://alleninstitute.org/terms-of-use/).
   - Processing: abagen v0.1.3 (Markello et al., 2021, eLife 10:e72129; BSD-3-Clause) with Arnatkeviciute et al. (2019) probe reannotation.

2. neuromaps & Hansen 2022 PET Neurotransmitter Receptor Atlas
   - Toolbox & Curated Annotations: Markello et al. (2022) Nature Methods 19:1472-1480 (doi:10.1038/s41592-022-01625-w), CC BY-NC-SA 4.0.
   - Receptor Synthesis: Hansen et al. (2022) Nature Neuroscience 25:1569-1581 (doi:10.1038/s41593-022-01186-3).
   - Each individual reference map retains its primary literature citation and DOI in reference-maps-catalog.json.

3. ENIGMA Toolbox Summary Statistics & GWAS Risk Genes
   - Toolbox & Curated Disorder Maps: Lariviere et al. (2021) Nature Methods 18:698-700 (doi:10.1038/s41592-021-01186-4), BSD-3-Clause / ENIGMA Consortium.
   - Disorder maps are displayed strictly in their native Desikan-Killiany (68 cortical + 14 subcortical) space without cross-atlas resampling.
"""
    (OUT_DIR / "LICENSES.txt").write_text(text, encoding="utf8")


def main() -> None:
    import sys

    only_ids = [arg for arg in sys.argv[1:] if arg in HUMAN_ATLAS_IDS]
    target_ids = only_ids if only_ids else HUMAN_ATLAS_IDS

    NEUROMAPS_CACHE.mkdir(parents=True, exist_ok=True)
    MAPS_DIR.mkdir(parents=True, exist_ok=True)

    print(f"Loading {len(target_ids)} human gray-matter MNI152 atlases ({target_ids})...")
    atlases = {aid: load_atlas_volume(aid) for aid in target_ids}

    # Load conte69_32k MNI152 surface vertices for exact cortical vertex -> atlas lookup
    lh_coords = nib.load(str(ENIGMA_ROOT / "surfaces" / "conte69_32k_lh.gii")).darrays[0].data
    rh_coords = nib.load(str(ENIGMA_ROOT / "surfaces" / "conte69_32k_rh.gii")).darrays[0].data
    surf_coords = np.vstack([lh_coords, rh_coords])
    print("Precomputing fsLR 32k cortical vertex -> atlas mappings...")
    surf_maps = {aid: build_surface_to_atlas_indices(atl, surf_coords) for aid, atl in atlases.items()}

    # Per-atlas map dictionaries
    atlas_payloads: dict[str, dict[str, Any]] = {
        aid: {"schema_version": 1, "atlasId": aid, "maps": {}, "details": {}}
        for aid in target_ids
    }

    catalog_entries: list[dict[str, Any]] = []

    print(f"Fetching & parcellating {len(NEUROMAPS_SPECS)} neuromaps annotations...")
    for idx, spec in enumerate(NEUROMAPS_SPECS, 1):
        mid = spec["id"]
        print(f"  [{idx}/{len(NEUROMAPS_SPECS)}] {mid} ({spec['source']}/{spec['desc']} {spec['space']})")
        if spec["space"] == "MNI152":
            map_path = nd.fetch_annotation(
                source=spec["source"],
                desc=spec["desc"],
                space="MNI152",
                res=spec["res"],
                data_dir=str(NEUROMAPS_CACHE),
            )
            for aid, atl in atlases.items():
                atlas_payloads[aid]["maps"][mid] = sample_mni152_map(map_path, atl)
            native_space = f"MNI152 {spec['res']}"
        else:
            surf_vals = fetch_surface_32k_values(spec)
            for aid, atl in atlases.items():
                valid_ids = {int(r["id"]) for r in atl["labels"]}
                atlas_payloads[aid]["maps"][mid] = sample_surface_map(surf_vals, surf_maps[aid], valid_ids)
            native_space = f"{spec['space']} {spec['den']}"

        catalog_entries.append({
            "id": mid,
            "category": spec["category"],
            "ecosystem": "neuromaps",
            "nameZh": spec["nameZh"],
            "nameEn": spec["nameEn"],
            "tracer": spec["tracer"],
            "unit": spec["unit"],
            "scale": spec["scale"],
            "nativeSpace": native_space,
            "corticalOnly": bool(spec.get("corticalOnly", False)),
            "subcorticalOnly": False,
            "nativeAtlasOnly": None,
            "citation": spec["citation"],
            "doi": spec["doi"],
            "noteZh": spec["noteZh"],
            "noteEn": spec["noteEn"],
        })

    # ENIGMA Toolbox native Desikan-Killiany maps
    dk_atlas = atlases["desikan-killiany"] if "desikan-killiany" in atlases else load_atlas_volume("desikan-killiany")
    dk_source_to_id = {str(r["source_name"]).lower(): int(r["id"]) for r in dk_atlas["labels"]}
    print(f"Parsing {len(ENIGMA_SPECS)} ENIGMA Toolbox disorder maps (native Desikan-Killiany)...")
    for spec in ENIGMA_SPECS:
        mid = spec["id"]
        if "desikan-killiany" in atlas_payloads:
            vals, details = parse_enigma_map(spec, dk_source_to_id)
            if not vals:
                raise RuntimeError(f"Zero matched regions for ENIGMA map {mid}")
            atlas_payloads["desikan-killiany"]["maps"][mid] = vals
            atlas_payloads["desikan-killiany"]["details"][mid] = details
        is_sub = spec["metric"] == "SubVol"
        catalog_entries.append({
            "id": mid,
            "category": "enigma",
            "ecosystem": "enigma",
            "disorder": spec["disorder"],
            "metric": spec["metric"],
            "nameZh": spec["nameZh"],
            "nameEn": spec["nameEn"],
            "tracer": f"ENIGMA · {'Subcortical Vol' if is_sub else 'Cortical Thick'}",
            "unit": "Cohen's d (ICV-adjusted)",
            "scale": "diverging",
            "nativeSpace": "Desikan–Killiany (68 cortex + 14 subcortex)",
            "corticalOnly": not is_sub,
            "subcorticalOnly": is_sub,
            "nativeAtlasOnly": "desikan-killiany",
            "citation": spec["citation"],
            "doi": spec["doi"],
            "noteZh": spec["noteZh"],
            "noteEn": spec["noteEn"],
        })

    for aid, payload in atlas_payloads.items():
        raw = (json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf8")
        (MAPS_DIR / f"{aid}.json").write_bytes(raw)

    atlas_manifest: dict[str, dict[str, Any]] = {}
    for aid in HUMAN_ATLAS_IDS:
        out_path = MAPS_DIR / f"{aid}.json"
        raw = out_path.read_bytes()
        parsed = json.loads(raw.decode("utf8"))
        atlas_manifest[aid] = {
            "file": f"maps/{aid}.json",
            "bytes": len(raw),
            "sha256": hashlib.sha256(raw).hexdigest(),
            "mapCount": len(parsed["maps"]),
        }

    catalog = {
        "schema_version": 1,
        "generated_by": "scripts/build-reference-maps.py",
        "categories": [
            {"id": "receptors", "nameZh": "递质受体", "nameEn": "Receptors"},
            {"id": "enigma", "nameZh": "ENIGMA 疾病", "nameEn": "ENIGMA"},
            {"id": "electrophysiology", "nameZh": "电生理 MEG", "nameEn": "MEG"},
            {"id": "organization", "nameZh": "功能与演化", "nameEn": "Gradients"},
            {"id": "metabolism", "nameZh": "脑代谢", "nameEn": "Metabolism"},
            {"id": "microstructure", "nameZh": "微结构", "nameEn": "Microstructure"},
        ],
        "maps": catalog_entries,
        "atlases": atlas_manifest,
    }
    cat_bytes = (json.dumps(catalog, ensure_ascii=False, indent=2) + "\n").encode("utf8")
    (OUT_DIR / "reference-maps-catalog.json").write_bytes(cat_bytes)
    write_licenses()
    print(f"Done! Wrote {len(catalog_entries)} reference maps across {len(atlas_manifest)} atlases.")
    print("NeuroMark maps are not included. Run scripts/build-neuromark-maps.py to add them.")
    for aid, info in atlas_manifest.items():
        print(f"  {aid}: {info['mapCount']} maps, {info['bytes']/1024:.1f} KiB")


if __name__ == "__main__":
    main()
