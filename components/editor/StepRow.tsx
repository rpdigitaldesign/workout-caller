'use client';

import { useRef, useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { WorkoutStep } from '@/lib/workout/schema';
import { DEFAULT_SWITCH_SECONDS, LIMITS, MAX_SET_WEIGHT_LB, MAX_SWITCH_SECONDS } from '@/lib/workout/schema';
import { CardioFields } from './CardioFields';
import { clampWeight } from '@/lib/workout/setResults';
import { defaultTimeUnit, secondsToUnitValue, unitValueToSeconds, type AmountUnit } from '@/lib/workout/stepAmount';

export type StepSection = 'warmup' | 'main' | 'cooldown';

const SECTION_BORDER_CLASS: Record<StepSection, string> = {
  warmup: 'border-l-[3px] border-l-sky-400/70',
  main: 'border-l-[3px] border-l-accent/70',
  cooldown: 'border-l-[3px] border-l-violet-400/70',
};

export interface StepRowProps {
  step: WorkoutStep;
  section: StepSection;
  onChange: (next: WorkoutStep) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  /** True for the last exercise of a block, whose own rest is never used (the block's rests apply). */
  restUnused?: boolean;
  /** Where this exercise can be moved to; omitted when there is only one block. */
  moveTargets?: Array<{ id: string; label: string }>;
  onMove?: (targetId: string) => void;
  /** In a stretch workout: offer hold time and notes, and leave out reps and weight. */
  stretch?: boolean;
  /** In a cardio workout: a treadmill part (time or distance, speed, incline). */
  cardio?: boolean;
  /** The one part of a steady-state workout: it can't be reordered, copied or removed. */
  fixed?: boolean;
}

export function StepRow({ step, section, onChange, onDelete, onDuplicate, restUnused, moveTargets, onMove, stretch, cardio, fixed }: StepRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: step.id });
  const amountInputRef = useRef<HTMLInputElement>(null);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  // The unit being edited. Reps vs. time comes from the data; which TIME unit (sec/min) is
  // local UI state, chosen once when the row opens (a 10-minute walk reopens as "10 min") and
  // then only changed by the unit selector — never re-derived while typing, or typing "90"
  // seconds would flip the box to "1.5 min" under your fingers. When the amount is genuinely
  // unspecified (both null, e.g. an AI parse that couldn't tell) there is no data to read a
  // unit from, so the choice also covers that case and nothing is invented.
  const [chosenUnit, setChosenUnit] = useState<AmountUnit>(() =>
    step.reps !== null ? 'reps' : step.durationSeconds !== null ? defaultTimeUnit(step.durationSeconds) : 'seconds',
  );
  const hasAmount = step.reps !== null || step.durationSeconds !== null;
  const unit: AmountUnit = step.reps !== null ? 'reps' : step.durationSeconds !== null && chosenUnit === 'reps' ? 'seconds' : chosenUnit;
  const amountValue =
    unit === 'reps' ? step.reps : step.durationSeconds === null ? null : secondsToUnitValue(step.durationSeconds, unit);

  // A stretch row is only simplified when there is nothing it would hide (e.g. reps or a weight
  // left over from when the workout was a strength one).
  const simple = Boolean(stretch) && step.reps === null && step.weightLb === null;
  const timed = step.reps === null && step.durationSeconds !== null;

  const handleUnitChange = (nextUnit: AmountUnit) => {
    if (nextUnit === unit) return;
    setChosenUnit(nextUnit);
    if (!hasAmount) {
      // Nothing to carry over — just remember which unit the (still-empty) input writes into.
      requestAnimationFrame(() => amountInputRef.current?.focus());
      return;
    }
    if (nextUnit === 'reps') {
      // Carry the number you see across (10 min -> 10 reps).
      const shown = amountValue ?? 1;
      onChange({ ...step, reps: Math.min(LIMITS.MAX_REPS, Math.max(1, Math.round(shown))), durationSeconds: null });
    } else if (unit === 'reps') {
      onChange({ ...step, durationSeconds: unitValueToSeconds(step.reps ?? 1, nextUnit), reps: null });
    }
    // sec <-> min only changes how the same duration is shown; the stored seconds stay as they are.
  };

  const handleAmountChange = (raw: string) => {
    if (raw === '') {
      onChange(unit === 'reps' ? { ...step, reps: null } : { ...step, durationSeconds: null });
      return;
    }
    if (unit === 'reps') {
      onChange({ ...step, reps: Math.max(1, Math.floor(Number(raw)) || 1) });
      return;
    }
    const seconds = unitValueToSeconds(Number(raw), unit);
    onChange({ ...step, durationSeconds: seconds ?? 1 });
  };

  const handleWeightChange = (raw: string) => {
    const n = Number(raw);
    // Blank (or 0) means "no planned weight".
    onChange({ ...step, weightLb: raw === '' || !(n > 0) ? null : clampWeight(n) || null });
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`flex flex-col gap-1.5 rounded-xl border border-border bg-surface-raised p-2 ${SECTION_BORDER_CLASS[section]} ${isDragging ? 'z-10 opacity-50' : ''}`}
    >
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label={`Reorder step: ${step.name.trim() || 'Untitled'}`}
          {...attributes}
          {...listeners}
          className={`focus-ring flex h-9 w-9 shrink-0 touch-none select-none cursor-grab items-center justify-center rounded-lg text-text-muted hover:text-text active:cursor-grabbing ${fixed ? 'hidden' : ''}`}
        >
          ☰
        </button>
        <input
          aria-label="Step name"
          value={step.name}
          maxLength={LIMITS.STEP_NAME_MAX}
          onChange={(e) => onChange({ ...step, name: e.target.value })}
          placeholder="Name"
          className="focus-ring min-w-0 flex-1 rounded-lg border border-border bg-bg px-3 py-1.5 text-sm"
        />
        <button
          type="button"
          aria-label={`Duplicate step: ${step.name.trim() || 'Untitled'}`}
          onClick={onDuplicate}
          className={`focus-ring flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-text-muted hover:text-text ${fixed ? 'hidden' : ''}`}
        >
          ⧉
        </button>
        <button
          type="button"
          aria-label="Delete step"
          onClick={onDelete}
          className={`focus-ring flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-text-muted hover:text-danger ${fixed ? 'hidden' : ''}`}
        >
          ✕
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {cardio ? (
          <CardioFields step={step} onChange={onChange} />
        ) : (
          <>
            <div className="flex items-center gap-1">
              <input
                ref={amountInputRef}
                aria-label={unit === 'reps' ? 'Reps' : unit === 'minutes' ? 'Duration in minutes' : 'Duration in seconds'}
                type="number"
                inputMode={unit === 'minutes' ? 'decimal' : 'numeric'}
                min={unit === 'minutes' ? 0.5 : 1}
                step={unit === 'minutes' ? 'any' : 1}
                max={unit === 'reps' ? LIMITS.MAX_REPS : unit === 'minutes' ? LIMITS.MAX_STEP_SECONDS / 60 : LIMITS.MAX_STEP_SECONDS}
                value={amountValue ?? ''}
                placeholder="—"
                onChange={(e) => handleAmountChange(e.target.value)}
                className="focus-ring w-20 rounded-lg border border-border bg-bg px-2 py-1.5 text-sm"
              />
              <select
                aria-label="Amount unit"
                value={unit}
                onChange={(e) => handleUnitChange(e.target.value as AmountUnit)}
                className="focus-ring rounded-lg border border-border bg-bg px-2 py-1.5 text-sm"
              >
                {!simple && <option value="reps">reps</option>}
                <option value="seconds">sec</option>
                <option value="minutes">min</option>
              </select>
            </div>

            <div className={`flex items-center gap-1 text-xs text-text-muted ${restUnused ? 'hidden' : ''}`}>
              <span>Rest</span>
              <input
                aria-label="Rest after this step, in seconds"
                type="number"
                min={0}
                max={LIMITS.MAX_STEP_SECONDS}
                value={step.restAfterSeconds ?? ''}
                placeholder="None"
                onChange={(e) =>
                  onChange({ ...step, restAfterSeconds: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })
                }
                className="focus-ring w-16 rounded-lg border border-border bg-bg px-2 py-1.5 text-sm"
              />
              <span>sec</span>
            </div>

            <div className={`flex items-center gap-1 text-xs text-text-muted ${simple ? 'hidden' : ''}`}>
              <span>Weight</span>
              <input
                aria-label="Planned weight in pounds"
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                max={MAX_SET_WEIGHT_LB}
                value={step.weightLb ?? ''}
                placeholder="—"
                onChange={(e) => handleWeightChange(e.target.value)}
                className="focus-ring w-16 rounded-lg border border-border bg-bg px-2 py-1.5 text-sm"
              />
              <span>lb</span>
            </div>

            <label className="flex min-h-9 items-center gap-1.5 text-xs text-text-muted">
              <input
                type="checkbox"
                checked={step.eachSide ?? false}
                onChange={(e) =>
                  onChange(
                    e.target.checked
                      ? { ...step, eachSide: true, switchSeconds: step.switchSeconds ?? DEFAULT_SWITCH_SECONDS }
                      : { ...step, eachSide: false },
                  )
                }
                className="h-4 w-4 accent-accent"
              />
              {timed ? 'Left & right' : 'Each side'}
            </label>

            {step.eachSide && timed && (
              <div className="flex items-center gap-1 text-xs text-text-muted">
                <span>Switch</span>
                <input
                  aria-label="Seconds to switch sides"
                  type="number"
                  min={0}
                  max={MAX_SWITCH_SECONDS}
                  value={step.switchSeconds ?? DEFAULT_SWITCH_SECONDS}
                  onChange={(e) =>
                    onChange({ ...step, switchSeconds: Math.min(MAX_SWITCH_SECONDS, Math.max(0, Math.floor(Number(e.target.value)) || 0)) })
                  }
                  className="focus-ring w-16 rounded-lg border border-border bg-bg px-2 py-1.5 text-sm"
                />
                <span>sec</span>
              </div>
            )}
          </>
        )}

        {moveTargets && moveTargets.length > 0 && onMove && (
          <select
            aria-label={`Move ${step.name.trim() || 'step'} to another block`}
            value=""
            onChange={(e) => e.target.value && onMove(e.target.value)}
            className="focus-ring ml-auto w-28 rounded-lg border border-border bg-bg px-2 py-1.5 text-xs text-text-muted"
          >
            <option value="">Move to…</option>
            {moveTargets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        )}
      </div>

      {stretch && (
        <input
          aria-label="Notes for this stretch"
          value={step.notes ?? ''}
          maxLength={LIMITS.NOTES_MAX}
          onChange={(e) => onChange({ ...step, notes: e.target.value === '' ? null : e.target.value })}
          placeholder="Notes (optional)"
          className="focus-ring w-full rounded-lg border border-border bg-bg px-3 py-1.5 text-xs"
        />
      )}
    </div>
  );
}
