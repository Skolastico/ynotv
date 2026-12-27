import { describe, expect, it } from 'vitest';
import { calendarKey, calendarMonth } from '../../../utils/calendarDate';
import { calendarSections, releaseDate } from '../calendarEpisodes';

describe('Strem calendar', () => {
  it('uses the local day for dates and preserves instants with an offset', () => {
    expect(calendarKey(releaseDate('2026-06-07'))).toBe('2026-06-07');
    expect(releaseDate('2026-06-07T01:00:00+02:00').toISOString()).toBe('2026-06-06T23:00:00.000Z');
  });

  it('keeps Sunday releases in exactly one section independent of the current time', () => {
    const days = [2, 0, 7, 1, -3, -1, -15, 6];
    const episodes = days.map(day => ({ day, date: new Date(2026, 5, 7 + day, 0, 5) }));
    const sections = calendarSections(episodes, new Date(2026, 5, 7, 17));
    expect(sections.todayEpisodes.map(e => e.day)).toEqual([0]);
    expect(sections.thisWeekEpisodes.map(e => e.day)).toEqual([1, 2, 6]);
    expect(sections.upcomingEpisodes.map(e => e.day)).toEqual([7]);
    expect(sections.recentEpisodes.map(e => e.day)).toEqual([-1, -3]);
  });

  it('moves one month at a time across the year boundary', () => {
    const dec = new Date(2026, 11, 31);
    const jan = calendarMonth(dec, 1);
    expect(calendarKey(jan)).toBe('2027-01-01');
    expect(calendarKey(calendarMonth(jan, -1))).toBe('2026-12-01');
  });
});
