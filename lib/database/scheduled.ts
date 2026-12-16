import type { SupabaseClient } from '@supabase/supabase-js';
import { WorkoutSchema, type ScheduledWorkout, type Workout } from '@/lib/workout/schema';
import { migrateWorkout } from '@/lib/workout/migrate';
import type { ScheduledWorkoutRow } from './rows';
import { compareScheduled } from '@/lib/calendar/order';

function toDomain(row: ScheduledWorkoutRow): ScheduledWorkout {
  return {
    id: row.id,
    userId: row.user_id,
    templateId: row.template_id,
    workoutSnapshot: WorkoutSchema.parse(migrateWorkout(row.workout_snapshot)),
    title: row.title,
    scheduledDate: row.scheduled_date,
    scheduledTime: row.scheduled_time,
    timezone: row.timezone,
    status: row.status,
    skipReason: row.skip_reason,
    resultingSessionId: row.resulting_session_id,
    notes: row.notes,
    sortOrder: row.sort_order ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface CreateScheduledWorkoutInput {
  userId: string;
  templateId?: string | null;
  workoutSnapshot: Workout;
  title: string;
  scheduledDate: string;
  scheduledTime?: string | null;
  timezone?: string | null;
  notes?: string | null;
}

/** Always snapshots the workout at schedule time — never re-reads the template later. */
export async function scheduleWorkout(
  client: SupabaseClient,
  input: CreateScheduledWorkoutInput,
): Promise<ScheduledWorkout> {
  const { data, error } = await client
    .from('scheduled_workouts')
    .insert({
      user_id: input.userId,
      template_id: input.templateId ?? null,
      workout_snapshot: input.workoutSnapshot,
      title: input.title,
      scheduled_date: input.scheduledDate,
      scheduled_time: input.scheduledTime ?? null,
      timezone: input.timezone ?? null,
      notes: input.notes ?? null,
      status: 'scheduled',
    })
    .select()
    .single();
  if (error) throw error;
  return toDomain(data as ScheduledWorkoutRow);
}

/** Most days one "schedule on several days" action may create (12 weeks, every day, with a little room). */
export const MAX_SCHEDULE_DATES = 90;

export interface ScheduleOnDatesInput extends Omit<CreateScheduledWorkoutInput, 'scheduledDate'> {
  dates: string[];
}

/**
 * Schedules the same workout on several days. Each day becomes its own independent copy
 * (its own snapshot), exactly as if you had scheduled them one by one — editing,
 * rescheduling or deleting one never touches the others. All copies go in with ONE insert,
 * so either every day is scheduled or (on an error) none is.
 */
export async function scheduleWorkoutOnDates(
  client: SupabaseClient,
  input: ScheduleOnDatesInput,
): Promise<ScheduledWorkout[]> {
  const dates = [...new Set(input.dates)].sort();
  if (dates.length === 0) throw new Error('Pick at least one day to schedule.');
  if (dates.length > MAX_SCHEDULE_DATES) throw new Error(`You can schedule at most ${MAX_SCHEDULE_DATES} days at once.`);
  if (dates.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))) throw new Error('One of the dates is not valid.');

  const { data, error } = await client
    .from('scheduled_workouts')
    .insert(
      dates.map((date) => ({
        user_id: input.userId,
        template_id: input.templateId ?? null,
        workout_snapshot: input.workoutSnapshot,
        title: input.title,
        scheduled_date: date,
        scheduled_time: input.scheduledTime ?? null,
        timezone: input.timezone ?? null,
        notes: input.notes ?? null,
        status: 'scheduled',
      })),
    )
    .select();
  if (error) throw error;
  return (data as ScheduledWorkoutRow[]).map(toDomain);
}

export async function getScheduledWorkout(client: SupabaseClient, id: string): Promise<ScheduledWorkout | null> {
  const { data, error } = await client.from('scheduled_workouts').select().eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? toDomain(data as ScheduledWorkoutRow) : null;
}

/**
 * A workout's manual position only means something within its own day, so moving it to a
 * different day clears it (it joins the end of the new day). Passing the day it is moving
 * FROM lets a time-only change keep its place; without it the position is always cleared.
 */
function sortOrderPatch(previousDate: string | undefined, newDate: string): { sort_order: null } | Record<string, never> {
  return previousDate !== undefined && previousDate === newDate ? {} : { sort_order: null };
}

/** Reschedule changes only date/time — never the workout content. */
export async function rescheduleWorkout(
  client: SupabaseClient,
  id: string,
  scheduledDate: string,
  scheduledTime: string | null,
  previousDate?: string,
): Promise<ScheduledWorkout> {
  const { data, error } = await client
    .from('scheduled_workouts')
    .update({ scheduled_date: scheduledDate, scheduled_time: scheduledTime, ...sortOrderPatch(previousDate, scheduledDate) })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return toDomain(data as ScheduledWorkoutRow);
}

/** Skip never deletes the row — an optional, non-required reason may be recorded. */
export async function skipScheduledWorkout(
  client: SupabaseClient,
  id: string,
  reason?: string | null,
): Promise<ScheduledWorkout> {
  const { data, error } = await client
    .from('scheduled_workouts')
    .update({ status: 'skipped', skip_reason: reason ?? null })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return toDomain(data as ScheduledWorkoutRow);
}

/**
 * Removes a planned workout entirely, as though it had never been scheduled.
 * Completed workouts are never deleted here — they are history (the session
 * record is separate and untouched either way).
 *
 * This replaced the old "cancel" (which kept the row with status 'cancelled' and
 * left an x on the calendar). Rows already cancelled by the old behaviour are not
 * deleted from the database; the list queries below simply hide them.
 */
export async function deleteScheduledWorkout(client: SupabaseClient, id: string): Promise<void> {
  const { error } = await client.from('scheduled_workouts').delete().eq('id', id).neq('status', 'completed');
  if (error) throw error;
}

export interface UpdateScheduledWorkoutInput {
  workoutSnapshot: Workout;
  scheduledDate: string;
  scheduledTime: string | null;
  notes: string | null;
  /** The day it was on before this edit; lets an edit that keeps the day keep its manual position. */
  previousDate?: string;
}

/**
 * Edits one planned workout: its exercises/rounds/rests, date, time and notes.
 * Only this scheduled item changes — never the template it came from, and never
 * other scheduled copies. The title follows the workout's own title.
 */
export async function updateScheduledWorkout(
  client: SupabaseClient,
  id: string,
  input: UpdateScheduledWorkoutInput,
): Promise<ScheduledWorkout> {
  const { data, error } = await client
    .from('scheduled_workouts')
    .update({
      workout_snapshot: input.workoutSnapshot,
      title: input.workoutSnapshot.title,
      scheduled_date: input.scheduledDate,
      scheduled_time: input.scheduledTime,
      notes: input.notes,
      ...sortOrderPatch(input.previousDate, input.scheduledDate),
    })
    .eq('id', id)
    .eq('status', 'scheduled')
    .select()
    .single();
  if (error) throw error;
  return toDomain(data as ScheduledWorkoutRow);
}

/** Links a ScheduledWorkout to the WorkoutSession it produced and marks it completed — both records are preserved. */
export async function markScheduledWorkoutCompleted(
  client: SupabaseClient,
  id: string,
  sessionId: string,
): Promise<ScheduledWorkout> {
  const { data, error } = await client
    .from('scheduled_workouts')
    .update({ status: 'completed', resulting_session_id: sessionId })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return toDomain(data as ScheduledWorkoutRow);
}

export async function listScheduledWorkoutsBetween(
  client: SupabaseClient,
  userId: string,
  startDate: string,
  endDate: string,
): Promise<ScheduledWorkout[]> {
  const { data, error } = await client
    .from('scheduled_workouts')
    .select()
    .eq('user_id', userId)
    .neq('status', 'cancelled') // legacy rows from the old "cancel"; hidden, not deleted
    .gte('scheduled_date', startDate)
    .lte('scheduled_date', endDate)
    .order('scheduled_date', { ascending: true });
  if (error) throw error;
  return (data as ScheduledWorkoutRow[]).map(toDomain).sort(compareScheduled);
}

export interface UpcomingOptions {
  limit?: number;
  fromDate: string; // YYYY-MM-DD, inclusive
}

export async function listUpcomingScheduledWorkouts(
  client: SupabaseClient,
  userId: string,
  options: UpcomingOptions,
): Promise<ScheduledWorkout[]> {
  const { data, error } = await client
    .from('scheduled_workouts')
    .select()
    .eq('user_id', userId)
    .eq('status', 'scheduled')
    .gte('scheduled_date', options.fromDate)
    .order('scheduled_date', { ascending: true })
    .limit(options.limit ?? 5);
  if (error) throw error;
  return (data as ScheduledWorkoutRow[]).map(toDomain).sort(compareScheduled);
}

export async function listScheduledWorkoutsOnDate(
  client: SupabaseClient,
  userId: string,
  date: string,
): Promise<ScheduledWorkout[]> {
  const { data, error } = await client
    .from('scheduled_workouts')
    .select()
    .eq('user_id', userId)
    .eq('scheduled_date', date)
    .neq('status', 'cancelled') // legacy rows from the old "cancel"; hidden, not deleted
    .order('scheduled_time', { ascending: true, nullsFirst: false });
  if (error) throw error;
  return (data as ScheduledWorkoutRow[]).map(toDomain).sort(compareScheduled);
}

/**
 * Saves a new manual order for one day's workouts: the first id gets position 0, the next 1, and
 * so on. Pass every workout shown for that day. Needs migration 0004 (`sort_order`).
 */
export async function reorderScheduledWorkouts(client: SupabaseClient, orderedIds: string[]): Promise<void> {
  const results = await Promise.all(
    orderedIds.map((id, index) => client.from('scheduled_workouts').update({ sort_order: index }).eq('id', id)),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw failed.error;
}
