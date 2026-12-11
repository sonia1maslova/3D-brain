# Mouse Allen Brain Common Coordinate Framework v3 (CCFv3)

## Upstream Official Source
- **Annotation Volume (100 μm)**: Allen Institute for Brain Science — `annotation_100.nrrd` (`ccf_2017`)
  `https://download.alleninstitute.org/informatics-archive/current-release/mouse_ccf/annotation/ccf_2017/annotation_100.nrrd`
- **Structure Ontology Graph**: Allen Brain Atlas API — `structure_graph_download/1.json`
  `https://api.brain-map.org/api/v2/structure_graph_download/1.json`

## Parcellation & Coordinate Calibration
- The named gray-matter leaf structures in CCFv3 `annotation_100.nrrd` are aggregated along the official Allen ontology hierarchy into 73 canonical bilateral neuroanatomical structures (146 left/right regions covering Isocortex, Olfactory Areas, Hippocampal Formation, Striatum/Pallidum/Amygdala, Thalamus/Hypothalamus, Midbrain/Pons/Medulla, and Cerebellum). Coarse division-level unassigned parenchyma IDs (`OLF`, `HPF`, `CTXsp`, `STR`, `PAL`, `TH`, `HY`, `CB`) are excluded so they do not contaminate specific named nuclei with detached boundary voxels.
- Axes are reoriented into canonical RAS+ NIfTI (`0.1 mm` isotropic, shape `114 × 132 × 80`) referenced to Mouse Bregma following the CCFv3 / International Brain Laboratory calibration (`ML = 5.70 mm`, `AP = 5.40 mm`, `DV = 0.332 mm` from anterior-dorsal-left CCF origin):
  - `+X` = Right (ML mm)
  - `+Y` = Anterior relative to Bregma (AP mm)
  - `+Z` = Dorsal/Superior relative to Bregma skull surface (DV mm; ventral depth is negative)

## Primary Citation
- Wang, Q., Ding, S.-L., Li, Y., Royall, J., Feng, D., Lesnar, P., Graddis, N., Naeemi, M., Facer, B., Ho, A., Dolbeare, T., Blanchard, B., Dee, N., Wakeman, W., Hirokawa, K. E., Szafer, A., Sunkin, S. M., Oh, S. W., Bernard, A., ... Ng, L. (2020). *The Allen Mouse Brain Common Coordinate Framework: A 3D Reference Atlas.* Cell, 181(4), 936–953.e20. https://doi.org/10.1016/j.cell.2020.04.007
