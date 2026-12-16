'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { useAuthUser } from '@/hooks/useAuthUser';
import { createSupabaseBrowserClient } from '@/lib/database/supabaseClient';
import { listAllTemplates } from '@/lib/database/templates';
import { TemplateCard } from '@/components/workouts/TemplateCard';
import { listTemplateUsageRows } from '@/lib/database/sessions';
import {
  TEMPLATE_SORT_LABELS,
  computeUsage,
  matchesQuery,
  sortTemplates,
  type TemplateSort,
  type TemplateUsage,
} from '@/lib/workout/templateList';
import type { WorkoutTemplate } from '@/lib/workout/schema';

export default function WorkoutsPage() {
  const user = useAuthUser();
  const router = useRouter();
  const [templates, setTemplates] = useState<WorkoutTemplate[] | null>(null);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<TemplateSort>('recent');
  const [usage, setUsage] = useState<Map<string, TemplateUsage>>(new Map());

  const refresh = () => {
    if (!user) return;
    const client = createSupabaseBrowserClient();
    void listAllTemplates(client, user.id).then(setTemplates);
    // Usage is a nice-to-have: if it can't load, the list still works without "last done".
    void listTemplateUsageRows(client, user.id)
      .then((rows) => setUsage(computeUsage(rows)))
      .catch(() => setUsage(new Map()));
  };

  useEffect(refresh, [user]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    (templates ?? []).forEach((t) => t.workout.tags.forEach((tag) => set.add(tag)));
    return Array.from(set).sort();
  }, [templates]);

  const visible = sortTemplates(
    (templates ?? []).filter((t) => (!tagFilter || t.workout.tags.includes(tagFilter)) && matchesQuery(t, query)),
    usage,
    sort,
  );

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold">Workouts</h1>
        <Button onClick={() => router.push('/create')}>+ New</Button>
      </div>

      {(templates?.length ?? 0) > 1 && (
        <div className="mb-4 flex gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search workouts"
            aria-label="Search workouts"
            className="focus-ring min-h-11 min-w-0 flex-1 rounded-lg border border-border bg-bg px-3"
          />
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as TemplateSort)}
            aria-label="Sort workouts"
            className="focus-ring min-h-11 rounded-lg border border-border bg-bg px-3 text-sm"
          >
            {(Object.keys(TEMPLATE_SORT_LABELS) as TemplateSort[]).map((k) => (
              <option key={k} value={k}>
                {TEMPLATE_SORT_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
      )}

      {allTags.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          <button
            onClick={() => setTagFilter(null)}
            className={`focus-ring rounded-full px-3 py-1.5 text-sm ${tagFilter === null ? 'bg-accent text-black' : 'bg-surface-raised text-text-muted'}`}
          >
            All
          </button>
          {allTags.map((tag) => (
            <button
              key={tag}
              onClick={() => setTagFilter(tag)}
              className={`focus-ring rounded-full px-3 py-1.5 text-sm ${tagFilter === tag ? 'bg-accent text-black' : 'bg-surface-raised text-text-muted'}`}
            >
              {tag}
            </button>
          ))}
        </div>
      )}

      {templates === null && <p className="text-text-muted">Loading…</p>}
      {templates !== null && templates.length === 0 && <p className="text-text-muted">No workouts yet.</p>}
      {templates !== null && templates.length > 0 && visible.length === 0 && (
        <p className="text-text-muted">No workouts match{query.trim() ? ` "${query.trim()}"` : ' that filter'}.</p>
      )}

      <div className="flex flex-col gap-2.5">
        {visible.map((template) => (
          <TemplateCard key={template.id} template={template} usage={usage.get(template.id)} onChanged={refresh} />
        ))}
      </div>
    </div>
  );
}
