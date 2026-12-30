// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import type { Recipe } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ReadsFailed, unread } from '@/components/load-failed';
import { RecipeView } from '@/components/recipe-view';
import { DishBand } from '@/components/dish-band';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { DOT } from '@/lib/figure-line';
import { useErrorText } from '@/lib/use-error-text';
import { sameServings } from '@/lib/servings';

/** The most servings a link from a plan is believed to name: a cooking of the most a meal holds, four times over. */
const MOST_SERVINGS = 12;

/** The recipes of the shared library: nobody's to edit. */
const LIBRARY = new Set<Recipe['origin']>(['seed', 'curated']);

/** Thin route wrapper around the shared RecipeView. The same body renders inside
 *  the meal-plan modal — this just adds the back link, the ways to edit and to
 *  delete a recipe of one's own, and loading/error chrome. */
function RecipeDetail() {
  const t = useTranslations('recipeDetail');
  const params = useParams<{ id: string }>();
  // Opened from a meal of a plan: what the meal takes, which the amounts of the original are not.
  const search = useSearchParams();
  const portion = Number(search.get('portion'));
  const whole = search.get('whole') === '1';
  // Deleted, it is asked for no more while the page leaves: the API would only say it is not there.
  const [gone, setGone] = useState(false);
  const recipe = useQuery({
    queryKey: ['recipe', params.id],
    queryFn: () => api.get<Recipe>(`/recipes/${params.id}`),
    retry: false,
    enabled: !gone,
  });
  // Deleting it leaves the plans that hold it as they are, and a suggestion of it with the curators.
  const tRecipes = useTranslations('recipes');
  const tCommon = useTranslations('common');
  const errorText = useErrorText();
  const router = useRouter();
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.delete(`/recipes/${params.id}`),
    onSuccess: () => {
      setGone(true);
      queryClient.invalidateQueries({ queryKey: ['recipes'] });
      queryClient.removeQueries({ queryKey: ['recipe', params.id] });
    },
  });

  // Deleted, it waits for the page it goes to.
  if (recipe.isLoading || gone) return <Skeleton className="h-64" />;

  if (unread(recipe)) {
    const notFound = recipe.error instanceof ApiClientError && recipe.error.status === 404;
    return (
      <Card role="alert" className="mx-auto mt-20 max-w-md text-center">
        <CardHeader>
          <CardTitle>{notFound ? t('notFound') : t('loadFailed')}</CardTitle>
        </CardHeader>
        <CardContent>
          <Link href="/recipes" className="text-sm text-primary underline underline-offset-2">
            ← {t('back')}
          </Link>
        </CardContent>
      </Card>
    );
  }

  const own = !LIBRARY.has(recipe.data!.origin);
  return (
    <div className="space-y-4">
      {/* The browser alone reads the recipe, so the page is called by its name from here on. */}
      <title>{`${recipe.data!.title}${DOT}${tCommon('appName')}`}</title>
      <ReadsFailed reads={[recipe]} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/recipes" className="text-sm text-primary underline underline-offset-2">
          ← {t('back')}
        </Link>
        {own && (
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/recipes/${recipe.data!.id}/edit`}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              <Pencil size={14} aria-hidden />
              <span className="ml-1">{t('edit')}</span>
            </Link>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={remove.isPending}
              onClick={() => {
                // The page leaves with the recipe while it is shown: a reader who went elsewhere stays there.
                if (window.confirm(tRecipes('deleteConfirm')))
                  remove.mutate(undefined, {
                    onSuccess: () => router.push('/recipes?tab=mine'),
                  });
              }}
            >
              <Trash size={14} aria-hidden />
              <span className="ml-1">{tRecipes('delete')}</span>
            </Button>
          </div>
        )}
      </div>
      {remove.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorText(remove.error, tRecipes('deleteFailed'))}
        </p>
      )}
      {portion > 0 && portion <= MOST_SERVINGS && (
        <p className="text-sm text-muted-foreground">
          {t(whole ? 'portionWholeFromPlan' : 'portionFromPlan', {
            recipe: recipe.data!.servings,
            mine: portion,
            same: sameServings(recipe.data!.servings, portion),
          })}
        </p>
      )}
      <DishBand recipe={recipe.data!} className="rounded-lg" />
      <RecipeView recipe={recipe.data!} />
    </div>
  );
}

export default function RecipeDetailPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <RecipeDetail />
    </Suspense>
  );
}
