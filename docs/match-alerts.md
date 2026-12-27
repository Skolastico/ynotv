# Live game alerts

## Using alerts

On Windows, open **Sports** and select the bell on a game or in the game details. **Live Now → Following** lists the games selected on this device. Select a game in that list to remove it. You can also use its bell again.

Open **Sports calendar** on Android TV or **Sports** on phones and tablets. Select a game and choose **Follow game**. Return to the player. Open the match again and choose **Unfollow** to stop alerts.

The selection is local to the device and persists across app restarts. Sending a TV account does not send game selections. With the app open, the notice appears over the current stream for six seconds without taking focus. Android suspends alerts in picture-in-picture and stops checking scores when the activity stops. The Windows app uses an in-app notice, so it needs a visible window for you to see the alert. Neither app requires a system notification permission.

## What to expect

- Match alerts show both team crests alongside the score. Initials appear while an image loads or if it is unavailable. The score appears immediately. Events without two competitors use their title.
- The app starts checking shortly before the scheduled start, or immediately for a live game. With no selections the alert service has no timer and makes no requests.
- In play, the service checks the ESPN scoreboard about 15 seconds after the previous check completes. It groups games by league and the US Eastern date of kickoff. This can differ from the viewer's date after midnight.
- The first available score is a baseline. Subsequent changes can report goals, point changes, corrections, game start, breaks, period changes, resumption and the final result. Exact coverage depends on the competition. A final result takes precedence over a simultaneous score change.
- A score change represents the net difference between checks. Multiple plays may be combined or missed. The provider can be ahead of a delayed video stream. The app does not infer a player's name or a specific play from a score.
- A temporary network error keeps the previous score. Unfollowing drops pending alerts for that game. The app removes completed, cancelled and postponed matches and expires stale entries 24 hours after the scheduled start.

## Testing

From the repository root, with the project dependencies installed, run the focused desktop tests. Replace the sample path with a built UI directory when running the browser check. The browser check needs Playwright and a Chromium installation. Set `CHROME_PATH` when using a local Chrome executable.

```powershell
pnpm --dir packages/ui exec vitest run src/services/sports/__tests__/matchAlerts.test.ts
node scripts/bench-playback-ui.mjs --alerts packages/ui/dist
```

The browser check uses a simulated player, local test channels and a controlled scoreboard response. It selects a game, closes Sports, updates the score, verifies that no second stream was loaded, dismisses the notice and removes the selection.

The [Android TV test suite](../android-tv/README.md#build-and-verify) includes a loopback scoreboard, remote-control interaction and a check that a goal does not close the active player or take focus. The date tests cover a game after UTC midnight and the desktop suite also checks the daylight-saving transition.
