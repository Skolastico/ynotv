import type { db, StoredProgram, WatchlistItem } from './index';
import { decompressEpgDescription } from '../utils/compression';
import { epgTimeMs } from '../utils/epgTime';

type ProgramMap = Map<string, StoredProgram[]>;
type GuideReader = Pick<typeof db, 'query'>;
export const GUIDE_TABLES = ['programs', 'epg_program_overrides', 'epg_channel_overrides', 'sourcesMeta'];

export interface GuideWindow {
  startMs: number;
  endMs: number;
  revision: number;
  programs: ProgramMap;
}

// Keep SQLite parameter counts and per-message memory bounded, including in
// full-guide mode. Don't keep an extra array of all raw rows across batches.
const BATCH_SIZE = 500;
const MAX_CACHED_CHANNELS = 2000;

async function readPrograms(
  reader: GuideReader,
  ids: string[],
  result: ProgramMap,
  signal: AbortSignal,
  window?: Pick<GuideWindow, 'startMs' | 'endMs'>
) {
  const bounds = window ? [new Date(window.endMs).toISOString(), new Date(window.startMs).toISOString()] : [];
  for (let i = 0; i < ids.length && !signal.aborted; i += BATCH_SIZE) {
    const chunk = ids.slice(i, i + BATCH_SIZE);
    const rows = await reader.query<StoredProgram>(
      `SELECT * FROM programs_effective
       WHERE stream_id IN (${chunk.map(() => '?').join(',')})
       ${window ? 'AND start < ? AND end > ?' : ''}
       ORDER BY start ASC`,
      [...chunk, ...bounds]
    );
    if (signal.aborted) return;
    const batch = new Map<string, StoredProgram[]>();
    for (const id of chunk) batch.set(id, []);
    for (const row of rows) {
      // Only new arrays may be mutated. Rows from the bridge are fresh objects.
      const list = batch.get(row.stream_id);
      if (!list) continue;
      if (row.description?.startsWith('COMPRESSED:')) {
        row.description = decompressEpgDescription(row.description) ?? row.description;
      }
      list.push(row);
    }
    // Mixed time zones in provider data can differ from SQLite's text order.
    for (const [id, list] of batch) {
      list.sort((a, b) => epgTimeMs(a.start) - epgTimeMs(b.start));
      result.set(id, list);
    }
  }
}

export async function readGuideWindow(
  reader: GuideReader,
  streamIds: string[],
  window: Omit<GuideWindow, 'programs'>,
  previous: GuideWindow | null,
  signal: AbortSignal,
): Promise<GuideWindow> {
  const reusable = previous && previous.startMs === window.startMs && previous.endMs === window.endMs &&
    previous.revision === window.revision ? previous : null;
  // Empty arrays are valid cached results too. Keeping row array identity lets
  // memoized channel rows stay mounted without repainting on every scroll tick.
  const current = new Set(streamIds);
  const missing = [...current].filter(id => !reusable?.programs.has(id));
  if (reusable && !missing.length) return reusable;
  const programs = new Map(reusable?.programs);
  await readPrograms(reader, missing, programs, signal, window);
  if (programs.size > MAX_CACHED_CHANNELS) {
    for (const id of programs.keys()) {
      if (programs.size <= MAX_CACHED_CHANNELS) break;
      if (!current.has(id)) programs.delete(id);
    }
  }
  return { ...window, programs };
}

export async function readFullGuide(reader: GuideReader, streamIds: string[], signal: AbortSignal) {
  const programs: ProgramMap = new Map();
  await readPrograms(reader, [...new Set(streamIds)], programs, signal);
  return programs;
}

export function groupPrograms(programs: StoredProgram[]): ProgramMap {
  const groups: ProgramMap = new Map();
  for (const program of programs) {
    const group = groups.get(program.stream_id);
    if (group) group.push(program);
    else groups.set(program.stream_id, [program]);
  }
  return groups;
}

export async function readWatchlistDetails(
  reader: { channels: Pick<typeof db.channels, 'getMany'>; programs: Pick<typeof db.programs, 'getMany'> },
  items: WatchlistItem[],
) {
  const [channels, byId] = await Promise.all([
    reader.channels.getMany(items.map(item => item.channel_id)),
    reader.programs.getMany(items.map(item => item.program_id)),
  ]);
  const programs: ProgramMap = new Map();
  for (const item of items) {
    const program = byId.get(item.program_id) ?? {
      id: item.program_id,
      stream_id: item.channel_id,
      title: item.program_title,
      description: item.description || '',
      start: new Date(item.start_time),
      end: new Date(item.end_time),
      source_id: item.source_id,
    };
    const list = programs.get(item.channel_id);
    if (list) list.push(program);
    else programs.set(item.channel_id, [program]);
  }
  return { channels, programs };
}
