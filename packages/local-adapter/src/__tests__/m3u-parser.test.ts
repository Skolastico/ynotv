import { describe, expect, it } from 'vitest';
import { parseM3U } from '../m3u-parser';

describe('M3U playlist imports', () => {
  it('resolves NAS paths against the playlist without copying the query or importing local files', () => {
    const data = [
      '#EXTM3U', '#EXTINF:-1,NAS', '../Media/News HD.ts?stream=1',
      '#EXTINF:-1,Radio', '/radio/fm', '#EXTINF:-1,HLS', 'live.m3u8',
      '#EXTINF:-1,Skip', 'file:///C:/something.mp4', '#EXTINF:-1,Skip', 'C:\\private.mp4',
    ].join('\n');
    const { channels } = parseM3U(data, 'nas', false, 'http://nas.local:9191/list/TV.m3u?secret=hidden');
    expect(channels.map(c => c.direct_url)).toEqual([
      'http://nas.local:9191/Media/News%20HD.ts?stream=1', 'http://nas.local:9191/radio/fm', 'http://nas.local:9191/list/live.m3u8',
    ]);
    expect(parseM3U(data, 'nas').channels).toHaveLength(0);
  });

  it('identifies audio and keeps commas inside station names and genre tags', () => {
    const data = [
      '#EXTM3U',
      '#EXTINF:-1 radio="true" group-title="Hits,Pop",Lisboa, FM',
      'https://example.test/a',
      "#EXTINF:-1 group-title='Talk,News',Local, AM",
      'https://example.test/b.MP3?lang=pt',
      '#EXTINF:-1 tvg-type="radio",Local',
      'https://example.test/c/live',
      '#EXTINF:-1,Video',
      'https://example.test/tv?poster=.mp3',
    ].join('\n');
    const { channels, categories } = parseM3U(data, 'source');
    expect(channels.map(c => c.stream_type)).toEqual(['radio', 'radio', 'radio', undefined]);
    expect(channels[0].name).toBe('Lisboa, FM');
    expect(channels[1].name).toBe('Local, AM');
    expect(categories[0].category_name).toBe('Hits,Pop');
    expect(parseM3U(data, 'source', true).channels.every(c => c.stream_type === 'radio')).toBe(true);
  });

  it('keeps RTP multicast URLs, including @, alongside HTTP, UDP and RTSP channels', () => {
    const urls = ['rtp://239.254.96.96:8550', 'rtp://@239.254.96.96:8550', 'UDP://@239.1.2.3:1234',
      'rtsp://example.test/live', 'http://example.test/live.ts'];
    const input = ['#EXTM3U', ...[...urls, 'file:///local', 'rtp://'].map((url, i) =>
      `#EXTINF:-1 tvg-id="epg${i}" group-title="Network",Station ${i}\n${url}`)].join('\r\n');
    const { channels, categories } = parseM3U(input, 'source');
    expect(channels.map(channel => channel.direct_url)).toEqual(urls);
    expect(categories.map(category => category.category_name)).toEqual(['Network']);
    expect(channels[1]).toMatchObject({
      name: 'Station 1', epg_channel_id: 'epg1', category_ids: [categories[0].category_id],
    });
  });

  it('preserves quote and alias priority, category ordering and the last unterminated line', () => {
    const playlist = [
      '\uFEFF#EXTM3U x-tvg-url="backup" url-tvg=guide.xml',
      '#EXTINF:-1 tvg-id=a TVG-ID=\'b\' tvg-id = " c " logo="alt" tvg-icon=icon group="Other" group-title=News TVG-CH=0, HD',
      '#EXTVLCOPT:http-referrer=https://example.test/',
      '  https://example.test/live/u/p/42.ts  ',
      '',
      '#EXTINF:-1 group-title="NEWS!" tvg-name="Fallback" CHANNEL-ID=2,',
      'rtmp://example.test/stream',
      '#EXTINF:-1,',
      'https://example.test/no-group',
      '#EXTINF:-1 group=News,News',
      'http://example.test/another',
    ].join('\r\n');

    const { epgUrl, categories, channels } = parseM3U(playlist, 's');
    expect(epgUrl).toBe('guide.xml');
    expect(categories).toEqual([
      { category_id: 's_news', category_name: 'News', display_order: 0, source_id: 's' },
      { category_id: 's_uncategorized', category_name: 'Uncategorized', display_order: 1, source_id: 's' },
    ]);
    expect(channels).toMatchObject([
      { stream_id: 's_c', stream_icon: 'icon', name: 'HD', xtream_stream_id: '42', channel_num: 0, provider_order: 0, category_ids: ['s_news'] },
      { name: 'Fallback', channel_num: 2, provider_order: 1, category_ids: ['s_news'] },
      { name: 'Channel 3', provider_order: 2, category_ids: ['s_uncategorized'] },
      { name: 'News', provider_order: 3, category_ids: ['s_news'] },
    ]);
    expect(channels[2]).not.toHaveProperty('channel_num');
  });

  it('skips occupied numeric suffixes for duplicate URLs with and without tvg-id', () => {
    const ids = ['a', 'a', 'a_fn3s63_1', 'a', 'a', '', '', 'url_fn3s63_2', ''];
    const playlist = ids.map(id => `#EXTINF:-1 tvg-id="${id}",Test\nhttps://example.test/stream`).join('\n');
    const expected = [
      's_a', 's_a_fn3s63', 's_a_fn3s63_1', 's_a_fn3s63_2', 's_a_fn3s63_3',
      's_url_fn3s63', 's_url_fn3s63_1', 's_url_fn3s63_2', 's_url_fn3s63_3',
    ];
    for (let pass = 0; pass < 2; pass++) {
      expect(parseM3U(playlist, 's').channels.map(ch => ch.stream_id)).toEqual(expected);
    }
  });

  it('keeps header defaults separate from channel overrides and later headers', () => {
    const playlist = `#EXTM3U CATCHUP-MODE=append catchup-range=5
#EXTINF:-1 CATCHUP-TYPE=default catchup-days-max=2,One
http://example.test/1
#EXTINF:-1 tvg-shift=3,Two
http://example.test/2
#EXTM3U
#EXTINF:-1 TIMESHIFT=1,Three
http://example.test/3
#EXTINF:-1,Four
http://example.test/4`;
    expect(parseM3U(playlist, 's').channels).toMatchObject([
      { catchup_type: 'default', catchup_days: 2, tv_archive: 1 },
      { catchup_type: 'append', catchup_days: 5, tv_archive: 1 },
      { catchup_type: 'shift', catchup_days: undefined, tv_archive: 1 },
      { catchup_type: undefined, catchup_days: undefined, tv_archive: 0 },
    ]);
  });
});
