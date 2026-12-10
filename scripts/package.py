"""Build dist/newtab.zip and dist/theme.zip.

Each zip unzips to a single folder (newtab/ or theme/) with manifest.json
directly inside, which is the folder to pick in "Load unpacked".
Uses forward-slash paths so the zips open cleanly on Windows, macOS and Linux.
Usage: python scripts/package.py
"""
import pathlib
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
DIST.mkdir(exist_ok=True)

for name in ("newtab", "theme"):
    src = ROOT / name
    out = DIST / f"{name}.zip"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(src.rglob("*")):
            if f.is_file() and f.name != "Cached Theme.pak":
                z.write(f, f"{name}/{f.relative_to(src).as_posix()}")
    print(f"wrote {out.relative_to(ROOT).as_posix()} ({out.stat().st_size // 1024} KB)")
