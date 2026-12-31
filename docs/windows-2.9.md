# Windows 2.9.0

See the [Windows guide](windows.md#watching-tv) for controls and setup. The numbers below link to reports in the original ynoTV project. They describe the scope of changes in the Skolastico edition.

| Area | Reports | Changes |
| --- | --- | --- |
| Large playlists | [#260](https://github.com/tbeezy/ynotv/issues/260), [#268](https://github.com/tbeezy/ynotv/issues/268), [#265](https://github.com/tbeezy/ynotv/issues/265) | Native sync writes an entire catalog in one transaction. Cleanup no longer builds a long list of SQL parameters. The UI avoids copying the full catalog back from SQLite. This addresses a reproducible source of freezes. The original crash reports and Windows installation error could have other causes. |
| Local IPTV | [#291](https://github.com/tbeezy/ynotv/issues/291), [#246](https://github.com/tbeezy/ynotv/issues/246) | M3U accepts RTP with or without `@`, UDP and RTSP. MPV receives the original addresses. Relative entries use the playlist's final URL. Local sources retain their original extension and the normal MPV detection window. |
| Radio | [#241](https://github.com/tbeezy/ynotv/issues/241) | Add the public IPRD directory as an optional M3U source. Browse audio stations by genre or use the radio filter. |
| Channel lists | [#289](https://github.com/tbeezy/ynotv/issues/289), [#279](https://github.com/tbeezy/ynotv/issues/279), [#258](https://github.com/tbeezy/ynotv/issues/258) | Filter display names by group, move custom groups and find channels even when their category is missing. Search also includes individual channels and aliases. |
| Channel quality | [#285](https://github.com/tbeezy/ynotv/issues/285), [#284](https://github.com/tbeezy/ynotv/issues/284) | Review automatic channel matches, combine variants into one row and choose a quality or prefer the best measured resolution and bitrate. You can also hide quality labels. |
| Favorites | [#259](https://github.com/tbeezy/ynotv/issues/259) | Export playable favorites as M3U. Treat the file as private because URLs can include credentials. Session-only portal links are skipped. |
| Multiview | [#269](https://github.com/tbeezy/ynotv/issues/269), [#257](https://github.com/tbeezy/ynotv/issues/257), [#276](https://github.com/tbeezy/ynotv/issues/276) | Save grids, restore the last session and use 3×3 or 4×4 layouts. Swap in fullscreen PiP, keep the grid under the transparent guide, expand a single view or send on-demand video to a cell. Secondary HLS players use the Windows network bridge with MPV fallback. |
| MPV | [#283](https://github.com/tbeezy/ynotv/issues/283), [#292](https://github.com/tbeezy/ynotv/issues/292), [#275](https://github.com/tbeezy/ynotv/issues/275) | For direct live HTTP MPEG-TS with timeshift and recovery enabled, brief disconnects can reconnect without reloading the player. A full reload still clears rewind history. Maximized pop-outs use the Windows work area. Press `D` to toggle deinterlacing. |
| Recording | [#282](https://github.com/tbeezy/ynotv/issues/282) | Click once to record until stopped. Right-click for timed options. A scheduler and a simultaneous click cannot claim the same recording twice. |
| Downloads | [#266](https://github.com/tbeezy/ynotv/issues/266), [#264](https://github.com/tbeezy/ynotv/issues/264) | Check the actual container and remux when required. Try FFmpeg for HLS downloads, preserve the provider's user agent and report rejected requests. Providers can still restrict access. |
| Guide and timers | [#271](https://github.com/tbeezy/ynotv/issues/271), [#267](https://github.com/tbeezy/ynotv/issues/267), [#254](https://github.com/tbeezy/ynotv/issues/254) | Find watchlist markers and program descriptions in the guide. Dismissing an automatic switch during the countdown cancels it. Set a timer to stop playback or open a channel, movie or episode. |
| Sports | [#294](https://github.com/tbeezy/ynotv/issues/294), [#287](https://github.com/tbeezy/ynotv/issues/287) | Request fixtures one day at a time and finish loading when a day fails. Added men's and women's college volleyball. |
| Movies and series | [#297](https://github.com/tbeezy/ynotv/issues/297), [#295](https://github.com/tbeezy/ynotv/issues/295), [#273](https://github.com/tbeezy/ynotv/issues/273), [#281](https://github.com/tbeezy/ynotv/issues/281) | Avoid repeated history entries, end repeating film-set pages and match actor credits by ID or original title across languages. Stremio has optional 16:9 art and 75–150% catalog sizing. |

## What we tested

- Loaded 34,000 generated channels and tested cleanup with 36,000 identifiers. Imported a snapshot of the [IPRD directory](https://iprd-org.github.io/iprd/catalog/) containing 24,960 stations. This checks catalog handling. Individual station availability varies.
- Played locally generated MPEG-TS over RTP and UDP, including multicast restricted to the test PC. Checked a short disconnection and a seek across it. The original NAS and provider configurations were unavailable.
- Ran one MPV player and 15 HLS views in WebView2 with 320 × 240 test video. Checked layout changes, restore, swapping, rapid replacement, MPV fallback and cleanup. Higher resolutions and live providers have different hardware, bandwidth and connection limits.
- Recorded live TS and HLS until manually stopped, then decoded the saved files. Tested MKV and MP4 conversion, partial transfers, failed requests and cancellation with local media.

### Playlist import on Windows

We compared the native M3U importers with the same 34,000 channels in 100 groups, served over loopback to an in-memory SQLite database. Each version ran eight times in separate processes, with the versions alternating in pairs. These medians cover the importer alone. Playback and the Windows interface were outside the test.

| Measurement | 2.8.1 | 2.9.0 |
| --- | ---: | ---: |
| Peak working set | 85.4 MiB | 60.3 MiB |
| Data returned to the interface | 681,895 bytes | 158 bytes |
| Import time | 416 ms | 422 ms |

Peak memory fell by 29% while import time changed by 6 ms. In a separate upgrade test, re-syncing the 2.8.1 database with 2.9.0 kept all 34,000 channel IDs, a favorite, its custom name and disabled state, and the group settings. An empty playlist and an HTTP 503 left the previous catalog intact.
