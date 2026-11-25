# Destrieux 2009 皮层脑沟脑回图谱（FreeSurfer a2009s · 148 区 · 2 mm）

Destrieux 2009（FreeSurfer `aparc.a2009s`）精细皮层解剖图谱，以皮层曲率为界系统划分全部脑回（Gyrus）与脑沟（Sulcus），每侧 74 区，共 **148 个**左右侧化皮层分区（不含内侧壁与白质）。

- **空间网格**：MNI152 (`76 × 93 × 76`，体素边长 `2 mm`)
- **原始来源**：NITRC / Nilearn 官方分发包 [`destrieux2009.tgz`](https://www.nitrc.org/frs/download.php/11942/destrieux2009.tgz) 中的 `destrieux2009_rois_lateralized.nii.gz` 与 `destrieux2009_rois_labels_lateralized.csv`（原包 SHA-256：`d439fbf36a0c47ea3d12b2c33e0306043e6137b851f0829d6ca3dcb4af355a27`）
- **本项目处理说明**：完整保留全部 148 个有效分区的原始 2 mm 体素值与仿射矩阵，仅标准化 NIfTI 头部的空间单位代码（毫米）与 `sform_code=4`；Yeo 7 / Yeo 17 网络覆盖由官方 Yeo 2011 1 mm LiberalMask 按体素中心最近邻计算。

## 参考文献与许可

- Destrieux, C., Fischl, B., Dale, A., & Halgren, E. (2010). Automatic parcellation of human cortical gyri and sulci using standard anatomical nomenclature. *NeuroImage*, 53(1), 1–15. https://doi.org/10.1016/j.neuroimage.2010.06.010
- 体积分发源自 NITRC / Nilearn，遵循上游 FreeSurfer / Destrieux 科研使用条款。中文译名由 3D_brain 补充。
