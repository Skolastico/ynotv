export type DownloadContainer = 'mkv' | 'mp4' | 'ts';
export type DownloadPreference = 'mkv' | 'mp4' | 'none';

// Use the same preference for the entire season, even if the user changes it mid-queue.
export async function readDownloadFormat(): Promise<DownloadPreference> {
  try {
    const { db } = await import('../db');
    const format = (await db.dvrSettings.get('auto_convert_format'))?.value;
    if (format === 'mkv' || format === 'mp4') return format;
  } catch {
    // Older databases may not have DVR settings yet.
  }
  return 'none';
}

export function downloadContainer(url: string, preference: DownloadPreference): DownloadContainer {
  if (preference !== 'none') return preference;
  const path = url.split(/[?#]/, 1)[0].toLowerCase();
  if (path.endsWith('.mkv') || path.endsWith('.m3u8') || /[?&](?:format|output)=(?:m3u8|hls)(?:&|#|$)/i.test(url)) return 'mkv';
  return path.endsWith('.ts') ? 'ts' : 'mp4';
}

export function downloadFilters(preferred: DownloadContainer) {
  return [preferred, ...['mkv', 'mp4', 'ts'].filter(ext => ext !== preferred)]
    .map(ext => ({ name: ext.toUpperCase(), extensions: [ext] }));
}

export function ensureDownloadExtension(path: string, preferred: DownloadContainer) {
  return /\.(?:mp4|mkv|ts)$/i.test(path) ? path : path.replace(/\.+$/, '') + '.' + preferred;
}

export function downloadTitle(title: string): string {
  const clean = title.replace(/[<>:"/\\|?*]/g, '_').trim();
  const episode = clean.match(/ - S\d+E\d+$/i)?.[0] ?? '';
  // Truncating a long series name must never make every episode overwrite episode 1.
  return clean.length <= 90 ? clean : clean.slice(0, 90 - episode.length) + episode;
}
