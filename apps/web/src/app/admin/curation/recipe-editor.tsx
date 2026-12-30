// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

/**
 * A recipe as the panel reads and edits it: a draft of the queue or a recipe of the instance's own library. Both are
 * read, edited and tagged with the same fields.
 */
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import type { Cuisine, DishTraits } from '@diet-app/shared';
import { CUISINES, RECIPE_FORMS, RECIPE_TASTES, STARCH_BASES } from '@diet-app/shared/constants';
import { Button } from '@/components/ui/button';
import { StepsField } from '@/components/steps-field';
import { Input } from '@/components/ui/input';
import { NumberInput } from '@/components/ui/number-input';
import type { RecipeDraftIngredientLine } from '@/lib/admin-api';
import { DOT } from '@/lib/figure-line';
import { holdLetters } from '@/lib/held-letters';
import { useFormat } from '@/lib/use-format';
import { heldRuns } from '@/lib/held-runs';

/** What the editor holds of a recipe while it is changed. */
export type RecipeEdit = {
  titles: Record<string, string>;
  descriptions: Record<string, string>;
  steps: Record<string, string[]>;
  servings: number;
  prepMinutes: number;
  cookMinutes: number;
  ingredients: RecipeDraftIngredientLine[];
};

/** The editor's fields as the recipe has them. */
export const editOf = (recipe: RecipeEdit): RecipeEdit => ({
  titles: recipe.titles,
  descriptions: recipe.descriptions,
  steps: recipe.steps,
  servings: recipe.servings,
  prepMinutes: recipe.prepMinutes,
  cookMinutes: recipe.cookMinutes,
  ingredients: recipe.ingredients,
});

/** What the preview shows of a recipe. */
export interface PreviewedRecipe {
  locales: readonly string[];
  titles: Partial<Record<string, string>>;
  descriptions: Partial<Record<string, string>>;
  steps: Partial<Record<string, string[]>>;
  ingredients: RecipeDraftIngredientLine[];
  /** Where a recipe taken in from elsewhere is from, and the licence it goes with; null for one written here. */
  source: { url?: string | null; license: string } | null;
}

export function RecipePreview({ recipe }: { recipe: PreviewedRecipe }) {
  const t = useTranslations('admin.curation');
  const fmt = useFormat();
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {/* Each language as it is written in it: its words of one letter held by its own rule. */}
      {recipe.locales.map((locale) => (
        <div key={locale} className="space-y-1">
          <p className="text-xs text-muted-foreground">{locale}</p>
          <div lang={locale} className="space-y-1">
            <p className="font-medium">{holdLetters(recipe.titles[locale] ?? '—', locale)}</p>
            <p className="text-xs">{holdLetters(recipe.descriptions[locale] ?? '—', locale)}</p>
            <ol className="ml-4 list-decimal text-xs">
              {(recipe.steps[locale] ?? []).map((s, i) => (
                <li key={i}>{holdLetters(s, locale)}</li>
              ))}
            </ol>
          </div>
        </div>
      ))}
      <div className="md:col-span-2">
        <p className="text-xs text-muted-foreground">{t('ingredientsLabel')}</p>
        <ul className="ml-4 list-disc text-xs">
          {recipe.ingredients.map((ing, i) => (
            <li key={`${ing.slug}-${i}`}>
              <code>{ing.slug}</code> — {fmt.number(ing.quantity, 2)} {ing.unit}
              {ing.note ? ` (${ing.note})` : ''}
            </li>
          ))}
        </ul>
      </div>
      {/* A recipe that was taken in from elsewhere: where from, and the licence it goes with. Written as text: an address is no link until a person has looked at it. */}
      {recipe.source && (
        <p className="break-all text-xs text-muted-foreground md:col-span-2">
          {recipe.source.url
            ? t('importedFrom', { source: recipe.source.url, licence: recipe.source.license })
            : t('importedLicence', { licence: recipe.source.license })}
        </p>
      )}
    </div>
  );
}

export function RecipeEditor({
  edit,
  locales,
  onChange,
  onDryRun,
  lockStructural = false,
}: {
  edit: RecipeEdit;
  locales: readonly string[];
  onChange: (next: RecipeEdit) => void;
  onDryRun: () => void;
  /** Drafts of recipes users made take changes of their text alone: the other fields lock. */
  lockStructural?: boolean;
}) {
  const t = useTranslations('admin.curation');
  const fieldId = useId();

  const updateTitle = (locale: string, v: string) =>
    onChange({ ...edit, titles: { ...edit.titles, [locale]: v } });
  const updateDescription = (locale: string, v: string) =>
    onChange({ ...edit, descriptions: { ...edit.descriptions, [locale]: v } });
  const updateIngredient = (idx: number, patch: Partial<RecipeDraftIngredientLine>) => {
    const next = edit.ingredients.map((line, i) => (i === idx ? { ...line, ...patch } : line));
    onChange({ ...edit, ingredients: next });
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {locales.map((locale) => (
          <div key={locale} className="space-y-1">
            <label htmlFor={`${fieldId}-title-${locale}`} className="text-xs text-muted-foreground">
              {t('titleLabel')}
              {DOT}
              {locale}
            </label>
            <Input
              id={`${fieldId}-title-${locale}`}
              value={edit.titles[locale] ?? ''}
              onChange={(e) => updateTitle(locale, e.target.value)}
            />
            <label
              htmlFor={`${fieldId}-description-${locale}`}
              className="text-xs text-muted-foreground"
            >
              {t('descriptionLabel')}
              {DOT}
              {locale}
            </label>
            <Input
              id={`${fieldId}-description-${locale}`}
              value={edit.descriptions[locale] ?? ''}
              onChange={(e) => updateDescription(locale, e.target.value)}
            />
            {/* Each language's steps on their own: added, moved and taken out there alone. */}
            <fieldset className="space-y-1">
              <legend className="text-xs text-muted-foreground">
                {t('stepsLabel')}
                {DOT}
                {locale}
              </legend>
              <StepsField
                steps={edit.steps[locale] ?? []}
                onChange={(next) => onChange({ ...edit, steps: { ...edit.steps, [locale]: next } })}
              />
            </fieldset>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        <span className="text-muted-foreground">
          {heldRuns(t('servings', { count: edit.servings }))}
        </span>
        <NumberInput
          aria-label={t('servings', { count: edit.servings })}
          min={1}
          value={edit.servings}
          empty={1}
          onNumber={(servings) => onChange({ ...edit, servings: servings || 1 })}
          className="w-16"
          disabled={lockStructural}
        />
        <span className="text-muted-foreground">{t('prepMinutesLabel')}</span>
        <NumberInput
          aria-label={t('prepMinutesLabel')}
          min={0}
          value={edit.prepMinutes}
          onNumber={(prepMinutes) => onChange({ ...edit, prepMinutes })}
          className="w-16"
          disabled={lockStructural}
        />
        <span className="text-muted-foreground">{t('cookMinutesLabel')}</span>
        <NumberInput
          aria-label={t('cookMinutesLabel')}
          min={0}
          value={edit.cookMinutes}
          onNumber={(cookMinutes) => onChange({ ...edit, cookMinutes })}
          className="w-16"
          disabled={lockStructural}
        />
      </div>

      <div>
        <p className="text-xs text-muted-foreground">{t('ingredientsLabel')}</p>
        <ul className="space-y-1">
          {edit.ingredients.map((line, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2 text-xs">
              <code className="flex-1">{line.slug}</code>
              <NumberInput
                aria-label={`${line.slug} (${line.unit})`}
                min={0}
                step="any"
                value={line.quantity}
                onNumber={(quantity) => updateIngredient(i, { quantity })}
                className="w-20"
                disabled={lockStructural}
              />
              <span className="text-muted-foreground">{line.unit}</span>
            </li>
          ))}
        </ul>
      </div>

      <Button size="sm" variant="outline" onClick={onDryRun} disabled={lockStructural}>
        {t('recompute')}
      </Button>
    </div>
  );
}

/**
 * The cuisine a recipe is tagged with and the traits of its dish: no part of its text, each changed alone. A recipe
 * with no traits set is read with those its ingredients and title suggest, which the lists say until one is chosen.
 */
export function RecipeTagSelects({
  cuisine,
  traits,
  disabled,
  onCuisine,
  onTraits,
}: {
  cuisine: Cuisine | null;
  traits: DishTraits | null;
  disabled: boolean;
  onCuisine: (cuisine: Cuisine | null) => void;
  onTraits: (change: Partial<DishTraits>) => void;
}) {
  const t = useTranslations('admin.curation');
  const tCuisine = useTranslations('enums.cuisine');
  const tTaste = useTranslations('enums.recipeTaste');
  const tForm = useTranslations('enums.recipeForm');
  const tStarch = useTranslations('enums.starchBase');
  const select = 'h-8 rounded-md border border-input bg-background px-2 text-xs';
  return (
    <>
      {/* The cuisine of the recipe: profiles that like it get the recipe a little more often. */}
      <select
        aria-label={t('cuisine')}
        className={select}
        value={cuisine ?? ''}
        disabled={disabled}
        onChange={(e) => onCuisine(e.target.value ? (e.target.value as Cuisine) : null)}
      >
        <option value="">{t('cuisineNone')}</option>
        {CUISINES.map((value) => (
          <option key={value} value={value}>
            {t('cuisineOf', { cuisine: tCuisine(value) })}
          </option>
        ))}
      </select>
      {/* What the dish is, for what may be put on its plate in a joint plan. */}
      <select
        aria-label={t('traitTaste')}
        className={select}
        value={traits?.taste ?? ''}
        disabled={disabled}
        onChange={(e) => onTraits({ taste: e.target.value as DishTraits['taste'] })}
      >
        {!traits && <option value="">{t('tasteOf', { taste: t('traitProposed') })}</option>}
        {RECIPE_TASTES.map((value) => (
          <option key={value} value={value}>
            {t('tasteOf', { taste: tTaste(value) })}
          </option>
        ))}
      </select>
      <select
        aria-label={t('traitForm')}
        className={select}
        value={traits?.form ?? ''}
        disabled={disabled}
        onChange={(e) => onTraits({ form: e.target.value as DishTraits['form'] })}
      >
        {!traits && <option value="">{t('formOf', { form: t('traitProposed') })}</option>}
        {RECIPE_FORMS.map((value) => (
          <option key={value} value={value}>
            {t('formOf', { form: tForm(value) })}
          </option>
        ))}
      </select>
      <select
        aria-label={t('traitStarchBase')}
        className={select}
        value={traits?.starchBase ?? ''}
        disabled={disabled}
        onChange={(e) => onTraits({ starchBase: e.target.value as DishTraits['starchBase'] })}
      >
        {!traits && <option value="">{t('starchBaseOf', { base: t('traitProposed') })}</option>}
        {STARCH_BASES.map((value) => (
          <option key={value} value={value}>
            {t('starchBaseOf', { base: tStarch(value) })}
          </option>
        ))}
      </select>
    </>
  );
}
