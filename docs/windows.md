# ynoTV for Windows

## Install and verify

1. Open the [latest release](https://github.com/Skolastico/ynotv/releases/latest) and download the Windows x64 installer ending in `-setup.exe`.
2. To check the download, open PowerShell in its folder and run the command below with your installer's filename. Compare the result with the line for the same file in `SHA256SUMS.txt` on that release. Stop if the values differ.
3. Run the installer and open **Settings → Sources** to add your playlist or account.

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath '.\ynoTV-2.8.1-windows-x64-setup.exe'
```

Windows may show **Unknown publisher** for 2.8.1 because the installer has no Authenticode signature. A matching checksum confirms that your file matches the release. It does not establish the publisher's identity. [Microsoft explains publisher verification and SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation).

Install this edition once to switch from the original project's updates. The app checks [Skolastico/ynotv](https://github.com/Skolastico/ynotv/releases/latest) on startup, asks before installing and verifies the Tauri update signature. The `.sig` and `latest.json` files are for the updater.

## Watching TV

- Open the guide to preview a channel, search listings, set reminders or schedule recordings. Use catch-up where your provider offers it.
- Use picture-in-picture or multiview to watch up to four streams. Your provider may limit simultaneous connections.
- [Follow a game](match-alerts.md) for score alerts or [pair an Android TV](../android-tv/README.md#receive-accounts-from-windows) to send accounts from your PC.
- Organize sources, edit guide entries and group duplicate channels for automatic fallback. The Windows app also supports VOD, local libraries, Stremio, Nuvio and Jellyfin.

## Keyboard Shortcuts

All shortcuts are fully customizable in Settings > Shortcuts.

### Playback

| Action | Default |
|---|---|
| Play / Pause | `Space` |
| Seek Forward | `Right Arrow` |
| Seek Backward | `Left Arrow` |
| Mute / Unmute | `M` |
| Select Subtitle (Modal) | `J` |
| Select Audio Track (Modal) | `A` |
| Toggle Fullscreen | `F` |
| Replay Last Stream | `Q` |

### Navigation

| Action | Default |
|---|---|
| Channel Up | `Up Arrow` |
| Channel Down | `Down Arrow` |

### Interface

| Action | Default |
|---|---|
| Toggle Live TV (Guide + Categories) | `L` |
| Toggle Guide | `G` |
| Toggle Categories | `C` |
| Toggle DVR | `R` |
| Toggle Sports | `U` |
| Toggle TV Calendar | `T` |
| Toggle Settings | `,` |
| Toggle Jellyfin | `K` |
| Show / Hide Stats | `I` |
| Focus Search | `S` |
| Toggle EPG View Layout | `E` |
| Close / Back | `Esc` |

### Layout

| Action | Default |
|---|---|
| Layout - Main View | `1` |
| Layout - Picture in Picture | `2` |
| Layout - Big + Bottom Bar | `3` |
| Layout - 2×2 Grid | `4` |

## Data & File Locations

### Configuration

```
%APPDATA%\com.ynotv.app\
├── settings.json          # Sources, shortcuts, and preferences
└── .windows-state.json    # Window size and position
```

### Database (SQLite)

```
%LOCALAPPDATA%\com.ynotv.app\app.db
```

The database stores channels, categories, EPG programs (7-day window), VOD movies and series, watchlist entries, reminders, DVR schedules and recordings, channel metadata, and source sync timestamps.

### Logs

Enable debug logging under **Settings > Debug** to write to the following file.

```
%APPDATA%\com.ynotv.app\logs\app.log
```

### DVR Recordings

The recording directory is configurable in Settings > DVR. By default, recordings go to the following folder.

```
%USERPROFILE%\Videos\ynoTV Recordings\
```

## Screenshots from the original Windows app

| EPG with preview | VOD |
| :-------------------------------------: | :--------------------------------------: |
| ![EPG with preview](https://i.ibb.co/207znsrw/ynotv-go-Ckngt-Ezr.png) | ![VOD](https://i.ibb.co/FbsQg842/e-R2b3jb.jpg) |
| Playlist Editor | EPG Editor |
| ![Playlist Editor](https://i.ibb.co/pjh43VPL/o-Mc7ec-E.png) | ![EPG Editor](https://i.ibb.co/m3jbML0/SPsv-GGe.png) |
| Watchlist Option with autoswitch | Stream view |
| ![Watchlist Option with autoswitch](https://i.ibb.co/LXKnnMc6/7Pz-ZPz0.png) | ![Stream view](https://i.ibb.co/0RX8SFMP/2wo-HM6m.jpg) |
| Sports View | Themes |
| ![Sports View](https://i.ibb.co/NdgQKsbW/Hr6wti-Y.png) | ![Themes](https://i.ibb.co/3bd2L7F/WDj-MMSh.png) |
| Multiview Menu | PiP View |
| ![Multiview Menu](https://i.imgur.com/KOXyWBs.jpeg) | ![PiP View](https://i.imgur.com/LxweTiN.jpeg) |
| Multiview 2x2 | DVR Page |
| ![Multiview 2x2](https://i.imgur.com/V2v5DCy.jpeg) | ![DVR Page](https://i.imgur.com/Pwojil9.png) |

## Build from source

Use Git for Windows with Git Bash, 7-Zip, PowerShell, Node.js 20.19+ or 22.12+, pnpm 9, stable Rust, Visual Studio 2022 C++ build tools, the Windows SDK and [WebView2](https://developer.microsoft.com/en-us/microsoft-edge/webview2/).

From Git Bash, with `7z` on your PATH, run the following commands.

```bash
git clone https://github.com/Skolastico/ynotv.git
cd ynotv
pnpm install --frozen-lockfile
bash scripts/download-mpv-tauri.sh
node packages/app/scripts/download-ffmpeg.js
pnpm setup:libmpv
pnpm dev
```

For a local test installer, run `pnpm tauri build --bundles nsis --no-sign`. The output is in `packages/app/src-tauri/target/release/bundle/nsis/` unless you set a custom Cargo target directory.

See the [release checklist](releasing.md) for public builds, [playback measurements](efficiency.md) for performance tests and [database recovery](recovery-build.md) for the optional recovery screen.
