import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WatchlistItem } from '../../db';
import { nextWatchlistActions, startWatchlistCountdown } from '../watchlistSchedule';

const item = {
  id: 8, start_time: 100_000, end_time: 200_000, autoswitch_enabled: true,
  autoswitch_seconds_before: 15, reminder_enabled: true, reminder_minutes: 0,
} as WatchlistItem;

describe('watchlist countdown', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('warns ahead of the desired switch and does not issue a conflicting reminder', () => {
    expect(nextWatchlistActions([item], 0)).toEqual({ notices: [], next: 75_000 });
    expect(nextWatchlistActions([item], 75_000).notices).toMatchObject([{ type: 'autoswitch', deadline: 85_000 }]);
    expect(nextWatchlistActions([item], 100_000).notices).toHaveLength(1);
    expect(nextWatchlistActions([{ ...item, autoswitch_triggered: true }], 100_000).notices).toEqual([]);
    expect(nextWatchlistActions([item], 200_001).notices).toEqual([]);
  });

  it('allows a full countdown on late startup and earlier reminders stay separate', () => {
    expect(nextWatchlistActions([item], 100_001).notices[0].deadline).toBe(110_001);
    expect(nextWatchlistActions([{ ...item, reminder_minutes: 1 }], 40_000).notices[0].type).toBe('reminder');
  });

  it('cancels even just before the deadline, or fires only once on expiry', () => {
    vi.useFakeTimers();
    const switchChannel = vi.fn();
    const cancel = startWatchlistCountdown(Date.now() + 10_000, switchChannel);
    vi.advanceTimersByTime(9999);
    cancel();
    vi.advanceTimersByTime(20_000);
    expect(switchChannel).not.toHaveBeenCalled();
    startWatchlistCountdown(Date.now() + 10_000, switchChannel);
    vi.advanceTimersByTime(9999);
    expect(switchChannel).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20_000);
    expect(switchChannel).toHaveBeenCalledTimes(1);
  });
});
