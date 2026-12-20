import type { WorkoutType } from '@/lib/workout/schema';
import { TYPE_STYLE } from '@/lib/workout/types';

/** A coloured dot and the type's name, e.g. "● Stretch". */
export function TypeBadge({ type }: { type: WorkoutType }) {
  const style = TYPE_STYLE[type];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 text-xs font-semibold ${style.text}`}>
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${style.dot}`} />
      {style.label}
    </span>
  );
}

/** Just the coloured dot, for tight places; the type is still read by screen readers. */
export function TypeDot({ type }: { type: WorkoutType }) {
  const style = TYPE_STYLE[type];
  return (
    <span className="mr-1 inline-flex items-center align-middle">
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${style.dot}`} />
      <span className="sr-only">{style.label}</span>
    </span>
  );
}
