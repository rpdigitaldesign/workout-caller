'use client';

import { useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import { Button } from '@/components/ui/Button';
import { DatePicker } from './DatePicker';
import { localDateStr } from '@/lib/calendar/today';
import { mergeDates, toggleDate, weeklyDates } from '@/lib/calendar/multiDate';
import { MAX_SCHEDULE_DATES } from '@/lib/database/scheduled';

export interface ScheduleSheetProps {
  open: boolean;
  workoutTitle: string;
  defaultDate?: string; // YYYY-MM-DD
  onClose: () => void;
  /** `dates` holds one or more days (sorted); the same time and notes apply to each. */
  onConfirm: (input: { dates: string[]; time: string | null; notes: string | null }) => Promise<void> | void;
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function shortDate(date: string): string {
  return new Date(date + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

export function ScheduleSheet({ open, workoutTitle, defaultDate, onClose, onConfirm }: ScheduleSheetProps) {
  const [dates, setDates] = useState<string[]>(() => [defaultDate ?? localDateStr()]);
  const [time, setTime] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [repeatOpen, setRepeatOpen] = useState(false);
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [weeks, setWeeks] = useState(4);

  // "Repeat weekly" counts from the earliest picked day (or today when none is picked).
  const repeatStart = dates[0] ?? localDateStr();
  const repeatDates = weeklyDates(repeatStart, weekdays, weeks);
  const tooMany = dates.length > MAX_SCHEDULE_DATES;

  const handleConfirm = async () => {
    setSaving(true);
    setError(null);
    try {
      await onConfirm({ dates, time: time === '' ? null : time, notes: notes.trim() === '' ? null : notes.trim() });
      onClose();
    } catch {
      setError('Could not schedule. Nothing was added — please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} title={`Schedule "${workoutTitle}"`} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div>
          <p className="mb-1 block text-sm font-semibold uppercase tracking-wide text-text-muted">
            Days <span className="font-normal normal-case">(tap to pick one or more)</span>
          </p>
          <DatePicker
            selected={dates}
            onToggle={(d) => setDates((cur) => toggleDate(cur, d))}
            initialMonthOf={dates[0] ?? localDateStr()}
          />
          <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Selected days">
            {dates.length === 0 && <span className="text-sm text-text-muted">No days picked yet.</span>}
            {dates.slice(0, 12).map((d) => (
              <span key={d} className="inline-flex items-center gap-1 rounded-full bg-surface-raised py-0.5 pl-2.5 pr-1 text-xs">
                {shortDate(d)}
                <button
                  type="button"
                  aria-label={`Remove ${shortDate(d)}`}
                  onClick={() => setDates((cur) => cur.filter((x) => x !== d))}
                  className="focus-ring flex h-6 w-6 items-center justify-center rounded-full text-text-muted hover:text-text"
                >
                  ✕
                </button>
              </span>
            ))}
            {dates.length > 12 && <span className="text-xs text-text-muted">+{dates.length - 12} more</span>}
          </div>
        </div>

        <div>
          <button
            type="button"
            aria-expanded={repeatOpen}
            onClick={() => setRepeatOpen((v) => !v)}
            className="focus-ring text-sm font-semibold text-accent underline"
          >
            {repeatOpen ? 'Hide weekly repeat' : 'Repeat weekly…'}
          </button>
          {repeatOpen && (
            <div className="mt-2 flex flex-col gap-3 rounded-xl border border-border p-3">
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Days of the week">
                {WEEKDAY_NAMES.map((name, i) => {
                  const on = weekdays.includes(i);
                  return (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setWeekdays((cur) => (on ? cur.filter((x) => x !== i) : [...cur, i]))}
                      className={`focus-ring min-h-10 min-w-10 rounded-lg px-2 text-sm ${on ? 'bg-accent font-bold text-black' : 'bg-surface-raised text-text-muted'}`}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
              <label className="flex items-center gap-2 text-sm">
                For
                <select
                  value={weeks}
                  onChange={(e) => setWeeks(Number(e.target.value))}
                  aria-label="Number of weeks"
                  className="focus-ring min-h-10 rounded-lg border border-border bg-bg px-2"
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n} week{n === 1 ? '' : 's'}
                    </option>
                  ))}
                </select>
                from {shortDate(repeatStart)}
              </label>
              <Button
                variant="secondary"
                size="md"
                disabled={repeatDates.length === 0}
                onClick={() => setDates((cur) => mergeDates(cur, repeatDates))}
              >
                {repeatDates.length === 0 ? 'Pick weekdays first' : `Add ${repeatDates.length} day${repeatDates.length === 1 ? '' : 's'}`}
              </Button>
            </div>
          )}
        </div>

        <div>
          <label className="mb-1 block text-sm font-semibold uppercase tracking-wide text-text-muted">
            Time (optional)
          </label>
          <input
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="focus-ring w-full rounded-lg border border-border bg-bg px-3 py-2.5"
          />
        </div>
        <div>
          <label className="mb-1 block text-sm font-semibold uppercase tracking-wide text-text-muted">
            Notes (optional)
          </label>
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Gym before work, hotel gym, use dumbbells..."
            className="focus-ring w-full rounded-lg border border-border bg-bg px-3 py-2.5"
          />
        </div>
        {dates.length > 1 && (
          <p className="text-xs text-text-muted">
            Each day gets its own copy, so you can change or remove one day without affecting the others.
          </p>
        )}
        {tooMany && <p className="text-sm text-danger">That is more than {MAX_SCHEDULE_DATES} days — remove some.</p>}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={handleConfirm} disabled={saving || dates.length === 0 || tooMany}>
            {saving ? 'Scheduling…' : dates.length > 1 ? `Schedule ${dates.length} days` : 'Schedule'}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
