"""Build the offline anatomical index. Requires NumPy, SciPy, pandas, scikit-learn,
lxml and regex (the latter four for the pinned NeuroQuery text vectorizer)."""
import csv
import json
import re
import runpy
import subprocess
import zipfile
from collections import defaultdict, deque

import numpy as np
from scipy.ndimage import find_objects

from atlas_data_io import ROOT, PUBLIC, cached, extra

SCRIPTS = ROOT/"scripts"
CACHE = ROOT/".cache/raw_nomenclature"
OUT = PUBLIC/"nomenclature"
MODEL = CACHE/"neuroquery_model"
BASE = "https://raw.githubusercontent.com/neuroquery/neuroquery_data/4580f86267fb7c14ac1f601e298cbed898d79f2d/"
RELEASE = "https://github.com/obophenotype/uberon/releases/download/v2026-11-05/nervous-minimal.json"
WHEEL = "neuroquery-1.0.4-py3-none-any.whl"
ATLAS_IDS = (
    "anatomical-mni152",
    "aal3",
    "brainnetome246",
    "glasser360",
    "brodmann",
    "schaefer100",
    "schaefer200",
    "desikan-killiany",
    "destrieux2009",
    "hcp1065-tracts",
)


def fetch_sources():
    for name, digest in json.loads((SCRIPTS/"nomenclature-inputs.json").read_bytes()).items():
        url = BASE+name
        if name == WHEEL:
            url = "https://files.pythonhosted.org/packages/f2/0c/77084cb0c6842fd98b45e55cb8de7f3556e51529c43e9738a8c1a55e841a/"+WHEEL
        if name == "nervous-minimal.json":
            try:
                cached(CACHE/name, RELEASE, digest)
                continue
            except subprocess.CalledProcessError:
                url = RELEASE.replace("download/v2026-11-05","latest/download")
        cached(CACHE/name, url, digest)


def schaefer100():
    nets = dict(Vis=("Visual","视觉"),SomMot=("Somatomotor","躯体运动"),
                DorsAttn=("Dorsal attention","背侧注意"),SalVentAttn=("Salience/ventral attention","显著性/腹侧注意"),
                Limbic=("Limbic","边缘"),Cont=("Control","控制"),Default=("Default","默认"))
    labels = []
    for line in (PUBLIC/"demo/Schaefer100_labels.txt").read_text().splitlines():
        i, name, *_ = line.split()
        _, side, net, detail = name.split("_", 3)
        n = detail.replace("_"," ")
        en, zh = nets[net]
        left = side=="LH"
        labels.append(dict(id=int(i),source_name=name,aliases=[name],hemisphere="left" if left else "right",
             name_en=f"{'Left' if left else 'Right'} {en} {n}", name_zh=f"{'左' if left else '右'}侧{zh}网络 {n}"))
    return labels, [dict(id="atlas",file="Schaefer100_2mm.nii.gz",label_ids=list(range(1,101)))]


def norm(text):
    return " ".join(re.findall(r"[\w]+",text.lower().replace("_"," ")))


def atlas_index():
    atlases, volumes = {}, defaultdict(list)
    names = defaultdict(set)
    for atlas in ATLAS_IDS:
        directory = PUBLIC/"atlases"/atlas
        if atlas == "schaefer100":
            labels, layers = schaefer100()
            directory = PUBLIC/"demo"
        else:
            manifest = json.loads((directory/"atlas.json").read_bytes())
            labels, layers = manifest["labels"], manifest.get("layers", [])
        rows = {r["id"]:{k:r[k] for k in ("id","source_name","name_zh","name_en","aliases","hemisphere")} for r in labels}
        for r in rows.values():
            if not r["hemisphere"] and (r["name_en"]=="Brainstem" or r["name_en"].startswith("Cerebellar Vermis ")):
                r["hemisphere"] = "midline"
        if atlas != "schaefer100" and manifest.get("format") == "streamlines":
            for r in labels:
                rows[r["id"]]["mni"] = [round(float(v), 1) for v in r["mni"]]
        for layer in layers:
            data, aff, _ = extra["load_nii_bytes"]((directory/layer["file"]).read_bytes())
            boxes = find_objects(data)
            volumes[atlas].append((data,np.linalg.inv(aff)))
            for i in layer["label_ids"]:
                box = boxes[i-1]
                points = np.argwhere(data[box]==i) + [sl.start for sl in box]
                center = points.mean(axis=0)
                ijk = np.floor(center+0.5).astype(int)
                if data[tuple(ijk)] != i:
                    delta = (points-center) @ aff[:3,:3].T
                    ijk = points[np.argmin(np.sum(delta**2,axis=1))]
                    center = ijk
                assert data[tuple(ijk)] == i
                mni = (aff @ [*center,1])[:3].round(1)
                # Decimal display rounding can cross a voxel boundary.
                display_ijk = np.floor((np.linalg.inv(aff) @ [*mni,1])[:3]+0.5).astype(int)
                if data[tuple(display_ijk)] != i:
                    mni = (aff @ [*ijk,1])[:3]
                rows[i]["mni"] = mni.tolist()
        atlases[atlas] = list(rows.values())
        if atlas.startswith("schaefer"):
            continue
        for r in rows.values():
            for name in [r["source_name"],r["name_en"],*r["aliases"]]:
                base = re.sub(r"^(left|right)\s+", "", norm(name))
                if len(base)>1 and not base.isnumeric():
                    names[base].add((atlas,r["id"]))
    return atlases,volumes,names


def lookup(names,terms):
    matches = defaultdict(set)
    for t in terms:
        for atlas, i in names.get(norm(t),()):
            matches[atlas].add(i)
    order = {a: idx for idx, a in enumerate(ATLAS_IDS)}
    return {a:sorted(ids) for a,ids in sorted(matches.items(), key=lambda kv: order.get(kv[0], len(order)))}


def ontology(names):
    graph = json.loads((CACHE/"nervous-minimal.json").read_bytes())["graphs"][0]
    short = lambda url: url.rsplit("/",1)[-1].replace("UBERON_","UBERON:")
    nodes = {short(n["id"]):n for n in graph["nodes"] if "/UBERON_" in n["id"] and n.get("lbl")}
    parents, children = defaultdict(list), defaultdict(list)
    for e in graph["edges"]:
        s,p = short(e["sub"]),short(e["obj"])
        pred = e["pred"].rsplit("/",1)[-1]
        if s in nodes and p in nodes and pred in ("is_a","BFO_0000050"):
            parents[s].append((p,"is_a" if pred=="is_a" else "part_of"))
            children[p].append(s)
    queue = deque(k for k,n in nodes.items() if n["lbl"] in {
        "brain","regional part of brain","cerebral cortex","subcortex","cerebellum","brainstem"})
    reachable = set()
    while queue:
        k = queue.popleft()
        if k not in reachable:
            reachable.add(k)
            queue.extend(children[k])
    terms = {}
    for k in sorted(reachable):
        node = nodes[k]
        en,meta = node["lbl"],node.get("meta",{})
        refs = [r["val"] for r in meta.get("xrefs",[])]
        human = any(s.endswith(("#human_subset","#human_reference_atlas")) for s in meta.get("subsets",[]))
        if not (human or any(x.startswith(("HBA:","FMA:")) for x in refs)):
            continue
        if meta.get("deprecated") or re.search(
            r"embryo|anlagen?|neural tube|primordium|developing|rhombomere|peripheral nerve|"
            r"cortical (preplate|plate|subplate)|alar plate|mantle layer|early .* vesicle|"
            r"\b(rodent|mouse|rat|macaque|monkey|teleost|fish|avian|bird|amphibian|larva)\b",en,re.I):
            continue
        row = dict(uberon_id=k,en=en)
        for field,pred in [("exact","hasExactSynonym"),("related","hasRelatedSynonym")]:
            syn = sorted({s["val"] for s in meta.get("synonyms",[]) if s["pred"]==pred})
            if syn:
                row[field] = syn
        xrefs = [x for x in refs if re.search("neuronames|brodmann",x,re.I)]
        if xrefs:
            row["xrefs"] = xrefs
        for rel in ("is_a","part_of"):
            labels = sorted({nodes[p]["lbl"] for p,r in parents[k] if r==rel})
            if labels:
                row[rel] = labels
        ba = re.fullmatch(r"Brodmann \(1909\) area (\d+)",en)
        aliases = ["BA"+ba[1]] if ba else []
        matches = lookup(names,[en,*row.get("exact",[]),*aliases])
        if matches:
            row["matches"] = matches
        terms[k] = row
    for k,row in terms.items():
        queue = deque(sorted(p for p,_ in parents[k]))
        seen = {k}
        while queue:
            p = queue.popleft()
            if p in seen:
                continue
            seen.add(p)
            if terms.get(p,{}).get("matches"):
                row["parent_fallback"] = p
                break
            queue.extend(sorted(v for v,_ in parents[p]))
    return list(terms.values())


def atlas_hits(xyz, volumes):
    out = {}
    for atlas,layers in volumes.items():
        hits = []
        for data,inv in layers:
            ijk = np.floor((inv @ [*xyz,1])[:3]+0.5).astype(int)
            if np.all(ijk>=0) and np.all(ijk<data.shape):
                i = int(data[tuple(ijk)])
                if i:
                    hits.append(i)
        if hits:
            out[atlas] = hits
    return out


def vectorizer():
    # Load only the published text vectorizer and stopwords. Its package
    # entry point also imports nilearn, which is unnecessary for this build.
    with zipfile.ZipFile(CACHE/WHEEL) as whl:
        for member in ["neuroquery/tokenization.py","neuroquery/data/nltk_stop_words.txt"]:
            whl.extract(member,CACHE/"tokenizer")
    code = runpy.run_path(str(CACHE/"tokenizer/neuroquery/tokenization.py"))
    return code["TextVectorizer"].from_vocabulary_file(str(MODEL/"vocabulary.csv"),add_unigrams=False)


def neuroquery(terms, names, volumes):
    vec = vectorizer()
    vocab = set(vec.get_vocabulary())
    anatomy = {r["term"] for r in csv.DictReader((CACHE/"data/data-neuroquery_version-1_termcategories.csv").read_text(encoding="utf8").splitlines()) if r["category"]=="anatomy"}
    brain = {n.lower() for term in terms for n in [term["en"],*term.get("exact",[])]}
    queries = {n:{"en":n} for n in sorted(vocab & (brain | (anatomy & set(names))))}
    for line in (SCRIPTS/"nomenclature-queries.tsv").read_text(encoding="utf8").splitlines():
        if not line or line.startswith("#"):
            continue
        en,zh,aliases = line.split("\t")
        queries[en] = dict(en=en,zh=zh,aliases=aliases.split(",") if aliases else [])
    for i in range(1,53):
        en,ba = f"brodmann area {i}",f"BA{i}"
        queries[en] = dict(en=en,zh=f"布罗德曼第{i}区",aliases=[ba])
    rows = list(queries.values())
    load = lambda path: np.load(MODEL/(path+".npy"))
    V = load("smoothing/V")
    weight = load("smoothing/smoothing_weight")
    selected = load("regression/selected_features")
    coef,M,var = (load("regression/"+n) for n in ("coef","M","residual_var"))
    mask,aff,_ = extra["load_nii_bytes"]((MODEL/"mask_img.nii.gz").read_bytes())
    points = np.argwhere(mask!=0)  # Nilearn masking uses C-order boolean indexing
    world = points @ aff[:3,:3].T + aff[:3,3]
    assert len(vocab)==len(V)==load("regression/original_n_features") and len(world)==len(var)==len(coef)
    # CovarianceSmoothing normalizes each row of VV' by its L2 norm.
    norms = np.sqrt(np.maximum(np.einsum("ij,ij->i",V @ (V.T @ V),V),0))
    smooth = (V @ V[selected].T) / np.where(norms>0,norms,1)[:,None]
    result = []
    for start in range(0,len(rows),32):
        batch = rows[start:start+32]
        texts = []
        for row in batch:
            query = row["en"]
            if query.startswith("brodmann area ") and query not in vocab:
                # Avoid predicting BA29 etc. from a generic "Brodmann area" token.
                query = row["aliases"][0].lower()
                if query not in vocab:
                    query = ""
            texts.append(query)
        X = vec.transform(texts)
        Xs = weight*(X @ smooth) + (1-weight)*X[:,selected].toarray()
        # Official transform_to_z_maps omits the prediction intercept.
        z = (Xs @ coef.T) / np.maximum(np.sqrt(np.sum((Xs @ M)**2,axis=1)[:,None]*var),1e-24)
        for row,scores,query in zip(batch,z,texts):
            row["matches"] = lookup(names,[row["en"],*row.get("aliases",[])])
            peaks = []
            selectors = [("left",world[:,0]<=-2),("right",world[:,0]>=2)]
            if row["en"] in {"periaqueductal gray","brainstem","cerebellar vermis"} and abs(world[scores.argmax(),0])<4:
                selectors = [("medial",np.abs(world[:,0])<4)]
            for side,select in selectors:
                j = np.flatnonzero(select)[scores[select].argmax()]
                if scores[j]>=3:
                    xyz = world[j].astype(int).tolist()
                    peaks.append(dict(hemisphere=side,mni=xyz,z=round(float(scores[j]),4),atlases=atlas_hits(xyz,volumes)))
            if peaks:
                row["peaks"] = peaks
                row["model_query"] = query
            if peaks or row["matches"] or row.get("zh"):
                result.append(row)
    return result


def main():
    fetch_sources()
    atlases,volumes,names = atlas_index()
    terms = ontology(names)
    regions = neuroquery(terms,names,volumes)
    db = dict(schema_version=1,space="MNI152NLin6Asym",atlases=atlases,uberon=terms,neuroquery=regions)
    raw = json.dumps(db,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode()
    if len(raw)>=1.5*1024**2:
        raise ValueError(f"Nomenclature exceeds size limit ({len(raw)} bytes)")
    OUT.mkdir(exist_ok=True)
    (OUT/"brain-nomenclature.json").write_bytes(raw)
    (OUT/"LICENSE.txt").write_bytes(("Uberon v2026-11-05. CC BY 4.0. https://creativecommons.org/licenses/by/4.0/\n"
        "Atlas metadata are subject to their respective atlas licenses; see SOURCES.md.\n\n").encode()+(CACHE/"LICENSE").read_bytes())
    print(f"{sum(map(len,atlases.values()))} parcels, {len(terms)} Uberon terms, {len(regions)} queries; {len(raw)} bytes")


if __name__=="__main__":
    main()

