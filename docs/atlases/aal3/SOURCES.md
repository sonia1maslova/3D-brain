# AAL3 解剖图谱（v1 · 2 mm）

AAL3（Automated Anatomical Labeling Atlas 3, v1）包含 **166 个**有效离散解剖脑区（编号 1–170 中，35/36 原前扣带回与 81/82 原丘脑槽位由官方置空，细分为膝下/膝前/膝上前扣带皮层及 15 对丘脑亚核，并新增伏隔核、腹侧被盖区、黑质致密部/网状部、红核、蓝斑核与中缝核）。

- **空间网格**：MNI152 (`91 × 109 × 91`，体素边长 `2 mm`，仿射矩阵与 FSL MNI152 2 mm 对齐)
- **原始来源**：Oxford Centre for Computational Neuroscience (OXCNS) / GIN-IMN CNRS 官方发布包 [`AAL3v1_for_SPM12.zip`](https://www.oxcns.org/AAL3v1_for_SPM12.zip) 中的 `AAL3/AAL3v1.nii.gz` 与 `AAL3/AAL3v1.nii.txt`
- **原始包 SHA-256**：`45a89d28931106364a5c510626b998332fffb6eb99b778a1ecc1b061bad9e093`
- **原始体素说明**：保留全部 166 个非空标签的原始 2 mm 体素值，仅标准化 NIfTI 头部的空间单位代码（毫米）与 `sform_code=4`；Yeo 7 / Yeo 17 网络覆盖使用官方 Yeo 2011 1 mm LiberalMask 按体素中心最近邻计算。

## 参考文献与许可

- Rolls, E. T., Huang, C. C., Lin, C. P., Feng, J., & Joliot, M. (2020). Automated anatomical labelling atlas 3. *NeuroImage*, 206, 116189. https://doi.org/10.1016/j.neuroimage.2019.116189
- Tzourio-Mazoyer, N., et al. (2002). Automated anatomical labeling of activations in SPM using a macroscopic anatomical parcellation of the MNI MRI single-subject brain. *NeuroImage*, 15(1), 273–289.
- AAL3 图谱由原作者公开发布供科研与教学使用，引用时请注明上述文献。中文名称与别名由 3D_brain 添加作为阅读辅助。
