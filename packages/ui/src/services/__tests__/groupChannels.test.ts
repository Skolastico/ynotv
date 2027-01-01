import { describe, expect, it, vi } from 'vitest';
import type { StoredChannel } from '../../db';

let DatabaseSync: (new (path: string) => any) | undefined;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { /* Node <22.5 */ }
const sqlite = DatabaseSync ? describe : describe.skip;
const { holder } = vi.hoisted(() => ({ holder: { db: null as any } }));
vi.mock('../../db', () => ({
  db: {
    query: (sql: string, params: any[]) => holder.db.prepare(sql).all(...params),
    execute: (sql: string, params: any[]) => holder.db.prepare(sql).run(...params),
    transaction: (_rw: string, _tables: unknown[], run: () => unknown) => run(),
  },
}));
vi.mock('../../stores/sportsSettingsStore', () => ({}));
vi.mock('../../stores/teamChannelLinksStore', () => ({}));

import { readGroupChannels } from '../groupChannels';
import { moveCustomGroup } from '../custom-groups';
import { undoGroupChanges } from '../failover-groups';
import { parseChannelInfo } from '../failoverMatcher';
import { applyFilterWords } from '../../hooks/useFilterWords';
import { adjacentChannel, channelChoices, presentChannels, representsStream, stripQualityTags } from '../../utils/channelQuality';

sqlite('channel groups', () => {
  it('filters before LIMIT and respects manual assignments, unknown categories and aliases at 26k channels', async () => {
    const db = holder.db = new DatabaseSync!(':memory:');
    db.exec(`
      CREATE TABLE channels(stream_id TEXT PRIMARY KEY, source_id TEXT, name TEXT, alias TEXT, enabled INTEGER, category_ids TEXT);
      CREATE TABLE categories(category_id TEXT PRIMARY KEY, source_id TEXT, enabled INTEGER);
      CREATE TABLE channel_categories(stream_id TEXT, category_id TEXT, source_id TEXT, PRIMARY KEY(stream_id, category_id));
      CREATE TABLE playlist_individual_channels(stream_id TEXT, parent_category_id TEXT);
      CREATE INDEX map_stream ON playlist_individual_channels(stream_id);
      INSERT INTO categories VALUES ('hidden','src',0),('premium','src',1);
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 26000)
      INSERT INTO channels SELECT 'id' || i, 'src', 'Canal ' || i, NULL, 1, '["hidden"]' FROM n;
      INSERT INTO channel_categories SELECT stream_id, 'hidden', source_id FROM channels;
      INSERT INTO playlist_individual_channels VALUES('id26000','premium'),('id25999','premium');
      UPDATE channels SET alias='My premium' WHERE stream_id='id26000';
      UPDATE channels SET enabled=0 WHERE stream_id='id25999';
      INSERT INTO channels VALUES ('no-cat','src','Orphan',NULL,1,NULL),('unmapped','src','Unknown',NULL,1,'["?"]'),
        ('off','off','Hidden provider',NULL,1,NULL);
      INSERT INTO channel_categories VALUES('unmapped','?','src');
    `);
    try {
      const sources = ['src'];
      const start = performance.now();
      const hits = await readGroupChannels({ sources, query: 'Canal', limit: 1 });
      console.info('26k search to last eligible row (ms)', Math.round(performance.now() - start));
      expect(hits.map(c => c.stream_id)).toEqual(['id26000']);
      expect(hits[0].category_ids).toEqual(['premium']);
      expect((await readGroupChannels({ sources, query: 'premium' }))[0].stream_id).toBe('id26000');
      expect(await readGroupChannels({ sources, categories: ['premium'] })).toHaveLength(1);
      expect(await readGroupChannels({ sources, categories: ['hidden'] })).toHaveLength(0);
      expect((await readGroupChannels({ sources })).map(c => c.stream_id).sort()).toEqual(['id26000', 'no-cat', 'unmapped']);
      expect(await readGroupChannels({ sources: [] })).toEqual([]);
      expect(await readGroupChannels({ members: ['id25999'], includeHidden: true })).toHaveLength(1);
    } finally { db.close(); }
  });

  it('persists custom group order even when old positions have gaps', async () => {
    const db = holder.db = new DatabaseSync!(':memory:');
    db.exec("CREATE TABLE custom_groups(group_id TEXT, display_order INTEGER); INSERT INTO custom_groups VALUES('a',1),('b',5),('c',9)");
    const order = () => db.prepare('SELECT * FROM custom_groups ORDER BY display_order').all();
    try {
      await moveCustomGroup(order(), 'c', -1);
      await moveCustomGroup(order(), 'a', -1);
      expect(order().map((g: any) => g.group_id)).toEqual(['a','c','b']);
      await moveCustomGroup(order(), 'a', 1);
      expect(order().map((g: any) => g.group_id)).toEqual(['c','a','b']);
    } finally { db.close(); }
  });

  it('undoes only new memberships and does not delete a channel moved elsewhere', async () => {
    const db = holder.db = new DatabaseSync!(':memory:');
    db.exec(`
      CREATE TABLE failover_groups(group_id TEXT PRIMARY KEY);
      CREATE TABLE failover_group_members(group_id TEXT, stream_id TEXT UNIQUE);
      INSERT INTO failover_groups VALUES('new'),('old'),('other');
      INSERT INTO failover_group_members VALUES('new','a'),('old','b'),('old','c'),('other','d');
    `);
    try {
      await undoGroupChanges([
        { groupId: 'new', streamIds: ['a','d'], created: true },
        { groupId: 'old', streamIds: ['c'], created: false },
      ]);
      expect(db.prepare('SELECT * FROM failover_groups').all()).toHaveLength(2);
      expect(db.prepare('SELECT stream_id FROM failover_group_members ORDER BY stream_id').all())
        .toEqual([{ stream_id: 'b' }, { stream_id: 'd' }]);
    } finally { db.close(); }
  });
});

describe('guide quality options', () => {
  it('strips only literal affixes and whole quality tags, without blanking a title', () => {
    expect(applyFilterWords('US | Example', ['US |'])).toBe('Example');
    expect(applyFilterWords('Plus | US | Local', ['US |'])).toBe('Plus | US | Local');
    expect(applyFilterWords('PT: Cinema + (East)', ['^PT:', '(East)$'])).toBe('Cinema +');
    expect(stripQualityTags('Sport TV 1 | UHD [HEVC]')).toBe('Sport TV 1');
    expect(stripQualityTags('HDNet 4K • 2')).toContain('HDNet');
    expect(stripQualityTags('HD')).toBe('HD');
    expect(parseChannelInfo('PT | RTP 1 (Full HD) HEVC').cleanName).toBe(parseChannelInfo('PT | RTP 1 [4K]').cleanName);
  });

  it('steps through the guide order, wrapping from grouped variants and remembered picks', () => {
    const channels = ['c','b','a','d'].map(stream_id => ({ stream_id, name: stream_id } as StoredChannel));
    const members = ['a','b'].map((stream_id, priority) => ({ stream_id, group_id: 'news', priority }));
    const rows = presentChannels(channels, members, false, false);
    expect(rows.map(row => row.stream_id)).toEqual(['c','a','d']);
    expect(adjacentChannel(rows, 'b', -1)).toBe(rows[0]);
    expect(adjacentChannel(rows, 'b', 1)).toBe(rows[2]);
    expect(adjacentChannel(rows, 'c', -1)).toBe(rows[2]);
    expect(adjacentChannel(rows, 'd', 1)).toBe(rows[0]);
    expect(adjacentChannel(rows, 'd', 1, 'b')).toBe(rows[2]);
    expect(adjacentChannel(rows, 'c', 1, 'missing')).toBe(rows[1]);
    expect(adjacentChannel(rows, 'missing', 1)).toBeUndefined();
    expect(adjacentChannel([], 'c', -1)).toBeUndefined();
  });

  it('keeps one row, scores actual measurements before labels and preserves manual access', () => {
    const channels = ['News 4K','Other','News HD','News FHD'].map((name, i) =>
      ({ stream_id: String(i), name, source_id: 'a' } as StoredChannel));
    const members = [0,2,3].map((id,i) => ({ stream_id: String(id), group_id: 'a', priority: i,
      resolution_height: i ? 1080 : 720, video_bitrate_kbps: i * 1000 }));
    const rows = presentChannels(channels, members, true, true);
    expect(rows.map(c => c.alias)).toEqual(['News', 'Other']);
    expect(rows[0].stream_id).toBe('3');
    expect(channelChoices(rows[0])?.[0].label).toContain('2.0 Mb/s');
    expect(channelChoices(rows[0])).toHaveLength(3);
    expect(representsStream(rows[0], '0')).toBe(true);
    expect(JSON.stringify(rows[0])).not.toContain('News 4K');
    expect(presentChannels(channels, members, false, false)[0]).toEqual(channels[0]);
    expect(presentChannels(channels, [], false, false)).toBe(channels);
  });
});
