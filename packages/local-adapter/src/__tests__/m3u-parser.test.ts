import { describe, expect, it } from 'vitest';
import { parseM3U } from '../m3u-parser';

describe('M3U playlist imports', () => {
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
