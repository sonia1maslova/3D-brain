# 3D_brain for Zotero (Zotero 7–10+)

在 Zotero 7 / 8 / 9 / 10 阅读脑成像论文 PDF 时，划选 MNI152 坐标或脑区名称即可直接呼出 **3D_brain** 三维脑图谱进行跨图谱定位、Yeo 7/17 网络映射与 NeuroStore 文献功能解码，并一键写入当前文献笔记。

## 核心功能

- **PDF 划词即查**：选中论文中的 `(-42, 18, 24)`、`−42 18 24`、`x=-42, y=18, z=24`、表格多行坐标或脑区名称（如 `Hippocampus`、`rIFG`、`海马`），弹窗直接点击 **`3D_brain 定位`**。
- **零重载连续跳转**：复用的 3D 伴随窗口在连续点击第 2、3 个坐标时通过 `#hash` 瞬移落针，不重新加载 WebGL 模型；划选多行坐标表时顶部自动生成快捷坐标胶囊逐一点看。
- **右侧文献信息栏集成**：支持在 Zotero 右侧边栏直接查坐标、切换含 Glasser 360 在内的 8 套标准图谱、展开侧栏内嵌 3D 视图或跳转外部浏览器/桌面 PWA。
- **一键写入 Zotero 文献笔记**：自动归档到当前论文下统一的 `3D_brain 坐标与脑区笔记` 子笔记，附带可点击直达链接，方便日后复习秒还原 3D 视角。

## 安装方式（30 秒）

1. 在本地执行 `npm run build:zotero` 生成 [dist/3d-brain-zotero.xpi](../dist/3d-brain-zotero.xpi)。
2. 打开 **Zotero 7 / 8 / 9 / 10** → 顶部菜单 **「工具 (Tools)」→「插件 (Plugins / Add-ons)」**。
3. 点击右上角齿轮图标 ⚙️ → **「Install Plugin From File... / 从文件安装插件」** → 选择 `dist/3d-brain-zotero.xpi` 即可即时生效（无需重启）。
