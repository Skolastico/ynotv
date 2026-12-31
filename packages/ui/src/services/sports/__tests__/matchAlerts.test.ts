import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SportsEvent } from '@ynotv/core';
import { compareGame, fetchFollowed, followGame, scoreboardDate } from '../matchAlerts';
import { monitorGames, readGames, useMatchAlerts } from '../../../stores/matchAlertsStore';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../client', () => ({
  fetchJson: request,
  buildScoreboardUrl: (sport: string, league: string) => sport + '/' + league,
}));

function fixture(props: Partial<SportsEvent> = {}): SportsEvent {
  return {
    id: '42', league: { id: 'soccer-por.1', name: 'League', sport: 'soccer' },
    title: 'Blue vs Green', homeTeam: { name: 'Green', id: 'g' }, awayTeam: { name: 'Blue', id: 'b' },
    status: 'live', startTime: new Date(), homeScore: 0, awayScore: 0,
    channels: [], period: '1', alertPhase: 'play', ...props,
  };
}

function feed(score: number, state = 'in') {
  return { events: [{ id: '42', name: 'Blue vs Green', date: new Date().toISOString(),
    status: { type: { state, name: 'STATUS_IN_PROGRESS' }, period: 1 },
    competitions: [{ competitors: [
      { homeAway: 'home', team: { id: 'g', displayName: 'Green' }, score },
      { homeAway: 'away', team: { id: 'b', displayName: 'Blue' }, score: 0 },
    ] }],
  }] };
}

describe('game alerts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-08T01:00Z'));
    request.mockReset();
    useMatchAlerts.setState({ games: [], notices: [] });
  });
  afterEach(() => {
    localStorage.removeItem('ynotv.followed-games.v1');
    vi.useRealTimers();
  });

  it('only announces changes, identifies the scorer and treats a removed goal as a correction', () => {
    const current = fixture({ homeScore: 2 });
    const first = followGame(current);
    expect(compareGame(first, current).notice).toBeUndefined();
    const next = compareGame(first, fixture({ homeScore: 3 }));
    expect(next.notice).toMatchObject({ kind: 'goal', scorer: 'Green', title: 'Blue  0 – 3  Green' });
    expect(compareGame(next.game!, current).notice?.kind).toBe('correction');
    expect(compareGame(first, fixture({ homeScore: undefined })).game?.home).toBe(2);
    expect(compareGame(first, fixture({ status: 'scheduled' })).game).toEqual(first);
    expect(compareGame(first, fixture({ id: '55', homeScore: 8 })).notice).toBeUndefined();
  });

  it('keeps crests, names and scores on the same side, without persisting image URLs', () => {
    const first = followGame(fixture());
    const awayTeam = { id: 'a', name: 'Blue City', shortName: 'BC', logo: 'https://a.espncdn.com/blue.png' };
    const homeTeam = { id: 'h', name: 'Green', logo: 'https://a.espncdn.com/green.png' };
    const next = compareGame(first, fixture({ awayTeam, homeTeam, awayScore: 2, homeScore: 1 }));
    expect(next.notice?.matchup).toEqual({ away: awayTeam, home: homeTeam, score: '2 – 1' });
    expect(JSON.stringify(next.game)).not.toContain('espncdn');
    const cancelled = compareGame(first, fixture({ status: 'cancelled', awayScore: undefined }));
    expect(cancelled.notice?.matchup?.score).toBeUndefined();
  });

  it('groups points between updates and distinguishes breaks, periods, start and final score', () => {
    const base = followGame(fixture());
    const change = fixture({ league: { id: 'nba', name: 'NBA', sport: 'basketball' }, awayScore: 3 });
    expect(compareGame({ ...base, league: 'nba' }, change).notice).toMatchObject({ kind: 'points', scorer: 'Blue +3' });
    expect(compareGame({ ...base, live: false }, fixture()).notice?.kind).toBe('started');
    const pause = compareGame(base, fixture({ alertPhase: 'break' }));
    expect(pause.notice?.kind).toBe('break');
    expect(compareGame(pause.game!, fixture()).notice?.kind).toBe('resumed');
    expect(compareGame(base, fixture({ period: '2' })).notice?.kind).toBe('period');
    for (const status of ['finished', 'cancelled', 'postponed'] as const) {
      const result = compareGame(base, fixture({ status }));
      expect(result.game).toBeUndefined();
      expect(result.notice?.kind).toBe(status);
    }
  });

  it('shares requests by league/date and skips future, expired and unselected games', async () => {
    const start = Date.now();
    const base = followGame(fixture());
    request.mockResolvedValue(feed(1));
    expect(scoreboardDate(start)).toBe('20260307');
    const result = await fetchFollowed([base, { ...base, id: '43' },
      { ...base, league: 'nba', start: start + 3600000, live: false },
      { ...base, league: 'nfl', start: start - 86400000 }], start);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toBe('soccer/por.1?dates=20260307');
    expect([...result.keys()]).toEqual(['soccer-por.1/42']);
  });

  it('lists upcoming games across Eastern midnight and DST without requesting ranges or duplicating games', async () => {
    const { getUpcomingEvents } = await import('../scores');
    const upcoming = feed(0, 'pre');
    upcoming.events[0].date = '2026-03-08T17:00:00Z';
    request.mockResolvedValue(upcoming);
    const result = await getUpcomingEvents(1, ['nba']);
    expect(result.map(e => e.id)).toEqual(['42']);
    expect(request.mock.calls.map(call => call[0])).toEqual([
      'basketball/nba?dates=20260307', 'basketball/nba?dates=20260308',
    ]);
  });

  it('recovers after an unavailable day and supports both college volleyball feeds', async () => {
    const { getUpcomingEvents } = await import('../scores');
    for (const league of ['mens-college-volleyball', 'womens-college-volleyball']) {
      const match = feed(0, 'pre');
      match.events[0].date = '2026-03-08T18:00:00Z';
      request.mockResolvedValueOnce(null).mockResolvedValueOnce(match);
      const events = await getUpcomingEvents(1, [league, league]);
      expect(events.map(e => e.league.sport)).toEqual(['volleyball']);
      expect(request).toHaveBeenLastCalledWith('volleyball/' + league + '?dates=20260308', expect.anything());
    }
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('returns a real empty result, but reports an unavailable feed and stops abandoned requests', async () => {
    const { getUpcomingEvents, getLiveScores } = await import('../scores');
    request.mockResolvedValue({ events: [] });
    expect(await getUpcomingEvents(0, ['nba'])).toEqual([]);
    request.mockResolvedValue(null);
    await expect(getUpcomingEvents(14, ['nba'])).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(4);
    await expect(getUpcomingEvents(14, ['nba'], undefined, () => false)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(4);
    await expect(getLiveScores(['nba'])).rejects.toThrow();
    request.mockResolvedValue({ events: [] });
    expect(await getLiveScores(['nba'])).toEqual([]);
  });

  it('persists selections, recovers from missing data, deduplicates changes and stops after the final', async () => {
    const stop = monitorGames();
    try {
      expect(vi.getTimerCount()).toBe(0);
      useMatchAlerts.getState().toggle(fixture());
      expect(readGames()).toHaveLength(1);
      request.mockResolvedValueOnce(null).mockResolvedValueOnce(feed(1)).mockResolvedValueOnce(feed(1))
        .mockResolvedValueOnce(feed(2, 'post'));
      await vi.advanceTimersByTimeAsync(31_000);
      expect(useMatchAlerts.getState().notices.map(n => n.kind)).toEqual(['goal']);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(useMatchAlerts.getState().notices.map(n => n.kind)).toEqual(['finished']);
      expect(readGames()).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    } finally { stop(); }
  });

  it('discards an in-flight score when the user stops following', async () => {
    let release!: (v: unknown) => void;
    request.mockReturnValue(new Promise(resolve => { release = resolve; }));
    const stop = monitorGames();
    try {
      useMatchAlerts.getState().toggle(fixture());
      await vi.advanceTimersByTimeAsync(1);
      expect(request).toHaveBeenCalledTimes(1);
      useMatchAlerts.getState().toggle(fixture());
      release(feed(1));
      await vi.advanceTimersByTimeAsync(20_000);
      expect(useMatchAlerts.getState().notices).toEqual([]);
      expect(request).toHaveBeenCalledTimes(1);
    } finally { stop(); }
  });
});
