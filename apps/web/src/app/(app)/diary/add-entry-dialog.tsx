// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useQuery } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type {
  CreateDiaryEntryRequest,
  DiaryRecentItem,
  Ingredient,
  MealType,
  Product,
  Recipe,
  RecipeSearchPage,
  Unit,
} from '@diet-app/shared';
import {
  DIARY_QUANTITY_LIMITS,
  MEAL_SLOTS_BY_COUNT,
  OWN_MEAL_LIMITS,
} from '@diet-app/shared/constants';
import { api } from '@/lib/api';
import { useCountedWeight } from '@/lib/counted-amount';
import { useConfig } from '@/lib/use-config';
import { useUnitName } from '@/lib/ingredient-format';
import { useFormat } from '@/lib/use-format';
import { useSettled } from '@/lib/use-settled';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Field, Input } from '@/components/ui/input';
import { Picked, Search } from './entry-pickers';
import { firstAmount, PickedProduct, ProductAmount, ProductSearch } from './product-entry';
import { heldRuns } from '@/lib/held-runs';

/** An entry as the window makes it: the page adds whose diary and which day. */
type NewEntry = CreateDiaryEntryRequest extends infer Entry
  ? Entry extends unknown
    ? Omit<Entry, 'profileId' | 'date'>
    : never
  : never;

type Kind = NewEntry['kind'];

const selectClass =
  'w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring';

/** How many of what a search finds are offered. */
const OFFERED = 8;

// It checks what is typed against the contract, which only somebody writing a product needs loaded.
// Waited for here, so that the window stays open: a page that waits closes every window over it.
const OwnProductForm = dynamic(
  () => import('@/components/own-product-form').then((form) => form.OwnProductForm),
  { ssr: false, loading: () => <Skeleton className="h-96" /> },
);
// What was eaten often and lately comes with the window, not with the page under it.
const RecentEntries = dynamic(() => import('./recent-entries').then((list) => list.RecentEntries), {
  ssr: false,
  loading: () => null,
});

/**
 * The window an entry is added to a day of the diary in: a recipe of the
 * library or of the account's own in servings, an ingredient of the catalogue
 * in an amount of a unit it can be given in, a product with a barcode where
 * the instance offers them, or a meal of one's own by its figures, those of the
 * macronutrients left empty estimated by the API. What
 * the entry adds to the day is said before it is added where the window knows
 * it; the API works out the rest.
 */
export function AddEntryDialog({
  profileId,
  meal,
  date,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  /** The profile whose diary it writes in: what it ate often and lately is offered first. */
  profileId: string;
  meal: MealType;
  date: string;
  busy: boolean;
  /** Why the API refused what was sent, said in the window. */
  error: string | null;
  onClose: () => void;
  onSubmit: (entry: NewEntry) => void;
}) {
  const t = useTranslations('diary');
  const tCommon = useTranslations('common');
  const tMeal = useTranslations('enums.mealType');
  const tProducts = useTranslations('products');
  const fmt = useFormat();
  const unitName = useUnitName();
  const id = useId();
  const countedWeight = useCountedWeight('kitchen');
  const products = useConfig().data?.products;

  const [kind, setKind] = useState<Kind>('recipe');
  const [mealType, setMealType] = useState<MealType>(meal);
  const [search, setSearch] = useState('');
  const asked = useSettled(search.trim(), 300);
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [ingredient, setIngredient] = useState<Ingredient | null>(null);
  const [product, setProduct] = useState<Product | null>(null);
  // The product of one's own being written, by the code it is written for; the search stays as it was behind it.
  // A product of one's own being written: for a code nobody knows, or as a correction of one of the base.
  const [writing, setWriting] = useState<{ code: string; from?: Product } | null>(null);
  const [servings, setServings] = useState('1');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState<Unit>('g');
  // What the typed pieces weigh, said under the fields while they are typed: "250 handfuls (7500 g)".
  const weighs = ingredient ? countedWeight(Number(quantity), unit, ingredient) : null;
  const [name, setName] = useState('');
  const [calories, setCalories] = useState('');
  const [protein, setProtein] = useState('');
  const [fat, setFat] = useState('');
  const [carbs, setCarbs] = useState('');

  // Only the search in the field is said anything of: what an earlier one found is not an answer to this one.
  const searching = asked.length >= 2 && asked === search.trim();
  const recipes = useQuery({
    queryKey: ['diary-recipes', asked],
    queryFn: () =>
      api.get<RecipeSearchPage>(`/recipes?search=${encodeURIComponent(asked)}&pageSize=${OFFERED}`),
    enabled: kind === 'recipe' && recipe === null && searching,
  });
  const ingredients = useQuery({
    queryKey: ['ingredients-search', asked],
    queryFn: () => api.get<Ingredient[]>(`/ingredients?search=${encodeURIComponent(asked)}`),
    enabled: kind === 'ingredient' && ingredient === null && searching,
  });

  const number = (typed: string): number => (typed.trim() === '' ? Number.NaN : Number(typed));
  const typedServings = number(servings);
  const typedCalories = number(calories);
  const typedQuantity = number(quantity);
  const productCalories = product?.per100.calories ?? null;
  const servingsFit =
    typedServings >= OWN_MEAL_LIMITS.servings.min && typedServings <= OWN_MEAL_LIMITS.servings.max;
  const caloriesFit = typedCalories >= 0 && typedCalories <= OWN_MEAL_LIMITS.perServing.calories;
  // What the entry adds to the day, rounded as the API rounds it, where what was typed can be written; an ingredient's figures go through the API's units.
  const adds =
    kind === 'recipe' && recipe && servingsFit
      ? Math.round(recipe.nutritionPerServing.calories * typedServings)
      : kind === 'meal' && caloriesFit && servingsFit
        ? Math.round(typedCalories * typedServings)
        : kind === 'product' &&
            product &&
            productCalories !== null &&
            typedQuantity > 0 &&
            typedQuantity <= DIARY_QUANTITY_LIMITS[product.unit]
          ? Math.round((productCalories * typedQuantity) / 100)
          : null;
  const missing =
    kind === 'recipe' && !recipe
      ? t('pickRecipeFirst')
      : kind === 'ingredient' && !ingredient
        ? t('pickIngredientFirst')
        : kind === 'product' && !product
          ? t('pickProductFirst')
          : kind === 'product' && productCalories === null
            ? t('productNoFiguresShort')
            : null;

  /** A thing eaten before, chosen from the list: the window holds it as if it had been found, in its last amount. */
  const pickOffered = (item: DiaryRecentItem) => {
    setSearch('');
    setKind(item.kind);
    if (item.kind === 'recipe') {
      setRecipe(item.recipe);
      setServings(String(item.servings));
    } else if (item.kind === 'ingredient') {
      setIngredient(item.ingredient);
      setQuantity(String(item.amount.quantity));
      // A unit the food is no longer given in is its first.
      const units = item.ingredient.recipeUnits;
      setUnit(units.includes(item.amount.unit) ? item.amount.unit : units[0]!);
    } else if (item.kind === 'product') {
      setProduct(item.product);
      setQuantity(String(item.quantity));
    } else {
      setName(item.name);
      setServings(String(item.servings));
      setCalories(String(item.nutrition.calories));
      setProtein(item.nutrition.protein?.toString() ?? '');
      setFat(item.nutrition.fat?.toString() ?? '');
      setCarbs(item.nutrition.carbs?.toString() ?? '');
    }
  };
  // Nothing chosen, searched or typed yet.
  const untouched =
    !recipe && !ingredient && !product && !search.trim() && !name.trim() && !calories.trim();

  const pickKind = (next: Kind) => {
    setKind(next);
    setSearch('');
    // An amount is of what it was typed for: a product it comes back to starts as it did.
    setQuantity(next === 'product' && product ? firstAmount(product) : '');
  };

  /** Whatever a product could not give, it is written as a meal of one's own, under its name where it has one. */
  const asOwnMeal = (known: string) => {
    if (known !== '') setName([...known].slice(0, OWN_MEAL_LIMITS.name).join(''));
    pickKind('meal');
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The fields say themselves what is wrong with them before it comes to this.
    if (kind === 'recipe' && recipe) {
      onSubmit({ kind, mealType, recipeId: recipe.id, servings: typedServings });
    } else if (kind === 'ingredient' && ingredient) {
      onSubmit({
        kind,
        mealType,
        ingredientId: ingredient.id,
        amount: { quantity: number(quantity), unit },
      });
    } else if (kind === 'product' && product) {
      onSubmit({ kind, mealType, productId: product.id, quantity: typedQuantity });
    } else if (kind === 'meal') {
      // A macronutrient left empty is one the API estimates.
      onSubmit({
        kind,
        mealType,
        name: name.trim(),
        servings: typedServings,
        nutrition: {
          calories: number(calories),
          ...(protein.trim() === '' ? {} : { protein: number(protein) }),
          ...(fat.trim() === '' ? {} : { fat: number(fat) }),
          ...(carbs.trim() === '' ? {} : { carbs: number(carbs) }),
        },
      });
    }
  };

  const servingsField = (
    <Field label={t('servings')}>
      <Input
        type="number"
        inputMode="decimal"
        required
        min={OWN_MEAL_LIMITS.servings.min}
        max={OWN_MEAL_LIMITS.servings.max}
        step={0.25}
        value={servings}
        onChange={(e) => setServings(e.target.value)}
      />
    </Field>
  );

  const pickProduct = (picked: Product): void => {
    setWriting(null);
    setProduct(picked);
    setQuantity(firstAmount(picked));
  };
  // A correction takes the place of what it corrects: the amount typed for it stays.
  const corrected = (saved: Product): void => {
    setWriting(null);
    setProduct(saved);
  };

  return (
    <Dialog open onClose={onClose} label={t('addTitle')} className="max-w-lg">
      <div className="flex items-center justify-between border-b border-border p-4">
        <div>
          <h2 className="font-semibold">{t('addTitle')}</h2>
          <p className="text-xs text-muted-foreground">{fmt.day(date)}</p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {tCommon('close')}
        </Button>
      </div>

      {writing && (
        <div className="space-y-3 p-4">
          <h3 className="text-sm font-medium">
            {writing.from ? tProducts('correctTitle') : t('productWriteTitle')}
          </h3>
          <OwnProductForm
            code={writing.code}
            from={writing.from ?? null}
            onSaved={writing.from ? corrected : pickProduct}
            onCancel={() => setWriting(null)}
          />
        </div>
      )}
      <form hidden={writing !== null} className="space-y-4 p-4" onSubmit={submit}>
        {untouched && (
          <RecentEntries profileId={profileId} mealType={mealType} onPick={pickOffered} />
        )}
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('kindLegend')}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {(products?.offered
              ? (['recipe', 'ingredient', 'product', 'meal'] as const)
              : (['recipe', 'ingredient', 'meal'] as const)
            ).map((choice) => (
              <label key={choice} className="flex min-h-6 items-center gap-2 text-sm">
                <input
                  type="radio"
                  name={`${id}-kind`}
                  className="h-4 w-4"
                  checked={kind === choice}
                  onChange={() => pickKind(choice)}
                />
                {t(
                  choice === 'recipe'
                    ? 'kindRecipe'
                    : choice === 'ingredient'
                      ? 'kindIngredient'
                      : choice === 'product'
                        ? 'kindProduct'
                        : 'kindMeal',
                )}
              </label>
            ))}
          </div>
        </fieldset>

        <Field label={t('mealLabel')}>
          <select
            className={selectClass}
            value={mealType}
            onChange={(e) => setMealType(e.target.value as MealType)}
          >
            {MEAL_SLOTS_BY_COUNT[5]!.map((slot) => (
              <option key={slot} value={slot}>
                {tMeal(slot)}
              </option>
            ))}
          </select>
        </Field>

        {kind === 'recipe' &&
          (recipe ? (
            <>
              <Picked
                name={recipe.title}
                about={t('perServing', { kcal: recipe.nutritionPerServing.calories })}
                onAgain={() => setRecipe(null)}
              />
              {servingsField}
            </>
          ) : (
            <Search
              label={t('searchRecipe')}
              value={search}
              onChange={setSearch}
              searching={searching}
              loading={recipes.isFetching}
              failed={recipes.isError}
              found={(searching ? (recipes.data?.items ?? []) : []).map((found) => ({
                id: found.id,
                name: found.title,
                about: t('perServing', { kcal: found.nutritionPerServing.calories }),
                pick: () => {
                  setRecipe(found);
                  setSearch('');
                },
              }))}
            />
          ))}

        {kind === 'ingredient' &&
          (ingredient ? (
            <>
              <Picked
                name={ingredient.name}
                about={t('per100', {
                  kcal: ingredient.caloriesPer100,
                  unit: unitName(ingredient.canonicalUnit),
                })}
                onAgain={() => setIngredient(null)}
              />
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('quantity')}>
                  <Input
                    type="number"
                    inputMode="decimal"
                    required
                    min={0.01}
                    max={DIARY_QUANTITY_LIMITS[unit]}
                    step="any"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    aria-describedby={weighs ? `${id}-weight` : undefined}
                  />
                </Field>
                <Field label={t('unit')}>
                  <select
                    className={selectClass}
                    value={unit}
                    onChange={(e) => setUnit(e.target.value as Unit)}
                  >
                    {/* Only what the ingredient converts from: the API refuses any other unit. */}
                    {ingredient.recipeUnits.map((choice) => (
                      <option key={choice} value={choice}>
                        {choice === 'piece'
                          ? unitName(ingredient.displayUnit ?? 'piece')
                          : unitName(choice)}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              {weighs && (
                <p id={`${id}-weight`} className="text-xs text-muted-foreground">
                  {weighs}
                </p>
              )}
            </>
          ) : (
            <Search
              label={t('searchIngredient')}
              value={search}
              onChange={setSearch}
              searching={searching}
              loading={ingredients.isFetching}
              failed={ingredients.isError}
              found={(searching ? (ingredients.data ?? []) : []).slice(0, OFFERED).map((found) => ({
                id: found.id,
                name: found.name,
                about: t('per100', {
                  kcal: found.caloriesPer100,
                  unit: unitName(found.canonicalUnit),
                }),
                pick: () => {
                  setIngredient(found);
                  // The unit the API offers first: the one the ingredient is weighed or measured in.
                  setUnit(found.recipeUnits[0]!);
                  setSearch('');
                },
              }))}
            />
          ))}

        {kind === 'product' &&
          (product ? (
            <>
              <PickedProduct
                product={product}
                onAgain={() => setProduct(null)}
                onOwnMeal={() => asOwnMeal(product.name)}
                onCorrect={() => setWriting({ code: product.code ?? '', from: product })}
              />
              {productCalories !== null && (
                <ProductAmount product={product} quantity={quantity} onChange={setQuantity} />
              )}
            </>
          ) : (
            <ProductSearch
              lookups={products?.lookups ?? false}
              onPick={pickProduct}
              onOwnMeal={() => asOwnMeal('')}
              onOwnProduct={(code) => setWriting({ code })}
            />
          ))}

        {kind === 'meal' && (
          <>
            <Field label={t('mealName')}>
              {/* A name of nothing but spaces is no name. */}
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                pattern=".*\S.*"
                maxLength={OWN_MEAL_LIMITS.name}
              />
            </Field>
            <fieldset className="space-y-2" aria-describedby={`${id}-optional`}>
              <legend className="text-sm font-medium">{t('onePortion')}</legend>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('calories')}>
                  <Input
                    type="number"
                    inputMode="decimal"
                    required
                    min={0}
                    max={OWN_MEAL_LIMITS.perServing.calories}
                    step="any"
                    value={calories}
                    onChange={(e) => setCalories(e.target.value)}
                  />
                </Field>
                <Field label={t('protein')} optional>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={OWN_MEAL_LIMITS.perServing.protein}
                    step="any"
                    value={protein}
                    onChange={(e) => setProtein(e.target.value)}
                  />
                </Field>
                <Field label={t('fat')} optional>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={OWN_MEAL_LIMITS.perServing.fat}
                    step="any"
                    value={fat}
                    onChange={(e) => setFat(e.target.value)}
                  />
                </Field>
                <Field label={t('carbs')} optional>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={OWN_MEAL_LIMITS.perServing.carbs}
                    step="any"
                    value={carbs}
                    onChange={(e) => setCarbs(e.target.value)}
                  />
                </Field>
              </div>
              <p id={`${id}-optional`} className="text-xs text-muted-foreground">
                {t('macrosOptional')}
              </p>
            </fieldset>
            {servingsField}
          </>
        )}

        <div aria-live="polite" className="space-y-1 text-xs">
          {adds !== null && <p>{heldRuns(t('addsLine', { kcal: adds }))}</p>}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {missing && (
            <span id={`${id}-missing`} className="mr-auto text-xs text-muted-foreground">
              {missing}
            </span>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            {tCommon('cancel')}
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={busy || missing !== null}
            aria-describedby={missing ? `${id}-missing` : undefined}
          >
            {t('submit')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
