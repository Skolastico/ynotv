import { describe, expect, it } from 'vitest';
import { buildSearchQueryClauses, cyrillicToLatin, getSearchVariants, latinToCyrillic, matchesSearch, normalizeText } from '../searchNormalization';

// Preserve the previous exhaustive comparison, with both directions of
// transliteration including Latin aliases that collapse to the same spelling.
function reference(target: string, query: string) {
  if (!query.trim()) return true;
  if (!target) return false;
  const value = normalizeText(target);
  const latin = cyrillicToLatin(value);
  const cyrillic = latinToCyrillic(value);
  return query.trim().split(/\s+/).every(word => {
    const n = normalizeText(word);
    const l = cyrillicToLatin(n);
    const c = latinToCyrillic(n);
    return value.includes(n) || latin.includes(n) || cyrillic.includes(n) ||
      value.includes(l) || latin.includes(l) || value.includes(c) || cyrillic.includes(c);
  });
}

describe('multilingual search', () => {
  it('preserves matching across scripts, accents, numbers and successive searches', () => {
    const targets = ['Televisão 24', 'Москва HD', 'НОВОСТИ', 'Ação HD', 'São Tomé', 'Київ', 'Канал 1', 'AьB', 'Åland', 'KH', ''];
    for (const query of ['  ', 'sao', 'новости', 'hd acao', 'kanal 1', '24', 'A', 'ab', 'Москва hd', 'moskva', 'h', 'київ', 'acao']) {
      for (const text of targets) expect(matchesSearch(text, query)).toBe(reference(text, query));
    }
    expect(matchesSearch(null, 'HD')).toBe(false);
    expect(matchesSearch(undefined, '')).toBe(true);
    expect(cyrillicToLatin('щ Ж Ё')).toBe('shch Zh E');
    expect(latinToCyrillic('Shch kh')).toBe('щ х');
  });

  it('folds only ASCII duplicates in SQLite LIKE clauses', () => {
    const variants = getSearchVariants('News');
    expect(variants.filter(v => v.toLowerCase() === 'news')).toEqual(['News']);
    expect(getSearchVariants('Канал')).toEqual(expect.arrayContaining(['Канал', 'канал', 'КАНАЛ']));
    const { sql, params } = buildSearchQueryClauses('title', 'News 24');
    expect(sql).toContain(' AND ');
    expect(sql.match(/\?/g)?.length).toBe(params.length);
    expect(params).toContain('%24%');
  });
});
