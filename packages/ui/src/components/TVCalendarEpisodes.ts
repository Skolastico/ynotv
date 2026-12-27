interface AirTime {
  airstamp?: string | null;
  airdate?: string | null;
  airtime?: string | null;
}

/** TVMaze supplies an absolute broadcast time when known. Otherwise use local wall time. */
export function episodeStart(episode: AirTime): number {
  const instant = Date.parse(episode.airstamp || '');
  if (Number.isFinite(instant)) return instant;
  return Date.parse(`${episode.airdate}T${episode.airtime || '00:00'}`);
}

export function upcomingBroadcasts<T extends AirTime>(episodes: T[], now = Date.now()): T[] {
  return episodes
    .map(episode => ({ episode, start: episodeStart(episode) }))
    .filter(({ start }) => start >= now)
    .sort((a, b) => a.start - b.start)
    .map(({ episode }) => episode);
}
