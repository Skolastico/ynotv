# ynoTV for Windows

## Install and verify

1. Open the [latest release](https://github.com/Skolastico/ynotv/releases/latest) and download the Windows x64 installer ending in `-setup.exe`.
2. To check the download, open PowerShell in its folder and run the command below with your installer's filename. Compare the result with the line for the same file in `SHA256SUMS.txt` on that release. Stop if the values differ.
3. Run the installer and open **Settings → Sources** to add your playlist or account.

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath '.\ynoTV-2.9.1-windows-x64-setup.exe'
```

Windows may show **Unknown publisher** for 2.9.1 because the installer has no Authenticode signature. A matching checksum confirms that your file matches the release. It does not establish the publisher's identity. [Microsoft explains publisher verification and SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation).

Install this edition once to switch from the original project's updates. The app checks [Skolastico/ynotv](https://github.com/Skolastico/ynotv/releases/latest) on startup, asks before installing and verifies the Tauri update signature. The `.sig` and `latest.json` files are for the updater.

See [the changelog](../CHANGELOG.md) for recent updates and [the Windows 2.9.0 test report](windows-2.9.md) for earlier fixes.

## Watching TV

- Hover over a program for its description. A bookmark shows which programs are on your watchlist. Dismiss an automatic switch during its countdown to stay on the current channel.
- Click **DVR** in the player to record now. Click again to stop and save. Right-click for a timed recording or a custom title. A provider with a connection limit may require you to stop watching first.
- Use the clock in the title bar to stop playback after a delay or at a specific time. Choose **Play later** on a channel, movie or episode to start it instead. Keep the app open. Setting a new timer replaces the previous one.
- Open **View Layout** and choose a layout. Send channels to the numbered cells. Enter a name and click **Save** to reopen that grid from the same menu. Settings backups include named grids. Restore the matching sources before reopening them. The app resolves fresh stream links and leaves on-demand titles out of saved grids.
- **Settings → Startup** can remember the last channels and reopen them on launch. In a grid, expand one view and press **Esc** to return. In picture-in-picture, use the swap button even in fullscreen.
- A 4×4 grid can open 16 streams. Check your provider's connection limit and your PC's decoding capacity first. If HLS cannot play a stream in a secondary cell, the app can use MPV.
- [Follow a game](match-alerts.md) for score alerts or [pair an Android TV](../android-tv/README.md#receive-accounts-from-windows) to send accounts from your PC.
- Organize sources, edit guide entries and group duplicate channels for automatic fallback. The Windows app also supports VOD, local libraries, Stremio, Nuvio and Jellyfin.

## Rewinding live TV

The default Windows MPV player now limits rewind history on live HTTP streams ending in `.m3u8` or `.ts`. With a 256 MiB cache, it keeps about 256 MiB of past video and can still buffer ahead when you pause. The limit covers cached packets only. The decoder and the rest of the app use additional memory.

Higher bitrates fill the history faster. The seek bar shows the playable window as old video drops out. To keep more history, increase the size in **Settings → Cache**. To reuse spare forward capacity for extra history as in 2.9.0, add [`--demuxer-donate-buffer=yes`](https://mpv.io/manual/stable/#options-demuxer-donate-buffer) to your MPV parameters and restart the player.

Use **Up** and **Down** to follow the same channel order after closing **All Channels**. Alternate quality options grouped on one row count as one channel.

## Channels and radio

- Under **Settings → Sources**, add an M3U source. Leave the address blank and choose **Internet radio · IPRD** to fill in the [public station list](https://iprd-org.github.io/iprd/catalog/). Save and sync, then choose Internet radio in the guide. Individual stations may be offline or region restricted.
- A local M3U can include MPEG transport streams over RTP or UDP. Both `rtp://239.255.42.42:1234` and `rtp://@239.255.42.42:1234` keep their original address. Your network must carry multicast to this PC.
- Use **Failover Groups** to scan for channel variants, review the matches and group the ones you want. The optional settings for a single row, measured quality and hidden quality labels are independent. Pick a specific version on the channel row to override automatic selection.
- In the playlist editor or a custom group, use **Filter Words** to tidy display names. For example, `^US |` removes that prefix at the start of a name. The source stays unchanged.
- Under **Settings → Import / Export**, export **Favorites · M3U** for another player. **Keep the file private.** Direct links can contain account credentials. Portal entries that require a fresh session cannot be exported as permanent links.
- Under **Settings → DVR**, choose the output format for downloads. The app can remux into MKV or MP4 without re-encoding compatible streams. The provider must allow the download.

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
| Toggle deinterlacing in MPV | `D` |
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
| Transparent guide | `Z` |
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
├── .settings.dat        # Sources, shortcuts, and preferences
└── .windows-state.json    # Window size and position
```

### Database (SQLite)

```
%APPDATA%\com.ynotv.app\ynotv.db
```

The database stores channels, categories, EPG programs (7-day window), VOD movies and series, watchlist entries, reminders, DVR schedules and recordings, channel metadata, and source sync timestamps.

### Logs

Open **Settings → Debug** to inspect logs. On Windows the log folder is usually here.

```
%LOCALAPPDATA%\com.ynotv.app\logs\
```

### DVR Recordings

The recording directory is configurable in Settings > DVR. By default, recordings go to the following folder.

```
%USERPROFILE%\Videos\IPTV-Recordings\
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
