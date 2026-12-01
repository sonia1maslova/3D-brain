"""Build Brodmann Areas (Pijnenburg et al., 2021 AFNI MNI version) on the FSL 2 mm grid."""
import gzip
import html
import json
import re
import struct
import subprocess
import sys

import numpy as np

from atlas_data_io import ROOT, PUBLIC, extra, cached

RAW = ROOT / ".cache/raw_atlases/brodmann"
ATLAS_URL = "https://afni.nimh.nih.gov/pub/dist/atlases/afni_atlases_dist/Brodmann_pijn_afni.nii.gz"
ATLAS_SHA = "afe8baa582bf082cf1b22537cb7f0bbd0880ce6ef874e82ad7e30a55d41fc258"
WARP_URL = (
    "https://templateflow.s3.amazonaws.com/tpl-MNI152NLin6Asym/"
    "tpl-MNI152NLin6Asym_from-MNI152NLin2009cAsym_mode-image_xfm.h5"
)
WARP_SHA = "2a19853bc99ebd1d711d230ea4a4dc4db3b9a60f8b50b9181f93b44036dfbd0f"
WARP_PATH = ROOT / ".cache/raw_atlases/glasser360/warp.h5"

# (en_name, zh_name, lobe_group_index, extra_aliases, related_terms)
BA_META = {
    "BA1_3": ("Primary Somatosensory Cortex (BA1/BA3)", "初级躯体感觉皮层 (BA1/3)", 1, ["BA1", "BA3", "BA3a", "BA3b", "S1"], ["somatosensory", "postcentral gyrus", "中央后回"]),
    "BA2": ("Primary Somatosensory Cortex (BA2)", "初级躯体感觉皮层 (BA2)", 1, ["BA2", "S1"], ["somatosensory", "postcentral gyrus", "中央后回"]),
    "BA4": ("Primary Motor Cortex (BA4)", "初级运动皮层 (BA4 / M1)", 0, ["BA4", "M1"], ["motor", "precentral gyrus", "中央前回"]),
    "BA5": ("Somatosensory Association Cortex (BA5)", "躯体感觉联合皮层 (BA5)", 1, ["BA5"], ["parietal", "顶上小叶"]),
    "BA6": ("Premotor & Supplementary Motor Cortex (BA6)", "运动前与辅助运动皮层 (BA6)", 0, ["BA6", "premotor cortex"], ["motor", "SMA", "运动前区"]),
    "BA7": ("Superior Parietal Association Cortex (BA7)", "顶上小叶联合皮层 (BA7)", 1, ["BA7"], ["parietal", "precuneus", "顶上小叶"]),
    "BA8": ("Frontal Eye / Premotor Transitional Cortex (BA8)", "额叶第 8 区 (BA8)", 0, ["BA8"], ["frontal", "FEF", "额上回"]),
    "BA9": ("Dorsal Prefrontal Cortex (BA9)", "背侧前额叶 (BA9)", 0, ["BA9"], ["prefrontal", "dlPFC", "前额叶"]),
    "BA10": ("Frontopolar / Anterior Prefrontal Cortex (BA10)", "额极皮层 (BA10)", 0, ["BA10", "frontopolar cortex"], ["prefrontal", "额极"]),
    "BA11": ("Orbitofrontal Cortex (BA11)", "眶额皮层 (BA11)", 0, ["BA11"], ["prefrontal", "OFC", "眶额皮层"]),
    "BA13": ("Insular Cortex (BA13)", "岛叶皮层 (BA13)", 4, ["BA13"], ["insula", "岛叶"]),
    "BA16": ("Periallocortical Insular Cortex (BA16)", "围异皮层岛叶区 (BA16)", 4, ["BA16"], ["insula", "岛叶"]),
    "BA17": ("Primary Visual Cortex (BA17 / V1)", "初级视觉皮层 (BA17 / V1)", 3, ["BA17", "V1", "striate cortex"], ["visual", "calcarine", "枕叶"]),
    "BA18": ("Secondary Visual Cortex (BA18 / V2)", "次级视觉皮层 (BA18 / V2)", 3, ["BA18", "V2"], ["visual", "枕叶"]),
    "BA19": ("Associative Visual Cortex (BA19)", "视觉联合皮层 (BA19)", 3, ["BA19"], ["visual", "extrastriate", "枕叶"]),
    "BA20": ("Inferior Temporal Area (BA20)", "颞下回皮层 (BA20)", 2, ["BA20"], ["temporal", "颞下回"]),
    "BA21": ("Middle Temporal Area (BA21)", "颞中回皮层 (BA21)", 2, ["BA21"], ["temporal", "颞中回"]),
    "BA22": ("Superior Temporal / Wernicke Area (BA22)", "颞上回 / 韦尼克区 (BA22)", 2, ["BA22", "Wernicke", "Wernicke area", "韦尼克区"], ["temporal", "STG", "语言区"]),
    "BA23": ("Ventral Posterior Cingulate Cortex (BA23)", "后扣带皮层腹侧部 (BA23)", 5, ["BA23"], ["cingulate", "PCC", "后扣带"]),
    "BA24": ("Anterior Cingulate Cortex (BA24)", "前扣带皮层 (BA24)", 5, ["BA24"], ["cingulate", "ACC", "前扣带"]),
    "BA25": ("Subgenual Anterior Cingulate Cortex (BA25)", "膝下前扣带皮层 (BA25)", 5, ["BA25", "subcallosal area"], ["cingulate", "sgACC", "膝下扣带"]),
    "BA26_29_30": ("Retrosplenial Cingulate Cortex (BA26/29/30)", "压后皮层 (BA26/29/30)", 5, ["BA26", "BA29", "BA30", "RSC", "retrosplenial cortex", "压后皮层"], ["cingulate", "压后皮层"]),
    "BA27": ("Presubiculum (BA27)", "前下托区 (BA27)", 2, ["BA27"], ["medial temporal", "海马旁回"]),
    "BA28": ("Ventral Entorhinal Cortex (BA28)", "腹侧内嗅皮层 (BA28)", 2, ["BA28"], ["medial temporal", "内嗅皮层"]),
    "BA31": ("Dorsal Posterior Cingulate Cortex (BA31)", "后扣带皮层背侧部 (BA31)", 5, ["BA31"], ["cingulate", "PCC", "后扣带"]),
    "BA32": ("Dorsal Anterior Cingulate Cortex (BA32)", "背侧前扣带皮层 (BA32)", 5, ["BA32"], ["cingulate", "dACC", "前扣带"]),
    "BA33": ("Pregenual Anterior Cingulate Cortex (BA33)", "膝前前扣带皮层 (BA33)", 5, ["BA33"], ["cingulate", "ACC", "前扣带"]),
    "BA34": ("Dorsal Entorhinal Cortex (BA34)", "背侧内嗅皮层 (BA34)", 2, ["BA34"], ["medial temporal", "内嗅皮层"]),
    "BA35_36": ("Perirhinal & Ectorhinal Cortex (BA35/36)", "嗅周与外嗅皮层 (BA35/36)", 2, ["BA35", "BA36"], ["medial temporal", "perirhinal", "海马旁回"]),
    "BA37": ("Fusiform / Occipitotemporal Cortex (BA37)", "梭状回皮层 (BA37)", 2, ["BA37"], ["temporal", "fusiform gyrus", "梭状回"]),
    "BA38": ("Temporopolar Area (BA38)", "颞极区 (BA38)", 2, ["BA38"], ["temporal", "temporal pole", "颞极"]),
    "BA39": ("Angular Area (BA39)", "角回皮层 (BA39)", 1, ["BA39"], ["parietal", "angular gyrus", "角回"]),
    "BA40": ("Supramarginal Area (BA40)", "缘上回皮层 (BA40)", 1, ["BA40"], ["parietal", "supramarginal gyrus", "缘上回"]),
    "BA41_42_52": ("Primary & Secondary Auditory Cortex (BA41/42/52)", "初级与次级听觉皮层 (BA41/42/52)", 2, ["BA41", "BA42", "BA52", "A1"], ["auditory", "Heschl's gyrus", "颞横回"]),
    "BA43": ("Subcentral Gustatory Cortex (BA43)", "中央下回味觉皮层 (BA43)", 1, ["BA43"], ["somatosensory", "中央下回"]),
    "BA44": ("Pars Opercularis, Broca Area (BA44)", "布洛卡区盖部 (BA44)", 0, ["BA44", "Broca", "Broca area", "布洛卡区"], ["frontal", "IFG", "语言区"]),
    "BA45": ("Pars Triangularis, Broca Area (BA45)", "布洛卡区三角部 (BA45)", 0, ["BA45", "Broca", "Broca area", "布洛卡区"], ["frontal", "IFG", "语言区"]),
    "BA46": ("Middle Frontal Area (BA46)", "额中回前额叶 (BA46)", 0, ["BA46"], ["prefrontal", "dlPFC", "前额叶"]),
    "BA47": ("Pars Orbitalis, Inferior Frontal (BA47)", "额下回眶部 (BA47)", 0, ["BA47"], ["prefrontal", "IFG", "额下回"]),
}


def parse_dtable(gz_bytes: bytes) -> dict[int, str]:
    raw = gzip.decompress(gz_bytes)
    vox_offset = int(struct.unpack("<f", raw[108:112])[0])
    ext = html.unescape(raw[352:vox_offset].decode("latin1", errors="ignore"))
    ext = re.sub(r'"\r?\n\s+"', "", ext)
    pairs = re.findall(r'"(\d+)"\s+"(ctx-(?:lh|rh)-BA[^"]+)"', ext)
    return {int(k): v for k, v in pairs}


def main():
    import SimpleITK as sitk

    image_path = cached(RAW / "Brodmann_pijn_afni.nii.gz", ATLAS_URL, ATLAS_SHA)
    warp_path = cached(WARP_PATH, WARP_URL, WARP_SHA)
    codes = parse_dtable(image_path.read_bytes())
    assert set(codes) == {*range(1, 40), *range(101, 140)}, f"Unexpected codes: {len(codes)}"

    ref = sitk.ReadImage(str(PUBLIC / "demo/Schaefer100_2mm.nii.gz"))
    aligned = sitk.Resample(
        sitk.ReadImage(str(image_path)),
        ref,
        sitk.ReadTransform(str(warp_path)),
        sitk.sitkNearestNeighbor,
        0,
        sitk.sitkUInt16,
    )
    data = sitk.GetArrayFromImage(aligned).T.copy()
    data[data > 100] -= 61
    aff = extra["FSL_2MM_AFFINE"]

    assert data.shape == extra["FSL_2MM_SHAPE"]
    assert np.array_equal(np.unique(data), np.arange(79)), f"Missing labels: {set(range(79)) - set(np.unique(data))}"

    labels = []
    for i in range(1, 79):
        left = i <= 39
        source_id = i if left else i + 61
        raw_name = codes[source_id]
        expected_prefix = "ctx-lh-" if left else "ctx-rh-"
        assert raw_name.startswith(expected_prefix), f"{i}: {raw_name}"
        code = raw_name[len(expected_prefix):]
        assert code in BA_META, f"Missing BA_META for {code}"

        xs, ys, _ = np.where(data == i)
        mean_x = 90.0 - 2.0 * xs.mean()
        mean_y = -126.0 + 2.0 * ys.mean()
        assert (mean_x < 0) == left, f"Hemisphere mismatch {raw_name}: mean_x={mean_x:.1f}"
        if code == "BA10":
            assert mean_y > 40, f"BA10 expected anterior frontal y > 40, got {mean_y:.1f}"
        if code == "BA17":
            assert mean_y < -60, f"BA17 expected posterior occipital y < -60, got {mean_y:.1f}"

        en_name, zh_name, lobe_idx, extra_aliases, related = BA_META[code]
        side_en = "Left" if left else "Right"
        side_zh = "左侧" if left else "右侧"
        source_name = f"{'L' if left else 'R'}_{code}"
        ba_nums = re.findall(r"\d+", code)
        expanded_aliases = []
        for n in ba_nums:
            expanded_aliases.extend([f"BA{n}", f"BA {n}", f"Brodmann area {n}", f"Brodmann {n}"])
        aliases = list(dict.fromkeys([
            code,
            raw_name,
            source_name,
            en_name,
            zh_name,
            *expanded_aliases,
            *extra_aliases,
        ]))

        labels.append({
            "id": i,
            "source_id": source_id,
            "source_name": source_name,
            "layer": "atlas",
            "name_en": f"{side_en} {en_name}",
            "name_zh": f"{side_zh}{zh_name}",
            "hemisphere": "left" if left else "right",
            "group": "cortex",
            "aliases": aliases,
            "related_terms": [*related, "Brodmann"],
            "color": extra["PALETTE"][lobe_idx % len(extra["PALETTE"])],
        })

    refs = json.loads((PUBLIC / "atlases/anatomical-mni152/network-overlap.json").read_bytes())["references"]
    yeo = [v for k in (7, 17) for v in extra["load_nii_bytes"]((PUBLIC / f"analysis/decoder/yeo{k}-1mm.nii.gz").read_bytes())[:2]]
    sources = """# Brodmann Areas (Pijnenburg et al., 2021)

Digitized histological Brodmann cortical atlas reconstructed in MRI space by:
Pijnenburg, R., Scholtens, L. H., Ardesch, D. J., de Lange, S. C., Wei, Y., & van den Heuvel, M. P. (2021).
Myelo- and cytoarchitectonic microstructural and functional human cortical atlases reconstructed in common MRI space.
NeuroImage, 239, 118274. https://doi.org/10.1016/j.neuroimage.2021.118274

Volumetric MNI 2009c asymmetric distribution (`Brodmann_pijn_afni.nii.gz`, 78 bilateral labels) sourced from AFNI:
https://afni.nimh.nih.gov/pub/dist/atlases/afni_atlases_dist/Brodmann_pijn_afni.nii.gz

Resampled onto the FSL 2 mm MNI152NLin6Asym grid using the TemplateFlow 2009cAsym-to-NLin6Asym image transform
(nearest-neighbour label sampling; left IDs 1–39 unchanged, right IDs 101–139 remapped to 40–78).
Bilingual Chinese display labels and searchable neuroanatomical aliases are project annotations.
"""
    license_txt = """Brodmann Atlas Reconstruction (Pijnenburg et al., 2021)

Original histological maps by Korbinian Brodmann (1909) are in the public domain.
Digital MRI-space reconstruction & AFNI MNI 2009c distribution (Brodmann_pijn_afni.nii.gz)
from Pijnenburg et al. (2021), NeuroImage 239:118274 (DOI: 10.1016/j.neuroimage.2021.118274)
and NIH AFNI atlas distribution (https://afni.nimh.nih.gov/pub/dist/atlases/afni_atlases_dist/).

Please cite Pijnenburg et al. (2021) and AFNI when referencing these regions.
"""
    nii_bytes = extra["encode_nii_gz"](data.astype(np.int32), aff, "Brodmann Pijnenburg 2021 MNI152 2mm")
    extra["write_atlas_bundle"](
        "brodmann",
        "Brodmann 分区 (78区)",
        "Brodmann Areas (78)",
        "Pijnenburg 2021 · FSL 2 mm",
        "CC BY 4.0 (Pijnenburg et al., 2021 / AFNI)",
        "https://doi.org/10.1016/j.neuroimage.2021.118274",
        "brodmann.nii.gz",
        nii_bytes,
        data.astype(np.int32),
        aff,
        labels,
        sources,
        license_txt,
        refs,
        *yeo,
    )
    subprocess.run(["node", "scripts/glasser-functional.mjs", sys.executable, "public/atlases/brodmann"], cwd=ROOT, check=True)


if __name__ == "__main__":
    main()
