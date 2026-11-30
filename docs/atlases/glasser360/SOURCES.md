# HCP-MMP1.0

Glasser et al. (2016), Nature. https://doi.org/10.1038/nature18933

The FSL adaptation of the AFNI volume and its XML are from
https://github.com/mbedini/The-HCP-MMP1.0-atlas-in-FSL .
The source README identifies the likely template as ICBM 2009c asymmetric.
We applied the TemplateFlow 2009cAsym-to-NLin6Asym image transform and sampled
labels by nearest neighbour on the FSL 2 mm grid. Left IDs are unchanged;
right IDs 1001–1180 become 181–360. Both grids have LAS voxel order in RAS world coordinates.

Long names and 22 sections follow Dianne Patterson's HCP-MMP1 UniqueRegionList.
Chinese display names and lookup aliases are project annotations. Brodmann aliases
indicate approximate anatomical correspondences. The original HCP parcellation is
surface based. Projection into a volume introduces localization uncertainty,
especially across neighbouring banks of a sulcus. Coalson et al. (2018), PNAS.
https://doi.org/10.1073/pnas.1801582115

https://raw.githubusercontent.com/mikbuch/mmp-distances/master/HCP-MMP1_UniqueRegionList.csv

https://templateflow.s3.amazonaws.com/tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_from-MNI152NLin2009cAsym_mode-image_xfm.h5
