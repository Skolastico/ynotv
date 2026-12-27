/** Schedule keys are local calendar dates, not instants at UTC midnight. */
export function calendarKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, '0')}`;
}

export function calendarDay(key: string, offset = 0): Date {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day + offset, 12);
}

export function calendarMonth(date: Date, offset: number): Date {
  // Avoid rolling over a short month when navigating from the 29th–31st.
  return new Date(date.getFullYear(), date.getMonth() + offset, 1);
}
