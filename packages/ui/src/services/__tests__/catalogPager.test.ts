import { describe, expect, it } from 'vitest';
import { CatalogPager } from '../catalogPager';

const film = (id: string, type = 'movie') => ({ id, type, name: id });

describe('catalog pagination', () => {
  it('stops a provider that ignores the offset, including within-page duplicates', () => {
    const page = new CatalogPager();
    const row = [film('a'), film('b'), film('b')];
    expect(page.begin()).toBe(0);
    expect(page.begin()).toBeUndefined();
    expect(page.accept(row)).toEqual(row.slice(0, 2));
    expect(page.begin()).toBe(3);
    expect(page.accept(row)).toEqual([]);
    expect(page.begin()).toBeUndefined();
  });

  it('keeps new titles on overlapping pages, honors cursors, and permits retries', () => {
    const page = new CatalogPager();
    page.begin();
    page.accept([film('a'), film('a', 'tv')], 50);
    expect(page.begin()).toBe(50);
    page.finish();
    expect(page.begin()).toBe(50);
    expect(page.accept([film('a', 'series'), film('b')], 50)).toEqual([film('b')]);
    expect(page.hasMore).toBe(false);
  });

  it('never requests a second page for a finite set', () => {
    const page = new CatalogPager();
    page.begin();
    expect(page.accept([film('one')], 0)).toHaveLength(1);
    expect(page.begin()).toBeUndefined();
  });
});
