# 演示数据来源

- 图谱：[CBIG 官方 MNI 图谱目录](https://github.com/ThomasYeoLab/CBIG/tree/master/stable_projects/brain_parcellation/Schaefer2018_LocalGlobal/Parcellations/MNI)
- 原文件：Schaefer2018_100Parcels_7Networks_order_FSLMNI152_2mm.nii.gz；本地文件 Schaefer100_2mm.nii.gz，字节未修改。
- 名称表：该目录 freeview_lut/Schaefer2018_100Parcels_7Networks_order.txt；本地 Schaefer100_labels.txt，字节未修改。
- 论文：Schaefer et al. (2018), Local-Global Parcellation of the Human Cerebral Cortex from Intrinsic Functional Connectivity MRI. Cerebral Cortex. https://doi.org/10.1093/cercor/bhx179
- 许可：[CBIG MIT 许可](https://github.com/ThomasYeoLab/CBIG/blob/master/LICENSE.md)，完整文本见 CBIG-LICENSE.txt。
- 该演示仅含大脑皮层。原始网络标签保留，中文网络说明属于本工具的阅读辅助。
- 获取日期：2026-10-26。

参考实现：[nii2mesh](https://github.com/neurolabusc/nii2mesh)。本原型未复制 nii2mesh 代码，采用独立实现的 marching tetrahedra 网格提取。
