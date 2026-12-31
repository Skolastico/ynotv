import type { StoredChannel } from '../db';

function field(text?: string) {
  return (text ?? '').replace(/[\r\n\u0000-\u001f"]/g, ' ').trim();
}

type Favorite = Pick<StoredChannel, 'stream_id' | 'name' | 'alias' | 'fav_order' | 'direct_url' | 'stream_icon' | 'epg_channel_id' | 'stream_type'>;

// Export only directly playable addresses. Portal commands require a session
// and exchanging them for a temporary token would make a misleading backup.
export function favoritePlaylist(items: Favorite[], group: string) {
  const lines = ['#EXTM3U'];
  const ids = new Set<string>();
  const ordered = [...items].sort((a, b) =>
    (a.fav_order ?? Infinity) - (b.fav_order ?? Infinity) || (a.alias || a.name).localeCompare(b.alias || b.name));
  for (const channel of ordered) {
    const url = channel.direct_url?.trim();
    if (!url || !/^(?:https?|rtmp|rtsp|rtp|udp):\/\/\S/i.test(url) ||
        /[\u0000-\u001f]/.test(url) || ids.has(channel.stream_id)) continue;
    ids.add(channel.stream_id);
    const name = field(channel.alias || channel.name);
    const logo = /^https?:\/\//i.test(channel.stream_icon || '') ? field(channel.stream_icon) : '';
    const radio = channel.stream_type === 'radio' ? ' radio="true"' : '';
    lines.push(`#EXTINF:-1 tvg-id="${field(channel.epg_channel_id)}" tvg-logo="${logo}" group-title="${field(group)}"${radio},${name}`, url);
  }
  return { content: lines.join('\n') + '\n', count: ids.size, skipped: items.length - ids.size };
}
