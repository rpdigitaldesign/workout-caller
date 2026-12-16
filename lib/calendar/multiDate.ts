import { addDaysToDateStr, weekdayOfDateStr } from './calendar';

/** Adds `date` to a selection if absent, removes it if present; always returned sorted. */
export function toggleDate(selected: string[], date: string): string[] {
  return selected.includes(date) ? selected.filter((d) => d !== date) : [...selected, date].sort();
}

/**
 * The dates for "repeat weekly": every day in `weeks` weeks starting at `startDate` whose
 * weekday is in `weekdays` (0 = Sunday … 6 = Saturday). A start on Wednesday with Mon + Wed
 * for 2 weeks gives that Wed, next Mon, next Wed, and the Mon after (not the Monday before).
 */
export function weeklyDates(startDate: string, weekdays: number[], weeks: number): string[] {
  const wanted = new Set(weekdays);
  const out: string[] = [];
  for (let i = 0; i < Math.max(0, weeks) * 7; i++) {
    const d = addDaysToDateStr(startDate, i);
    if (wanted.has(weekdayOfDateStr(d))) out.push(d);
  }
  return out;
}

/** Merges two date lists, removing duplicates, sorted. */
export function mergeDates(a: string[], b: string[]): string[] {
  return [...new Set([...a, ...b])].sort();
}
