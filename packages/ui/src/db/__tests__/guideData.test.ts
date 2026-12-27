import { describe, expect, it, vi } from 'vitest';
import type { StoredChannel, StoredProgram, WatchlistItem } from '../index';
import { SqliteTable, dbEvents, withSyncGate } from '../sqlite-adapter';
import { groupPrograms, readFullGuide, readGuideWindow, readWatchlistDetails, GUIDE_TABLES } from '../guideData';
import { compressEpgDescription } from '../../utils/compression';

let DatabaseSync: (new (path: string) => any) | undefined;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { /* Node <22.5 */ }
const sqlite = DatabaseSync ? describe : describe.skip;
const window = { startMs: Date.UTC(2026, 0, 1, 10), endMs: Date.UTC(2026, 0, 1, 14), revision: 1 };
const signal = new AbortController().signal;

function fixture() {
  const sql = new DatabaseSync!(':memory:');
  sql.exec(`
    CREATE TABLE channels(stream_id TEXT PRIMARY KEY, category_ids TEXT, is_favorite INTEGER);
    CREATE TABLE programs(id TEXT PRIMARY KEY, stream_id TEXT, title TEXT, start TEXT, end TEXT, description TEXT);
    CREATE VIEW programs_effective AS SELECT * FROM programs;
    INSERT INTO channels VALUES ('one', '["cat"]', 1), ('two', '[]', 0);
    INSERT INTO programs VALUES
      ('a', 'one', 'First', '2026-01-01T12:15:00+02:00', '2026-01-01T13:00:00+02:00', ''),
      ('b', 'one', 'Second', '2026-01-01T11:00:00Z', '2026-01-01T12:15:00Z', ''),
      ('c', 'one', 'Ended', '2026-01-01T09:00:00Z', '2026-01-01T10:00:00.000Z', ''),
      ('d', 'two', 'Later', '2026-01-01T14:00:00.000Z', '2026-01-01T15:00:00Z', '');
  `);
  // sqlx binds $1 positionally. Node's SQLite API treats it as a named key.
  const query = vi.fn(async (statement: string, params: unknown[] = []) =>
    sql.prepare(statement.replace(/\$1\b/g, '?')).all(...params));
  const adapter = Promise.resolve({ select: query } as any);
  const channels = new SqliteTable<StoredChannel, string>('channels', 'stream_id', adapter);
  const programs = new SqliteTable<StoredProgram, string>('programs', 'id', adapter);
  return { sql, reader: { query: query as any, channels, programs }, query };
}

sqlite('indexed guide reads', () => {
  it('uses one SQL statement for 5,000 IDs, preserving normalized fields and literal keys', async () => {
    const { sql, reader, query } = fixture();
    const key = "a?,'%\u2605";
    sql.prepare('INSERT INTO channels VALUES (?, ?, 0)').run(key, '[]');
    expect((await reader.channels.getMany([])).size).toBe(0);
    expect(query).not.toHaveBeenCalled();
    const ids = Array.from({ length: 5000 }, (_, i) => String(i));
    const map = await reader.channels.getMany(['one', 'one', key, ...ids]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(map.size).toBe(2);
    expect(map.get('one')).toMatchObject({ is_favorite: true, category_ids: ['cat'] });
    expect(map.get(key)?.is_favorite).toBe(false);
    expect(map.get('one')).toEqual(await reader.channels.get('one'));
    sql.close();
  });

  it('keeps watchlist order, multiple programs on a channel and fallback details in two reads', async () => {
    const { sql, reader, query } = fixture();
    const items = ['b', 'missing', 'a'].map(program_id => ({
      channel_id: 'one', program_id, program_title: 'From watchlist', start_time: 1, end_time: 2,
    } as WatchlistItem));
    const { channels, programs } = await readWatchlistDetails(reader, items);
    expect(query).toHaveBeenCalledTimes(2);
    expect(channels.size).toBe(1);
    const rows = programs.get('one')!;
    expect(rows.map(row => row.title)).toEqual(['Second', 'From watchlist', 'First']);
    expect(rows[1].start).toEqual(new Date(1));
    expect(rows[0].start).toBeInstanceOf(Date);
    sql.close();
  });

  it('reuses unchanged channels and empty arrays, invalidates on time or revision changes', async () => {
    const { sql, reader, query } = fixture();
    const description = 'Guide description. '.repeat(100);
    sql.prepare('UPDATE programs SET description = ? WHERE id = ?').run(compressEpgDescription(description), 'a');
    const first = await readGuideWindow(reader, ['one', 'two'], window, null, signal);
    expect(first.programs.get('one')?.map(p => p.id)).toEqual(['a', 'b']);
    expect(first.programs.get('one')?.[0].description).toBe(description);
    expect(first.programs.get('two')).toEqual([]);
    const next = await readGuideWindow(reader, ['one', 'two', 'new'], window, first, signal);
    expect(query.mock.calls[1][1]?.slice(0, -2)).toEqual(['new']);
    expect(next.programs.get('one')).toBe(first.programs.get('one'));
    expect(await readGuideWindow(reader, ['two'], window, next, signal)).toBe(next);
    expect(query).toHaveBeenCalledTimes(2);
    sql.exec("DELETE FROM programs WHERE id='a'");
    const synced = await readGuideWindow(reader, ['one'], { ...window, revision: 2 }, next, signal);
    expect(synced.programs.get('one')?.map(p => p.id)).toEqual(['b']);
    expect(synced.programs.has('new')).toBe(false);
    const later = await readGuideWindow(reader, ['two'], { ...window, endMs: window.endMs + 3600000, revision: 2 }, synced, signal);
    expect(later.programs.get('two')?.map(p => p.id)).toEqual(['d']);
    const all = await readFullGuide(reader, ['two', 'one', 'one'], signal);
    expect(all.get('one')?.map(p => p.id)).toEqual(['c', 'b']);
    sql.close();
  });
});

describe('guide cache', () => {
  it('keeps the first appearance order and original program objects', () => {
    const rows = ['two', 'one', 'two'].map(stream_id => ({ stream_id } as StoredProgram));
    const groups = groupPrograms(rows);
    expect([...groups.keys()]).toEqual(['two', 'one']);
    expect(groups.get('two')![1]).toBe(rows[2]);
    expect(groupPrograms([]).size).toBe(0);
  });

  it('keeps active rows when pruning old channels and stops superseded batches', async () => {
    const ids = Array.from({ length: 2000 }, (_, i) => String(i));
    const reader = { query: async () => [] };
    const first = await readGuideWindow(reader, ids, window, null, signal);
    const next = await readGuideWindow(reader, ['0', '2000'], window, first, signal);
    expect(next.programs.size).toBe(2000);
    expect(next.programs.has('0')).toBe(true);
    expect(next.programs.has('1')).toBe(false);
    const controller = new AbortController();
    const query = vi.fn(async () => { controller.abort(); return []; });
    const stopped = await readFullGuide({ query }, ids, controller.signal);
    expect(query).toHaveBeenCalledTimes(1);
    expect(stopped.size).toBe(0);
  });

  it('coalesces sync writes and ignores unrelated table changes', async () => {
    const before = dbEvents.getRevision(GUIDE_TABLES);
    dbEvents.notify('vodMovies', 'add');
    await withSyncGate(async () => {
      dbEvents.notify('programs', 'clear');
      dbEvents.notify('programs', 'add');
      expect(dbEvents.getRevision(GUIDE_TABLES)).toBe(before);
    });
    expect(dbEvents.getRevision(GUIDE_TABLES)).toBeGreaterThan(before);
    for (const table of ['sourcesMeta', 'epg_program_overrides', 'epg_channel_overrides']) {
      const current = dbEvents.getRevision(GUIDE_TABLES);
      dbEvents.notify(table, 'update');
      expect(dbEvents.getRevision(GUIDE_TABLES)).toBeGreaterThan(current);
    }
  });
});
