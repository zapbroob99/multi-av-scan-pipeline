"""Immutable source packages and worker-local compilation for YARA."""
import base64
from contextlib import contextmanager
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import platform
import re
import shutil
import stat
import subprocess
import tempfile
import time
import uuid
import zipfile

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from threading import BoundedSemaphore

MAX_ZIP = 4 * 1024 * 1024
MAX_BODY = 6 * 1024 * 1024
MAX_SOURCE = 32 * 1024 * 1024
STORE = ".packages"
POINTER = ".yara-active.json"
DIGEST = re.compile(r"^[a-f0-9]{64}$")
validation_slots = BoundedSemaphore(2)
# Tokenize strings and comments before looking for includes or rule declarations.
TOKENS = re.compile(r'/\*.*?\*/|//[^\n]*|"(?:\\.|[^"\\])*"|\b[A-Za-z_][A-Za-z_0-9]*\b', re.S)


class Manifest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    format: int = 1
    name: str = Field(min_length=1, max_length=120)
    version: str = Field(min_length=1, max_length=120)
    source: str = Field(min_length=1, max_length=512)
    license: str = Field(min_length=1, max_length=256)
    entrypoints: list[str] = Field(min_length=1, max_length=2000)
    sha256: dict[str, str]


class PackageInfo(BaseModel):
    id: str
    name: str
    version: str
    source: str
    license: str
    file_count: int
    rule_count: int


class PackageState(BaseModel):
    revision: str
    current: PackageInfo | None
    previous: PackageInfo | None


class PackageUpload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    archive_base64: str = Field(max_length=MAX_BODY)


class PackageChange(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    expected_revision: str = Field(min_length=1, max_length=64)
    package_id: str = Field(pattern=r"^(legacy|[a-f0-9]{64})$")


@contextmanager
def locked(root):
    root.mkdir(parents=True, exist_ok=True)
    with (root / ".yara-package.lock").open("a+b") as handle:
        if handle.seek(0, 2) == 0:
            handle.write(b"0")
            handle.flush()
        deadline = time.monotonic() + 5
        while True:
            try:
                if os.name == "nt":
                    import msvcrt
                    handle.seek(0)
                    msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise HTTPException(409, "YARA package is busy. Refresh and try again.") from None
                time.sleep(.05)
        try:
            yield
        finally:
            if os.name == "nt":
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(handle, fcntl.LOCK_UN)


def atomic_json(path, value):
    temporary = path.with_name(path.name + "." + uuid.uuid4().hex)
    try:
        with temporary.open("x", encoding="utf-8") as output:
            json.dump(value, output, sort_keys=True)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
        sync_directory(path.parent)
    finally:
        temporary.unlink(missing_ok=True)


def sync_directory(directory):
    if os.name != "nt":
        descriptor = os.open(directory, os.O_RDONLY)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)


def pointer(root):
    path = root / POINTER
    if not path.exists():
        return {"revision": "legacy", "current": None, "previous": None}
    try:
        if path.stat().st_size > 1024:
            raise ValueError()
        value = json.loads(path.read_text("utf-8"))
        if (set(value) != {"revision", "current", "previous"} or not DIGEST.fullmatch(value["revision"])
                or any(item not in (None, "legacy") and not DIGEST.fullmatch(item) for item in [value["current"], value["previous"]])):
            raise ValueError()
        return value
    except (OSError, TypeError, ValueError):
        raise HTTPException(503, "YARA package state is unreadable. Restore the saved rules backup.") from None


def package_dir(root, identity):
    if not isinstance(identity, str) or not DIGEST.fullmatch(identity):
        raise HTTPException(422, "Invalid YARA package identity.")
    directory = root / STORE / identity
    if directory.is_symlink() or not directory.is_dir():
        raise HTTPException(409, "YARA package is missing. Upload it again.")
    return directory


def info(root, identity):
    if identity == "legacy":
        from app.engines.yara_engine import list_rule_files
        return PackageInfo(id="legacy", name="Local rule files", version="legacy",
            source="Local administrator", license="See individual files", file_count=len(list_rule_files(root)), rule_count=0)
    directory = package_dir(root, identity)
    try:
        path = directory / "info.json"
        if path.stat().st_size > 8192:
            raise ValueError()
        data = json.loads(path.read_text("utf-8"))
        return PackageInfo(id=identity, **data)
    except (OSError, ValueError, TypeError):
        raise HTTPException(503, "YARA package metadata is unreadable. Restore the rules backup.") from None


def state(root):
    saved = pointer(root)
    return PackageState(revision=saved["revision"],
        current=info(root, saved["current"]) if saved["current"] else None,
        previous=info(root, saved["previous"]) if saved["previous"] else None)


def safe_name(name):
    path = PurePosixPath(name)
    if (not name or len(name) > 240 or path.is_absolute() or ".." in path.parts or "." in path.parts
            or any(not re.fullmatch(r"[A-Za-z0-9_.-]+", part) for part in path.parts)
            or any(part.startswith(".") for part in path.parts) or str(path) != name):
        raise ValueError("Package paths must be relative and use letters, numbers, dots, underscores or hyphens.")
    return path


def checked_sources(files, manifest):
    if manifest.format != 1 or len(manifest.entrypoints) != len(set(manifest.entrypoints)):
        raise ValueError("Invalid or duplicate package entrypoints.")
    if set(manifest.sha256) != set(files):
        raise ValueError("The checksum manifest must cover every source and license file.")
    count = 0
    rule_files = {name for name in files if name.endswith((".yar", ".yara"))}
    includes = {name: [] for name in rule_files}
    for name, data in files.items():
        if hashlib.sha256(data).hexdigest() != manifest.sha256[name]:
            raise ValueError("A package file failed checksum verification.")
        text = data.decode("utf-8")
        if name not in rule_files:
            continue
        tokens = [match.group() for match in TOKENS.finditer(text) if not match.group().startswith(("//", "/*"))]
        for index, token in enumerate(tokens):
            if token == "rule":
                count += 1
            if token == "include":
                if index + 1 >= len(tokens) or not tokens[index + 1].startswith('"'):
                    raise ValueError("Invalid YARA include.")
                target = tokens[index + 1][1:-1]
                safe_name(target)
                resolved = str(PurePosixPath(name).parent / target)
                if resolved not in rule_files:
                    raise ValueError("YARA includes must refer to source files inside this package.")
                includes[name].append(resolved)
    if not 0 < count <= 20000 or not set(manifest.entrypoints).issubset(rule_files):
        raise ValueError("Package needs valid YARA entrypoints and at most 20,000 rule declarations.")
    reachable = set()
    pending = list(manifest.entrypoints)
    while pending:
        name = pending.pop()
        if name not in reachable:
            reachable.add(name)
            pending.extend(includes[name])
    if reachable != rule_files:
        raise ValueError("Every YARA file must be an entrypoint or included by an entrypoint.")
    return count


def command_output(args, *, timeout=60, cwd=None):
    with tempfile.TemporaryFile() as output:
        try:
            result = subprocess.run(args, cwd=cwd, stdout=output, stderr=subprocess.STDOUT,
                                    timeout=timeout, check=False)
        except subprocess.TimeoutExpired:
            raise ValueError("YARA operation timed out.") from None
        output.seek(0)
        data = output.read(256 * 1024 + 1)
        if len(data) > 256 * 1024:
            raise ValueError("YARA output exceeded the package limit.")
        text = data.decode("utf-8", "replace")
        if result.returncode:
            raise ValueError("YARA rejected this package or scan: " + text[:4000])
        return text


def compile_package(directory, command):
    executable = shutil.which(command)
    if not executable:
        raise ValueError("YARA is unavailable on this host.")
    program = Path(executable)
    compiler_name = "yarac.exe" if os.name == "nt" else "yarac"
    if program.stem in {"yara", "yara32", "yara64"}:
        compiler_name = "yarac" + program.stem.removeprefix("yara") + program.suffix
    compiler = program.with_name(compiler_name)
    if not compiler.is_file():
        raise ValueError("The matching yarac compiler must be installed beside yara.")
    version = command_output([executable, "--version"], timeout=5).strip()
    key = hashlib.sha256((str(Path(executable).resolve()) + version + platform.machine() + platform.system()).encode()).hexdigest()[:24]
    target = directory / ("compiled-" + key)
    if target.is_file():
        return target
    manifest = Manifest.model_validate_json((directory / "package.json").read_bytes())
    with locked(directory):
        if not target.is_file():
            temporary = directory / ("compile-" + uuid.uuid4().hex)
            try:
                command_output([str(compiler), *manifest.entrypoints, str(temporary)], cwd=directory)
                # Verify the worker can load this locally compiled artifact.
                empty = directory / "empty"
                empty.touch(exist_ok=True)
                command_output([executable, "-C", str(temporary), str(empty)], timeout=15)
                os.replace(temporary, target)
            finally:
                temporary.unlink(missing_ok=True)
    return target


def upload(root, command, archive_base64):
    try:
        data = base64.b64decode(archive_base64, validate=True)
        if not 0 < len(data) <= MAX_ZIP:
            raise ValueError("ZIP packages must be at most 4 MiB.")
        identity = hashlib.sha256(data).hexdigest()
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            entries = archive.infolist()
            if len(entries) > 2501 or sum(entry.file_size for entry in entries) > MAX_SOURCE:
                raise ValueError("Package exceeds 2,500 files or 32 MiB expanded.")
            files = {}
            seen = set()
            for entry in entries:
                if entry.is_dir():
                    continue
                safe_name(entry.filename)
                if (entry.filename.casefold() in seen
                        or stat.S_ISLNK(entry.external_attr >> 16) or entry.flag_bits & 1
                        or entry.file_size > 2 * 1024 * 1024):
                    raise ValueError("Package contains duplicate, encrypted, linked or oversized files.")
                if not entry.filename.endswith((".yar", ".yara", ".txt", ".md", ".json")):
                    raise ValueError("Only YARA source, manifest and attribution files are accepted.")
                if entry.filename.endswith(".json") and entry.filename != "package.json":
                    raise ValueError("The only JSON file allowed is package.json.")
                files[entry.filename] = archive.read(entry)
                seen.add(entry.filename.casefold())
        manifest = Manifest.model_validate_json(files.pop("package.json"))
        count = checked_sources(files, manifest)
        store = root / STORE
        store.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="upload-", dir=store) as stage:
            directory = Path(stage)
            for name, content in files.items():
                path = directory / name
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("wb") as source:
                    source.write(content)
                    source.flush()
                    os.fsync(source.fileno())
            atomic_json(directory / "package.json", manifest.model_dump())
            compile_package(directory, command)
            metadata = dict(name=manifest.name, version=manifest.version, source=manifest.source,
                            license=manifest.license, file_count=len(manifest.sha256), rule_count=count)
            atomic_json(directory / "info.json", metadata)
            with locked(root):
                target = store / identity
                if not target.exists():
                    if len(list(store.glob("*/info.json"))) >= 64:
                        raise ValueError("Package storage reached 64 versions. Archive older packages before uploading.")
                    # Publish immutable source; active state remains unchanged.
                    os.replace(directory, target)
                    sync_directory(store)
        return info(root, identity)
    except (KeyError, OSError, ValueError, zipfile.BadZipFile, RuntimeError) as exc:
        raise HTTPException(422, str(exc)[:4096]) from None


def activate(root, command, body, *, rollback=False):
    if body.package_id != "legacy":
        directory = package_dir(root, body.package_id)
        try:
            compile_package(directory, command)
        except (OSError, ValueError) as exc:
            raise HTTPException(422, str(exc)[:4096]) from None
    with locked(root):
        saved = pointer(root)
        if saved["revision"] != body.expected_revision:
            raise HTTPException(409, "The active YARA package changed. Refresh before changing it.")
        if rollback and saved["previous"] != body.package_id:
            raise HTTPException(409, "The previous YARA package changed. Refresh before rollback.")
        target = None if body.package_id == "legacy" else body.package_id
        if saved["current"] != target:
            atomic_json(root / POINTER, dict(revision=uuid.uuid4().hex + uuid.uuid4().hex,
                        current=target, previous=saved["current"] or "legacy"))
    return state(root)


def active_package(root):
    identity = pointer(root)["current"]
    if identity is None:
        return None
    return package_dir(root, identity), info(root, identity)


META_VALUE = re.compile(r'([A-Za-z_]\w*)=("(?:\\.|[^"\\])*"|true|false|-?[0-9]+)')
MATCH_LINE = re.compile(r'^(\w+) \[((?:"(?:\\.|[^"\\])*"|[^\]"])*)\] ')


def scan(managed, command, sample, timeout):
    from app.models import EngineResultInput
    from app.services.findings import normalized_finding
    from app.services.sample_paths import resolve_sample_path
    directory, package = managed
    started = time.monotonic()
    compiled = compile_package(directory, command)
    output = command_output([command, "-C", "-m", str(compiled), str(resolve_sample_path(sample))], timeout=timeout)
    findings = []
    for line in output.splitlines():
        match = MATCH_LINE.match(line)
        if not match:
            # Do not silently ignore a console module line as detection evidence.
            if line.strip():
                raise ValueError("Unexpected YARA output. Review the package before scanning.")
            continue
        name, attributes = match.groups()
        metadata = {}
        for key, value in META_VALUE.findall(attributes):
            try:
                metadata[key] = json.loads(value)
            except ValueError:
                metadata[key] = value.strip('"')
        severity = str(metadata.get("severity", "medium")).lower()
        if severity not in {"info", "low", "medium", "high", "critical"}:
            severity = "medium"
        informational = severity == "info" or str(metadata.get("category", "")).lower() in {"packer", "hunting", "indicator", "metadata"}
        findings.append(normalized_finding(title=name, finding_type="yara_rule_match", source="YARA",
            severity=severity, confidence=85, category="indicator" if informational else "rule_match",
            action="observed" if informational else "matched", tags=["yara"],
            evidence={"rule": name, "description": str(metadata.get("description", "")), "package_id": package.id},
            vendor_details={"metadata": metadata, "source": package.source, "license": package.license}))
    detections = [item for item in findings if item["action"] == "matched"]
    order = ["info", "low", "medium", "high", "critical"]
    severity = max((item["severity"] for item in detections), key=order.index, default="info")
    return EngineResultInput(engine_name="YARA", engine_version="yara-cli", signature_version=package.id,
        status="completed", detected=bool(detections), signature=", ".join(item["title"] for item in detections) or None,
        severity=severity, confidence=85 if findings else 100, raw_output=output, error_message=None,
        duration_ms=max(1, int((time.monotonic() - started) * 1000)),
        details_json=json.dumps({"package": package.model_dump(), "informational_matches": len(findings) - len(detections)}),
        findings_json=json.dumps(findings))
