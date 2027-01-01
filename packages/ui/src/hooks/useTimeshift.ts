import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { listen } from '@tauri-apps/api/event';

export interface TimeshiftState {
    cacheStart: number;   // seconds from start of stream
    cacheEnd: number;     // live edge (seconds from start)
    timePos: number;      // current playback position (seconds from start)
    behindLive: number;   // how far behind live edge we are
    cachedDuration: number; // total cached window size in seconds
}

// Retain the newest position even with no visible scrubber. Updating the
// clock must not render App or the guide's entire channel list.
export function createTimeshiftClock() {
    let latest: TimeshiftState | null = null;
    const listeners = new Set<() => void>();
    return {
        read: () => latest,
        available: () => latest !== null,
        seekTarget: (seconds: number) => latest
            ? Math.max(latest.cacheStart, Math.min(latest.cacheEnd - 1, seconds))
            : seconds,
        publish(next: TimeshiftState | null) {
            if (next === latest) return;
            if (next) {
                if (!(next.cachedDuration > 1) || !Number.isFinite(next.cachedDuration)
                    || !Number.isFinite(next.cacheStart) || !Number.isFinite(next.cacheEnd)
                    || !Number.isFinite(next.timePos) || !Number.isFinite(next.behindLive)) return;
                if (latest && next.timePos === latest.timePos && next.cacheStart === latest.cacheStart
                    && next.cacheEnd === latest.cacheEnd && next.behindLive === latest.behindLive
                    && next.cachedDuration === latest.cachedDuration) return;
            }
            latest = next;
            for (const notify of listeners) notify();
        },
        subscribe(notify: () => void) {
            listeners.add(notify);
            return () => { listeners.delete(notify); };
        },
    };
}

export type TimeshiftClock = ReturnType<typeof createTimeshiftClock>;

export function useTimeshiftClock(enabled: boolean, source?: string | null, channel?: string | null) {
    const [clock] = useState(createTimeshiftClock);
    useLayoutEffect(() => {
        clock.publish(null);
    }, [clock, enabled, source, channel]);

    useEffect(() => {
        if (!enabled) return;
        let cancelled = false;
        const listener = listen<TimeshiftState | null>('timeshift-update', ({ payload }) => {
            if (!cancelled) clock.publish(payload);
        });
        return () => {
            cancelled = true;
            void listener.then(stop => stop());
        };
    }, [enabled, clock]);

    return clock;
}

const noSubscription = () => () => {};
const noPosition = () => null;

export function useTimeshift(clock: TimeshiftClock, visible: boolean) {
    return useSyncExternalStore(
        visible ? clock.subscribe : noSubscription,
        visible ? clock.read : noPosition,
    );
}
