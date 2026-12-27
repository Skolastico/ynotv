import { calendarDay } from '../../utils/calendarDate';

/** A release without a time is already a calendar day. A timestamp is an instant. */
export function releaseDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? calendarDay(value) : new Date(value);
}

/** Match the Sunday-to-Saturday grid. Each episode belongs to at most one section. */
export function calendarSections<T extends { date: Date }>(episodes: T[], now: Date) {
  const startOfDay = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  const recent = startOfDay(-14);
  const today = startOfDay(0);
  const tomorrow = startOfDay(1);
  const nextWeek = startOfDay(7 - now.getDay());
  const recentEpisodes: T[] = [];
  const todayEpisodes: T[] = [];
  const thisWeekEpisodes: T[] = [];
  const upcomingEpisodes: T[] = [];

  for (const episode of episodes) {
    if (episode.date < recent) continue;
    if (episode.date < today) recentEpisodes.push(episode);
    else if (episode.date < tomorrow) todayEpisodes.push(episode);
    else if (episode.date < nextWeek) thisWeekEpisodes.push(episode);
    else upcomingEpisodes.push(episode);
  }

  const byTime = (a: T, b: T) => a.date.getTime() - b.date.getTime();
  return {
    todayEpisodes: todayEpisodes.sort(byTime),
    thisWeekEpisodes: thisWeekEpisodes.sort(byTime),
    upcomingEpisodes: upcomingEpisodes.sort(byTime).slice(0, 50),
    recentEpisodes: recentEpisodes.sort((a, b) => byTime(b, a)),
  };
}
