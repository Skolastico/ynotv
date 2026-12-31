interface LiveSearchFilter {
  enabledSourceIds: string[];
  sourceIds?: string[];
  nativeCategoryIds: string[];
  explicitStreamIds: string[];
  isCategoryFiltered: boolean;
}

// Both live and programme search use this predicate with "channels c".
// Stay in SQLite for an unrestricted search. Explicit selections are JSON
// parameters, so a custom playlist can't exceed the SQL variable limit.
export function liveSearchScope(filter: LiveSearchFilter) {
  const params: string[] = [];
  const inList = (field: string, values: readonly string[]) => {
    params.push(JSON.stringify(values));
    return `${field} IN (SELECT value FROM json_each(?))`;
  };
  const clauses = [inList('c.source_id', filter.enabledSourceIds),
    "COALESCE(c.enabled, 1) NOT IN (0, '0', 'false')"];
  const { nativeCategoryIds, explicitStreamIds, sourceIds, isCategoryFiltered } = filter;
  if (isCategoryFiltered) {
    const included = [];
    if (nativeCategoryIds.length) {
      const bySource = sourceIds ? inList('c.source_id', sourceIds) + ' AND ' : '';
      included.push(`(${bySource}EXISTS (
        SELECT 1 FROM channel_categories cc
        WHERE cc.stream_id = c.stream_id AND ${inList('cc.category_id', nativeCategoryIds)}
      ))`);
    }
    // A channel can be added to a playlist belonging to a different source.
    if (explicitStreamIds.length) included.push(inList('c.stream_id', explicitStreamIds));
    clauses.push(included.length ? '(' + included.join(' OR ') + ')' : '0');
  } else {
    if (sourceIds) clauses.push(inList('c.source_id', sourceIds));
    clauses.push(`(
      NOT EXISTS (SELECT 1 FROM channel_categories cc WHERE cc.stream_id = c.stream_id)
      OR EXISTS (
        SELECT 1 FROM channel_categories cc
        LEFT JOIN categories g ON g.category_id = cc.category_id AND g.source_id = c.source_id
        WHERE cc.stream_id = c.stream_id AND (
          COALESCE(g.enabled, 1) NOT IN (0, '0', 'false')
          OR EXISTS (SELECT 1 FROM playlist_category_links l
                     WHERE l.category_id = cc.category_id AND l.source_id = c.source_id)
        )
      )
      OR EXISTS (SELECT 1 FROM playlist_individual_channels m WHERE m.stream_id = c.stream_id)
    )`);
  }
  return { sql: clauses.join(' AND '), params };
}
