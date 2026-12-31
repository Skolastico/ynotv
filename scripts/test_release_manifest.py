"""Regression tests for the shared Windows and Android GitHub release feed."""

import base64
import hashlib
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path


spec = importlib.util.spec_from_file_location("manifest", Path(__file__).with_name("release-manifest.py"))
manifest = importlib.util.module_from_spec(spec)
spec.loader.exec_module(manifest)


class ReleaseManifestTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.addCleanup(setattr, manifest, "ROOT", manifest.ROOT)
        manifest.ROOT = root
        self.out = root / "dist"
        self.out.mkdir()
        self.config = root / "packages/app/src-tauri/tauri.conf.json"
        self.config.parent.mkdir(parents=True)
        self.config.write_text(json.dumps({
            "version": "1.2.3",
            "plugins": {"updater": {"endpoints": [manifest.RELEASES + "/latest/download/latest.json"]}},
        }))
        (root / "CHANGELOG.md").write_text("# Changes\n\n## v1.2.3\n\n- New release\n\n## v1.2.2\n\n- Older")
        self.installer = self.out / "ynoTV-1.2.3-windows-x64-setup.exe"
        self.installer.write_bytes(b"fixture")
        self.signature = self.installer.with_suffix(".exe.sig")
        self.signature.write_bytes(base64.b64encode(b"untrusted comment: fixture\n"))
        self.apk = self.out / "ynoTV-1.2.3-android-tv.apk"

    def add_android(self, version="1.2.3"):
        gradle = manifest.ROOT / "android-tv/app/build.gradle"
        gradle.parent.mkdir(parents=True)
        gradle.write_text(f"versionName '{version}'\nversionCode 23\n")
        self.apk.write_bytes(b"apk")

    def check_feed(self, files):
        path = self.out / "latest.json"
        feed = json.loads(path.read_bytes())
        self.assertEqual(feed["version"], "1.2.3")
        self.assertEqual(feed["notes"], "- New release")
        self.assertEqual(feed["platforms"], {
            "windows-x86_64": {
                "url": f"{manifest.RELEASES}/download/v1.2.3/{self.installer.name}",
                "signature": self.signature.read_text(),
            }
        })
        checksums = (self.out / "SHA256SUMS.txt").read_text().splitlines()
        self.assertEqual(checksums, [
            f"{hashlib.sha256(f.read_bytes()).hexdigest()}  {f.name}" for f in [*files, path]
        ])
        return feed

    def test_windows_only_without_android_checkout(self):
        manifest.main(self.out, windows_only=True)
        self.assertNotIn("android", self.check_feed([self.installer, self.signature]))

    def test_windows_only_refuses_stale_apk(self):
        (self.out / "old.apk").write_bytes(b"stale")
        with self.assertRaisesRegex(SystemExit, "APK"):
            manifest.main(self.out, windows_only=True)
        self.assertFalse((self.out / "latest.json").exists())

    def test_default_still_requires_matching_android_version(self):
        self.add_android("1.2.2")
        with self.assertRaisesRegex(SystemExit, "versions differ"):
            manifest.main(self.out)

    def test_combined(self):
        self.add_android()
        manifest.main(self.out)
        feed = self.check_feed([self.installer, self.signature, self.apk])
        self.assertEqual(feed["android"], {
            "versionCode": 23,
            "url": f"{manifest.RELEASES}/download/v1.2.3/{self.apk.name}",
            "sha256": hashlib.sha256(self.apk.read_bytes()).hexdigest(),
        })

    def test_missing_signature_stops_publication(self):
        self.signature.unlink()
        with self.assertRaisesRegex(SystemExit, "signature"):
            manifest.main(self.out, windows_only=True)


if __name__ == "__main__":
    unittest.main()
