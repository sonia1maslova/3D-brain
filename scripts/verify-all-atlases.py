"""Reconstruct atlas labels from upstream images and audit the shipped NIfTI grids."""
import ast
import gzip
import hashlib
import io
import json
import os
import re
import struct
import subprocess
import sys
import tarfile
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / ".cache/raw_atlases"
CACHE = RAW / "upstream_verify"
REPORT = ROOT / ".cache/verify_report"
ATLASES = ROOT / "public/atlases"
ANATOMY = "anatomical-mni152"
MOUSE = "mouse-ccfv3"
MACAQUE = "macaque-nmt2"
TRACTS = "hcp1065-tracts"
sys.path.insert(0, str(ROOT / ".cache/itk"))
os.environ["MPLCONFIGDIR"] = str(REPORT / "matplotlib")
sys.dont_write_bytecode = True

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import SimpleITK as sitk
from scipy import ndimage
from scipy.io import loadmat

import atlas_data_io as atlas_io


def save_json(name, data):
    (REPORT / name).write_text(json.dumps(data, indent=2, allow_nan=False), encoding="utf8")


def metadata(atlas):
    return json.loads((ATLASES / atlas / "atlas.json").read_text(encoding="utf8"))


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1048576), b""):
            digest.update(block)
    return digest.hexdigest()


def sources():
    base = ("https://raw.githubusercontent.com/ThomasYeoLab/CBIG/master/stable_projects/"
            "brain_parcellation/Schaefer2018_LocalGlobal/Parcellations/MNI/")
    urls = {
        f"schaefer{n}": base + f"Schaefer2018_{n}Parcels_7Networks_order_FSLMNI152_2mm.nii.gz"
        for n in (100, 200)
    }
    urls.update({
        "aal3": "https://www.oxcns.org/AAL3v1_for_SPM12.zip",
        "destrieux2009": "https://www.nitrc.org/frs/download.php/11942/destrieux2009.tgz",
        "brainnetome246": ("https://scalablebrainatlas.incf.org/templates/BNA/source/"
                           "BN_Atlas_274_noCb_uint16.nii.gz"),
        "desikan-killiany": ("https://raw.githubusercontent.com/rmarkello/abagen/main/"
                             "abagen/data/atlas-desikankilliany.nii.gz"),
    })
    hashes = {}
    for atlas in urls:
        if atlas != "schaefer100":
            notes = (ATLASES / atlas / "SOURCES.md").read_text(encoding="utf8")
            hashes[atlas] = re.search(r"[0-9a-f]{64}", notes)[0]
    notes = (ATLASES / ANATOMY / "SOURCES.md").read_text(encoding="utf8")
    for layer in metadata(ANATOMY)["layers"]:
        name = layer["id"]
        filename = Path(layer["source"]["nifti"]).name
        urls[name] = re.search(r"https://[^)\s]+/" + re.escape(filename), notes)[0]
        hashes[name] = layer["source"]["sha256"]
    return urls, hashes


def upstream():
    CACHE.mkdir(parents=True, exist_ok=True)
    REPORT.mkdir(parents=True, exist_ok=True)
    urls, hashes = sources()

    def fetch(name):
        url = urls[name]
        path = CACHE / url.split("/")[-1]
        record = {"url": url, "path": path.relative_to(ROOT).as_posix(),
                  "expected_download_sha256": hashes.get(name)}
        if not path.is_file() or not path.stat().st_size or (
            name in hashes and sha256(path) != hashes[name]
        ):
            partial = REPORT / (path.name + ".part")
            result = subprocess.run(
                ["curl", "-fsSL", "--retry", "3", "--max-time", "150", url, "-o", str(partial)],
                capture_output=True, text=True,
            )
            if result.returncode or not partial.stat().st_size:
                record["error"] = result.stderr or "Empty download"
            elif name in hashes and sha256(partial) != hashes[name]:
                record["rejected_sha256"] = sha256(partial)
                record["rejected_bytes"] = partial.stat().st_size
                record["error"] = "Downloaded file failed the documented SHA-256 check"
                if b"Making sure you" in partial.read_bytes()[:200]:
                    record["error"] = "NITRC returned an HTML bot challenge instead of the archive"
            if "error" in record:
                if name != "destrieux2009":
                    return record
                # Nilearn stores the extracted member, so no archive digest can be inferred.
                member = "destrieux2009_rois_lateralized.nii.gz"
                nilearn = Path(os.environ.get("NILEARN_DATA", Path.home() / "nilearn_data"))
                cached = nilearn / "destrieux_2009" / member
                if not cached.is_file():
                    cached = CACHE / member
                if not cached.is_file() or cached.read_bytes()[:2] != b"\x1f\x8b":
                    return record
                path = CACHE / member
                path.write_bytes(cached.read_bytes())
                record["download_error"] = record.pop("error")
                record["fallback"] = "Nilearn destrieux_2009 cache, extracted member only"
                record["path"] = path.relative_to(ROOT).as_posix()
                record["sha256"] = sha256(path)
                return record
            partial.replace(path)
        record["sha256"] = sha256(path)
        if name in hashes and hashes[name] != record["sha256"]:
            record["error"] = "Upstream digest differs from documented SHA-256"
        return record

    with ThreadPoolExecutor(max_workers=5) as pool:
        manifest = dict(zip(urls, pool.map(fetch, urls)))
    save_json("upstream.json", manifest)
    return manifest



def read(path):
    return sitk.ReadImage(str(path))


def xyz(image):
    return sitk.GetArrayFromImage(image).T


def affine(image):
    matrix = np.eye(4)
    matrix[:3, :3] = np.reshape(image.GetDirection(), (3, 3)) * image.GetSpacing()
    matrix[:3, 3] = image.GetOrigin()
    matrix[:2] *= -1  # SimpleITK stores LPS, the application uses RAS.
    return matrix


def grid(image):
    return {
        "dims": image.GetSize(), "spacing": image.GetSpacing(), "affine": affine(image).tolist(),
    }


def geometry_delta(first, second):
    return float(np.max(np.abs(affine(first) - affine(second))))


def check(condition, message):
    if not condition:
        raise ValueError(message)


def dice(first, second):
    return float(2 * np.count_nonzero(first & second) / (first.sum() + second.sum()))


def comparison(expected, actual):
    check(expected.shape == actual.shape, "Mismatched comparison shapes")
    count = int(np.count_nonzero(expected != actual))
    return {
        "diff_voxels": count, "total_voxels": actual.size,
        "exact_percent": 100 * (actual.size - count) / actual.size,
        "mask_dice": dice(expected != 0, actual != 0),
        "nonzero_voxels": int(np.count_nonzero(actual)),
    }


def centers(data, image):
    indices = np.nonzero(data)
    ids = data[indices].astype(int)
    counts = np.bincount(ids)
    active = np.flatnonzero(counts)
    means = [np.bincount(ids, axis)[active] / counts[active] for axis in indices]
    world = np.stack(means, axis=1) @ affine(image)[:3, :3].T + affine(image)[:3, 3]
    return dict(zip(active.tolist(), world))


def bad_sign(x, side):
    return (side == "left" and x >= 0) or (side == "right" and x <= 0)


def specs(script, key):
    # Read only the curated selection table. No production mapping functions are executed.
    tree = ast.parse((ROOT / "scripts" / script).read_text(encoding="utf8"))
    for node in tree.body:
        if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", "") == key:
            return ast.literal_eval(node.value)
    raise KeyError(key)


def extract_member(archive, member):
    destination = REPORT / "official" / Path(member).name
    destination.parent.mkdir(exist_ok=True)
    if archive.suffix == ".zip":
        with zipfile.ZipFile(archive) as package:
            payload = package.read(member)
    else:
        with tarfile.open(archive) as package:
            payload = package.extractfile(member).read()
    destination.write_bytes(payload)
    return destination


def official_files(manifest):
    paths = {}
    for name, record in manifest.items():
        if "error" in record:
            continue
        path = ROOT / record["path"]
        if name == "aal3":
            path = extract_member(path, "AAL3/AAL3v1.nii.gz")
        if name == "destrieux2009" and path.suffix == ".tgz":
            path = extract_member(path, "destrieux2009_rois_lateralized.nii.gz")
        paths[name] = path
    paths["glasser360"] = RAW / "glasser360/MNI_Glasser_HCP_v1.0.nii.gz"
    paths["brodmann"] = RAW / "brodmann/Brodmann_pijn_afni.nii.gz"
    return paths


def template(name):
    return read(atlas_io.TEMPLATEFLOW_CACHE / name)


def warp_metrics(inverse, native):
    moving = template(f"{atlas_io.SPACE_2009C}_res-01_T1w.nii.gz")
    source_mask = template(atlas_io.MASK_2009C)
    target_mask = template(atlas_io.MASK_NLIN6)
    brain = xyz(target_mask) != 0
    moving = sitk.Cast(moving, sitk.sitkFloat32)
    aligned = sitk.Resample(moving, native, inverse, sitk.sitkLinear)
    labels = sitk.Resample(source_mask, native, inverse, sitk.sitkNearestNeighbor)
    # Derivatives must be taken along the axes of the displacement components.
    field = sitk.DICOMOrient(inverse.GetDisplacementField(), "LPS")
    jacobian = xyz(sitk.DisplacementFieldJacobianDeterminant(field))
    results = {
        "t1_r": float(np.corrcoef(xyz(aligned)[brain], xyz(native)[brain])[0, 1]),
        "mask_dice": dice(xyz(labels) != 0, brain),
        "jacobian_lps": [float(jacobian.min()), float(jacobian.max())],
        "inputs_sha256": {
            name: sha256(atlas_io.TEMPLATEFLOW_CACHE / name)
            for name in [*atlas_io.WARP_INPUTS, atlas_io.INVERSE_NAME,
                         f"{atlas_io.SPACE_2009C}_res-01_T1w.nii.gz",
                         f"{atlas_io.SPACE_NLIN6}_res-01_T1w.nii.gz"]
        },
    }
    del field, jacobian
    forward = sitk.ReadTransform(str(atlas_io.TEMPLATEFLOW_CACHE / atlas_io.FORWARD))
    for name, mask, order in [
        ("NLin6", target_mask, [forward, inverse]),
        ("2009c", source_mask, [inverse, forward]),
    ]:
        residual = sitk.TransformToDisplacementField(
            sitk.CompositeTransform(order), sitk.sitkVectorFloat64, mask.GetSize(),
            mask.GetOrigin(), mask.GetSpacing(), mask.GetDirection(),
        )
        vectors = sitk.GetArrayViewFromImage(residual)[xyz(mask).T != 0]
        errors = np.linalg.norm(vectors, axis=1)
        results[name] = {"n": len(errors), "mean_mm": float(errors.mean()),
                         "max_mm": float(errors.max())}
        del residual, vectors
    return results


def anatomy_reference(paths, images, arrays, labels, result):
    expected = []
    result["layers"] = {}
    for name, built, actual in zip(("cortex", "subcortex", "cerebellum"), images, arrays):
        source = read(paths[name])
        original = xyz(source).astype(int)
        entries = [row for row in labels if row["layer"] == name]
        lookup = np.zeros(max(int(actual.max()), len(labels)) + 1, dtype=int)
        lookup[1:] = -1
        for entry in entries:
            lookup[entry["id"]] = entry["source_id"]
        if name == "subcortex":
            keep = [*range(4, 12), *range(15, 22)]
            check(sorted(lookup[lookup > 0]) == keep, "Unexpected subcortical selection")
            original[~np.isin(original, keep)] = 0
        reverse = lookup[actual]
        metrics = comparison(original, reverse)
        metrics.update({
            "source_sha256": sha256(paths[name]), "built_sha256": result["built_sha256"][name],
            "max_affine_delta": geometry_delta(source, built), "source_grid": grid(source),
            "regions": len(entries),
        })
        reference = np.zeros_like(actual)
        columns = np.arange(original.shape[0])[:, None, None]
        x = affine(source)[0, 0] * columns + affine(source)[0, 3]
        for entry in entries:
            mask = original == entry["source_id"]
            if name == "cortex":
                mask &= (x <= 0) if entry["hemisphere"] == "left" else (x > 0)
            reference[mask] = entry["id"]
        if name == "cortex":
            metrics["split_errors"] = int(np.count_nonzero(reference != actual))
            metrics["midline_left_voxels"] = int(np.count_nonzero((x == 0) & (reference != 0)))
        result["layers"][name] = metrics
        expected.append(reference)
    result["max_affine_delta"] = max(row["max_affine_delta"] for row in result["layers"].values())
    return expected


def mouse_reference(image, result):
    path = RAW / "allen_ccfv3/annotation_100.nrrd"
    graph = RAW / "allen_ccfv3/structure_graph_1.json"
    result["inputs_sha256"] = {file.name: sha256(file) for file in (path, graph)}
    raw = xyz(read(path))
    check(raw.shape == (132, 80, 114), "Unexpected Allen grid")
    regions = specs("prepare-mouse-ccfv3.py", "CURATED_REGIONS")
    rank = {}
    for index, region in enumerate(regions):
        for acronym in region[1]:
            rank.setdefault(acronym, index + 1)
    excluded = {"OLF", "HPF", "CTXsp", "STR", "PAL", "TH", "HY", "CB", "IG"}
    mapping = {}

    def visit(node, inherited):
        name = node["acronym"]
        # Earlier curated ancestors take precedence over later residual groups.
        group = min(inherited, rank.get(name, len(regions) + 1))
        if name not in excluded and group <= len(regions):
            mapping[node["id"]] = group
        for child in node["children"]:
            visit(child, group)

    visit(json.loads(graph.read_text(encoding="utf8"))["msg"][0], len(regions) + 1)
    ids, positions = np.unique(raw, return_inverse=True)
    table = np.array([mapping.get(key, 0) for key in ids], dtype=np.uint16)
    grouped = table[positions].reshape(raw.shape)
    ras = np.moveaxis(grouped[::-1, ::-1], 2, 0)
    sides = np.arange(114)[:, None, None] >= 57
    reference = np.where(ras, 2 * ras - 1 + sides, 0).astype(np.uint16)
    removed = 0
    # Apply documented 26-connected speck removal only within each ROI's bounding box.
    for label, box in enumerate(ndimage.find_objects(reference), start=1):
        region = reference[box]
        mask = region == label
        if mask.sum() < 200:
            continue
        components, _ = ndimage.label(mask, structure=np.ones((3, 3, 3)))
        specks = mask & (np.bincount(components.ravel())[components] < 5)
        if (mask & ~specks).sum() >= 5:
            removed += int(specks.sum())
            region[specks] = 0
    bregma = np.diag([0.1, 0.1, 0.1, 1])
    bregma[:3, 3] = [-5.7, -7.7, -7.568]
    result.update({
        "speck_voxels_removed": removed, "ontology_ids_used": int(np.count_nonzero(table)),
        "max_affine_delta": float(np.abs(affine(image) - bregma).max()),
        "midline_x_mm": -image.TransformIndexToPhysicalPoint((57, 0, 0))[0],
        "mirror_plane_x_mm": -image.TransformContinuousIndexToPhysicalPoint((56.5, 0, 0))[0],
    })
    return reference


def macaque_reference(image, result):
    path = RAW / "nmt_v2_1/NMT_v2.1_sym.tgz"
    result["inputs_sha256"] = {path.name: sha256(path)}
    sources = []
    mapping = {}
    with tarfile.open(path) as package:
        for family, level in [("CHARM", 4), ("SARM", 3)]:
            base = "NMT_v2.1_sym"
            filename = f"{family}_{level}_in_{base}_05mm.nii.gz"
            member = f"{base}/{base}_05mm/supplemental_{family}/{filename}"
            file = REPORT / filename
            file.write_bytes(package.extractfile(member).read())
            result["inputs_sha256"][filename] = sha256(file)
            sources.append(read(file))
            active = set(np.unique(xyz(sources[-1]))) - {0}
            result[family] = len(active)
            key = f"{base}/tables_{family}/{family}_key_{level}.txt"
            rows = package.extractfile(key).read().decode("utf8").splitlines()[1:]
            for line in rows:
                fields = line.split("\t")
                if len(fields) >= 3 and int(fields[0]) in active:
                    mapping[int(fields[0])] = len(mapping) + 1
    check(geometry_delta(*sources) == 0, "CHARM/SARM geometry conflict")
    cortex, subcortex = map(xyz, sources)
    check(not np.any((cortex > 0) & (subcortex > 0)), "Overlapping NMT layers")
    volume = (cortex + subcortex).astype(int)
    table = np.zeros(int(volume.max()) + 1, dtype=np.uint16)
    for key, label in mapping.items():
        table[key] = label
    # Two IDs are in the CHARM volume but absent from its level-4 key. Quantify both
    # the raw omissions and agreement with the project's key-only composition.
    unknown = set(np.unique(volume).tolist()) - {0} - mapping.keys()
    result["unlisted_source_ids"] = {
        str(key): int(np.count_nonzero(volume == key)) for key in sorted(unknown)
    }
    check(unknown == {45, 545}, "Unexpected unlisted NMT IDs")
    bounds = ndimage.find_objects((volume > 0).astype(int))[0]
    crop = tuple(slice(max(0, span.start - 1), span.stop + 1) for span in bounds)
    result["max_affine_delta"] = geometry_delta(sources[0][crop], image)
    source_ids = np.zeros(len(mapping) + 1, dtype=int)
    for entry in metadata(MACAQUE)["labels"]:
        source_ids[entry["id"]] = entry["source_id"]
    result["raw_composition"] = comparison(volume[crop], source_ids[xyz(image)])
    result["source_grid"] = grid(sources[0])
    result["ebz_bounds_mm"] = [
        (affine(image) @ [*indices, 1])[:3].tolist()
        for indices in [(0, 0, 0), np.array(image.GetSize()) - 1]
    ]
    return table[volume[crop]]



LANDMARKS = {
    "human": {
        "Left Broca": [-48, 18, 18], "Left hippocampus": [-26, -20, -16],
        "Right hippocampus": [26, -20, -16], "Right angular": [46, -60, 36],
        "Left primary motor": [-38, -22, 56], "Midline PCC": [0, -52, 26],
    },
    MOUSE: {
        "Left CA1": [-1.8, -2.0, -1.4], "Right CA1": [1.8, -2.0, -1.4],
        "Left MOp": [-1.5, 1.0, -0.8],
    },
    MACAQUE: {
        "Left dlPFC": [-14, 24, 18], "Right dlPFC": [14, 24, 18],
        "Left hippocampus": [-12, -4, -2],
    },
}


def probes(atlas, image, arrays, rng):
    foreground = np.logical_or.reduce([data > 0 for data in arrays])
    points = []
    for kind, mask, count in [
        ("interior", foreground, 200),
        ("boundary", ndimage.binary_dilation(foreground) & ~foreground, 10),
        ("background", ~foreground, 10),
    ]:
        flat = rng.choice(np.flatnonzero(mask), count, replace=False)
        indices = np.stack(np.unravel_index(flat, mask.shape), axis=1)
        for center in indices:
            index = center + rng.uniform(-0.25, 0.25, 3)
            x, y, z = image.TransformContinuousIndexToPhysicalPoint(index.tolist())
            points.append((kind, None, [-x, -y, z]))
    for name, point in LANDMARKS.get(atlas, LANDMARKS["human"]).items():
        points.append(("landmark", name, point))
    samples = []
    for kind, name, point in points:
        x, y, z = point
        continuous = image.TransformPhysicalPointToContinuousIndex((-x, -y, z))
        voxel = image.TransformPhysicalPointToIndex((-x, -y, z))
        check(all(0 <= i < size for i, size in zip(voxel, image.GetSize())), str(point))
        ids = [int(array[voxel]) for array in arrays]
        samples.append({"kind": kind, "name": name, "point": point, "continuous": continuous,
                        "voxel": voxel, "layer_ids": ids, "ids": [key for key in ids if key]})
    return samples


def panels(atlas, headings, badge):
    figure = plt.figure(figsize=(10, 3.5), dpi=160, facecolor="#f9fbfc")
    figure.text(0.024, 0.928, atlas, fontsize=13, weight="bold", color="#19354b", va="center")
    figure.text(0.975, 0.928, badge, ha="right", va="center", fontsize=9, color="#14455c",
                bbox={"boxstyle": "round,pad=0.5", "fc": "#deedf3", "ec": "none"})
    axes = []
    for index, title in enumerate(headings):
        left = 0.017 + index * 0.327
        axis = figure.add_axes([left, 0.105, 0.312, 0.635])
        axis.axis("off")
        figure.text(left + 0.156, 0.805, title, ha="center", fontsize=9, color="#354b5f")
        axes.append(axis)
    return figure, axes


def markers(axis, codes):
    for (x, y), letter in zip([(-0.05, 0.5), (1.05, 0.5), (0.5, 1.04), (0.5, -0.04)], codes):
        axis.text(x, y, letter, transform=axis.transAxes, ha="center", va="center",
                  fontsize=7, color="#506983", weight="bold")


def finish(figure, atlas, footer):
    figure.text(0.5, 0.017, footer, ha="center", fontsize=7, color="#506983")
    figure.savefig(REPORT / "triptychs" / f"{atlas}.png", dpi=160)
    plt.close(figure)


def triptych(atlas, image, expected, actual, native, result):
    # Composite labels use the same visual priority as the viewer. Differences retain
    # every layer, including overlapping structures hidden by this display priority.
    difference = np.any(expected != actual, axis=0)
    animal = atlas in (MOUSE, MACAQUE)
    densities = np.any(actual != 0, axis=0).sum(axis=(0, 1))
    cut = int(np.argmax(difference.sum(axis=(0, 1)) if difference.any() else densities))
    z = image.TransformIndexToPhysicalPoint((0, 0, cut))[2]
    count = result["diff_voxels"]
    badge = (f"{count:,} / {result['total_voxels']:,} diff voxels   "
             f"({result['exact_percent']:.3f}% exact)")
    if result["class"] in ("B", "C"):
        badge += f"   Dice {result['mask_dice']:.5f}"
    figure, axes = panels(atlas, ["Official source · derived", "3D_brain · NIfTI",
                                  "Difference · official ≠ 3D_brain"], badge)
    flip = int(np.sign(affine(image)[0, 0]))

    def plane(volume):
        return volume[::flip, :, cut].T

    if animal:
        background = np.full(plane(difference).shape, 0.87)
    else:
        aligned = sitk.Resample(native, image, sitk.Transform(), sitk.sitkLinear)
        background = plane(xyz(aligned)).astype(float)
        background = 0.14 + 0.70 * np.clip(background / np.percentile(background, 99.8), 0, 1)
    for index, axis in enumerate(axes):
        axis.imshow(background, cmap="gray", origin="lower", vmin=0, vmax=1)
        if index < 2:
            for layer in (expected, actual)[index]:
                labels = plane(layer)
                colors = plt.cm.turbo(0.05 + 0.90 * ((labels * 0.618033989) % 1))
                colors[..., 3] = (labels > 0) * 0.83
                axis.imshow(colors, origin="lower", interpolation="nearest")
        else:
            overlay = np.zeros((*background.shape, 4))
            overlay[plane(difference)] = [1, 0.12, 0.22, 1]
            axis.imshow(overlay, origin="lower", interpolation="nearest")
        markers(axis, "LRAP")
    note = "All layers counted separately" if atlas == ANATOMY else "Full volume comparison"
    if atlas == MACAQUE:
        note = "Key-listed IDs only · excludes 45 and 545"
    if atlas == "destrieux2009":
        note = "Nilearn lateralized volume"
    finish(figure, atlas, f"Axial   z = {z:.3f} mm   /   S ↑ through plane · I ↓   /   "
           f"{note}   /   Red = label mismatch")


def tract_audit():
    path = ATLASES / TRACTS / "tracts.bin.gz"
    archive = RAW / "hcp1065/hcp1065_avg_tracts_tt.zip"
    surface = ROOT / "public/surface/mni152-glass-brain.bin.gz"
    payload = gzip.decompress(path.read_bytes())
    magic, bundles, total, size, scale = struct.unpack_from("<8sIIIf", payload)
    check(magic == b"BRNTRK02" and bundles == 46, "Unexpected streamline format")
    bundle_ids = np.frombuffer(payload, "<u2", total, 24)
    lengths = np.frombuffer(payload, "<u2", total, 24 + total * 2)
    check(lengths.sum() == size and lengths.min() > 1, "Invalid streamline lengths")
    check(len(payload) == 24 + total * 4 + size * 7, "Invalid streamline payload")
    steps = np.frombuffer(payload, "<i2", size * 3, 24 + total * 4).reshape(-1, 3)
    lines = [np.cumsum(line, axis=0) * scale
             for line in np.split(steps, np.cumsum(lengths)[:-1])]
    mesh = gzip.decompress(surface.read_bytes())
    signature, vertices, faces = struct.unpack_from("<8sII", mesh)
    check(signature == b"BRAINSM1", "Unexpected glass brain format")
    shell = np.frombuffer(mesh, "<f4", vertices * 3, 16).reshape(-1, 3)
    triangles = np.frombuffer(mesh, "<u4", faces * 3, 16 + vertices * 12).reshape(-1, 3)
    points = np.vstack(lines)
    outside = np.any((points < shell.min(0)) | (points > shell.max(0)), axis=1)
    overrun = np.maximum(points - shell.max(0), shell.min(0) - points).clip(min=0)
    line_ids = np.repeat(np.arange(total), lengths)
    affected = np.unique(line_ids[outside])
    counts = np.bincount(bundle_ids[line_ids[outside]], minlength=bundles + 1)
    entries = metadata(TRACTS)["labels"]
    selections = specs("prepare-hcp1065-tracts.py", "BUNDLE_SPECS")
    check(set(np.unique(bundle_ids)) == set(range(1, 47)), "Missing bundles")
    results = []
    with zipfile.ZipFile(archive) as package:
        for entry, selection in zip(entries, selections):
            member, _, side = selection[:3]
            stem = Path(member).name.removesuffix(".tt.gz")
            check(stem == entry["source_name"] and side == entry["hemisphere"], member)
            raw = gzip.decompress(package.read(member))
            tracks = loadmat(io.BytesIO(raw), variable_names=["track"])["track"].tobytes()
            offset = 0
            count = 0
            while offset < len(tracks):
                length = struct.unpack_from("<I", tracks, offset)[0]
                check(length >= 3 and length % 3 == 0, member)
                offset += 13 + length
                count += 1
            check(offset == len(tracks), member)
            indices = np.flatnonzero(bundle_ids == entry["id"])
            check(len(indices) == entry["streamline_count"] <= count, member)
            mean_x = float(np.vstack([lines[i] for i in indices])[:, 0].mean())
            results.append({"member": member, "native": count, "built": len(indices),
                            "outside_points": int(counts[entry["id"]]),
                            "mean_x_mm": mean_x, "side": side, "bad_sign": bad_sign(mean_x, side)})
    figure, axes = panels(TRACTS, ["Axial", "Coronal", "Sagittal"],
                          f"{bundles} bundles   /   {total:,} streamlines   /   {size:,} vertices")
    from matplotlib.collections import LineCollection, PolyCollection

    colors = [entries[index - 1]["color"] for index in bundle_ids]
    for axis, dims, codes in zip(axes, [[0, 1], [0, 2], [1, 2]], ["LRAP", "LRSI", "PASI"]):
        axis.add_collection(PolyCollection(shell[:, dims][triangles], color="#e0e9ee",
                                           linewidths=0.05, edgecolors="#cbd9e1"))
        axis.add_collection(LineCollection([line[:, dims] for line in lines], colors=colors,
                                           alpha=0.38, linewidths=0.26))
        axis.autoscale_view()
        axis.set_aspect("equal")
        markers(axis, codes)
    finish(figure, TRACTS, f"MNI152NLin6Asym   /   Orthographic projection   /   "
           f"{outside.sum()} points outside glass-brain bounds")
    return {
        "class": "D", "bundles": len(results), "streamlines": total, "points": size,
        "native_streamlines": sum(item["native"] for item in results),
        "inputs_sha256": {file.name: sha256(file) for file in (archive, surface)},
        "built_sha256": sha256(path), "details": results,
        "hemisphere_errors": [row["member"] for row in results if row["bad_sign"]],
        "bounds_mm": [points.min(0).tolist(), points.max(0).tolist()],
        "glass_bounds_mm": [shell.min(0).tolist(), shell.max(0).tolist()],
        "points_outside_glass_bounds": int(outside.sum()),
        "lines_outside_glass_bounds": len(affected),
        "max_overrun_xyz_mm": overrun.max(0).tolist(),
    }



EXPECTED = {
    "schaefer100": ("A", 100), "schaefer200": ("A", 200), "aal3": ("A", 166),
    "destrieux2009": ("A", 148), ANATOMY: ("A", 139),
    "brainnetome246": ("B", 246), "desikan-killiany": ("B", 83),
    "glasser360": ("C", 360), "brodmann": ("C", 78), MOUSE: ("D", 146), MACAQUE: ("D", 174),
}


def layer_files(atlas):
    if atlas == "schaefer100":
        return {"atlas": ROOT / "public/demo/Schaefer100_2mm.nii.gz"}
    return {row["id"]: ATLASES / atlas / row["file"] for row in metadata(atlas)["layers"]}


def reference_labels(atlas, paths, target, transform, result):
    source_path = paths[atlas]
    source = read(source_path)
    result.update({"source_sha256": sha256(source_path), "source_grid": grid(source)})
    if result["class"] == "A":
        target_hash = next(iter(result["built_sha256"].values()))
        result["byte_exact"] = result["source_sha256"] == target_hash
        result["max_affine_delta"] = geometry_delta(source, target)
        return xyz(source)
    check(target.GetSize() == (91, 109, 91) and
          np.array_equal(affine(target), atlas_io.extra["FSL_2MM_AFFINE"]), "Wrong target grid")
    aligned = sitk.Resample(source, target, transform, sitk.sitkNearestNeighbor, 0, sitk.sitkUInt16)
    result["max_affine_delta"] = geometry_delta(aligned, target)
    reference = xyz(aligned)
    if atlas == "brainnetome246":
        reference[reference > 246] = 0
    if result["class"] == "B":
        native_centers = centers(xyz(source), source)
        built_centers = centers(xyz(target), target)
        shifts = {key: float(np.linalg.norm(native_centers[key] - center))
                  for key, center in built_centers.items() if key in native_centers}
        result["native_to_built_centroid_mm"] = {
            "mean": float(np.mean(list(shifts.values()))), "max": max(shifts.values()),
            "individual": shifts,
        }
        # np.rint ties to even. ITK rounds half toward positive infinity.
        to_source = np.linalg.inv(affine(source)) @ affine(target)
        differing = np.argwhere(reference != xyz(target))
        continuous = differing @ to_source[:3, :3].T + to_source[:3, 3]
        ties = np.any(np.isclose(continuous % 1, 0.5, atol=1e-8, rtol=0), axis=1)
        result["half_index_differences"] = int(ties.sum())
        result["rounding"] = "ITK half up; production NumPy nearest even"
    else:
        # The source reserves a separate number range for the right hemisphere.
        first, offset = (1001, 820) if atlas == "glasser360" else (101, 61)
        reference[reference >= first] -= offset
        schaefer = read(paths["schaefer100"])
        result["schaefer100_mask_dice"] = dice(xyz(target) != 0, xyz(schaefer) != 0)
    return reference


def volume_audit(atlas, paths, native, transform, rng):
    category, expected_count = EXPECTED[atlas]
    files = layer_files(atlas)
    images = [read(path) for path in files.values()]
    image = images[0]
    arrays = [xyz(item).astype(np.int32) for item in images]
    actual = np.stack(arrays)
    labels = [] if atlas == "schaefer100" else metadata(atlas)["labels"]
    allowed = {row["id"] for row in labels} or set(range(1, 101))
    present = set(np.unique(actual).tolist()) - {0}
    result = {
        "class": category, "grid": grid(image), "regions": len(present),
        "expected_regions": expected_count, "missing": sorted(allowed - present),
        "unexpected": sorted(present - allowed),
        "built_sha256": {key: sha256(path) for key, path in files.items()},
    }
    if atlas == ANATOMY:
        expected = np.stack(anatomy_reference(paths, images, arrays, labels, result))
    elif atlas == MOUSE:
        expected = mouse_reference(image, result)[None]
    elif atlas == MACAQUE:
        expected = macaque_reference(image, result)[None]
    else:
        expected = reference_labels(atlas, paths, image, transform, result)[None]
    result.update(comparison(expected, actual))
    if category in ("B", "C", "D"):
        measured = centers(arrays[0], image)
        result["hemisphere_errors"] = [
            row["id"] for row in labels if row["id"] in measured
            and bad_sign(measured[row["id"]][0], row["hemisphere"])
        ]
        result["centroids_ras_mm"] = {key: center.tolist() for key, center in measured.items()}
        check_centers = centers(expected[0], image)
        offsets = [np.linalg.norm(center - check_centers[key])
                   for key, center in measured.items() if key in check_centers]
        result["reference_to_built_centroid_mm"] = {
            "mean": float(np.mean(offsets)), "max": float(np.max(offsets)),
        }
    if category == "D":
        mask = arrays[0] > 0
        # Cropped grids need not be centred on x=0. Reflect in RAS, not array order.
        x_zero = -affine(image)[0, 3] / affine(image)[0, 0]
        indices = np.rint(2 * x_zero - np.arange(mask.shape[0])).astype(int)
        valid = (indices >= 0) & (indices < mask.shape[0])
        reflected = np.zeros_like(mask)
        reflected[valid] = mask[indices[valid]]
        result["mirror_mask_dice"] = dice(mask, reflected)
        result["mirror_mask_diff"] = int(np.count_nonzero(mask != reflected))
        result["array_reversal_mask_dice"] = dice(mask, mask[::-1])
        if atlas == MACAQUE:
            result["raw_composition_excluded_voxels"] = sum(result["unlisted_source_ids"].values())
    result["passed"] = (
        not result["missing"] and not result["unexpected"] and len(present) == expected_count
        and not result.get("hemisphere_errors") and result["max_affine_delta"] < 1e-5
        and result["diff_voxels"] == 0
        and (not atlas.startswith("schaefer") or result["byte_exact"])
        and (atlas != "destrieux2009" or image.GetSize() == (76, 93, 76))
        and (atlas != MACAQUE or image.GetSpacing() == (0.5, 0.5, 0.5))
    )
    triptych(atlas, image, expected, actual, native, result)
    ground_truth = {
        "files": [path.relative_to(ROOT).as_posix() for path in files.values()],
        "samples": probes(atlas, image, arrays, rng),
    }
    return result, ground_truth


def main():
    version = sitk.Version_VersionString()
    check(version == "2.4.1", f"SimpleITK 2.4.1 required, got {version}")
    (REPORT / "triptychs").mkdir(parents=True, exist_ok=True)
    manifest = upstream()
    paths = official_files(manifest)
    native = sitk.Cast(template(f"{atlas_io.SPACE_NLIN6}_res-01_T1w.nii.gz"), sitk.sitkFloat32)
    seed = 20261213
    rng = np.random.default_rng(seed)
    audit = {
        "simpleitk": version, "upstream": manifest, "atlases": {},
        "official_files": {key: path.relative_to(ROOT).as_posix() for key, path in paths.items()},
        "scope": {
            "A": "Native grid. FSL label IDs are mapped and filtered per layer.",
            "B": "Nearest neighbour, compared after resampling to the target grid.",
            "C": "Recomputed with the project's shared inverse field and SimpleITK engine.",
            "D": "Curated ontology or level keys for volumes. Bundle and bounding-box checks "
                 "for streamlines, not a pointwise reconstruction of tractography.",
        },
    }
    truth = {"seed": seed, "atlases": {}}
    inverse = None
    for atlas, (category, _) in EXPECTED.items():
        try:
            if category == "C" and inverse is None:
                inverse = atlas_io.load_2009c_to_nlin6_transform()
                audit["warp"] = warp_metrics(inverse, native)
                print("Warp", audit["warp"], flush=True)
            transform = inverse if category == "C" else sitk.Transform()
            row, samples = volume_audit(atlas, paths, native, transform, rng)
            audit["atlases"][atlas] = row
            truth["atlases"][atlas] = samples
            print(atlas, row["regions"], row["diff_voxels"], row["exact_percent"], flush=True)
        except Exception as error:
            import traceback
            traceback.print_exc()
            audit["atlases"][atlas] = {"passed": False, "error": str(error)}
        save_json("audit_stage1.json", audit)
        save_json("coord_ground_truth.json", truth)
    tracts = tract_audit()
    tracts["passed"] = (tracts["bundles"] == 46 and not tracts["hemisphere_errors"]
                        and tracts["points_outside_glass_bounds"] == 0)
    audit["atlases"][TRACTS] = tracts
    print(TRACTS, tracts["bundles"], tracts["streamlines"], tracts["bounds_mm"])
    save_json("audit_stage1.json", audit)
    failed = [atlas for atlas, row in audit["atlases"].items() if not row["passed"]]
    if failed or audit["warp"]["jacobian_lps"][0] <= 0:
        raise SystemExit(f"Check audit_stage1.json for discrepancies: {failed}")


if __name__ == "__main__":
    main()
