import type { HTMLAttributes, Ref } from 'react';

// React 19 passes `ref` to function components as a plain prop — no forwardRef needed.
export function Card({ className = '', ...props }: HTMLAttributes<HTMLDivElement> & { ref?: Ref<HTMLDivElement> }) {
  return (
    <div
      className={`rounded-2xl border border-border bg-surface p-4 ${className}`}
      {...props}
    />
  );
}
