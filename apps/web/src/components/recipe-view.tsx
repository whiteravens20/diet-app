// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Star } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type {
  FavoriteSentiment,
  LabelTotals,
  MarkedRecipe,
  PlannedIngredient,
  Profile,
  ProfilePreferencesPatch,
  Recipe,
} from '@diet-app/shared';
import { api } from '@/lib/api';
import { Button, PlainButton } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { LabelGrid, LabelLegend, LabelLine } from '@/components/label-figures';
import { heldRuns } from '@/lib/held-runs';
import { ApiClientError } from '@/lib/http';
import { restOfLine, useShownAmount } from '@/lib/ingredient-format';
import { AiMark, partInRecipe } from '@/components/ai-mark';
import { RecipeShare } from '@/components/recipe-share';
import { useErrorText } from '@/lib/use-error-text';
import { useFormat } from '@/lib/use-format';
import { DOT } from '@/lib/figure-line';
import { cn } from '@/lib/utils';

/** An address of the web, and nothing else: only such a one is made a link. */
const onTheWeb = (address: string | null): address is string =>
  address !== null && /^https?:\/\//i.test(address);

/** The site an address is on, for a link that is read: `recipes.example`. */
function siteOf(address: string): string {
  try {
    return new URL(address).hostname;
  } catch {
    return address;
  }
}

/**
 * Where a recipe that was taken in from elsewhere is from, and the licence
 * it is passed on under. Each is a link when it is an address of the web,
 * opened without telling the other site where the reader came from.
 */
function RecipeSourceLine({ source }: { source: NonNullable<Recipe['source']> }) {
  const t = useTranslations('recipeDetail');
  const link = 'text-primary underline underline-offset-2';
  return (
    <p className="mt-2 text-xs text-muted-foreground">
      {onTheWeb(source.url) && (
        <>
          {t.rich('source', {
            site: () => (
              <a href={source.url!} target="_blank" rel="noopener noreferrer" className={link}>
                {siteOf(source.url!)}
              </a>
            ),
          })}
          {DOT}
        </>
      )}
      {t.rich('sourceLicence', {
        licence: () =>
          onTheWeb(source.license) ? (
            <a href={source.license} target="_blank" rel="noopener noreferrer" className={link}>
              {siteOf(source.license)}
            </a>
          ) : (
            <span>{source.license}</span>
          ),
      })}
    </p>
  );
}

/**
 * Full recipe body. Used both by the standalone /recipes/[id] page and by
 * the RecipeModal opened from meal-plan rows — the page wrapper owns
 * navigation chrome (back link), this owns the content.
 *
 * `amounts` are the ingredient lines of one planned meal, as the API scaled
 * them: the meal-plan modal passes them so the list shows what that meal
 * takes, not what the recipe says for its own number of servings. Per-serving
 * nutrition is unchanged — one serving is one eat regardless of how many
 * servings the meal occupies.
 */
export function RecipeView({
  recipe,
  amounts,
  servings,
  hideNutrition = false,
  mealLabel,
}: {
  recipe: Recipe;
  amounts?: PlannedIngredient[];
  /** How many servings `amounts` come to, for the recipe as it is sent to somebody; the recipe's own without them. */
  servings?: number;
  /** Fibre, sugars, salt and saturated fat of the planned meal the view was opened from. */
  mealLabel?: LabelTotals;
  /** Meal-plan modal hides the per-serving nutrition card — those numbers
   *  apply to one default serving and would mislead next to ingredient
   *  quantities already scaled to the planned meal. Prep/cook time is still
   *  useful, so we surface it as a compact one-liner instead. */
  hideNutrition?: boolean;
}) {
  const t = useTranslations('recipeDetail');
  const tLabel = useTranslations('labelFigures');
  const tDifficulty = useTranslations('enums.difficulty');
  const tMeal = useTranslations('enums.mealType');
  const tDiet = useTranslations('enums.dietType');
  const tAllergen = useTranslations('enums.allergen');
  const tCuisine = useTranslations('enums.cuisine');
  const tFavorites = useTranslations('favorites');
  const fmt = useFormat();
  const errorText = useErrorText();
  const shownAmount = useShownAmount();
  const qc = useQueryClient();

  const profiles = useQuery({
    queryKey: ['profiles'],
    queryFn: () => api.get<Profile[]>('/profiles'),
  });

  const profileList = profiles.data ?? [];
  // Each profile's marks, by the key every page reads them by: a mark changed here is changed there as well.
  const marks = useQueries({
    queries: profileList.map((p) => ({
      queryKey: ['favorites', p.id],
      queryFn: () => api.get<MarkedRecipe[]>(`/favorites?profileId=${p.id}`),
    })),
  });
  /** How the profile at `index` marked the recipe: null where it did not, undefined while that is not known. */
  const markOf = (index: number): FavoriteSentiment | null | undefined => {
    const read = marks[index]?.data;
    return read && (read.find((marked) => marked.recipe.id === recipe.id)?.sentiment ?? null);
  };
  const [markError, setMarkError] = useState<string | null>(null);
  /** Puts the recipe among a profile's favourites, or takes the profile's mark off it, however it was marked. */
  const toggleMark = useMutation({
    mutationFn: ({ profileId, marked }: { profileId: string; marked: boolean }) =>
      marked
        ? api.delete<unknown>(`/favorites/${profileId}/${recipe.id}`)
        : api.post<unknown>('/favorites', { profileId, recipeId: recipe.id }),
    onError: (e, { marked }) => {
      // A mark that was gone already (taken off in another tab) is off, which is what was asked.
      if (marked && e instanceof ApiClientError && e.code === 'FAVORITE_NOT_FOUND') return;
      setMarkError(errorText(e, tFavorites(marked ? 'errRemove' : 'errSave')));
    },
    onSettled: (_answer, _error, { profileId }) =>
      qc.invalidateQueries({ queryKey: ['favorites', profileId] }),
  });

  const [prefsProfileId, setPrefsProfileId] = useState<string | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  const savePrefs = useMutation({
    mutationFn: (v: { profile: Profile; preferences: ProfilePreferencesPatch }) =>
      api.patch<Profile>(`/profiles/${v.profile.id}/preferences`, v.preferences),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['profiles'] }),
    onError: (e) => setPrefsError(errorText(e, t('prefsSaveFailed'))),
  });

  const activePrefsProfile =
    profileList.find((p) => p.id === prefsProfileId) ?? profileList[0] ?? null;
  const favIngredientSet = new Set(activePrefsProfile?.preferences.favoriteIngredientIds ?? []);
  const excludedIngredientSet = new Set(
    activePrefsProfile?.preferences.excludedIngredientIds ?? [],
  );

  function toggleIngredientPref(ingredientId: string, target: 'favorite' | 'avoid'): void {
    const profile = activePrefsProfile;
    if (!profile) return;
    setPrefsError(null);
    const favs = new Set(profile.preferences.favoriteIngredientIds);
    const excl = new Set(profile.preferences.excludedIngredientIds);
    if (target === 'favorite') {
      if (favs.has(ingredientId)) {
        favs.delete(ingredientId);
      } else {
        favs.add(ingredientId);
        excl.delete(ingredientId);
      }
    } else {
      if (excl.has(ingredientId)) {
        excl.delete(ingredientId);
      } else {
        excl.add(ingredientId);
        favs.delete(ingredientId);
      }
    }
    savePrefs.mutate({
      profile,
      preferences: {
        favoriteIngredientIds: Array.from(favs),
        excludedIngredientIds: Array.from(excl),
      },
    });
  }

  function tagLabel(tag: string): string {
    if (tDifficulty.has(tag)) return tDifficulty(tag);
    if (tMeal.has(tag)) return tMeal(tag);
    if (tDiet.has(tag)) return tDiet(tag);
    return tag.replace('_', ' ');
  }

  const n = recipe.nutritionPerServing;
  const byModel = partInRecipe(recipe);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{fmt.text(recipe.title)}</h1>
        {byModel && <AiMark part={byModel} spelledOut className="mt-2" />}
        <p className="mt-1 text-sm text-muted-foreground">{fmt.text(recipe.description)}</p>
        <div className="mt-2 flex flex-wrap gap-1">
          {[recipe.difficulty, ...recipe.mealTypes, ...recipe.dietTags].map((tag) => (
            <span
              key={tag}
              className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
            >
              {tagLabel(tag)}
            </span>
          ))}
          {/* The kitchen the recipe belongs to, for the recipes that belong to one. */}
          {recipe.cuisine && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
              {t('cuisine', { cuisine: tCuisine(recipe.cuisine) })}
            </span>
          )}
        </div>
        {recipe.source && <RecipeSourceLine source={recipe.source} />}
      </div>

      {profileList.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">{t('saveToFavorites')}</span>
          {/* The profiles stay together: on a narrow screen they go under the words as one, as the ways to share do. */}
          <div className="flex min-w-0 max-w-full flex-wrap gap-2">
            {profileList.map((p, index) => {
              const mark = markOf(index);
              const marked = Boolean(mark);
              return (
                <Button
                  key={p.id}
                  type="button"
                  variant={marked ? 'primary' : 'outline'}
                  size="sm"
                  aria-pressed={marked}
                  // Until a profile's marks are read nothing is written over them unseen.
                  disabled={mark === undefined || toggleMark.isPending}
                  className="h-auto max-w-full py-1 wrap-anywhere"
                  onClick={() => {
                    setMarkError(null);
                    toggleMark.mutate({ profileId: p.id, marked });
                  }}
                >
                  {/* A star is a favourite's: a recipe to be avoided has the sign its ingredients have. */}
                  {mark === 'avoid' ? (
                    <Ban size={14} aria-hidden className="shrink-0" />
                  ) : (
                    <span aria-hidden>{marked ? '★' : '☆'}</span>
                  )}{' '}
                  {fmt.text(p.name)}
                  {mark && mark !== 'favorite' && `${DOT}${tFavorites(`sentiment.${mark}`)}`}
                </Button>
              );
            })}
          </div>
        </div>
      )}
      {markError && (
        <p role="alert" className="text-sm text-destructive">
          {markError}
        </p>
      )}

      <RecipeShare recipe={recipe} amounts={amounts} servings={servings} />

      {hideNutrition ? (
        <div className="space-y-1">
          <p className="text-sm text-muted-foreground">
            {heldRuns(t('timeOnly', { prep: recipe.prepMinutes, cook: recipe.cookMinutes }))}
          </p>
          {mealLabel && (
            <>
              <p className="text-sm font-medium">{tLabel('thisMeal')}</p>
              <LabelLine totals={mealLabel} />
              <LabelLegend totals={mealLabel} className="mt-0" />
            </>
          )}
        </div>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{t('perServing')}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-4 text-center sm:grid-cols-4">
              {[
                [t('calories'), fmt.number(n.calories)],
                [t('protein'), fmt.unit(n.protein, 'gram', 1)],
                [t('fat'), fmt.unit(n.fat, 'gram', 1)],
                [t('carbs'), fmt.unit(n.carbs, 'gram', 1)],
              ].map(([label, value]) => (
                <div key={label}>
                  <p className="text-lg font-semibold">{value}</p>
                  <p className="text-xs text-muted-foreground">{label}</p>
                </div>
              ))}
            </div>
            <LabelGrid totals={recipe.labelPerServing} />
            <p className="mt-3 text-sm text-muted-foreground">
              {heldRuns(
                t('servingMeta', {
                  servings: recipe.servings,
                  prep: recipe.prepMinutes,
                  cook: recipe.cookMinutes,
                }),
              )}
            </p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t('ingredients')}</CardTitle>
        </CardHeader>
        <CardContent>
          {activePrefsProfile && profileList.length > 1 && (
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">{t('prefsFor')}</span>
              <select
                aria-label={t('prefsFor')}
                value={activePrefsProfile.id}
                onChange={(e) => setPrefsProfileId(e.target.value)}
                className="rounded border border-input bg-background px-2 py-1 text-sm"
              >
                {profileList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {fmt.text(p.name)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {prefsError && (
            <p role="alert" className="mb-2 text-xs text-destructive">
              {prefsError}
            </p>
          )}
          <ul className="space-y-1 text-sm">
            {(amounts ?? recipe.ingredients).map((i) => {
              const isFav = favIngredientSet.has(i.ingredientId);
              const isExcl = excludedIngredientSet.has(i.ingredientId);
              return (
                <li key={i.ingredientId} className="flex items-center justify-between gap-4">
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    {fmt.text(i.name)}
                    {i.note ? (
                      <span className="text-muted-foreground"> — {fmt.text(i.note)}</span>
                    ) : null}
                    {restOfLine(i) ? (
                      <span className="block text-xs text-muted-foreground">
                        {t('restOfPack', { amount: shownAmount(restOfLine(i)!.display) })}
                      </span>
                    ) : null}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {shownAmount(i.display)}
                  </span>
                  {activePrefsProfile && (
                    <span className="flex items-center gap-1">
                      <PlainButton
                        type="button"
                        title={isFav ? t('clearMark') : t('markFavorite')}
                        aria-pressed={isFav}
                        aria-label={t('markFavoriteOf', { name: i.name })}
                        disabled={savePrefs.isPending}
                        onClick={() => toggleIngredientPref(i.ingredientId, 'favorite')}
                        className={
                          'rounded p-1 transition-colors hover:bg-muted disabled:opacity-50 ' +
                          (isFav ? 'text-warning' : 'text-muted-foreground')
                        }
                      >
                        <Star
                          className="h-4 w-4"
                          fill={isFav ? 'currentColor' : 'none'}
                          strokeWidth={1.75}
                        />
                      </PlainButton>
                      <PlainButton
                        type="button"
                        title={isExcl ? t('clearMark') : t('markAvoid')}
                        aria-pressed={isExcl}
                        aria-label={t('markAvoidOf', { name: i.name })}
                        disabled={savePrefs.isPending}
                        onClick={() => toggleIngredientPref(i.ingredientId, 'avoid')}
                        className={
                          'rounded p-1 transition-colors hover:bg-muted disabled:opacity-50 ' +
                          (isExcl ? 'text-destructive' : 'text-muted-foreground')
                        }
                      >
                        <Ban className="h-4 w-4" strokeWidth={1.75} />
                      </PlainButton>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('method')}</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="space-y-2 text-sm">
            {recipe.steps.map((step, i) => (
              <li key={i} className="flex gap-3">
                {/* Every number as wide as the widest, in figures of one width, its dot where the others' are:
                    the text of each step begins at the same place, the first's as well. */}
                <span
                  className={cn(
                    'shrink-0 text-right font-medium tabular-nums text-muted-foreground',
                    recipe.steps.length >= 10 ? 'min-w-[2.6ch]' : 'min-w-[1.6ch]',
                  )}
                >
                  {i + 1}.
                </span>
                <span className="min-w-0 wrap-anywhere">{fmt.text(step)}</span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>

      {recipe.allergens.length > 0 && (
        <p className="text-sm text-muted-foreground">
          <span className="font-medium">{t('allergens')}</span>{' '}
          {recipe.allergens.map((a) => tAllergen(a)).join(', ')}
        </p>
      )}
    </div>
  );
}
