import type { TimerSnapshot } from '@/lib/workout/engine';
import { formatDuration } from '@/lib/workout/duration';
import { formatIncline, formatMiles, formatPace, formatSpeed, isCardioPart } from '@/lib/workout/cardio';
import { describeNextUp } from '@/lib/workout/nextUp';
import { formatWeight } from '@/lib/workout/setResults';
import { ProgressBar } from './ProgressBar';
import { Button } from '@/components/ui/Button';
import { WeightLogger, type WeightLoggerProps } from './WeightLogger';
import { AdjustLink } from './AdjustRemainingSheet';

/**
 * Height-budget contract: this root is `h-dvh overflow-hidden`, never
 * scrollable. Header and footer are `shrink-0` — they must always fit —
 * and only the middle (purely decorative) region is allowed to be
 * squeezed via `overflow-hidden` + `line-clamp`. If you add content here,
 * keep it inside that budget rather than letting the page grow.
 */
export function ExerciseScreen({
  snapshot,
  onPause,
  onSkip,
  onPrevious,
  onAdvanceManual,
  weight,
  adjust,
}: {
  snapshot: TimerSnapshot;
  onPause: () => void;
  onSkip: () => void;
  onPrevious: () => void;
  onAdvanceManual: () => void;
  /** Shown only for a set that has no rest after it (so it can't be logged on the rest screen). */
  weight?: (WeightLoggerProps & { setId: string }) | null;
  /** Offered next to the weight logger when more rounds of this exercise remain. */
  adjust?: { remaining: number; onOpen: () => void; label?: string } | null;
}) {
  const segment = snapshot.currentSegment!;
  const nextUp = describeNextUp(snapshot);
  const seconds = snapshot.remainingMs !== null ? Math.ceil(snapshot.remainingMs / 1000) : null;
  const fraction =
    segment.durationSeconds && snapshot.remainingMs !== null ? 1 - snapshot.remainingMs / (segment.durationSeconds * 1000) : 0;

  return (
    <div className="flex h-safe-dvh flex-col items-center overflow-hidden bg-bg px-6 py-8 short:py-3 text-center">
      <div className="shrink-0">
        {snapshot.roundNumber !== null && (
          <p className="text-lg font-semibold uppercase tracking-widest text-text-muted short:text-sm">
            {snapshot.totalBlocks > 1 && (
              // With several blocks, say which one: its name if it has one.
              <span className="block text-base short:inline short:text-sm">
                {segment.blockName || `Block ${snapshot.blockNumber} of ${snapshot.totalBlocks}`}
                <span className="hidden short:inline"> · </span>
              </span>
            )}
            Round {snapshot.roundNumber} of {snapshot.totalRounds}
          </p>
        )}
        <h1 className="mt-2 line-clamp-2 text-4xl font-extrabold uppercase tracking-tight sm:text-5xl short:text-2xl">
          {segment.name}
        </h1>
        {(segment.side === 'left' || segment.side === 'right') && (
          <p className="text-2xl font-bold uppercase tracking-widest text-accent short:text-base">{segment.side} side</p>
        )}
        {segment.side === 'each' && segment.reps === null && (
          <p className="text-2xl font-bold uppercase tracking-widest text-accent short:text-base">Each side</p>
        )}
        {segment.notes && <p className="line-clamp-2 text-base text-text-muted short:hidden">{segment.notes}</p>}
      </div>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-hidden short:gap-2">
        {segment.reps !== null ? (
          <p aria-live="off" className="flex items-baseline gap-2 leading-none">
            <span className="text-[min(28vw,22dvh,200px)] font-black tabular-nums">{segment.reps}</span>
            <span className="text-2xl font-bold uppercase tracking-wide text-text-muted short:text-lg">
              reps{segment.side === 'each' ? ' each side' : ''}
            </span>
          </p>
        ) : (
          <p aria-live="off" className="text-[min(28vw,22dvh,200px)] font-black leading-none tabular-nums">
            {seconds !== null ? formatDuration(seconds) : '∞'}
          </p>
        )}
        {segment.weightLb !== null && (
          <p aria-label={`Planned weight ${formatWeight(segment.weightLb)}`} className="flex items-baseline gap-2 leading-none">
            <span className="text-[min(18vw,12dvh,120px)] font-black tabular-nums short:text-4xl">{segment.weightLb}</span>
            <span className="text-2xl font-bold uppercase tracking-wide text-text-muted short:text-lg">lb</span>
          </p>
        )}
        {segment.speedMph != null && (
          <p aria-label={`Speed ${formatSpeed(segment.speedMph)}`} className="flex items-baseline gap-2 leading-none">
            <span className="text-[min(18vw,12dvh,120px)] font-black tabular-nums short:text-4xl">{segment.speedMph.toFixed(1)}</span>
            <span className="text-2xl font-bold uppercase tracking-wide text-text-muted short:text-lg">mph</span>
          </p>
        )}
        {isCardioPart(segment) && (
          <p className="text-2xl font-semibold short:text-base">
            {[
              segment.inclinePct != null ? formatIncline(segment.inclinePct) : '',
              segment.speedMph != null ? formatPace(segment.speedMph) : '',
              segment.distanceMiles != null ? formatMiles(segment.distanceMiles) : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
        {nextUp && (
          <p className="line-clamp-2 text-xl text-text-muted short:line-clamp-1 short:text-base">
            Next: <span className="font-semibold text-text">{nextUp}</span>
          </p>
        )}
      </div>

      <div className="w-full max-w-md shrink-0 self-center">
        {weight && (
          <div className="mb-3 flex justify-center short:mb-1">
            <WeightLogger key={weight.setId} label={weight.label} logged={weight.logged} suggestion={weight.suggestion} onLog={weight.onLog} />
          </div>
        )}
        {adjust && (
          <div className="mb-3 flex justify-center short:mb-1">
            <AdjustLink remaining={adjust.remaining} onOpen={adjust.onOpen} label={adjust.label} />
          </div>
        )}
        <ProgressBar fraction={fraction} />
        <div className="mt-6 flex justify-center gap-4 short:mt-2 short:gap-2">
          {snapshot.isManualAdvance ? (
            <Button
              size="lg"
              onClick={onAdvanceManual}
              aria-label="Next"
              className="min-h-24 flex-1 text-4xl font-extrabold uppercase tracking-wide short:min-h-14 short:py-2 short:text-2xl"
            >
              Next
            </Button>
          ) : (
            <>
              <Button
                size="lg"
                variant="ghost"
                onClick={onPrevious}
                disabled={!snapshot.prevAvailable}
                aria-label="Previous interval"
                className="short:min-h-10 short:py-2 short:text-sm"
              >
                ↺ Prev
              </Button>
              <Button
                size="lg"
                variant="secondary"
                onClick={onPause}
                className="flex-1 short:min-h-10 short:py-2 short:text-sm"
              >
                Pause
              </Button>
              <Button
                size="lg"
                variant="secondary"
                onClick={onSkip}
                className="flex-1 short:min-h-10 short:py-2 short:text-sm"
              >
                Skip
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
