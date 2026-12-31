import { describe, expect, it, vi } from 'vitest';
import type { SportsEvent } from '@ynotv/core';
import type { StoredChannel } from '../../../db';
import { createFeedCache, leagueKey, ScoreFeed } from '../scoreFeed';
import { scoreChannelForTeam } from '../teamChannelMatcher';

describe('shared sports requests', () => {
  it('joins a pending request and clears loading even on a remount with zero results', async () => {
    const get = createFeedCache(2);
    const a = get(leagueKey(['nba', 'nfl', 'nba']));
    const fetch = vi.fn(async () => []);
    const first = a.load(fetch);
    const b = get(leagueKey(['nfl', 'nba']));
    const updates = vi.fn();
    const off = b.subscribe(updates);
    expect(b.read().loading).toBe(true);
    await Promise.all([first, b.load(fetch)]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(updates).toHaveBeenCalled();
    expect(b.read()).toMatchObject({ loading: false, failed: false, events: [], lastUpdated: expect.any(Date) });
    off();
    expect(b.observed).toBe(false);
  });

  it('does not replace another date range while an older request completes', async () => {
    const get = createFeedCache(2);
    const a = get('7:nba'), b = get('14:nba');
    const event = { id: 'later' } as SportsEvent;
    let finish!: (games: SportsEvent[]) => void;
    const pending = a.load(() => new Promise(resolve => { finish = resolve; }));
    await b.load(async () => [event]);
    finish([]);
    await pending;
    expect(b.read().events).toEqual([event]);
    expect(a.read().events).toEqual([]);
  });

  it('shares progress, clears errors on retry, and keeps previous scores during failures', async () => {
    const feed = new ScoreFeed();
    const event = { id: 'live' } as SportsEvent;
    await feed.load(async report => {
      report([event], 1, 2);
      expect(feed.read().progress).toEqual({ completed: 1, total: 2 });
      throw new Error();
    });
    expect(feed.read()).toMatchObject({ loading: false, progress: null, failed: true, events: [event] });
    await feed.load(async () => []);
    expect(feed.read()).toMatchObject({ loading: false, failed: false, events: [] });
  });

  it('ignores transient channels for team auto-linking', () => {
    const score = (name: string) => scoreChannelForTeam({ name, alias: 'City United' } as StoredChannel, { name: 'City United', id: '1' });
    for (const name of ['##### City United #####', 'ENDED | City United', 'Next | City United vs Rovers', 'PPV 42 City United']) {
      expect(score(name)).toBeNull();
    }
    expect(score('City United')?.score).toBe(1);
  });
});
