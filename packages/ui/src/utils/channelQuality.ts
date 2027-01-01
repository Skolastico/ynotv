import type { StoredChannel } from '../db';

// Only remove whole quality/codec tokens. A channel can itself contain "HD"
// (e.g. HDNet), or a number that distinguishes it from a sister channel.
const QUALITY = /(^|[\s\[\](){}/|_:·-])(?:full[ -]?hd|ultra[ -]?hd|[48]k|uhd|fhd|hd|sd|hevc|avc|[hx]\.?26[45]|2160[pi]?|1080[pi]?|720[pi]?|(?:25|30|50|60)\s?fps|ᴴᴰ)(?=$|[\s\[\](){}/|_:·-])/gi;

export function stripQualityTags(name: string) {
  const clean = name.replace(QUALITY, '$1');
  if (clean === name) return name;
  return clean.replace(/\[\s*\]|\(\s*\)|\{\s*\}/g, '')
    .replace(/^[\s|:·/_-]+|[\s|:·/_-]+$/g, '').replace(/\s{2,}/g, ' ').trim() || name;
}

export interface QualityMember {
  group_id: string;
  stream_id: string;
  priority: number;
  resolution_width?: number | null;
  resolution_height?: number | null;
  video_bitrate_kbps?: number | null;
  bitrate_kbps?: number | null;
}

function bitrate(member: QualityMember) {
  return member.video_bitrate_kbps || member.bitrate_kbps || 0;
}

export function compareQuality(a: QualityMember, b: QualityMember) {
  return (b.resolution_height || 0) - (a.resolution_height || 0)
    || (b.resolution_width || 0) - (a.resolution_width || 0)
    || bitrate(b) - bitrate(a)
    || a.priority - b.priority;
}

export function variantLabel(name: string, member: QualityMember) {
  const height = member.resolution_height || 0;
  const rate = bitrate(member);
  const measured = [height && height + 'p', rate && (rate / 1000).toFixed(1) + ' Mb/s'].filter(Boolean);
  return [name, ...measured].join(' · ');
}

type Choice = { channel: StoredChannel; label: string };
// Presentation-only links: never serialize sibling URLs in recents or backups.
const choices = new WeakMap<StoredChannel, Choice[]>();
export const channelChoices = (row: StoredChannel) => choices.get(row);
export function representsStream(row: StoredChannel, id?: string) {
  return row.stream_id === id || !!choices.get(row)?.some(entry => entry.channel.stream_id === id);
}

/** Navigate by displayed row, including when a different quality is playing. */
export function adjacentChannel(
  rows: StoredChannel[], playing: string, step: -1 | 1, anchor?: string,
): StoredChannel | undefined {
  let index = anchor ? rows.findIndex(row => representsStream(row, anchor)) : -1;
  if (index < 0) index = rows.findIndex(row => representsStream(row, playing));
  return index < 0 ? undefined : rows[(index + step + rows.length) % rows.length];
}

export function presentChannels(
  channels: StoredChannel[],
  members: QualityMember[],
  preferTested: boolean,
  stripTags: boolean,
): StoredChannel[] {
  if (!members.length && !stripTags) return channels;
  const index = new Map(members.map(m => [m.stream_id, m]));
  const groups = new Map<string, { channel: StoredChannel; member: QualityMember }[]>();
  const result: StoredChannel[] = [];
  const clean = (ch: StoredChannel) => stripTags ? { ...ch, alias: stripQualityTags(ch.alias || ch.name) } : ch;
  for (const channel of channels) {
    const member = index.get(channel.stream_id);
    if (!member) continue;
    const siblings = groups.get(member.group_id);
    if (siblings) siblings.push({ channel, member });
    else groups.set(member.group_id, [{ channel, member }]);
  }
  for (const channel of channels) {
    const member = index.get(channel.stream_id);
    const group = member && groups.get(member.group_id);
    if (!group || group.length < 2) {
      result.push(clean(channel));
      continue;
    }
    if (group[0].channel !== channel) continue;
    const ordered = [...group].sort((a, b) => preferTested
      ? compareQuality(a.member, b.member) : a.member.priority - b.member.priority);
    const row = { ...clean(ordered[0].channel) };
    choices.set(row, ordered.map(({ channel: variant, member }) => ({
      channel: variant, label: variantLabel(variant.name, member),
    })));
    result.push(row);
  }
  return result;
}
