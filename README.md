**English** · [简体中文](./README.zh-CN.md)

# 3D_brain

Explore brain regions in 3D, look up an MNI152 coordinate across atlases, and see which
cognitive concepts the literature associates with a region. Each 3D selection links to axial,
coronal, and sagittal slices in your browser.

[Live Web App](https://3d-brain.pages.dev/) ·
[Atlas Verification](https://3d-brain.pages.dev/verify.html) ·
[Technical Pipeline](https://3d-brain.pages.dev/pipeline.html) ·
[Zotero Plugin v1.1.3](./zotero-plugin/README.md) ·
[User Guide (ZH)](./3D_brain-%E7%94%A8%E6%88%B7%E6%89%8B%E5%86%8C.md) ·
[MIT License](./LICENSE)

![A selected region and its three anatomical slices](./assets/screenshots/01-main-atlas-slices.png)

## Core features

- **Region** — Select a structure by name or on the brain, then inspect its boundaries.
- **Yeo 7 and 17 networks** — Compare how much of a region overlaps each functional network.
- **MNI152 probe** — Enter a coordinate in millimeters to compare atlas labels at the same point.
- **Literature decoding** — Explore associations between brain regions and 41 cognitive concepts
  across 17,977 studies in the NeuroStore 2026-11 snapshot.

Trace 46 HCP-1065 white-matter bundles, or open the
[mouse and macaque edition](https://3d-brain.pages.dev/animal/) for species-specific coordinates.
The [v1.1.3 companion for Zotero 7–11](./zotero-plugin/README.md) opens a coordinate or region
selected in a PDF and saves a note with a link back to the page.

| Exploded AAL3 regions | Working-memory literature associations |
| --- | --- |
| ![Separated AAL3 brain regions][exploded] | ![Working-memory heatmap and ranked regions][heatmap] |

[exploded]: ./assets/screenshots/02-exploded-view.png
[heatmap]: ./assets/screenshots/04-functional-heatmap.png

## Quick start

With Node.js 22 or later installed, run `npm ci` once. Then use the command you need.

| Command | Result |
| --- | --- |
| `npm start` | Start the local server at `http://127.0.0.1:4173`. |
| `npm run build` | Build the website and offline edition. |
| `npm test` | Run the test suite. |
| `npm run build:zotero` | Package the Zotero plugin and generate its update feed. |

## Data provenance and license

The 3D_brain source code uses the [MIT License](./LICENSE). Bundled atlases and NeuroStore
2026-11 data retain their upstream terms. See the [third-party notices](./docs/THIRD_PARTY_LICENSES.txt).
The [atlas verification page](https://3d-brain.pages.dev/verify.html) lists original data sources
and compares rendered regions with MRIcroGL. The
[technical pipeline](https://3d-brain.pages.dev/pipeline.html) describes the coordinate transforms
and literature analysis.
