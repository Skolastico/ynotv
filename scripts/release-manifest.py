"""Build the shared updater manifest and checksums from verified release files."""

import base64
import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RELEASES = "https://github.com/Skolastico/ynotv/releases"


def digest(path):
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(chunk)
    return sha.hexdigest()


def main(folder):
    config = json.loads((ROOT / "packages/app/src-tauri/tauri.conf.json").read_bytes())
    version = config["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        sys.exit("A stable major.minor.patch version is required")
    if config["plugins"]["updater"]["endpoints"] != [f"{RELEASES}/latest/download/latest.json"]:
        sys.exit("Unexpected update feed")
    gradle = (ROOT / "android-tv/app/build.gradle").read_text(encoding="utf-8")
    if f"versionName '{version}'" not in gradle:
        sys.exit("Android and Windows versions differ")
    code = int(re.search(r"\bversionCode\s+(\d+)", gradle)[1])
    log = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    section = log.partition(f"\n## v{version}\n")[2].split("\n## ", 1)[0].strip()
    if not section or len(section) > 1024:
        sys.exit("Provide short notes for the current version in CHANGELOG.md")

    installer = folder / f"ynoTV-{version}-windows-x64-setup.exe"
    sig = installer.with_suffix(".exe.sig")
    apk = folder / f"ynoTV-{version}-android-tv.apk"
    if not installer.stat().st_size or not 0 < apk.stat().st_size <= 64 * 1024 * 1024:
        sys.exit("Missing installer or invalid APK size")
    signature = sig.read_text(encoding="ascii").strip()
    if not base64.b64decode(signature, validate=True).startswith(b"untrusted comment:"):
        sys.exit("Expected a base64-encoded Tauri signature")

    base = f"{RELEASES}/download/v{version}"
    feed = {
        "version": version,
        "pub_date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "notes": section,
        "platforms": {
            "windows-x86_64": {"url": f"{base}/{installer.name}", "signature": signature}
        },
        "android": {"versionCode": code, "sha256": digest(apk), "url": f"{base}/{apk.name}"},
    }
    manifest = folder / "latest.json"
    manifest.write_bytes((json.dumps(feed, indent=2) + "\n").encode())
    sums = "".join(f"{digest(p)}  {p.name}\n" for p in (installer, sig, apk, manifest))
    (folder / "SHA256SUMS.txt").write_bytes(sums.encode())


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python scripts/release-manifest.py RELEASE_DIRECTORY")
    main(Path(sys.argv[1]))
