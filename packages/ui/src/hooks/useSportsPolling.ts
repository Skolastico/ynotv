import { useMemo, useEffect, useCallback, useSyncExternalStore } from 'react';
import { createFeedCache, leagueKey } from '../services/sports/scoreFeed';
import { formatTime } from '../utils/dateTime';
import i18n from '../i18n';
import type { SportsEvent } from '@ynotv/core';
import { getLiveScores, getLiveScoresForLeagues, isEventLiveOrPastStart } from '../services/sports';
import { DEFAULT_LIVE_LEAGUES } from '../services/sports/config';

interface UseSportsPollingOptions {
  pollingInterval?: number;
  enabled?: boolean;
  leagues?: string[];
}

interface UseSportsPollingResult {
  events: SportsEvent[];
  loading: boolean;
  error: string | null;
  lastUpdated: Date | null;
  refresh: () => Promise<void>;
  isPolling: boolean;
  progress: { completed: number; total: number } | null;
}

// Global cache to persist data across component mounts and navigation
// Store on window to survive module reloads in dev mode
interface SportsCache {
  events: SportsEvent[];
  lastUpdated: Date | null;
  leagues: string[] | undefined;
}

const getSportsCache = (): SportsCache => {
  const w = window as unknown as { __sportsCache?: SportsCache };
  if (!w.__sportsCache) {
    console.log('[SportsPolling] Creating new cache on window');
    w.__sportsCache = {
      events: [],
      lastUpdated: null,
      leagues: undefined,
    };
  }
  return w.__sportsCache;
};

// Global listeners to sync active hook instances
const getListeners = (): Set<(cache: SportsCache) => void> => {
  const w = window as unknown as { __sportsCacheListeners?: Set<(cache: SportsCache) => void> };
  if (!w.__sportsCacheListeners) {
    w.__sportsCacheListeners = new Set();
  }
  return w.__sportsCacheListeners;
};

const notifySportsCacheUpdate = (cache: SportsCache) => {
  const listeners = getListeners();
  listeners.forEach(listener => {
    try {
      listener(cache);
    } catch (err) {
      console.error('[SportsPolling] Listener error:', err);
    }
  });
};

// ---- Shared-cache accessors for passive consumers (e.g. Phone Remote companion) ----

/** Latest events from the shared sports cache, without triggering any fetch. */
export function getSportsCacheEvents(): SportsEvent[] {
  return getSportsCache().events;
}

/** True when the shared cache is fresh enough to serve without refetching. */
export function isSportsCacheFresh(): boolean {
  const cache = getSportsCache();
  if (!cache.lastUpdated) return false;
  const age = Date.now() - cache.lastUpdated.getTime();
  const hasLive = cache.events.some(isEventLiveOrPastStart);
  return age < (hasLive ? CACHE_FRESH_LIVE : CACHE_FRESH_NO_LIVE);
}

/** Subscribe to shared-cache updates pushed by any active hook instance. Returns an unsubscribe fn. */
export function subscribeSportsCache(cb: (events: SportsEvent[]) => void): () => void {
  const listener = (cache: SportsCache) => cb(cache.events);
  getListeners().add(listener);
  return () => {
    getListeners().delete(listener);
  };
}

const liveFeed = createFeedCache(6);
const CACHE_FRESH_NO_LIVE = 5 * 60_000;
const CACHE_FRESH_LIVE = 30_000;

export function useSportsPolling(options: UseSportsPollingOptions = {}): UseSportsPollingResult {
  const { pollingInterval = 30_000, enabled = true, leagues = DEFAULT_LIVE_LEAGUES } = options;
  const key = leagueKey(leagues);
  const selected = useMemo<string[]>(() => JSON.parse(key), [key]);
  const feed = useMemo(() => liveFeed(key), [key]);
  const { events, failed, loading, lastUpdated, progress } = useSyncExternalStore(feed.subscribe, feed.read);
  const hasLiveGames = events.some(isEventLiveOrPastStart);
  const isPolling = enabled && selected.length > 0;
  // A quiet league must be checked again even when other leagues stay live.
  const due = useMemo(() => new Map<string, number>(), [feed]);

  const load = useCallback((manual = false) => {
    return feed.load(async report => {
      const current = feed.read().events;
      const live = new Set(current.filter(isEventLiveOrPastStart).map(game => game.league.id));
      const now = Date.now();
      const requested = manual ? selected :
        selected.filter(id => live.has(id) || (due.get(id) ?? 0) <= now);
      const onProgress = (games: SportsEvent[], _batch: number, _batches: number, done: number, total: number) =>
        report(games, done, total);
      const data = requested.length === selected.length
        ? await getLiveScores(selected, onProgress, current)
        : await getLiveScoresForLeagues(requested, current, onProgress);
      for (const id of requested) due.set(id, Date.now() + CACHE_FRESH_NO_LIVE);
      return data;
    }, (games, updated) => {
      if (!feed.observed) return;
      // Preserve the public cache read by the score overlay and phone remote.
      const cache = getSportsCache();
      cache.events = games;
      cache.lastUpdated = updated;
      cache.leagues = selected;
      notifySportsCacheUpdate(cache);
    });
  }, [feed, due, selected]);

  const refresh = useCallback(() => load(true), [load]);

  useEffect(() => {
    if (!enabled) return;
    const check = () => {
      const cached = feed.read();
      const ttl = cached.events.some(isEventLiveOrPastStart) ? CACHE_FRESH_LIVE : CACHE_FRESH_NO_LIVE;
      if (cached.failed || !cached.lastUpdated || Date.now() - cached.lastUpdated.getTime() >= ttl) void load();
    };
    const visible = () => { if (!document.hidden) check(); };
    const initial = setTimeout(check, 100);
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearTimeout(initial);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [enabled, feed, load]);

  useEffect(() => {
    if (!isPolling) return;
    const interval = Math.max(1000, pollingInterval);
    const timer = setInterval(() => {
      if (document.hidden) return;
      const cached = feed.read();
      // Timers of different consumers may be offset. Do not fetch twice.
      if (cached.lastUpdated && Date.now() - cached.lastUpdated.getTime() < interval * 0.9) return;
      void load();
    }, hasLiveGames || failed ? interval : Math.max(interval, CACHE_FRESH_NO_LIVE));
    return () => clearInterval(timer);
  }, [isPolling, feed, load, pollingInterval, hasLiveGames, failed]);

  return {
    events,
    loading: enabled && (loading || (!lastUpdated && !failed)),
    error: failed ? i18n.t('sports:failedToLoadScores') : null,
    lastUpdated,
    refresh,
    isPolling,
    progress,
  };
}

// Helper to format the last updated time
export function formatLastUpdated(date: Date | null, hour12: boolean = true): string {
  if (!date) return '';

  const now = new Date();
  const diff = now.getTime() - date.getTime();
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);

  if (seconds < 10) return i18n.t('time:justNow');
  if (seconds < 60) return i18n.t('time:secAgo', { count: seconds });
  if (minutes < 60) return i18n.t('time:mAgo', { count: minutes });

  return formatTime(date, {
    hour: '2-digit',
    minute: '2-digit',
    hour12,
  });
}
