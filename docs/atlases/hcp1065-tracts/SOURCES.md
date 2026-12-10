# HCP-1065 人脑白质纤维束流线图谱（46 束 · Population-Averaged Tractography）

本图谱呈现 46 条经典人脑白质纤维束的真实三维弥散磁共振（dMRI）群体平均纤维流线（共 `9,844` 条代表性流线、`278,284` 个三维坐标点），来源为 1,065 例人类连接组计划（HCP Young Adult）被试的官方群体平均追踪图谱：

- **原始官方数据**：[`hcp1065_avg_tracts_tt.zip`](https://github.com/data-others/atlas/releases/download/hcp1065/hcp1065_avg_tracts_tt.zip)（SHA-256: `e4529821bbde7143f06832f41034deca2d3f83d62ba84bd6185b25e8bbaaa935`）
- **图谱官网**：[Fiber Data Hub / HCP-1065 Tractography Atlas](https://brain.labsolver.org/hcp_trk_atlas.html)
- **原始论文**：Yeh, F.-C. (2022). *Population-based tract-to-region connectome of the human brain and its hierarchical topology*. Nature Communications, 13, 4933. https://doi.org/10.1038/s41467-022-32595-4

## 空间变换与流线轻量化处理

1. **严格配准至 `MNI152NLin6Asym`**：HCP-1065 原始流线位于 `ICBM 2009a Nonlinear Asymmetric` 空间。本项目使用已校验的官方 TemplateFlow 非线性复合变换（`tpl-MNI152NLin2009cAsym_from-MNI152NLin6Asym_mode-image_xfm.h5`）逐点将流线坐标精确映射到 `MNI152NLin6Asym` 世界毫米空间，确保全部纤维束与站内 MNI152 玻璃脑外壳及灰质图谱严密对齐。
2. **无偏均匀抽样与零平滑几何保真**：HCP-1065 原始流线已是经解剖专家质控的 `0.50 mm` 连续 QSDR 曲线。本项目不裁剪边缘扇面、不做拉普拉斯坐标平滑（平滑几何偏移 `0.000 mm`），直接参照 DSI Studio / MRtrix3 `tckedit` 的无偏确定性均匀抽样与纯弧长重采样，随后在 `MNI152` 空间离线烘焙三维体积纤维环境光遮蔽（Fiber AO，仅用于明暗着色、不改坐标），以 `0.05 mm` 增量量化编码保存为 `BRNTRK02` 格式 `tracts.bin.gz`（`1157.1 KB`）。
3. **着色与渲染说明**：前端采用 MRtrix3 同款面向相机圆柱冒名顶替着色器（Pseudotubes）解析计算圆柱法线与光照，默认严格采用 **Pajevic & Pierpaoli (1999)** 标准 DTI 方向编码色 `(|tx|, |ty|, |tz|)`（红 = 左右 X、绿 = 前后 Y、蓝 = 上下 Z），亦可在显示设置中实时调节纤维粗细或切换「按纤维分类柔和色 / 素白高亮」。

## 署名、HCP 致谢与许可

原图谱与本改编版本均按 **CC BY-SA 4.0** 许可分发，并遵循 WU-Minn HCP 联盟数据使用致谢要求，详见 [LICENSE.txt](LICENSE.txt)。
