# HCP-MMP1.0

Glasser et al. (2016), Nature. https://doi.org/10.1038/nature18933

The FSL adaptation of the AFNI volume and its XML are from
https://github.com/mbedini/The-HCP-MMP1.0-atlas-in-FSL .
The source README identifies the likely template as ICBM 2009c asymmetric.
Left IDs are unchanged;
right IDs 1001–1180 become 181–360. Both grids have LAS voxel order in RAS world coordinates.

Long names and 22 sections follow Dianne Patterson's HCP-MMP1 UniqueRegionList.
Chinese display names and lookup aliases are project annotations. Brodmann aliases
indicate approximate anatomical correspondences. The original HCP parcellation is
surface based. Projection into a volume introduces localization uncertainty,
especially across neighbouring banks of a sulcus. Coalson et al. (2018), PNAS.
https://doi.org/10.1073/pnas.1801582115

https://raw.githubusercontent.com/mikbuch/mmp-distances/master/HCP-MMP1_UniqueRegionList.csv

The upstream file tpl-MNI152NLin6Asym_from-MNI152NLin2009cAsym_mode-image_xfm.h5
(MD5 b7130989291ddb85642e19940aaec4c1) encodes the opposite image transform.
See https://github.com/templateflow/tpl-MNI152NLin6Asym/issues/9.

We use the NLin6-to-2009c image transform (MD5 1f9b29f2d5cb898cc97243fe92ee9304):
https://templateflow.s3.amazonaws.com/tpl-MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_from-MNI152NLin6Asym_mode-image_xfm.h5
Its pull mapping takes 2009c physical points into NLin6. We invert this field on the
1 mm 2009c grid with SimpleITK.InvertDisplacementField and linearly interpolate
the inverse vectors onto the 1 mm MNI152NLin6Asym grid. We then sample the source
labels by nearest neighbour onto the FSL 2 mm grid.
