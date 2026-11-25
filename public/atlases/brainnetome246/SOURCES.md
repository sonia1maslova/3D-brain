# Brainnetome 246 脑网络组图谱（Fan et al., 2016 · 2 mm）

人类脑网络组图谱（Human Brainnetome Atlas, BNA）由中国科学院自动化研究所脑网络组研究中心基于连接组学构建，包含 **246 个**精细亚区（**210 个**皮层亚区 + **36 个**皮层下核团：杏仁核 4 区、海马 4 区、基底节 12 区、丘脑 16 区）。

- **空间网格**：MNI152 (`91 × 109 × 91`，体素边长 `2 mm`)
- **原始来源**：
  - 体积图谱：INCF Scalable Brain Atlas 官方镜像 [`BN_Atlas_274_noCb_uint16.nii.gz`](https://scalablebrainatlas.incf.org/templates/BNA/source/BN_Atlas_274_noCb_uint16.nii.gz)（原 1.25 mm MNI152，SHA-256：`4536963d2a75fc0e2e755dbcae975cff3fc9e2efb72fae4437378c0f1600e35c`）
  - 编号、配色与全称字典：`BN_Atlas_246_LUT.txt`（[脑网络组官方发布](http://atlas.brainnetome.org/download.html)）与 INCF Scalable Brain Atlas [`acr2full.json`](https://scalablebrainatlas.incf.org/templates/BNA/template/acr2full.json)
- **本项目处理说明**：从原图提取 1–246 号皮层与皮层下分区（不含 247–274 小脑附加标签），经 MNI152 仿射矩阵最近邻重采样至标准 2 mm 网格（不插值离散标签，246 个分区全部完整保留，且逐区校验奇数为左半球、偶数为右半球）；Yeo 7 / Yeo 17 覆盖由官方 Yeo 2011 1 mm LiberalMask 精确计算。

## 参考文献与许可

- Fan, L., Li, H., Zhuo, J., Zhang, Y., Wang, J., Chen, L., Yang, Z., Chu, C., Xie, S., Laird, A. R., Fox, P. T., Eickhoff, S. B., Yu, C., & Jiang, T. (2016). The Human Brainnetome Atlas: A New Brain Atlas Based on Connectional Architecture. *Cerebral Cortex*, 26(8), 3508–3526. https://doi.org/10.1093/cercor/bhw157
- 图谱公开发布供学术科研使用，详见 [atlas.brainnetome.org](http://atlas.brainnetome.org/)。中文译名与检索词由 3D_brain 补充。
