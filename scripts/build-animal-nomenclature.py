#!/usr/bin/env python3
"""
Build the standalone animal brain nomenclature index (public/nomenclature/animal-nomenclature.json)
from the built Mouse (Allen CCFv3) and Macaque (NMT v2.1 CHARM+SARM) atlas manifests.

Kept strictly separate from human brain-nomenclature.json so human and animal search
vocabularies never pollute each other and remain lightweight.
"""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ATLAS_ROOT = ROOT / "public" / "atlases"
OUT_PATH = ROOT / "public" / "nomenclature" / "animal-nomenclature.json"
ANIMAL_ATLAS_IDS = ["mouse-ccfv3", "macaque-nmt2"]


def main():
    atlases = {}
    total = 0
    for atlas_id in ANIMAL_ATLAS_IDS:
        manifest_path = ATLAS_ROOT / atlas_id / "atlas.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        rows = []
        for row in manifest["labels"]:
            rows.append({
                "id": int(row["id"]),
                "source_name": row["source_name"],
                "name_zh": row["name_zh"],
                "name_en": row["name_en"],
                "hemisphere": row.get("hemisphere"),
                "mni": row.get("mni"),
                "aliases": row.get("aliases") or [],
            })
        atlases[atlas_id] = rows
        total += len(rows)

    payload = {
        "schema_version": 1,
        "edition": "animal",
        "atlases": atlases,
        "uberon": [],
        "neuroquery": [],
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
    OUT_PATH.write_text(text, encoding="utf-8")
    print(f"Built {OUT_PATH.relative_to(ROOT)}: {len(atlases)} atlases, {total} parcels ({len(text.encode('utf-8'))/1024:.1f} KiB)")


if __name__ == "__main__":
    main()
