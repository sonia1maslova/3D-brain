# 内置标准表面与真实标签资产

准备日期：2026-11-02。所有下载和转换在本项目内完成，没有安装或依赖全局FreeSurfer、Nilearn、nibabel。

## 内置模板

| 模板ID | 原始形状 | 每侧顶点 | 每侧三角形 | 标签身份 |
|---|---|---:|---:|---|
| `fsLR32k` | fs_LR32k midthickness_orig | 32,492 | 64,980 | fs_LR32k顶点索引 |
| `fsaverage5` | fsaverage5 pial | 10,242 | 20,480 | fsaverage5顶点索引 |

两个模板均保存左右半球。`*-inflated.bin.gz`是备用形态，与相应原形状的三角形索引完全一致，不代表同一XYZ解剖位置。第一版默认只需嵌入普通形状。

几何坐标保留上游表面数据的数值，没有做MNI配准。`fsaverage5`和`fsLR32k`不能因为形状接近或顶点数相同就互换标签；这些坐标也不应直接冒充体素演示的MNI152定位。

## 固定来源

运行时的两个模板和Schaefer演示均来自CBIG固定提交：

`634f676630929a71297852d01dd92a287103e861`

- [fs_LR32k官方模板目录](https://github.com/ThomasYeoLab/CBIG/tree/634f676630929a71297852d01dd92a287103e861/data/templates/surface/fs_LR_32k)：`fsaverage.{L,R}.midthickness_orig.32k_fs_LR.surf.gii`与`inflated`。
- [fsaverage5官方目录](https://github.com/ThomasYeoLab/CBIG/tree/634f676630929a71297852d01dd92a287103e861/stable_projects/brain_parcellation/Schaefer2018_LocalGlobal/Parcellations/FreeSurfer5.3/fsaverage5)：`surf/{lh,rh}.pial`、`inflated`，以及配套Schaefer100 `.annot`。
- [Schaefer fs_LR32k CIFTI目录](https://github.com/ThomasYeoLab/CBIG/tree/634f676630929a71297852d01dd92a287103e861/stable_projects/brain_parcellation/Schaefer2018_LocalGlobal/Parcellations/HCP/fslr32k/cifti)：原始文件`Schaefer2018_100Parcels_7Networks_order.dlabel.nii`。

`source-files/`保留原始下载。早期准备阶段还下载了Nilearn的fsaverage5 GIfTI文件作来源对照，最终运行模板改用上述CBIG同源subject。Nilearn对照文件不决定运行时几何或标签。

下载URL、文件大小和SHA-256见`manifest.json`的`sources`；运行二进制的SHA-256在各模板条目中。许可和归属汇总见`SURFACE-LICENSES.txt`，打包应用时应将其并入第三方许可，不只复制几何文件。

## 标签演示与转换

- `Schaefer100_fsLR32k.dlabel.nii`：未经改写的官方CIFTI原文件。
- `Schaefer100_fsLR32k-{left,right}.label.gii`：按该CIFTI的Brain Models顶点映射还原左右全顶点数组，再编码为GIfTI。两侧各32,492点，非零标签点分别29,300和29,309。
- `Schaefer100_fsaverage5-{left,right}.label.gii`：读取同源fsaverage5 `.annot`，以**结构原名**逐项匹配官方CIFTI LabelTable的标签ID。没有将右半球索引简单加50，也没有按XYZ最近邻转换。两侧各10,242点，非零点分别9,372和9,369。

FreeSurfer `.annot`中的`Background+FreeSurfer_Defined_Medial_Wall`明确转为背景0，其余非零结构必须在官方名称表中精确找到。未知名称会让准备脚本报错。

输出GIfTI包含整数顶点标签、完整名称/颜色表、半球元数据和模板提示。其数据使用小端INT32、zlib压缩的`GZipBase64Binary`；不重新划分区域、不填充内侧壁，也不生成体素mask。

两个模板都能演示同一套100个分区名称，但它们的顶点数组与空间身份不同，不应相互替代。

## 二进制接口

每个`*.bin.gz`解压后按以下顺序排列：

| 偏移 | 内容 |
|---:|---|
| 0 | 8字节ASCII：`BRAINSM1` |
| 8 | Uint32小端：顶点数V |
| 12 | Uint32小端：三角形数F |
| 16 | Float32小端：3×V个位置数值 |
| 16+12×V | Uint32小端：3×F个三角形索引 |

未压缩字节数应为`16 + 12*V + 12*F`。顶点顺序、索引和浮点数值保留源文件内容，只改变存储容器。默认四个左右几何压缩文件合计1,473,392字节。

`manifest.json`的`templates`条目给出`id/name/family/density/shape`、左右默认几何、备用inflated、`demoLabels`和来源；顶层`demo`保留官方fs_LR32k CIFTI默认演示入口。

## 复现与检查范围

在`source`目录执行：

```powershell
python scripts/prepare-surface-assets.py
```

需要Python和numpy。脚本按固定URL下载，检查GIfTI/FreeSurfer数据长度、有限坐标、索引范围、预期顶点数，以及不同形态的三角形索引一致性。

四个默认半球网格均无边界边、无非流形边，Euler特征为2，有向包围体积为正。具体数值在`manifest.json/geometryChecks`。这些检查证明文件和连接关系满足预期，不是对所有科学用途的独立解剖认证。
