# 全球主流脑可视化软件多维横评与学术价值客观评估档案

> **归档目的**：本档案基于 2026 年最新公开文献与软件文档逐项核验 **18 款主流脑可视化/作图工具 × 14 个维度** 的支持/不支持情况，并客观检索 **14 项最接近的学术与工程先驱**，系统回答「我们目前的工作有没有意义？国际上是否已有类似工作？真正的护城河与必须补齐的短板在哪里？」  
> **归档日期**：2026-12-25

---

## 第一部分：18 款脑可视化软件 × 14 维度客观对照矩阵

**符号说明**：`✓` 原生开箱支持 · `◐` 部分支持（需写代码、装插件、手工准备文件或仅覆盖该维度一半） · `✗` 不支持。

**14 个评估维度定义**：
- **D1 零安装网页便携** · **D2 交互式 3D 皮层表面** · **D3 2D 展开图/平展图（Flatmap / SUIT / HippUnfold / 2D 矢量）** · **D4 3D 皮层下与爆炸/剖切** · **D5 体素切片与多片层马赛克** · **D6 玻璃脑与 3D 连接组** · **D7 2D 环形连接图/模块矩阵** · **D8 白质纤维束（3D 流线）** · **D9 出版级导出（300+ DPI PNG + 可编辑矢量 SVG/PDF + 期刊栏宽）** · **D10 内置所见即所得矢量排版/标注编辑** · **D11 免代码可复现声明式配方（JSON/内嵌图元）** · **D12 零代码 CSV 表格 / NIfTI 拖入映射** · **D13 内置多图谱/网络/文献/基因知识语境** · **D14 界面克制易上手 & 本地隐私零上传**

| # | 软件 / 工具（生态） | D1 网页 | D2 3D皮层 | D3 展开/2D | D4 皮层下 | D5 切片 | D6 玻璃/3D连 | D7 环/矩阵 | D8 纤维 | D9 出版矢量 | D10 排版编 | D11 配方 | D12 拖入表 | D13 知识库 | D14 简洁隐私 | 统计 (`✓/◐/✗`) |
| :-: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| **A** | **桌面端重型 GUI 软件** | | | | | | | | | | | | | | | |
| 1 | **Connectome Workbench (`wb_view`)** | ✗ | ✓ | ✓ | ◐ | ✓ | ◐ | ◐ | ◐ | ◐ | ◐ | ✓ | ◐ | ◐ | ◐ | `4 / 9 / 1` |
| 2 | **FreeSurfer (`freeview`)** | ✗ | ✓ | ◐ | ◐ | ✓ | ✗ | ✗ | ✓ | ◐ | ✗ | ◐ | ◐ | ◐ | ◐ | `3 / 7 / 4` |
| 3 | **Surf Ice** | ✗ | ✓ | ◐ | ◐ | ✗ | ✓ | ✗ | ✓ | ◐ | ✗ | ◐ | ◐ | ✗ | ✓ | `4 / 5 / 5` |
| 4 | **MRIcroGL** | ✗ | ✗ | ✗ | ✓ | ✓ | ◐ | ✗ | ◐ | ◐ | ✗ | ◐ | ◐ | ◐ | ✓ | `3 / 6 / 5` |
| 5 | **BrainNet Viewer (MATLAB)** | ✗ | ✓ | ✗ | ◐ | ◐ | ✓ | ✗ | ✗ | ◐ | ✗ | ◐ | ◐ | ✗ | ◐ | `2 / 6 / 6` |
| 6 | **3D Slicer (+ SlicerDMRI)** | ✗ | ◐ | ✗ | ✓ | ✓ | ◐ | ◐ | ✓ | ◐ | ◐ | ✓ | ◐ | ◐ | ◐ | `4 / 8 / 2` |
| 7 | **Brainstorm (MATLAB/Java)** | ✗ | ✓ | ✗ | ✓ | ✓ | ◐ | ✓ | ✓ | ◐ | ✗ | ◐ | ◐ | ◐ | ◐ | `5 / 6 / 3` |
| **B** | **Python / R 编程绘图库** | | | | | | | | | | | | | | | |
| 8 | **Nilearn (`nilearn.plotting`)** | ✗ | ◐ | ◐ | ✗ | ✓ | ✓ | ◐ | ✗ | ◐ | ✗ | ◐ | ✗ | ◐ | ◐ | `2 / 7 / 5` |
| 9 | **MNE-Python (PyVista / PySurfer)** | ✗ | ✓ | ◐ | ◐ | ◐ | ◐ | ✓ | ✗ | ◐ | ✗ | ◐ | ✗ | ◐ | ◐ | `2 / 8 / 4` |
| 10 | **`ggseg` & `ggseg3d` (R)** | ✗ | ◐ | ✓ | ◐ | ✗ | ✗ | ✗ | ◐ | ✓ | ✗ | ◐ | ◐ | ◐ | ◐ | `2 / 7 / 5` |
| 11 | **`pycortex` (Python + WebGL)** | ◐ | ✓ | ✓ | ✗ | ◐ | ✗ | ✗ | ✗ | ✓ | ◐ | ◐ | ✗ | ✗ | ◐ | `3 / 5 / 6` |
| 12 | **ENIGMA Toolbox / BrainSpace** | ✗ | ✓ | ✗ | ◐ | ✗ | ✗ | ◐ | ✗ | ◐ | ✗ | ◐ | ✗ | ✓ | ◐ | `2 / 5 / 7` |
| 13 | **NetPlotBrain (Python)** | ✗ | ◐ | ✗ | ✗ | ✗ | ✓ | ◐ | ✗ | ◐ | ✗ | ◐ | ✗ | ◐ | ◐ | `1 / 6 / 7` |
| 14 | **Brainrender (Python · 动物脑)** | ✗ | ◐ | ✗ | ✓ | ◐ | ✓ | ✗ | ✓ | ◐ | ✗ | ◐ | ✗ | ◐ | ◐ | `3 / 6 / 5` |
| **C** | **网页 / 浏览器原生工具** | | | | | | | | | | | | | | | |
| 15 | **NiiVue (WebGL / WebGPU)** | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ✗ | ✓ | ◐ | ✗ | ✓ | ◐ | ✗ | ✓ | `8 / 3 / 3` |
| 16 | **BrainBrowser (WebGL)** | ✓ | ✓ | ◐ | ◐ | ◐ | ◐ | ✗ | ◐ | ✗ | ✗ | ✗ | ◐ | ✗ | ◐ | `2 / 7 / 5` |
| 17 | **Neuroglancer / Siibra-Explorer** | ✓ | ✓ | ◐ | ✓ | ✓ | ◐ | ◐ | ◐ | ✗ | ✗ | ✓ | ◐ | ✓ | ◐ | `6 / 6 / 2` |
| 18 | **BioRender (SaaS 科研绘图)** | ✓ | ✗ | ◐ | ◐ | ✗ | ✗ | ✗ | ✗ | ✓ | ✓ | ✗ | ✗ | ✗ | ◐ | `3 / 3 / 8` |
| **D** | **本项目（`3D_brain` 生态）** | | | | | | | | | | | | | | | |
| 19 | **`3D_brain` 现状（主站 + Studio v2）** | ✓ | ✓ | ✗ | ✓ | ◐ | ◐ | ✗ | ◐ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | **`9 / 3 / 2`** |
| 20 | **`3D_brain + Studio` 重构目标** | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | **`14 / 0 / 0`** |

### 关键 `◐` 事实依据摘要
- **桌面重型软件（`wb_view` / Freeview / Surf Ice / MRIcroGL / 3D Slicer）**：普遍仅输出位图（PNG/TIFF），**不支持原生可编辑矢量 SVG/PDF 与顶刊物理栏宽**（D9=◐）；且不支持零代码任意 CSV 脑区表自动模糊匹配（D12=◐）。`wb_view` 虽有强大 `.scene` 复现与注释编辑，但注释仍栅格化且学习曲线陡峭。
- **Python/R 编程派（Nilearn / MNE / `ggseg` / `pycortex` / ENIGMA / NetPlotBrain）**：可复现性高，但**强依赖代码环境与 VTK/FreeSurfer/MATLAB 安装**；其中 `pycortex` 虽可导出独立 WebGL 页面，但制图仍需本机 Python+FreeSurfer+Blender，且矢量编辑依赖外部 Inkscape。
- **网页标杆 `NiiVue`（8/14 全支持）**：通用格式与渲染性能极强（含 NIfTI/GIfTI/CIfTI/TRK/TCK/`.jcon`/`.nvd`），但**无矢量 SVG 出版导出（D9=◐）、无内置排版标注编辑器（D10=✗）、无零代码 CSV 表格映射（D12=◐）、无 2D 环形连接图/矩阵（D7=✗）、无内置图谱知识与文献解码（D13=✗）**。
- **BioRender**：界面极简、排版标注极佳，但**完全“数据盲”**（非真实神经影像数据驱动）、100% 云端 SaaS 且导出矢量需付费订阅。

### 量化空白交集统计（18 款外部软件中同时满足的数量）

| 能力组合交集 | 外部软件满足数 | 事实说明 | `3D_brain` 目标 |
| :--- | :---: | :--- | :---: |
| 零安装网页 (`D1=✓`) ∩ 真实脑影像数据 (`D2/D5=✓`) ∩ 可编辑出版矢量 (`D9=✓`) | **0 / 18** | NiiVue/Siibra 无矢量出版导出；BioRender 无真实数据 | **✓** |
| 零代码 CSV 表格 + NIfTI 双拖入映射 (`D12=✓`) | **0 / 18** | GUI 工具仅支持影像文件；`ggseg`/ENIGMA 需写 R/Python | **✓** |
| 真实脑数据工具 ∩ 内置所见即所得矢量排版 (`D10=✓`) ∩ 免代码声明式配方 (`D11=✓`) | **0 / 18** | `wb_view` 注释非矢量；BioRender 无数据配方 | **✓** |
| **五维全交集**：网页零安装 ∩ 多范式（3D+展开+切片+连接组）∩ 表格/影像拖入 ∩ 矢量出版 ∩ 简洁本地隐私 | **0 / 18** | **真实存在的未被占领的生态空白** | **✓ (5/5)** |

---

## 第二部分：14 项最接近先驱（Prior Art）与客观学术价值评估

### 1. 最接近的 14 项学术/工程先驱核查
1. **BrainPainter** *(Marinescu et al., 2019 MICCAI; v2 arXiv 2023)* —— 最早验证「CSV 表格 → 3D 脑论文图」刚需的先驱，但基于后端 Blender、网页端已退化至 Colab/Docker，**不支持连续统计图、无双编码/显著性轮廓、无物理毫米矢量排版、无复现配方、不支持 Schaefer/Glasser/`fs_LR 32k`**。
2. **NiiVue** *(Hanayik, Rorden, Eckstein et al., 2024–2026 Aperture Neuro)* —— 当前 Web 神经影像底层渲染与通用查看的事实标准（NIH 资助、WebGL2/WebGPU），但定位为**通用医学影像浏览器/组件**而非论文排版出版工作台。
3. **Surfplot** *(Gale et al., 2021)* & **BrainSpace** *(Vos de Wael et al., 2020 Commun. Biol.)* —— Python 皮层表面绘图颜值标杆，但强依赖 Python+VTK 环境，无 GUI、无毫米矢量排版与交互引线。
4. **`ggseg` / `ggseg3d`** *(Mowinckel & Vidal-Piñeiro, 2020 AMPPS)* —— R 生态 ROI 统计绘图最常用工具，但仅限 R 语言且主体为 2D 示意多边形，不支持连续顶点/体素投影与膨胀控制。
5. **`subcortex_visualization`** *(Bryant, 2026 Aperture Neuro)* —— Python+R 程序化生成皮层下与小脑 2D 矢量图，印证了科研界对**皮层下+小脑出版级矢量图**的迫切需求。
6. **NetPlotBrain** *(Fanton & Thompson, 2023 Network Neuroscience)* —— Python 3D 脑网络绘图与 TemplateFlow 集成，纯代码库。
7. **ENIGMA Toolbox** *(Larivière et al., 2021 Nat. Methods)* & **BrainStat** *(2023 NeuroImage)* —— 重度 Python/MATLAB 统计与多模态关联工具箱，输出后仍需人工拼版。
8. **BrainCode / Reproducible Neuroimaging Viz Guide** *(Chopra et al., 2023 Aperture Neuro)* —— 批判传统 GUI 脑图不可复现，但将方案完全导向“人人写代码”，未探索**「声明式图内嵌配方 GUI」**的第三条路。
9. **Surf Ice / MRIcroGL / BrainNet Viewer / `wb_view`** —— 桌面渲染金标准，但仅输出位图、难复现、排版必须跳去 Illustrator。
10. **`pycortex`** *(Gao et al., 2015)* & **BrainBrowser** *(Sherif et al., 2015)* —— 早期 WebGL 皮层浏览先驱；前者重度依赖 Python+FreeSurfer 离线导出，后者已逐步被 NiiVue 替代。
11. **EBRAINS `siibra-explorer`** —— 欧盟重后端多尺度/跨物种云端解剖浏览器，非本地隐私出版工作台。
12. **Neurovault / Neurosynth Compose / Brainlife.io** *(Nat. Methods 2024)* —— 需上传云端，定位为元分析/托管/算力平台而非本地出版制图工作室。
13. **`neuromaps`** *(Markello et al., 2022 Nat. Methods)* & **Registration Fusion** *(Wu et al., 2018 HBM)* —— 跨空间严谨映射标杆，也是 Studio 体积→表面投影最需要对齐的定量精度标准。
14. **BioRender / Illustrator** —— 通用科研拼图与矢量工具，完全“数据盲”，审稿人要求换色标或改阈值时必须推倒重做。

### 2. 坦诚结论：我们的工作有没有意义？
**结论：具有清晰、真实且尚未被充分满足的科研工作流价值，非常值得深耕——但必须认清边界、精准卡位：**

- **真正的空白（Genuine White Space）**：心理学、临床医学与神经科学研究者做论文 Figure 1/2 普遍面临 **「4 工具割裂炼狱」**（统计软件 → 脑渲染截位图 → Python/R 另画色条 → Illustrator 手工拼栏宽加引线），审稿人只要改一次阈值或色带就得全套重做。**「零安装纯前端 + 多范式统一渲染（3D + 展开图 + 切片 + 连接组）+ CSV/影像零代码拖入 + Taylor (2023) 双编码与色盲护栏 + 物理毫米混合 SVG + PNG/SVG 内嵌无损 JSON 配方（图即配方）」** 这一组合，在 2026 年全球开源生态中尚无成熟直接替代品。
- **必须诚实承认竞品仍胜出的领域（绝不硬刚）**：
  - 不去和 `wb_view` 拼数 GB 的 4D 密集顶点 CIFTI 时序/全脑种子点连接；
  - 不去和 `NiiVue` / 3D Slicer 拼临床 DICOM PACS、7T 超大体积光线投射与百万级原始 DWI 纤维；
  - 不去和 `Nilearn` / `MNE` 拼 HPC 集群无人值守千图批处理；
  - 不去和 `BioRender` / Illustrator 拼通用自由绘图与细胞通路插画。
- **迈向 *Aperture Neuro* / *JOSS* 可发表级开源软件必须补齐的 5 条硬门槛**：
  1. **补齐核心表面图谱**：Studio 当前仅内置 `Schaefer 100`，必须补齐论文最常用的 **Desikan–Killiany (68)、Destrieux (148)、Glasser 360、Schaefer 200/400**（否则 FreeSurfer/ENIGMA 用户的 CSV 导不进去）。
  2. **支持原生表面统计文件直导**：除 CSV 与 NIfTI 外，直导 `.func.gii`、`.dscalar.nii`、FreeSurfer `.mgh/.curv`。
  3. **体积→表面投影的定量科学可信度**：引入预计算的 **Wu et al. (2018) Registration Fusion (RF-ANTs)** 映射表（替代当前沿法线近似采样），并公开一份 **Studio vs `wb_view` / `Surfplot` 定量一致性基准页**（呼应主站 `verify.html`）。
  4. **中英双语国际化 + Methods 段落自动生成**：一键输出含图谱、投影算法、色标引用与双编码阈值的可粘贴论文 Methods 文段。
  5. **主站 → Studio 一键桥接**：让 `3D_brain` 主站的文献解码热图、Yeo 网络与用户 NIfTI 一键送入 Studio 出图，形成「阅读（Zotero）→ 探索（主站）→ 出图（Studio）」闭环。
