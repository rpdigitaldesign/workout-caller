/** The fields used to order scheduled workouts (a structural subset of ScheduledWorkout). */
export interface OrderableScheduled {
  scheduledDate: string;
  sortOrder: number | null;
  scheduledTime: string | null;
  createdAt: string;
}

export function compareNullsLast<T extends string | number>(a: T | null, b: T | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Display order of scheduled workouts: by day; within a day, workouts you have arranged by
 * hand come first in that order (your order overrides start times), then any not yet
 * arranged — e.g. added later — by start time (no time last), then by when they were added.
 */
export function compareScheduled(a: OrderableScheduled, b: OrderableScheduled): number {
  return (
    compareNullsLast(a.scheduledDate, b.scheduledDate) ||
    compareNullsLast(a.sortOrder, b.sortOrder) ||
    compareNullsLast(a.scheduledTime, b.scheduledTime) ||
    compareNullsLast(a.createdAt, b.createdAt)
  );
}
