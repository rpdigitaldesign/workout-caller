import { z } from 'zod';

/**
 * Central validation limits. Referenced by the AI system prompts, the manual
 * editor's input constraints, and these schemas, so there's exactly one
 * place that defines "reasonable" for a workout.
 */
export const LIMITS = {
  STEP_NAME_MAX: 80,
  NOTES_MAX: 300,
  TITLE_MAX: 120,
  TAG_MAX: 30,
  MAX_TAGS: 10,
  MAX_STEPS: 200,
  MAX_ROUNDS: 50,
  MAX_BLOCKS: 20,
  BLOCK_NAME_MAX: 40,
  MAX_STEP_SECONDS: 3600, // 1 hour per step — sanity cap
  MAX_REPS: 10000,
  MAX_TOTAL_DURATION_SECONDS: 6 * 60 * 60, // 6 hours — sanity cap on a whole workout
  MAX_RAW_TEXT_CHARS: 4000, // input cap for /api/parse-workout
  MAX_INSTRUCTION_CHARS: 500, // input cap for /api/modify-workout instructions
  MAX_COMMAND_TEXT_CHARS: 500, // input cap for /api/parse-command
} as const;

/** Largest weight accepted for one set, in pounds (a sanity cap, not a recommendation). */
export const MAX_SET_WEIGHT_LB = 2000;

/** Pause between the left and right side of a timed exercise when none is chosen. */
export const DEFAULT_SWITCH_SECONDS = 5;
export const MAX_SWITCH_SECONDS = 600;

/** Sanity caps for treadmill cardio parts. */
export const MAX_SPEED_MPH = 25;
export const MAX_INCLINE_PCT = 40;
export const MAX_DISTANCE_MILES = 100;
export const MAX_CARDIO_PART_SECONDS = 4 * 3600;

/** What kind of session a workout is. Older workouts have none, which means strength. */
export const WorkoutTypeSchema = z.enum(['strength', 'stretch', 'cardio']);
export type WorkoutType = z.infer<typeof WorkoutTypeSchema>;

/**
 * An exercise has exactly one "amount" — reps OR duration, never both
 * (enforced by the refine below; both null remains valid, meaning the
 * amount is genuinely unspecified — the AI parser must emit that rather
 * than invent a number, and the timer engine treats a null-duration step
 * as "manual advance": it never auto-completes, the user taps Next).
 *
 * `restAfterSeconds` is the rest between this exercise and the next one in the
 * SAME list (warm-up, a block, or cool-down). See WorkoutBlockSchema and
 * `buildSegments()` in engine.ts for what happens at the ends of those lists.
 */
export const WorkoutStepSchema = z
  .object({
    id: z.uuid(),
    name: z.string().trim().min(1).max(LIMITS.STEP_NAME_MAX),
    // The cap is the cardio one; the strength editor keeps exercises to LIMITS.MAX_STEP_SECONDS.
    durationSeconds: z.number().int().positive().max(MAX_CARDIO_PART_SECONDS).nullable(),
    reps: z.number().int().positive().max(LIMITS.MAX_REPS).nullable().default(null),
    restAfterSeconds: z.number().int().nonnegative().max(LIMITS.MAX_STEP_SECONDS).nullable().default(null),
    /** Optional planned weight in pounds. Pre-fills the weight logger and is recorded for each set if you log nothing. */
    weightLb: z.number().positive().max(MAX_SET_WEIGHT_LB).nullable().default(null),
    notes: z.string().trim().max(LIMITS.NOTES_MAX).nullable().default(null),
    announce: z.string().trim().max(LIMITS.STEP_NAME_MAX).nullable().default(null),
    /** Done on each side. Timed: runs left, a switch pause, then right. Reps: "10 reps each side". */
    eachSide: z.boolean().optional(),
    /** The pause between left and right for a timed exercise; 0 = none. Defaults to DEFAULT_SWITCH_SECONDS. */
    switchSeconds: z.number().int().nonnegative().max(MAX_SWITCH_SECONDS).optional(),
    /** Cardio only. Treadmill speed and incline. */
    speedMph: z.number().positive().max(MAX_SPEED_MPH).optional(),
    inclinePct: z.number().nonnegative().max(MAX_INCLINE_PCT).optional(),
    /** Cardio only. Set instead of a time; the time then follows from distance and speed (see cardio.ts). */
    distanceMiles: z.number().positive().max(MAX_DISTANCE_MILES).optional(),
  })
  .refine((step) => !(step.durationSeconds !== null && step.reps !== null), {
    message: 'A step cannot have both a duration and a rep count — choose one.',
    path: ['reps'],
  });
export type WorkoutStep = z.infer<typeof WorkoutStepSchema>;

/**
 * A block is an ordered list of exercises done `rounds` times before the next block starts.
 *
 * - `roundRestSeconds` is the rest between one round of this block and the next.
 * - `restAfterSeconds` is the one-time rest after the block's final round, before the next
 *   block (or before the cool-down). It is ignored if nothing follows.
 * - The LAST exercise's own `restAfterSeconds` is therefore never used inside a block (the
 *   value is kept, so it applies again if the exercise is moved up).
 */
export const WorkoutBlockSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().max(LIMITS.BLOCK_NAME_MAX).nullable().default(null),
  rounds: z.number().int().positive().max(LIMITS.MAX_ROUNDS).default(1),
  roundRestSeconds: z.number().int().nonnegative().max(LIMITS.MAX_STEP_SECONDS).nullable().default(null),
  restAfterSeconds: z.number().int().nonnegative().max(LIMITS.MAX_STEP_SECONDS).nullable().default(null),
  steps: z.array(WorkoutStepSchema).min(1).max(LIMITS.MAX_STEPS),
});
export type WorkoutBlock = z.infer<typeof WorkoutBlockSchema>;

/**
 * Warm-up, then each block in order, then cool-down. The warm-up and cool-down are flat
 * lists; the last warm-up exercise's `restAfterSeconds` is the one-time rest before the
 * first block. See `buildSegments()` in engine.ts for the exact playback rules. Workouts
 * saved before blocks existed (one `steps` list with `rounds`) are converted into a
 * single block when read (see migrate.ts).
 */
export const WorkoutSchema = z
  .object({
    title: z.string().trim().min(1).max(LIMITS.TITLE_MAX),
    type: WorkoutTypeSchema.optional(),
    warmup: z.array(WorkoutStepSchema).max(LIMITS.MAX_STEPS).default([]),
    blocks: z.array(WorkoutBlockSchema).min(1).max(LIMITS.MAX_BLOCKS),
    cooldown: z.array(WorkoutStepSchema).max(LIMITS.MAX_STEPS).default([]),
    notes: z.string().trim().max(LIMITS.NOTES_MAX).nullable().default(null),
    tags: z.array(z.string().trim().max(LIMITS.TAG_MAX)).max(LIMITS.MAX_TAGS).default([]),
    // Reserved for future versions (weights/reps tracking, exercise metadata).
    // Not read or written by any V1 feature — present only so a later
    // version can add data here without a schema migration.
    targetMuscleGroups: z.array(z.string().max(40)).optional(),
    equipment: z.array(z.string().max(40)).optional(),
  })
  .refine(
    (workout) => {
      const totalSteps = workout.blocks.reduce(
        (sum, block) => sum + block.steps.length * block.rounds,
        workout.warmup.length + workout.cooldown.length,
      );
      return totalSteps <= LIMITS.MAX_STEPS * LIMITS.MAX_ROUNDS;
    },
    { message: 'Workout has an unreasonable number of total intervals.' },
  );
export type Workout = z.infer<typeof WorkoutSchema>;

export const WorkoutTemplateSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  workout: WorkoutSchema,
  source: z.enum(['ai', 'manual']),
  parentTemplateId: z.uuid().nullable().default(null),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type WorkoutTemplate = z.infer<typeof WorkoutTemplateSchema>;

export const ScheduledStatusEnum = z.enum(['scheduled', 'completed', 'skipped', 'cancelled']);
export type ScheduledStatus = z.infer<typeof ScheduledStatusEnum>;

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_ONLY_RE = /^\d{2}:\d{2}(:\d{2})?$/;

export const ScheduledWorkoutSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  templateId: z.uuid().nullable().default(null),
  // Immutable copy taken at schedule time. If the source template changes
  // later, this snapshot does NOT change.
  workoutSnapshot: WorkoutSchema,
  title: z.string().trim().min(1).max(LIMITS.TITLE_MAX),
  // Plain calendar date (YYYY-MM-DD), not a timestamp — prevents any
  // timezone conversion from shifting the date by a day.
  scheduledDate: z.string().regex(DATE_ONLY_RE, 'Expected YYYY-MM-DD'),
  scheduledTime: z.string().regex(TIME_ONLY_RE, 'Expected HH:MM or HH:MM:SS').nullable().default(null),
  timezone: z.string().nullable().default(null),
  status: ScheduledStatusEnum,
  skipReason: z.string().trim().max(LIMITS.NOTES_MAX).nullable().default(null),
  resultingSessionId: z.uuid().nullable().default(null),
  notes: z.string().trim().max(LIMITS.NOTES_MAX).nullable().default(null),
  // Position among the day's workouts when arranged by hand; null = not arranged (see lib/calendar/order.ts).
  sortOrder: z.number().int().nonnegative().nullable().default(null),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ScheduledWorkout = z.infer<typeof ScheduledWorkoutSchema>;

export const SessionStatusEnum = z.enum(['completed', 'partial', 'abandoned']);
export type SessionStatus = z.infer<typeof SessionStatusEnum>;

/**
 * The weight used for one set of one exercise during a session, in pounds. Identity is
 * (origin, stepId, round): `round` is the 1-based round for main-section sets and null
 * for warmup/cooldown. `name` is stored so history and "last time" suggestions still make
 * sense after the exercise is renamed or the workout is deleted.
 */
export const SetResultSchema = z.object({
  stepId: z.string().min(1),
  name: z.string().trim().min(1).max(LIMITS.STEP_NAME_MAX),
  origin: z.enum(['warmup', 'main', 'cooldown']),
  round: z.number().int().positive().nullable(),
  weightLb: z.number().nonnegative().max(MAX_SET_WEIGHT_LB),
});
export type SetResult = z.infer<typeof SetResultSchema>;

/** One stretch of a cardio session at one speed and incline, as actually done. */
export const PerformedLegSchema = z.object({
  stepId: z.string(),
  name: z.string(),
  origin: z.enum(['warmup', 'main', 'cooldown']),
  round: z.number().int().nullable(),
  speedMph: z.number().positive().nullable(),
  inclinePct: z.number().nonnegative().nullable(),
  seconds: z.number().nonnegative(),
});
export type PerformedLeg = z.infer<typeof PerformedLegSchema>;

export const WorkoutSessionSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  templateId: z.uuid().nullable().default(null),
  scheduledWorkoutId: z.uuid().nullable().default(null),
  // Immutable copy of exactly what was performed. Never changes even if
  // the template or scheduled workout it came from changes or is deleted.
  workoutSnapshot: WorkoutSchema,
  title: z.string().trim().min(1).max(LIMITS.TITLE_MAX),
  startedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable().default(null),
  status: SessionStatusEnum,
  actualDurationSeconds: z.number().int().nonnegative().nullable().default(null),
  completedIntervals: z.number().int().nonnegative().nullable().default(null),
  totalIntervals: z.number().int().nonnegative().nullable().default(null),
  stoppedAtStepId: z.uuid().nullable().default(null),
  notes: z.string().trim().max(LIMITS.NOTES_MAX).nullable().default(null),
  setResults: z.array(SetResultSchema).default([]),
  performed: z.array(PerformedLegSchema).optional(),
  createdAt: z.iso.datetime(),
});
export type WorkoutSession = z.infer<typeof WorkoutSessionSchema>;

/** Result from /api/parse-workout — either a valid Workout, or a validation problem to show the user rather than a guessed workout. */
export const ParseWorkoutResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), workout: WorkoutSchema }),
  z.object({
    ok: z.literal(false),
    error: z.enum(['ai_unavailable', 'invalid_ai_output', 'input_too_long', 'rate_limited', 'empty_input']),
    message: z.string(),
  }),
]);
export type ParseWorkoutResult = z.infer<typeof ParseWorkoutResultSchema>;

export const ModifyWorkoutResultSchema = ParseWorkoutResultSchema;
export type ModifyWorkoutResult = z.infer<typeof ModifyWorkoutResultSchema>;
