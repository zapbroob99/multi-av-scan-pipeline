"""Prepare a deterministic, source-only YARA package for offline validation."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.services.yara_packages import Manifest, checked_sources, MAX_SOURCE, MAX_ZIP


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", type=Path, required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--source-url", required=True)
    parser.add_argument("--license", required=True)
    parser.add_argument("--license-file", type=Path, action="append", required=True)
    parser.add_argument("--extra-rule", type=Path, action="append", default=[])
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    files = {}
    for path in sorted(args.source_dir.rglob("*")):
        if path.suffix not in {".yar", ".yara"} or ".git" in path.parts:
            continue
        if path.is_symlink() or not path.is_file():
            raise ValueError("Rule sources must be regular files.")
        files["rules/" + path.relative_to(args.source_dir).as_posix()] = path.read_bytes()
    for path in args.extra_rule:
        files["custom/" + path.name] = path.read_bytes()
    for number, path in enumerate(args.license_file):
        files[f"attribution/license-{number + 1}.txt"] = path.read_bytes()
    files["attribution/source.txt"] = (args.source_url + "\nVersion: " + args.version + "\n").encode()
    manifest = Manifest(name=args.name, version=args.version, source=args.source_url, license=args.license,
        entrypoints=[name for name in files if name.endswith((".yar", ".yara"))],
        sha256={name: hashlib.sha256(data).hexdigest() for name, data in files.items()})
    count = checked_sources(files, manifest)
    if sum(map(len, files.values())) > MAX_SOURCE:
        raise ValueError("Source package exceeds 32 MiB.")
    files["package.json"] = manifest.model_dump_json().encode()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(args.output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in sorted(files.items()):
            entry = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data)
    if args.output.stat().st_size > MAX_ZIP:
        raise ValueError("Compressed package exceeds 4 MiB.")
    print(f"Prepared {count} rules in {args.output}. Validate compilation before activation.")
    print("SHA-256 " + hashlib.sha256(args.output.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
