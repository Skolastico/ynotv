import { expect, it, vi } from 'vitest';
import { StalkerClient } from '../stalker-client';
import { XtreamClient } from '../xtream-client';

it('keeps Xtream stream URL prefixes scoped to a client and media type', () => {
  const first = new XtreamClient({ baseUrl: 'https://tv.test/', username: 'a/b', password: 'a+b?' }, 's');
  const second = new XtreamClient({ baseUrl: 'https://tv.test', username: 'other', password: '123' }, 't');
  expect(first.buildStreamUrl('live', 7)).toBe('https://tv.test/live/a%2Fb/a%2Bb%3F/7.ts');
  expect(first.buildStreamUrl('movie', 'm', null)).toBe('https://tv.test/movie/a%2Fb/a%2Bb%3F/m.mp4');
  expect(first.buildStreamUrl('series', 's', 'mkv')).toBe('https://tv.test/series/a%2Fb/a%2Bb%3F/s.mkv');
  expect(second.buildStreamUrl('live', 7)).toBe('https://tv.test/live/other/123/7.ts');
  expect(first.buildStreamUrl('live', 8, 'm3u8')).toBe('https://tv.test/live/a%2Fb/a%2Bb%3F/8.m3u8');
});

it('keeps Stalker series IDs, poster URLs and category scope on a VOD fallback', async () => {
  const client = new StalkerClient({ baseUrl: 'https://tv.test:8443/c/', mac: '00:00:00:00:00:00' }, 's');
  vi.spyOn(client, 'ensureToken').mockResolvedValue(undefined);
  vi.spyOn(client as any, 'fetchOrderedListPages').mockImplementation(async type => type === 'series' ? [] : [
    { id: '1', name: 'One', screenshot_uri: '/one.jpg', is_series: 1 },
    { id: '2', name: 'Two', screenshot_uri: 'https://cdn.test/two.jpg', is_series: '1' },
    { id: '3', name: 'Three', screenshot_uri: false, is_series: 0 },
  ]);
  const all = await client.getSeriesStreams();
  expect(all).toMatchObject([
    { stream_id: 's_series_1', series_id: 's_series_1', category_ids: [], stream_icon: 'https://tv.test:8443/one.jpg', cover: 'https://tv.test:8443/one.jpg' },
    { stream_id: 's_series_2', series_id: 's_series_2', category_ids: [], stream_icon: 'https://cdn.test/two.jpg', cover: 'https://cdn.test/two.jpg' },
  ]);
  const scoped = await client.getSeriesStreams('s_series_9');
  expect(scoped.map(row => row.category_ids)).toEqual([['s_series_9'], ['s_series_9'], ['s_series_9']]);
  expect(scoped[2]).toMatchObject({ stream_icon: '', cover: '' });
});
