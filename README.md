# 3D_brain

交互式三维脑区图谱、体素切片与文献功能探索工具（纯前端离线可运行，支持在线多图谱按需加载）。

- **在线体验（Cloudflare Pages）**：https://3d-brain.pages.dev/
- **四引擎独立逐体素交叉检验报告**：https://3d-brain.pages.dev/verify.html（支持下载离线单文件版报告与独立复现脚本）
- **技术路线交互式说明**：https://3d-brain.pages.dev/pipeline.html

## 核心特性

- **全屏空间画布与悬浮毛玻璃 HUD**：默认全屏沉浸式浏览三维大脑，支持「暖石浅灰 / 纯白画廊 / 曜石深色 / 自定义」画布，深浅画布自动适配毛玻璃皮肤与体素切片亮度。
- **四个平级探索入口（底部空间 Dock）**：
  - **从脑区开始**：浏览与检索解剖 / 功能分区（内置 10 套标准图谱，含 9 套灰质体积图谱：Harvard–Oxford 139 区、AAL3 166 区、Brainnetome 246 脑网络组、Glasser 360、Brodmann 78 区、Schaefer 2018 100/200 分区、Desikan–Killiany 83 区、Destrieux 2009 148 区，以及 1 套高保真白质流线图谱：HCP-1065 群体平均白质纤维束 46 束，配带脑沟回细节的半透明 MNI152 皮层玻璃脑）；支持鼠标悬停聚光预览档案、点击固定与按纤维分类点亮。
  - **从网络开始**：一键切换 Yeo 7 / Yeo 17 脑网络胶囊并实时点亮三维脑区。
  - **从坐标点开始**：精密单点坐标探针（十字准星），点击三维脑区或切片任意点落下坐标针，自动展开跨图谱同点对照，并明确标注「所属脑区功能参考（非单点局部解码）」。
  - **从功能开始**：基于预计算文献统计关联（signed z + BH 双校正）反向绘制整脑功能热图与排名抽屉。
- **可开关三向体素切片**：右上角「切片」按钮按需滑出/关闭轴向、冠状、矢状三向切片，浅色模式下采用清透浅灰白底色，选中脑区以主题色高亮。
- **精细显示控制与网格简化**：
  - 5 套内置高亮主题色一键联动切换（晴空钴蓝 / 暖陶珊瑚 / 鸢尾紫蓝 / 琥珀暖金 / 清岚翠绿）。
  - 双侧显示支持左右半球间距调节与一键分开/合拢；支持**脑区拆解（爆炸视图）**模式，一键或滑动 `0%–100%` 按原形态均匀拉开各脑区间距；深部核团选中或手动开启透视时支持 `5%–50%` 周围外壳不透明度实时调节。
  - 参考 `nii2mesh` 的边界保持 QEM 边折叠网格简化（`100% / 75% / 50% / 25%`），跨脑区共同边界保持无缝且不改变原始体素、切片与统计数值。
- **差异化离线交互音效**：基于 Web Audio 程序合成（无外部音频依赖），区分皮层脑区、深部核团、坐标探针落点、网络点亮与功能热图，可一键静音。
- **自定义数据导入、原始图谱直下与完整性校验**：支持本地导入 NIfTI（`.nii` / `.nii.gz`）、名称表（CSV/TSV/LUT）、外部对齐曲面（`.ply` / `.obj` / `.stl`）及 GIfTI / CIFTI 表面标签；导入已配准的 MNI152 标签图谱时，按需拉取约 2.8 MB 云端 NeuroStore 2026-11 文献索引与 Yeo 7/17 模板，并在浏览器后台线程本地秒级完成 Yeo 网络覆盖与双校正文献功能解码（图谱永不上传服务器，结果自动缓存并支持导出 `.brainatlas.zip` 保存包）；同时支持直接从网页导出底层原始 `.nii.gz` 图谱、查看与复制浏览器端实时校验的 **SHA-256 哈希**、以及导出脑区 `.obj`、三维截图 `.png`、双语名称表 `.csv` 与溯源包。
- **跨软件独立逐体素精度检验**：全部内置图谱均经 **FSL 6.0.4 (`fslmaths` / `FSLeyes`)**、**MRIcroGL**、**SimpleITK** 与 `3D_brain` 自身四引擎交叉核验（原生网格 7/7 逐体素 `0 / 5,952,942` 差异、跨图谱 `2,480 / 2,480` 坐标盲测 `100.000%` 一致），完整对比图与可复现脚本见 [在线检验报告](https://3d-brain.pages.dev/verify.html) 与 `scripts/verify-all-atlases.py`。
- **内置意见反馈入口**：右上角「反馈」按钮支持在站内直接填写并提交功能建议、问题反馈或图谱译名勘误，无需离开页面。
- **桌面级即时可得性（PWA / 离线秒开 / 直达链接）**：支持安装为独立桌面应用（含离线缓存、系统右键快捷入口、拖入或双击本地 `.nii / .nii.gz / .brainatlas.zip` 打开）；支持 URL 直达定位（如 `?mni=-42,18,24`、`?atlas=aal3&region=41`、`?q=海马`）、浏览器地址栏 OpenSearch 快捷查询、记住上次使用图谱与卡片一键复制分享链接。

## 内置图谱来源、标准空间与配准说明

内置 10 套标准图谱（9 套灰质体积 + 1 套 HCP-1065 真实 3D 纤维流线）统一以 **`MNI152NLin6Asym`** 为跨图谱对照基准（`Destrieux 2009` 保留其原始 `76 × 93 × 76` 2 mm 紧凑仿射网格）。所有原始下载文件均在构建脚本与各自 `SOURCES.md` 中固定 **SHA-256** 校验值与上游提交号。

### 1. 图谱来源与处理总表

| 图谱 | 分区数 | 原始下载来源 | 来源属性 | 上游原始标准空间 | 本项目空间处理方式 | 溯源文档 |
| :--- | ---: | :--- | :--- | :--- | :--- | :--- |
| **Harvard–Oxford 组合**（皮层 + 皮层下 + 小脑） | 139 | [FSL 官方 GitLab](https://git.fmrib.ox.ac.uk/fsl/data_atlases/-/tree/0710b98b574ac89f91cfac0a47eb95cc21f034a9)（`maxprob-thr25-2mm`） | 软件官方一手源 | `MNI152NLin6Asym`（2 mm） | **无空间变换**；原网格保留，皮层 48 区按 `X` 坐标分左右 | [SOURCES.md](./public/atlases/anatomical-mni152/SOURCES.md) |
| **Schaefer 100**（7 网络） | 100 | [CBIG 官方 GitHub](https://github.com/ThomasYeoLab/CBIG/tree/master/stable_projects/brain_parcellation/Schaefer2018_LocalGlobal/Parcellations/MNI) | 原作者一手源 | `MNI152NLin6Asym`（2 mm） | **无空间变换**；官方原文件字节未修改 | [sources.md](./public/demo/sources.md) |
| **Schaefer 200**（7 网络） | 200 | CBIG 官方 GitHub（提交 `634f6766...`） | 原作者一手源 | `MNI152NLin6Asym`（2 mm） | **无空间变换**；官方原文件字节未修改 | [SOURCES.md](./public/atlases/schaefer200/SOURCES.md) |
| **Brainnetome 246** | 246 | [INCF Scalable Brain Atlas](https://scalablebrainatlas.incf.org/templates/BNA/source/BN_Atlas_274_noCb_uint16.nii.gz) + 官网 LUT | 权威机构官方镜像 | `MNI152NLin6Asym`（1.25 mm） | **仅仿射最近邻降采样**（1.25 mm → 2 mm，无非线性形变） | [SOURCES.md](./public/atlases/brainnetome246/SOURCES.md) |
| **Glasser 360**（HCP-MMP1.0） | 360 | [AFNI 体积版 FSL 适配仓库](https://github.com/mbedini/The-HCP-MMP1.0-atlas-in-FSL)（提交 `8706d2d3...`，上游源自 NIH AFNI） | 社区标准体积适配\* | `MNI152NLin2009cAsym`（1 mm） | **跨模板非线性逆位移场 + 单次最近邻重采样**（2009c → NLin6 2 mm） | [SOURCES.md](./public/atlases/glasser360/SOURCES.md) |
| **Brodmann**（Pijnenburg 2021） | 78 | [NIH AFNI 官方图谱库](https://afni.nimh.nih.gov/pub/dist/atlases/afni_atlases_dist/Brodmann_pijn_afni.nii.gz) | 软件官方一手源 | `MNI152NLin2009cAsym`（1 mm） | **跨模板非线性逆位移场 + 单次最近邻重采样**（2009c → NLin6 2 mm） | [SOURCES.md](./public/atlases/brodmann/SOURCES.md) |
| **AAL3 (v1)** | 166 | [OXCNS 官方 SPM12 发布包](https://www.oxcns.org/AAL3v1_for_SPM12.zip) | 原作者一手源 | `Colin27` 单人脑（SPM12 2 mm 网格） | **无空间变换**；保留原始 2 mm 体素与仿射矩阵，仅规范头信息 | [SOURCES.md](./public/atlases/aal3/SOURCES.md) |
| **Destrieux 2009**（a2009s） | 148 | [NITRC / Nilearn 官方包](https://www.nitrc.org/frs/download.php/11942/destrieux2009.tgz) | 主流工具包官方源 | 广义 `MNI152`（2 mm，原版为 `fsaverage` 表面） | **无空间变换**；保留原始 `76×93×76` 2 mm 体素与仿射矩阵 | [SOURCES.md](./public/atlases/destrieux2009/SOURCES.md) |
| **Desikan–Killiany**（aparc+aseg） | 83 | [`abagen` 官方 GitHub](https://github.com/rmarkello/abagen/blob/main/abagen/data/atlas-desikankilliany.nii.gz)（Markello et al., 2021） | 主流工具包随附源 | 未显式标注子版本的 `MNI152`（1 mm，实测特征偏 `2009cAsym`） | **仅仿射最近邻降采样**（1 mm → 2 mm，无非线性形变） | [SOURCES.md](./public/atlases/desikan-killiany/SOURCES.md) |
| **HCP-1065 白质纤维束（流线 · 46 束）** | 46 | [Fiber Data Hub / GitHub Release](https://brain.labsolver.org/hcp_trk_atlas.html)（Yeh, 2022, *Nat. Commun.*，`hcp1065_avg_tracts_tt.zip`） | 原作者一手源 | `ICBM152 2009a Nonlinear Asymmetric`（3D 纤维流线） | **TemplateFlow 非线性复合变换逐点映射**至 `MNI152NLin6Asym`，无偏确定性均匀抽样 + 零平滑纯弧长重采样（9,844 条细丝流线 + Pajevic–Pierpaoli 标准 DEC + 离线 Fiber AO + 带脑沟回皮层玻璃脑外壳） | [SOURCES.md](./public/atlases/hcp1065-tracts/SOURCES.md) |

> \*HCP-MMP1.0（Glasser et al., 2016）原作者仅发布 `fs_LR 32k` 皮层表面版，未发布官方体积版；将表面图谱投影到任何三维体积网格在脑沟两侧都会引入固有定位不确定性（Coalson et al., 2018, *PNAS*）。另外，`AAL3`、`Destrieux 2009`、`Desikan–Killiany` 在构建时未执行跨模板非线性形变（其中 `AAL3` 为学界通用的 `Colin27` 单人脑 SPM12 网格）。

### 2. 跨模板非线性空间变换方法（Glasser 360 & Brodmann）

在 10 套内置图谱中，对上游明确位于 `MNI152NLin2009cAsym` / `ICBM152 2009a` 的 `Glasser 360`、`Brodmann`（体素图谱）与 `HCP-1065`（3D 纤维流线）执行了跨模板非线性空间变换（使用 TemplateFlow 预计算的复合变换，而非从零重跑配准优化）。

- **为何未直接使用 `6Asym_from-2009c` 文件**：TemplateFlow 上游 S3 当前分发的 `tpl-MNI152NLin6Asym_from-MNI152NLin2009cAsym_mode-image_xfm.h5`（MD5 `b7130989291ddb85642e19940aaec4c1`）存在已知方向反转问题（见 [`templateflow/tpl-MNI152NLin6Asym#9`](https://github.com/templateflow/tpl-MNI152NLin6Asym/issues/9)），其内部实际编码的是 `NLin6Asym → 2009cAsym` 变换，直接套用会使对齐精度低于恒等重采样。
- **实际求逆与重采样步骤**（实现见 [`scripts/atlas_data_io.py`](./scripts/atlas_data_io.py)，基于 `SimpleITK 2.4.1`）：
  1. 下载并校验方向正确的官方正向复合变换 [`tpl-MNI152NLin2009cAsym_from-MNI152NLin6Asym_mode-image_xfm.h5`](https://templateflow.s3.amazonaws.com/tpl-MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_from-MNI152NLin6Asym_mode-image_xfm.h5)（MD5 `1f9b29f2d5cb898cc97243fe92ee9304`，SHA-256 `2e3869a07b96aec406e0419ca2e434afc54882d37cc212b933b139d1b63a4dfe`）。
  2. 使用 `sitk.TransformToDisplacementField` 在 `MNI152NLin2009cAsym` 1 mm 网格（`193 × 229 × 193`）上将 **4×4 仿射矩阵与非线性位移场** 合并为单一 `float64` 总位移场。
  3. 使用 `sitk.InvertDisplacementField` 迭代数值求逆（`maximumNumberOfIterations=50`, `maxErrorToleranceThreshold=0.01`, `meanErrorToleranceThreshold=0.0001`, `enforceBoundaryCondition=False`）。
  4. 使用 `sitk.Resample(..., sitk.sitkLinear)` 将物理 LPS 逆位移向量转移到 `MNI152NLin6Asym` 1 mm 网格（`182 × 218 × 182`，两套 1 mm 模板体素中心重合），以 `float32` 缓存为 `.nii.gz` 位移场。
  5. 使用 `sitk.Resample(..., sitk.sitkNearestNeighbor)` 对原始离散标签图执行**单次最近邻重采样**至 FSL 2 mm 网格（避免标签插值），并断言 **0 丢区**（Glasser `360/360`、Brodmann `78/78`）及逐区左右半球 `mean_x` 符号正确。

- **三步量化校验结果**（由 [`scripts/verify-2009c-warp.py`](./scripts/verify-2009c-warp.py) 生成）：

| 验证指标（`2009cAsym → NLin6Asym`） | 旧版反向 `.h5` | 恒等重采样（`identity`） | 当前数值逆位移场 |
| :--- | ---: | ---: | ---: |
| 1 mm T1w 脑内相关性 `r` | `0.6605` | `0.7824` | **`0.9112`** |
| 1 mm 脑掩模 Dice | `0.9427` | `0.9677` | **`0.9729`** |
| 物理 LPS 轴 Jacobian 行列式范围（无折叠需 `> 0`） | — | — | **`0.5865 – 1.9418`** |
| 全脑往返平均误差（`NLin6→2009c→NLin6` / `2009c→NLin6→2009c`） | — | — | **`3×10⁻⁸ mm` / `0.0092 mm`** |
| Glasser 360 落入原生 `Schaefer100` 皮层比例 / Dice | `80.94%` / `0.7851` | `90.49%` / `0.8490` | **`94.56%` / `0.8560`** |
| Brodmann 78 落入原生 `Schaefer100` 皮层比例 / Dice | `80.60%` / `0.6349` | `92.26%` / `0.7013` | **`96.00%` / `0.6959`** |

> 注：单图谱三维 Mesh 在各自体素索引空间做高斯平滑与六四面体等值面提取（marching tetrahedra），再乘文件自带 `sform`/`qform` 仿射矩阵映射至世界毫米坐标，因此单图谱内部渲染与切片完全自洽；若输入来自 `2009cAsym` 或其他 MNI 子版本的文献坐标，可能存在约 1–3 mm 边界偏移，坐标面板会同步列出周围 `±3` 体素的邻近候选脑区与毫米距离供参考。

### 3. 图谱预处理与验证脚本（`scripts/`）

所有离线下载、空间变换、质检与预计算脚本均保存在仓库的 [`scripts/`](./scripts/) 目录（原始下载包与中间位移场缓存到 `.gitignore` 忽略的 `.cache/` 目录）：

| 脚本 | 作用 |
| :--- | :--- |
| [`scripts/atlas_data_io.py`](./scripts/atlas_data_io.py) | 共享 SHA-256/MD5 校验下载，以及 TemplateFlow `2009cAsym → NLin6Asym` 数值逆位移场生成与缓存 |
| [`scripts/prepare-glasser360.py`](./scripts/prepare-glasser360.py) | 重建 `Glasser 360` 2 mm 体积图谱、双语清单、Yeo 7/17 覆盖、`SOURCES.md`，并触发功能解码 |
| [`scripts/prepare-brodmann.py`](./scripts/prepare-brodmann.py) | 重建 `Brodmann 78` 2 mm 体积图谱、双语清单、Yeo 7/17 覆盖、`SOURCES.md`，并触发功能解码 |
| [`scripts/verify-2009c-warp.py`](./scripts/verify-2009c-warp.py) | 执行 T1w 相关性、Jacobian/往返误差、图谱对齐三步验证，并输出五切面叠加 QC 图 |
| [`scripts/prepare-extra-atlases.py`](./scripts/prepare-extra-atlases.py) | 构建 `AAL3`、`Brainnetome 246`、`Schaefer 200`、`Desikan–Killiany`、`Destrieux 2009` 及 Yeo 覆盖计算 |
| [`scripts/prepare-hcp1065-tracts.py`](./scripts/prepare-hcp1065-tracts.py) | 从官方 HCP-1065（Yeh 2022）无偏均匀抽样 46 束 3D 纤维流线（零平滑纯弧长重采样），经 TemplateFlow 非线性变换至 `MNI152NLin6Asym` 并烘焙 3D 纤维 AO 编码为 `BRNTRK02` |
| [`scripts/build-glass-brain.mjs`](./scripts/build-glass-brain.mjs) / [`scripts/extract-gyral-glass-brain.py`](./scripts/extract-gyral-glass-brain.py) | 从 TemplateFlow `tpl-MNI152NLin2009cAsym` T1w 脑实质提取带脑沟回与小脑/脑干的封闭皮层表面，经官方非线性形变严格对齐至 `MNI152NLin6Asym` 并 QEM 简化封装为 `public/surface/mni152-glass-brain.bin.gz` |
| [`scripts/glasser-functional.mjs`](./scripts/glasser-functional.mjs) | 调用浏览器解码核心与 [`scripts/compute-functional-associations.py`](./scripts/compute-functional-associations.py)（SciPy Fisher 精确检验）生成 `functional-associations.json` |
| [`scripts/build-nomenclature.py`](./scripts/build-nomenclature.py) | 重建跨图谱双语解剖术语与坐标检索库 `public/nomenclature/brain-nomenclature.json` |

复现 `Glasser 360` / `Brodmann` 空间变换与验证（需 Python 依赖 `SimpleITK`、`numpy`、`scipy`、`matplotlib`）：

```bash
python scripts/prepare-glasser360.py
python scripts/prepare-brodmann.py
python scripts/verify-2009c-warp.py
python scripts/build-nomenclature.py
npm run build
```

## 本地开发与测试

```bash
npm install
npm run build
npm test
npm run dev
```

默认本地预览地址：`http://127.0.0.1:4173`

## 数据来源与许可

- **本项目源码**：采用 [MIT License](./LICENSE) 开源。
- **内置图谱与第三方依赖**：内置解剖图谱、标准皮层模板、纤维束流线、Yeo 网络参照与第三方开源库均保留其原始上游许可协议，完整清单详见 [docs/THIRD_PARTY_LICENSES.txt](./docs/THIRD_PARTY_LICENSES.txt) 及各图谱目录下的 `SOURCES.md`。
- **免责声明**：本项目用于科研可视化探索与教学参考，不作为临床诊断工具。
