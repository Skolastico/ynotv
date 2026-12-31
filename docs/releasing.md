# Publishing ynoTV for Windows and Android

Both apps check [latest.json](https://github.com/Skolastico/ynotv/releases/latest/download/latest.json) on the latest stable GitHub release. This fork skips the inherited publishing job to keep control of the shared feed. Update the download links in the README and the three localized highlights under `updates` for each release.

## Windows only

1. Update the version in the Tauri configuration, Cargo manifest and lockfile. Add the Windows notes to `CHANGELOG.md` and leave Android's version and code unchanged.
2. Build and verify the Windows installer and its signature as described below. Put just the installer and its `.exe.sig` file in a clean release directory. Run `python scripts/release-manifest.py --windows-only <directory>`.
3. Keep the previous Android download linked from the release notes and README. Older Android clients require the APK, URL and top-level version to agree. They skip manifests without an `android` entry. While this release is latest, older devices can install the previous APK manually.
4. Upload the installer, signature, `latest.json` and `SHA256SUMS.txt` to a draft at the tested commit. Check the four hashes before publishing as latest. Verify the public feed, installer and signature using the last Windows version’s update configuration.

## Windows and Android together

1. Use the same stable version in Tauri, Cargo and Android. Increment Android’s `versionCode` and add a short `## vX.Y.Z` section to `CHANGELOG.md`. Commit, test and build from the same revision.
2. Build the Windows x64 NSIS installer with the Tauri updater signing key matching the public key in `tauri.conf.json`. Provide `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` through the build environment. Verify the detached signature against the configured public key. Windows Authenticode signing is separate.
3. Build the optimized [universal Android APK](../android-tv/README.md#build-and-verify) with the original TV keystore. Compare the SHA-256 certificate fingerprint from `apksigner verify --print-certs` with the previous release and check the package and version using `aapt dump badging`. A freshly generated development keystore will break upgrades. Keep private keys and backups outside the repository and release assets.
4. Put the verified packages in an empty directory as `ynoTV-X.Y.Z-windows-x64-setup.exe`, `ynoTV-X.Y.Z-windows-x64-setup.exe.sig` and `ynoTV-X.Y.Z-android-tv.apk`. Keep the legacy APK name for the 2.6.0 TV updater. Run `python scripts/release-manifest.py <directory>` from the repository root. This produces `latest.json` and `SHA256SUMS.txt` from the files. It does not verify signatures.
5. Create a draft release for tag `vX.Y.Z` at the tested commit, upload those five assets and compare their hashes with the local files. Publish as the latest stable release. Fetch the public feed and check both download URLs, signatures and hashes. Do not edit an existing release to ship a new binary.
