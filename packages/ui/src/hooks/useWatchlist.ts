import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { clearExpiredWatchlist, db, getWatchlist, markAutoswitchTriggered, markReminderShown } from '../db';
import type { StoredChannel, WatchlistItem } from '../db';
import type { WatchlistNotificationItem } from '../components/WatchlistNotification';
import { useEnabledSources } from './useChannels';
import { useLiveQuery } from './useSqliteLiveQuery';
import { nextWatchlistActions } from '../utils/watchlistSchedule';

const EMPTY: WatchlistItem[] = [];

export function useWatchlist() {
  const sources = useEnabledSources();
  const [revision, setRevision] = useState(0);
  const items = useLiveQuery(getWatchlist, [revision], EMPTY, 0, 'watchlist') ?? EMPTY;
  const [watchlistNotifications, setNotices] = useState<WatchlistNotificationItem[]>([]);
  const shown = useRef(new Set<number>());
  const refreshWatchlist = useCallback(() => setRevision(v => v + 1), []);
  const watchlistItems = useMemo(() =>
    sources ? items.filter(item => sources.has(item.source_id)) : EMPTY, [items, sources]);

  useEffect(() => {
    window.addEventListener('watchlist-updated', refreshWatchlist);
    return () => window.removeEventListener('watchlist-updated', refreshWatchlist);
  }, [refreshWatchlist]);

  useEffect(() => {
    const active = new Map(watchlistItems.map(item => [item.id, item]));
    for (const id of shown.current) if (!active.has(Math.floor(id / 2))) shown.current.delete(id);
    setNotices(previous => {
      const current = previous.filter(n => {
        const item = active.get(n.watchlistId);
        return item && item.start_time === n.startTime && item.channel_id === n.channelId &&
          (n.type === 'autoswitch' ? item.autoswitch_enabled : item.reminder_enabled);
      });
      return current.length === previous.length ? previous : current;
    });
  }, [watchlistItems]);

  useEffect(() => {
    if (!sources || items.length === 0) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const now = Date.now();
      if (items.some(item => item.end_time < now)) void clearExpiredWatchlist(now);
      const { notices, next } = nextWatchlistActions(watchlistItems, now);
      for (const notice of notices) {
        if (shown.current.has(notice.id)) continue;
        shown.current.add(notice.id);
        setNotices(prev => [...prev.filter(n => n.watchlistId !== notice.watchlistId), notice]);
        if (notice.type === 'autoswitch') void markAutoswitchTriggered(notice.watchlistId);
        else void markReminderShown(notice.watchlistId);
      }
      if (Number.isFinite(next)) timer = setTimeout(check, Math.min(2_000_000_000, Math.max(1, next - now)));
    };
    check();
    window.addEventListener('focus', check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', check);
    };
  }, [items, sources, watchlistItems]);

  const handleWatchlistSwitch = useCallback(async (notice: WatchlistNotificationItem, play: (channel: StoredChannel) => void) => {
    try {
      const [channel, item] = await Promise.all([
        db.channels.get(notice.channelId), db.watchlist.get(notice.watchlistId),
      ]);
      if (!item || !channel || channel.enabled === false || !sources?.has(channel.source_id)) return;
      if (item.start_time !== notice.startTime || item.channel_id !== notice.channelId || item.end_time <= Date.now()) return;
      if (notice.type === 'autoswitch' && (!item.autoswitch_enabled || Date.now() >= item.start_time + 60_000)) return;
      play(channel);
    } catch (error) {
      console.error('[Watchlist] Failed to switch:', error);
    }
  }, [sources]);

  const handleWatchlistDismiss = useCallback((id: number) => {
    setNotices(prev => prev.filter(n => n.id !== id));
  }, []);

  return { watchlistItems, watchlistNotifications, refreshWatchlist, handleWatchlistSwitch, handleWatchlistDismiss };
}
