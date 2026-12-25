# 3D_brain Studio 设计风格档案与全量脑图作图分类学资料库

> **归档目的**：本档案完整留存 `3D_brain Studio` 重构前由多智能体团队检索的 **10 套标杆界面设计风格** 与 **全领域脑可视化作图范式分类（含各类展开图 / Flatmap）**，既作为 Studio 架构重构的设计宪章，也可直接作为后续项目介绍、比赛文档、论文 Methods/Background 与开源社区展示的溯源资料。  
> **归档日期**：2026-12-25

---

## 第一部分：10 套标杆产品与创意工作台 UI 设计风格档案

| # | 设计流派 / 标杆系统 | 核心视觉语法 | 代表性交互模式 | 对科研脑图工作台的启发价值 | 潜在风险与避坑点 | 参考溯源 |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **Apple iPhone / iOS & Apple HIG** | 空间清透感、**Liquid Glass**（仅用于悬浮导航/控制层，绝不用于内容卡片）、同心圆角（`R_外 = R_内 + padding`）、SF Pro 光学字号、克制单强调色 | 悬浮胶囊工具条、保留底层画布上下文的半透明 **Sheet**、渐进披露折叠行、≥44pt 触控热区 | 消除工具栏窒息感，让 3D 大脑与论文画纸成为视觉绝对主角，复杂参数（CSV 审计、DPI、AI 配置）按需浮出 | 切忌「玻璃叠玻璃」或在色条/数据卡上滥用透明模糊，否则干扰对大脑色标的色彩判断 | [Apple HIG](https://developer.apple.com/design/human-interface-guidelines/) · [HIG Materials](https://developer.apple.com/design/human-interface-guidelines/materials) |
| **2** | **Apple macOS / iPadOS 专业创作软件** *(Keynote / Freeform / Procreate / Pixelmator Pro)* | **画布绝对优先（Canvas-First）**、周边控件低饱和度中性灰、单窗口零散乱浮窗 | **选中驱动型右侧检视器（Selection-Driven Inspector）**、操作时自动退隐的 HUD、垂直拖曳变速精密滑块 | 把 80% 复杂参数藏进上下文检视器——点大脑只调脑表、点色条只调配色、点文字只调排版，不让用户翻 5 个固定标签页 | 过度依赖隐藏手势（如 Procreate）会让一年只画几次图的科研用户找不到入口；桌面端必须保留清晰显式入口 | [Apple Keynote](https://www.apple.com/keynote/) · [Pixelmator Pro](https://www.pixelmator.com/pro/) · [Procreate](https://help.procreate.com/) |
| **3** | **Dieter Rams / Braun 功能主义** *(“少，却更好”)* | 诚实无装饰的精密仪器美学、数学级细线网格、哑光中性底面、仅在激活态/主操作处点亮微弱功能色 | **零伪按钮原则**（只读状态如 `100/100 匹配 · 180×76 mm` 绝不套按钮边框）、机械逻辑分组、明确的状态指示 | 高度契合科研严谨性与顶刊可信度，统计状态读数如同校准过的实验室精密仪器而非营销看板 | 过于冷峻的工业风若缺少视觉缩略图，会让心理学/临床初学者感到疏离 | [Vitsœ: 10 Principles](https://www.vitsoe.com/us/about/good-design) · [Design Museum](https://designmuseum.org/designers/dieter-rams) |
| **4** | **Teenage Engineering 硬件仪器极简风** *(OP-1 Field / Playdate)* | 几何线条精准对齐、等宽数字（`tabular-nums`）微读数、1:1 参数与实时微型图反馈、轻柔机械触感与微音效 | 实时微型矢量曲线反馈（如膨胀度/双编码透明阈值曲线）、干净的物理刻度标尺 | 让膨胀度 `%`、AO 深度、`p_FDR` 阈值、毫米标尺等专业参数直观可感、调参时有精密手感 | 过度玩具化的彩色点缀或微像素字体会削弱顶刊严肃感，只取其精密读数与微图反馈 | [Teenage Engineering](https://teenage.engineering/) · [OP-1 Field](https://teenage.engineering/products/op-1) |
| **5** | **Figma / Framer / Rive 现代画布工作台** | 100% Z-0 视口画布、`pointer-events` 穿透悬浮层、画布选中态与属性栏单一数据源联动、`⌘\` 一键隐藏周边栏 | 底部居中悬浮工具胶囊（Toolbelt）+ **贴边可折叠极简右侧属性栏**（吸取 Figma UI3 教训：贴边细线侧栏优于四周留缝的悬浮长侧栏） | 完美适配 Studio 的 Hybrid SVG 矢量微调与 WebGL 脑视图联动 | 悬浮长侧栏边缘留缝既浪费像素又显凌乱；胶囊仅用于小工具条，长检视器保持贴边可折叠 | [Figma Blog](https://www.figma.com/blog/) · [Framer](https://www.framer.com/) · [Rive](https://rive.app/) |
| **6** | **Linear / Raycast 键盘优先静谧精度** | LCH 感知均匀中性灰阶、5–10% 低透明度 `1px` 细线取代厚重阴影、150ms 轻柔过渡 | 全局 **`⌘K` 命令面板**（自然语言 AI 调图 + 一键切换期刊预设/色带/导出）、静谧暗房与亮色无缝切换 | 把原本尴尬的“第 5 个 AI 标签页 + 展开的 API 密钥表单”升维为随叫随到的 `⌘K` 命令台，大幅减少首屏噪音 | 键盘优先绝不能取代鼠标可见入口，`⌘K` 必须同时配有显眼的顶部/底部触发点 | [Linear Redesign](https://linear.app/blog/how-we-redesigned-the-linear-ui) · [Raycast](https://www.raycast.com/) |
| **7** | **瑞士国际主义排版 / 出版物画廊风格** *(Müller-Brockmann / Nature & Cell 规范)* | 4px/8px 严格网格、左对齐无衬线字体（Helvetica/Arial/IBM Plex Sans）、负空间即结构、物理毫米级排版精度 | `1px` 结构细线、顶刊标号体系（*Nature* 小写加粗 `a, b, c` 8pt；*Cell/Science* 大写加粗 `A, B, C`）、精确物理栏宽画纸 | 同时约束工作台外观与画纸导出，让科研人员所见即所得，无需再进 Illustrator 二次缩栏 | 纯黑白瑞士风过硬时易缺少可点击层级提示，需与素瓷材质的温润质感融合 | [Nature Artwork Guide](https://www.nature.com/nature/for-authors/final-submission) · [Poster House](https://posterhouse.org/) |
| **8** | **BioRender / Datawrapper / Flourish 科研引导式工作流** | **用科学护栏取代无限自由**：默认感知均匀色带、禁彩虹色、防静默错位审计、按图谱意图选原型 | 4 步清晰心智流（选范式/导数据 → 核对审计 → 调美观 → 导出）、带实时预览缩略图的模板画廊 | 彻底解决科研人员“面对空白画布和一堆下拉菜单不知从何下手”的痛点，60 秒完成首次出图 | 严格线性向导不利于审稿返修时快速改单个参数；步骤必须支持非线性的自由跳转 | [Datawrapper](https://academy.datawrapper.de/) · [BioRender](https://www.biorender.com/) · [Flourish](https://flourish.studio/) |
| **9** | **`3D_brain` 素瓷（Porcelain Ceramic+）体系** | 暖石素瓷底面 `#f6f6f3`、纯白画纸 `#ffffff`、温润细线 `#dedfdb`、克制单强调色（素青 `#0f6c78` / 钴蓝 `#3b6cf6`）、暗房模式 `#1b2025`（画纸保持纯白 `#ffffff` 以保证色彩准确） | 全屏博物馆式画布、素缎分组井 `.settings-card`、原生 `.tactile-switch` 拨动开关、带实时摘要 `.disclosure-meta` 的单层折叠手风琴 | 保持 Studio 与 `3D_brain` 主站的家族血统统一；暖灰中性画布避免观察红蓝/紫黄色带时产生视觉同时对比错觉 | 当前 Studio 把 3D 机械键帽阴影滥用到了检视器内的每张色带和版式卡片上，重构时必须剥离 | 仓库：`src/taste-workbench.css`、`docs/pipeline.html` |
| **10** | **Arc / Craft / Notion 模块化轻静工作空间** | 柔和色阶分层、宽裕呼吸留白、可收折聚焦导轨、图形化预览卡片取代长串文字下拉框 | **图形缩略图预设画廊**（用极简小图展示 4 视角/6 视角/展开图/环形图/色带条）、一键收起侧栏 | 看一眼微型版式图就能在 200ms 内选中目标图型，彻底消灭“读 12 行中文下拉框”的疲劳 | 拒绝装饰性封面图、Emoji 或过宽 Bento 卡片，只吸收「图形缩略图选择器 + 可收折聚焦导轨」 | [Arc](https://arc.net/) · [Craft](https://www.craft.do/) |

### 从 10 套体系中提炼的 6 条 Studio 界面硬性设计法则
1. **画布占比铁律**：桌面端（`1440×900`）检视器展开时画布占比 **≥ 75%**（当前 v3 仅 `67.7%`），按 `⌘\` 折叠后 **≥ 92%**；暗房模式下论文画纸仍保持纯白 `#ffffff`（透明导出除外）以保障印刷对比度准确。
2. **每屏主控件上限 ≤ 5–7 个**：废除机械键帽全面铺墙的做法；把 3D 触感键帽严格限定在顶部/底部悬浮主按钮与「导出」主 CTA；检视器内部全面改为扁平素缎卡片 + 清晰强调色细边 + `.tactile-switch` + 单层 `.settings-accordion`（带实时摘要如 `180 mm · 600 DPI`）。
3. **选中即所调（Selection-Driven）**：点击画布上不同元素（脑视图 / 色条 / 标题与引线 / 空白画纸），检视器自动聚焦到该对象的核心属性，消灭跨 5 个标签页找按钮的割裂感。
4. **图形缩略图优先于文字下拉框**：图型范式（3D 皮层 / 皮层展开图 / 2D 矢量 / 小脑展开 / 海马展开 / 皮层下 / 玻璃脑 / 切片马赛克 / 环形连接图 / 矩阵）、脑表风格与感知均匀色带全部用干净的小图直选。
5. **诚实仪器与零伪按钮**：所有统计状态与物理标尺（`fs_LR 32k · 100/100 匹配 · 180×76 mm`）采用等宽无边框纯排版呈现，绝不套按钮外形。
6. **AI 与导出各归其位**：所有导出参数（SVG / 300–600 DPI PNG / 透明背景 / `.brainfig.json`）收拢进右上角唯一主按钮 `导出 ▾` 浮层；BYOK AI 升格为 `⌘K` 悬浮命令条/抽屉，默认隐藏 API 密钥配置表单。

### 3 套候选 Studio v4 界面架构对比（供评审决策）

| 维度 | 当前 Studio v3 | **方案 A：Apple Gallery Atelier** *(Apple 悬浮胶囊 + 贴边上下文检视器 + 底部模式栏)* | **方案 B：Guided Publication Studio** *(4 步顶部引导 + 左侧图型画廊 + 选区就地浮窗)* | **方案 C：Porcelain Precision Instrument** *(零常驻侧栏 93% 画布 + `⌘K` 中枢 + 底部仪器栏)* |
| :--- | :---: | :---: | :---: | :---: |
| `1440×900` 画布占比（开 / 合） | `67.7%` / `91.5%` | **`75.8%` / `93.4%`** | **`78.5%` / `94.0%`** | **`93.4%` 默认 / `73.3%` 固定** |
| 每态可见主控件数 | `14–16`（过载） | **`6`**（+ L2 折叠） | **`5`**（+ 选中浮窗） | **`5–7`**（按需抽屉） |
| 与 `3D_brain` 主站统一感 | 中 | **最高**（直承 `taste-workbench.css`） | 高 | 高 |
| 科研新手 60 秒上手度 | 中 | 高 | **最高** | 中高 |
| 审稿返修连续调参效率 | 中 | **很高** | 高 | **最高**（`⌘K` + 快捷键） |

---

## 第二部分：全领域脑可视化作图方式分类档案（10 大类 + 每类最优代表）

> 以下按神经影像国际顶刊（*Nature*、*Nature Neuroscience*、*Neuron*、*Nature Methods*、*NeuroImage*、*eLife*、*PNAS*）全量覆盖当前所有主流脑图作图范式，并为每一大类选定 **1 种最美观、最具信息传达力的代表方案** 纳入 Studio 蓝图。

| 大类 | 涵盖的全部现有作图方式（完整检索留档） | 典型文献 / 工具出处 | Studio 精选代表作（每类 1 种最优） | 为什么选它 & 纯前端输出形式 |
| :-: | :--- | :--- | :--- | :--- |
| **1. 3D 皮层表面** | Pial、Mid-thickness、White、Inflated、Very-Inflated、Sphere；4 视角（Lat/Med）、6 视角（+Dorsal/Ventral）、8 视角（+Ant/Post）、单半球小倍数、¾ 封面视角 | Dale/Fischl 1999; Glasser 2013/2016; `wb_view`; `surfplot` (Gale 2021); BrainNet Viewer (Xia 2013) | **`fs_LR 32k` 连续膨胀表面（Pial ↔ Inflated ↔ Very-Inflated）+ 素瓷/陶土凹陷 AO + BrainNet 紧排 4/6/8 视角** | 兼顾零反光色标保真与顶刊辨识度，支持紧排统一物理比例尺；**Hybrid SVG + 600 DPI PNG** |
| **2. 2D 皮层展开图（Flatmap）** | **HCP `fs_LR 32k` 5 切口双半球展开图**、FreeSurfer `cortex.patch.flat` + **`pycortex` 展开图**（含信号缺失斜线遮罩）、**Mollweide / Hammer-Aitoff 球面等面积投影** | Van Essen 2012; Glasser 2016 *Nature*; Gao et al. 2015 (`pycortex`); Huth 2016 *Nature*; Kang 2012 (Mollweide) | **HCP `fs_LR 32k` 双半球皮层展开图 × `pycortex` 级视觉工艺**（中性沟回底纹 + 矢量 ROI 轮廓 + 双编码透明阈值）+ 零字节 **Mollweide 等面积切换** | 一屏 100% 无遮挡展现全部皮层与深沟回，与现有 `fs_LR 32k` 顶点索引 1:1 严格一致；**2D 正交 WebGL + 纯矢量 SVG 边界叠层** |
| **3. 2D 皮层矢量轮廓图** | **`ggseg` 2D 矢量多边形轮廓**（Desikan-Killiany、Schaefer 100–400、Glasser 360、Destrieux 148、Yeo 7/17） | Mowinckel & Vidal-Piñeiro 2020 *AMPPS* (`ggseg`) | **`ggseg` 风格纯矢量 2D 皮层分区轮廓（DK / Schaefer / Glasser）** | 针对 CSV 脑区表（最高频场景）输出 100% 纯矢量 SVG、零光照色偏、单栏 89mm 极致锐利；**100% 纯矢量 SVG** |
| **4. 小脑展开图（Unfolded）** | 3D 小脑皮层网格、体素切面、**SUIT 小脑蝶形展开图（Lobules I–X + 裂隙线 + MDTB/Nettekoven 功能分区）** | Diedrichsen & Zotow 2015 *PLoS ONE* (`SUITPy`); King 2019 *Nat. Neurosci.*; Nettekoven 2024 *Nat. Commun.* | **SUIT 小脑展开图（`FLAT.surf.gii` + 沟回底纹 + 矢量叶裂隙线与标注）** | 小脑水平脑叶折叠极深，3D 几乎不可读；SUIT 是全领域公认唯一金标准，一图看清 I–X 叶与蚓部；**2D 正交 WebGL + 矢量裂隙 SVG** |
| **5. 海马展开图（Unfolded）** | 3D 卷曲海马体网格、冠状切面亚区标图、**HippUnfold / HippoMaps 规范 2D（前后轴 AP × 远近轴 PD）矩形展开图（Sub / CA1–4 / DG）** | DeKraker et al. 2018 *NeuroImage*; 2022 *eLife* (`hippunfold`); 2025 *Nat. Methods* (`HippoMaps`) | **HippUnfold 规范 2D AP×PD 展开带 + 亚区分界线 + 迷你 3D 折叠参照角标** | 把极难观察的 C 形螺旋海马展开为直观矩形图，直接揭示长轴与亚区梯度；网格极轻量；**纯矢量 SVG（亚区表）/ 轻正交 WebGL（顶点图）** |
| **6. 皮层下与解剖拆解** | **ENIGMA 孤立 14 核团 4 视角**、**`ggseg` `aseg` 2D 矢量皮层下轮廓**、半透明皮层包裹核团、**3D 爆炸拆解视图**、四分之一/矢状切开图（Cutaway） | Larivière 2021 *Nat. Methods* (ENIGMA); Tian 2020 *Nat. Neurosci.*; Mowinckel 2020 (`ggseg`); Bryant 2026 *Aperture Neuro* | **ENIGMA-Context 混合范式：2D `aseg` 纯矢量皮层下轮廓 + 3D 核团（含极淡 Fresnel 轮廓参照 / 爆炸拆解切换）** | 兼顾单栏紧凑矢量排版（纯 SVG）与 3D 空间位置锚定，解决半透明灰雾冲淡核团色标的问题 |
| **7. 玻璃脑与 3D 连接组** | **Nilearn / SPM 2D 正交矢量 MIP 玻璃脑**（`ortho` / `lyrz`）、BrainNet 均匀透明玻璃脑、**Fresnel X-Ray 沟回玻璃脑**、3D 节点-连边连接组（球大小=度、边色=正负权重/虚线） | Abraham 2014 (Nilearn); Xia 2013 (BrainNet Viewer); Fanton & Thompson 2023 (NetPlotBrain); Rorden (Surf Ice) | **双态玻璃脑：3D Fresnel 磨砂玻璃脑 + 节点连边连接组**（v3 已有引擎！）**＋ 2D 正交矢量 MIP 玻璃脑** | 3D Fresnel 彻底消除中心雾化，2D `lyrz` 矢量轮廓满足 fMRI/元分析峰值与坐标点紧凑出图；**Hybrid SVG + 600 DPI PNG** |
| **8. 2D 体素多片层切片图** | 三向十字正交切面（Ortho）、**多片层轴向/冠状马赛克条带（Mosaic）**、**Allen (2012)/Taylor (2023) 双编码透明阈值切片**、3D 切面混合剖切（Cut-Plane）、素瓷标签切片 | Allen 2012 *Neuron*; Taylor 2023 *NeuroImage*; MRIcroGL `gl.mosaic`; Nilearn `display_mode='z'` | **MNI152 T1w 底图双编码多片层马赛克（1×8 / 2×5）+ 左侧矢状定位引导图（Scout）+ 矢量显著性轮廓** | 复用 `main` 已上线的 `mni152-t1w-1.5mm.nii.gz`，零黑边紧排 + 矢状切线刻度 + 纯矢量 Marching-Squares 显著性边界 |
| **9. 关系图与统计伴生图** | **2D 环形连接图（Circular Connectogram / Bundled Chord）**、**模块分块邻接矩阵（支持上下三角对比）**、力导向拓扑图、**Margulies 主梯度散点 + 极点小脑图**、**Yeo-7 雷达/雨云分布 + Spin-Test 散点** | Irimia 2012; Holten 2006; Power 2011; Schaefer 2018; Margulies 2016 *PNAS*; Hansen 2022 *Nat. Neurosci.*; Allen 2019 (Raincloud); Alexander-Bloch 2018 | **三大 100% 纯矢量 SVG 范式：① 左右对称层级捆绑环形连接图；② Yeo 模块分块/双三角矩阵；③ Yeo-7 伴生统计卡片（雷达 ↔ 雨云条形）** | 0 额外静态资产、0 3D 遮挡、与既有 `.node/.edge`/Schaefer CSV 直接联动，瞬间产出顶刊 Fig.2/3 级别矢量图 |
| **10. 白质纤维束与跨物种参照** | DEC 方向彩虹色流线、**光纤环境光遮蔽（Fiber AO）管状分束高亮**、薄层切面裁切流线、**pyAFQ/BUAN 沿束指标曲线（Along-Tract Profile）**、**Brainrender 风格小鼠 CCFv3 / 猕猴 NMT v2.1 参照图** | Pajevic 1999; Yeh 2022 (HCP-1065); Eichelbaum 2013 (LineAO); Yeatman 2012 / Kruper 2021 (pyAFQ); Claudi 2021 *eLife* (Brainrender); Jung 2021 (NMT v2) | **① AO 管状纤维束 + 银雾聚光 + 沿束 1D 矢量剖面曲线；② Brainrender 风格半透明 `root` 轮廓小鼠/猕猴 + 立体定位毫米标尺** | 全部基于仓库已有的 `HCP-1065 BRNTRK02`（含预烘焙 AO）、`mouse-ccfv3` 与 `macaque-nmt2` |

---

## 第三部分：顶刊排版物理尺寸与科学编码护栏标准（与 `scientific-plotting.md` 完全对齐）

| 期刊体系 | 单栏宽度 | 1.5 / 2 栏宽度 | 双栏 / 全栏宽度 | 面板标号规范 | 正文/刻度字号 | 字体与数学符号规范 |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| ***Nature* 系列** | `89 mm` | `120–136 mm` | `183 mm` | 小写加粗 **`a, b, c`** (`8 pt`) | `6.5–7 pt` | Helvetica / Arial **全标签加粗**；*$r$*, *$p$*, *$t$*, *$d$*, *$\beta$*, *$c$*′ **加粗斜体**；真减号 `−` |
| ***Cell / Neuron*** | `85 mm` | `114 mm` | `174 mm` | 大写加粗 **`A, B, C`** (`8.5 pt`) | `6.5–7.5 pt` | Arial / Helvetica，线宽 `≥ 0.25 pt`，`600 DPI` 组合图 |
| ***Science*** | `55 mm` | `120 mm` | `175 mm` | 大写加粗 **`A, B, C`** (`8 pt`) | `6–7 pt` | Helvetica / Arial |
| ***NeuroImage*** | `90 mm` | `140 mm` | `190 mm` | 大写加粗 **`A, B, C`** (`8.5 pt`) | `6.5–7.5 pt` | Arial / Helvetica |
| **汇报 / 海报** | `338.7 mm` *(16:9)* | — | `260 mm` *(A0 栏)* | 大写加粗 **`A, B, C`** (`18 pt`) | `14 pt` | 支持纯白与暗房两种演示背景 |

### 强制科学编码护栏（默认开启）
- **感知均匀色带 + 禁用彩虹色** *(Crameri et al., 2020, Nat. Commun.)*：保留 `RdBu_r`、`vik`、`batlow`、`viridis`、`plasma`、`porcelainBlue`，新增 Crameri **`roma`**、**`bam`**、**`lipari`** 与 **`cividis` / `magma` / `icefire`**，以及 **`yeo7_official` / `yeo7_porcelain` / `okabe_ito`** 离散分类色板；严禁 `jet`/`rainbow`。
- **双编码透明阈值 + 2D 效应×确定性图例** *(Allen 2012 Neuron; Taylor 2023 NeuroImage)*：色相表效应量、透明度表统计显著性、高对比度自适应轮廓标出显著簇（区分 `$p$`、`$p_{\text{FDR}}$`、`$p_{\text{FWE}}$`、`$q$`、`$p_{\text{spin}}$`），并升级为真正的 2D Effect × Certainty 图例框。
- **色觉缺陷实时校验** *(Machado et al., 2009)*：一键模拟红绿/蓝黄色弱，并在自定义 3 段色标时自动做 Oklab 亮度单调性告警。
