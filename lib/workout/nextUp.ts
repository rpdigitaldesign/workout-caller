import type { Segment, TimerSnapshot } from './engine';
import { formatIncline, formatMiles, formatSpeed } from './cardio';
import { formatDuration } from './duration';
import { formatWeight } from './setResults';

/** "12 reps", "0:45", or "" for an exercise with no amount set (the user advances it manually). */
export function formatSegmentAmount(segment: Segment): string {
  if (segment.distanceMiles != null) return formatMiles(segment.distanceMiles);
  if (segment.reps !== null) {
    return `${segment.reps} rep${segment.reps === 1 ? '' : 's'}${segment.side === 'each' ? ' each side' : ''}`;
  }
  if (segment.durationSeconds !== null) return formatDuration(segment.durationSeconds);
  return '';
}

/** "Quad stretch", or "Quad stretch (left)" for one side of a both-sides exercise. */
export function segmentTitle(segment: Segment): string {
  return segment.side === 'left' || segment.side === 'right' ? `${segment.name} (${segment.side})` : segment.name;
}

/** "12 reps · 45 lb", "0:45 · 20 lb", or just the part that exists. */
export function formatSegmentDetail(segment: Segment): string {
  return [
    segment.speedMph != null ? formatSpeed(segment.speedMph) : '',
    segment.inclinePct ? formatIncline(segment.inclinePct) : '',
    formatSegmentAmount(segment),
    segment.weightLb !== null ? formatWeight(segment.weightLb) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function nameWithAmount(segment: Segment): string {
  return [segmentTitle(segment), formatSegmentDetail(segment)].filter(Boolean).join(' · ');
}

/**
 * The "what's coming" line shown while exercising. If a rest comes first it says
 * so, then names the next real exercise with its amount, e.g.
 * "Rest 0:30, then Squats · 12 reps". Null when nothing remains.
 */
export function describeNextUp(snapshot: Pick<TimerSnapshot, 'nextSegment' | 'nextExercise'>): string | null {
  const { nextSegment, nextExercise } = snapshot;
  if (!nextSegment) return null;
  if (nextSegment.kind === 'exercise') return nameWithAmount(nextSegment);
  const label = nextSegment.isSwitch ? 'Switch sides' : 'Rest';
  const rest = nextSegment.durationSeconds !== null ? `${label} ${formatDuration(nextSegment.durationSeconds)}` : label;
  return nextExercise ? `${rest}, then ${nameWithAmount(nextExercise)}` : rest;
}
