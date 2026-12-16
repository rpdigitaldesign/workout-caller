-- Manual order of workouts within a calendar day.
-- Additive only: one new nullable column; existing rows and policies are untouched
-- (the existing owner-only RLS policies on scheduled_workouts already cover it).
-- NULL means "never manually ordered": such rows sort after manually ordered ones of the
-- same day, then by start time, then by creation time (see lib/calendar/order.ts).
alter table scheduled_workouts
  add column if not exists sort_order integer;
