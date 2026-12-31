import type { WatchlistItem } from '../db';
import type { WatchlistNotificationItem } from '../components/WatchlistNotification';

export const COUNTDOWN_MS = 10_000;

export function nextWatchlistActions(items: WatchlistItem[], now: number) {
  const notices: WatchlistNotificationItem[] = [];
  let next = Infinity;
  for (const item of items) {
    if (item.id == null || item.end_time <= now) continue;
    const start = item.start_time;
    const tune = start - (item.autoswitch_seconds_before ?? 0) * 1000;
    const reminder = start - item.reminder_minutes * 60_000;
    const auto = item.autoswitch_enabled && !item.autoswitch_triggered && now < start + 60_000;
    const notify = item.reminder_enabled && !item.reminder_shown && now < start + 30_000;
    const base = {
      watchlistId: item.id, programTitle: item.program_title, channelName: item.channel_name,
      channelId: item.channel_id, sourceId: item.source_id, startTime: start,
    };
    next = Math.min(next, item.end_time + 1);
    // Start the warning before the configured switch time. On a late startup
    // still give the user a full countdown in which to cancel.
    if (auto) {
      if (now < tune - COUNTDOWN_MS) next = Math.min(next, tune - COUNTDOWN_MS);
      else notices.push({ ...base, id: item.id * 2 + 1, type: 'autoswitch',
        deadline: tune > now + 1000 ? tune : now + COUNTDOWN_MS });
    }
    // An overlapping reminder would put two contradictory actions on screen.
    if (notify && !(item.autoswitch_enabled && reminder >= tune - COUNTDOWN_MS)) {
      if (now < reminder) next = Math.min(next, reminder);
      else notices.push({ ...base, id: item.id * 2, type: 'reminder', deadline: now + COUNTDOWN_MS });
    }
  }
  return { notices, next };
}

export function startWatchlistCountdown(deadline: number, onTimeout: () => void) {
  let settled = false;
  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    onTimeout();
  }, Math.max(0, deadline - Date.now()));
  return () => {
    settled = true;
    clearTimeout(timer);
  };
}
