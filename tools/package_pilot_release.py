"""Build a secret-free, checksummed MASP single-host pilot release ZIP."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import generate_sbom  # noqa: E402  (a sibling tool, not an installed package)

ROOT_DIR = Path(__file__).resolve().parent.parent
DIST_DIR = ROOT_DIR / "dist"

ROOT_FILES = (
    ".dockerignore",
    ".env.pilot.example",
    "clamav.env.example",
    "Dockerfile",
    # Apache-2.0 4(a)/4(d): every distributed copy must carry the License and
    # the NOTICE attribution, so both ship in the release bundle.
    "LICENSE",
    "NOTICE",
    "docker-compose.pilot.yml",
    "requirements.txt",
    "requirements-lock.txt",
)
# `tests` ships so the PostgreSQL acceptance gate can actually be executed on the
# pilot host. It is bind-mounted into a throwaway container by
# deploy/pilot/run_gated_tests.sh rather than baked into the image: the deployed
# image handles untrusted samples, so its runtime surface stays minimal.
TREE_DIRS = ("app", "rules", "deploy/pilot", "tests")
# The Dockerfile builds the browser console in a Node stage, so its build inputs
# ship too. Only what `npm ci && npm run build` reads: no e2e suite, contract
# tooling, node_modules or a prebuilt dist.
FRONTEND_FILES = (
    "frontend/index.html",
    "frontend/package-lock.json",
    "frontend/package.json",
    "frontend/tsconfig.json",
    "frontend/vite.config.ts",
)
FRONTEND_DIRS = ("frontend/public", "frontend/src")
EXTRA_FILES = (
    "tools/build_yara_package.py",
    "docs/deployment/PILOT.md",
    "docs/security/LDAP_AUTHENTICATION.md",
    "tools/generate_secret_key.py",
    "tools/icap_probe.py",
    "tools/verify_scan_api.py",
)
ALLOWED_SUFFIXES = {
    "",
    ".css",
    ".example",
    ".html",
    ".js",
    ".json",
    ".md",
    ".py",
    ".sh",
    ".svg",
    ".ts",
    ".tsx",
    ".txt",
    ".yar",
    ".yara",
    ".yml",
}
VERSION_PATTERN = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$")
DISPLAY_NAME = re.compile(r"(?<![\w/-])MASP(?![\w/-])")


def apply_brand(payloads: list[tuple[str, bytes]], profile: Path) -> list[tuple[str, bytes]]:
    """Apply a deployment's display name and single-path glyph to the release copy."""
    brand = json.loads(profile.read_text(encoding="utf-8"))
    name, glyph = brand["name"], brand["glyph"]
    tagline = brand.get("tagline")
    tagline_en = brand.get("tagline_en")
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9 ]{0,39}", name) or name != name.strip():
        raise ValueError("Invalid deployment display name")
    if len(glyph) > 4096 or not re.fullmatch(r"[Mm][MmZzLlHhVvCcSsQqTtAa0-9,. +\-]+", glyph):
        raise ValueError("Invalid deployment logo path")
    if tagline is not None and (not isinstance(tagline, str) or not re.fullmatch(r"[A-Za-z0-9 ÇĞİÖŞÜçğıöşü.,/&()-]{1,100}", tagline)):
        raise ValueError("Invalid deployment tagline")
    if tagline_en is not None and (not isinstance(tagline_en, str) or not re.fullmatch(r"[A-Za-z0-9 .,/&()-]{1,100}", tagline_en)):
        raise ValueError("Invalid English deployment tagline")
    # Never rename protocol headers, environment variables, persisted keys,
    # Windows service paths, image tags, or the operator's CLI.
    app_files = {"app/main.py", "app/services/ui_api.py", "app/services/connection_settings.py",
                 "app/services/engine_registry.py", "app/services/file_history.py", "app/services/hash_console.py",
                 "app/services/worker_control.py", "app/services/profile_policy.py", "app/icap/server.py",
                 "app/icap/protocol.py", "app/services/archive_inspection.py"}
    branded = []
    for path, data in payloads:
        if (path.startswith("frontend/src/") or path == "frontend/index.html" or path in app_files
                or path.startswith("tests/") or path.startswith("docs/") or path == "frontend/public/favicon.svg"
                or (path.startswith("app/services/") and b"CONSOLE_GUIDE =" in data)):
            content = DISPLAY_NAME.sub(name, data.decode("utf-8"))
            if tagline and path == "frontend/src/lib/tr.json" and tagline_en:
                catalog = json.loads(content)
                catalog[tagline_en] = tagline
                content = json.dumps(catalog, ensure_ascii=False, indent=2) + "\n"
            if tagline_en and path == "frontend/src/main.tsx":
                content = content.replace("Multi-engine malware scanning on your own infrastructure.", tagline_en)
            if tagline_en and path == "frontend/src/pages/about.tsx":
                content = content.replace("Multi-engine malware scan orchestration.", tagline_en + ".")
            if path in {"frontend/src/components/brand-mark.tsx", "frontend/public/favicon.svg"}:
                content, changed = re.subn(r'(<path\b[^>]*?\sd=")[^"]+(")', rf'\g<1>{glyph}\2', content)
                if changed != 1:
                    raise ValueError(f"Expected a single logo path in {path}")
            data = content.encode("utf-8")
        branded.append((path, data))
    return branded


FORBIDDEN_PATTERNS = (
    ("private key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    (
        "real API token",
        re.compile(r"(?m)^MASP_API_TOKEN=(?!CHANGE_ME)[^\s$<{]{16,}$"),
    ),
    (
        "real database password",
        re.compile(r"(?m)^MASP_POSTGRES_PASSWORD=(?!CHANGE_ME)[^\s$<{]{16,}$"),
    ),
    (
        "real VirusTotal API key",
        re.compile(r"(?m)^MASP_VIRUSTOTAL_API_KEY=(?!\s*$|CHANGE_ME)[^\s$<{]{16,}$"),
    ),
    (
        "real secret encryption key",
        re.compile(r"(?m)^MASP_SECRET_ENCRYPTION_KEY=(?!\s*$|CHANGE_ME)[^\s$<{]{32,}$"),
    ),
    (
        "real LDAP bind password",
        re.compile(r"(?m)^MASP_LDAP_BIND_PASSWORD=(?!\s*$|CHANGE_ME)[^\s$<{]{12,}$"),
    ),
)


def git_output(*args: str) -> str:
    result = subprocess.run(
        ["git", *args],
        cwd=ROOT_DIR,
        check=True,
        capture_output=True,
        text=True,
    )
    return result.stdout.strip()


def collect_files() -> list[Path]:
    files = [ROOT_DIR / name for name in (*ROOT_FILES, *EXTRA_FILES, *FRONTEND_FILES)]
    for directory_name in (*TREE_DIRS, *FRONTEND_DIRS):
        directory = ROOT_DIR / directory_name
        if not directory.is_dir():
            raise RuntimeError(f"required directory missing: {directory_name}")
        files.extend(path for path in directory.rglob("*") if path.is_file()
                     and not (directory_name == "rules" and any(part.startswith(".") for part in path.relative_to(directory).parts)))

    selected: list[Path] = []
    for path in sorted(set(files)):
        relative = path.relative_to(ROOT_DIR)
        if not path.is_file():
            raise RuntimeError(f"required file missing: {relative}")
        if "__pycache__" in relative.parts or path.suffix == ".pyc":
            continue
        if path.suffix.lower() not in ALLOWED_SUFFIXES:
            raise RuntimeError(f"unexpected release file type: {relative}")
        if path.is_symlink():
            raise RuntimeError(f"release cannot contain symlink: {relative}")
        selected.append(path)
    return selected


def ensure_clean_release_inputs(paths: list[Path]) -> None:
    relative_paths = [str(path.relative_to(ROOT_DIR)) for path in paths]
    result = subprocess.run(
        ["git", "status", "--porcelain", "--", *relative_paths],
        cwd=ROOT_DIR,
        check=True,
        capture_output=True,
        text=True,
    )
    if result.stdout.strip():
        raise RuntimeError("release inputs are modified or untracked; commit them before packaging")


def checked_payloads(paths: list[Path]) -> list[tuple[str, bytes]]:
    payloads: list[tuple[str, bytes]] = []
    violations: list[str] = []
    for path in paths:
        relative = str(path.relative_to(ROOT_DIR)).replace("\\", "/")
        # Normalize to Unix line endings. Releases are packaged on a Windows
        # machine, where git checks the tree out with CRLF, and every shipped
        # file is text destined for a Linux host. A CRLF shell script does not
        # run there at all -- the kernel reads the shebang as `/usr/bin/env
        # bash\r` and reports "No such file or directory", which points at bash
        # rather than at the line endings. Normalizing every payload rather than
        # just `.sh` avoids the same bug reappearing through a file type nobody
        # thought about; the allowlist ships text only, so there is nothing
        # binary to corrupt. Done before hashing so SHA256SUMS matches the bytes
        # actually written into the archive.
        data = path.read_bytes().replace(b"\r\n", b"\n")
        text = data.decode("utf-8", errors="replace")
        for label, pattern in FORBIDDEN_PATTERNS:
            if pattern.search(text):
                violations.append(f"{relative}: {label}")
        payloads.append((relative, data))
    if violations:
        raise RuntimeError("secret-like release content found:\n  " + "\n  ".join(violations))
    return payloads


def write_checksum_sidecar(sidecar: Path, digest: str, archive_name: str) -> None:
    """Write the `sha256sum -c` sidecar with Unix line endings.

    write_bytes, not write_text: on a Windows builder text mode rewrites the
    trailing newline to CRLF, and `sha256sum -c` on the Linux pilot host then
    reports the file as missing because the carriage return becomes part of the
    parsed filename -- a perfectly good archive fails verification. Releases are
    built on Windows and verified on Linux, so this path is always
    cross-platform.
    """
    sidecar.write_bytes(f"{digest}  {archive_name}\n".encode("ascii"))


def write_entry(archive: zipfile.ZipFile, name: str, data: bytes, *, executable: bool = False) -> None:
    info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
    info.create_system = 3
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = ((0o755 if executable else 0o644) & 0xFFFF) << 16
    archive.writestr(info, data)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True, help="Example: 0.1.0-pilot.1")
    parser.add_argument("--output-dir", default=str(DIST_DIR))
    parser.add_argument("--brand-file", type=Path, help="Local JSON with a display name and SVG path for a 64 by 64 logo.")
    parser.add_argument(
        "--allow-dirty",
        action="store_true",
        help="Development only: package uncommitted release inputs.",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if not VERSION_PATTERN.fullmatch(args.version):
        print("Invalid release version.", file=sys.stderr)
        return 2

    try:
        paths = collect_files()
        if not args.allow_dirty:
            ensure_clean_release_inputs(paths)
        payloads = checked_payloads(paths)
        if args.brand_file:
            payloads = apply_brand(payloads, args.brand_file)
        commit = git_output("rev-parse", "HEAD")
    except (OSError, KeyError, TypeError, ValueError, RuntimeError, subprocess.CalledProcessError) as exc:
        print(f"Refusing to package: {exc}", file=sys.stderr)
        return 1

    release_metadata = json.dumps(
        {"version": args.version, "commit": commit, "working_tree_snapshot": args.allow_dirty},
        indent=2,
        sort_keys=True,
    ).encode() + b"\n"
    payloads.append(("RELEASE.json", release_metadata))
    # Inventory of what the image installs, from the same normalized bytes.
    payloads.append(("sbom.cdx.json", generate_sbom.render(args.version, dict(payloads))))
    manifest = "".join(
        f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in payloads
    ).encode()

    output_dir = Path(args.output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    zip_path = output_dir / f"masp-pilot-{args.version}.zip"
    prefix = f"masp-pilot-{args.version}"
    with zipfile.ZipFile(zip_path, "w") as archive:
        for name, data in payloads:
            write_entry(
                archive,
                f"{prefix}/{name}",
                data,
                executable=name.startswith("deploy/pilot/") and name.endswith(".sh"),
            )
        write_entry(archive, f"{prefix}/SHA256SUMS", manifest)

    digest = hashlib.sha256(zip_path.read_bytes()).hexdigest()
    sidecar = zip_path.with_suffix(".zip.sha256")
    write_checksum_sidecar(sidecar, digest, zip_path.name)
    print(f"Packaged {len(payloads)} files -> {zip_path}")
    print(f"SHA-256({zip_path.name}) = {digest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
