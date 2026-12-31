import type { SportsEvent } from '@ynotv/core';

export interface FeedSnapshot {
  events: SportsEvent[];
  lastUpdated: Date | null;
  loading: boolean;
  failed: boolean;
  progress: { completed: number; total: number } | null;
}

type Report = (events: SportsEvent[], completed?: number, total?: number) => void;

export function leagueKey(leagues: readonly string[]): string {
  return JSON.stringify([...new Set(leagues)].sort());
}

// Each filter has one request. A component joining halfway observes all the
// remaining updates, including an empty result or error, without a polling loop.
export class ScoreFeed {
  private listeners = new Set<() => void>();
  private pending?: Promise<void>;
  private snapshot: FeedSnapshot = {
    events: [], lastUpdated: null, loading: false, failed: false, progress: null,
  };

  read = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  get observed() { return this.listeners.size > 0; }
  get busy() { return !!this.pending; }

  private update(patch: Partial<FeedSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach(listener => listener());
  }

  load(
    fetch: (report: Report) => Promise<SportsEvent[]>,
    onResult?: (events: SportsEvent[], updated: Date) => void,
  ): Promise<void> {
    if (this.pending) return this.pending;
    const report: Report = (events, completed, total) => {
      const progress = completed != null && total != null ? { completed, total } : null;
      this.update(events.length ? { events, progress } : { progress });
    };
    this.pending = Promise.resolve().then(() => fetch(report)).then(events => {
      const updated = new Date();
      this.update({ events, lastUpdated: updated });
      onResult?.(events, updated);
    }).catch(() => {
      this.update({ failed: true });
    }).finally(() => {
      this.pending = undefined;
      this.update({ loading: false, progress: null });
    });
    this.update({ loading: true, failed: false });
    return this.pending;
  }
}

export function createFeedCache(limit: number) {
  const feeds = new Map<string, ScoreFeed>();
  return (key: string) => {
    const current = feeds.get(key);
    if (current) return current;
    for (const [id, feed] of feeds) {
      if (feeds.size < limit) break;
      if (!feed.observed && !feed.busy) feeds.delete(id);
    }
    const feed = new ScoreFeed();
    feeds.set(key, feed);
    return feed;
  };
}
