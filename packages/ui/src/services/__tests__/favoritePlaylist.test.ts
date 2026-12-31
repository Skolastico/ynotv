import { expect, it } from 'vitest';
import { favoritePlaylist } from '../favoritePlaylist';

it('exports real direct URLs in favorite order and skips opaque or unsafe playlist entries', () => {
  const data = favoritePlaylist([
    { stream_id: 'b', name: 'B', alias: 'A "name"\n#EXTINF', direct_url: 'https://test.invalid/live/fixture/pass/1.ts?x=3', fav_order: 2 },
    { stream_id: 'a', name: 'Radio', stream_type: 'radio', direct_url: 'rtp://@239.1.1.1:5000', fav_order: 1 },
    { stream_id: 'd', name: 'Duplicate', direct_url: 'stalker_ch:42' },
    { stream_id: 'c', name: 'Injected', direct_url: 'https://test.invalid/x\n#EXTVLCOPT:bad' },
  ], 'Favorites');
  expect(data.count).toBe(2);
  expect(data.skipped).toBe(2);
  expect(data.content.split('\n').filter(l => l.startsWith('#EXTINF'))).toHaveLength(2);
  expect(data.content.split('\n')[2]).toBe('rtp://@239.1.1.1:5000');
  expect(data.content).toContain('radio="true"');
  expect(data.content).toContain('https://test.invalid/live/fixture/pass/1.ts?x=3');
  expect(data.content).not.toContain('stalker_ch');
  expect(data.content).not.toContain('EXTVLCOPT');
});
