"""Build HCP-MMP1.0 on the FSL 2 mm grid. Requires numpy, SimpleITK and Node."""
import csv
import json
import subprocess
import runpy
import sys
import xml.etree.ElementTree as ET

import numpy as np

from atlas_data_io import (
    PUBLIC,
    ROOT,
    WARP_PROVENANCE,
    cached,
    extra,
    load_2009c_to_nlin6_transform,
)

RAW = ROOT / ".cache/raw_atlases/glasser360"
BASE = "https://raw.githubusercontent.com/mbedini/The-HCP-MMP1.0-atlas-in-FSL/8706d2d38cbe31ed6165630b70e3ff0467d4bec3/"
LIST_URL = "https://raw.githubusercontent.com/mikbuch/mmp-distances/master/HCP-MMP1_UniqueRegionList.csv"
SECTIONS = ("初级视觉皮层 早期视觉皮层 背侧视觉通路 腹侧视觉通路 MT+复合体及邻近视觉区 "
            "躯体感觉与运动皮层 中央旁小叶与中扣带皮层 运动前皮层 后岛盖皮层 早期听觉皮层 "
            "听觉联合皮层 岛叶与额岛盖皮层 内侧颞叶 外侧颞叶 颞顶枕交界区 顶上小叶 "
            "顶下小叶 后扣带皮层 前扣带与内侧前额叶 眶额与额极皮层 额下皮层 背外侧前额叶").split()
# Specific anatomical names. Other numbered subdivisions retain their HCP
# code and cortical section, which disambiguates e.g. area 25 from area 45.
ZH = dict(x.split("=") for x in (
    "RSC=压后皮层复合体 V1=初级视觉皮层 V2=第二视觉区 V3=第三视觉区 V4=第四视觉区 "
    "V6=第六视觉区 V7=第七视觉区 V8=第八视觉区 MST=内侧颞上区 MT=颞中视觉区 "
    "FFC=梭状回面孔复合体 FEF=额叶眼区 PEF=运动前眼区 4=初级运动皮层 3b=初级躯体感觉皮层3b区 "
    "A1=初级听觉皮层 PSL=外侧裂周围语言区 SFL=额上语言区 PCV=楔前叶视觉区 STV=颞上视觉区 "
    "PIT=颞下后部复合体 SCEF=辅助与扣带眼区 LIPv=外侧顶内区腹侧部 LIPd=外侧顶内区背侧部 "
    "VIP=腹侧顶内复合体 MIP=内侧顶内区 OFC=眶额复合体 RI=岛后皮层 MI=岛叶中区 "
    "Pir=梨状皮层 AVI=前腹侧岛区 AAIC=前无颗粒岛叶复合体 AIP=前顶内区 EC=内嗅皮层 "
    "PreS=前下托 H=海马 ProS=原纹区 PeEc=嗅周与外嗅皮层 PBelt=旁带复合体 DVT=背侧过渡视觉区 "
    "VVC=腹侧视觉复合体 pOFC=后眶额复合体 Ig=颗粒岛叶复合体 MBelt=内侧听觉带复合体 "
    "LBelt=外侧听觉带复合体 PI=岛旁区 "
    "7Pm=顶上小叶7P区内侧部 7PL=顶上小叶7P区外侧部 7AL=顶上小叶7A区外侧部 7Am=顶上小叶7A区内侧部 "
    "v23ab=后扣带23a与23b区腹侧部 d23ab=后扣带23a与23b区背侧部 31pv=后扣带31p区腹侧部 "
    "31pd=后扣带31p区背侧部 5mv=5m区腹侧部 24dd=扣带24d区背侧部 24dv=扣带24d区腹侧部 "
    "6ma=6m区前部 6mp=6m区后部 6d=运动前皮层6区背侧部 6v=运动前皮层6区腹侧部 "
    "6r=运动前皮层6区吻侧部 6a=运动前皮层6区前部 1=初级躯体感觉皮层1区 "
    "2=初级躯体感觉皮层2区 3a=初级躯体感觉皮层3a区 p24pr=扣带24′区后部 "
    "33pr=扣带33′区 a24pr=扣带24′区前部 p32pr=扣带32′区后部 a32pr=扣带32′区前部 "
    "IFJa=额下交界区前部 IFJp=额下交界区后部 IFSp=额下沟后区 IFSa=额下沟前区 "
    "i6-8=6区与8区下方过渡区 s6-8=6区与8区上方过渡区 d32=前扣带32区背侧部 "
    "a24=前扣带24区前部 p24=前扣带24区后部 47l=额下皮层47区外侧部 "
    "p9-46v=背外侧前额叶9-46v区后部 a9-46v=背外侧前额叶9-46v区前部 "
    "STSda=颞上沟背侧前区 STSdp=颞上沟背侧后区 STSva=颞上沟腹侧前区 STSvp=颞上沟腹侧后区 "
    "TGd=颞极TG区背侧部 TGv=颞极TG区腹侧部 TE1a=颞叶TE1区前部 TE1p=颞叶TE1区后部 "
    "TE1m=颞叶TE1区中部 TE2a=颞叶TE2区前部 TE2p=颞叶TE2区后部 A4=听觉4区复合体 "
    "A5=听觉5区复合体 PFop=顶下小叶PF区岛盖部 PF=顶下小叶PF复合体 PFm=顶下小叶PFm复合体").split())
PREFIXES = {"PHA":"海马旁区", "POS":"顶枕沟区", "TPOJ":"颞顶枕交界区", "FOP":"额岛盖区",
            "VMV":"腹内侧视觉区", "LO":"外侧枕区", "PoI":"后岛区", "IP":"顶内区", "IPS":"顶内沟区"}
ALIASES = {"RSC":["retrosplenial cortex","压后皮层","BA29","BA30","BA29/30"],
           "MT":["V5"], "4":["M1","BA4"], "V1":["BA17"], "FFC":["fusiform face complex"],
           **{c:["BA"+c] for c in ("44","45","46","1","2","25","43","52")}}


def main():
    import SimpleITK as sitk
    def source(name, sha):
        return cached(RAW/name, BASE+name, sha)
    xml = source("HCP-Multi-Modal-Parcellation-1.0.xml","7337cc6d99350fce87be17d1e2d6a6cbb83bf513a8aa00b984f3e13a630ede59")
    image = source("MNI_Glasser_HCP_v1.0.nii.gz","1fa0b064447ac2921d46528f4275c76d66652068e889ae070d81863232e6144c")
    license_text = source("LICENSE.md","3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986").read_text(encoding="utf8")
    source("README.md","5c080f7a709e91d2d08b80a3aa694ad1cd1fc3d558e7722a78b28a12a909af08")
    table = cached(RAW/"list.csv", LIST_URL, "a3d10c41c34a78cb9dc22be5d2f6ef6b509f6e1c529b5e434cb09668792f533e")
    source, affine, _ = extra["load_nii_bytes"](image.read_bytes())
    assert np.array_equal(affine, [[-1,0,0,128],[0,1,0,-146],[0,0,1,-108],[0,0,0,1]])
    codes = {int(n.get("index")):n.text for n in ET.parse(xml).findall(".//label")}
    assert set(np.unique(source)) == set(codes) == {0,*range(1,181),*range(1001,1181)}
    # ITK physical coordinates use LPS. Reference is the existing FSL grid.
    ref = sitk.ReadImage(str(PUBLIC/"demo/Schaefer100_2mm.nii.gz"))
    assert ref.GetSize()==(91,109,91) and ref.GetSpacing()==(2,2,2)
    assert np.allclose(ref.GetOrigin(),[-90,126,-72])
    assert np.allclose(np.reshape(ref.GetDirection(),(3,3)),np.diag([1,-1,1]))
    aligned = sitk.Resample(
        sitk.ReadImage(str(image)), ref, load_2009c_to_nlin6_transform(),
        sitk.sitkNearestNeighbor, 0, sitk.sitkUInt16,
    )
    data = sitk.GetArrayFromImage(aligned).T.copy()
    data[data>1000] -= 820
    aff = extra["FSL_2MM_AFFINE"]
    assert data.shape == extra["FSL_2MM_SHAPE"]
    expected = {label if label <= 180 else label - 820: name for label, name in codes.items()}
    missing = {label: expected[label] for label in expected.keys() - set(np.unique(data))}
    assert not missing, f"Missing Glasser labels: {missing}"
    assert np.array_equal(np.unique(data), np.arange(361))
    metadata = list(csv.DictReader(table.read_text().splitlines()))[:180]
    labels = []
    for i in range(1,361):
        left = i <= 180
        source_id = i if left else i+820
        name = codes[source_id]
        code = name[2:]
        row = metadata[(i-1)%180]
        assert code.lower() == row["region"].lower() and name.startswith("L_" if left else "R_")
        mean_x = 90 - 2 * np.where(data == i)[0].mean()
        assert (mean_x < 0 if left else mean_x > 0), f"{name}: mean_x={mean_x}"
        section = int(row["Cortex_ID"])
        en = row["regionLongName"][:-2].replace("_"," ").replace("RetroSplenial","Retrosplenial").replace("Pirform","Piriform")
        for raw,clean in {"PreSubiculum":"Presubiculum","IntraParietal":"Intraparietal",
                "InferoTemporal":"Inferotemporal","PeriSylvian":"Perisylvian","PreCuneus":"Precuneus",
                "RetroInsular":"Retroinsular","ProStriate":"Prostriate","ParaBelt":"Parabelt",
                "ParaHippocampal":"Parahippocampal","VentroMedial":"Ventromedial",
                "TemporoParietoOccipital":"Temporo-Parieto-Occipital"}.items():
            en = en.replace(raw,clean)
        zh = ZH.get(code, SECTIONS[section-1]+code+"区")
        for prefix, chinese in PREFIXES.items():
            if code.startswith(prefix) and code[len(prefix):].isdigit():
                zh = chinese + code[len(prefix):]
        labels.append(dict(id=i, source_id=source_id, source_name=name, layer="atlas",
            name_en=("Left " if left else "Right ")+en+f" ({code})",
            name_zh=("左侧" if left else "右侧")+zh+f" ({code})",
            hemisphere="left" if left else "right", group="cortex", section=section,
            aliases=list(dict.fromkeys([code,en,zh,*ALIASES.get(code,[])])),
            related_terms=[SECTIONS[section-1],row["cortex"].replace("_"," ")],
            color=extra["PALETTE"][(section-1)%len(extra["PALETTE"])]))
    refs = json.loads((PUBLIC/"atlases/anatomical-mni152/network-overlap.json").read_bytes())["references"]
    yeo = [v for k in (7,17) for v in extra["load_nii_bytes"]((PUBLIC/f"analysis/decoder/yeo{k}-1mm.nii.gz").read_bytes())[:2]]
    sources = """# HCP-MMP1.0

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

""" + LIST_URL + "\n\n" + WARP_PROVENANCE + "\n"
    extra["write_atlas_bundle"]("glasser360","Glasser 360","Glasser 360","HCP-MMP1.0 · FSL 2 mm",
        "GPL-3.0 (FSL adaptation)",BASE+"LICENSE.md","glasser360.nii.gz",
        extra["encode_nii_gz"](data,aff,"HCP-MMP1.0 FSL 2mm"),data,aff,labels,sources,license_text,refs,*yeo)
    subprocess.run(["node","scripts/glasser-functional.mjs",sys.executable],cwd=ROOT,check=True)


def fisher_reference():
    """Evaluate the exported study tables with the release's SciPy implementation."""
    reference = runpy.run_path(str(ROOT/"scripts/compute-functional-associations.py"))
    tables = json.load(sys.stdin)
    total = sum(tables[0])
    assert all(sum(table)==total for table in tables)
    json.dump(reference["fast_fisher_two_sided_batch"](tables,total),sys.stdout,allow_nan=False)


if __name__ == "__main__":
    if sys.argv[1:] == ["--fisher"]:
        fisher_reference()
    else:
        main()

