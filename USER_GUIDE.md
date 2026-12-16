**English** · [简体中文](./3D_brain-%E7%94%A8%E6%88%B7%E6%89%8B%E5%86%8C.md)

# 3D_brain User Guide

[Open the app](https://3d-brain.pages.dev/) ·
[Atlas verification](https://3d-brain.pages.dev/verify.html) ·
[Technical pipeline](https://3d-brain.pages.dev/pipeline.html)

## Find your way around

On the 3D canvas, drag with the left mouse button to rotate, scroll to zoom, and drag with the right mouse button to pan. Hover over a region to preview it. Click to pin its floating card.

| Top bar | Controls |
| --- | --- |
| Left | **Volume** shows atlas regions built from voxels, the small cells in a 3D image. **Surface** shows regions on the cortex. Use the atlas selector to switch datasets and **Atlas Regions** to browse the current atlas. |
| Center | Open **Global Brain Search** or press `/` (also `Ctrl+K` or `Cmd+K`). Search by name, abbreviation, or MNI152 coordinate. |
| Right | **Reset camera view**, the sound toggle, **Download**, the language button (**EN** or **中文**), **Display**, **Export**, **Import** (or **Import Labels** in Surface mode), **Animals**, **Feedback**, and **Help**. On narrow screens, some controls move into **More actions** (⋯). |

Click **EN** or **中文** to switch the interface language. Use **Help → Atlas Info & Sources** for details about the current atlas, or **Help → Atlas Sources & Render Comparison** to open the verification page.

### Open and close the slice drawer

With a voxel atlas in **Volume** mode, turn on **Display → Common Views → 3-Plane Voxel Slices**. The right drawer shows axial, coronal, and sagittal slices under **Voxel Slices**. Slice colors follow the 3D view. Turn the same switch off or click **×** on the drawer to close it. When a function heatmap is active, use the drawer tabs to switch between slices and **Ranked Regions**.

## Explore with the four buttons at the bottom

1. **Regions.** Pick a region in 3D or use search. Choose **Expand** on the floating card to see more details. **Full Data** opens detailed measurements and available literature evidence. Enable **Multi-select** to add regions. Use **×** on the card or `Esc` to clear the pinned selection. Choose **Copy Link** when available to copy a direct link to the region or coordinate.
2. **Networks.** Choose **Yeo 7** or **Yeo 17** and select a network. The color shows the share of each region's voxels that overlap that network.
3. **Coordinate.** Click the brain or a slice to place a pin, or enter an MNI152 coordinate in millimeters, such as `-42, 18, 24`. Open **Cross-Atlas Lookup** in the card to compare labels at the same point. Nearby candidates appear separately. Any functional results apply to the region that contains the point.
4. **Functions.** Pick a Cognitive Atlas concept, such as working memory. The app opens **Ranked Regions** on the right and colors the brain by association strength. The NeuroStore 2026-11 snapshot covers 41 concepts across 17,977 studies. Open a region to see its supporting papers.

## Adjust the 3D view

- **Display → Common Views**. Use the **Exploded View** slider (0–100%) to spread volume regions apart. Use **Translucent Shell** and **Shell Opacity** to reveal deep regions, or use **Hemispheres** to show one side or split both sides.
- **Display → Canvas & Color**. Choose a light, dark, or custom background, an accent color, and a region color style.
- **Display → Opacity, Clip & Isolation**. Adjust overall opacity, clip the view along the left–right axis, or isolate the selected region.
- **Display → Mesh & Smoothing**. Change voxel smoothing, surface smoothing, or mesh simplification where available. These controls change the displayed mesh. The app uses the original atlas for slice labels and volume measurements.

## Import, export, and verify files

- **Import.** Open a NIfTI label atlas (`.nii` or `.nii.gz`) with an optional name table, an aligned external surface, or a saved `.brainatlas.zip` analysis bundle. In **Surface** mode, use **Import Labels** for GIfTI or CIFTI labels. Choose MNI152 only if the atlas is already aligned to that space. The browser computes supported analyses locally, without uploading files.
- **Export.** Save a selected model (`.obj`), screenshot (`.png`), or name table (`.csv`). Atlas and analysis bundle options depend on the active dataset.
- **Verify.** Open **Help → Atlas Info & Sources** for source links and available SHA-256 checks. Use the verification page to compare atlas renders with MRIcroGL.

## Desktop app, Zotero, and email updates

- **Download → Desktop Client.** Install the web app (PWA) in a supported browser. Open the atlases you need while online so cached data are available offline.
- **Download → Zotero Plugin.** Use [v1.1.5 for Zotero 7–11](./zotero-plugin/README.md) to look up PDF selections and save notes linked to the PDF page. Installation options include Zotero Plugins Atlas and the Zotero Chinese Plugin Store.
- **Download → Email updates & selected Q&A.** Where available, subscribe for new-atlas announcements and selected research Q&A. You can unsubscribe from any update email.

## White matter and animal atlases

- Choose **HCP-1065** in the atlas selector to view 46 white-matter streamline bundles inside a translucent brain outline.
- Open **Animals** or the [animal edition](https://3d-brain.pages.dev/animal/) for mouse Allen CCFv3 (Bregma coordinates) and macaque NMT v2.1 (EBZ coordinates).
