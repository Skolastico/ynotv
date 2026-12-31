/**
 * M3U Playlist Parser
 *
 * Parses M3U/M3U8 playlists with EXTINF metadata.
 * M3U playlist parser for IPTV channel lists.
 *
 * M3U Format:
 * #EXTM3U url-tvg="http://epg.url/xmltv.xml"
 * #EXTINF:-1 tvg-id="channel1" tvg-name="Channel One" tvg-logo="http://logo.png" group-title="News",Channel One
 * http://stream.url/live/123.ts
 */

import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import type { Channel, Category } from '@ynotv/core';

const XTREAM_STREAM_ID_RE = /\/live\/[^/]+\/[^/]+\/(\d+)(?:\.(?:ts|m3u8|m3u))?/i;

/**
 * Generate a stable hash from a string (DJB2 algorithm)
 * Returns a short alphanumeric hash for use in IDs
 */
function stableHash(str: string): string {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) + str.charCodeAt(i); // hash * 33 + c
  }
  // Convert to base36 (alphanumeric) and take first 8 chars
  return Math.abs(hash).toString(36).substring(0, 8);
}

/**
 * Extract Xtream stream_id from a channel URL.
 * Xtream URLs follow the pattern: /live/{username}/{password}/{stream_id}.ts
 */
export function extractXtreamStreamId(url: string): string | null {
  const match = XTREAM_STREAM_ID_RE.exec(url);
  return match ? match[1] : null;
}

/**
 * Generate a stable stream_id for a channel
 * Uses tvg-id if available, otherwise falls back to URL hash
 * This ensures favorites, custom groups, and EPG remain matched after re-sync
 */
function generateStableStreamId(
  sourceId: string,
  tvgId: string,
  url: string,
  seenIds: Set<string>,
  nextSuffix: Map<string, number>
): string {
  // Sanitize tvg-id for use in ID (remove special chars)
  const sanitizedTvgId = tvgId ? tvgId.replace(/[^a-zA-Z0-9._-]/g, '_') : '';

  let uniqueId: string;
  if (sanitizedTvgId) {
    const baseId = `${sourceId}_${sanitizedTvgId}`;

    // If this tvg-id hasn't been seen yet, use it directly
    if (!seenIds.has(baseId)) {
      seenIds.add(baseId);
      return baseId;
    }

    // Tvg-id collision - add URL hash suffix to make it unique but stable
    // This handles cases like multiple ESPN backup channels with same tvg-id
    uniqueId = `${baseId}_${stableHash(url)}`;
  } else {
    uniqueId = `${sourceId}_url_${stableHash(url)}`;
  }

  if (!seenIds.has(uniqueId)) {
    seenIds.add(uniqueId);
    return uniqueId;
  }

  // Repeated placeholder URLs can occur thousands of times. Resume at the
  // next suffix, still checking for IDs occupied by literal tvg-id values.
  let counter = nextSuffix.get(uniqueId) ?? 1;
  let finalId: string;
  do {
    finalId = `${uniqueId}_${counter++}`;
  } while (seenIds.has(finalId));
  nextSuffix.set(uniqueId, counter);
  seenIds.add(finalId);
  return finalId;
}

export interface M3UParseResult {
  channels: Channel[];
  categories: Category[];
  epgUrl: string | null;
}

interface ExtInfMetadata extends CatchupSettings {
  tvgId: string;
  tvgName: string;
  tvgLogo: string;
  tvgChno: number | null;  // Channel number for ordering
  groupTitle: string;
  radio: boolean;
  displayName: string;
}

interface CatchupSettings {
  catchupType?: string;
  catchupDays?: number;
  catchupSource?: string;
  tvArchive: boolean;
}

/**
 * Compile each attribute's patterns once. Keep alias order and the original
 * double-quoted, single-quoted, then unquoted precedence for repeated keys.
 */
function attributeReader(...keys: string[]) {
  const patterns = keys.flatMap(key => [
    new RegExp(`${key}\\s*=\\s*"([^"]*)"`, 'i'),
    new RegExp(`${key}\\s*=\\s*'([^']*)'`, 'i'),
    new RegExp(`${key}\\s*=\\s*([^\\s,"]+)`, 'i'),
  ]);
  return (text: string): string => {
    for (const pattern of patterns) {
      const match = pattern.exec(text);
      if (match) return match[1].trim();
    }
    return '';
  };
}

const readEpgUrl = attributeReader('url-tvg', 'x-tvg-url');
const readTvgId = attributeReader('tvg-id');
const readTvgName = attributeReader('tvg-name');
const readTvgLogo = attributeReader('tvg-logo', 'tvg-icon', 'logo');
const readRadio = attributeReader('radio', 'tvg-type');
const readGroup = attributeReader('group-title', 'group');
const readChannelNumber = attributeReader('tvg-chno', 'tvg-ch', 'channel-id');
const readCatchupType = attributeReader('catchup', 'catchup-type', 'catchup-mode');
const readCatchupDays = attributeReader('catchup-days', 'catchup-days-max', 'catchup-range');
const readCatchupSource = attributeReader('catchup-source', 'catchup-url');
const readTimeshift = attributeReader('timeshift', 'tvg-shift');

function applyCatchup(line: string, settings: CatchupSettings): void {
  // Most rows omit every catchup tag. Avoid probing each possible alias.
  if (!/catchup|timeshift|tvg-shift/i.test(line)) return;

  const catchupType = readCatchupType(line);
  if (catchupType) {
    settings.tvArchive = true;
    settings.catchupType = catchupType;
  }

  const days = parseInt(readCatchupDays(line), 10);
  if (days > 0) {
    settings.tvArchive = true;
    settings.catchupDays = days;
  }

  const catchupSource = readCatchupSource(line);
  if (catchupSource) {
    settings.tvArchive = true;
    settings.catchupSource = catchupSource;
  }

  if (!settings.tvArchive && parseInt(readTimeshift(line), 10) > 0) {
    settings.tvArchive = true;
    settings.catchupType = 'shift';
  }
}

/**
 * Parse an M3U playlist content
 */
export function parseM3U(content: string, sourceId: string, radioPlaylist = false, playlistUrl?: string): M3UParseResult {
  const channels: Channel[] = [];
  const categoriesMap = new Map<string, Category>();
  const categoryIdsByName = new Map<string, string>();

  let epgUrl: string | null = null;
  let headerCatchup: CatchupSettings = { tvArchive: false };
  let currentMetadata: ExtInfMetadata | null = null;
  let channelCounter = 0;

  // Track seen stream_ids to handle duplicates (e.g., multiple channels with same tvg-id)
  const seenStreamIds = new Set<string>();
  const nextSuffix = new Map<string, number>();

  // Scan in place instead of allocating two arrays of every playlist line.
  let cursor = 0;
  while (cursor < content.length) {
    const newline = content.indexOf('\n', cursor);
    const end = newline === -1 ? content.length : newline;
    let line = content.slice(cursor, end).trim();
    cursor = end + 1;

    // Skip empty lines
    if (!line) continue;

    // Parse header for EPG URL and global catchup defaults
    if (line.startsWith('#EXTM3U')) {
      epgUrl = readEpgUrl(line) || null;
      headerCatchup = { tvArchive: false };
      applyCatchup(line, headerCatchup);
      continue;
    }

    // Parse EXTINF line
    if (line.startsWith('#EXTINF:')) {
      currentMetadata = parseExtInf(line, headerCatchup);
      continue;
    }

    // Skip other comments/directives
    if (line.startsWith('#')) {
      continue;
    }

    // NAS playlists may be relative to a redirected HTTP response. Exclude drive
    // names, file: links, unsupported schemes and arbitrary text between records.
    if (currentMetadata && playlistUrl && !/^[a-z][\w+.-]*:/i.test(line) && !line.includes('\\')
        && (line.includes('/') || /\.(?:ts|m3u8|mp4|mkv|aac|mp3)(?:[?#]|$)/i.test(line))) {
      try {
        const absolute = new URL(line, playlistUrl);
        if (/^https?:$/.test(absolute.protocol)) line = absolute.href;
      } catch { /* Invalid lines are skipped below. */ }
    }
    // This should be a URL - create channel if we have metadata
    if (currentMetadata && /^(?:https?|rtmp|rtp|udp|rtsp):\/\/\S/i.test(line)) {
      channelCounter++;

      // Generate stable stream_id that persists across re-syncs
      const streamId = generateStableStreamId(
        sourceId,
        currentMetadata.tvgId,
        line,
        seenStreamIds,
        nextSuffix
      );

      // Create category if needed — use "Uncategorized" when group-title is missing
      const categoryName = currentMetadata.groupTitle || 'Uncategorized';
      const genres = radioPlaylist ? categoryName.split(',').map(g => g.trim()).filter(Boolean) : [categoryName];
      if (!genres.length) genres.push('Uncategorized');
      const categoryIds: string[] = [];
      for (const name of genres) {
        let categoryId = categoryIdsByName.get(name);
        if (categoryId === undefined) {
          categoryId = createCategoryId(sourceId, name);
          categoryIdsByName.set(name, categoryId);
          if (!categoriesMap.has(categoryId)) {
            categoriesMap.set(categoryId, {
              category_id: categoryId, category_name: name,
              source_id: sourceId, display_order: categoriesMap.size,
            });
          }
        }
        if (!categoryIds.includes(categoryId)) categoryIds.push(categoryId);
      }

      // Create channel with stable stream_id
      const channel: Channel = {
        stream_id: streamId,
        name: currentMetadata.displayName || currentMetadata.tvgName || `Channel ${channelCounter}`,
        stream_icon: currentMetadata.tvgLogo || '',
        epg_channel_id: currentMetadata.tvgId || '',
        category_ids: categoryIds,
        direct_url: line,
        ...((radioPlaylist || currentMetadata.radio || /^radio$/i.test(categoryName)
          || /\.(?:mp3|aac|ogg|opus|flac)$/i.test(line.split(/[?#]/, 1)[0])) && { stream_type: 'radio' }),
        source_id: sourceId,
        tv_archive: currentMetadata.tvArchive ? 1 : 0,
        provider_order: channelCounter - 1, // 0-based position in M3U file
        ...(currentMetadata.tvgChno !== null && { channel_num: currentMetadata.tvgChno }),
        xtream_stream_id: extractXtreamStreamId(line) || undefined,
        catchup_type: currentMetadata.catchupType,
        catchup_source: currentMetadata.catchupSource,
        catchup_days: currentMetadata.catchupDays,
      };

      channels.push(channel);
      currentMetadata = null;
    }
  }

  return {
    channels,
    categories: Array.from(categoriesMap.values()),
    epgUrl,
  };
}

/** Parse #EXTINF:duration key="value" key="value"...,Display Name */
function parseExtInf(line: string, header: CatchupSettings): ExtInfMetadata {
  // A station name and a quoted attribute can both contain commas.
  let comma = -1;
  let quote = '';
  let previous = '';
  for (let i = 8; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === ',') {
      comma = i;
      break;
    } else if ((ch === '"' || ch === "'") && previous === '=') {
      quote = ch;
    }
    if (ch !== ' ' && ch !== '\t') previous = ch;
  }
  if (quote) comma = line.lastIndexOf(',');
  const attrs = comma === -1 ? line.slice(8) : line.slice(8, comma);
  const channelNumber = /tvg-ch|channel-id/i.test(attrs)
    ? parseInt(readChannelNumber(attrs), 10)
    : NaN;
  const metadata: ExtInfMetadata = {
    tvgId: readTvgId(attrs),
    tvgName: readTvgName(attrs),
    tvgLogo: readTvgLogo(attrs),
    tvgChno: Number.isNaN(channelNumber) ? null : channelNumber,
    groupTitle: readGroup(attrs),
    radio: /^(?:true|1|yes|radio)$/i.test(readRadio(attrs)),
    displayName: comma === -1 ? '' : line.slice(comma + 1).trim(),
    tvArchive: header.tvArchive,
    catchupType: header.catchupType,
    catchupDays: header.catchupDays,
    catchupSource: header.catchupSource,
  };
  applyCatchup(attrs, metadata);
  return metadata;
}

/**
 * Create a category ID from source and group name
 */
function createCategoryId(sourceId: string, groupTitle: string): string {
  if (!groupTitle) return '';

  // Slugify the group title
  const slug = groupTitle
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');

  return `${sourceId}_${slug || `category-${stableHash(groupTitle)}`}`;
}

/**
 * Fetch and parse an M3U playlist from URL
 */
export async function fetchAndParseM3U(url: string, sourceId: string, userAgent?: string): Promise<M3UParseResult> {
  const radioPlaylist = url.startsWith('https://iprd-org.github.io/iprd/site_data/');
  const headers: Record<string, string> = {};
  headers['User-Agent'] = userAgent || 'VLC/3.0.18 LibVLC/3.0.18';

  // Tauri Environment
  if (typeof window !== 'undefined' && (window as any).__TAURI__) {
    const response = await tauriFetch(url, { method: 'GET', headers, connectTimeout: 8000, signal: AbortSignal.timeout(180_000) });
    if (!response.ok) {
      throw new Error(`Failed to fetch M3U: ${response.status} ${response.statusText}`);
    }
    const content = await response.text();
    return parseM3U(content, sourceId, radioPlaylist, response.url || url);
  }

  // Use Electron's fetch proxy if available (bypasses CORS + SSRF protection)
  if (typeof window !== 'undefined' && window.fetchProxy) {
    const result = await window.fetchProxy.fetch(url, { headers });
    if (!result.success || !result.data) {
      throw new Error(result.error || 'Failed to fetch M3U');
    }
    if (!result.data.ok) {
      throw new Error(`Failed to fetch M3U: ${result.data.status} ${result.data.statusText}`);
    }
    return parseM3U(result.data.text, sourceId, radioPlaylist, url);
  }

  // Fallback to regular fetch (Node.js or when CORS is not an issue)
  const response = await fetch(url, { headers });

  if (!response.ok) {
    throw new Error(`Failed to fetch M3U: ${response.status} ${response.statusText}`);
  }

  const content = await response.text();
  return parseM3U(content, sourceId, radioPlaylist, response.url || url);
}
