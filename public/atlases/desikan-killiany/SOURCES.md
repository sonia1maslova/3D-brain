# Desikan–Killiany 解剖图谱（FreeSurfer aparc · 83 区 · 2 mm）

FreeSurfer 最经典的 Desikan–Killiany（2006）脑回解剖分区（**68 个**左右皮层脑区）与 FreeSurfer 标准皮层下/脑干分割（**15 个**深部结构：双侧丘脑、尾状核、壳核、苍白球、伏隔核、海马、杏仁核及脑干），合计 **83 个**纯净灰质解剖分区（不含脑白质与脑室）。

- **空间网格**：MNI152 (`91 × 109 × 91`，体素边长 `2 mm`)
- **原始来源**：`abagen`（Markello et al., 2021）公开发布的 MNI152 体积版 [`atlas-desikankilliany.nii.gz`](https://github.com/rmarkello/abagen/blob/main/abagen/data/atlas-desikankilliany.nii.gz) 与 [`atlas-desikankilliany.csv`](https://github.com/rmarkello/abagen/blob/main/abagen/data/atlas-desikankilliany.csv)（原 1 mm SHA-256：`0a28c93f5967f0892810219e68edb32abcaa9fd796a217096512fb0724c20d8a`）
- **本项目处理说明**：按 MNI152 仿射矩阵最近邻重采样至标准 2 mm 网格（不插值离散标签，83 个脑区完整保留）；Yeo 7 / Yeo 17 覆盖由官方 Yeo 2011 1 mm LiberalMask 精确计算。

## 参考文献与许可

- Desikan, R. S., Ségonne, F., Fischl, B., Quinn, B. T., Dickerson, B. C., Blacker, D., ... & Killiany, R. J. (2006). An automated labeling system for subdividing the human cerebral cortex on MRI scans into gyral based regions of interest. *NeuroImage*, 31(3), 968–980. https://doi.org/10.1016/j.neuroimage.2006.01.021
- Markello, R. D., et al. (2021). Standardizing workflows in imaging transcriptomics with the abagen toolbox. *eLife*, 10, e72129.（BSD-3-Clause 许可）
