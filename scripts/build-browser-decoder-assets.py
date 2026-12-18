#!/usr/bin/env python3
"""Build compact, lossless cloud-hosted decoder assets for pure-browser custom MNI152 analysis.

Reads the frozen NeuroStore 2026-11 corpus, Cognitive Atlas exact mapping, study
bibliography, and pinned Yeo 2011 1 mm LiberalMask references, and writes lazy-loaded
static assets under `public/analysis/decoder/`:

  - manifest.json                  (~5 KiB)  profile, signature, 41 concepts, Yeo defs, SHA-256s
  - neurostore-index-2026-11.bin.gz (~1.2 MiB) lossless hybrid Int8+Float64 MNI coords + 41-concept bitsets
  - neurostore-bib-2026-11.json.gz  (~1.1 MiB) bibliography & source_labels for 10,582 concept-tagged studies
  - yeo7-1mm.nii.gz                 (265 KiB)  pinned Yeo 2011 7-Network 1 mm LiberalMask
  - yeo17-1mm.nii.gz                (285 KiB)  pinned Yeo 2011 17-Network 1 mm LiberalMask

All assets stay far below Cloudflare Pages' 25 MiB per-file limit (~2.87 MiB total)
and preserve bit-exact coordinate & statistical parity with the offline Python engine.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import shutil
import struct
import sys
from pathlib import Path
from urllib.parse import quote

import nibabel as nib
import numpy as np


REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = REPO_ROOT / "public" / "analysis" / "decoder"
PUBLIC_NETWORK_JSON = REPO_ROOT / "public" / "analysis" / "network-overlap.json"
PUBLIC_FUNCTIONAL_JSON = REPO_ROOT / "public" / "analysis" / "functional-associations.json"

MIN_TERM_STUDIES = 101
ALPHA = 0.05
METHOD_VERSION = "browser-volume-association-nct8-v2"
NCT_DECODER_FILES = (
    ("du15", "du15-2mm.nii.gz", 15),
    ("cabnp12", "cabnp12-2mm.nii.gz", 12),
    ("kong17", "kong17-2mm.nii.gz", 17),
    ("gordon17", "gordon17-2mm.nii.gz", 17),
    ("shen8", "shen8-2mm.nii.gz", 8),
    ("shirer13", "shirer13-2mm.nii.gz", 13),
)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def canonical_hash(value) -> str:
    raw = json.dumps(
        value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def gzip_deterministic(raw: bytes) -> bytes:
    return gzip.compress(raw, compresslevel=9, mtime=0)


def load_nct_decoder_files(out_dir: Path) -> tuple[dict, dict]:
    file_meta: dict[str, dict] = {}
    hashes: dict[str, str] = {}
    for scheme_key, filename, expected_count in NCT_DECODER_FILES:
        file_path = out_dir / filename
        if not file_path.exists():
            raise FileNotFoundError(
                f"Missing NCT decoder mask {file_path}; run scripts/build-network-references.py first."
            )
        digest = sha256_file(file_path)
        img = nib.load(file_path)
        raw = np.asanyarray(img.dataobj)
        if raw.ndim == 4 and raw.shape[-1] == 1:
            raw = raw[..., 0]
        assert raw.ndim == 3 and set(np.unique(raw)) == set(range(expected_count + 1)), (
            f"Unexpected labels in {filename}"
        )
        size = file_path.stat().st_size
        hashes[scheme_key] = digest
        file_meta[scheme_key] = {"file": filename, "sha256": digest, "bytes": size}
    return file_meta, hashes


def update_manifest_network_refs(out_dir: Path) -> None:
    manifest_path = out_dir / "manifest.json"
    existing = json.loads(manifest_path.read_text(encoding="utf-8"))
    public_networks = json.loads(PUBLIC_NETWORK_JSON.read_text(encoding="utf-8"))
    network_refs = public_networks["references"]

    nct_file_meta, nct_hashes = load_nct_decoder_files(out_dir)
    files_meta = {
        "index": existing["files"]["index"],
        "bib": existing["files"]["bib"],
        "yeo7": existing["files"]["yeo7"],
        "yeo17": existing["files"]["yeo17"],
        **nct_file_meta,
    }
    ref_hashes = {
        "yeo7": files_meta["yeo7"]["sha256"],
        "yeo17": files_meta["yeo17"]["sha256"],
        **nct_hashes,
    }

    profile = dict(existing["profile"])
    profile.pop("signature", None)
    profile["method_version"] = METHOD_VERSION
    profile["network_reference_sha256"] = ref_hashes
    profile["network_reference_definitions_sha256"] = canonical_hash(network_refs)
    profile["network_rule"] = (
        "Native ROI voxel centres sampled in original Yeo2011 1 mm LiberalMask and "
        "NCT v1.1.0 2 mm FSLMNI2mm references; entire ROI denominator."
    )
    profile["signature"] = canonical_hash(profile)

    manifest = {
        "schema_version": 1,
        "profile": profile,
        "concepts": existing["concepts"],
        "network_references": network_refs,
        "files": files_meta,
    }
    manifest_bytes = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    manifest_path.write_bytes(manifest_bytes)
    total_bytes = sum(f["bytes"] for f in files_meta.values()) + len(manifest_bytes)
    print(
        f"[build-decoder] Updated manifest.json with 8 network references "
        f"({len(manifest_bytes)/1024:.1f} KiB). Total decoder payload: "
        f"{total_bytes/1024/1024:.2f} MiB, profile signature={profile['signature'][:16]}..."
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--ref-project",
        type=Path,
        default=Path(os.environ["BRAIN_REF_PROJECT"]) if os.environ.get("BRAIN_REF_PROJECT") else None,
        help="Path to the reference 3D_brain directory containing offline corpus cache and Yeo 2011 files (or set BRAIN_REF_PROJECT).",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=OUT_DIR,
        help="Destination directory for browser decoder assets.",
    )
    parser.add_argument(
        "--update-network-refs-only",
        action="store_true",
        help="Keep frozen NeuroStore index/bib and Yeo masks, and refresh manifest.json with all 8 network references.",
    )
    args = parser.parse_args()

    out_dir = args.out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    if args.update_network_refs_only:
        update_manifest_network_refs(out_dir)
        return
    if args.ref_project is None:
        parser.error("--ref-project is required unless --update-network-refs-only is set.")

    ref_root = args.ref_project.resolve()
    offline_dir = ref_root / "analysis" / "offline"
    yeo_dir = ref_root / "analysis" / "precompute" / "references" / "yeo2011"

    sys.path.insert(0, str(offline_dir))
    from corpus import prepare_corpus, bibliography, read_csv, VOCABULARY  # type: ignore

    print(f"[build-decoder] Loading frozen corpus from {offline_dir / 'cache'} ...")
    corpus, preparation, cache = prepare_corpus(offline_dir / "cache")

    study_ids = corpus["study_ids"].astype(str)
    n_studies = len(study_ids)
    assert n_studies == 17977, f"Expected 17977 background studies, got {n_studies}"

    labels_full = corpus["labels"]
    counts = labels_full.sum(axis=0)
    keep_mask = (counts >= MIN_TERM_STUDIES) & (counts < n_studies)
    kept_indices = np.flatnonzero(keep_mask)
    assert len(kept_indices) == 41, f"Expected 41 tested concepts, got {len(kept_indices)}"

    concept_ids = corpus["concept_ids"][kept_indices].astype(str).tolist()
    concept_names = corpus["concept_names"][kept_indices].astype(str).tolist()
    labels_41 = labels_full[:, kept_indices]  # shape (17977, 41), uint8

    # Load Chinese concept display labels from verified public/analysis/functional-associations.json
    public_func = json.loads(PUBLIC_FUNCTIONAL_JSON.read_text(encoding="utf-8"))
    first_region = next(iter(public_func["regions"].values()))
    zh_by_cid = {
        r["concept_id"]: r.get("name_zh") or r["concept_name"]
        for r in first_region["rankings"]
    }
    zh_by_name = {
        r["concept_name"]: r.get("name_zh") or r["concept_name"]
        for r in first_region["rankings"]
    }

    # Load bibliography so we can pre-sort all 17,977 studies in exact supporting_examples priority order:
    # (not bool(article_url), paper.get('name') or '', study_id)
    print(f"[build-decoder] Loading bibliography for {n_studies} studies ...")
    papers = bibliography(study_ids.tolist())
    assert set(papers) == set(study_ids.tolist()), "Bibliography missing studies"

    priority_order = sorted(
        range(n_studies),
        key=lambda i: (
            not bool(papers[study_ids[i]]["article_url"]),
            papers[study_ids[i]].get("name") or "",
            study_ids[i],
        ),
    )
    old_to_new = np.empty(n_studies, dtype=np.int32)
    for new_i, old_i in enumerate(priority_order):
        old_to_new[old_i] = new_i

    sorted_study_ids = [study_ids[old_i] for old_i in priority_order]
    sorted_labels = labels_41[priority_order, :]  # (17977, 41)

    xyz = np.asarray(corpus["xyz"], dtype=np.float64)
    coord_sidx = old_to_new[corpus["coord_study_index"]].astype(np.uint16)
    assert len(xyz) == len(coord_sidx)

    # Lossless split: exact Int8 coordinates in [-128, 127] vs exact IEEE-754 Float64 fallback
    is_int8 = (xyz == np.rint(xyz)) & (xyz >= -128.0) & (xyz <= 127.0)
    row_int8 = np.all(is_int8, axis=1)

    xyz_i8_src = xyz[row_int8]
    sidx_i8_src = coord_sidx[row_int8]
    order_i8 = np.lexsort((xyz_i8_src[:, 2], xyz_i8_src[:, 1], xyz_i8_src[:, 0], sidx_i8_src))
    sidx_i8_sorted = sidx_i8_src[order_i8]
    xyz_i8_sorted = xyz_i8_src[order_i8].astype(np.int8)
    counts_i8 = np.bincount(sidx_i8_sorted, minlength=n_studies)
    assert counts_i8.max() <= 65535, "Study int8 coord count exceeds uint16"
    counts_i8_u16 = counts_i8.astype(np.uint16)

    xyz_f64_src = xyz[~row_int8]
    sidx_f64_src = coord_sidx[~row_int8]
    order_f64 = np.lexsort((xyz_f64_src[:, 2], xyz_f64_src[:, 1], xyz_f64_src[:, 0], sidx_f64_src))
    sidx_f64_sorted = sidx_f64_src[order_f64].astype(np.uint16)
    xyz_f64_sorted = np.ascontiguousarray(xyz_f64_src[order_f64], dtype="<f8")

    n_i8 = int(len(xyz_i8_sorted))
    n_f64 = int(len(xyz_f64_sorted))
    n_concepts = len(concept_ids)
    bitset_words = (n_studies + 31) // 32

    # Build little-endian Uint32 bitsets: word c * bitset_words + (s >> 5), bit (s & 31)
    concept_bitsets = np.zeros((n_concepts, bitset_words), dtype="<u4")
    for c_idx in range(n_concepts):
        pos = np.flatnonzero(sorted_labels[:, c_idx])
        for s_idx in pos:
            concept_bitsets[c_idx, s_idx >> 5] |= np.uint32(1 << (s_idx & 31))

    # Pack aligned binary payload:
    #   [0..24)    Header: 'NSI1', studyCount, conceptCount, int8CoordCount, f64CoordCount, bitsetWords
    #   Float64Array(n_f64 * 3)          (8-byte aligned at offset 24)
    #   Uint32Array(n_concepts * words)  (4-byte aligned)
    #   Uint16Array(n_studies)           counts_i8 (2-byte aligned)
    #   Uint16Array(n_f64)               study_idx_f64 (2-byte aligned)
    #   Int8Array(n_i8)                  x_i8 (1-byte aligned)
    #   Int8Array(n_i8)                  y_i8
    #   Int8Array(n_i8)                  z_i8
    header = struct.pack(
        "<4s5I",
        b"NSI1",
        n_studies,
        n_concepts,
        n_i8,
        n_f64,
        bitset_words,
    )
    index_raw = b"".join(
        [
            header,
            xyz_f64_sorted.tobytes(),
            concept_bitsets.tobytes(),
            counts_i8_u16.astype("<u2").tobytes(),
            sidx_f64_sorted.astype("<u2").tobytes(),
            np.ascontiguousarray(xyz_i8_sorted[:, 0], dtype="<i1").tobytes(),
            np.ascontiguousarray(xyz_i8_sorted[:, 1], dtype="<i1").tobytes(),
            np.ascontiguousarray(xyz_i8_sorted[:, 2], dtype="<i1").tobytes(),
        ]
    )
    index_gz = gzip_deterministic(index_raw)
    index_name = "neurostore-index-2026-11.bin.gz"
    (out_dir / index_name).write_bytes(index_gz)
    print(
        f"[build-decoder] Wrote {index_name}: raw={len(index_raw)/1024/1024:.2f} MiB, "
        f"gz={len(index_gz)/1024/1024:.2f} MiB (int8={n_i8}, f64={n_f64})"
    )

    # Build compact bibliography ONLY for studies with >=1 of the 41 tested concepts
    source_words = json.loads((cache / "source-concepts.json").read_text(encoding="utf-8"))
    word_map = {
        r["source_concept"]: r["cognitive_atlas_ids"]
        for r in read_csv(VOCABULARY / "exact-mapping-feasibility.csv")
        if r["status"] in ("canonical_name", "official_alias")
    }
    cid_to_idx = {cid: idx for idx, cid in enumerate(concept_ids)}

    word_vocab: dict[str, int] = {}
    bib_rows = []
    for new_sidx, sid in enumerate(sorted_study_ids):
        if not sorted_labels[new_sidx].any():
            continue
        paper = papers[sid]
        if paper["pmid"]:
            link_type, link_id = 1, paper["pmid"]
        elif paper["doi"]:
            link_type, link_id = 2, quote(paper["doi"], safe="/():;")
        elif paper["pmcid"]:
            link_type, link_id = 3, paper["pmcid"]
        else:
            link_type, link_id = 0, ""

        words_by_concept: dict[str, list[int]] = {}
        for w in source_words[sid]:
            cid = word_map.get(w)
            if cid in cid_to_idx:
                wi = word_vocab.setdefault(w, len(word_vocab))
                words_by_concept.setdefault(str(cid_to_idx[cid]), []).append(wi)

        bib_rows.append(
            [
                new_sidx,
                sid,
                paper.get("name") or "",
                paper.get("authors") or "",
                paper.get("publication") or "",
                link_type,
                link_id,
                words_by_concept,
            ]
        )

    vocab_list = [""] * len(word_vocab)
    for w, wi in word_vocab.items():
        vocab_list[wi] = w

    bib_payload = {"schema_version": 1, "v": vocab_list, "s": bib_rows}
    bib_raw = json.dumps(bib_payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    bib_gz = gzip_deterministic(bib_raw)
    bib_name = "neurostore-bib-2026-11.json.gz"
    (out_dir / bib_name).write_bytes(bib_gz)
    print(
        f"[build-decoder] Wrote {bib_name}: {len(bib_rows)} studies, {len(vocab_list)} words, "
        f"raw={len(bib_raw)/1024/1024:.2f} MiB, gz={len(bib_gz)/1024/1024:.2f} MiB"
    )

    # Copy & verify pinned Yeo 2011 1 mm LiberalMask NIfTIs
    yeo_sources = json.loads((yeo_dir / "sources.json").read_text(encoding="utf-8"))
    pinned_yeo = {Path(r["file"]).name: r["sha256"] for r in yeo_sources["sources"]}
    yeo_file_meta = {}
    yeo_hashes = {}
    yeo_affines = {}
    for count in (7, 17):
        src_name = f"Yeo2011_{count}Networks_MNI152_FreeSurferConformed1mm_LiberalMask.nii.gz"
        src_path = yeo_dir / src_name
        digest = sha256_file(src_path)
        assert digest == pinned_yeo[src_name], f"Yeo {count} SHA mismatch!"
        img = nib.load(src_path)
        raw = np.asanyarray(img.dataobj)
        if raw.ndim == 4 and raw.shape[-1] == 1:
            raw = raw[..., 0]
        assert raw.ndim == 3 and set(np.unique(raw)) == set(range(count + 1))
        yeo_affines[count] = np.asarray(img.affine, dtype=np.float64)

        dst_name = f"yeo{count}-1mm.nii.gz"
        shutil.copyfile(src_path, out_dir / dst_name)
        size = (out_dir / dst_name).stat().st_size
        yeo_hashes[f"yeo{count}"] = digest
        yeo_file_meta[f"yeo{count}"] = {"file": dst_name, "sha256": digest, "bytes": size}
        print(
            f"[build-decoder] Copied {dst_name}: shape={img.shape}, size={size/1024:.1f} KiB, sha256={digest[:12]}..."
        )

    same_yeo_affine = bool(np.array_equal(yeo_affines[7], yeo_affines[17]))
    print(f"[build-decoder] Yeo 7 & Yeo 17 share identical affine: {same_yeo_affine}")

    public_networks = json.loads(PUBLIC_NETWORK_JSON.read_text(encoding="utf-8"))
    network_refs = public_networks["references"]

    concepts_meta = [
        {
            "id": cid,
            "name": cname,
            "name_zh": zh_by_cid.get(cid, zh_by_name.get(cname, cname)),
            "total_studies": int(sorted_labels[:, idx].sum()),
        }
        for idx, (cid, cname) in enumerate(zip(concept_ids, concept_names))
    ]

    nct_file_meta, nct_hashes = load_nct_decoder_files(out_dir)
    files_meta = {
        "index": {"file": index_name, "sha256": sha256_bytes(index_gz), "bytes": len(index_gz)},
        "bib": {"file": bib_name, "sha256": sha256_bytes(bib_gz), "bytes": len(bib_gz)},
        "yeo7": yeo_file_meta["yeo7"],
        "yeo17": yeo_file_meta["yeo17"],
        **nct_file_meta,
    }
    all_net_hashes = {**yeo_hashes, **nct_hashes}

    profile = {
        "method_version": METHOD_VERSION,
        "method": "study-level-association",
        "database": "NeuroStore",
        "database_version": "2026-11",
        "background_studies": n_studies,
        "min_term_studies": MIN_TERM_STUDIES,
        "tested_concepts": n_concepts,
        "alpha": ALPHA,
        "label_threshold": 0.5,
        "prior": 0.5,
        "corpus_identity": preparation["identity"],
        "corpus_policy": preparation["policy"],
        "network_reference_sha256": all_net_hashes,
        "network_reference_definitions_sha256": canonical_hash(network_refs),
        "index_sha256": files_meta["index"]["sha256"],
        "bib_sha256": files_meta["bib"]["sha256"],
        "selection_rule": "Nearest voxel centre, IEEE round-to-even, original label mask, no added tolerance.",
        "network_rule": (
            "Native ROI voxel centres sampled in original Yeo2011 1 mm LiberalMask and "
            "NCT v1.1.0 2 mm FSLMNI2mm references; entire ROI denominator."
        ),
        "input_space": "MNI152",
        "runtime": "browser-worker",
    }
    profile["signature"] = canonical_hash(profile)

    manifest = {
        "schema_version": 1,
        "profile": profile,
        "concepts": concepts_meta,
        "network_references": network_refs,
        "files": files_meta,
    }
    manifest_bytes = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    (out_dir / "manifest.json").write_bytes(manifest_bytes)

    total_bytes = sum(f["bytes"] for f in files_meta.values()) + len(manifest_bytes)
    print(
        f"[build-decoder] Wrote manifest.json ({len(manifest_bytes)/1024:.1f} KiB). "
        f"Total decoder payload: {total_bytes/1024/1024:.2f} MiB, profile signature={profile['signature'][:16]}..."
    )


if __name__ == "__main__":
    main()
