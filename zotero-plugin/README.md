**English** · [简体中文](./README.zh-CN.md)

# 3D_brain for Zotero v1.1.4 (Zotero 7–11)

Select a brain region or coordinates in a Zotero PDF to locate them in 3D.
Save the result to a Zotero note with a link back to the PDF page.

## Features

- **PDF selection lookup.** Look up region names, MNI152 coordinates, fMRI table rows, or animal stereotaxic coordinates. You can also reopen an existing highlight or use the PDF context menu.
- **12 atlas datasets.** Use nine human MNI152 gray-matter atlases and HCP-1065 white-matter streamlines (46 bundles). The animal edition adds mouse Allen CCFv3 and macaque NMT v2.1.
- **Live two-way sync and notes.** Changes in the 3D view sync back to Zotero. Notes can include the region, Yeo 7 network, coordinate space, and links to the PDF page and atlas view.
- **Collapsible sidebar.** The plug-in uses a URL fragment to send new lookups to the open sidebar or companion window without reloading the 3D view.
- **Automatic updates.** Zotero checks for new versions and verifies the package's SHA-256 checksum. [Update feed](https://sonia1maslova.github.io/3D-brain/downloads/zotero-updates.json)

## Install

1. Get the `.xpi` from the [GitHub release v1.1.4](https://github.com/sonia1maslova/3D-brain/releases/tag/zotero-v1.1.4) or [download it directly](https://sonia1maslova.github.io/3D-brain/downloads/3d-brain-zotero.xpi?v=1.1.4). You can also find the plug-in in [Zotero Plugins Atlas](https://zoteroplugins.org/p/3d-brain) or the Zotero Chinese Plugin Store ([English](https://zotero-chinese.github.io/en/plugins/sonia1maslova/3D-brain) · [简体中文](https://zotero-chinese.github.io/plugins/sonia1maslova/3D-brain)).
2. In Zotero, open **Tools → Plugins**.
3. Open the gear menu, choose **Install Plugin From File**, and select the `.xpi`.

To build locally, run `npm ci` and then `npm run build:zotero` from the repository root.

## Privacy

The sidebar loads the static atlas site from GitHub Pages. The plug-in handles PDF contents locally, without uploading them.
