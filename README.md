# <img src="packages/app/src-tauri/icons/64x64.png" width="36" height="36" alt=""> ynoTV · Skolastico edition

An open-source IPTV player for **Windows, Android TV, phones and tablets**. Send accounts from your PC, choose one on your Android device and follow live scores while watching another channel.

Bring your own M3U playlist, Xtream Codes account or Stalker portal (MAC address). No channels or subscriptions are included.

**[Latest Windows release](https://github.com/Skolastico/ynotv/releases/latest)** · [Android 2.8.0](https://github.com/Skolastico/ynotv/releases/tag/v2.8.0) · [Release notes](CHANGELOG.md)

| Device | File to download | Guide |
| --- | --- | --- |
| Windows x64 | [2.9.1 installer](https://github.com/Skolastico/ynotv/releases/download/v2.9.1/ynoTV-2.9.1-windows-x64-setup.exe) | [Install and verify](docs/windows.md) |
| Android TV, Google TV, phones and tablets (Android 6+) | [2.8.0 universal APK](https://github.com/Skolastico/ynotv/releases/download/v2.8.0/ynoTV-2.8.0-android-tv.apk) | [Install on Android](android-tv/README.md#install-and-try-it) |

**2.9.1 is a Windows update.** Android stays on 2.8.0. Install over your existing version to keep your accounts and favorites.

## What Skolastico added

This fork builds on [tbeezy’s ynoTV 2.5.7](https://github.com/tbeezy/ynotv/tree/6ebb41cb755fc1ecfd47fe4ef54369469429e8c8). The original Windows app already had live scores, a score overlay and casting.

- **[Native Android app](android-tv/README.md)** — Watch with the PC switched off. Browse favorites, recent channels and the guide. Pick a game in Sports to find a channel in your library.
- **[Controls for each screen](android-tv/README.md#touch-controls)** — Navigate by remote on a TV, tap to play on a phone or browse side by side on a tablet. Swipe for brightness and volume, or switch to picture-in-picture on supported devices.
- **[PC-to-Android account transfer](android-tv/README.md#receive-accounts-from-windows)** — Windows finds TVs, phones and tablets on your network. Choose a device and confirm five matching digits on both screens. Choose **Send now** or **Automatic** for each Xtream, Stalker or online M3U source. Android saves it without switching away from what’s playing.
- **[Alerts for individual games](docs/match-alerts.md)** — Select the bell in **Sports** on Windows or **Follow game** on Android. See goals, points and the final score over another stream, with team badges when available. Coverage depends on the competition.
- **[Saved grids and playback controls](docs/windows.md#watching-tv)** — Reopen up to 16 live channels in one click, swap the small and large views in fullscreen, record until you stop or set a playback timer.
- **[Channels and radio](docs/windows.md#channels-and-radio)** — Pick a quality from one channel row, import RTP multicast, browse internet radio or export favorites as M3U.
- **Windows navigation** — The main menu adapts to narrow windows. Settings use grouped tabs, and the release dialog shows three highlights with the full history available in **About**.
- **Startup, search and channel switching** — Windows loads screens on demand, searches large guides in batches and keeps your latest channel choice when requests finish out of order.
- **Playback and memory** — Both apps skip redraws for hidden controls. Windows [keeps rewind history within its own limit](docs/windows.md#rewinding-live-tv) and leaves space for buffering. Android uses a smaller buffer on low-memory devices.

Install this edition once on each device. Both apps check **Skolastico/ynotv** for updates and ask before installing.

| Windows · Following a game | Android TV · Channel guide |
| :---: | :---: |
| ![Windows Sports view with the bell enabled for Boston at Chicago](docs/screenshots/windows-sports.png) | ![Android TV channel list with favorites and current and next programs](docs/screenshots/android-tv-guide.png) |

<details>
<summary><strong>Phone and tablet screenshots</strong></summary>

| Phone · Live scores | Tablet · Channel guide |
| :---: | :---: |
| <img src="docs/screenshots/android-phone-sports.png" width="210" alt="Phone sports calendar with six matches and a live score"> | <img src="docs/screenshots/android-tablet-guide.png" width="670" alt="Tablet showing groups, channels and program details side by side"> |

</details>

*Screenshots use demo data.* [More Windows screenshots](docs/windows.md#screenshots-from-the-original-windows-app)

## Windows features from the original ynoTV

| Feature | What you can do |
| --- | --- |
| **Live TV and guide** | Preview channels in the program grid, search across multiple guides, rewind with timeshift and watch catch-up where supported. |
| **Multiview and playback** | Watch four streams in a 2×2 grid, use picture-in-picture, cast to a TV or choose embedded mpv, a pop-out window or an external player. |
| **Recording and reminders** | Record live TV, schedule DVR recordings and switch to a show when it starts using the watchlist and TV calendar. |
| **Sports** | Check live scores and stats, link teams to channels and set backup streams. |
| **Playlists and reliability** | Combine sources, edit groups, logos and guide mappings, export M3U playlists, check stream health and switch to a backup when a channel stalls. |
| **Movies and series** | Browse VOD and local libraries, resume playback and find subtitles with OpenSubtitles or SubSource. |
| **Integrations** | Connect Stremio, Nuvio or Jellyfin, track viewing with Trakt or Simkl, and share playback status on Discord. |
| **Controls and appearance** | Customize keyboard shortcuts, use a gamepad or phone remote, and choose from 24 languages and 40+ themes. |

The Android app focuses on live TV and sports. DVR, multiview and the VOD library are Windows features.

<details>
<summary><strong>Performance measurements</strong> · Search, channel switching and memory</summary>

These tests compare successive development builds. Each row has its own baseline.

| Test | Earlier build | After the change |
| --- | ---: | ---: |
| [Windows search](docs/performance-windows.md) across 7,500 channels and 7,500 programs | 7.91 s | 1.55 s |
| [Local Full HD MPEG-TS channel switch](docs/tv-link.md) with timeshift on | 857 ms | 605 ms |
| [Public HLS switch](docs/tv-link.md) between Full HD and 4K | 507 ms | 521.5 ms |
| [4K player RAM](docs/efficiency.md) with a full buffer, Performance profile and timeshift off | 251.0 MiB | 233.3 MiB |

Local channel switching improved, while the public HLS test was slightly slower. Results vary with hardware, stream format and provider. The linked test reports are in Portuguese.

</details>

[Windows guide](docs/windows.md) · [Android guide](android-tv/README.md) · [Credits](docs/credits.md) · [AGPL-3.0](LICENSE)
