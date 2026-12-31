import { useState, useEffect, useCallback, useMemo, useSyncExternalStore } from 'react';
import { createFeedCache, leagueKey } from '../services/sports/scoreFeed';
import type { SportsEvent } from '@ynotv/core';
import i18n from '../i18n';
import { getUpcomingEvents } from '../services/sports';
import { DEFAULT_UPCOMING_LEAGUES } from '../services/sports/config';

interface UseUpcomingOptions {
  daysAhead?: number;
  enabled?: boolean;
  leagues?: string[];
}

interface UseUpcomingResult {
  events: SportsEvent[];
  loading: boolean;
  error: string | null;
  lastUpdated: Date | null;
  refresh: () => Promise<void>;
}

const upcoming = createFeedCache(4);
const today = () => new Date().toDateString();

export function useUpcomingSports(options: UseUpcomingOptions = {}): UseUpcomingResult {
  const { daysAhead = 3, enabled = true, leagues = DEFAULT_UPCOMING_LEAGUES } = options;
  const [day, setDay] = useState(today);
  const key = leagueKey(leagues);
  const selected = useMemo<string[]>(() => JSON.parse(key), [key]);
  const feed = useMemo(() => upcoming(day + ':' + daysAhead + ':' + key), [day, daysAhead, key]);
  const { events, failed, loading, lastUpdated } = useSyncExternalStore(feed.subscribe, feed.read);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    await feed.load(report => getUpcomingEvents(daysAhead, selected, report, () => feed.observed));
  }, [feed, enabled, daysAhead, selected]);

  useEffect(() => {
    if (!enabled) return;
    const check = () => {
      if (today() !== day) {
        setDay(today());
        return;
      }
      const cached = feed.read();
      const ttl = cached.events.length ? 2 * 60 * 60_000 : 5 * 60_000;
      if (cached.failed || !cached.lastUpdated || Date.now() - cached.lastUpdated.getTime() >= ttl) {
        void refresh();
      }
    };
    const visible = () => { if (!document.hidden) check(); };
    const timer = setTimeout(check, 100);
    const interval = setInterval(visible, 5 * 60_000);
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [enabled, day, feed, refresh]);

  return {
    events,
    loading: enabled && (loading || (!lastUpdated && !failed)),
    error: failed ? i18n.t('sports:failedToLoadUpcomingGames') : null,
    lastUpdated,
    refresh,
  };
}
