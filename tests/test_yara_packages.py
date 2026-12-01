import base64
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch
import zipfile

from fastapi import HTTPException
from app.services import yara_packages as packages
from app.services.yara_packages import compile_package as real_compile_package
from app.engines import yara_engine


def archive(rule='rule test { meta: description="A test" condition: true }', name="test.yar", **overrides):
    source = rule.encode()
    manifest = dict(format=1, name="Test rules", version="1", source="https://example.test/rules",
                    license="MIT", entrypoints=[name], sha256={name: hashlib.sha256(source).hexdigest()})
    manifest.update(overrides)
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as bundle:
        bundle.writestr("package.json", json.dumps(manifest))
        bundle.writestr(name, source)
    return base64.b64encode(output.getvalue()).decode()


class YaraPackageTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.compile = self.enterContext(patch.object(packages, "compile_package", return_value=self.root / "compiled"))

    def test_validate_activate_rollback_and_stale_writes_keep_immutable_versions(self):
        (self.root / "local.yar").write_text("rule local { condition: false }")
        first = packages.upload(self.root, "yara", archive())
        self.assertIsNone(packages.state(self.root).current)
        state = packages.activate(self.root, "yara", packages.PackageChange(expected_revision="legacy", package_id=first.id))
        captured = packages.active_package(self.root)
        second = packages.upload(self.root, "yara", archive('rule second { condition: false }'))
        updated = packages.activate(self.root, "yara", packages.PackageChange(expected_revision=state.revision, package_id=second.id))
        self.assertEqual(captured[1].id, first.id)
        self.assertTrue(captured[0].is_dir())
        with self.assertRaises(HTTPException) as stale:
            packages.activate(self.root, "yara", packages.PackageChange(expected_revision=state.revision, package_id=first.id))
        self.assertEqual(stale.exception.status_code, 409)
        state = packages.activate(self.root, "yara", packages.PackageChange(expected_revision=updated.revision, package_id=first.id), rollback=True)
        self.assertEqual(state.current.id, first.id)
        self.assertEqual(yara_engine.list_rule_files(self.root), [self.root / "local.yar"])

    def test_initial_activation_can_restore_the_local_set(self):
        package = packages.upload(self.root, "yara", archive())
        state = packages.activate(self.root, "yara", packages.PackageChange(expected_revision="legacy", package_id=package.id))
        packages.activate(self.root, "yara", packages.PackageChange(expected_revision=state.revision, package_id="legacy"), rollback=True)
        self.assertIsNone(packages.active_package(self.root))

    def test_bad_paths_external_includes_and_checksum_tampering_never_compile(self):
        for content in [archive(name="../outside.yar"), archive('include "/etc/passwd"\nrule test { condition:true }'),
                        archive('include "../outside.yar"\nrule test { condition:true }'),
                        archive(sha256={"test.yar": "0" * 64})]:
            with self.assertRaises(HTTPException):
                packages.upload(self.root, "yara", content)
        self.compile.assert_not_called()
        self.assertIsNone(packages.state(self.root).current)

    def test_compile_failure_preserves_the_active_package(self):
        package = packages.upload(self.root, "yara", archive())
        state = packages.activate(self.root, "yara", packages.PackageChange(expected_revision="legacy", package_id=package.id))
        self.compile.side_effect = ValueError("invalid rule")
        with self.assertRaises(HTTPException):
            packages.upload(self.root, "yara", archive('rule invalid { condition: error }'))
        self.assertEqual(packages.state(self.root), state)

    def test_rule_metadata_and_informational_matches_have_different_detection_behavior(self):
        package = packages.upload(self.root, "yara", archive())
        managed = (self.root, package)
        sample = SimpleNamespace(storage_path="test", stored_filename="test")
        with patch.object(packages, "command_output", return_value='test [description="An indicator",author="Analyst",category="packer",severity="low"] test\n'):
            result = packages.scan(managed, "yara", sample, 30)
            self.assertFalse(result.detected)
            self.assertEqual(json.loads(result.findings_json)[0]["vendor_details"]["metadata"]["author"], "Analyst")
        with patch.object(packages, "command_output", return_value='test [description="EICAR test",severity="high"] test\n'):
            result = packages.scan(managed, "yara", sample, 30)
            self.assertTrue(result.detected)
            self.assertEqual(result.signature_version, package.id)
            self.assertEqual(result.severity, "high")
        with patch.object(packages, "command_output", return_value="unrecognized console message"):
            with self.assertRaises(ValueError):
                packages.scan(managed, "yara", sample, 30)

    def test_windows_numbered_binary_uses_its_matching_compiler(self):
        directory = self.root / "package"
        directory.mkdir()
        manifest = packages.Manifest(name="Test", version="1", source="Local", license="MIT",
                                     entrypoints=["test.yar"], sha256={"test.yar": "0" * 64})
        (directory / "package.json").write_text(manifest.model_dump_json())
        compiler = self.root / "yarac64.exe"
        compiler.touch()
        def run(args, **kwargs):
            if args[-1] == "--version":
                return "4.2.3"
            if args[0] == str(compiler):
                Path(args[-1]).write_bytes(b"locally compiled fixture")
            return ""
        with patch.object(packages.shutil, "which", return_value=str(self.root / "yara64.exe")), patch.object(packages, "command_output", side_effect=run):
            result = real_compile_package(directory, "yara64.exe")
            self.assertTrue(result.is_file())
