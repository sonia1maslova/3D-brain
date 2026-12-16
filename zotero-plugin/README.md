# 3D_brain for Zotero v1.1.3 (Zotero 7–11)

在 Zotero 7 / 8 / 9 / 10+ 阅读脑成像与神经科学论文 PDF 时，划选 MNI152 坐标、fMRI 表格、动物脑立体定位坐标或脑区名称，即可一键呼出 **3D_brain** 三维脑图谱进行跨图谱定位、Yeo 7/17 网络映射与 NeuroStore 文献功能解码，并写入带脑区名与 PDF 页码回跳链接的文献笔记。

## 核心能力（v1.1.3）

- **精准 PDF 划词即查（零刷屏）**：仅在划选到可靠坐标（`(-42, 18, 24)`、`(-42, 18, 24; Z=4.8)`、`x, y, z = ...`、`-42/18/24`、fMRI 多列表格、动物脑 `AP/ML/DV`）或中英文脑区/白质术语时弹出按钮；支持点击已有高亮标注再次查看，并附带 PDF 右键菜单给任意术语兜底。
- **全套 12 套标准图谱 + 动物脑直达**：内置 9 套人脑灰质 MNI152 图谱 + **HCP-1065 白质纤维束流线 (46 束)** + 动物脑 `/animal/`（**小鼠 Allen CCFv3 146 区**、**猕猴 NMT v2.1 174 区**），在伴随窗和右侧栏均使用 Porcelain Ceramic+ 自绘分组选择器，彻底兼容 Zotero 7–10（Gecko 115–140）浅/暗色模式。
- **双向实时同步 & 富结构化文献笔记**：3D 视图内点击脑区或切换图谱会实时同步回 Zotero；记入笔记自动附带**命中脑区名、Yeo 7 网络、坐标空间、可点击回跳 PDF 页码的 `zotero://open-pdf/` 链接**与 3D_brain 还原链接，支持表格多坐标批量写入与自动去重。
- **零重载连续跳转 & 可折叠侧栏预览**：复用的伴随窗与右侧栏内嵌预览均通过 `#b=cmd` 瞬移落针、不重载 WebGL；支持 `Ctrl/Cmd+S` 存笔记、`Alt+←/→` 切多坐标、`Esc` 关闭浮层。
- **自动检查与推送更新**：`v1.1.3` 通过 `https://sonia1maslova.github.io/3D-brain/downloads/zotero-updates.json` 接收并校验 SHA-256 更新（也可在「工具 → 插件 → ⚙️ → 检查更新」立即更新）。

## 安装方式（30 秒）

1. 下载 [v1.1.3 安装包](https://sonia1maslova.github.io/3D-brain/downloads/3d-brain-zotero.xpi?v=1.1.3)，或在本地执行 `npm run build:zotero` 构建安装包。
2. 打开 **Zotero 7 / 8 / 9 / 10+** → 顶部菜单 **「工具 (Tools)」→「插件 (Plugins / Add-ons)」**。
3. 点击右上角齿轮图标 ⚙️ → **「Install Plugin From File... / 从文件安装插件」** → 选择 `.xpi` 文件即可即时生效（无需重启）。

更多 Zotero 插件可在 Zotero Chinese Plugin Store（Zotero 中文插件商店）与 Zotero Plugins Atlas 中查找。
