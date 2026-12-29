#!/usr/bin/env python3
"""Makes a package of an add-on: `python addons/pack.py addons/translate` writes `dist/translate-1.0.0.xgn`.

Any other program that makes ZIP files does it too: compress the files and change the ending to `.xgn`.
The same files always give the same package here, so its SHA-256 can go into the list of a store.
"""

import hashlib
import json
import sys
import zipfile
from pathlib import Path


def pack(folder: Path) -> Path:
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    out = Path("dist") / f"{manifest['id']}-{manifest['version']}.xgn"
    out.parent.mkdir(exist_ok=True)
    files = sorted(p for p in folder.rglob("*") if p.is_file() and not any(part.startswith(".") for part in p.relative_to(folder).parts))
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as package:
        for file in files:
            entry = zipfile.ZipInfo(file.relative_to(folder).as_posix(), (1980, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            package.writestr(entry, file.read_bytes())
    return out


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    for name in sys.argv[1:]:
        made = pack(Path(name))
        print(f"{made}  {made.stat().st_size} bytes  sha256 {hashlib.sha256(made.read_bytes()).hexdigest()}")
