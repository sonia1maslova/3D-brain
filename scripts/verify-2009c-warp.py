"""Compare template registration and cortical atlas alignment in physical space."""
import subprocess

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import SimpleITK as sitk
from scipy import ndimage

from atlas_data_io import (
    FORWARD, MASK_2009C, MASK_NLIN6, PUBLIC, ROOT, SPACE_2009C, SPACE_NLIN6,
    TEMPLATEFLOW_CACHE, WARP_INPUTS, extra, load_2009c_to_nlin6_transform, templateflow_input,
)

RAW = ROOT / ".cache/raw_atlases"
OLD_WARP = RAW / "glasser360/warp.h5"
T1_DIGESTS = {
    SPACE_2009C: "1f27aabea9f7183dc0c69dafa71e1787b921ca778d655d9c1bf302b273d5627a",
    SPACE_NLIN6: "f675946c0a077e0682885c3d6085f10acb0dd22b2274a6cbbf04969c08a77258",
}
RAW_VOLUMES = {
    "glasser360": "MNI_Glasser_HCP_v1.0.nii.gz",
    "brodmann": "Brodmann_pijn_afni.nii.gz",
}
# Radiological order: negative RAS X (patient left) appears on the right.
CUTS = [(2, -6), (2, 13), (2, 46), (1, -18), (0, -6)]


def mask_array(image):
    return sitk.GetArrayViewFromImage(image) != 0


def dice(first, second):
    return 2 * np.count_nonzero(first & second) / (first.sum() + second.sum())


def thumbnail_slices(image):
    oriented = sitk.DICOMOrient(image, "LPS")
    volume = sitk.GetArrayViewFromImage(oriented)
    cuts = []
    for axis, ras in CUTS:
        point = [0.0, 0.0, 0.0]
        point[axis] = ras if axis == 2 else -ras
        index = oriented.TransformPhysicalPointToIndex(point)[axis]
        plane = np.take(volume, index, axis=2 - axis)
        if axis == 2:
            plane = plane[::-1]  # Anterior at top with imshow(origin="lower").
        cuts.append(plane)
    return cuts


def intensity_check(inverse, masks, native):
    moving_path = templateflow_input(f"{SPACE_2009C}_res-01_T1w.nii.gz", T1_DIGESTS[SPACE_2009C])
    moving = sitk.ReadImage(str(moving_path), sitk.sitkFloat32)
    brain = mask_array(masks[1])
    reference = sitk.GetArrayViewFromImage(native)[brain]
    transforms = {"Identity": sitk.Transform()}
    if OLD_WARP.is_file():
        transforms["Old"] = sitk.ReadTransform(str(OLD_WARP))
    transforms["New"] = inverse
    scores = {}
    panels = {}
    for name, transform in transforms.items():
        aligned = sitk.Resample(moving, native, transform, sitk.sitkLinear)
        mask = sitk.Resample(masks[0], native, transform, sitk.sitkNearestNeighbor)
        correlation = np.corrcoef(sitk.GetArrayViewFromImage(aligned)[brain], reference)[0, 1]
        overlap = dice(mask_array(mask), brain)
        scores[name] = correlation, overlap
        panels[name] = thumbnail_slices(aligned)
        print(f"T1w {name}: r={correlation:.8f} Dice={overlap:.8f}")
    correlation, overlap = scores["New"]
    assert correlation > 0.88 and correlation > scores["Identity"][0] + 0.08, scores
    assert overlap >= scores["Identity"][1], scores
    return panels


def jacobian_check(field, mask, basis):
    jacobian_image = sitk.DisplacementFieldJacobianDeterminant(field)
    jacobian = sitk.GetArrayViewFromImage(jacobian_image)
    for name, values in [("full", jacobian), ("brain", jacobian[mask_array(mask)])]:
        print(f"Jacobian {basis} {name}: min={values.min():.8f} max={values.max():.8f}")
    assert jacobian.min() > 0, f"Nonpositive determinant on {basis} axes"


def field_check(inverse, masks):
    field = inverse.GetDisplacementField()
    jacobian_check(field, masks[1], "native image")
    # ITK differentiates along image axes. Align axes to physical LPS without resampling
    # so the displacement components and spatial derivatives use the same basis.
    jacobian_check(sitk.DICOMOrient(field, "LPS"), sitk.DICOMOrient(masks[1], "LPS"), "LPS")
    forward = sitk.ReadTransform(str(templateflow_input(FORWARD, WARP_INPUTS[FORWARD])))
    for space, mask, transforms in [
        ("NLin6", masks[1], [forward, inverse]),
        ("2009c", masks[0], [inverse, forward]),
    ]:
        # SimpleITK applies the last transform first. Rasterizing the composition gives
        # T(q) - q exactly at every reference voxel center, without sampling a second field.
        composition = sitk.CompositeTransform(transforms)
        residual = sitk.TransformToDisplacementField(
            composition, sitk.sitkVectorFloat64, mask.GetSize(), mask.GetOrigin(),
            mask.GetSpacing(), mask.GetDirection(),
        )
        vectors = sitk.GetArrayViewFromImage(residual)[mask_array(mask)]
        errors = np.linalg.norm(vectors, axis=1)
        print(f"Round trip {space}: n={len(errors)} mean={errors.mean():.8f} "
              f"p95={np.percentile(errors, 95):.8f} max={errors.max():.8f} mm")
        assert errors.mean() < 0.05 and errors.max() < 0.5, space


def old_atlas(atlas_id, relative):
    result = subprocess.run(
        ["git", "show", f"HEAD:{relative}"], cwd=ROOT, capture_output=True,
    )
    if result.returncode:
        print(f"{atlas_id}: HEAD baseline unavailable: {result.stderr.decode().strip()}")
        return None
    data, affine, _ = extra["load_nii_bytes"](result.stdout)
    assert np.array_equal(affine, extra["FSL_2MM_AFFINE"])
    return data


def ras_points(indices):
    affine = extra["FSL_2MM_AFFINE"]
    return indices @ affine[:3, :3].T + affine[:3, 3]


def atlas_metrics(volume, references):
    indices = np.argwhere(volume != 0)
    mask = volume != 0
    size = len(indices)
    coords = ras_points(indices)
    inside = np.count_nonzero(mask & references[0])
    overlaps = [dice(mask, reference) for reference in references]
    print(f"n={size} inside={100 * inside / size:.6f}% outside={size - inside} "
          f"Dice(Schaefer, HO, Yeo)={np.round(overlaps, 8)} "
          f"RAS bounds={coords.min(axis=0)} .. {coords.max(axis=0)} "
          f"mean={coords.mean(axis=0).round(6)}")
    return [inside / size, *overlaps]


def roi_centers(volume, atlas_id):
    centers = []
    for label, box in enumerate(ndimage.find_objects(volume), start=1):
        assert box is not None, (atlas_id, label)
        start = np.array([component.start for component in box])
        indices = np.argwhere(volume[box] == label) + start
        center = indices.mean(axis=0)
        centers.append(ras_points(center))
        if atlas_id == "glasser360" and label in (14, 194):
            rounded = np.floor(center + 0.5).astype(int)
            if volume[tuple(rounded)] != label:
                distance = np.linalg.norm(ras_points(indices) - ras_points(center), axis=1)
                rounded = indices[np.argmin(distance)]
            assert volume[tuple(rounded)] == label
            print(f"RSC {label}: mean={centers[-1].round(6)} snapped={ras_points(rounded)}")
    return np.array(centers)


def atlas_check(atlas_id, reference, native, references):
    relative = f"public/atlases/{atlas_id}/{atlas_id}.nii.gz"
    built = sitk.ReadImage(str(ROOT / relative))
    assert built.IsSameImageGeometryAs(reference)
    new = sitk.GetArrayFromImage(built).T
    old = old_atlas(atlas_id, relative)
    raw = sitk.ReadImage(str(RAW / atlas_id / RAW_VOLUMES[atlas_id]))
    aligned = sitk.Resample(raw, reference, sitk.Transform(), sitk.sitkNearestNeighbor)
    identity = sitk.GetArrayFromImage(aligned).T.astype(np.int32)
    if atlas_id == "glasser360":
        identity[identity > 1000] -= 820
    else:
        identity[identity > 100] -= 61

    volumes = {}
    if old is not None and not np.array_equal(old, new):
        volumes["Old"] = old
    volumes.update({"Identity": identity, "New": new})
    scores = {}
    centers = {}
    panels = {}
    for name, data in volumes.items():
        print(atlas_id, name)
        scores[name] = atlas_metrics(data, references)
        centers[name] = roi_centers(data, atlas_id)
        if name != "Identity":
            overlay = sitk.GetImageFromArray((data.T != 0).astype(np.uint8))
            overlay.CopyInformation(reference)
            aligned = sitk.Resample(overlay, native, sitk.Transform(), sitk.sitkNearestNeighbor)
            panels[name] = thumbnail_slices(aligned)
    for baseline in volumes.keys() - {"New"}:
        shift = np.linalg.norm(centers["New"] - centers[baseline], axis=1)
        print(f"Shift new - {baseline}: mean={shift.mean():.6f} median={np.median(shift):.6f} "
              f"p95={np.percentile(shift, 95):.6f} max={shift.max():.6f} mm")
    if "Old" in scores:
        assert np.all(np.array(scores["New"][:3]) > scores["Old"][:3]), atlas_id
    assert scores["New"][0] > scores["Identity"][0], atlas_id
    return panels


def save_qc(native, brain_mask, intensities, atlases):
    background = thumbnail_slices(native)
    voxels = sitk.GetArrayViewFromImage(native)[mask_array(brain_mask)]
    contour = np.percentile(voxels, 60)
    upper = np.percentile(voxels, 99)
    t1_upper = np.percentile(np.concatenate([cut.ravel() for cut in intensities["Identity"]]), 99)
    rows = [("T1w / " + name, cuts, True) for name, cuts in intensities.items()]
    for atlas_id, panels in atlases.items():
        rows.extend((f"{atlas_id} / {name}", cuts, False) for name, cuts in panels.items())
    fig, axes = plt.subplots(len(rows), len(CUTS), figsize=(12, 2.5 * len(rows)))
    for row, (title, cuts, is_t1) in enumerate(rows):
        for column, plane in enumerate(cuts):
            ax = axes[row, column]
            base = background[column]
            if is_t1:
                ax.imshow(plane, cmap="gray", origin="lower", vmin=0, vmax=t1_upper)
                ax.contour(base, levels=[contour], colors=["#fd785a"], linewidths=0.4)
            else:
                ax.imshow(base, cmap="gray", origin="lower", vmin=0, vmax=upper)
                rgba = np.zeros((*plane.shape, 4))
                rgba[..., :3] = [0.0, 0.9, 1.0]
                rgba[..., 3] = 0.40 * plane
                ax.imshow(rgba, origin="lower")
            ax.set_xticks([])
            ax.set_yticks([])
            if column == 0:
                ax.set_ylabel(title)
            if row == 0:
                axis, coordinate = CUTS[column]
                ax.set_title(f"{'XYZ'[axis]} = {coordinate} mm")
    fig.suptitle("NLin6 reference | T1w with native intensity contour | atlas coverage in cyan")
    fig.tight_layout(rect=[0, 0, 1, 0.98])
    output = TEMPLATEFLOW_CACHE / "warp_qc.png"
    fig.savefig(output, dpi=140)
    plt.close(fig)
    print(output)


def main():
    masks = [sitk.ReadImage(str(templateflow_input(name, WARP_INPUTS[name])))
             for name in (MASK_2009C, MASK_NLIN6)]
    path = templateflow_input(f"{SPACE_NLIN6}_res-01_T1w.nii.gz", T1_DIGESTS[SPACE_NLIN6])
    native = sitk.ReadImage(str(path), sitk.sitkFloat32)
    inverse = load_2009c_to_nlin6_transform()
    panels = intensity_check(inverse, masks, native)
    field_check(inverse, masks)
    reference = sitk.ReadImage(str(PUBLIC / "demo/Schaefer100_2mm.nii.gz"))
    cortical = sitk.ReadImage(str(PUBLIC / "atlases/anatomical-mni152/cortex.nii.gz"))
    assert cortical.IsSameImageGeometryAs(reference)
    yeo = sitk.ReadImage(str(PUBLIC / "analysis/decoder/yeo7-1mm.nii.gz"))
    yeo = sitk.Resample(yeo, reference, sitk.Transform(), sitk.sitkNearestNeighbor)
    references = [mask_array(image).T for image in (reference, cortical, yeo)]
    atlases = {atlas: atlas_check(atlas, reference, native, references) for atlas in RAW_VOLUMES}
    save_qc(native, masks[1], panels, atlases)


if __name__ == "__main__":
    main()
