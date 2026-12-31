import { describe, expect, it } from 'vitest';
import { quickSchedule } from '../quickSchedule';
import { DEFAULT_SHORTCUTS } from '../../constants/shortcuts';

describe('player actions', () => {
  const ch = { source_id: 'p', stream_id: 'p_1', name: 'TV', direct_url: 'http://example.test/tv.m3u8' };
  it('starts a manual live recording immediately with zero padding', () => {
    expect(quickSchedule(ch,'News',0,1234)).toMatchObject({
      scheduled_start: 1234, scheduled_end: 0, stream_url: ch.direct_url, start_padding_sec: 0, end_padding_sec: 0
    });
  });
  it('honors custom duration and resolves portal commands at record time', () => {
    expect(quickSchedule({...ch, direct_url:'stalker_332'},'Game',1200,400))
      .toMatchObject({scheduled_end: 1600, stream_url: undefined});
  });
  it('assigns the D shortcut only to deinterlacing', () => {
    expect(Object.keys(DEFAULT_SHORTCUTS).filter(k => DEFAULT_SHORTCUTS[k as keyof typeof DEFAULT_SHORTCUTS] === 'd'))
      .toEqual(['toggleDeinterlace']);
  });
});
