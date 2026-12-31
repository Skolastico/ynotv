import { afterEach, describe, expect, it, vi } from 'vitest';
import { armTimer, timerDeadline, usePlaybackTimer, type PlaybackAlarm } from '../playbackTimerStore';

describe('session playback timer', () => {
  afterEach(() => {
    usePlaybackTimer.getState().set(null);
    vi.useRealTimers();
  });
  it('uses the next local time, including midnight, and rejects invalid durations', () => {
    const now = new Date(2026, 11, 31, 23, 58, 45).getTime();
    expect(timerDeadline(now, 'clock', '00:02')).toBe(new Date(2027, 0, 1, 0, 2).getTime());
    expect(timerDeadline(now, 'clock', '23:59')).toBe(new Date(2026, 11, 31, 23, 59).getTime());
    expect(timerDeadline(now, 'clock', '25:02')).toBeNull();
    expect(timerDeadline(now, 'duration', '15')).toBe(now + 900_000);
    for (const v of ['', 'NaN', '-1', '0', '1441', '0.5']) expect(timerDeadline(now, 'duration', v)).toBeNull();
  });
  it('fires only once and ignores canceled and replaced alarms', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const alarm: PlaybackAlarm = { at: Date.now() + 90_000, target: { kind: 'stop' } };
    const store = usePlaybackTimer.getState();
    store.set(alarm);
    const old = armTimer(alarm, fn);
    store.set(null);
    vi.advanceTimersByTime(95_000);
    expect(fn).not.toHaveBeenCalled();
    old.cancel();
    const next = { ...alarm, at: Date.now() + 1_000 };
    store.set(next);
    const handle = armTimer(next, fn);
    vi.advanceTimersByTime(1000);
    handle.check();
    expect(fn).toHaveBeenCalledExactlyOnceWith({ kind: 'stop' });
    expect(usePlaybackTimer.getState().alarm).toBeNull();
    handle.cancel();
  });
  it('does not start a programme hours after a missed deadline', () => {
    const fn = vi.fn();
    const late: PlaybackAlarm = {
      at: Date.now() - 3_600_000, target: { kind: 'channel', sourceId: 's', id: '1', name: 'Channel' },
    };
    usePlaybackTimer.getState().set(late);
    armTimer(late, fn).cancel();
    expect(fn).not.toHaveBeenCalled();
  });
});
