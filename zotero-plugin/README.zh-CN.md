[English](./README.md) · **简体中文**

# 3D_brain Zotero 插件 v1.1.4（Zotero 7–11）

在 Zotero 的 PDF 中选中脑区名或坐标，即可在三维图谱中定位。
可将结果保存为 Zotero 笔记，并附上返回 PDF 原页的链接。

## 功能

- **PDF 划选查询**。支持脑区名、MNI152 坐标、fMRI 表格行和动物脑立体定位坐标。也可通过已有高亮标注或 PDF 右键菜单发起查询。
- **12 套图谱数据**。包括 9 套人脑 MNI152 灰质图谱和 HCP-1065 白质纤维流线（46 束）。动物版另含小鼠 Allen CCFv3 和猕猴 NMT v2.1。
- **实时双向同步与笔记**。三维图谱中的更改会同步回 Zotero。笔记可包含脑区、Yeo 7 网络、坐标空间，以及返回 PDF 原页和图谱视图的链接。
- **可折叠侧栏**。插件通过 URL 中 `#` 后面的片段把新查询传给已打开的侧栏或伴随窗口，三维视图无需重新加载。
- **自动更新**。Zotero 会检查新版本并校验安装包的 SHA-256 值。[更新源](https://sonia1maslova.github.io/3D-brain/downloads/zotero-updates.json)

## 安装

1. 从 [GitHub v1.1.4 发布页](https://github.com/sonia1maslova/3D-brain/releases/tag/zotero-v1.1.4)获取 `.xpi`，或[直接下载安装包](https://sonia1maslova.github.io/3D-brain/downloads/3d-brain-zotero.xpi?v=1.1.4)。也可在 [Zotero Plugins Atlas](https://zoteroplugins.org/p/3d-brain) 或 Zotero 中文插件商店（[English](https://zotero-chinese.github.io/en/plugins/sonia1maslova/3D-brain) · [简体中文](https://zotero-chinese.github.io/plugins/sonia1maslova/3D-brain)）查找插件。
2. 在 Zotero 中打开 **工具 → 插件**。
3. 打开齿轮菜单，选择 **从文件安装插件**，再选择 `.xpi` 文件。

如需在本地构建，请在仓库根目录依次运行 `npm ci` 和 `npm run build:zotero`。

## 隐私

侧栏加载 GitHub Pages 上的静态图谱网站。插件在本地处理 PDF 内容，无需上传。
