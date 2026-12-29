// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useState } from 'react';
import type { Cuisine, DietType, DishTraits, Locale } from '@diet-app/shared';
import { DIET_TYPES } from '@diet-app/shared/constants';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  adminApi,
  type LibraryRecipe,
  type LibraryRecipePatch,
  type LibraryRecipeSaved,
} from '@/lib/admin-api';
import { useAllergenName } from '@/lib/use-allergen-name';
import { pageWithin, useLastAsked } from '@/lib/pages';
import { useDraftErrorText } from '@/lib/use-draft-error';
import { Pagination } from './curation/list-controls';
import { RecipeEditor, RecipePreview, RecipeTagSelects, editOf } from './curation/recipe-editor';
import { Explain } from './explain';
import { heldRuns } from '@/lib/held-runs';

const PAGE_SIZE = 20;

/**
 * The recipes of this instance's own library: shipped from the queue, promoted from recipes users made, or restored
 * from the instance's files. One is found, read and changed here; a change is written at once into the same recipe,
 * once the figures it moves have been said. `opened` is a recipe the queue asked to open: it is shown alone.
 */
export function LibraryRecipesCard({
  opened,
  onClosed,
}: {
  opened: string | null;
  /** The recipe opened from the queue is put away: the list is shown again. */
  onClosed: () => void;
}) {
  const t = useTranslations('admin.library');
  const errorText = useDraftErrorText();
  const searchId = useId();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  // What was read last, with the words it answers: they may not be the ones in the field any more.
  const [list, setList] = useState<{
    items: LibraryRecipe[];
    total: number;
    query: string;
  } | null>(null);
  const [single, setSingle] = useState<LibraryRecipe | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The library is asked once the typing stops.
  useEffect(() => {
    const asked = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(asked);
  }, [search]);

  const ask = useLastAsked();
  const load = useCallback(async () => {
    const isLast = ask();
    try {
      const read = await adminApi.listLibraryRecipes({
        q: query || undefined,
        page,
        pageSize: PAGE_SIZE,
      });
      if (!isLast()) return;
      // A page past the end is read again as the last there is.
      const last = pageWithin(page, Math.ceil(read.total / PAGE_SIZE));
      if (page !== last) return setPage(last);
      setList({ items: read.items, total: read.total, query });
      setError(null);
    } catch (err) {
      if (isLast()) setError(errorText(err, t('loadFailed')));
    }
  }, [ask, query, page, errorText, t]);

  useEffect(() => {
    if (opened) return;
    void (async () => {
      await load();
    })();
  }, [opened, load]);

  useEffect(() => {
    if (!opened) return;
    let current = true;
    adminApi.getLibraryRecipe(opened).then(
      (recipe) => {
        if (current) {
          setSingle(recipe);
          setError(null);
        }
      },
      (err: unknown) => {
        if (current) setError(errorText(err, t('loadFailed')));
      },
    );
    return () => {
      current = false;
    };
  }, [opened, errorText, t]);

  const shown = opened ? (single?.id === opened ? single : null) : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <Explain>
          <p>{t('explain')}</p>
        </Explain>
        {error && (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs"
          >
            {error}
          </p>
        )}
        {opened ? (
          <>
            <Button size="sm" variant="outline" onClick={onClosed}>
              {t('allRecipes')}
            </Button>
            {shown && (
              <ul>
                <LibraryRecipeRow key={shown.id} recipe={shown} startOpen />
              </ul>
            )}
          </>
        ) : (
          <>
            <div className="space-y-1">
              <label htmlFor={searchId} className="block text-xs text-muted-foreground">
                {t('search')}
              </label>
              <Input
                id={searchId}
                type="search"
                value={search}
                maxLength={200}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full sm:w-80"
              />
            </div>
            {list && list.total === 0 && (
              <p className="text-sm text-muted-foreground">
                {list.query ? t('noneFound', { query: list.query }) : t('none')}
              </p>
            )}
            {list && list.total > 0 && (
              <>
                <ul className="space-y-2">
                  {list.items.map((recipe) => (
                    <LibraryRecipeRow key={recipe.id} recipe={recipe} onSaved={load} />
                  ))}
                </ul>
                <Pagination page={page} pageSize={PAGE_SIZE} total={list.total} onPage={setPage} />
              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function LibraryRecipeRow({
  recipe,
  startOpen = false,
  onSaved,
}: {
  recipe: LibraryRecipe;
  startOpen?: boolean;
  /** A change was saved: the list may read it again. */
  onSaved?: () => void | Promise<void>;
}) {
  const t = useTranslations('admin.library');
  const tc = useTranslations('admin.curation');
  const allergenName = useAllergenName();
  const tDiet = useTranslations('enums.dietType');
  const locale = useLocale() as Locale;
  const errorText = useDraftErrorText();
  const [current, setCurrent] = useState(recipe);
  const [expanded, setExpanded] = useState(startOpen);
  const [editing, setEditing] = useState(false);
  const [edit, setEdit] = useState(() => editOf(recipe));
  // The list read again brings the recipe as the database holds it now: the row takes it in and stays as it is, open
  // and saying what it did, unless the recipe is being edited, which keeps what was typed.
  const [read, setRead] = useState(recipe);
  if (recipe !== read && !editing) {
    setRead(recipe);
    setCurrent(recipe);
    setEdit(editOf(recipe));
  }
  const [preview, setPreview] = useState<LibraryRecipe | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; warning: boolean } | null>(null);

  const patchOf = (): LibraryRecipePatch => ({
    titles: edit.titles,
    descriptions: edit.descriptions,
    steps: edit.steps,
    servings: edit.servings,
    prepMinutes: edit.prepMinutes,
    cookMinutes: edit.cookMinutes,
    ingredients: edit.ingredients,
  });

  // A value this version has no name for is shown as the API wrote it.
  const dietName = (value: string): string =>
    (DIET_TYPES as readonly string[]).includes(value) ? tDiet(value as DietType) : value;
  /** What a change moves of the recipe's figures, allergens and diets, each said once; empty when nothing moves. */
  const movesOf = (next: LibraryRecipe): string[] => {
    const change = (
      before: readonly string[],
      after: readonly string[],
      name: (value: string) => string,
    ) =>
      [
        ...after.filter((value) => !before.includes(value)).map((value) => `+${name(value)}`),
        ...before.filter((value) => !after.includes(value)).map((value) => `−${name(value)}`),
      ].join(' ');
    const allergens = change(current.allergens, next.allergens, allergenName);
    const diets = change(current.dietTags, next.dietTags, dietName);
    return [
      next.caloriesPerServing !== current.caloriesPerServing
        ? t('movedKcal', { from: current.caloriesPerServing, to: next.caloriesPerServing })
        : '',
      allergens ? t('movedAllergens', { change: allergens }) : '',
      diets ? t('movedDiets', { change: diets }) : '',
    ].filter(Boolean);
  };

  const noticeOf = (saved: LibraryRecipeSaved): { text: string; warning: boolean } =>
    saved.filesError === null
      ? { text: t('saved'), warning: false }
      : {
          text:
            saved.filesError === 'files-unreadable'
              ? t('filesUnreadable')
              : t('filesWarning', { error: saved.filesError }),
          warning: true,
        };

  /**
   * Save a change. One that may move the figures is asked first as a dry run, and what it moves is said before it is
   * written; true when it was saved.
   */
  const apply = async (patch: LibraryRecipePatch, askFirst: boolean): Promise<boolean> => {
    setWorking(true);
    setError(null);
    setNotice(null);
    try {
      if (askFirst) {
        const would = (await adminApi.patchLibraryRecipe(current.id, patch, true)).recipe;
        const moves = movesOf(would);
        if (
          moves.length > 0 &&
          !window.confirm(t('confirmMoves', { moves: moves.join('; '), plans: current.plans }))
        )
          return false;
      }
      const saved = await adminApi.patchLibraryRecipe(current.id, patch, false);
      setCurrent(saved.recipe);
      setEdit(editOf(saved.recipe));
      setNotice(noticeOf(saved));
      void onSaved?.();
      return true;
    } catch (err) {
      // A refused change stays in the form: what was typed is not thrown away.
      setError(errorText(err, String(err)));
      return false;
    } finally {
      setWorking(false);
    }
  };

  const onDryRun = async () => {
    setError(null);
    try {
      setPreview((await adminApi.patchLibraryRecipe(current.id, patchOf(), true)).recipe);
    } catch (err) {
      setError(errorText(err, String(err)));
    }
  };
  const onSave = () => {
    void apply(patchOf(), true).then((saved) => {
      if (!saved) return;
      setEditing(false);
      setPreview(null);
    });
  };
  const onCancel = () => {
    setEdit(editOf(current));
    setPreview(null);
    setError(null);
    setEditing(false);
  };
  // The cuisine and the traits move no figure: each is saved as it is chosen.
  const onCuisine = (cuisine: Cuisine | null) => void apply({ cuisine }, false);
  const onTraits = (traits: Partial<DishTraits>) => void apply({ traits }, false);

  const figures = preview ?? current;
  return (
    <li className="rounded-md border border-border p-3 text-sm">
      <button
        type="button"
        onClick={() => setExpanded((open) => !open)}
        aria-expanded={expanded}
        className="w-full text-left"
      >
        <p className="font-medium" lang={current.titles[locale] ? locale : 'en'}>
          {current.titles[locale] ?? current.titles.en}
        </p>
        <p
          className="text-xs text-muted-foreground"
          lang={current.descriptions[locale] ? locale : 'en'}
        >
          {current.descriptions[locale] ?? current.descriptions.en}
        </p>
      </button>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          {heldRuns(
            tc('nutritionStrip', {
              kcal: figures.caloriesPerServing,
              protein: figures.proteinPerServing,
              fat: figures.fatPerServing,
              carbs: figures.carbsPerServing,
            }),
          )}
        </span>
        <span>{heldRuns(tc('servings', { count: current.servings }))}</span>
        <span>
          {heldRuns(tc('timeStrip', { prep: current.prepMinutes, cook: current.cookMinutes }))}
        </span>
        {figures.allergens.length > 0 && (
          <span>
            {tc('allergensLabel', {
              list: figures.allergens.map(allergenName).join(', '),
            })}
          </span>
        )}
        <span>{t('plansStrip', { count: current.plans })}</span>
        <span className="font-mono">{tc('slugStrip', { slug: current.slug })}</span>
      </div>

      {expanded && (
        <div className="mt-3 space-y-3 border-t border-border pt-3">
          {editing ? (
            <RecipeEditor
              edit={edit}
              locales={current.locales}
              onChange={setEdit}
              onDryRun={() => void onDryRun()}
            />
          ) : (
            <RecipePreview recipe={current} />
          )}
          {error && (
            <p
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1 text-xs"
            >
              {error}
            </p>
          )}
          {notice && (
            <p
              role="status"
              className={`text-xs ${notice.warning ? 'text-warning' : 'text-success'}`}
            >
              {notice.text}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {editing ? (
              <>
                <Button size="sm" disabled={working} onClick={onSave}>
                  {tc('save')}
                </Button>
                <Button size="sm" variant="outline" disabled={working} onClick={onCancel}>
                  {tc('cancel')}
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={working}
                  onClick={() => setEditing(true)}
                >
                  {tc('edit')}
                </Button>
                <RecipeTagSelects
                  cuisine={current.cuisine}
                  traits={current.traits}
                  disabled={working}
                  onCuisine={onCuisine}
                  onTraits={onTraits}
                />
              </>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
