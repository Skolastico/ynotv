import { db, type StoredChannel } from '../db';
import { normalizeRow } from '../db/sqlite-adapter';
import { buildSearchQueryClauses } from '../utils/searchNormalization';

interface GroupFilter {
  sources?: readonly string[];
  categories?: readonly string[];
  members?: readonly string[];
  includeHidden?: boolean;
  query?: string;
  limit?: number;
}

// Preserve the provider data on disk. A manually moved channel may now be
// visible under a different category even when its native category is hidden.
// Existing members remain manageable after a category is disabled.
export function groupChannelQuery(filter: GroupFilter) {
  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (filter.sources) {
    conditions.push('c.source_id IN (SELECT value FROM json_each(?))');
    params.push(JSON.stringify(filter.sources));
  }
  if (filter.members) {
    conditions.push('c.stream_id IN (SELECT value FROM json_each(?))');
    params.push(JSON.stringify(filter.members));
  }
  if (!filter.includeHidden) {
    conditions.push("COALESCE(c.enabled, 1) NOT IN (0, '0', 'false')");
  }
  if (filter.query?.trim()) {
    const words = buildSearchQueryClauses("(COALESCE(c.alias, '') || ' ' || c.name)", filter.query);
    conditions.push(words.sql);
    params.push(...words.params);
  }

  const visible = "COALESCE(cat.enabled, 1) NOT IN (0, '0', 'false')";
  const assignments = `
      SELECT m.parent_category_id AS id
      FROM playlist_individual_channels m
      LEFT JOIN categories cat ON cat.category_id = m.parent_category_id
      WHERE m.stream_id = c.stream_id AND m.parent_category_id IS NOT NULL AND ${visible}
      UNION ALL
      SELECT cc.category_id AS id FROM channel_categories cc
      LEFT JOIN categories cat ON cat.category_id = cc.category_id AND cat.source_id = cc.source_id
      WHERE cc.stream_id = c.stream_id AND ${visible}`;
  if (filter.categories?.length) {
    conditions.push(`EXISTS (SELECT 1 FROM (${assignments}) WHERE id IN (SELECT value FROM json_each(?)))`);
    params.push(JSON.stringify(filter.categories));
  } else if (!filter.includeHidden) {
    conditions.push(`(NOT EXISTS (SELECT 1 FROM channel_categories cc WHERE cc.stream_id = c.stream_id)
      OR EXISTS (${assignments}))`);
  }

  let sql = `SELECT c.*, (SELECT json_group_array(DISTINCT id) FROM (${assignments})) AS group_categories
    FROM channels c WHERE ${conditions.join(' AND ')}`;
  if (filter.limit != null && filter.limit > 0) {
    sql += ' LIMIT ?';
    params.push(filter.limit);
  }
  return { sql, params };
}

export async function readGroupChannels(filter: GroupFilter): Promise<StoredChannel[]> {
  const { sql, params } = groupChannelQuery(filter);
  const rows = await db.query<StoredChannel & { group_categories: string }>(sql, params);
  return rows.map(({ group_categories, ...row }) => {
    const channel = normalizeRow(row, 'channels') as StoredChannel;
    const ids: string[] = JSON.parse(group_categories);
    if (ids.length) channel.category_ids = ids;
    return channel;
  });
}
