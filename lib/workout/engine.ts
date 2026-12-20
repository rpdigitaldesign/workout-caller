import { DEFAULT_SWITCH_SECONDS, type PerformedLeg, type Workout, type WorkoutStep } from './schema';
import { isCardioPart, partSeconds } from './cardio';
import { applyAdjustment, type RemainingAdjustment } from './adjust';

/**
 * The workout engine is the single most important module in this app
 * (timer reliability is priority #1). It is a pure, framework-free state
 * machine: no setInterval-decrementing-a-counter, no DOM access, no
 * dependency on React. The only authoritative measure of time is
 * `targetEndTimestamp` (an epoch-ms deadline) compared against a `now`
 * passed in by the caller — this is what makes the timer immune to drift
 * from a throttled/backgrounded tab, since `remaining` is always
 * recomputed from real timestamps rather than accumulated by ticking.
 */

export type EngineState =
  | 'idle'
  | 'preparing'
  | 'exercise'
  | 'rest'
  | 'roundRest'
  | 'paused'
  | 'complete';

export type SegmentOrigin = 'warmup' | 'main' | 'cooldown';
export type SegmentKind = 'exercise' | 'rest' | 'roundRest';

export interface Segment {
  /** Stable-within-a-run key (not persisted) — unique per occurrence, since the same step id repeats across rounds. */
  key: string;
  origin: SegmentOrigin;
  kind: SegmentKind;
  name: string;
  /** null = manual-advance: the engine never auto-completes this segment; the user must call advanceManualStep(). */
  durationSeconds: number | null;
  /** Rep count for a reps-based exercise segment; null for duration-based or synthetic rest segments. Mutually exclusive with durationSeconds by schema construction. */
  reps: number | null;
  /** Planned weight in pounds for an exercise segment, or null (always null for rest segments). */
  weightLb: number | null;
  announce: string | null;
  /** The WorkoutStep.id this segment was built from, or null for a synthetic rest/round-rest segment. */
  stepId: string | null;
  /** 1-based round number within its block for 'main' segments, else null. */
  roundNumber: number | null;
  /** 1-based block number for 'main' segments, else null. */
  blockNumber: number | null;
  /** How many rounds that block has; null outside blocks. */
  blockRounds: number | null;
  blockName: string | null;
  /** 'left' / 'right' for the two halves of a timed both-sides exercise; 'each' when one segment covers both. */
  side?: 'left' | 'right' | 'each' | null;
  /** A pause to change sides (a rest, but not one the exercise is over after). */
  isSwitch?: boolean;
  notes?: string | null;
  /** Cardio parts only. */
  speedMph?: number | null;
  inclinePct?: number | null;
  distanceMiles?: number | null;
}

/** Where a segment sits: which round of which block (all null in the warm-up and cool-down). */
type Place = Pick<Segment, 'roundNumber' | 'blockNumber' | 'blockRounds' | 'blockName'>;
const OUTSIDE_BLOCKS: Place = { roundNumber: null, blockNumber: null, blockRounds: null, blockName: null };

export type CompletionReason = 'finished' | 'early' | null;

export interface TimerSnapshot {
  state: EngineState;
  segmentIndex: number; // -1 before the workout has started
  totalSegments: number;
  roundNumber: number | null;
  /** Rounds in the block now playing (the first block's during get-ready; 1 outside blocks). */
  totalRounds: number;
  /** 1-based block now playing, or null in the warm-up and cool-down. */
  blockNumber: number | null;
  totalBlocks: number;
  /** ms remaining in the current segment; null when paused-with-no-timer, manual-advance, idle, or complete. */
  remainingMs: number | null;
  targetEndTimestamp: number | null;
  elapsedTotalMs: number;
  isManualAdvance: boolean;
  currentSegment: Segment | null;
  nextSegment: Segment | null;
  /** The next segment that is an actual exercise (skips any rest in between); null when none remain. */
  nextExercise: Segment | null;
  /** The segment just before the current one (the set just finished, during a rest); null at the start. */
  previousSegment: Segment | null;
  prevAvailable: boolean;
  completionReason: CompletionReason;
  /** Cardio only: what has been done so far, one entry per stretch at one speed and incline. */
  performed?: PerformedLeg[];
  /** Cardio only: how much of the stretch now being done isn't in `performed` yet. */
  legElapsedMs?: number;
}

const PAUSABLE_STATES: ReadonlySet<EngineState> = new Set([
  'preparing',
  'exercise',
  'rest',
  'roundRest',
]);
const SKIPPABLE_STATES: ReadonlySet<EngineState> = new Set(['exercise', 'rest', 'roundRest']);

function toSegment(step: WorkoutStep, origin: SegmentOrigin, place: Place, seq: number): Segment {
  return {
    key: `${origin}-${step.id}-${seq}`,
    origin,
    kind: 'exercise',
    name: step.name,
    durationSeconds: partSeconds(step),
    reps: step.reps,
    weightLb: step.weightLb ?? null,
    announce: step.announce,
    notes: step.notes,
    stepId: step.id,
    ...(isCardioPart(step)
      ? { speedMph: step.speedMph ?? null, inclinePct: step.inclinePct ?? null, distanceMiles: step.distanceMiles ?? null }
      : {}),
    ...place,
  };
}

function restSegment(
  origin: SegmentOrigin,
  seconds: number,
  place: Place,
  kind: Extract<SegmentKind, 'rest' | 'roundRest'>,
  seq: number,
): Segment {
  return {
    key: `${kind}-${origin}-${seq}`,
    origin,
    kind,
    name: 'Rest',
    durationSeconds: seconds,
    reps: null,
    weightLb: null,
    announce: null,
    stepId: null,
    ...place,
  };
}

/**
 * Flattens a Workout into an ordered list of Segments: warm-up, then every round of each
 * block in turn, then cool-down.
 *
 * Rest rules:
 * - Between two exercises in the same list: the first one's `restAfterSeconds`.
 * - The LAST warm-up exercise's `restAfterSeconds` is the one-time rest before block 1.
 * - At the end of a block's round (not its final round): the block's `roundRestSeconds`.
 * - After a block's final round: the block's `restAfterSeconds`, once. The last
 *   exercise's own rest is never used inside a block, so the two can't double up.
 * - Nothing is ever added after the very last exercise of the workout.
 */
export function buildSegments(workout: Workout): Segment[] {
  const segments: Segment[] = [];
  let seq = 0;

  function pushRest(origin: SegmentOrigin, seconds: number | null, place: Place, kind: 'rest' | 'roundRest' = 'rest') {
    if (seconds !== null && seconds > 0) segments.push(restSegment(origin, seconds, place, kind, seq++));
  }

  /** One exercise: a single segment, or left / switch / right for a timed both-sides one. */
  function pushExercise(step: WorkoutStep, origin: SegmentOrigin, place: Place) {
    if (!step.eachSide) {
      segments.push(toSegment(step, origin, place, seq++));
    } else if (step.durationSeconds === null) {
      segments.push({ ...toSegment(step, origin, place, seq++), side: 'each' });
    } else {
      segments.push({ ...toSegment(step, origin, place, seq++), side: 'left' });
      const pause = step.switchSeconds ?? DEFAULT_SWITCH_SECONDS;
      if (pause > 0) segments.push({ ...restSegment(origin, pause, place, 'rest', seq++), name: 'Switch sides', isSwitch: true });
      segments.push({ ...toSegment(step, origin, place, seq++), side: 'right' });
    }
  }

  for (const step of workout.warmup) {
    pushExercise(step, 'warmup', OUTSIDE_BLOCKS);
    pushRest('warmup', step.restAfterSeconds, OUTSIDE_BLOCKS);
  }

  workout.blocks.forEach((block, b) => {
    const isLastThing = b === workout.blocks.length - 1 && workout.cooldown.length === 0;
    for (let round = 1; round <= block.rounds; round++) {
      const place: Place = { roundNumber: round, blockNumber: b + 1, blockRounds: block.rounds, blockName: block.name };
      block.steps.forEach((step, i) => {
        pushExercise(step, 'main', place);
        if (i < block.steps.length - 1) pushRest('main', step.restAfterSeconds, place);
        else if (round < block.rounds) pushRest('main', block.roundRestSeconds, place, 'roundRest');
        else if (!isLastThing) pushRest('main', block.restAfterSeconds, place);
      });
    }
  });

  workout.cooldown.forEach((step, i) => {
    pushExercise(step, 'cooldown', OUTSIDE_BLOCKS);
    if (i < workout.cooldown.length - 1) pushRest('cooldown', step.restAfterSeconds, OUTSIDE_BLOCKS);
  });

  return segments;
}

export interface WorkoutEngineOptions {
  getReadySeconds: number;
}

export class WorkoutEngine {
  private segments: Segment[];
  private readonly totalBlocks: number;
  private readonly firstBlockRounds: number;
  private readonly maxCascade: number;
  private readonly getReadySeconds: number;

  private state: EngineState = 'idle';
  private segmentIndex = -1;
  private targetEndTimestamp: number | null = null;

  private pausedFromState: EngineState | null = null;
  private pausedAt: number | null = null;
  private remainingMsAtPause: number | null = null;

  private startedAtWallClock: number | null = null;
  private totalPausedMs = 0;
  private completionReason: CompletionReason = null;
  private finishedElapsedMs: number | null = null;

  /** Cardio only: the record of what was actually done. */
  private readonly logsPerformance: boolean;
  private performed: PerformedLeg[] = [];
  private legStartElapsedMs: number | null = null;

  constructor(workout: Workout, options: WorkoutEngineOptions) {
    this.segments = buildSegments(workout);
    this.totalBlocks = workout.blocks.length;
    this.firstBlockRounds = workout.blocks[0]?.rounds ?? 1;
    this.maxCascade = this.segments.length + 2;
    this.getReadySeconds = Math.max(0, options.getReadySeconds);
    this.logsPerformance = workout.type === 'cardio';
  }

  /** Time spent exercising (pauses excluded) as of the moment `at`. */
  private activeElapsed(at: number): number {
    return this.startedAtWallClock === null ? 0 : Math.max(0, at - this.startedAtWallClock - this.totalPausedMs);
  }

  /** Writes down the stretch just done, ending at `at`. */
  private closeLeg(at: number): void {
    const segment = this.currentSegmentOrNull();
    const start = this.legStartElapsedMs;
    this.legStartElapsedMs = null;
    if (!this.logsPerformance || start === null || !segment || segment.kind !== 'exercise' || segment.stepId === null) return;
    const seconds = Math.round((this.activeElapsed(at) - start) / 100) / 10;
    if (seconds < 1) return;
    this.performed = [
      ...this.performed,
      {
        stepId: segment.stepId,
        name: segment.name,
        origin: segment.origin,
        round: segment.roundNumber,
        speedMph: segment.speedMph ?? null,
        inclinePct: segment.inclinePct ?? null,
        seconds,
      },
    ];
  }

  /**
   * Reconstructs a paused engine at a previously-saved point (used for
   * active-workout recovery after a reload). Always restores into the
   * `paused` state — never auto-resumes speech/audio, since resuming
   * requires a fresh user gesture. `elapsedTotalMsAtSave` is preserved so
   * elapsedTotalMs keeps counting up correctly after resume.
   */
  restoreFromRecovery(
    params: {
      segmentIndex: number;
      remainingMs: number | null;
      elapsedTotalMsAtSave: number;
      performed?: PerformedLeg[];
      legElapsedMs?: number;
    },
    now = Date.now(),
  ): TimerSnapshot {
    if (this.state !== 'idle') return this.getSnapshot(now);
    const clamped = Math.max(0, Math.min(params.segmentIndex, this.segments.length - 1));
    this.segmentIndex = clamped;
    this.startedAtWallClock = now - params.elapsedTotalMsAtSave;
    this.totalPausedMs = 0;
    const segment = this.segments[clamped]!;
    this.pausedFromState = segment.kind;
    this.pausedAt = now;
    this.remainingMsAtPause = segment.durationSeconds !== null ? params.remainingMs : null;
    this.performed = params.performed ?? [];
    this.legStartElapsedMs = params.elapsedTotalMsAtSave - (params.legElapsedMs ?? 0);
    this.state = 'paused';
    this.targetEndTimestamp = null;
    return this.getSnapshot(now);
  }

  /** idle -> preparing. Must be called synchronously inside a user-gesture handler (Start Workout tap) so callers can also init AudioContext/speechSynthesis/wakeLock in the same gesture. */
  start(now = Date.now()): TimerSnapshot {
    if (this.state !== 'idle') return this.getSnapshot(now);
    this.startedAtWallClock = now;
    this.totalPausedMs = 0;
    this.state = 'preparing';
    this.segmentIndex = -1;
    this.targetEndTimestamp = now + this.getReadySeconds * 1000; // 0s get-ready resolves immediately via tick() below
    return this.tick(now);
  }

  pause(now = Date.now()): TimerSnapshot {
    if (!PAUSABLE_STATES.has(this.state)) return this.getSnapshot(now);
    this.pausedFromState = this.state;
    this.pausedAt = now;
    this.remainingMsAtPause = this.targetEndTimestamp !== null ? Math.max(0, this.targetEndTimestamp - now) : null;
    this.state = 'paused';
    this.targetEndTimestamp = null;
    return this.getSnapshot(now);
  }

  resume(now = Date.now()): TimerSnapshot {
    if (this.state !== 'paused' || this.pausedFromState === null || this.pausedAt === null) {
      return this.getSnapshot(now);
    }
    this.totalPausedMs += now - this.pausedAt;
    this.state = this.pausedFromState;
    this.targetEndTimestamp = this.remainingMsAtPause !== null ? now + this.remainingMsAtPause : null;
    this.pausedFromState = null;
    this.pausedAt = null;
    this.remainingMsAtPause = null;
    return this.getSnapshot(now);
  }

  /** Discards any remaining time in the current segment and starts the next one at its full duration. */
  skipForward(now = Date.now()): TimerSnapshot {
    if (!SKIPPABLE_STATES.has(this.state)) return this.getSnapshot(now);
    const nextIndex = this.segmentIndex + 1;
    if (nextIndex >= this.segments.length) {
      this.finish('finished', now);
      return this.getSnapshot(now);
    }
    this.closeLeg(now);
    this.segmentIndex = nextIndex;
    this.enterSegmentAt(now);
    return this.getSnapshot(now);
  }

  /** Returns to the previous segment at its full duration; clamps at the first segment rather than going negative. */
  skipBackward(now = Date.now()): TimerSnapshot {
    if (!SKIPPABLE_STATES.has(this.state)) return this.getSnapshot(now);
    this.closeLeg(now);
    this.segmentIndex = Math.max(0, this.segmentIndex - 1);
    this.enterSegmentAt(now);
    return this.getSnapshot(now);
  }

  /** For a manual-advance (durationSeconds === null) segment: the user taps Next instead of it auto-timing-out. */
  advanceManualStep(now = Date.now()): TimerSnapshot {
    const current = this.currentSegmentOrNull();
    if (!current || current.durationSeconds !== null) return this.getSnapshot(now);
    return this.skipForward(now);
  }

  /**
   * Changes the plan for the sets still to come of one exercise (see RemainingAdjustment).
   * The segment in progress and everything before it are untouched, so the running timer
   * is not disturbed.
   */
  adjustRemaining(adjustment: RemainingAdjustment, now = Date.now()): TimerSnapshot {
    if (adjustment.onlyIndex === this.segmentIndex && this.currentSegmentOrNull()) {
      this.changeCurrent(adjustment, now);
    } else {
      this.segments = applyAdjustment(this.segments, adjustment);
    }
    return this.getSnapshot(now);
  }

  /**
   * Changes the part being done right now. A time part keeps the time already done against
   * its new time; a distance part keeps the distance already covered, so a faster speed
   * means less time left.
   */
  private changeCurrent(adjustment: RemainingAdjustment, now: number): void {
    const paused = this.state === 'paused';
    const at = paused && this.pausedAt !== null ? this.pausedAt : now;
    const before = this.currentSegmentOrNull()!;
    const remaining = paused
      ? this.remainingMsAtPause
      : this.targetEndTimestamp !== null
        ? Math.max(0, this.targetEndTimestamp - now)
        : null;

    this.closeLeg(at);
    this.segments = applyAdjustment(this.segments, adjustment);
    const after = this.currentSegmentOrNull()!;
    this.legStartElapsedMs = this.activeElapsed(at);

    let next: number | null = null;
    if (after.durationSeconds !== null) {
      if (remaining === null || before.durationSeconds === null) {
        next = after.durationSeconds * 1000;
      } else if (after.distanceMiles != null && before.distanceMiles != null && before.speedMph && after.speedMph) {
        const done = before.distanceMiles - ((remaining / 1000) * before.speedMph) / 3600;
        next = (Math.max(0, after.distanceMiles - done) / after.speedMph) * 3600 * 1000;
      } else {
        next = Math.max(0, after.durationSeconds * 1000 - (before.durationSeconds * 1000 - remaining));
      }
    }
    if (paused) this.remainingMsAtPause = next;
    else this.targetEndTimestamp = next === null ? null : now + next;
  }

  /** Ends the workout before it would naturally finish (the "End Workout" flow). Caller is responsible for the confirmation dialog. */
  endEarly(now = Date.now()): TimerSnapshot {
    if (this.state === 'idle' || this.state === 'complete') return this.getSnapshot(now);
    // Time spent paused just before ending is not exercise time.
    if (this.state === 'paused' && this.pausedAt !== null) {
      this.totalPausedMs += now - this.pausedAt;
      this.pausedAt = null;
    }
    this.finish('early', now);
    return this.getSnapshot(now);
  }

  /**
   * The reconciliation call. Must be invoked by the caller on a recurring
   * basis (e.g. every 250ms) AND immediately on `visibilitychange` back to
   * visible AND immediately after `resume()`. Never decrements a counter —
   * always recomputes from `now` vs `targetEndTimestamp`, cascading
   * through every segment boundary that has already passed (e.g. several
   * intervals' worth of time if the tab was backgrounded) rather than
   * jumping straight to wherever `now` lands.
   */
  tick(now = Date.now()): TimerSnapshot {
    let guard = 0;
    while (
      this.state !== 'paused' &&
      this.state !== 'complete' &&
      this.targetEndTimestamp !== null &&
      now >= this.targetEndTimestamp &&
      guard < this.maxCascade
    ) {
      this.advanceOneSegment();
      guard++;
    }
    return this.getSnapshot(now);
  }

  getSnapshot(now = Date.now()): TimerSnapshot {
    const segment = this.currentSegmentOrNull();
    const nextSegment = this.computeNextSegment();
    const nextExercise = this.computeNextExercise();
    const previousSegment = this.segmentIndex > 0 ? (this.segments[this.segmentIndex - 1] ?? null) : null;

    let remainingMs: number | null;
    if (this.state === 'paused') {
      remainingMs = this.remainingMsAtPause;
    } else if (this.targetEndTimestamp !== null) {
      remainingMs = Math.max(0, this.targetEndTimestamp - now);
    } else {
      remainingMs = null;
    }

    const clockNow = this.state === 'paused' && this.pausedAt !== null ? this.pausedAt : now;
    const elapsedTotalMs = this.finishedElapsedMs ?? this.activeElapsed(clockNow);

    return {
      state: this.state,
      segmentIndex: this.segmentIndex,
      totalSegments: this.segments.length,
      roundNumber: segment?.roundNumber ?? null,
      totalRounds: segment ? (segment.blockRounds ?? 1) : this.firstBlockRounds,
      blockNumber: segment?.blockNumber ?? null,
      totalBlocks: this.totalBlocks,
      remainingMs,
      targetEndTimestamp: this.targetEndTimestamp,
      elapsedTotalMs,
      isManualAdvance: segment?.durationSeconds === null,
      currentSegment: segment,
      nextSegment,
      nextExercise,
      previousSegment,
      prevAvailable: this.segmentIndex > 0,
      completionReason: this.completionReason,
      ...(this.logsPerformance
        ? {
            performed: this.performed,
            legElapsedMs: this.legStartElapsedMs === null ? 0 : Math.max(0, elapsedTotalMs - this.legStartElapsedMs),
          }
        : {}),
    };
  }

  private currentSegmentOrNull(): Segment | null {
    return this.segmentIndex >= 0 && this.segmentIndex < this.segments.length
      ? this.segments[this.segmentIndex]!
      : null;
  }

  private computeNextExercise(): Segment | null {
    const from = this.state === 'preparing' ? 0 : this.segmentIndex + 1;
    for (let i = from; i < this.segments.length; i++) {
      const segment = this.segments[i]!;
      if (segment.kind === 'exercise') return segment;
    }
    return null;
  }

  private computeNextSegment(): Segment | null {
    if (this.state === 'preparing') return this.segments[0] ?? null;
    const nextIndex = this.segmentIndex + 1;
    return nextIndex < this.segments.length ? this.segments[nextIndex]! : null;
  }

  /** Advances exactly one step during tick()'s cascade: preparing -> first segment, or segment N -> N+1 -> complete. Anchors the new deadline to the OLD deadline (not `now`) so cascading through several missed boundaries doesn't drift. */
  private advanceOneSegment(): void {
    const anchor = this.targetEndTimestamp!;
    if (this.state === 'preparing') {
      this.segmentIndex = 0;
      this.enterSegmentAt(anchor);
      return;
    }
    const nextIndex = this.segmentIndex + 1;
    if (nextIndex >= this.segments.length) {
      this.finish('finished', anchor);
      return;
    }
    this.closeLeg(anchor);
    this.segmentIndex = nextIndex;
    this.enterSegmentAt(anchor);
  }

  /** Enters `segments[segmentIndex]` with a deadline anchored at `anchor` — `now` for skip/previous/manual-advance (discards remaining time), or the previous segment's exact boundary for tick()'s cascade (avoids drift). */
  private enterSegmentAt(anchor: number): void {
    const segment = this.segments[this.segmentIndex]!;
    this.state = segment.kind;
    this.targetEndTimestamp = segment.durationSeconds !== null ? anchor + segment.durationSeconds * 1000 : null;
    this.legStartElapsedMs = this.activeElapsed(anchor);
  }

  private finish(reason: 'finished' | 'early', at: number): void {
    this.closeLeg(at);
    // The clock stops here, so the time shown afterwards doesn't keep counting.
    this.finishedElapsedMs = this.activeElapsed(at);
    this.state = 'complete';
    this.targetEndTimestamp = null;
    this.completionReason = reason;
  }
}
