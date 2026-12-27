import { describe, expect, it } from 'vitest';
import { calendarDay, calendarKey, calendarMonth } from '../calendarDate';

describe('TV calendar navigation', () => {
  it('uses the displayed date even near a UTC day boundary', () => {
    expect(calendarKey(new Date(2026, 6, 4, 0, 5))).toBe('2026-07-04');
    expect(calendarKey(new Date(2026, 6, 4, 23, 55))).toBe('2026-07-04');
  });
  it('moves one month from long months without skipping February', () => {
    expect(calendarKey(calendarMonth(new Date(2026, 0, 31), 1))).toBe('2026-02-01');
    expect(calendarKey(calendarMonth(new Date(2024, 2, 31), -1))).toBe('2024-02-01');
  });
  it('steps one calendar day across leap days, DST and year boundaries', () => {
    expect(calendarKey(calendarDay('2024-03-01', -1))).toBe('2024-02-29');
    expect(calendarKey(calendarDay('2026-03-29', 1))).toBe('2026-03-30');
    expect(calendarKey(calendarDay('2026-10-25', 1))).toBe('2026-10-26');
    expect(calendarKey(calendarDay('2026-12-31', 1))).toBe('2027-01-01');
  });
});
