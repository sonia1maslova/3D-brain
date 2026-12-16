[English](./README.md) · **简体中文**

# 3D_brain

在浏览器中探索三维脑区，查询同一个 MNI152 坐标在不同图谱中的归属，
并查看文献中与脑区相关的认知概念。
每个三维选区都与轴向、冠状和矢状切片联动。

[在线应用](https://3d-brain.pages.dev/) ·
[图谱核验](https://3d-brain.pages.dev/verify.html) ·
[技术流程](https://3d-brain.pages.dev/pipeline.html) ·
[Zotero 插件 v1.1.3](./zotero-plugin/README.zh-CN.md) ·
[用户手册](./3D_brain-%E7%94%A8%E6%88%B7%E6%89%8B%E5%86%8C.md) ·
[MIT 协议](./LICENSE) ·
[第三方许可说明](./docs/THIRD_PARTY_LICENSES.txt)

![选中的脑区及其三个方向的解剖切片](./assets/screenshots/01-main-atlas-slices.png)

## 核心功能

- **脑区**。按名称查找或在三维大脑中选中脑区，查看其边界。
- **Yeo 7 和 Yeo 17 网络**。比较同一脑区与各功能网络的空间重叠比例。
- **MNI152 坐标探针**。输入以毫米为单位的坐标，比较不同图谱在同一点的标签。
- **文献功能解码**。基于 NeuroStore 2026-11 快照中的 17,977 篇研究，
  探索脑区与 41 个认知概念的关联。

查看 HCP-1065 的 46 束白质纤维流线，或打开[小鼠与猕猴版](https://3d-brain.pages.dev/animal/)，
使用相应物种的坐标。
[Zotero 7–11 伴侣插件 v1.1.3](./zotero-plugin/README.zh-CN.md)可以查找 PDF 中选中的坐标或脑区，
并在笔记中保存返回原页的链接。

| AAL3 脑区拆解视图 | 工作记忆的文献关联 |
| --- | --- |
| ![彼此分开的 AAL3 脑区][exploded] | ![工作记忆热图及脑区排名][heatmap] |

[exploded]: ./assets/screenshots/02-exploded-view.png
[heatmap]: ./assets/screenshots/04-functional-heatmap.png

## 快速开始

安装 Node.js 22 或更高版本后，先运行一次 `npm ci`，再按需运行以下命令。

| 命令 | 用途 |
| --- | --- |
| `npm start` | 在 `http://127.0.0.1:4173` 启动本地服务器。 |
| `npm run build` | 构建网站和离线版。 |
| `npm test` | 运行测试。 |
| `npm run build:zotero` | 打包 Zotero 插件并生成更新源。 |

## 数据来源与许可

3D_brain 源代码采用 [MIT 协议](./LICENSE)。随附图谱和 NeuroStore 2026-11 数据
保留原始来源的使用条款，详见[第三方许可说明](./docs/THIRD_PARTY_LICENSES.txt)。
[图谱核验页](https://3d-brain.pages.dev/verify.html)列出原始数据来源，
并比较本工具与 MRIcroGL 的脑区渲染结果。
[技术流程](https://3d-brain.pages.dev/pipeline.html)介绍坐标变换和文献分析方法。
