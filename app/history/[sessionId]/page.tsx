'use client';

import { formatWeight, formatWeights, groupSetResults } from '@/lib/workout/setResults';
import { defaultTimeUnit, secondsToUnitValue } from '@/lib/workout/stepAmount';
import { BackButton } from '@/components/ui/BackButton';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { TypeBadge } from '@/components/ui/TypeBadge';
import { workoutType } from '@/lib/workout/types';
import { Card } from '@/components/ui/Card';
import { createSupabaseBrowserClient } from '@/lib/database/supabaseClient';
import { getSession } from '@/lib/database/sessions';
import type { WorkoutSession, WorkoutStep } from '@/lib/workout/schema';
import { formatDuration } from '@/lib/workout/duration';
import { formatIncline, formatMiles, formatSpeed, groupPerformed, isCardioPart, performedMiles } from '@/lib/workout/cardio';

/** "12 reps", "45 sec", "10 min" or "—", followed by the planned weight when there is one. */
function describeAmount(step: WorkoutStep): string {
  if (isCardioPart(step)) {
    return [
      step.speedMph !== undefined ? formatSpeed(step.speedMph) : '',
      step.inclinePct ? formatIncline(step.inclinePct) : '',
      step.distanceMiles !== undefined
        ? formatMiles(step.distanceMiles)
        : step.durationSeconds !== null
          ? formatDuration(step.durationSeconds)
          : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  const base =
    step.reps !== null
      ? `${step.reps} reps`
      : step.durationSeconds !== null
        ? defaultTimeUnit(step.durationSeconds) === 'minutes'
          ? `${secondsToUnitValue(step.durationSeconds, 'minutes')} min`
          : `${step.durationSeconds} sec`
        : '—';
  const sides = step.eachSide ? `${base} each side` : base;
  return step.weightLb !== null ? `${sides} · ${formatWeight(step.weightLb)}` : sides;
}

function StepLine({ step }: { step: WorkoutStep }) {
  const amount = describeAmount(step);
  return (
    <li className="flex justify-between border-b border-border py-2 text-sm last:border-0">
      <span>{step.name}</span>
      <span className="text-text-muted">
        {amount}
        {step.restAfterSeconds ? ` · ${step.restAfterSeconds}s rest after` : ''}
      </span>
    </li>
  );
}

export default function SessionDetailPage() {
  const params = useParams<{ sessionId: string }>();
  const router = useRouter();
  const [session, setSession] = useState<WorkoutSession | null | undefined>(undefined);

  useEffect(() => {
    const client = createSupabaseBrowserClient();
    void getSession(client, params.sessionId).then(setSession);
  }, [params.sessionId]);

  if (session === undefined) return <div className="mx-auto max-w-2xl px-4 py-8">Loading…</div>;
  if (session === null) return <div className="mx-auto max-w-2xl px-4 py-8">Session not found.</div>;

  const workout = session.workoutSnapshot;
  const performed = session.performed ?? [];
  const distance = performedMiles(performed);

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <div className="mb-2">
        <BackButton onClick={() => router.push('/history')} label="Back to History" />
      </div>
      <h1 className="mb-1 text-2xl font-bold">{session.title}</h1>
      <TypeBadge type={workoutType(workout)} />
      <p className="mb-6 text-text-muted">
        {new Date(session.startedAt).toLocaleString()} ·{' '}
        {session.actualDurationSeconds !== null ? formatDuration(session.actualDurationSeconds) : '—'} · {session.status}
      </p>

      {performed.length > 0 && (
        <Card className="mb-4">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-text-muted">What you did</h2>
          {distance.miles > 0 && (
            <p className="mb-2 text-2xl font-bold tabular-nums">
              {formatMiles(distance.miles)}
              {distance.partial ? '+' : ''}
            </p>
          )}
          <ul>
            {groupPerformed(performed).map((g, i) => (
              <li key={i} className="flex justify-between gap-3 border-b border-border py-2 text-sm last:border-0">
                <span>
                  {g.name}
                  {g.count > 1 ? ` × ${g.count}` : ''}
                </span>
                <span className="text-right text-text-muted">
                  {[
                    formatDuration(Math.round(g.seconds)),
                    g.speedMph !== null ? formatSpeed(g.speedMph) : '',
                    g.inclinePct ? formatIncline(g.inclinePct) : '',
                    g.miles !== null ? formatMiles(g.miles) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {performed.length > 0 && <p className="mb-2 text-sm text-text-muted">The plan:</p>}

      {session.setResults.length > 0 && (
        <Card className="mb-4">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-text-muted">Weights</h2>
          <ul>
            {groupSetResults(session.setResults).map((g) => (
              <li key={g.name} className="flex justify-between gap-3 py-1">
                <span>{g.name}</span>
                <span className="text-text-muted">{formatWeights(g.weights)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {workout.warmup.length > 0 && (
        <Card className="mb-4">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-text-muted">Warmup</h2>
          <ul>
            {workout.warmup.map((s) => (
              <StepLine key={s.id} step={s} />
            ))}
          </ul>
        </Card>
      )}

      {workout.blocks.map((block, index) => (
        <Card key={block.id} className="mb-4">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-text-muted">
            {workout.blocks.length > 1 ? `${block.name || `Block ${index + 1}`} · ` : ''}
            {block.rounds} round{block.rounds === 1 ? '' : 's'}
            {block.roundRestSeconds && block.rounds > 1 ? ` · ${block.roundRestSeconds}s between rounds` : ''}
          </h2>
          <ul>
            {block.steps.map((s) => (
              <StepLine key={s.id} step={s} />
            ))}
          </ul>
        </Card>
      ))}

      {workout.cooldown.length > 0 && (
        <Card className="mb-4">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-text-muted">Cooldown</h2>
          <ul>
            {workout.cooldown.map((s) => (
              <StepLine key={s.id} step={s} />
            ))}
          </ul>
        </Card>
      )}

      {workout.notes && <p className="mb-4 text-sm text-text-muted">{workout.notes}</p>}

    </div>
  );
}
