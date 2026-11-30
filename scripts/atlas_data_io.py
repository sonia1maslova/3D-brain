"""Shared offline-build helpers. Download to a temporary file before publication."""
import hashlib
import runpy
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
extra = runpy.run_path(str(ROOT / "scripts" / "prepare-extra-atlases.py"))


def cached(path, url, digest=None):
    def valid(candidate):
        return candidate.is_file() and (digest is None or
            hashlib.sha256(candidate.read_bytes()).hexdigest() == digest)
    if not valid(path):
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix(path.suffix + ".part")
        subprocess.run(["curl", "-fsSL", "--retry", "3", "--max-time", "600",
                        url, "-o", str(temp)], check=True)
        if not valid(temp):
            raise ValueError(f"Unexpected checksum for {path.name}")
        temp.replace(path)
    return path

