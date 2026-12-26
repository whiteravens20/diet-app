// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Recipe } from '@diet-app/shared';
import { dishDrawing, LineDrawing } from '@/components/line-drawing';
import { toneOfRecipe } from '@/lib/day-tone';
import { cn } from '@/lib/utils';

/**
 * The place of a recipe's photo. Recipes carry none of their own: a line drawing of its kind of dish stands here, on the
 * colour of the first meal of the day the recipe is for, which says what kind of dish it is without passing for a
 * photograph of this one. Decorative.
 */
export function DishBand({
  recipe,
  className,
}: {
  recipe: Pick<Recipe, 'dish' | 'mealTypes'>;
  className?: string;
}) {
  const tone = toneOfRecipe(recipe.mealTypes);
  return (
    <div className={cn('relative h-28 sm:h-36', tone.ground, className)} data-recipe-photo>
      <LineDrawing name={dishDrawing(recipe.dish)} tone={tone} className="absolute inset-3" />
    </div>
  );
}
