import type { SupabaseClient } from '@supabase/supabase-js';
import { PerformedLegSchema, WorkoutSchema, type PerformedLeg, type Workout, type WorkoutSession } from '@/lib/workout/schema';
import { parseSetResults } from '@/lib/workout/setResults';
import type { SetResult } from '@/lib/workout/schema';
import { migrateWorkout } from '@/lib/workout/migrate';
import type { WorkoutSessionRow } from './rows';

/** Reads stored `performed` leniently: bad entries are dropped so one can never break a history page. */
function parsePerformed(value: unknown): PerformedLeg[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = PerformedLegSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

function toDomain(row: WorkoutSessionRow): WorkoutSession {
  return {
    id: row.id,
    userId: row.user_id,
    templateId: row.template_id,
    scheduledWorkoutId: row.scheduled_workout_id,
    workoutSnapshot: WorkoutSchema.parse(migrateWorkout(row.workout_snapshot)),
    title: row.title,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    status: row.status,
    actualDurationSeconds: row.actual_duration_seconds,
    completedIntervals: row.completed_intervals,
    totalIntervals: row.total_intervals,
    stoppedAtStepId: row.stopped_at_step_id,
    notes: row.notes,
    setResults: parseSetResults(row.set_results),
    performed: parsePerformed(row.performed),
    createdAt: row.created_at,
  };
}

export interface CreateSessionInput {
  userId: string;
  templateId?: string | null;
  scheduledWorkoutId?: string | null;
  workoutSnapshot: Workout;
  title: string;
  startedAt: string;
  completedAt?: string | null;
  status: 'completed' | 'partial' | 'abandoned';
  actualDurationSeconds?: number | null;
  completedIntervals?: number | null;
  totalIntervals?: number | null;
  stoppedAtStepId?: string | null;
  notes?: string | null;
  /** Weights recorded per set; omitted/empty when none were logged. */
  setResults?: SetResult[];
  /** Cardio only: what was actually done. */
  performed?: PerformedLeg[];
}

export async function createSession(client: SupabaseClient, input: CreateSessionInput): Promise<WorkoutSession> {
  const { data, error } = await client
    .from('workout_sessions')
    .insert({
      user_id: input.userId,
      template_id: input.templateId ?? null,
      scheduled_workout_id: input.scheduledWorkoutId ?? null,
      workout_snapshot: input.workoutSnapshot,
      title: input.title,
      started_at: input.startedAt,
      completed_at: input.completedAt ?? null,
      status: input.status,
      actual_duration_seconds: input.actualDurationSeconds ?? null,
      completed_intervals: input.completedIntervals ?? null,
      total_intervals: input.totalIntervals ?? null,
      stopped_at_step_id: input.stoppedAtStepId ?? null,
      notes: input.notes ?? null,
      // Only send the column when there is something to store, so a session without weights
      // saves exactly as it did before weights existed.
      ...(input.setResults && input.setResults.length > 0 ? { set_results: input.setResults } : {}),
      ...(input.performed && input.performed.length > 0 ? { performed: input.performed } : {}),
    })
    .select()
    .single();
  if (error) throw error;
  return toDomain(data as WorkoutSessionRow);
}

export async function getSession(client: SupabaseClient, id: string): Promise<WorkoutSession | null> {
  const { data, error } = await client.from('workout_sessions').select().eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? toDomain(data as WorkoutSessionRow) : null;
}

export interface ListSessionsOptions {
  limit?: number;
  cursor?: string; // an ISO startedAt to page before
}

export async function listRecentSessions(
  client: SupabaseClient,
  userId: string,
  options: ListSessionsOptions = {},
): Promise<WorkoutSession[]> {
  let query = client
    .from('workout_sessions')
    .select()
    .eq('user_id', userId)
    .order('started_at', { ascending: false })
    .limit(options.limit ?? 20);
  if (options.cursor) {
    query = query.lt('started_at', options.cursor);
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data as WorkoutSessionRow[]).map(toDomain);
}

export async function getMostRecentSession(client: SupabaseClient, userId: string): Promise<WorkoutSession | null> {
  const sessions = await listRecentSessions(client, userId, { limit: 1 });
  return sessions[0] ?? null;
}

export async function listSessionsBetween(
  client: SupabaseClient,
  userId: string,
  startIso: string,
  endIso: string,
): Promise<WorkoutSession[]> {
  const { data, error } = await client
    .from('workout_sessions')
    .select()
    .eq('user_id', userId)
    .gte('started_at', startIso)
    .lte('started_at', endIso)
    .order('started_at', { ascending: true });
  if (error) throw error;
  return (data as WorkoutSessionRow[]).map(toDomain);
}

export async function listSessionsByTemplate(
  client: SupabaseClient,
  userId: string,
  templateId: string,
): Promise<WorkoutSession[]> {
  const { data, error } = await client
    .from('workout_sessions')
    .select()
    .eq('user_id', userId)
    .eq('template_id', templateId)
    .order('started_at', { ascending: false });
  if (error) throw error;
  return (data as WorkoutSessionRow[]).map(toDomain);
}

/**
 * How often and when each saved workout was done, for the Workouts list. Fetches only
 * two columns (not whole sessions). Looks at the most recent 1000 sessions (the API's own
 * row cap), which is more than this app will hold for a long time.
 */
export async function listTemplateUsageRows(
  client: SupabaseClient,
  userId: string,
): Promise<Array<{ template_id: string | null; started_at: string }>> {
  const { data, error } = await client
    .from('workout_sessions')
    .select('template_id, started_at')
    .eq('user_id', userId)
    .not('template_id', 'is', null)
    .order('started_at', { ascending: false })
    .limit(1000);
  if (error) throw error;
  return data as Array<{ template_id: string | null; started_at: string }>;
}

/**
 * Recent sessions' recorded weights (newest first), used to suggest "last time's" weight.
 * Fetches only the two columns needed. Resolves to [] if the column is unavailable.
 */
export async function listRecentSetResultRows(
  client: SupabaseClient,
  userId: string,
  limit = 30,
): Promise<Array<{ set_results: unknown; started_at: string }>> {
  const { data, error } = await client
    .from('workout_sessions')
    .select('set_results, started_at')
    .eq('user_id', userId)
    .not('set_results', 'is', null)
    .order('started_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data as Array<{ set_results: unknown; started_at: string }>;
}
