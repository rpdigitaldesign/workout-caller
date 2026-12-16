'use client';

import { useState } from 'react';
import { getMonthGrid, parseDateOnly } from '@/lib/calendar/calendar';
import { localDateStr } from '@/lib/calendar/today';

const WEEKDAY_INITIALS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function describeDate(date: string): string {
  return new Date(date + 'T00:00:00').toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/**
 * A small month calendar where tapping a day selects or unselects it (any number of days).
 * Dates are plain "YYYY-MM-DD" strings throughout, so nothing shifts with the time zone.
 */
export function DatePicker({
  selected,
  onToggle,
  initialMonthOf,
}: {
  selected: string[];
  onToggle: (date: string) => void;
  /** A date in the month to show first. */
  initialMonthOf: string;
}) {
  const today = localDateStr();
  const start = parseDateOnly(initialMonthOf);
  const [cursor, setCursor] = useState({ y: start.y, m: start.m });
  const weeks = getMonthGrid(cursor.y, cursor.m, today, 0);
  const monthLabel = new Date(cursor.y, cursor.m, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const shift = (delta: number) =>
    setCursor((c) => {
      const d = new Date(c.y, c.m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });

  return (
    <div className="rounded-xl border border-border bg-bg p-2">
      <div className="mb-1 flex items-center justify-between">
        <button
          type="button"
          aria-label="Previous month"
          onClick={() => shift(-1)}
          className="focus-ring flex h-10 w-10 items-center justify-center rounded-lg text-text-muted hover:text-text"
        >
          ‹
        </button>
        <span className="text-sm font-semibold" aria-live="polite">
          {monthLabel}
        </span>
        <button
          type="button"
          aria-label="Next month"
          onClick={() => shift(1)}
          className="focus-ring flex h-10 w-10 items-center justify-center rounded-lg text-text-muted hover:text-text"
        >
          ›
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-xs text-text-muted">
        {WEEKDAY_INITIALS.map((w, i) => (
          <span key={i} className="py-1">
            {w}
          </span>
        ))}
      </div>
      {weeks.map((week, wi) => (
        <div key={wi} className="grid grid-cols-7">
          {week.map((day) => {
            const isSelected = selected.includes(day.date);
            return (
              <button
                key={day.date}
                type="button"
                aria-label={describeDate(day.date)}
                aria-pressed={isSelected}
                onClick={() => onToggle(day.date)}
                className={`focus-ring m-0.5 flex h-10 items-center justify-center rounded-lg text-sm ${
                  isSelected
                    ? 'bg-accent font-bold text-black'
                    : day.isToday
                      ? 'border border-accent text-text'
                      : day.isCurrentMonth
                        ? 'text-text hover:bg-surface-raised'
                        : 'text-text-muted/50 hover:bg-surface-raised'
                }`}
              >
                {Number(day.date.slice(-2))}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
