import { getSearchVariants, matchesSearch } from '../utils/searchNormalization';

export interface VodCredit {
  tmdbId?: number;
  originalName?: string;
}

export function creditFromMeta(meta: { id: string; originalName?: string }): VodCredit {
  const match = /^tmdb:(\d+)$/.exec(meta.id);
  return { tmdbId: match ? Number(match[1]) : undefined, originalName: meta.originalName?.trim() };
}

export function matchesLocalTitle(title: string, search: string, credit?: VodCredit) {
  return matchesSearch(title, search) || (!!credit?.originalName && matchesSearch(title, credit.originalName));
}

// Keep the category check scoped to the enabled source. The indexed category
// lookup avoids binding thousands of IDs or materializing DISTINCT media rows.
export function vodBrowseQuery(
  type: 'movie' | 'series',
  enabled: ReadonlySet<string>,
  categoryId: string | null,
  sort: 'name' | 'added' | 'popularity',
  search?: string,
  credit?: VodCredit,
) {
  const series = type === 'series';
  const params: (number | string)[] = [JSON.stringify([...enabled]), type];
  const array = "CASE WHEN json_valid(v.category_ids) THEN v.category_ids ELSE '[]' END";
  const single = series ? ' AND v.category_id IS NULL AND v._stalker_category IS NULL' : '';
  const orphan = categoryId ? '0' : `(json_array_length(${array}) = 0${single})`;
  const selected = categoryId ? ' AND c.category_id = ?' : '';
  if (categoryId) params.push(categoryId);

  let where = `v.source_id IN (SELECT value FROM json_each(?))
    AND (${orphan} OR EXISTS (
      SELECT 1 FROM json_each(${array}) AS a
      JOIN vodCategories AS c ON c.category_id = CAST(a.value AS TEXT)
      WHERE c.source_id = v.source_id AND c.type = ? AND COALESCE(c.enabled, 1) = 1${selected}
    )`;
  if (series) {
    where += ` OR EXISTS (
      SELECT 1 FROM vodCategories AS c
      WHERE c.category_id IN (v.category_id, v._stalker_category)
        AND c.source_id = v.source_id AND c.type = 'series' AND COALESCE(c.enabled, 1) = 1${selected}
    )`;
    if (categoryId) params.push(categoryId);
  }
  where += ')';

  if (search?.trim()) {
    const alternatives: string[] = [];
    if (credit?.tmdbId && Number.isSafeInteger(credit.tmdbId)) {
      alternatives.push('v.tmdb_id = ?');
      params.push(credit.tmdbId);
    }
    const names = new Set([search.trim(), credit?.originalName?.trim()]);
    for (const name of names) {
      if (!name) continue;
      const words = name.split(/\s+/).filter(Boolean).slice(0, 40);
      const clauses = words.map(word => {
        const fields = getSearchVariants(word).map(variant => {
          const escaped = variant.replace(/[!%_]/g, '!$&');
          params.push('%' + escaped + '%', '%' + escaped + '%');
          return "v.name LIKE ? ESCAPE '!' OR v.title LIKE ? ESCAPE '!'";
        });
        return '(' + fields.join(' OR ') + ')';
      });
      alternatives.push('(' + clauses.join(' AND ') + ')');
    }
    where += ' AND (' + alternatives.join(' OR ') + ')';
  }

  const order = sort === 'added' ? 'added DESC' : sort === 'popularity' ? 'popularity DESC' : 'name ASC';
  const table = series ? 'vodSeries' : 'vodMovies';
  return { sql: `SELECT v.* FROM ${table} v WHERE ${where} ORDER BY v.${order}`, params };
}
