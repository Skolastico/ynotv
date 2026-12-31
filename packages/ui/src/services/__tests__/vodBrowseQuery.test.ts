import { describe, expect, it } from 'vitest';
import { creditFromMeta, vodBrowseQuery } from '../vodBrowseQuery';

let DatabaseSync: (new (path: string) => any) | undefined;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { /* Node <22.5 */ }
const sqlite = DatabaseSync ? describe : describe.skip;

sqlite('VOD browsing and translated actor credits', () => {
  function run(type: 'movie' | 'series', category: string | null, search?: string, credit?: ReturnType<typeof creditFromMeta>) {
    const db = new DatabaseSync!(':memory:');
    db.exec(`
      CREATE TABLE vodCategories(category_id TEXT PRIMARY KEY, source_id TEXT, type TEXT, enabled INTEGER);
      INSERT INTO vodCategories VALUES ('a','src','movie',1),('b','src','movie',0),('c','src','series',1),('d','other','movie',1);
      CREATE TABLE vodMovies(source_id TEXT, category_ids TEXT, name TEXT, title TEXT, tmdb_id INTEGER);
      INSERT INTO vodMovies VALUES
        ('src','["a","a"]','The Invisible Man',NULL,NULL),
        ('src','["a"]','الرجل الخفي',NULL,NULL),
        ('src','["a"]','O Homem Invisível',NULL,570670),
        ('src','["b"]','Disabled',NULL,570670),
        ('src','["d"]','Wrong provider',NULL,570670),
        ('src','invalid','Unsorted',NULL,NULL),
        ('other',NULL,'Other orphan',NULL,570670);
      CREATE TABLE vodSeries(source_id TEXT, category_ids TEXT, name TEXT, title TEXT, tmdb_id INTEGER, category_id TEXT, _stalker_category TEXT);
      INSERT INTO vodSeries VALUES
        ('src',NULL,'Series',NULL,42,NULL,'c'),('other',NULL,'Hidden',NULL,42,NULL,NULL);
    `);
    const { sql, params } = vodBrowseQuery(type, new Set(['src']), category, 'name', search, credit);
    try { return db.prepare(sql).all(...params).map((r: any) => r.name); }
    finally { db.close(); }
  }

  it('matches the localized, original or stable TMDB identifier without duplicates', () => {
    const credit = creditFromMeta({ id: 'tmdb:570670', originalName: 'The Invisible Man' });
    expect(run('movie', null, 'الرجل الخفي', credit)).toEqual(['O Homem Invisível', 'The Invisible Man', 'الرجل الخفي']);
    expect(run('movie', null, 'الرجل الخفي')).toEqual(['الرجل الخفي']);
  });

  it('keeps provider, category and literal text filters, even for broken category JSON', () => {
    expect(run('movie', null)).toHaveLength(4);
    expect(run('movie', 'a')).toHaveLength(3);
    expect(run('movie', 'b')).toEqual([]);
    expect(run('movie', null, '%')).toEqual([]);
    expect(run('series', 'c', 'مسلسل', { tmdbId: 42 })).toEqual(['Series']);
    expect(run('series', null)).toEqual(['Series']);
  });
});
