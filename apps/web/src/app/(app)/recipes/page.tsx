// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PenLine, Pencil, Send, Soup, Trash } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useId, useMemo, useState } from 'react';
import type {
  Allergen,
  MarkedFilter,
  MyRecipe,
  MyRecipesPage,
  Profile,
  Recipe,
  RecipeSearchPage,
  SessionUser,
} from '@diet-app/shared';
import {
  CUISINES,
  MAX_SEARCH_LENGTH,
  MAX_SEARCHED_INGREDIENTS,
  RECIPE_DIET_TAGS,
  RECIPE_FILTER_BOUNDS,
} from '@diet-app/shared/constants';
import { api } from '@/lib/api';
import { AiRecipeDraftModal } from '@/components/ai-recipe-draft-modal';
import { AllergenPicker } from '@/components/allergen-picker';
import { IngredientPicker } from '@/components/ingredient-picker';
import { Button, PlainButton } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Card } from '@/components/ui/card';
import { AiMark, partInRecipe } from '@/components/ai-mark';
import { dishDrawing, LineDrawing } from '@/components/line-drawing';
import { EmptyState } from '@/components/empty-state';
import { FootCard, Outcome } from '@/components/foot';
import { PageBanner } from '@/components/page-banner';
import { IMAGERY } from '@/lib/imagery';
import { pageWithin } from '@/lib/pages';
import { useErrorText } from '@/lib/use-error-text';
import { useFormat } from '@/lib/use-format';
import { useSettled } from '@/lib/use-settled';
import { SEARCH_PAUSE_MS } from '@/lib/use-sought';
import { Field, Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { DraftButton } from './draft-button';
import { LoadFailed, ReadsFailed, unread } from '@/components/load-failed';
import { heldRuns } from '@/lib/held-runs';
import { mealsInOrder, toneOfRecipe } from '@/lib/day-tone';
import { useLanding } from '@/lib/use-landing';
import { cn } from '@/lib/utils';

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

// Only the diets a recipe has to qualify for narrow the library; any recipe
// may appear in a balanced or a high-protein plan.
const DIET_TYPES = RECIPE_DIET_TAGS;
const MEAL_TYPES = ['breakfast', 'second_breakfast', 'lunch', 'snack', 'dinner'] as const;
const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
/** How many recipes a page of the library has. */
const PAGE_SIZE = 36;

/** Which of the recipes found stand on a page: the first and the last of them, and how many there are. */
const shownOf = (page: number, total: number) => ({
  start: (page - 1) * PAGE_SIZE + 1,
  end: Math.min(page * PAGE_SIZE, total),
  total,
});

type Figure = keyof typeof RECIPE_FILTER_BOUNDS;

/** The figures of the filters that are whole numbers. */
const WHOLE: ReadonlySet<Figure> = new Set(['maxCalories', 'maxPrepMinutes']);

/** What a figure's field narrows the library by: what is typed where the API takes it, nothing otherwise. */
function narrowsBy(of: Figure, typed: string): string {
  const { min, max } = RECIPE_FILTER_BOUNDS[of];
  const number = Number(typed);
  const taken = number >= min && number <= max && (!WHOLE.has(of) || Number.isInteger(number));
  return typed !== '' && taken ? typed : '';
}

/** A figure the library is narrowed by. One the API would refuse narrows nothing, and the field says what it takes. */
function FigureField({
  of,
  value,
  onChange,
}: {
  of: Figure;
  value: string;
  onChange: (typed: string) => void;
}) {
  const t = useTranslations('recipes');
  const tBounds = useTranslations('profile.autosave');
  const { min, max } = RECIPE_FILTER_BOUNDS[of];
  const whole = WHOLE.has(of);
  const refused = value !== '' && narrowsBy(of, value) === '';
  const example = `${of}Placeholder` as const;
  return (
    <Field
      label={t(of)}
      error={refused ? tBounds(whole ? 'whole' : 'between', { min, max }) : undefined}
    >
      <Input
        type="number"
        inputMode={whole ? 'numeric' : 'decimal'}
        min={min}
        max={max}
        step={whole ? 1 : 'any'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={refused || undefined}
        placeholder={t.has(example) ? t(example) : undefined}
      />
    </Field>
  );
}

/** A recipe of one's own the curators have already, which is not offered to them again. */
const sentToCurators = (recipe: Recipe | MyRecipe): boolean =>
  'submitted' in recipe && recipe.submitted;

/** Recipe library — search + filter; each card opens the full recipe. */
function RecipesContent() {
  const t = useTranslations('recipes');
  const fmt = useFormat();
  const tDiet = useTranslations('enums.dietType');
  const tMeal = useTranslations('enums.mealType');
  const tToday = useTranslations('todaysMeals');
  const tDifficulty = useTranslations('enums.difficulty');
  const tCuisine = useTranslations('enums.cuisine');
  const errorText = useErrorText();
  const [search, setSearch] = useState('');
  const [dietType, setDietType] = useState('');
  const [mealType, setMealType] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [maxCalories, setMaxCalories] = useState('');
  const [maxPrepMinutes, setMaxPrepMinutes] = useState('');
  // The narrower ways to look, behind "More filters".
  const [cuisine, setCuisine] = useState('');
  const [minProtein, setMinProtein] = useState('');
  const [maxFat, setMaxFat] = useState('');
  const [maxCarbs, setMaxCarbs] = useState('');
  const [ingredientIds, setIngredientIds] = useState<string[]>([]);
  const [withoutAllergens, setWithoutAllergens] = useState<Allergen[]>([]);
  // What the profile chosen below marked, and what it favours.
  const [marked, setMarked] = useState<MarkedFilter | ''>('');
  const [usesFavorites, setUsesFavorites] = useState(false);
  const [favoritesProfileId, setFavoritesProfileId] = useState<string>('');
  const [page, setPage] = useState(1);
  const [draftOpen, setDraftOpen] = useState(false);
  // `?tab=mine` opens on one's own recipes: where a recipe deleted from its page leads back to.
  const params = useSearchParams();
  const router = useRouter();
  const [tab, setTab] = useState<'library' | 'mine'>(() =>
    params.get('tab') === 'mine' ? 'mine' : 'library',
  );
  const queryClient = useQueryClient();

  const session = useQuery({
    queryKey: ['session'],
    queryFn: () => api.get<SessionUser>('/users/me'),
  });

  // Reset to page 1 whenever the filter set changes — React's "adjusting
  // state on prop change during render" pattern (preferred over useEffect
  // for derived resets; doesn't schedule an extra render).
  const profiles = useQuery({
    queryKey: ['profiles'],
    queryFn: () => api.get<Profile[]>('/profiles'),
  });
  const profileList = profiles.data ?? [];
  const activeProfileId = favoritesProfileId || profileList[0]?.id || '';
  const activeProfile = profileList.find((p) => p.id === activeProfileId) ?? null;
  const favoriteCount = activeProfile?.preferences.favoriteIngredientIds.length ?? 0;

  const typed = {
    search: search.trim(),
    maxCalories: narrowsBy('maxCalories', maxCalories),
    maxPrepMinutes: narrowsBy('maxPrepMinutes', maxPrepMinutes),
    minProtein: narrowsBy('minProtein', minProtein),
    maxFat: narrowsBy('maxFat', maxFat),
    maxCarbs: narrowsBy('maxCarbs', maxCarbs),
  };
  // What is typed is asked about once the typing rests; fields that are all empty, as they are once cleared, at once.
  const rested = useSettled(JSON.stringify(typed), SEARCH_PAUSE_MS);
  const words = Object.values(typed).some(Boolean) ? rested : JSON.stringify(typed);

  // Every way of narrowing is the API's: the page shows one page of what matches, and counts the rest.
  const filters = useMemo(() => {
    const p = new URLSearchParams(
      Object.entries(JSON.parse(words) as typeof typed).filter(([, value]) => value !== ''),
    );
    if (dietType) p.set('dietType', dietType);
    if (mealType) p.set('mealType', mealType);
    if (difficulty) p.set('difficulty', difficulty);
    if (cuisine) p.set('cuisine', cuisine);
    if (ingredientIds.length > 0) p.set('ingredientIds', ingredientIds.join(','));
    if (withoutAllergens.length > 0) p.set('withoutAllergens', withoutAllergens.join(','));
    // What a profile marked and favours is asked about with the profile.
    if (activeProfileId && (marked || usesFavorites)) {
      p.set('profileId', activeProfileId);
      if (marked) p.set('marked', marked);
      if (usesFavorites) p.set('favoriteIngredients', 'true');
    }
    return p.toString();
  }, [
    words,
    dietType,
    mealType,
    difficulty,
    cuisine,
    ingredientIds,
    withoutAllergens,
    marked,
    usesFavorites,
    activeProfileId,
  ]);

  // Reset to page 1 whenever the filter set changes — React's "adjusting
  // state on prop change during render" pattern (preferred over useEffect
  // for derived resets; doesn't schedule an extra render).
  const [lastFilters, setLastFilters] = useState(filters);
  if (lastFilters !== filters) {
    setLastFilters(filters);
    setPage(1);
  }
  const queryString = `?${filters}${filters ? '&' : ''}page=${page}&pageSize=${PAGE_SIZE}`;
  const more =
    [cuisine, typed.minProtein, typed.maxFat, typed.maxCarbs].filter(Boolean).length +
    (ingredientIds.length > 0 ? 1 : 0) +
    (withoutAllergens.length > 0 ? 1 : 0);
  // On a phone the ways of narrowing beside the search stand behind one button, which counts those at work.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const atWork =
    [dietType, mealType, difficulty, typed.maxCalories, typed.maxPrepMinutes, marked].filter(
      Boolean,
    ).length +
    more +
    (usesFavorites ? 1 : 0);
  const filterIds = useId();

  // Library vs My Recipes share the same card UI but hit different
  // endpoints. `mine` skips the filter sidebar's server params (the personal
  // list is short enough that client-side sorting beats query plumbing) and
  // adds a delete affordance to each card. Both lists are under `recipes`:
  // whatever writes or deletes a recipe reads both again with one key.
  const recipes = useQuery({
    queryKey: tab === 'mine' ? ['recipes', 'mine', page] : ['recipes', queryString],
    queryFn: () =>
      tab === 'mine'
        ? api.get<MyRecipesPage>(`/recipes/mine?page=${page}&pageSize=${PAGE_SIZE}`)
        : api.get<RecipeSearchPage>(`/recipes${queryString}`),
    // The page shown stays while the next of the same tab comes: the button pressed for it keeps the focus.
    placeholderData: (shown, query) =>
      (query?.queryKey[1] === 'mine') === (tab === 'mine') ? shown : undefined,
  });

  // A button pressed on a recipe may go with the answer: the focus goes on to the recipe, or to the one beside it.
  const land = useLanding();
  const deleteRecipe = useMutation({
    mutationFn: (id: string) => api.delete(`/recipes/${id}`),
    onSuccess: async (_, id) => {
      const listed = recipes.data?.items ?? [];
      const at = listed.findIndex((recipe) => recipe.id === id);
      const beside = listed[at + 1] ?? listed[at - 1];
      await queryClient.invalidateQueries({ queryKey: ['recipes'] });
      if (beside) land(beside.id);
    },
    onError: (e) => setSubmitted({ ok: false, text: errorText(e, t('deleteFailed')) }),
  });

  // What came of suggesting a recipe of one's own for the shared library, and why one could not be deleted.
  const [submitted, setSubmitted] = useState<{ ok: boolean; text: string } | null>(null);
  const submitRecipe = useMutation({
    mutationFn: (id: string) => api.post<void>(`/recipes/${id}/submit`),
    onSuccess: async (_, id) => {
      setSubmitted({ ok: true, text: t('submitDone') });
      // The list says it was sent, and offers to send it no more.
      await queryClient.invalidateQueries({ queryKey: ['recipes', 'mine'] });
      land(id);
    },
    onError: (e) => setSubmitted({ ok: false, text: errorText(e, t('submitFailed')) }),
  });

  const filtered = recipes.data?.items ?? [];

  const totalPages = recipes.data?.totalPages ?? 0;
  if (recipes.data && !recipes.isPlaceholderData && page !== pageWithin(page, totalPages))
    setPage(pageWithin(page, totalPages));
  const totalItems = recipes.data?.total ?? 0;

  const anyServerFilter = Boolean(
    dietType ||
    mealType ||
    difficulty ||
    maxCalories ||
    maxPrepMinutes ||
    more > 0 ||
    marked ||
    usesFavorites,
  );

  // What the library came to: that nothing fits, in the place of the list, and once something narrows it how many do, for
  // a screen reader alone, which is at the field that was changed and not at the list under it.
  const narrowed = filters !== '';
  const none = recipes.isSuccess && filtered.length === 0;
  const cameTo =
    tab === 'mine' || !recipes.isSuccess
      ? ''
      : none
        ? usesFavorites && favoriteCount > 0
          ? t('noneFavorites')
          : t(narrowed ? 'noneFiltered' : 'noneAtAll')
        : narrowed && !recipes.isPlaceholderData
          ? t('pagination.summary', shownOf(page, totalItems))
          : '';

  function resetFilters() {
    setDietType('');
    setMealType('');
    setDifficulty('');
    setMaxCalories('');
    setMaxPrepMinutes('');
    setCuisine('');
    setMinProtein('');
    setMaxFat('');
    setMaxCarbs('');
    setIngredientIds([]);
    setWithoutAllergens([]);
    setMarked('');
    setUsesFavorites(false);
  }

  return (
    <div className="space-y-8" data-wide>
      <PageBanner image={IMAGERY.recipes} title={t('title')} subtitle={t('subhead')} />
      <ReadsFailed reads={[recipes]} />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="inline-flex rounded-md border border-border bg-muted/30 p-0.5 text-sm">
          {(['library', 'mine'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setPage(1);
              }}
              className={
                'rounded px-3 py-1.5 transition ' +
                (tab === key
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground')
              }
            >
              {t(`tabs.${key}`)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <WriteLink />
          {session.data && activeProfile && (
            <DraftButton
              aiEnabled={session.data.aiMode !== 'none'}
              onOpen={() => setDraftOpen(true)}
            />
          )}
        </div>
      </div>

      <div className={tab === 'mine' ? 'hidden' : 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3'}>
        <Field label={t('search')}>
          <Input
            value={search}
            maxLength={MAX_SEARCH_LENGTH}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('searchPlaceholder')}
          />
        </Field>
        <div className="sm:hidden">
          <Button
            type="button"
            variant="outline"
            aria-expanded={filtersOpen}
            aria-controls={`${filterIds}-fields ${filterIds}-more ${filterIds}-marks`}
            onClick={() => setFiltersOpen((open) => !open)}
          >
            {atWork > 0 ? heldRuns(t('filtersOn', { count: atWork })) : t('filters')}
          </Button>
        </div>
        <div id={`${filterIds}-fields`} className={filtersOpen ? 'contents' : 'hidden sm:contents'}>
          <Field label={t('dietType')}>
            <select
              className={selectClass}
              value={dietType}
              onChange={(e) => setDietType(e.target.value)}
            >
              <option value="">{t('any')}</option>
              {DIET_TYPES.map((d) => (
                <option key={d} value={d}>
                  {tDiet(d)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('mealType')}>
            <select
              className={selectClass}
              value={mealType}
              onChange={(e) => setMealType(e.target.value)}
            >
              <option value="">{t('any')}</option>
              {MEAL_TYPES.map((m) => (
                <option key={m} value={m}>
                  {tMeal(m)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('difficulty')}>
            <select
              className={selectClass}
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value)}
            >
              <option value="">{t('any')}</option>
              {DIFFICULTIES.map((d) => (
                <option key={d} value={d}>
                  {tDifficulty(d)}
                </option>
              ))}
            </select>
          </Field>
          <FigureField of="maxCalories" value={maxCalories} onChange={setMaxCalories} />
          <FigureField of="maxPrepMinutes" value={maxPrepMinutes} onChange={setMaxPrepMinutes} />
        </div>
      </div>

      {/* The narrower ways to look stay folded until they are wanted; the count says when one of them is at work. */}
      <details
        id={`${filterIds}-more`}
        className={
          tab === 'mine'
            ? 'hidden'
            : `${filtersOpen ? 'block' : 'hidden sm:block'} rounded-md border border-border px-3 py-2`
        }
      >
        <summary className="cursor-pointer text-sm font-medium">
          {more > 0 ? heldRuns(t('moreFiltersOn', { count: more })) : t('moreFilters')}
        </summary>
        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t('cuisine')}>
            <select
              className={selectClass}
              value={cuisine}
              onChange={(e) => setCuisine(e.target.value)}
            >
              <option value="">{t('any')}</option>
              {CUISINES.map((c) => (
                <option key={c} value={c}>
                  {tCuisine(c)}
                </option>
              ))}
            </select>
          </Field>
          <FigureField of="minProtein" value={minProtein} onChange={setMinProtein} />
          <FigureField of="maxFat" value={maxFat} onChange={setMaxFat} />
          <FigureField of="maxCarbs" value={maxCarbs} onChange={setMaxCarbs} />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{t('perServing')}</p>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <IngredientPicker
            label={t('withIngredients')}
            hint={t('withIngredientsHint', { max: MAX_SEARCHED_INGREDIENTS })}
            ids={ingredientIds}
            onChange={(ids) => setIngredientIds(ids.slice(0, MAX_SEARCHED_INGREDIENTS))}
          />
          <AllergenPicker
            label={t('withoutAllergens')}
            hint={t('withoutAllergensHint')}
            selected={withoutAllergens}
            onChange={setWithoutAllergens}
          />
        </div>
      </details>

      <div
        id={`${filterIds}-marks`}
        className={
          tab === 'mine'
            ? 'hidden'
            : `${filtersOpen ? 'flex' : 'hidden sm:flex'} flex-wrap items-center gap-4`
        }
      >
        {anyServerFilter && (
          <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>
            {t('clearFilters')}
          </Button>
        )}
        {profileList.length > 0 && (
          <>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={usesFavorites}
                onChange={(e) => setUsesFavorites(e.target.checked)}
              />
              {t('usesFavorites')}
            </label>
            <select
              aria-label={t('marked')}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
              value={marked}
              onChange={(e) => setMarked(e.target.value as MarkedFilter | '')}
            >
              <option value="">{t('markedAny')}</option>
              <option value="marked">{t('markedMarked')}</option>
              <option value="often">{t('markedOften')}</option>
              <option value="avoid">{t('markedAvoid')}</option>
            </select>
            {/* Whose marks and favourite ingredients are meant, on an account with more than one profile. */}
            {profileList.length > 1 && (
              <select
                aria-label={t('favoritesProfile')}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={activeProfileId}
                onChange={(e) => setFavoritesProfileId(e.target.value)}
              >
                {profileList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {fmt.text(p.name)}
                  </option>
                ))}
              </select>
            )}
            {usesFavorites && favoriteCount === 0 && (
              <span className="text-xs text-muted-foreground">
                {t('noFavorites', {
                  name: activeProfile ? fmt.text(activeProfile.name) : t('noFavoritesFallback'),
                })}
              </span>
            )}
          </>
        )}
      </div>

      {tab === 'mine' && submitted && (
        <FootCard>
          <Outcome said={submitted.text} ok={submitted.ok} onClose={() => setSubmitted(null)} />
        </FootCard>
      )}

      <p aria-live="polite" className={none ? 'text-sm text-muted-foreground' : 'sr-only'}>
        {cameTo}
      </p>

      {recipes.isLoading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-[7.1875rem]" />
          ))}
        </div>
      ) : unread(recipes) ? (
        <LoadFailed error={recipes.error} onRetry={() => void recipes.refetch()} />
      ) : filtered.length === 0 ? (
        tab === 'mine' && (
          // Nothing of one's own yet, whatever narrows the library: what lands here, and the one way to it that starts on this page.
          <EmptyState
            icon={Soup}
            title={t('mineEmptyTitle')}
            description={t('mineEmpty')}
            cta={
              <div className="flex flex-wrap items-start justify-center gap-2">
                <WriteLink />
                {session.data && activeProfile && (
                  <DraftButton
                    aiEnabled={session.data.aiMode !== 'none'}
                    onOpen={() => setDraftOpen(true)}
                  />
                )}
              </div>
            }
          />
        )
      ) : (
        <>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3">
            {filtered.map((r) => (
              <div key={r.id} className="relative group">
                <Link id={r.id} href={`/recipes/${r.id}`} className="block h-full">
                  {/* The drawing stands beside the words where they have room, and over them, as wide as they are, where
                      large text leaves none. */}
                  <Card className="flex h-full flex-wrap items-center gap-3 p-2.5 transition-shadow hover:shadow-md">
                    <div
                      className={cn(
                        'relative h-[min(4.75rem,22vw)] flex-[1_0_4.5rem] rounded-md',
                        toneOfRecipe(r.mealTypes).ground,
                      )}
                    >
                      <LineDrawing
                        name={dishDrawing(r.dish)}
                        tone={toneOfRecipe(r.mealTypes)}
                        className="absolute inset-2"
                      />
                    </div>
                    {/* As high as with a name of three lines, which next to none goes past: one card is as high as another,
                        and what a shorter name leaves is above and under the words alike. */}
                    <div className="flex min-h-[5.8125rem] min-w-0 flex-[999_1_9rem] flex-col justify-center">
                      <p
                        className={cn(
                          'text-xs font-semibold',
                          toneOfRecipe(r.mealTypes).ink,
                          tab === 'mine' && 'pr-20',
                        )}
                      >
                        {mealsInOrder(r.mealTypes)
                          .map((meal, at) => (at === 0 ? tMeal(meal) : tToday('said', { meal })))
                          .join(', ')}
                      </p>
                      <p className="mt-0.5 text-sm font-semibold leading-[1.1875rem]">
                        {fmt.text(r.title)}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {heldRuns(
                          t('cardMeta', {
                            kcal: r.nutritionPerServing.calories,
                            difficulty: tDifficulty(r.difficulty),
                            minutes: r.prepMinutes + r.cookMinutes,
                          }),
                        )}
                      </p>
                      {partInRecipe(r) && <AiMark part={partInRecipe(r)!} className="mt-1" />}
                    </div>
                  </Card>
                </Link>
                {tab === 'mine' && (
                  <Link
                    href={`/recipes/${r.id}/edit`}
                    title={t('edit')}
                    aria-label={t('editOf', { title: r.title })}
                    className={`absolute top-2 rounded p-1.5 text-muted-foreground transition [@media(hover:hover)]:opacity-0 hover:bg-primary/10 hover:text-primary group-hover:opacity-100 focus:opacity-100 ${r.origin === 'swap' || sentToCurators(r) ? 'right-9' : 'right-16'}`}
                  >
                    <Pencil size={14} aria-hidden />
                  </Link>
                )}
                {tab === 'mine' && r.origin !== 'swap' && !sentToCurators(r) && (
                  <PlainButton
                    type="button"
                    title={t('submit')}
                    aria-label={t('submitOf', { title: r.title })}
                    onClick={(e) => {
                      e.preventDefault();
                      if (typeof window !== 'undefined' && !window.confirm(t('submitConfirm'))) {
                        return;
                      }
                      setSubmitted(null);
                      submitRecipe.mutate(r.id);
                    }}
                    disabled={submitRecipe.isPending}
                    className="absolute right-9 top-2 rounded p-1.5 text-muted-foreground transition [@media(hover:hover)]:opacity-0 hover:bg-primary/10 hover:text-primary group-hover:opacity-100 focus:opacity-100"
                  >
                    <Send size={14} aria-hidden />
                  </PlainButton>
                )}
                {tab === 'mine' && (
                  <PlainButton
                    type="button"
                    title={t('delete')}
                    aria-label={t('deleteOf', { title: r.title })}
                    onClick={(e) => {
                      e.preventDefault();
                      if (typeof window !== 'undefined' && !window.confirm(t('deleteConfirm'))) {
                        return;
                      }
                      setSubmitted(null);
                      deleteRecipe.mutate(r.id);
                    }}
                    disabled={deleteRecipe.isPending}
                    className="absolute right-2 top-2 rounded p-1.5 text-muted-foreground transition [@media(hover:hover)]:opacity-0 hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 focus:opacity-100"
                  >
                    <Trash size={14} aria-hidden />
                  </PlainButton>
                )}
              </div>
            ))}
          </div>
          {totalPages > 1 && (
            <Pagination
              page={page}
              totalPages={totalPages}
              totalItems={totalItems}
              onChange={setPage}
            />
          )}
        </>
      )}
      {draftOpen && activeProfile && (
        <AiRecipeDraftModal
          profile={activeProfile}
          onClose={() => setDraftOpen(false)}
          // The recipe just written opens, as on the phone; the lists are read again by the window.
          onCreated={(id) => router.push(`/recipes/${id}`)}
        />
      )}
    </div>
  );
}

/** The way to a recipe of one's own, written by hand. */
function WriteLink() {
  const t = useTranslations('recipes');
  return (
    <Link href="/recipes/new" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
      <PenLine size={14} aria-hidden />
      <span className="ml-1">{t('write')}</span>
    </Link>
  );
}

function Pagination({
  page,
  totalPages,
  totalItems,
  onChange,
}: {
  page: number;
  totalPages: number;
  totalItems: number;
  onChange: (p: number) => void;
}) {
  const t = useTranslations('recipes');
  // Sliding window: show current ± 2, plus first / last with ellipses where
  // there's a gap. Keeps the bar short on a 37-page library. Until the screen
  // is wide enough for it beside the navigation, the bar says which page it is
  // instead.
  const pages: (number | 'gap')[] = [];
  const lo = Math.max(2, page - 2);
  const hi = Math.min(totalPages - 1, page + 2);
  pages.push(1);
  if (lo > 2) pages.push('gap');
  for (let p = lo; p <= hi; p++) pages.push(p);
  if (hi < totalPages - 1) pages.push('gap');
  if (totalPages > 1) pages.push(totalPages);

  return (
    <nav
      aria-label={t('pagination.label')}
      className="mt-4 flex flex-wrap items-center justify-between gap-3"
    >
      <p className="text-xs text-muted-foreground">
        {t('pagination.summary', shownOf(page, totalItems))}
      </p>
      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          size="sm"
          variant="outline"
          unavailable={page <= 1}
          onClick={() => onChange(page - 1)}
        >
          {t('pagination.prev')}
        </Button>
        <span className="px-2 text-xs text-muted-foreground lg:hidden">
          {t('pagination.position', { page, pages: totalPages })}
        </span>
        <div className="hidden items-center gap-1 lg:flex">
          {pages.map((p, idx) =>
            p === 'gap' ? (
              <span key={`gap-${idx}`} className="px-2 text-xs text-muted-foreground">
                …
              </span>
            ) : (
              <Button
                key={p}
                type="button"
                size="sm"
                variant={p === page ? 'primary' : 'outline'}
                onClick={() => onChange(p)}
              >
                {p}
              </Button>
            ),
          )}
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          unavailable={page >= totalPages}
          onClick={() => onChange(page + 1)}
        >
          {t('pagination.next')}
        </Button>
      </div>
    </nav>
  );
}

export default function RecipesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <RecipesContent />
    </Suspense>
  );
}
