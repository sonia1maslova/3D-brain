# Brodmann Areas (Pijnenburg et al., 2021)

Digitized histological Brodmann cortical atlas reconstructed in MRI space by:
Pijnenburg, R., Scholtens, L. H., Ardesch, D. J., de Lange, S. C., Wei, Y., & van den Heuvel, M. P. (2021).
Myelo- and cytoarchitectonic microstructural and functional human cortical atlases reconstructed in common MRI space.
NeuroImage, 239, 118274. https://doi.org/10.1016/j.neuroimage.2021.118274

Volumetric MNI 2009c asymmetric distribution (`Brodmann_pijn_afni.nii.gz`, 78 bilateral labels) sourced from AFNI:
https://afni.nimh.nih.gov/pub/dist/atlases/afni_atlases_dist/Brodmann_pijn_afni.nii.gz

Left IDs 1–39 are unchanged. Right IDs 101–139 are remapped to 40–78.
Bilingual Chinese display labels and searchable neuroanatomical aliases are project annotations.

The upstream file tpl-MNI152NLin6Asym_from-MNI152NLin2009cAsym_mode-image_xfm.h5
(MD5 b7130989291ddb85642e19940aaec4c1) encodes the opposite image transform.
See https://github.com/templateflow/tpl-MNI152NLin6Asym/issues/9.

We use the NLin6-to-2009c image transform (MD5 1f9b29f2d5cb898cc97243fe92ee9304):
https://templateflow.s3.amazonaws.com/tpl-MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_from-MNI152NLin6Asym_mode-image_xfm.h5
Its pull mapping takes 2009c physical points into NLin6. We invert this field on the
1 mm 2009c grid with SimpleITK.InvertDisplacementField and linearly interpolate
the inverse vectors onto the 1 mm MNI152NLin6Asym grid. We then sample the source
labels by nearest neighbour onto the FSL 2 mm grid.
