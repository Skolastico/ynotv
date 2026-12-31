import { describe, expect, it } from 'vitest';
import { liveSearchScope } from '../liveSearchScope';

let DatabaseSync: (new (path: string) => any) | undefined;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { /* Older Node versions */ }
const sqlite = DatabaseSync ? describe : describe.skip;

sqlite('shared guide and live filters', () => {
  const defaults = {
    enabledSourceIds: ['a', 'b'], nativeCategoryIds: [], explicitStreamIds: [], isCategoryFiltered: false,
  };
  function query(options: Partial<Parameters<typeof liveSearchScope>[0]> = {}) {
    const db = new DatabaseSync!(':memory:');
    db.exec(`
      CREATE TABLE channels(stream_id TEXT PRIMARY KEY, source_id TEXT, enabled INTEGER);
      CREATE TABLE channel_categories(stream_id TEXT,category_id TEXT,PRIMARY KEY(stream_id, category_id));
      CREATE TABLE categories(category_id TEXT PRIMARY KEY,source_id TEXT,enabled INTEGER);
      CREATE TABLE playlist_category_links(category_id TEXT,source_id TEXT);
      CREATE TABLE playlist_individual_channels(stream_id TEXT);
      INSERT INTO channels VALUES ('1','a',1),('2','a',1),('3','b',1),('4','a',0),
        ('5','a',1),('6','b',1),('7','disabled',1),('8','a',1),('9','a',1);
      INSERT INTO categories VALUES ('on','a',1),('off','a',0),('linked','b',0);
      INSERT INTO channel_categories VALUES ('1','on'),('1','off'),('2','off'),('3','linked'),('4','on'),
        ('5','off'),('7','off'),('8','missing');
      INSERT INTO playlist_category_links VALUES ('linked','b');
      INSERT INTO playlist_individual_channels VALUES('5'),('6'),('7');
    `);
    const scope = liveSearchScope({ ...defaults, ...options });
    const results = db.prepare('SELECT c.stream_id FROM channels c WHERE ' + scope.sql + ' ORDER BY 1')
      .all(...scope.params).map((r: any) => r.stream_id);
    db.close();
    return results;
  }

  it('respects disabled rows and includes uncategorized, moved and linked channels once', () => {
    expect(query()).toEqual(['1','3','5','6','8','9']);
    expect(query({ sourceIds: ['a'] })).toEqual(['1','5','8','9']);
    expect(query({ sourceIds: [] })).toEqual([]);
  });
  it('allows cross-source manual additions but never a disabled source', () => {
    expect(query({ sourceIds: ['a'], isCategoryFiltered: true, nativeCategoryIds: ['on'],
      explicitStreamIds: ['6', '7'] })).toEqual(['1','6']);
    expect(query({ isCategoryFiltered: true })).toEqual([]);
  });
  it('handles large selections above the SQLite parameter limit', () => {
    const ids = Array.from({length: 36000}, (_,i) => 'ch-' + i);
    expect(query({isCategoryFiltered: true, nativeCategoryIds: [...ids, 'on'],
      explicitStreamIds:[...ids, '6']})).toEqual(['1','6']);
  });
});
