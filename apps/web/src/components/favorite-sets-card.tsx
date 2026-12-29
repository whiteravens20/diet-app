// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type {
  CreateFavoriteSetRequest,
  FavoriteSet,
  FavoriteSetSlots,
  MealType,
} from '@diet-app/shared';
import { api } from '@/lib/api';
import { useErrorText } from '@/lib/use-error-text';
import { useFormat } from '@/lib/use-format';
import { useLanding } from '@/lib/use-landing';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ReadsFailed, unread } from '@/components/load-failed';
import { Field, Input } from '@/components/ui/input';
import { DOT } from '@/lib/figure-line';

const SLOTS: MealType[] = ['breakfast', 'second_breakfast', 'lunch', 'snack', 'dinner'];

interface FavoriteRecipe {
  id: string;
  sentiment: string;
  recipe: { id: string; title: string; mealTypes: string[] };
}

/**
 * Per-profile favourite-sets management. Pulls the profile's favourites and
 * lets the user compose a named day-template by picking one favourite per meal
 * slot. Empty slots are allowed — when the set is later applied to a plan day,
 * empty slots leave the day's existing meal untouched.
 */
export function FavoriteSetsCard({ profileId }: { profileId: string }) {
  const t = useTranslations('favoriteSets');
  const fmt = useFormat();
  const tMeal = useTranslations('enums.mealType');
  const tCommon = useTranslations('common');
  const errorText = useErrorText();
  const qc = useQueryClient();
  /** The form of a new set, where it is open: each opening is one of its own. */
  const [composing, setComposing] = useState<object | null>(null);
  const land = useLanding();
  /** The button that begins a set, where the focus goes back once its form closes. */
  const newSet = `new-set-${profileId}`;
  // What went wrong: with the set of the form open, said in it; with a set listed, or one whose form is put away, over them.
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** Open the form of a new set, with nothing said of what went wrong before. */
  const compose = (): void => {
    setError(null);
    setFailed(null);
    setComposing({});
  };

  const setsQ = useQuery({
    queryKey: ['favorite-sets', profileId],
    queryFn: () => api.get<FavoriteSet[]>(`/favorite-sets?profileId=${profileId}`),
  });

  const favoritesQ = useQuery({
    queryKey: ['favorites', profileId],
    queryFn: () => api.get<FavoriteRecipe[]>(`/favorites?profileId=${profileId}`),
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['favorite-sets', profileId] });

  const create = useMutation({
    mutationFn: (body: CreateFavoriteSetRequest) => api.post<FavoriteSet>('/favorite-sets', body),
    onMutate: () => {
      setFailed(null);
      return composing;
    },
    onSuccess: (made, _body, form) => {
      // Among the sets as its form closes, newest first as the API lists them: with the first set the button that begins
      // one moves over them, and the focus would be left on the one that goes.
      qc.setQueryData<FavoriteSet[]>(['favorite-sets', profileId], (listed) =>
        listed ? [made, ...listed.filter((other) => other.id !== made.id)] : listed,
      );
      invalidate();
      // One opened meanwhile stays, with what is typed in it.
      if (form !== composing) return;
      setComposing(null);
      land(newSet);
    },
    onError: (e, { label }, form) => {
      const why = errorText(e, t('errCreate'));
      if (form === composing) setError(why);
      else setFailed(tCommon('about', { what: label, why }));
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.delete<void>(`/favorite-sets/${id}`),
    onMutate: () => setFailed(null),
    onSuccess: invalidate,
    onError: (e) => setFailed(errorText(e, t('errDelete'))),
  });

  const sets = setsQ.data ?? [];
  // A set is made of what the profile likes: a recipe it marked to avoid is none of that.
  const favorites = (favoritesQ.data ?? []).filter((marked) => marked.sentiment !== 'avoid');
  const hasFavorites = favorites.length > 0;
  // Until both answers are in, nothing is said to be missing; nor when one of them never came.
  const unanswered = unread(setsQ) || unread(favoritesQ);
  const loading = setsQ.isLoading || favoritesQ.isLoading || unanswered;

  function onCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const f = new FormData(event.currentTarget);
    const label = String(f.get('label') ?? '').trim();
    const slots: FavoriteSetSlots = {};
    for (const slot of SLOTS) {
      const value = String(f.get(`slot_${slot}`) ?? '').trim();
      if (value) slots[slot] = value;
    }
    if (Object.keys(slots).length === 0) {
      setError(t('atLeastOne'));
      return;
    }
    create.mutate({ profileId, label, slots });
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div>
          <CardTitle>{t('title')}</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        {!composing && hasFavorites && sets.length > 0 && (
          <Button id={newSet} type="button" size="sm" variant="outline" onClick={compose}>
            {t('newSet')}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {unanswered && <ReadsFailed reads={[setsQ, favoritesQ]} unanswered />}
        {/* What a set needs first, and where nothing is saved yet, the way to the first set. */}
        {!loading && !hasFavorites && (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-muted-foreground">{t('noFavorites')}</p>
            <Link href="/recipes" className={buttonVariants({ size: 'sm', variant: 'outline' })}>
              {t('noFavoritesCta')}
            </Link>
          </div>
        )}
        {!loading && hasFavorites && sets.length === 0 && !composing && (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-muted-foreground">{t('empty')}</p>
            <Button id={newSet} type="button" size="sm" onClick={compose}>
              {t('newSet')}
            </Button>
          </div>
        )}
        {sets.length > 0 && (
          <ul className="divide-y divide-border">
            {sets.map((s) => (
              <li key={s.id} className="flex items-start justify-between gap-4 py-2">
                <div className="min-w-0">
                  <p className="font-medium">{fmt.text(s.label)}</p>
                  <p className="text-xs text-muted-foreground">
                    {fmt.text(
                      Object.entries(s.titles)
                        .map(([slot, title]) => `${tMeal(slot as MealType)}: ${title ?? t('gone')}`)
                        .join(DOT),
                    )}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="shrink-0 text-destructive"
                  onClick={() => remove.mutate(s.id)}
                  disabled={remove.isPending}
                >
                  {t('delete')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {failed && (
          <p role="alert" className="text-sm text-destructive wrap-anywhere">
            {fmt.text(failed)}
          </p>
        )}
        {composing && hasFavorites && (
          <form onSubmit={onCreate} className="space-y-3 border-t border-border pt-4">
            <Field label={t('label')}>
              <Input name="label" required maxLength={80} placeholder={t('labelPlaceholder')} />
            </Field>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('slotsHeading')}</legend>
              <p className="text-xs text-muted-foreground">{t('slotsHint')}</p>
              {SLOTS.map((slot) => {
                const slotFavorites = favorites.filter((f) => f.recipe.mealTypes.includes(slot));
                return (
                  <label key={slot} className="flex items-center gap-2 text-sm">
                    <span className="w-32 shrink-0 text-muted-foreground">{tMeal(slot)}</span>
                    <select
                      name={`slot_${slot}`}
                      className="flex-1 rounded-md border border-input bg-background px-2 py-1 text-sm"
                      defaultValue=""
                    >
                      <option value="">— {t('pickRecipe')} —</option>
                      {slotFavorites.map((f) => (
                        <option key={f.recipe.id} value={f.recipe.id}>
                          {fmt.text(f.recipe.title)}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              })}
            </fieldset>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={create.isPending}>
                {t('save')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setComposing(null);
                  setError(null);
                  land(newSet);
                }}
              >
                {t('cancel')}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
