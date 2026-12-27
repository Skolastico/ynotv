import { describe, expect, it, vi } from 'vitest';
import { readSources } from '../useChannels';
import { sameRecordings, type RecordingInfo } from '../useActiveRecordings';
import { dbEvents } from '../../db/sqlite-adapter';

describe('guide refresh', () => {
  it('coalesces overlapping source reads, with no reuse across a change or after completion', async () => {
    const original = window.storage;
    const getSources = vi.fn(async () => ({ success: true, data: [] }));
    window.storage = { ...original, getSources };
    try {
      const first = readSources(1);
      expect(readSources(1)).toBe(first);
      const changed = readSources(2);
      expect(changed).not.toBe(first);
      dbEvents.notify('sourcesMeta', 'update');
      const synced = readSources(2);
      expect(synced).not.toBe(changed);
      await Promise.all([first, changed, synced]);
      await readSources(2);
      expect(getSources).toHaveBeenCalledTimes(4);
    } finally {
      window.storage = original;
    }
  });

  it('skips unchanged polls while retaining recording, title and padding changes', () => {
    const row: RecordingInfo = {
      scheduleId: 1, channelId: 'live', programTitle: 'News',
      startTime: 10, endTime: 40, programStartTime: 15, programEndTime: 35,
      isRecording: false, isScheduled: true,
    };
    expect(sameRecordings([], [])).toBe(true);
    expect(sameRecordings([row], [{ ...row }])).toBe(true);
    expect(sameRecordings([row], [])).toBe(false);
    for (const change of [{ isRecording: true }, { programTitle: 'Weather' }, { programEndTime: 36 }]) {
      expect(sameRecordings([row], [{ ...row, ...change }])).toBe(false);
    }
  });
});
