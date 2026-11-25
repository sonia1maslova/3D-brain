# Harvard–Oxford 解剖组合

组合图谱包含 139 个体积分区。三层均采用 FSL 的 MNI152 标准空间 `MNI152NLin6Asym`，体素边长 2 mm。原始文件为 FSL 标有 `maxprob-thr25-2mm` 的离散标签图，在每层使用最可能的标签及 25% 概率阈值。文件来自 FSL `data_atlases` 的固定提交 `0710b98b574ac89f91cfac0a47eb95cc21f034a9`。[FSL 数据集说明](https://fsl.fmrib.ox.ac.uk/fsl/docs/other/datasets.html) · [固定来源提交](https://git.fmrib.ox.ac.uk/fsl/data_atlases/-/tree/0710b98b574ac89f91cfac0a47eb95cc21f034a9)

| 层 | FSL 原始标签图 | FSL 标签字典 | 组合图谱提供 |
| --- | --- | --- | --- |
| 大脑皮层 | [HarvardOxford-cort-maxprob-thr25-2mm.nii.gz](https://git.fmrib.ox.ac.uk/fsl/data_atlases/-/raw/0710b98b574ac89f91cfac0a47eb95cc21f034a9/HarvardOxford/HarvardOxford-cort-maxprob-thr25-2mm.nii.gz) | [HarvardOxford-Cortical.xml](https://git.fmrib.ox.ac.uk/fsl/data_atlases/-/raw/0710b98b574ac89f91cfac0a47eb95cc21f034a9/HarvardOxford-Cortical.xml) | 48 个双侧标签按坐标分成 96 区 |
| 皮层下与脑干 | [HarvardOxford-sub-maxprob-thr25-2mm.nii.gz](https://git.fmrib.ox.ac.uk/fsl/data_atlases/-/raw/0710b98b574ac89f91cfac0a47eb95cc21f034a9/HarvardOxford/HarvardOxford-sub-maxprob-thr25-2mm.nii.gz) | [HarvardOxford-Subcortical.xml](https://git.fmrib.ox.ac.uk/fsl/data_atlases/-/raw/0710b98b574ac89f91cfac0a47eb95cc21f034a9/HarvardOxford-Subcortical.xml) | 双侧丘脑、尾状核、壳核、苍白球、海马、杏仁核和伏隔核，以及脑干 |
| 小脑 | [Cerebellum-MNIfnirt-maxprob-thr25-2mm.nii.gz](https://git.fmrib.ox.ac.uk/fsl/data_atlases/-/raw/0710b98b574ac89f91cfac0a47eb95cc21f034a9/Cerebellum/Cerebellum-MNIfnirt-maxprob-thr25-2mm.nii.gz) | [Cerebellum_MNIfnirt.xml](https://git.fmrib.ox.ac.uk/fsl/data_atlases/-/raw/0710b98b574ac89f91cfac0a47eb95cc21f034a9/Cerebellum_MNIfnirt.xml) | 28 个 FNIRT 非线性配准后的小脑半球和小脑蚓部标签 |

## 署名与许可

Harvard–Oxford 图谱使用哈佛 Centre for Morphometric Analysis 提供的解剖分割。FSL 在图谱说明中列出 David Kennedy、Christian Haselgrove、Bruce Fischl、Janis Breeze、Jean Frazier、Larry Seidman 和 Jill Goldstein 等贡献者，以及 Makris 等（2006）、Frazier 等（2005）、Desikan 等（2006）和 Goldstein 等（2007）的参考文献。[FSL Harvard–Oxford 图谱说明](https://fsl.fmrib.ox.ac.uk/fsl/docs/other/datasets.html#harvard-oxford-cortical-and-subcortical-structural-atlases)

小脑图谱由 Jörn Diedrichsen 和 Narender Ramnani 提供给 FSL。方法见 Diedrichsen、Balsters、Flavell、Cussans 和 Ramnani（2009），*A probabilistic MR atlas of the human cerebellum*。[FSL 小脑图谱说明](https://fsl.fmrib.ox.ac.uk/fsl/docs/other/datasets.html#probabilistic-cerebellar-atlas) · [作者图谱说明](https://www.diedrichsenlab.org/imaging/propatlas.htm) · [原始论文](https://doi.org/10.1016/j.neuroimage.2009.01.045)

两套原图和此处的图谱改编按 Creative Commons Attribution-ShareAlike 4.0 International（CC BY-SA 4.0）分发。分享这些图谱或其改编时，保留署名和许可，注明修改，改编沿用相同许可。[FSL 数据许可](https://fsl.fmrib.ox.ac.uk/fsl/docs/license.html) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) · [随附许可通知](LICENSE.txt)

## 本项目对原图做的改动

- **大脑皮层**。在原图上按 MNI 世界坐标 X 为每个标签分左右。负 X 归左，正 X 归右。X 等于零的 2,318 个有标签体素固定归左，保持原标签体素完整。左右分区由 3D_brain 派生，官方原图为 48 个双侧标签。
- **皮层下与脑干**。保留上述 15 个标签，去掉左右各一组大脑白质、整体大脑皮层和侧脑室标签。
- **小脑**。完整保留 28 个原始标签，包括小脑蚓部。
- **编号和名称**。各层使用独立的应用编号。清单中的 `source_id` 对应原 NIfTI 的值，也就是 FSL XML 的 `index + 1`。`source_name` 保留原始拼写。中英文显示名、别名和相关检索词由 3D_brain 添加。较宽的词会指向多个相关分区，例如「前额叶」和「梭状回」。

## 掩膜校验

三份 NIfTI 保持同一 91 × 109 × 91 体素网格和原始仿射矩阵。转换无需翻转坐标或插值。程序重新读回写出的体积，核对了 139 个显示分区的每个体素，并核对了 48 个原皮层标签各自的左右并集。三层独立保存，皮层与皮层下、皮层与小脑、皮层下与小脑的交叠体素数分别为 63、269 和 281。体素重叠时，每层都保有本来的标签值。

随附的 [`atlas.json`](atlas.json) 记录原始链接、SHA-256 和编号映射。项目源码版的 `mask-validation.json` 记录每个掩膜的源、派生体素数和指纹，`analysis/precompute/prepare_anatomy_atlas.py` 可重现派生过程。
