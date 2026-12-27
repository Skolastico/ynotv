# ynoTV for Android TV, phones and tablets

One APK runs on Android TV, Google TV, Android phones and tablets with Android 6.0 or later. The filename still ends in `-android-tv.apk` so earlier TV installations can find the update. The interface and player controls open in English, regardless of the device language. Program titles, channel names and sports data retain the wording supplied by their providers.

The Android project is based on [ynoTV 2.5.7 for Windows](https://github.com/tbeezy/ynotv/tree/6ebb41cb755fc1ecfd47fe4ef54369469429e8c8). It uses the project icon and follows the desktop Stalker and sports adapters. It builds independently of Tauri. See the accompanying AGPL-3.0 license.

## Install and try it

1. Download the APK from [Skolastico/ynotv](https://github.com/Skolastico/ynotv/releases/latest) and open it on the device. If a file manager needs permission to install this app, grant it for the installation and then turn it off. With an authorized ADB connection you can use `adb install -r ynoTV-2.7.0-android-tv.apk` for version 2.7.0.
2. If you have a previous release signed with the same key, install this update over it. The package name, signing certificate and encrypted playlist format are compatible. Uninstalling clears your saved data.
3. Choose **Test video** to check playback without a subscription. The bundled original H.264 test signal loops every eight seconds without audio. Press **Back** to return.
4. Choose **Sports calendar** on TV or **Sports** on a phone or tablet to see events without adding a source, or choose **Add source** to load your own live channels.

To receive scores over another stream, open the sports calendar, select a live or upcoming match, then choose **Follow game**. The match shows **Following** in the calendar. Open it again and choose **Unfollow** to stop. Alerts appear for six seconds without moving focus. The app remembers your selections on this device and checks the scoreboard while the app is open. Multiple plays can be combined into one score update. No notification permission is required. Alerts are hidden while the video is in picture-in-picture.

From 2.6.0, the app checks this fork for updates on startup and every six hours while open. When a new APK is available, choose **Update** on the home screen. If Android asks for permission, allow ynoTV as an installation source and choose **Update** again. The app checks the download, package name, version and signing certificate before opening the Android installer.

No subscriptions, TV channels or credentials are included. Use sources you have permission to access.

## Touch controls

- **Phone** · Tap the heading above the channels to select a group. Tap a channel to play, hold it for program details or tap the star to save it. Full-screen playback requests landscape and restores your previous orientation on exit.
- **Tablet** · Groups and channels appear together when the window is wide enough. On wider screens select a channel to see program details, then tap **Watch channel**. Rotate or resize the window to change the number of columns.
- **Player** · Tap to show controls. Swipe vertically on the left to adjust brightness in the player or on the right to adjust player volume. Tap the picture-in-picture button for a floating window on supported devices running Android 8 or later.
- **Sports** · Tap the league heading on a narrow screen or select a league from the side panel on a larger screen. Tap the date to open the calendar.

## Receive accounts from Windows

1. Update both apps to 2.8 or later. Open ynoTV on Android and Windows on the same private Wi-Fi or Ethernet network. Existing pairings still work.
2. On Windows, open **Settings → Sources → Android** and choose **Pair** beside your TV, phone or tablet. If the five digits match, select **Digits match** on both screens within 60 seconds. Decline unexpected requests or mismatches. Add Xtream, Stalker (MAC) or online M3U accounts under **Sources**.
3. Choose **Send now** for a single transfer. **Automatic** sends the current account and subsequent edits. It is off by default for each source. Pending changes retry about every 25 seconds while the Windows app runs. A manual send is never queued.
4. On Android, open **Accounts from PC**, select an account and choose **Use account**. Receiving an update never opens a provider connection or switches playback. Select the same account again to apply its latest credentials. Each account keeps its own channels, favourites and recent history. **Return to local library** reopens the original local library.
5. The Android device can receive from one paired PC while the app is in the foreground. Windows looks for a changed address automatically. If discovery is blocked, find **Android IP address** under **Add source** or **My source → Accounts from PC** and select **Enter IP manually** on Windows. To pair a different computer, use **Disconnect PC** on Android and **Forget device** on Windows. To delete a saved account, disable Automatic on the PC first and remove it in **Accounts from PC** on Android.

The encrypted transfer uses TCP port 49827 on a private IPv4 network. While ynoTV is in the foreground, Android announces the device type, model and address via DNS-SD (`_ynotv._tcp`). Your accounts and the comparison digits are never part of that announcement. Windows protects its pairing key with DPAPI. Android protects account data with its Android Keystore key. Only the main source credentials, name, identifier, provider URL and primary guide URL are transferred. Backup credentials, local files, cookies and viewing history stay on the PC. The app can store up to 64 received accounts.

## Connect a Stalker or Ministra portal

1. Open **Add source → Stalker portal · MAC address**. With an existing source, use **My source → Replace source**.
2. Enter your provider's full portal URL, including the port if required. The client recognizes a base address, `/c/`, `/c/index.html`, `/stalker_portal/c/`, `/portal.php` and `/stalker_portal/server/load.php`. An address without a scheme uses HTTPS. For an HTTP-only server, include `http://` explicitly. Use the final provider address when a portal redirects to a different host.
3. Enter the MAC registered with your provider. You can enter twelve hexadecimal digits without typing punctuation on a TV keyboard. Colon, hyphen and dotted notation also work. The app normalizes the identifier and leaves the device’s network adapter unchanged.
4. Leave **XMLTV or XMLTV.gz URL** empty for the portal's built-in TV guide. Set that field to override the guide if your provider gives you a separate XMLTV feed with matching channel identifiers.
5. Choose **Connect**. The app establishes a session, loads channel groups and live channels, and requests the guide in the background. Temporary stream links are requested when you tune in. Use **My source → Edit portal and MAC** to correct your details.

An access denial can mean the MAC or subscription is incorrect, the provider has reached its connection limit, or it requires its own app or provisioned device. Ask the provider to verify your registration. This preview supports single-account MAC-based live TV with the standard Stalker/Ministra HTTP endpoints. Providers requiring a separate interactive login, device certificates, proprietary extensions or DRM may be incompatible. No additional device credentials are generated for a different account.

## Other sources and storage

- **M3U / M3U8 playlist** accepts a UTF-8 playlist URL or HLS manifest. A separate XMLTV or XMLTV.gz guide is optional.
- **Xtream Codes** uses a server URL with scheme and optional port, a username and a password. It requests `get.php` with `m3u_plus` and TS output, and `xmltv.php` for the guide.
- **My source** offers manual refresh, guide settings, source replacement and removal. One source is active at a time. Replacing it clears its favorites and viewing history after the new import succeeds. A failed import keeps the previous source.
- On startup the app loads the local library and refreshes the guide. It stores the source, credentials, registered MAC and channel commands in a private encrypted file using AES-GCM with an Android Keystore key. Stalker session tokens and dynamically resolved links stay in memory. Favorites and the 30 most recent channels use identifiers derived from channel URLs or portal IDs. Removing the source clears this library and history. Sports preferences are separate.
- Prefer HTTPS. Plain HTTP is supported for providers and local servers that require it. Anything sent over HTTP can be read in transit. Input passes through the device’s keyboard. Portal credentials are scoped to the portal origin and are withheld from other streaming hosts and the sports service.

## Sports calendar

Select the date to open a month, move across the days using the arrows, or jump to **Yesterday**, **Today** or **Tomorrow**. The remote also lets you select a league from the left column. **Edit** changes the leagues included in **My leagues**. The six defaults are Primeira Liga, Premier League, Champions League, La Liga, NBA and Formula 1.

The calendar uses the public ESPN scoreboard service and the 41 competition identifiers from the desktop app. ESPN controls event, score and broadcaster availability. Individual competitions may be seasonal, delayed, incomplete or unavailable. All times use the device’s time zone. The app filters overlapping daily responses, caches recent results and refreshes today's view about once a minute while visible. Use **Refresh** to retry a failed request.

Select an event and choose **Find channel**. Suggestions prioritize matches in the loaded guide at the scheduled start, followed by local channels with matching broadcaster names. When there is no match, channel search opens. Broadcast rights and names vary by region. The calendar supplies event information and does not provide video streams.

## Remote controls

| Key | Library | Playback |
| --- | --- | --- |
| Up and down | Select a row. Up from the top reaches the toolbar. | Change channels when controls are hidden |
| Left and right | Move between groups, channels and details | Move through player controls |
| OK | Confirm a group or open a channel | Show controls or retry a failed stream |
| Hold OK | Add or remove a favorite | Use player controls |
| CH+ and CH− | — | Change channels in the current selection |
| Info | — | Show the current program or group |
| Back | Return to the calendar from event results, exit search or return to all channels | Dismiss controls, then return to the library |

Search matches channel and group names without case or accent sensitivity. The favorite button in the details panel provides an alternative to holding OK.

## Scope and limits

- Up to 50,000 channels. M3U imports are limited to 32 MiB and 16 million characters. Media3 supports HLS, DASH and progressive streams including TS. Actual playback depends on the device’s decoders and the provider's stream format. HLS URLs without a file extension may require `output=m3u8`.
- The guide shows current and next programs over a 12-hour window, capped at 65,536 programs. XMLTV matching uses the exact channel identifier. Native portal guides use the provider's channel ID. Guide failures leave channels available.
- The scope is live TV and sports scheduling. VOD and series, recording, catch-up, full multi-channel EPG grids, multiple simultaneous sources and multiview are outside this preview.

## Build and verify

Use JDK 21, Android SDK Platform 36 and Build Tools 35.0.0. Open this directory in Android Studio or configure `ANDROID_HOME` and run the following in PowerShell from `android-tv`.

```powershell
.\gradlew.bat :app:testDebugUnitTest :app:lintDebug :app:assemblePreview --no-watch-fs --max-workers=3
```

The Gradle wrapper uses 8.14.3. The first build needs internet access to obtain dependencies. The R8-optimized APK appears in `app/build/outputs/apk/preview/app-preview.apk`. The preview uses a local development signing key. A rebuild with a different key cannot update the supplied APK. No private signing keys are distributed.

Tests use synthetic data, loopback HTTP servers and an ephemeral AES key. They exercise MAC validation, portal session renewal, direct and dynamic links, cookie scoping on redirects, playlist compatibility, encrypted storage, guide mapping, sports dates, daylight saving time, caching, failed requests, favorites and D-pad navigation. Robolectric renders TV, phone and tablet screenshots into `app/build/screens`. A mock portal cannot establish compatibility with every subscription.

### Checks on your own TV

1. Test local video, then use an authorized source to check live playback, the current program and channel switching.
2. Save a favorite and relaunch. Check that the library reopens, then change the portal or playlist only if necessary.
3. Compare a sports event with local time. Verify that **Find channel** returns useful suggestions for your own channel names.
4. For performance measurements, compare first-frame time and dropped frames over repeated channel changes on the same connection. `adb shell am start -W -n pt.ynotv.tv/.MainActivity` measures activity startup. Measure library loading separately.
