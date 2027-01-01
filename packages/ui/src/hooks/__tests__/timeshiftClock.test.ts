import { describe, expect, it, vi } from 'vitest';
import { createTimeshiftClock } from '../useTimeshift';

const frame = { cacheStart: 10, timePos: 73, cacheEnd: 110, cachedDuration: 100, behindLive: 37 };

describe('timeshift clock', () => {
  it('keeps the newest sample while the controls are hidden', () => {
    const clock = createTimeshiftClock();
    expect(clock.available()).toBe(false);
    const notify = vi.fn();
    const unsubscribe = clock.subscribe(notify);
    clock.publish(frame);
    unsubscribe();
    const next = { ...frame, timePos: 74, behindLive: 36 };
    clock.publish(next);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(clock.available()).toBe(true);
    expect(clock.read()).toBe(next);
  });

  it('keeps keyboard and remote seeks inside a moving rewind window', () => {
    const clock = createTimeshiftClock();
    expect(clock.seekTarget(5)).toBe(5);
    clock.publish(frame);
    expect(clock.seekTarget(5)).toBe(10);
    expect(clock.seekTarget(70)).toBe(70);
    expect(clock.seekTarget(115)).toBe(109);
    clock.publish({ ...frame, cacheStart: 55, cachedDuration: 55 });
    expect(clock.seekTarget(18)).toBe(55);
    clock.publish(null);
    expect(clock.seekTarget(4)).toBe(4);
  });

  it('ignores repeated or incomplete packets and resets on replacement', () => {
    const clock = createTimeshiftClock();
    const notify = vi.fn();
    clock.subscribe(notify);
    clock.publish({ ...frame, cachedDuration: 1 });
    clock.publish({ ...frame, timePos: NaN });
    expect(clock.read()).toBeNull();
    clock.publish(frame);
    clock.publish({ ...frame });
    expect(clock.read()).toBe(frame);
    clock.publish(null);
    clock.publish(null);
    expect(clock.available()).toBe(false);
    expect(clock.read()).toBeNull();
    expect(notify).toHaveBeenCalledTimes(2);
  });
});
