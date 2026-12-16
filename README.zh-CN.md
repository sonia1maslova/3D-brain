[English](./README.md) · **简体中文**

# 3D_brain

**便携式纯前端三维人脑图谱、体素切片与文献功能解码工作台**（打开浏览器即用，支持离线单文件与 PWA 桌面端，数据永不上传服务器，全部内置图谱公开原始来源、处理脚本及 `MRIcroGL` 多视角实拍对照）。

> 解决传统脑影像软件环境繁重、多套人脑灰质图谱坐标割裂，以及「问大模型脑区功能缺乏文献依据」的痛点——以 **9 套国际标准人脑灰质解剖 / 功能分区图谱** 为核心，让你在电脑、平板、手机或 Zotero 阅读文献时随时打开，所有脑区功能关联均来自 **NeuroStore 2026-11（17,977 篇真实研究）** 双重校正统计，拒绝生成式幻觉。

- **在线体验 · 主应用（3D 人脑灰质图谱工作台）**：https://3d-brain.pages.dev/
- **图谱来源与渲染对照（官方原源、处理脚本与 `MRIcroGL` 随机脑区多视角实拍）**：https://3d-brain.pages.dev/verify.html
- **实现原理速览（极简关键词与交互示意）**：https://3d-brain.pages.dev/pipeline.html
- **配套文档与科研伴侣**：[快速使用手册](./3D_brain-用户手册.md) · [Zotero 7–11 伴侣插件 v1.1.3](./zotero-plugin/README.md) · [MIT License](./LICENSE)

![3D_brain 人脑灰质主工作台：素白瓷雕 3D 人脑、脑区档案与配色统一的三向体素切片](./assets/screenshots/01-main-atlas-slices.png)

---

## 四大核心探索特征（与底部空间 Dock 一一对应）

`3D_brain` 围绕神经科学、心理学与医学影像最常见的四种查询路径，将全部人脑灰质分析能力收束为四个平级入口：

1. **从脑区开始（解剖 / 功能分区浏览与立体拆解）**
   - 内置 **9 套标准人脑灰质图谱**（Harvard–Oxford 139、AAL3 166、Brainnetome 246、Glasser 360、Brodmann 78、Schaefer 100/200、Desikan–Killiany 83、Destrieux 2009 148），支持中英文名称与别名检索、悬停聚光预览档案、多脑区叠加选择与 **0%–100% 立体爆炸拆解视图**；
   - 右侧**三向体素切片（轴向 / 冠状 / 矢状）与 3D 大脑着色实时同步**：默认素白高亮下呈无色相四级素瓷微灰阶与单侧微边界，柔和分区、图谱原色、脑网络与功能热图下全部一致联动，且绝不改变底层最近邻体素采样。
2. **从网络开始（Yeo 7 / Yeo 17 脑网络空间映射）**
   - 一键切换 **Yeo 7 / Yeo 17** 标准脑网络胶囊，按各脑区与目标网络的空间重叠占比，在三维人脑与三向切片上同步渐变点亮对应分区。
3. **从坐标点开始（精密单点 MNI152 探针与跨图谱对照）**
   - 切换十字准星探针在 3D 大脑或三向切片任意点落针（或直接输入 MNI152 坐标如 `-42, 18, 24`），自动列出同一点在全部标准人脑图谱中的精确归属与周围 `±3` 体素邻近候选，并明确区分坐标命中与所属脑区 ROI 功能参考。
4. **从功能开始（17,977 篇真实文献反向全脑解码）**
   - 基于 **NeuroStore 2026-11**（17,977 篇有效非静息态研究 × 41 个 Cognitive Atlas 标准认知概念），通过 Pearson 卡方与 Fisher 精确检验双 BH 校正（`q < 0.05`）反向绘制全脑功能热图与显著脑区排名，每条结果附真实论文依据；导入用户本地 MNI152 标签图谱时，在浏览器后台线程秒级完成解码且数据永不上传。

---

## 核心功能画廊（人脑灰质主打）

| AAL3 人脑灰质三维爆炸拆解视图（零篡改原始体素与统计） | NeuroStore 2026-11「工作记忆」17,977 篇文献双校正热图 |
| :---: | :---: |
| ![AAL3 人脑灰质爆炸拆解视图](./assets/screenshots/02-exploded-view.png) | ![工作记忆文献功能热图与显著脑区排名](./assets/screenshots/04-functional-heatmap.png) |

**图谱来源公开与多视角实拍对照（`3D_brain` vs `MRIcroGL` · 全部 11 套体积图谱随机均匀抽样）**

![3D_brain 与 MRIcroGL 随机脑区多视角实拍对照](./assets/screenshots/06-verify-comparison.png)

### 延伸拓展：白质纤维流线与动物脑

在人脑灰质主线工作台之外，项目亦提供两项附加拓展能力供相关方向按需切换：
- **HCP-1065 群体平均白质纤维束（46 束）**：在主应用图谱菜单内切换，配带脑沟回细节的半透明 MNI152 皮层玻璃脑；
- **动物脑图谱独立入口**（https://3d-brain.pages.dev/animal/）：附加支持小鼠 Allen CCFv3（Bregma 立体定位）与猕猴 NMT v2.1（EBZ 立体定位）。

| 拓展 · HCP-1065 46 束白质纤维流线与玻璃脑 | 拓展 · 动物脑入口 `/animal/`（小鼠 Allen CCFv3） |
| :---: | :---: |
| ![HCP-1065 白质纤维流线与皮层玻璃脑](./assets/screenshots/03-hcp1065-white-matter.png) | ![小鼠 Allen CCFv3 动物脑与素瓷三向切片](./assets/screenshots/05-animal-brain.png) |

---

## 本地一条命令启动

环境要求：Node.js `20+`（便携运行，无需后端数据库或任何 API 密钥）。

```bash
npm install && npm start
```

首次运行 `npm start` 会自动构建并启动本地预览服务，默认地址：`http://127.0.0.1:4173`（支持 `/` 主应用、`/verify.html` 图谱来源与渲染对照、`/pipeline.html` 实现原理速览与 `/animal/` 拓展动物脑）。

常用开发、测试与打包命令：

| 命令 | 说明 |
| :--- | :--- |
| `npm start` | 一键启动本地预览（若 `dist/` 尚未构建则自动先构建；支持 `--rebuild` 强制重建） |
| `npm run build` | 重新打包离线单文件、多图谱 Web 站点与静态资源，并执行内置图谱 SHA-256 校验 |
| `npm test` | 运行全量自动化单元测试（当前 `406/406` 通过，覆盖体积采样、坐标、平滑、切片联动、文献解码、来源对照页、纤维、动物脑、Zotero 与打包脱敏） |
| `npm run dev` | 直接启动本地预览服务（跳过构建检查） |
| `npm run build:zotero` | 构建 Zotero 7–11 科研伴侣插件 `.xpi` |
| `npm run package:submission` | 生成剔除 `node_modules`/构建冗余并经密钥隐私扫描的干净源码备份 ZIP |

---

## 技术栈总览

| 层级 | 核心技术与实现 |
| :--- | :--- |
| **前端架构与三维渲染** | 原生 ES Modules（零重框架）+ `Three.js 0.185` + Marching Tetrahedra 等值面提取 + 参考 `nii2mesh` 的边界保持 QEM 网格简化 |
| **医学影像与二进制编解码** | `nifti-reader-js 0.8` + `fflate 0.8`（纯浏览器本地读写 `.nii`/`.nii.gz`、GIfTI/CIFTI、`BRNTRK02` 纤维流线与 `.brainatlas.zip`） |
| **并行计算、缓存与交互** | 双 Web Worker（`src/mesh-worker.js` 并行网格构建 + `src/analysis-worker.js` 本地文献与 Yeo 网络解码）+ `IndexedDB` 网格缓存 + 切面两层缓存 + Web Audio 程序合成音效 + PWA Service Worker |
| **科研生态扩展** | Zotero 7–11 侧边栏伴侣插件 `v1.1.3`（PDF 划选 MNI/立体定位坐标或脑区自动联动 3D 高亮） |
| **构建、测试与部署** | `esbuild 0.25` + Node 原生 `node:test`（406 项测试）+ `playwright-core` 跨端视觉验收 + Cloudflare Pages / GitHub Pages 纯静态托管 |
| **离线科研管线与对照** | Python（`SimpleITK 2.4.1` / `NumPy` / `SciPy` / `NiMARE`）+ `MRIcroGL` 3D 玻璃脑与多切面实拍对照管线 |

---

## 近期核心升级亮点

相对早期单套人脑灰质图谱原型，`3D_brain` 围绕人脑灰质科研工作流完成了系统化迭代：

1. **9 套人脑灰质全覆盖与 3D/切片视觉统一**：扩展至 9 套主流人脑灰质解剖与功能图谱，重构三向体素切片使其与 3D 脑 5 种着色状态（素白高亮 / 柔和分区 / 图谱原色 / Yeo 网络 / 文献功能热图）实时同步——素白下呈温润素瓷微灰阶，热图下保留定量数值并用高对比度描边标记选区。
2. **便携性能与移动端体验重塑**：重构多 Worker 并行网格构建、IndexedDB 网格缓存、切面标签缓存与统计按需懒加载，同步升级移动端 HUD、多脑区叠加与温润触感 Web Audio 音效。
3. **科研阅读闭环（PWA + Zotero v1.1.3）**：支持安装为便携离线桌面端与 URL 参数直达定位，Zotero 伴侣插件升级至 `v1.1.3`，支持阅读 PDF 划选坐标/脑区时自动匹配并切换人脑图谱。
4. **透明可查的来源对照与拓展支持**：新增原始 `.nii.gz` 网页直下与浏览器实时 **SHA-256 校验**，上线极简两段式 [图谱来源与渲染对照页](https://3d-brain.pages.dev/verify.html)（公开全部 12 套图谱官方出处、仓库文件与处理脚本，并对 11 套体积图谱按固定种子空间均匀随机抽样 3 个脑区，提供 `3D_brain` 与 `MRIcroGL` 四视角 3D / 多切面同屏对照），并延伸提供 HCP-1065 白质纤维流线与小鼠/猕猴动物脑拓展模块。

---

## 完整特性细节

- **全屏空间画布与悬浮毛玻璃 HUD**：默认全屏沉浸式浏览三维大脑，支持「暖石浅灰 / 纯白画廊 / 曜石深色 / 自定义」画布，深浅画布自动适配毛玻璃皮肤与体素切片亮度。
- **精细显示控制与网格简化（展示美化与科学统计严格解耦）**：
  - 5 套内置高亮主题色一键联动切换（晴空钴蓝 / 暖陶珊瑚 / 鸢尾紫蓝 / 琥珀暖金 / 清岚翠绿）。
  - 双侧显示支持左右半球间距调节与一键分开/合拢；支持**脑区拆解（爆炸视图）**模式（`0%–100%`）；深部核团选中或手动开启透视时支持 `5%–50%` 周围外壳不透明度实时调节。
  - 参考 `nii2mesh` 的边界保持 QEM 边折叠网格简化（`100% / 75% / 50% / 25%`），跨脑区共同边界保持无缝且**绝不改变原始体素、切片与统计数值**。
- **差异化离线交互音效**：基于 Web Audio 程序合成（无外部音频依赖），区分皮层脑区、深部核团、坐标探针落点、网络点亮与功能热图，可一键静音。
- **自定义数据导入、原始图谱直下与完整性校验**：支持本地导入 NIfTI（`.nii` / `.nii.gz`）、名称表（CSV/TSV/LUT）、外部对齐曲面（`.ply` / `.obj` / `.stl`）及 GIfTI / CIFTI 表面标签；导入已配准的 MNI152 标签图谱时，按需拉取约 2.8 MB 云端 NeuroStore 2026-11 文献索引与 Yeo 7/17 模板，在浏览器后台线程本地秒级完成 Yeo 网络覆盖与双校正文献功能解码（图谱永不上传服务器，结果自动缓存并支持导出 `.brainatlas.zip` 保存包）；同时支持直接从网页导出底层原始 `.nii.gz` 图谱、查看与复制浏览器端实时校验的 **SHA-256 哈希**、以及导出脑区 `.obj`、三维截图 `.png`、双语名称表 `.csv` 与溯源包。
- **内置意见反馈入口与桌面级便携性**：右上角「反馈」按钮支持站内直接提交建议或译名勘误；支持 PWA 独立离线桌面端（拖入或双击本地 `.nii / .nii.gz / .brainatlas.zip` 打开）、URL 直达定位（如 `?mni=-42,18,24`、`?atlas=aal3&region=41`、`?q=海马`）、浏览器地址栏 OpenSearch 快捷查询及 [Zotero 伴侣插件 v1.1.3](./zotero-plugin/README.md)。

---

## 内置图谱来源、标准空间与配准说明

核心人脑图谱统一以 **`MNI152NLin6Asym`** 为跨图谱对照基准（`Destrieux 2009` 保留其原始 `76 × 93 × 76` 2 mm 紧凑仿射网格）。所有原始下载文件均在构建脚本与各自 `SOURCES.md` 中固定 **SHA-256** 校验值与上游提交号。

### 1. 核心：9 套标准人脑灰质图谱

| 图谱 | 分区数 | 原始下载来源 | 来源属性 | 上游原始标准空间 | 本项目空间处理方式 | 溯源文档 |
| :--- | ---: | :--- | :--- | :--- | :--- | :--- |
| **Harvard–Oxford 组合**（皮层 + 皮层下 + 小脑） | 139 | [FSL 官方 GitLab](https://git.fmrib.ox.ac.uk/fsl/data_atlases/-/tree/0710b98b574ac89f91cfac0a47eb95cc21f034a9)（`maxprob-thr25-2mm`） | 软件官方一手源 | `MNI152NLin6Asym`（2 mm） | **无空间变换**；原网格保留，皮层 48 区按 `X` 坐标分左右 | [SOURCES.md](./public/atlases/anatomical-mni152/SOURCES.md) |
| **AAL3 (v1)** | 166 | [OXCNS 官方 SPM12 发布包](https://www.oxcns.org/AAL3v1_for_SPM12.zip) | 原作者一手源 | `Colin27` 单人脑（SPM12 2 mm 网格） | **无空间变换**；保留原始 2 mm 体素与仿射矩阵，仅规范头信息 | [SOURCES.md](./public/atlases/aal3/SOURCES.md) |
| **Brainnetome 246** | 246 | [INCF Scalable Brain Atlas](https://scalablebrainatlas.incf.org/templates/BNA/source/BN_Atlas_274_noCb_uint16.nii.gz) + 官网 LUT | 权威机构官方镜像 | `MNI152NLin6Asym`（1.25 mm） | **仅仿射最近邻降采样**（1.25 mm → 2 mm，无非线性形变） | [SOURCES.md](./public/atlases/brainnetome246/SOURCES.md) |
| **Glasser 360**（HCP-MMP1.0） | 360 | [AFNI 体积版 FSL 适配仓库](https://github.com/mbedini/The-HCP-MMP1.0-atlas-in-FSL)（提交 `8706d2d3...`，上游源自 NIH AFNI） | 社区标准体积适配\* | `MNI152NLin2009cAsym`（1 mm） | **跨模板非线性逆位移场 + 单次最近邻重采样**（2009c → NLin6 2 mm） | [SOURCES.md](./public/atlases/glasser360/SOURCES.md) |
| **Brodmann**（Pijnenburg 2021） | 78 | [NIH AFNI 官方图谱库](https://afni.nimh.nih.gov/pub/dist/atlases/afni_atlases_dist/Brodmann_pijn_afni.nii.gz) | 软件官方一手源 | `MNI152NLin2009cAsym`（1 mm） | **跨模板非线性逆位移场 + 单次最近邻重采样**（2009c → NLin6 2 mm） | [SOURCES.md](./public/atlases/brodmann/SOURCES.md) |
| **Schaefer 100**（7 网络） | 100 | [CBIG 官方 GitHub](https://github.com/ThomasYeoLab/CBIG/tree/master/stable_projects/brain_parcellation/Schaefer2018_LocalGlobal/Parcellations/MNI) | 原作者一手源 | `MNI152NLin6Asym`（2 mm） | **无空间变换**；官方原文件字节未修改 | [sources.md](./public/demo/sources.md) |
| **Schaefer 200**（7 网络） | 200 | CBIG 官方 GitHub（提交 `634f6766...`） | 原作者一手源 | `MNI152NLin6Asym`（2 mm） | **无空间变换**；官方原文件字节未修改 | [SOURCES.md](./public/atlases/schaefer200/SOURCES.md) |
| **Desikan–Killiany**（aparc+aseg） | 83 | [`abagen` 官方 GitHub](https://github.com/rmarkello/abagen/blob/main/abagen/data/atlas-desikankilliany.nii.gz)（Markello et al., 2021） | 主流工具包随附源 | 未显式标注子版本的 `MNI152`（1 mm，实测特征偏 `2009cAsym`） | **仅仿射最近邻降采样**（1 mm → 2 mm，无非线性形变） | [SOURCES.md](./public/atlases/desikan-killiany/SOURCES.md) |
| **Destrieux 2009**（a2009s） | 148 | [NITRC / Nilearn 官方包](https://www.nitrc.org/frs/download.php/11942/destrieux2009.tgz) | 主流工具包官方源 | 广义 `MNI152`（2 mm，原版为 `fsaverage` 表面） | **无空间变换**；保留原始 `76×93×76` 2 mm 体素与仿射矩阵 | [SOURCES.md](./public/atlases/destrieux2009/SOURCES.md) |

### 2. 延伸拓展：白质纤维流线（1 套）与动物脑（2 套）

| 图谱 | 分区数 | 原始下载来源 | 来源属性 | 上游原始标准空间 | 本项目空间处理方式 | 溯源文档 |
| :--- | ---: | :--- | :--- | :--- | :--- | :--- |
| **HCP-1065 白质纤维束（流线 · 46 束）** | 46 | [Fiber Data Hub / GitHub Release](https://brain.labsolver.org/hcp_trk_atlas.html)（Yeh, 2022, *Nat. Commun.*，`hcp1065_avg_tracts_tt.zip`） | 原作者一手源 | `ICBM152 2009a Nonlinear Asymmetric`（3D 纤维流线） | **TemplateFlow 非线性复合变换逐点映射**至 `MNI152NLin6Asym`，无偏确定性均匀抽样 + 零平滑纯弧长重采样（9,844 条细丝流线 + Pajevic–Pierpaoli 标准 DEC + 离线 Fiber AO + 带脑沟回皮层玻璃脑外壳） | [SOURCES.md](./public/atlases/hcp1065-tracts/SOURCES.md) |
| **小鼠 Allen CCFv3**（拓展入口 `/animal/`） | 146 | [Allen Institute 官方档案](https://download.alleninstitute.org/informatics-archive/current-release/mouse_ccf/annotation/ccf_2017/annotation_100.nrrd) + 本体树 API | 官方一手源 | `AllenCCFv3-Bregma`（0.1 mm 各向同性） | 按官方 Allen 本体树聚合为 73 个双侧解剖结构（146 左右分区），重排至 RAS+ NIfTI 并按 CCFv3/IBL 标定 Bregma 立体定位坐标 | [SOURCES.md](./public/atlases/mouse-ccfv3/SOURCES.md) |
| **猕猴 NMT v2.1**（CHARM L4 + SARM L3，`/animal/`） | 176 | [NIH AFNI 官方发布包](https://afni.nimh.nih.gov/pub/dist/atlases/macaque/nmt/NMT_v2.1_sym.tgz) | 软件官方一手源 | `NMTv2.1-EBZ`（0.5 mm 各向同性） | 保留标准 RAS+ NIfTI 与 Horsley–Clarke 耳杆零点（EBZ）立体定位空间（108 皮层 + 68 皮层下/脑干/小脑分区） | [SOURCES.md](./public/atlases/macaque-nmt2/SOURCES.md) |

> \*HCP-MMP1.0（Glasser et al., 2016）原作者仅发布 `fs_LR 32k` 皮层表面版，未发布官方体积版；将表面图谱投影到任何三维体积网格在脑沟两侧都会引入固有定位不确定性（Coalson et al., 2018, *PNAS*）。另外，`AAL3`、`Destrieux 2009`、`Desikan–Killiany` 在构建时未执行跨模板非线性形变（其中 `AAL3` 为学界通用的 `Colin27` 单人脑 SPM12 网格）。

### 3. 跨模板非线性空间变换方法（Glasser 360 & Brodmann）

对上游明确位于 `MNI152NLin2009cAsym` / `ICBM152 2009a` 的 `Glasser 360`、`Brodmann`（灰质体素图谱）与 `HCP-1065`（白质纤维流线）执行了跨模板非线性空间变换（使用 TemplateFlow 预计算的复合变换，而非从零重跑配准优化）。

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

### 4. 图谱预处理与验证脚本（`scripts/`）

所有离线下载、空间变换、质检与预计算脚本均保存在仓库的 [`scripts/`](./scripts/) 目录（原始下载包与中间位移场缓存到 `.gitignore` 忽略的 `.cache/` 目录）：

| 脚本 | 作用 |
| :--- | :--- |
| [`scripts/atlas_data_io.py`](./scripts/atlas_data_io.py) | 共享 SHA-256/MD5 校验下载，以及 TemplateFlow `2009cAsym → NLin6Asym` 数值逆位移场生成与缓存 |
| [`scripts/prepare-glasser360.py`](./scripts/prepare-glasser360.py) | 重建 `Glasser 360` 2 mm 体积图谱、双语清单、Yeo 7/17 覆盖、`SOURCES.md`，并触发功能解码 |
| [`scripts/prepare-brodmann.py`](./scripts/prepare-brodmann.py) | 重建 `Brodmann 78` 2 mm 体积图谱、双语清单、Yeo 7/17 覆盖、`SOURCES.md`，并触发功能解码 |
| [`scripts/verify-2009c-warp.py`](./scripts/verify-2009c-warp.py) | 执行 T1w 相关性、Jacobian/往返误差、图谱对齐三步验证，并输出五切面叠加 QC 图 |
| [`scripts/prepare-extra-atlases.py`](./scripts/prepare-extra-atlases.py) | 构建 `AAL3`、`Brainnetome 246`、`Schaefer 200`、`Desikan–Killiany`、`Destrieux 2009` 及 Yeo 覆盖计算 |
| [`scripts/prepare-hcp1065-tracts.py`](./scripts/prepare-hcp1065-tracts.py) | 从官方 HCP-1065（Yeh 2022）无偏均匀抽样 46 束 3D 纤维流线（零平滑纯弧长重采样），经 TemplateFlow 非线性变换至 `MNI152NLin6Asym` 并烘焙 3D 纤维 AO 编码为 `BRNTRK02` |
| [`scripts/prepare-mouse-ccfv3.py`](./scripts/prepare-mouse-ccfv3.py) / [`scripts/prepare-macaque-nmt2.py`](./scripts/prepare-macaque-nmt2.py) | 构建小鼠 Allen CCFv3（Bregma 立体定位）与猕猴 NMT v2.1（CHARM L4 + SARM L3）动物脑拓展图谱 |
| [`scripts/build-glass-brain.mjs`](./scripts/build-glass-brain.mjs) / [`scripts/extract-gyral-glass-brain.py`](./scripts/extract-gyral-glass-brain.py) | 从 TemplateFlow `tpl-MNI152NLin2009cAsym` T1w 脑实质提取带脑沟回与小脑/脑干的封闭皮层表面，经官方非线性形变严格对齐至 `MNI152NLin6Asym` 并 QEM 简化封装为 `public/surface/mni152-glass-brain.bin.gz` |
| [`scripts/glasser-functional.mjs`](./scripts/glasser-functional.mjs) | 调用浏览器解码核心与 [`scripts/compute-functional-associations.py`](./scripts/compute-functional-associations.py)（SciPy Fisher 精确检验）生成 `functional-associations.json` |
| [`scripts/build-nomenclature.py`](./scripts/build-nomenclature.py) / [`scripts/build-animal-nomenclature.py`](./scripts/build-animal-nomenclature.py) | 重建人脑与动物脑跨图谱双语解剖术语与坐标检索库 |
| [`scripts/sample-verify-rois.py`](./scripts/sample-verify-rois.py) / [`scripts/capture-mricrogl-3d.py`](./scripts/capture-mricrogl-3d.py) / [`scripts/build-verify-report.mjs`](./scripts/build-verify-report.mjs) | 固定种子空间均匀随机抽取 11 套体积图谱的 3 个对照脑区，采集 `3D_brain` 与 `MRIcroGL` 多视角/多切面实拍并生成两段式 `verify.html` |

复现 `Glasser 360` / `Brodmann` 空间变换与验证（需 Python 依赖 `SimpleITK`、`numpy`、`scipy`、`matplotlib`）：

```bash
python scripts/prepare-glasser360.py
python scripts/prepare-brodmann.py
python scripts/verify-2009c-warp.py
python scripts/build-nomenclature.py
npm run build
```

---

## 数据来源与许可

- **本项目源码**：采用 [MIT License](./LICENSE) 开源。
- **内置图谱与第三方依赖**：内置解剖图谱、标准皮层模板、纤维束流线、动物脑模板、Yeo 网络参照与第三方开源库均保留其原始上游许可协议，完整清单详见 [docs/THIRD_PARTY_LICENSES.txt](./docs/THIRD_PARTY_LICENSES.txt) 及各图谱目录下的 `SOURCES.md`。
- **免责声明**：本项目用于科研可视化探索与教学参考，不作为临床诊断工具。
