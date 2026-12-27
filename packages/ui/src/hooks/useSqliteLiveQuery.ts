import { useEffect, useRef, useState } from 'react';
import { dbEvents } from '../db/sqlite-adapter';

interface CacheEntry {
    result: unknown;
    expires: number;
    revision: number;
}

// A category can hold thousands of rows. Don't retain every previously opened
// category (including expired entries) for the lifetime of the process.
const queryCache = new Map<string, CacheEntry>();
const MAX_CACHE_ENTRIES = 12;

function cacheResult(key: string, entry: CacheEntry) {
    const now = Date.now();
    for (const [id, cached] of queryCache) {
        if (cached.expires <= now) queryCache.delete(id);
    }
    queryCache.delete(key);
    if (queryCache.size >= MAX_CACHE_ENTRIES) {
        const oldest = queryCache.keys().next().value;
        if (oldest !== undefined) queryCache.delete(oldest);
    }
    queryCache.set(key, entry);
}

// The signal lets multi-batch queries stop between SQLite calls when the user
// scrolls or changes views. A completed obsolete request can never win a race.
export function useLiveQuery<T>(
    querier: (signal: AbortSignal) => Promise<T> | T,
    deps: any[] = [],
    defaultResult?: T,
    staleTime = 0,
    tableName?: string | string[]
): T | undefined {
    const [result, setResult] = useState<T | undefined>(defaultResult);
    const hasRunInitialQuery = useRef(false);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let active: AbortController | undefined;
        // Most queries don't cache. In particular don't serialize the entire
        // list of EPG ids (or the function body) just to discard the key.
        const cacheKey = staleTime > 0
            ? `${querier.toString()}_${JSON.stringify([tableName, deps])}`
            : undefined;

        const runQuery = async () => {
            active?.abort();
            active = new AbortController();
            const { signal } = active;
            const revision = dbEvents.getRevision(tableName);
            try {
                const value = await querier(signal);
                if (signal.aborted) return;
                setResult(value);
                if (cacheKey && revision === dbEvents.getRevision(tableName)) {
                    cacheResult(cacheKey, { result: value, expires: Date.now() + staleTime, revision });
                }
            } catch (err) {
                if (!signal.aborted) console.error('useLiveQuery error:', err);
            }
        };

        // Preserve the mount-only cache policy. Cache hits must still subscribe
        // to DB events, including the first sync after a view is re-opened.
        const cached = !hasRunInitialQuery.current && cacheKey ? queryCache.get(cacheKey) : undefined;
        hasRunInitialQuery.current = true;
        if (cached && cached.expires > Date.now() && cached.revision === dbEvents.getRevision(tableName)) {
            setResult(cached.result as T);
        } else {
            void runQuery();
        }

        const debouncedUpdate = () => {
            clearTimeout(timer);
            timer = setTimeout(runQuery, 50);
        };
        const unsubscribers = tableName
            ? (Array.isArray(tableName) ? tableName : [tableName]).map(name =>
                dbEvents.subscribe(name, debouncedUpdate))
            : [dbEvents.subscribe(debouncedUpdate)];

        return () => {
            active?.abort();
            clearTimeout(timer);
            unsubscribers.forEach(unsubscribe => unsubscribe());
        };
    }, deps);

    return result;
}

export function clearLiveQueryCache(): void {
    queryCache.clear();
}
