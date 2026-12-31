import { invoke } from '@tauri-apps/api/core';

const properties = [
  'time-pos', 'paused-for-cache', 'cache-buffering-state', 'demuxer-cache-state',
  'eof-reached', 'core-idle', 'idle-active',
] as const;
type Snapshot = Partial<Record<typeof properties[number], unknown>>;

export async function playbackHealth(get: (name: string) => Promise<unknown>): Promise<Snapshot> {
  if (navigator.platform.startsWith('Win')) {
    return invoke<Snapshot>('mpv_playback_health');
  }
  const values = await Promise.allSettled(properties.map(get));
  const result: Snapshot = {};
  values.forEach((value, i) => {
    if (value.status === 'fulfilled') result[properties[i]] = value.value;
  });
  return result;
}

function unpack(value: unknown) {
  return value && typeof value === 'object' && 'data' in value ? value.data : value;
}

function number(value: unknown) {
  const data = unpack(value);
  return typeof data === 'number' && Number.isFinite(data) ? data : null;
}

function enabled(value: unknown) {
  const data = unpack(value);
  return data === true || data === 'yes';
}

export type CacheReading = {
  end: number | null;
  reader: number | null;
  bytes: number | null;
};

// A stalled demuxer may keep reporting a reader PTS well ahead of the
// displayed frame. Only changes between samples count as new data. Likewise,
// packets behind the playhead are rewind history, not a forward reserve.
export function assessPlayback(
  snapshot: Snapshot,
  previous: CacheReading | null,
  fallbackPosition: number,
) {
  const position = number(snapshot['time-pos']) ?? fallbackPosition;
  const raw = unpack(snapshot['demuxer-cache-state']);
  const cache = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const end = number(cache['cache-end']);
  const reader = number(cache['reader-pts']);
  const bytes = number(cache['fw-bytes']);
  const reserve = number(cache['cache-duration']) ??
    (end === null ? 0 : end - Math.max(position, reader ?? position));
  const percent = number(snapshot['cache-buffering-state']);
  const growing =
    (end !== null && end > (previous?.end ?? position) + 0.25) ||
    (reader !== null && previous?.reader != null && reader > previous.reader + 0.25) ||
    (bytes !== null && bytes > (previous?.bytes ?? 0));

  return {
    position,
    growing,
    cache: {
      end: end ?? previous?.end ?? null,
      reader: reader ?? previous?.reader ?? null,
      bytes: bytes ?? previous?.bytes ?? null,
    },
    hasReserve: reserve > 1.5,
    buffering: enabled(snapshot['paused-for-cache']) || (percent !== null && percent < 100),
    eof: enabled(snapshot['eof-reached']),
    coreIdle: enabled(snapshot['core-idle']),
    idle: enabled(snapshot['idle-active']),
  };
}
