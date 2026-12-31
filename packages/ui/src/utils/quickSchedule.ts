import type { DvrSchedule, StoredChannel } from '../db';

export function quickSchedule(
  channel: Pick<StoredChannel, 'stream_id' | 'source_id' | 'direct_url' | 'name'>,
  title: string,
  durationSeconds: number,
  now: number
): Omit<DvrSchedule, 'id' | 'created_at' | 'status'> {
  return {
    source_id: channel.source_id,
    channel_id: channel.stream_id,
    channel_name: channel.name,
    program_title: title,
    scheduled_start: now,
    scheduled_end: durationSeconds > 0 ? now + durationSeconds : 0,
    start_padding_sec: 0,
    end_padding_sec: 0,
    stream_url: channel.direct_url?.startsWith('stalker_') ? undefined : channel.direct_url,
  };
}
