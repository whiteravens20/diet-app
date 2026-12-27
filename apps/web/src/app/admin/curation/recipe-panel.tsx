// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

/** The drafts of recipes: the run that writes them, taking recipes in from elsewhere, filling a language, and the list. */
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { LoaderCircle, Sparkles, X } from 'lucide-react';
import type { CookingMethod, Cuisine, DietType, MealType } from '@diet-app/shared';
import { COOKING_METHODS, CUISINES, MEAL_SLOTS_BY_COUNT } from '@diet-app/shared/constants';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  adminApi,
  type PagedDrafts,
  type RecipeDraft,
  type RecipeRunnerState,
} from '@/lib/admin-api';
import { NAMED_DIETS } from '@/lib/catalogue';
import { heldRuns } from '@/lib/held-runs';
import { pageWithin, useLastAsked } from '@/lib/pages';
import { useDraftErrorText } from '@/lib/use-draft-error';
import { MissingLanguage } from '../missing-language';
import { RecipeImport } from '../recipe-import';
import { FilterStrip, Pagination } from './list-controls';
import { RecipeDraftRow } from './recipe-draft-row';
import { useReviewSignature } from './review-signature';
import { PAGE_SIZE, POLL_INTERVAL_MS, type StatusFilter } from './shared';
import { ShipBar } from './ship-bar';
import { ToolSection } from './tool-section';

/** Where the drafts of the list came from: all of them, those users sent, or those a batch run wrote. */
export type SourceFilter = 'ALL' | 'AI_USER' | 'AI';

const SOURCE_FILTERS: readonly SourceFilter[] = ['ALL', 'AI_USER', 'AI'];

// In the order of a day, as the table of what the catalogue has lists them.
const MEALS = MEAL_SLOTS_BY_COUNT[5]!;

export function RecipePanel({
  onQueueChanged,
  onOpenRecipe,
}: {
  /** The list was read: what it shows may have changed the counts. */
  onQueueChanged?: () => void | Promise<void>;
  /** Open the recipe of the instance's library a shipped draft became. */
  onOpenRecipe?: (id: string) => void;
} = {}) {
  const t = useTranslations('admin.curation');
  const signature = useReviewSignature();
  const bulkReasonId = useId();
  const countId = useId();
  const scopeId = useId();
  const tDiet = useTranslations('enums.dietType');
  const tMeal = useTranslations('enums.mealType');
  const tCuisine = useTranslations('enums.cuisine');
  const tMethod = useTranslations('enums.cookingMethod');
  const cuisineId = useId();
  const methodId = useId();
  const errorText = useDraftErrorText();
  const [runner, setRunner] = useState<RecipeRunnerState | null>(null);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('PENDING');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('ALL');
  const [rejected, setRejected] = useState<{ rejected: number; skipped: number } | null>(null);
  const [bulkReason, setBulkReason] = useState('');
  const [data, setData] = useState<PagedDrafts<RecipeDraft> | null>(null);
  // How many times the drafts were read: the ship bar reads its counts again with them.
  const [listRead, setListRead] = useState(0);
  // How many runs ended with the panel open: the list is read again with each, narrowed as it is by then.
  const [runsOver, setRunsOver] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [genCount, setGenCount] = useState(5);
  const [scope, setScope] = useState<'curated' | 'all'>('curated');
  const [fillCoverage, setFillCoverage] = useState(false);
  // What the run is to write for. A diet or a meal chosen and filling the catalogue's gaps, which chooses the pair itself, exclude each other.
  const [diets, setDiets] = useState<DietType[]>([]);
  const [meals, setMeals] = useState<MealType[]>([]);
  const [cuisine, setCuisine] = useState<Cuisine | ''>('');
  const [method, setMethod] = useState<CookingMethod | ''>('');
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const ask = useLastAsked();
  const loadDrafts = useCallback(async () => {
    const isLast = ask();
    try {
      const res = await adminApi.listRecipeDrafts({
        status: statusFilter === 'ALL' ? undefined : statusFilter,
        source: sourceFilter === 'ALL' ? undefined : sourceFilter,
        page,
        pageSize: PAGE_SIZE,
      });
      if (!isLast()) return;
      // The last draft of the last page was decided: the last page there is now is read in its place.
      const last = pageWithin(page, Math.ceil(res.total / PAGE_SIZE));
      if (page !== last) return setPage(last);
      setData(res);
      setListRead((n) => n + 1);
      setError(null);
      void onQueueChanged?.();
    } catch (err) {
      if (isLast()) setError(errorText(err, String(err)));
    }
  }, [ask, page, statusFilter, sourceFilter, errorText, onQueueChanged]);

  const loadRunner = useCallback(async () => {
    try {
      const state = await adminApi.recipeGeneratorStatus();
      setRunner(state);
      return state;
    } catch (err) {
      setError(errorText(err, String(err)));
      return null;
    }
  }, [errorText]);

  const startPolling = useCallback(() => {
    if (pollRef.current) return;
    pollRef.current = setInterval(async () => {
      const state = await loadRunner();
      if (state && state.status !== 'running') {
        if (pollRef.current) {
          clearInterval(pollRef.current);
          pollRef.current = null;
        }
        setRunsOver((runs) => runs + 1);
      }
    }, POLL_INTERVAL_MS);
  }, [loadRunner]);

  // A run may be going when the panel opens, started here before a reload or in another browser.
  useEffect(() => {
    void (async () => {
      const state = await loadRunner();
      if (state?.status === 'running') startPolling();
    })();
  }, [loadRunner, startPolling]);
  useEffect(() => {
    void (async () => {
      await loadDrafts();
    })();
  }, [loadDrafts, runsOver]);

  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const onGenerate = async () => {
    try {
      const state = await adminApi.startRecipeGenerator({
        count: genCount,
        catalogueScope: scope,
        ...(fillCoverage ? { fillCoverage: true } : {}),
        ...(diets.length > 0 ? { dietTags: diets } : {}),
        ...(meals.length > 0 ? { mealTypes: meals } : {}),
        // The cuisine in words, by which the run tags its drafts with it.
        ...(cuisine ? { cuisine: cuisine.replace(/_/g, ' ') } : {}),
        ...(method ? { cookingMethod: method } : {}),
      });
      setRunner(state);
      if (state.status === 'running') startPolling();
      void loadDrafts();
    } catch (err) {
      setError(errorText(err, String(err)));
    }
  };

  /** The drafts on this page that can still be rejected. */
  const open = (data?.items ?? []).filter(
    (draft) => draft.status === 'PENDING' || draft.status === 'APPROVED',
  );
  // What users sent and nobody will ship, rejected in one go with one reason.
  const onRejectShown = async () => {
    const label = signature.take();
    if (!label) return;
    try {
      const res = await adminApi.rejectRecipeDrafts(
        open.map((draft) => draft.id),
        label,
        bulkReason.trim() || undefined,
      );
      setRejected({ rejected: res.rejected.length, skipped: res.skipped.length });
      await loadDrafts();
    } catch (err) {
      setError(errorText(err, String(err)));
    }
  };

  const onStop = async () => {
    try {
      const state = await adminApi.stopRecipeGenerator();
      setRunner(state);
    } catch (err) {
      setError(errorText(err, String(err)));
    }
  };

  const running = runner?.status === 'running';
  const configured = runner?.configured ?? false;

  return (
    <>
      {!configured && (
        <p className="rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-xs">
          {t('notConfigured')}
        </p>
      )}

      <ToolSection title={t('runTitle')} working={running}>
        <fieldset className="space-y-2 text-xs" disabled={running}>
          <div
            role="group"
            aria-label={t('runDiets')}
            className="flex flex-wrap items-center gap-x-3 gap-y-1"
          >
            <span className="text-muted-foreground">{t('runDiets')}</span>
            {NAMED_DIETS.map((diet) => (
              <label key={diet} className="flex min-h-6 items-center gap-1">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={diets.includes(diet)}
                  disabled={fillCoverage}
                  onChange={(e) =>
                    setDiets((chosen) =>
                      e.target.checked ? [...chosen, diet] : chosen.filter((one) => one !== diet),
                    )
                  }
                />
                {tDiet(diet)}
              </label>
            ))}
          </div>
          <div
            role="group"
            aria-label={t('runMeals')}
            className="flex flex-wrap items-center gap-x-3 gap-y-1"
          >
            <span className="text-muted-foreground">{t('runMeals')}</span>
            {MEALS.map((meal) => (
              <label key={meal} className="flex min-h-6 items-center gap-1">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={meals.includes(meal)}
                  disabled={fillCoverage}
                  onChange={(e) =>
                    setMeals((chosen) =>
                      e.target.checked ? [...chosen, meal] : chosen.filter((one) => one !== meal),
                    )
                  }
                />
                {tMeal(meal)}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={cuisineId} className="text-muted-foreground">
              {t('runCuisine')}
            </label>
            <select
              id={cuisineId}
              value={cuisine}
              onChange={(e) => setCuisine(e.target.value as Cuisine | '')}
              className="rounded-md border border-input bg-background px-2 py-1 text-xs"
            >
              <option value="">{t('runAnyCuisine')}</option>
              {CUISINES.map((one) => (
                <option key={one} value={one}>
                  {tCuisine(one)}
                </option>
              ))}
            </select>
            <label htmlFor={methodId} className="text-muted-foreground">
              {t('runCookingMethod')}
            </label>
            <select
              id={methodId}
              value={method}
              onChange={(e) => setMethod(e.target.value as CookingMethod | '')}
              className="rounded-md border border-input bg-background px-2 py-1 text-xs"
            >
              <option value="">{t('runAnyCookingMethod')}</option>
              {COOKING_METHODS.map((one) => (
                <option key={one} value={one}>
                  {tMethod(one)}
                </option>
              ))}
            </select>
          </div>
          <p className="text-muted-foreground">{t('runChoiceHint')}</p>
        </fieldset>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={countId} className="text-xs text-muted-foreground">
            {t('recipeCount')}
          </label>
          <Input
            id={countId}
            type="number"
            min={1}
            max={25}
            value={genCount}
            onChange={(e) => setGenCount(Math.max(1, Math.min(25, Number(e.target.value) || 1)))}
            className="w-20"
            disabled={running}
          />
          <label htmlFor={scopeId} className="text-xs text-muted-foreground">
            {t('scopeLabel')}
          </label>
          <select
            id={scopeId}
            value={scope}
            onChange={(e) => setScope(e.target.value as 'curated' | 'all')}
            disabled={running}
            className="rounded-md border border-input bg-background px-2 py-1 text-xs"
          >
            <option value="curated">{t('scopeCurated')}</option>
            <option value="all">{t('scopeAll')}</option>
          </select>
          <label className="flex items-center gap-1.5 text-xs" title={t('fillCoverageHint')}>
            <input
              type="checkbox"
              checked={fillCoverage}
              onChange={(e) => setFillCoverage(e.target.checked)}
              disabled={running || diets.length > 0 || meals.length > 0}
            />
            {t('fillCoverage')}
          </label>
          <Button onClick={onGenerate} disabled={!configured || running} className="gap-2">
            {running ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {running
              ? t('runningRecipes', {
                  processed: runner?.processed ?? 0,
                  total: runner?.total ?? 0,
                })
              : t('generateRecipes')}
          </Button>
          {running && (
            <Button onClick={onStop} variant="outline" className="gap-2">
              <X className="h-4 w-4" />
              {t('stop')}
            </Button>
          )}
          {!running && runner && (runner.processed > 0 || runner.failed > 0) && (
            <span className="text-xs text-muted-foreground">
              {heldRuns(
                t('lastRunRecipes', {
                  written: runner.written,
                  failed: runner.failed,
                  simple: runner.complexityCounts.simple,
                  medium: runner.complexityCounts.medium,
                  complex: runner.complexityCounts.complex,
                }),
              )}
            </span>
          )}
          {runner?.provider && runner.model && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
              {heldRuns(t('providerChip', { provider: runner.provider, model: runner.model }))}
            </span>
          )}
          {runner?.target && (
            <span className="text-xs text-muted-foreground">
              {heldRuns(
                t('runTarget', {
                  diet: tDiet(runner.target.diet),
                  meal: tMeal(runner.target.meal),
                }),
              )}
            </span>
          )}
          {!running && runner?.note && (
            <span className="text-xs text-muted-foreground">
              {t(`runNotes.${runner.note}`, { skipped: runner.skipped })}
            </span>
          )}
          {runner?.mixDrift && !running && (
            <span className="rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-xs text-warning">
              {t('mixDriftWarning')}
            </span>
          )}
        </div>
      </ToolSection>

      <RecipeImport onImported={loadDrafts} />

      <MissingLanguage onWritten={loadDrafts} />

      {error && (
        <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs">
          {error}
        </p>
      )}

      {runner && runner.lastRejectReason && !running && runner.written === 0 && (
        <div className="space-y-1 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-xs">
          <p className="font-medium">
            {t('rejectReasonLabel', {
              reason: runner.lastRejectReason,
              key: runner.lastRejectKey ?? '',
            })}
          </p>
          {runner.lastRejectHead && (
            <p className="break-all font-mono text-2xs text-muted-foreground">
              {runner.lastRejectHead}…
            </p>
          )}
          <p className="text-muted-foreground">{t('rejectReasonHint')}</p>
        </div>
      )}

      <ShipBar kind="recipe" onShipped={loadDrafts} listRead={listRead} />

      <FilterStrip
        status={statusFilter}
        onStatusChange={(s) => {
          setStatusFilter(s);
          setPage(1);
        }}
      />
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">{t('filterSource')}:</span>
        {SOURCE_FILTERS.map((source) => (
          <button
            key={source}
            onClick={() => {
              setSourceFilter(source);
              setPage(1);
              setRejected(null);
            }}
            className={
              source === sourceFilter
                ? 'rounded-full bg-primary px-2 py-0.5 text-primary-foreground'
                : 'rounded-full border border-border px-2 py-0.5 hover:bg-muted'
            }
          >
            {t(`source_${source}`)}
          </button>
        ))}
        {sourceFilter === 'AI_USER' && open.length > 0 && (
          <>
            <label htmlFor={bulkReasonId} className="text-muted-foreground">
              {t('bulkReason')}
            </label>
            <Input
              id={bulkReasonId}
              value={bulkReason}
              onChange={(e) => setBulkReason(e.target.value)}
              maxLength={500}
              className="h-8 w-full sm:w-80"
            />
            <Button size="sm" variant="outline" onClick={onRejectShown}>
              {heldRuns(t('rejectShown', { count: open.length }))}
            </Button>
          </>
        )}
        {rejected && (
          <span className="text-muted-foreground">{heldRuns(t('rejectShownDone', rejected))}</span>
        )}
      </div>

      {data === null ? (
        <p className="text-sm text-muted-foreground">…</p>
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('emptyRecipes')}</p>
      ) : (
        <ul className="space-y-2">
          {data.items.map((d) => (
            <RecipeDraftRow
              key={d.id}
              draft={d}
              onChanged={loadDrafts}
              onOpenRecipe={onOpenRecipe}
            />
          ))}
        </ul>
      )}

      {data && data.total > PAGE_SIZE && (
        <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />
      )}
    </>
  );
}

// ── Shared chrome ───────────────────────────────────────────────────────────
