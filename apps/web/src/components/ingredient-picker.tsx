// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { Ingredient } from '@diet-app/shared';
import { MAX_SEARCH_LENGTH } from '@diet-app/shared/constants';
import { api } from '@/lib/api';
import { useSought } from '@/lib/use-sought';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ReadsFailed, unread } from '@/components/load-failed';

/**
 * A typeahead-style picker for ingredient ids — a chip list of the saved
 * entries plus a search box that suggests matches from the curated database,
 * each with a box to tick, and the ticked ones added at once.
 * The parent owns the ids; the picker only reads/writes that array. A list of
 * foods to avoid (`offerKin`) then offers the kin of what was added, the same
 * food to most people (red onion for an onion), each to add with a press;
 * nothing is added that the person does not take.
 */
export function IngredientPicker({
  label,
  hint,
  ids,
  onChange,
  disabled,
  offerKin,
}: {
  label: string;
  hint?: string;
  ids: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  /** What the offer of kin asks, for a list of foods to avoid: "Wykluczyć też:". None: kin are not offered. */
  offerKin?: string;
}) {
  const t = useTranslations('pickers');
  const id = useId();
  const [search, setSearch] = useState('');

  const idSet = new Set(ids);
  // Names of saved ids — one query that updates whenever ids change. Those shown stay while the names come again.
  const saved = useQuery({
    queryKey: ['ingredients-by-ids', ids.join(',')],
    queryFn: () =>
      ids.length === 0 ? [] : api.get<Ingredient[]>(`/ingredients?ids=${ids.join(',')}`),
    placeholderData: keepPreviousData,
  });
  const named = (saved.data ?? []).filter((i) => idSet.has(i.id));

  const { sought, searching } = useSought(search);
  const results = useQuery({
    queryKey: ['ingredients-search', sought],
    queryFn: () => api.get<Ingredient[]>(`/ingredients?search=${encodeURIComponent(sought)}`),
    enabled: searching,
  });

  const available = (searching ? (results.data ?? []) : [])
    .filter((i) => !idSet.has(i.id))
    .slice(0, 20);
  // Several are ticked and added at once; what a new search no longer offers is not added.
  const [ticked, setTicked] = useState<string[]>([]);
  const chosen = ticked.filter((id) => available.some((i) => i.id === id));

  // The kin of what was added last that the list does not hold, until each is taken or the offer is declined.
  const [kinIds, setKinIds] = useState<string[]>([]);
  const kin = useQuery({
    queryKey: ['ingredients-by-ids', kinIds.join(',')],
    queryFn: () => api.get<Ingredient[]>(`/ingredients?ids=${kinIds.join(',')}`),
    enabled: kinIds.length > 0,
  });
  const offered = (kin.data ?? []).filter((i) => kinIds.includes(i.id) && !idSet.has(i.id));
  const add = (added: string[]) => {
    const now = [...ids, ...added];
    onChange(now);
    if (!offerKin) return;
    const kept = new Set(now);
    const ofAdded = (results.data ?? []).filter((i) => added.includes(i.id)).flatMap((i) => i.kin);
    setKinIds([...new Set(ofAdded)].filter((other) => !kept.has(other)));
  };

  return (
    // A page holds several of these, each with the same search field: the heading names the group and its field.
    <div role="group" aria-labelledby={`${id}-label`} className="space-y-2">
      <div>
        <p id={`${id}-label`} className="text-sm font-medium">
          {label}
        </p>
        {hint && (
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )}
      </div>

      {named.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {named.map((i) => (
            <li
              key={i.id}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-xs"
            >
              {i.name}
              <button
                type="button"
                aria-label={t('remove', { name: i.name })}
                className="text-muted-foreground hover:text-destructive disabled:opacity-50"
                disabled={disabled}
                onClick={() => onChange(ids.filter((x) => x !== i.id))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : // A list whose names did not come is not an empty one: of foods to avoid that would be the wrong thing to say.
      ids.length > 0 && unread(saved) ? (
        <ReadsFailed reads={[saved]} unanswered />
      ) : ids.length > 0 && (saved.isPending || saved.isPlaceholderData) ? (
        <Skeleton className="h-6 w-40" />
      ) : (
        <p className="text-xs text-muted-foreground italic">{t('noneYet')}</p>
      )}

      {offerKin && offered.length > 0 && (
        <div
          role="group"
          aria-label={offerKin}
          className="flex flex-wrap items-center gap-2 text-xs"
        >
          <span className="text-muted-foreground">{offerKin}</span>
          {offered.map((i) => (
            <Button
              key={i.id}
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => onChange([...ids, i.id])}
            >
              {t('addKin', { name: i.name })}
            </Button>
          ))}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => setKinIds([])}
          >
            {t('kinNo')}
          </Button>
        </div>
      )}

      <div className="relative">
        <Input
          value={search}
          maxLength={MAX_SEARCH_LENGTH}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('ingredientSearch')}
          aria-labelledby={`${id}-label`}
          aria-describedby={hint ? `${id}-hint` : undefined}
          disabled={disabled}
        />
        {available.length > 0 && (
          // In the page's flow, not over it: ticking several takes a while, and nothing may cover the button.
          <div className="mt-1 w-full rounded-md border border-border bg-background shadow-sm">
            <ul className="max-h-60 overflow-y-auto py-1">
              {available.map((i) => (
                <li key={i.id}>
                  <label className="flex min-h-9 cursor-pointer items-center gap-2 px-3 text-sm hover:bg-muted">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-primary"
                      checked={ticked.includes(i.id)}
                      disabled={disabled}
                      onChange={(e) =>
                        setTicked(
                          e.target.checked ? [...ticked, i.id] : ticked.filter((id) => id !== i.id),
                        )
                      }
                    />
                    <span className="wrap-anywhere">{i.name}</span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex justify-end border-t border-border p-2">
              <Button
                type="button"
                size="sm"
                disabled={disabled || chosen.length === 0}
                onClick={() => {
                  add(chosen);
                  setTicked([]);
                  setSearch('');
                }}
              >
                {t('addTicked', { count: chosen.length })}
              </Button>
            </div>
          </div>
        )}
        {searching && unread(results) && <ReadsFailed reads={[results]} unanswered />}
        {searching && results.isSuccess && available.length === 0 && (
          <p className="mt-1 text-xs text-muted-foreground">{t('noMatches')}</p>
        )}
      </div>
    </div>
  );
}
