import { afterEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { assessPlayback, playbackHealth } from '../playbackHealth';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('live playback recovery', () => {
  it('uses one Windows bridge request per diagnostic sample', async () => {
    vi.stubGlobal('navigator', { platform: 'Win32' });
    vi.mocked(invoke).mockResolvedValue({ 'time-pos': 3, 'core-idle': false });
    const get = vi.fn();
    const data = await playbackHealth(get);
    expect(invoke).toHaveBeenCalledExactlyOnceWith('mpv_playback_health');
    expect(get).not.toHaveBeenCalled();
    expect(data['time-pos']).toBe(3);
  });

  it('keeps individual readings when another property is unavailable on other platforms', async () => {
    vi.stubGlobal('navigator', { platform: 'MacIntel' });
    const data = await playbackHealth(async name => {
      if (name === 'eof-reached') return 'yes';
      throw new Error('unavailable');
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(assessPlayback(data, null, 33)).toMatchObject({ eof: true, position: 33 });
  });

  it('does not count the same reader timestamp as indefinite progress', () => {
    const stalled = {
      'time-pos': 50, 'paused-for-cache': true, 'core-idle': true,
      'demuxer-cache-state': { 'cache-start': 0, 'cache-end': 53, 'reader-pts': 53, 'fw-bytes': 0 },
    };
    const first = assessPlayback(stalled, null, 0);
    const next = assessPlayback(stalled, first.cache, 0);
    expect(next).toMatchObject({ growing: false, hasReserve: false, buffering: true, coreIdle: true });
    expect(assessPlayback(stalled, next.cache, 0).growing).toBe(false);
  });

  it('ignores historical data, but recognizes a slow refill and a moving reader', () => {
    const previous = { reader: 90, bytes: 0, end: 90 };
    const read = (cache: Record<string, number>) => assessPlayback({
      'time-pos': { data: 90 }, 'cache-buffering-state': { data: 62 },
      'demuxer-cache-state': { data: { 'cache-start': 0, 'cache-end': 90, ...cache } },
    }, previous, 0);
    expect(read({})).toMatchObject({ hasReserve: false, growing: false, buffering: true });
    expect(read({ 'fw-bytes': 188 }).growing).toBe(true);
    expect(read({ 'reader-pts': 91 }).growing).toBe(true);
    expect(read({ 'cache-end': 93 })).toMatchObject({ hasReserve: true, growing: true });
    expect(read({ 'cache-end': 93, 'cache-duration': 0 }).hasReserve).toBe(false);
    expect(read({ 'cache-end': NaN, 'reader-pts': Infinity }).growing).toBe(false);
  });

  it('does not mistake the initial empty sample or a missing property for a refill', () => {
    const first = assessPlayback({ 'demuxer-cache-state': { 'fw-bytes': 0, 'cache-end': 0 } }, null, 0);
    expect(first.growing).toBe(false);
    const previous = { end: 10, reader: 7, bytes: 900 };
    expect(assessPlayback({}, previous, 7)).toMatchObject({ cache: previous, growing: false });
  });
});
