import { describe, expect, it } from 'vitest';
import { downloadContainer, downloadFilters, downloadTitle, ensureDownloadExtension } from '../downloadFormat';

describe('movie and episode downloads', () => {
  it('respects manual extensions and puts the preferred format first', () => {
    expect(downloadContainer('https://host/movie.mp4', 'mkv')).toBe('mkv');
    expect(downloadContainer('https://host/movie.m3u8', 'mp4')).toBe('mp4');
    expect(downloadFilters('mkv').map(f => f.extensions[0])).toEqual(['mkv', 'mp4', 'ts']);
    expect(ensureDownloadExtension('clip.MP4', 'mkv')).toBe('clip.MP4');
    expect(ensureDownloadExtension('clip.2026', 'mkv')).toBe('clip.2026.mkv');
  });
  it('handles signed links and HLS preferences without mistaking query strings for filenames', () => {
    expect(downloadContainer('https://host/episode.MKV?format=mp4', 'none')).toBe('mkv');
    expect(downloadContainer('https://host/clip.ts?x=.m3u8', 'none')).toBe('ts');
    expect(downloadContainer('https://host/title.m3U8?q=1', 'none')).toBe('mkv');
    expect(downloadContainer('https://host/player?output=hls', 'none')).toBe('mkv');
    expect(downloadContainer('https://host/title.mp4?x=.m3u8', 'none')).toBe('mp4');
  });
  it('keeps long episode names unique on disk', () => {
    const name = 'abc:'.repeat(60);
    expect(downloadTitle(name + ' - S1E10')).toMatch(/ - S1E10$/);
    expect(downloadTitle(name + ' - S1E11')).not.toBe(downloadTitle(name + ' - S1E10'));
  });
});
