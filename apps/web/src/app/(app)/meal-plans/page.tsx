// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { Suspense, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { CalendarRange, ChevronRight, UserRound } from 'lucide-react';
import {
  CalendarDay,
  MAX_CALORIE_TARGET,
  MIN_CALORIE_TARGET,
  PLAN_RELAXATIONS,
  RelaxationNeeded,
  UnfilledMeal,
  type AddCustomMealRequest,
  type CalorieCalculation,
  type ChangedPlan,
  type ChangeUndo,
  type DietType,
  type FavoriteSet,
  type GeneratePlanRequest,
  type MealPlan,
  type MealPlanDay,
  type MealPlanPage,
  type MealPlanSummary,
  type PlanRelaxation,
  type Profile,
  type RebalanceResult,
  type SessionUser,
} from '@diet-app/shared';
import { MEAL_SLOTS_BY_COUNT } from '@diet-app/shared/constants';
import { api } from '@/lib/api';
import { ApiClientError, localDate } from '@/lib/http';
import { useErrorText } from '@/lib/use-error-text';
import { offeredBreakfasts, type BreakfastChoice } from '@/lib/breakfasts';
import { pageWithin } from '@/lib/pages';
import { dayAfter, planDates } from '@/lib/plan-dates';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { AiOffNote } from '@/components/ai-off-note';
import { DisclaimerNotice } from '@/components/disclaimer-notice';
import { useEatenPantry } from '@/components/eaten-pantry';
import { EmptyState } from '@/components/empty-state';
import { PageBanner } from '@/components/page-banner';
import { ProfileChips } from '@/components/profile-chips';
import { SupplyNote } from '@/components/supply-note';
import {
  OWN_TARGETS_REFUSED,
  ownTargetsFault,
  ownTargetsOf,
  type OwnTargets,
} from '@/lib/own-targets-form';
import { PlanTargetHeld } from '@/components/plan-target-held';
import { NAMED_DIETS, supplyOf } from '@/lib/catalogue';
import { perKgSplit } from '@/lib/own-split';
import { useConfig } from '@/lib/use-config';
import { IMAGERY } from '@/lib/imagery';
import { PlanCard, planAnchor, type Offered, type SwapAsk, type SwapOffer } from './plan-card';
import { RebalanceToast, toldEffects, type PlanChange, type PlanWord } from './rebalance-toast';
import type { HistoryOf } from './day-history-dialog';
import { rerollBody, type Reroll } from './reroll';
import { AdvancedOptions, buildAdvancedRequest, type AdvancedValue } from './advanced-options';
import { askedOf, repeatsOf, WasteLevelChoice, type WasteLevel } from './less-waste';
import { useFormat } from '@/lib/use-format';
import { useLanding } from '@/lib/use-landing';
import { useShownAfter, WAIT_SAID_AFTER_MS } from '@/lib/use-shown-after';
import { cn } from '@/lib/utils';
import { LoadFailed, ReadsFailed, unread } from '@/components/load-failed';
import { DOT } from '@/lib/figure-line';
import { heldRuns } from '@/lib/held-runs';

/** Fetched once the page is drawn: nobody waits for the calendar to read the page above it. */
const PlanCalendar = dynamic(
  () => import('./plan-calendar').then((calendar) => calendar.PlanCalendar),
  {
    ssr: false,
    loading: () => <Skeleton className="h-96" />,
  },
);

/** The fields of one's own targets, fetched when a plan of the custom diet asks for them: few plans do. */
const loadOwnTargets = () => import('@/components/own-targets-fields');
const OwnTargetsFields = dynamic(() => loadOwnTargets().then((fields) => fields.OwnTargetsFields), {
  ssr: false,
  loading: () => <Skeleton className="h-40" />,
});

/** Fetched when the history of a day is opened: no first visit of the page waits for the window. */
const DayHistoryDialog = dynamic(
  () => import('./day-history-dialog').then((dialog) => dialog.DayHistoryDialog),
  { ssr: false },
);

/** Fetched when somebody corrects the words of a recipe a swap made, with the form that writes them. */
const RecipeTextDialog = dynamic(
  () => import('./recipe-text-dialog').then((dialog) => dialog.RecipeTextDialog),
  { ssr: false },
);

/** How many of the meals that stand in the way of a plan are named one by one. */
const MEALS_NAMED = 6;

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

/** What a generate request sends: the fields with a default may be left out. */
type GenerateBody = Omit<GeneratePlanRequest, 'allowRelaxations'> & {
  allowRelaxations?: PlanRelaxation[];
};

/** What the user can allow so that a refused re-roll goes through, by the code of the refusal. */
const ALLOWS = {
  LOCKED_RECIPE_INELIGIBLE: 'dropIneligibleLocks',
  NOTHING_TO_REGENERATE: 'includePast',
} as const;

/** `more` added to `allowed`, in the order limits give way. */
const withMore = (
  allowed: readonly PlanRelaxation[],
  more: readonly PlanRelaxation[],
): PlanRelaxation[] =>
  PLAN_RELAXATIONS.filter((kind) => allowed.includes(kind) || more.includes(kind));

/** The plans of a page with those under way on `today` first, the rest in the list's order: today's plan is what the page is opened for. */
const underWayFirst = (plans: readonly MealPlanSummary[], today: string): MealPlanSummary[] => {
  const runs = (plan: MealPlanSummary) =>
    plan.startDate <= today && dayAfter(plan.startDate, plan.durationDays - 1) >= today;
  return [...plans.filter(runs), ...plans.filter((plan) => !runs(plan))];
};

function MealPlansContent() {
  const t = useTranslations('mealPlans');
  const tCommon = useTranslations('common');
  const tDiet = useTranslations('enums.dietType');
  const tMeal = useTranslations('enums.mealType');
  const tFallback = useTranslations('aiFallback');
  const tCatalogue = useTranslations('catalogue');
  const tProfile = useTranslations('profile');
  const errorText = useErrorText();
  const fmt = useFormat();
  const qc = useQueryClient();
  const eatenPantry = useEatenPantry();
  const params = useSearchParams();
  const profiles = useQuery({
    queryKey: ['profiles'],
    queryFn: () => api.get<Profile[]>('/profiles'),
  });
  const list = profiles.data ?? [];

  // Active profile: explicit pick → ?profile= deep link → first profile.
  const [picked, setPicked] = useState<string | null>(null);
  const activeId = picked ?? params.get('profile') ?? list[0]?.id ?? null;
  const active = list.find((p) => p.id === activeId) ?? null;

  // A link from elsewhere may name a plan and a day of it (`?plan=&day=`): the page then opens on the plan at that day, as its own calendar would lead there.
  // It may name a meal of the day too (`&meal=`), whose window opens; one opened from another page (`&from=`) goes back to it on closing.
  const [linked] = useState(() => {
    const planId = params.get('plan');
    const date = params.get('day');
    const meal = params.get('meal');
    return planId && date && /^[0-9a-f-]{36}$/i.test(planId) && CalendarDay.safeParse(date).success
      ? {
          planId,
          date,
          ...(meal && /^[0-9a-f-]{36}$/i.test(meal)
            ? { meal, back: ['diary', 'dashboard'].includes(params.get('from') ?? '') }
            : {}),
        }
      : null;
  });

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openPlan, setOpenPlan] = useState<string | null>(linked?.planId ?? null);
  const land = useLanding();
  // The day of a plan that a link or the calendar leads to, until its card has gone there: the plan may still be on its way, and the list still being narrowed to it.
  const [sought, setSought] = useState(linked);
  // Whether the form for a new plan was opened or closed by hand, or a link asked for it (`?new=1`): until then it is open only where the profile has no plan to read.
  const [formAsked, setFormAsked] = useState<boolean | null>(() =>
    params.get('new') === '1' ? true : null,
  );
  // Page-level toggle: applies to every swap / AI-swap on every plan card.
  // Plan generation has its own checkbox inside the new-plan form.
  const [swapWithPantry, setSwapWithPantry] = useState(true);

  // Advanced options. startDate/durationDays are controlled so the per-day
  // override list can react to the plan window; the advanced disclosure is
  // collapsed by default and untouched days fall back to the plan defaults.
  // The user's own day: late in the evening the day in UTC is already another.
  const [startDate, setStartDate] = useState(() => localDate());
  const [durationDays, setDurationDays] = useState(7);
  const [advanced, setAdvanced] = useState<AdvancedValue>({ days: {} });
  const [cookAhead, setCookAhead] = useState(false);
  // Another profile of the account the plan is made together with: each gets a plan, the meals at the times both have shared.
  const [withProfileId, setWithProfileId] = useState('');
  // Of a plan made together: the dishes both eat cooked each portion apart, unless unticked.
  const [cookApart, setCookApart] = useState(true);
  // A plan that wastes less counts the pantry: its box stays ticked while the plan is to waste less, or nothing.
  const [wasteLevel, setWasteLevel] = useState<WasteLevel>('usual');
  const lessWaste = wasteLevel !== 'usual';
  const [withPantry, setWithPantry] = useState(true);
  // What this plan is made for where it differs from the profile: empty means "as the profile has it".
  const [diet, setDiet] = useState<DietType | ''>('');
  const [mealCount, setMealCount] = useState<number | ''>('');
  const [calorieTarget, setCalorieTarget] = useState('');
  const config = useConfig().data;
  const supply = config?.catalogue.supply;

  // Whether the account has a model to ask. Without one, what asks a model
  // stays where it is, disabled, and one line over the plans says why.
  const session = useQuery({
    queryKey: ['session'],
    queryFn: () => api.get<SessionUser>('/users/me'),
  });
  const aiEnabled = session.data?.aiMode && session.data.aiMode !== 'none';
  const aiOffNote = useId();
  const [status, setStatus] = useState<'' | 'active' | 'past' | 'upcoming'>('');
  // The list is narrowed to the plans that hold the day a link named, so that the plan is on the page whatever page of the list it is on.
  const [from, setFrom] = useState(linked?.date ?? '');
  const [to, setTo] = useState(linked?.date ?? '');

  // Which page of the list is shown; a new profile or filter begins at the first.
  const [page, setPage] = useState(1);
  // The list holds each plan as a summary; the plan that is open is read whole.
  const plans = useQuery({
    queryKey: ['meal-plans', activeId, status, from, to, page],
    queryFn: () => {
      const qp = new URLSearchParams({ profileId: activeId!, page: String(page) });
      if (status) qp.set('status', status);
      if (from) qp.set('from', from);
      if (to) qp.set('to', to);
      return api.get<MealPlanPage>(`/meal-plans?${qp}`);
    },
    enabled: Boolean(activeId),
    // The page shown stays while the next of the same profile comes: the button pressed for it keeps the focus.
    placeholderData: (shown, query) => (query?.queryKey[1] === activeId ? shown : undefined),
  });
  const shownPage = pageWithin(page, plans.data?.totalPages ?? page);
  if (!plans.isPlaceholderData && page !== shownPage) setPage(shownPage);
  const formOpen = formAsked ?? (plans.data?.total === 0 && !status && !from && !to);
  // The days the new plan would hold: what is said of them is worked out from them, or asked once the form is open.
  const newDays = durationDays >= 1 && durationDays <= 28 ? planDates(startDate, durationDays) : [];
  const newPlainDays = newDays.filter((day) => advanced.days[day]?.dayKind !== 'skip');
  const cannotPair =
    cookAhead &&
    newDays.length > 0 &&
    (advanced.maxRepeats === 1 ||
      !newPlainDays.some(
        (day, index) => index > 0 && dayAfter(newPlainDays[index - 1]!, 1) === day,
      ));
  const overThem = useQuery({
    queryKey: ['meal-plans', activeId, 'over', newDays[0], newDays.at(-1)],
    queryFn: () =>
      api.get<MealPlanPage>(
        `/meal-plans?${new URLSearchParams({ profileId: activeId!, from: newDays[0]!, to: newDays.at(-1)! })}`,
      ),
    enabled: Boolean(activeId) && formOpen && newDays.length > 0,
  });
  const opened = useQuery({
    queryKey: ['meal-plan', openPlan],
    queryFn: () => api.get<MealPlan>(`/meal-plans/${openPlan}`),
    enabled: Boolean(openPlan),
  });

  const favorites = useQuery({
    queryKey: ['favorites', activeId],
    queryFn: () =>
      api.get<
        {
          sentiment: string;
          recipe: { id: string; title: string; mealTypes: string[]; dietTags: string[] };
        }[]
      >(`/favorites?profileId=${activeId}`),
    enabled: Boolean(activeId),
  });
  // What a profile marked to avoid is marked, and is nothing to put into a plan: the gate would refuse it.
  const liked = (favorites.data ?? []).filter((marked) => marked.sentiment !== 'avoid');

  // What the plan aims at when the form says nothing: the profile's own target.
  const calories = useQuery({
    queryKey: ['calories', activeId],
    queryFn: () => api.get<CalorieCalculation>(`/profiles/${activeId}/calories`),
    enabled: Boolean(activeId),
  });
  const favoriteSets = useQuery({
    queryKey: ['favorite-sets', activeId],
    queryFn: () => api.get<FavoriteSet[]>(`/favorite-sets?profileId=${activeId}`),
    enabled: Boolean(activeId),
  });
  // The diet and the number of meals the plan is made for: the form's, or the profile's.
  const planDiet = diet || active?.dietType || 'balanced';
  // What the breakfasts are held to, until the form says otherwise for this plan: as the profile prefers. Of a plan made
  // together, without meat or fish as either does, for both plans, and sweet as the first does, for its plan alone.
  const partner = list.find((one) => one.id === withProfileId && one.id !== activeId) ?? null;
  const breakfastsOf = `${activeId}:${partner?.id ?? ''}`;
  const [breakfastChange, setBreakfastChange] = useState<{
    of: string;
    change: Partial<BreakfastChoice>;
  } | null>(null);
  const changedHere = breakfastChange?.of === breakfastsOf ? breakfastChange.change : {};
  const breakfasts: BreakfastChoice = {
    meatlessBreakfasts:
      (active?.preferences.meatlessBreakfasts ?? false) ||
      (partner?.preferences.meatlessBreakfasts ?? false),
    sweetBreakfasts: active?.preferences.sweetBreakfasts ?? false,
    ...changedHere,
  };
  // The custom diet for a profile that has no targets of its own yet: the form asks for them, and keeps them in the profile.
  const asksTargets = diet === 'custom' && active !== null && active.customMacroSplit === null;
  // A calorie target of the plan's own, where the field holds one the plan may have: at least what the body may type.
  const leastTarget = calories.data?.leastTypedTarget ?? MIN_CALORIE_TARGET;
  const typedTarget = Number(calorieTarget);
  const planTarget =
    calorieTarget.trim() !== '' &&
    Number.isInteger(typedTarget) &&
    typedTarget >= leastTarget &&
    typedTarget <= MAX_CALORIE_TARGET
      ? typedTarget
      : null;
  // Protein per kilogram the profile keeps, at that target: where it goes past a limit there, the plan holds it, and says so.
  const keptPerKg = !asksTargets && planDiet === 'custom' ? active?.customProteinPerKg : null;
  const heldAtPlan =
    keptPerKg != null && active?.customMacroSplit && planTarget !== null
      ? perKgSplit(keptPerKg, active.customMacroSplit.fat, active.weightKg, planTarget)
      : null;
  const planMeals = mealCount || active?.mealCount || 3;

  const invalidate = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['meal-plans', activeId] }),
      qc.invalidateQueries({ queryKey: ['meal-plan'] }),
    ]);
  // The open plan as the last change left it, once it has been read again: its card then keeps in view what was changed.
  const [edited, setEdited] = useState<MealPlan | null>(null);
  const invalidateEdited = (planId: string) =>
    invalidate().then(() => setEdited(qc.getQueryData<MealPlan>(['meal-plan', planId]) ?? null));
  const fail = (fallback: string) => (e: unknown) => {
    // Another request changed the plan first, so the one on screen is stale.
    if (
      e instanceof ApiClientError &&
      ['PLAN_CHANGED', 'FROZEN_REST_GONE', 'PACK_LEFT_GONE'].includes(e.code)
    )
      void invalidate();
    setError(
      (e instanceof ApiClientError ? (unfilledMeal(e) ?? diaryFull(e)) : null) ??
        errorText(e, fallback),
    );
  };
  // A removal the diary of a day has no room for names that day, so that the entry to remove can be found.
  const diaryFull = (e: ApiClientError): string | null => {
    const date = e.code === 'PLAN_DIARY_FULL' ? e.details?.date : undefined;
    return typeof date === 'string' ? t('deleteDiaryFull', { date: fmt.date(date) }) : null;
  };
  // A plan that could not be made names the meal it had no recipe for, and
  // tells a catalogue without one from a profile that rules out what there is.
  const unfilledMeal = (e: ApiClientError): string | null => {
    const gap = e.code === 'NO_ELIGIBLE_RECIPE' ? UnfilledMeal.safeParse(e.details) : null;
    if (!gap?.success) return null;
    const { slot, dietType, ruledOut, meatless, sweet } = gap.data;
    const named = { meal: tMeal(slot), diet: tDiet(dietType) };
    // A breakfast held to dishes without meat or fish, or to sweet ones: turning that off would help, which the message says.
    if (meatless)
      return t(ruledOut > 0 ? 'noMeatlessLeft' : 'noMeatlessInCatalogue', { diet: named.diet });
    if (sweet) return t(ruledOut > 0 ? 'noSweetLeft' : 'noSweetInCatalogue', { diet: named.diet });
    if (ruledOut > 0) return t('noRecipeLeft', { ...named, count: ruledOut });
    // Fewer meals a day help only with a meal that the shortest day does not have.
    return t('noRecipeInCatalogue', {
      ...named,
      advice: MEAL_SLOTS_BY_COUNT[2]!.includes(slot) ? 'diet' : 'fewer',
    });
  };

  // A plan that could only be filled outside its limits: what stands in the
  // way, and the request that is sent again once the user lets it give way.
  const [inTheWay, setInTheWay] = useState<
    | ({ needed: RelaxationNeeded; allowed: PlanRelaxation[] } & (
        { generate: GenerateBody } | { reroll: Reroll }
      ))
    | null
  >(null);
  const relaxationNeeded = (e: unknown): RelaxationNeeded | null => {
    if (!(e instanceof ApiClientError) || e.code !== 'PLAN_NEEDS_RELAXATION') return null;
    const needed = RelaxationNeeded.safeParse(e.details);
    return needed.success ? needed.data : null;
  };
  const limitNames = (kinds: readonly PlanRelaxation[]) =>
    kinds.map((kind) => t(`limit.${kind}`)).join(', ');

  // The custom diet's targets the form asked for, kept in the profile as its own form keeps them, before a plan is made to them.
  const saveTargets = useMutation({
    mutationFn: (v: { profileId: string; targets: OwnTargets }) =>
      api.patch<Profile>(`/profiles/${v.profileId}`, v.targets),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['profiles'] }),
        qc.invalidateQueries({ queryKey: ['calories', activeId] }),
      ]),
    onError: (e: unknown) => fail(t('errSaveTargets'))(e),
  });
  const generate = useMutation({
    mutationFn: (body: GenerateBody) => api.post<MealPlan>('/meal-plans/generate', body),
    onSuccess: (plan) => {
      // Of a profile no longer the one shown, the plan waits in that one's list: this one's form and plans stay as they are.
      if (plan.profileId !== activeId) return;
      setInTheWay(null);
      setFormAsked(false);
      invalidate();
      setOpenPlan(plan.id);
      // The form folds, and the plan it made is named to a screen reader as its card comes.
      land(planAnchor(plan.id));
    },
    onError: (e: unknown, body: GenerateBody) => {
      // Of a profile no longer the one shown, the refusal is said without the offer, which would stand under another's name.
      const needed = body.profileId === activeId ? relaxationNeeded(e) : null;
      setInTheWay(needed ? { needed, allowed: body.allowRelaxations ?? [], generate: body } : null);
      if (!needed) fail(t('errGenerate'))(e);
    },
  });
  // A plan on its way: said aloud as well, once the wait is long enough to notice.
  const making = generate.isPending || saveTargets.isPending;
  const makingSaid = useShownAfter(making, WAIT_SAID_AFTER_MS);

  // A re-roll that was refused for something the user can allow: a locked
  // recipe that may no longer go into the plan can be dropped, days that have
  // passed can be filled again all the same. The same request is then sent
  // with that allowed.
  const [refused, setRefused] = useState<{
    reroll: Reroll;
    allow: (typeof ALLOWS)[keyof typeof ALLOWS];
  } | null>(null);
  const reroll = (fallback: string) => ({
    mutationFn: (v: Reroll) =>
      api.post<ChangedPlan>(
        v.dayId
          ? `/meal-plans/${v.planId}/days/${v.dayId}/regenerate`
          : `/meal-plans/${v.planId}/regenerate`,
        rerollBody(v),
      ),
    onSuccess: (plan: ChangedPlan, v: Reroll) => {
      setRefused(null);
      setInTheWay(null);
      const date = plan.days.find((day) => day.id === v.dayId)?.date ?? null;
      showChange(v.planId, {
        plan,
        cause: 'reroll',
        date,
        // The meals of the days made again that got their recipe again: nothing else fitted them.
        same: (plan.report?.sameAgain ?? []).filter((one) =>
          date ? one.date === date : (!v.from || one.date >= v.from) && (!v.to || one.date <= v.to),
        ),
      });
    },
    onError: (e: unknown, v: Reroll) => {
      const allow =
        e instanceof ApiClientError && e.code in ALLOWS
          ? ALLOWS[e.code as keyof typeof ALLOWS]
          : null;
      setRefused(allow && !v[allow] ? { reroll: v, allow } : null);
      const needed = relaxationNeeded(e);
      const kept =
        plans.data?.items.find((plan) => plan.id === v.planId)?.options.allowRelaxations ?? [];
      setInTheWay(needed ? { needed, allowed: v.allowRelaxations ?? kept, reroll: v } : null);
      if (!needed) fail(fallback)(e);
    },
  });
  const regenerate = useMutation(reroll(t('errRecalculate')));
  const regenerateDay = useMutation(reroll(t('errChangeDay')));

  // What the last edit came to, surfaced after a swap and after anything that resized a day. It goes with the next change.
  const [rebalanceToast, setRebalanceToast] = useState<PlanWord | null>(null);
  // The day whose history is open ("Historia dnia").
  const [historyFor, setHistoryFor] = useState<HistoryOf | null>(null);
  const historyOf = (planId: string, day: MealPlanDay): HistoryOf => ({
    planId,
    dayId: day.id,
    date: day.date,
    profileId: activeId ?? '',
    resizes: day.resizes,
    from: 'plan',
  });
  // The recipe a swap made whose words are being corrected, and the plan that holds it.
  const [rewording, setRewording] = useState<{ planId: string; recipeId: string } | null>(null);
  const showRebalance = (
    planId: string,
    res: RebalanceResult,
    swapped: string | null = null,
    date: string | null = null,
    reword: string | null = null,
  ) => {
    void invalidateEdited(planId);
    const resized = res.rebalance && res.rebalance.changes.length > 0;
    const about = swapped ?? res.rebalance?.changes[0]?.mealId;
    setRebalanceToast(
      swapped || resized || toldEffects(res.effects) || res.undo
        ? {
            planId,
            revision: res.plan.revision,
            swap: swapped !== null,
            undo: res.undo,
            day:
              res.plan.days.find(
                (day) => day.date === date || day.meals.some((meal) => meal.id === about),
              ) ?? null,
            rebalance: res.rebalance,
            effects: res.effects ?? null,
            reword,
          }
        : null,
    );
  };
  /** After a change that answers with the plan: its card where it did something to the lists or the freezer. */
  const showChange = (planId: string, { plan, cause, date, same = [] }: PlanChange) => {
    void invalidateEdited(planId);
    setRebalanceToast(
      toldEffects(plan.effects) || same.length > 0 || plan.undo
        ? {
            planId,
            revision: plan.revision,
            swap: false,
            undo: plan.undo,
            day: plan.days.find((day) => day.date === date) ?? null,
            rebalance: null,
            effects: plan.effects,
            cause,
            same,
          }
        : null,
    );
  };
  // "Cofnij zmianę": a change its answer names an undo of, taken back whole.
  const undoChange = useMutation({
    mutationFn: (v: { planId: string; undo: ChangeUndo }) =>
      api.post<RebalanceResult>(`/meal-plans/${v.planId}/days/${v.undo.dayId}/undo`, {
        eventId: v.undo.eventId,
      }),
    onSuccess: (_res, v) => {
      setRebalanceToast(null);
      void invalidateEdited(v.planId);
    },
    onError: (e: unknown) => {
      setRebalanceToast(null);
      fail(t('errUndoChange'))(e);
    },
  });
  // "Zablokuj porcję" / "Odblokuj porcję": taking a hold off sizes the day, which the card then says.
  const holdPortion = useMutation({
    mutationFn: (v: { planId: string; mealId: string; held: boolean }) =>
      api.patch<RebalanceResult>(`/meal-plans/${v.planId}/meals/${v.mealId}/hold`, {
        held: v.held,
      }),
    onSuccess: (res, v) => showRebalance(v.planId, res),
    onError: fail(t('errHold')),
  });
  const undoSwap = useMutation({
    mutationFn: (v: { planId: string; revision: number }) =>
      api.post<RebalanceResult>('/meal-plans/swap-meal/undo', v),
    onSuccess: (_res, v) => {
      setRebalanceToast(null);
      void invalidateEdited(v.planId);
    },
    onError: (e: unknown) => {
      setRebalanceToast(null);
      fail(t('errUndoSwap'))(e);
    },
  });

  // A recipe that was offered in the place of a meal, with what the swap
  // would do: nothing is written until the user takes it.
  const [offer, setOffer] = useState<SwapOffer | null>(null);
  // The offer put away last: another recipe asked for from it does not bring it back.
  const putAway = useRef<SwapOffer | null>(null);
  const offerSwap = useMutation({
    mutationFn: (v: SwapAsk & { seen: string[] }) =>
      v.strategy === 'ai'
        ? api.post<Offered>('/meal-plans/ai-swap-meal/preview', {
            planId: v.planId,
            plannedMealId: v.plannedMealId,
            respectInventory: swapWithPantry,
            skip: v.seen,
            ...(v.forAll ? { forAll: true } : {}),
          })
        : api.post<Offered>('/meal-plans/swap-meal/preview', {
            planId: v.planId,
            plannedMealId: v.plannedMealId,
            strategy: v.strategy,
            respectInventory: swapWithPantry,
            allowOffDiet: v.allowOffDiet ?? false,
            ...(v.favoriteRecipeId ? { favoriteRecipeId: v.favoriteRecipeId } : {}),
            skip: v.seen,
            ...(v.forAll ? { forAll: true } : {}),
          }),
    onMutate: () => offer,
    onSuccess: (preview, { seen, ...asked }, from) => {
      // A model was asked: that counts against the allowance whoever picked in the end.
      if (preview.aiMeta) qc.invalidateQueries({ queryKey: ['ai-quota'] });
      if (from && from === putAway.current) return;
      setOffer({ asked, preview, seen: [...seen, preview.recipe.id] });
      if (preview.aiMeta)
        setNotice(preview.aiMeta.fallbackReason ? tFallback(preview.aiMeta.fallbackReason) : null);
    },
    onError: (e: unknown, v, from) => {
      if (from && from === putAway.current) return;
      setOffer(null);
      fail(t(v.strategy === 'ai' ? 'errAiSwap' : 'errSwap'))(e);
    },
  });
  const takeOffer = useMutation({
    mutationFn: ({ asked, preview, together }: SwapOffer & { together: boolean }) =>
      api.post<RebalanceResult>('/meal-plans/swap-meal', {
        planId: asked.planId,
        plannedMealId: asked.plannedMealId,
        recipeId: preview.recipe.id,
        revision: preview.revision,
        // What a model picked is held to what the engine's own pick is.
        strategy: asked.strategy === 'ai' ? 'random' : asked.strategy,
        allowOffDiet: asked.allowOffDiet ?? false,
        ...(together ? { together: true } : {}),
        ...(asked.forAll ? { forAll: true } : {}),
        // The note that came with a model's own pick: the meal then says who chose its recipe.
        ...(preview.pick ? { pick: preview.pick } : {}),
      }),
    onSuccess: (res, { asked }) => {
      setOffer(null);
      showRebalance(asked.planId, res, asked.plannedMealId);
    },
    onError: (e: unknown) => {
      // The offer was for the plan as it was: it does not outlive a refusal.
      setOffer(null);
      fail(t('errSwap'))(e);
    },
  });
  const askFor = (asked: SwapAsk, seen: string[] = []) => {
    setError(null);
    if (asked.strategy === 'ai') setNotice(null);
    // A meal both people share is changed for both unless the user says otherwise in the offer.
    const shared =
      opened.data?.id === asked.planId &&
      opened.data.days.some((day) =>
        day.meals.some((meal) => meal.id === asked.plannedMealId && meal.shared !== null),
      );
    offerSwap.mutate({ forAll: shared, ...asked, seen });
  };

  const addCustomMeal = useMutation({
    mutationFn: (v: { planId: string; date: string; body: AddCustomMealRequest }) =>
      api.post<RebalanceResult>(`/meal-plans/${v.planId}/days/${v.date}/custom-meal`, v.body),
    onSuccess: (res, v) => showRebalance(v.planId, res, null, v.date),
    onError: fail(t('errCustomMeal')),
  });

  const toggleEaten = useMutation({
    mutationFn: (v: { planId: string; mealId: string; eaten: boolean; forAll?: boolean }) =>
      api.patch<RebalanceResult>(`/meal-plans/${v.planId}/meals/${v.mealId}/eaten`, {
        eaten: v.eaten,
        ...(v.forAll ? { forAll: true } : {}),
      }),
    onSuccess: (res, v) => {
      showRebalance(v.planId, res);
      // A meal eaten writes the day (both days, eaten by both), and its reminder still unread is read: the bell says so.
      if (v.eaten) void qc.invalidateQueries({ queryKey: ['notifications-unread'] });
      // On a day no list covers, what was eaten may come off the pantry, or what was taken go back: never by itself.
      // Eaten by both, both portions, worked out together; a mark is taken back for one person at a time.
      eatenPantry.ask(`/meal-plans/${v.planId}/meals/${v.mealId}`, v.eaten ? 'take' : 'give-back', {
        both: v.eaten && v.forAll === true,
      });
    },
    onError: fail(t('errEaten')),
  });

  const removeMeal = useMutation({
    mutationFn: (v: { planId: string; mealId: string; forAll?: boolean }) =>
      api.delete<RebalanceResult>(
        `/meal-plans/${v.planId}/meals/${v.mealId}${v.forAll ? '?forAll=true' : ''}`,
      ),
    onSuccess: (res, v) => showRebalance(v.planId, res),
    onError: fail(t('errRemoveMeal')),
  });

  // How the dishes both people share are cooked, the same in both plans: one meal, or many at once (from today, or
  // on one day).
  const setApart = useMutation({
    mutationFn: (v: { planId: string; apart: boolean; sharedMealId?: string; date?: string }) =>
      api.patch<MealPlan>(
        v.sharedMealId
          ? `/meal-plans/${v.planId}/shared-meals/${v.sharedMealId}`
          : `/meal-plans/${v.planId}/cook-apart`,
        { apart: v.apart, ...(v.date ? { date: v.date } : {}) },
      ),
    onSuccess: (_plan, v) => void invalidateEdited(v.planId),
    onError: fail(t('errCookApart')),
  });

  const keepFrozen = useMutation({
    mutationFn: (v: { planId: string; ingredientId: string; date: string }) =>
      api.post<MealPlan>(`/meal-plans/${v.planId}/frozen`, {
        ingredientId: v.ingredientId,
        date: v.date,
      }),
    onSuccess: (_plan, v) => void invalidateEdited(v.planId),
    onError: fail(t('errKeepFrozen')),
  });

  const keepLeft = useMutation({
    mutationFn: async (v: {
      planId: string;
      packs: readonly { ingredientId: string; date: string }[];
    }) => {
      // Each pack of the food in turn: the plan answers the next as it stands after the one before.
      for (const pack of v.packs)
        await api.post<MealPlan>(`/meal-plans/${v.planId}/left`, {
          ingredientId: pack.ingredientId,
          date: pack.date,
        });
    },
    onSuccess: (_done, v) => void invalidateEdited(v.planId),
    onError: fail(t('errKeepFrozen')),
  });

  const rebalance = useMutation({
    onMutate: () => setError(null),
    mutationFn: (v: {
      planId: string;
      scope: 'day' | 'plan';
      date?: string;
      restore?: { mealId: string; scale: number }[];
    }) =>
      api.post<RebalanceResult>(`/meal-plans/${v.planId}/rebalance`, {
        scope: v.scope,
        ...(v.date ? { date: v.date } : {}),
        ...(v.restore ? { restore: v.restore } : {}),
      }),
    onSuccess: (res, v) => {
      // Undo / rest-of-plan re-runs replace the toast (undo simply clears it).
      if (v.restore) {
        invalidate();
        setRebalanceToast(null);
      } else {
        showRebalance(v.planId, res);
        // A press that changes nothing says so, or it looks as if it had not been heard.
        if (res.rebalance?.changes.length === 0) {
          const left = res.rebalance.unabsorbedKcal;
          setNotice(
            left === 0
              ? t('resizeNothing')
              : t(left > 0 ? 'rebalanceLeftOver' : 'rebalanceLeftUnder', { kcal: Math.abs(left) }),
          );
        }
      }
    },
    onError: fail(t('errRebalance')),
  });

  const remove = useMutation({
    mutationFn: (planId: string) => api.delete<void>(`/meal-plans/${planId}`),
    onSuccess: () => {
      setFormAsked(null);
      return invalidate();
    },
    onError: fail(t('errDelete')),
  });

  const busy =
    regenerate.isPending ||
    regenerateDay.isPending ||
    offerSwap.isPending ||
    takeOffer.isPending ||
    undoSwap.isPending ||
    addCustomMeal.isPending ||
    toggleEaten.isPending ||
    removeMeal.isPending ||
    setApart.isPending ||
    keepFrozen.isPending ||
    keepLeft.isPending ||
    rebalance.isPending ||
    remove.isPending;

  function onGenerate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!activeId) return;
    const f = new FormData(event.currentTarget);
    // The form says under the custom diet's fields what they come to; targets it said are wrong are not sent.
    const fault = asksTargets ? ownTargetsFault(f) : null;
    if (fault) return setError(tProfile(OWN_TARGETS_REFUSED[fault]));
    const dates = planDates(startDate, durationDays);
    setInTheWay(null);
    const together = list.find((one) => one.id === withProfileId && one.id !== activeId);
    const body: GenerateBody = {
      profileId: activeId,
      startDate,
      durationDays,
      // Left out where the form leaves it to the profile: the plan then follows the profile when it is made again.
      ...(diet ? { dietType: diet } : {}),
      ...(mealCount ? { mealCount } : {}),
      ...(calorieTarget.trim() ? { calorieTargetOverride: Number(calorieTarget) } : {}),
      mealPrepFriendly: cookAhead,
      respectExclusions: f.get('respectExclusions') === 'on',
      respectFavorites: f.get('respectFavorites') === 'on',
      respectInventory: withPantry || lessWaste,
      ...askedOf(wasteLevel),
      ...buildAdvancedRequest(advanced, dates, favoriteSets.data ?? [], planMeals),
      ...offeredBreakfasts(breakfasts, planDiet, config?.plans),
      cookApart,
      // A joint plan is made without settings of its days.
      ...(together ? { withProfileId: together.id, dayOverrides: undefined } : {}),
    };
    if (!asksTargets) return generate.mutate(body);
    saveTargets.mutate(
      { profileId: activeId, targets: ownTargetsOf(f) },
      { onSuccess: () => generate.mutate(body) },
    );
  }

  const startDateField = useRef<HTMLInputElement>(null);

  if (profiles.isLoading) return <Skeleton className="h-40" />;
  if (unread(profiles))
    return <LoadFailed error={profiles.error} onRetry={() => void profiles.refetch()} />;

  if (list.length === 0) {
    return (
      <div className="mt-16">
        <EmptyState
          icon={UserRound}
          image={IMAGERY.emptyMealPlans}
          title={t('noProfile')}
          description={t('noProfileBody')}
          cta={
            <Link href="/profile" className={buttonVariants({ size: 'md' })}>
              {t('noProfileCta')}
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-8" data-wide>
      <PageBanner image={IMAGERY.mealPlans} title={t('title')} subtitle={t('subhead')} />
      <ReadsFailed reads={[profiles, plans]} />
      <p className="-mt-4 text-sm text-muted-foreground">
        {t.rich('splitLink', {
          link: (chunks) => (
            <Link href="/split" className="font-medium text-primary hover:underline">
              {chunks}
            </Link>
          ),
        })}
      </p>

      <ProfileChips
        profiles={list}
        active={activeId}
        onPick={(id) => {
          setPicked(id);
          setPage(1);
          setOpenPlan(null);
          setError(null);
          setRefused(null);
          setInTheWay(null);
          setFormAsked(null);
          // Another profile has its own diet, meals and sets: what was chosen for this one does not carry over.
          setDiet('');
          setMealCount('');
          setCalorieTarget('');
          setAdvanced({ days: {} });
        }}
      />

      <Card>
        <CardHeader className="p-0">
          <CardTitle>
            <button
              type="button"
              aria-expanded={formOpen}
              onClick={() => setFormAsked(!formOpen)}
              className={cn('flex w-full items-center gap-2 p-5 text-left', formOpen && 'pb-3')}
            >
              <ChevronRight
                size={16}
                aria-hidden
                className={cn('shrink-0 text-muted-foreground', formOpen && 'rotate-90')}
              />
              {active ? t('generateFor', { name: fmt.text(active.name) }) : t('generate')}
            </button>
          </CardTitle>
        </CardHeader>
        {/* Hidden, not taken away: what was typed is there when it is opened again. */}
        <CardContent hidden={!formOpen}>
          <form onSubmit={onGenerate} className="max-w-2xl space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label={t('startDate')}>
                <Input
                  ref={startDateField}
                  name="startDate"
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </Field>
              <Field label={t('durationDays')}>
                <Input
                  name="durationDays"
                  type="number"
                  required
                  min={1}
                  max={28}
                  value={durationDays}
                  onChange={(e) => setDurationDays(Number(e.target.value))}
                />
              </Field>
              {/* What the box does is said beside it, and read out with it: its name stays short. */}
              <div className="self-end pb-1 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    name="mealPrepFriendly"
                    type="checkbox"
                    className="h-4 w-4"
                    aria-describedby="meal-prep-hint"
                    checked={cookAhead}
                    onChange={(e) => setCookAhead(e.target.checked)}
                  />
                  {t('mealPrepFriendly')}
                </label>
                <p id="meal-prep-hint" className="mt-1 text-xs text-muted-foreground">
                  {t('mealPrepFriendlyHint')}
                </p>
              </div>
            </div>
            {list.length > 1 && (
              <div className="space-y-1">
                <Field label={t('jointPlanWith')}>
                  <select
                    className={cn(selectClass, 'block sm:w-64')}
                    value={withProfileId}
                    onChange={(e) => setWithProfileId(e.target.value)}
                  >
                    <option value="">{t('jointPlanNone')}</option>
                    {list
                      .filter((one) => one.id !== activeId)
                      .map((one) => (
                        <option key={one.id} value={one.id}>
                          {fmt.text(one.name)}
                        </option>
                      ))}
                  </select>
                </Field>
                <p className="text-xs text-muted-foreground">{t('jointPlanHint')}</p>
                {withProfileId !== '' && withProfileId !== activeId && (
                  <div>
                    <label className="flex min-h-8 items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        checked={cookApart}
                        aria-describedby="cook-apart-hint"
                        onChange={(e) => setCookApart(e.target.checked)}
                      />
                      {t('jointCookApart')}
                    </label>
                    <p id="cook-apart-hint" className="text-xs text-muted-foreground">
                      {t('jointCookApartHint')}
                    </p>
                  </div>
                )}
              </div>
            )}
            {cannotPair && <p className="text-xs text-warning">{t('prepCannotPair')}</p>}
            {(overThem.data?.total ?? 0) > 0 && (
              <p className="text-xs text-warning">{t('overlapNote')}</p>
            )}
            {active && (
              <div className="space-y-1">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <Field label={t('diet')}>
                    <select
                      className={selectClass}
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as DietType | '')}
                    >
                      <option value="">
                        {t('asInProfile', { value: tDiet(active.dietType) })}
                      </option>
                      {NAMED_DIETS.map((offered) => {
                        const level = supplyOf(supply, offered, planMeals)?.level;
                        return (
                          <option key={offered} value={offered}>
                            {level === 'none'
                              ? tCatalogue('dietNone', { diet: tDiet(offered) })
                              : level === 'thin'
                                ? tCatalogue('dietThin', { diet: tDiet(offered) })
                                : tDiet(offered)}
                          </option>
                        );
                      })}
                      {/* The custom diet is named by the targets the profile keeps for it; without them the form asks for them. */}
                      <option value="custom">
                        {active.customMacroSplit === null
                          ? tDiet('custom')
                          : active.customProteinPerKg !== null
                            ? t('dietCustomPerKg', {
                                perKg: active.customProteinPerKg,
                                fat: active.customMacroSplit.fat,
                              })
                            : t('dietCustom', active.customMacroSplit)}
                      </option>
                    </select>
                  </Field>
                  <Field label={t('mealsPerDay')}>
                    <select
                      className={selectClass}
                      value={mealCount}
                      onChange={(e) => setMealCount(e.target.value ? Number(e.target.value) : '')}
                    >
                      <option value="">{t('asInProfile', { value: active.mealCount })}</option>
                      {[2, 3, 4, 5].map((count) => (
                        <option key={count} value={count}>
                          {count}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={t('calorieTarget')} optional>
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={leastTarget}
                      max={MAX_CALORIE_TARGET}
                      step={1}
                      value={calorieTarget}
                      placeholder={calories.data ? String(calories.data.dailyTarget) : undefined}
                      onChange={(e) => setCalorieTarget(e.target.value)}
                    />
                  </Field>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t(asksTargets ? 'planChoicesHintOwnTargets' : 'planChoicesHint')}
                  {calories.data && (
                    <> {heldRuns(t('calorieTargetHint', { kcal: calories.data.dailyTarget }))}</>
                  )}
                </p>
                {heldAtPlan?.held && keptPerKg != null && planTarget !== null && (
                  <PlanTargetHeld kcal={planTarget} perKg={keptPerKg} at={heldAtPlan} />
                )}
              </div>
            )}
            {active && asksTargets && (
              // The targets are the profile's, so they are worked out at the profile's own target, as its form works them out.
              <OwnTargetsFields
                key={active.id}
                split={null}
                target={calories.data?.dailyTarget ?? null}
                weightKg={active.weightKg}
                note={t('ownTargetsSaved')}
                planTarget={planTarget}
                className=""
              />
            )}
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">{t('applyPrefs')}</legend>
              <p className="mb-1 text-xs text-muted-foreground">{t('applyPrefsHint')}</p>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="respectExclusions"
                  defaultChecked
                  className="h-4 w-4"
                />
                {t('honourAvoid')}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="respectFavorites" defaultChecked className="h-4 w-4" />
                {t('preferFavorites')}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={withPantry || lessWaste}
                  disabled={lessWaste}
                  onChange={(e) => setWithPantry(e.target.checked)}
                />
                {t('preferInventory')}
              </label>
            </fieldset>
            <WasteLevelChoice
              diet={planDiet}
              level={wasteLevel}
              onChange={setWasteLevel}
              repeats={repeatsOf(active)}
            />
            <AdvancedOptions
              dates={planDates(startDate, durationDays)}
              defaultMealCount={planMeals}
              favorites={liked.map((f) => f.recipe)}
              sets={favoriteSets.data ?? []}
              reads={[favorites, favoriteSets]}
              defaultMaxRepeats={config?.plans.maxRepeatsPerRecipe ?? null}
              value={advanced}
              onChange={setAdvanced}
              withoutDays={withProfileId !== '' && withProfileId !== activeId}
              leastTarget={leastTarget}
              week={active?.weekKinds ?? null}
              breakfasts={{
                diet: planDiet,
                value: breakfasts,
                joint: partner && {
                  name: active?.name ?? '',
                  other: partner.name,
                  otherSweet: partner.preferences.sweetBreakfasts,
                },
                onChange: (change) =>
                  setBreakfastChange({ of: breakfastsOf, change: { ...changedHere, ...change } }),
              }}
            />
            {active && <SupplyNote diet={planDiet} mealCount={planMeals} />}
            <Button type="submit" disabled={making}>
              {making ? t('generating') : t('generateButton')}
            </Button>
            <p aria-live="polite" className="sr-only">
              {makingSaid ? t('generating') : ''}
            </p>
          </form>
        </CardContent>
      </Card>

      <DisclaimerNotice bodyKey={aiEnabled ? 'aiPlans' : 'enginePlans'} folded />

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-lg font-semibold tracking-tight">
            {active ? t('plansFor', { name: fmt.text(active.name) }) : t('plans')}
          </h2>
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-wrap gap-1">
              {(['', 'active', 'upcoming', 'past'] as const).map((s) => {
                const labelKey =
                  s === ''
                    ? 'statusAll'
                    : s === 'active'
                      ? 'statusActive'
                      : s === 'upcoming'
                        ? 'statusUpcoming'
                        : 'statusPast';
                return (
                  <Button
                    key={s || 'all'}
                    size="sm"
                    variant={status === s ? 'primary' : 'outline'}
                    onClick={() => {
                      setStatus(s);
                      setPage(1);
                    }}
                  >
                    {t(labelKey)}
                  </Button>
                );
              })}
            </div>
            <Field label={t('from')}>
              <Input
                type="date"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setPage(1);
                }}
              />
            </Field>
            <Field label={t('to')}>
              <Input
                type="date"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setPage(1);
                }}
              />
            </Field>
            {(from || to || status) && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setStatus('');
                  setFrom('');
                  setTo('');
                  setPage(1);
                }}
              >
                {tCommon('clear')}
              </Button>
            )}
          </div>
        </div>
        <label
          className="flex items-center gap-2 text-xs text-muted-foreground"
          title={t('swapWithPantryTooltip')}
        >
          <input
            type="checkbox"
            className="h-3.5 w-3.5"
            checked={swapWithPantry}
            onChange={(e) => setSwapWithPantry(e.target.checked)}
          />
          {t('swapWithPantry')}
        </label>
        {session.data && !aiEnabled && <AiOffNote id={aiOffNote} />}
        {plans.isLoading ? (
          <Skeleton className="h-24" />
        ) : unread(plans) ? (
          <LoadFailed error={plans.error} onRetry={() => void plans.refetch()} />
        ) : (plans.data?.items ?? []).length === 0 ? (
          <EmptyState
            icon={CalendarRange}
            image={IMAGERY.emptyMealPlans}
            title={t('noPlansTitle')}
            description={t('noPlans')}
          />
        ) : (
          underWayFirst(plans.data?.items ?? [], localDate()).map((plan) => (
            <PlanCard
              key={plan.id}
              summary={plan}
              plan={openPlan === plan.id ? opened.data : undefined}
              unanswered={openPlan === plan.id && unread(opened) ? opened : undefined}
              open={openPlan === plan.id}
              sought={sought?.planId === plan.id ? sought : null}
              onFound={() => setSought(null)}
              edited={edited}
              busy={busy}
              dietLabel={tDiet(plan.dietType)}
              profileDiet={active?.dietType ?? plan.dietType}
              profileRepeats={repeatsOf(active)}
              onToggle={() => setOpenPlan(openPlan === plan.id ? null : plan.id)}
              onReroll={(asked) => {
                setError(null);
                (asked.dayId ? regenerateDay : regenerate).mutate({ planId: plan.id, ...asked });
              }}
              limitNames={limitNames}
              onDelete={() => {
                setError(null);
                // A plan made together with another leaves that one a plan of its own.
                const confirm = plan.joint
                  ? `${t('deleteConfirm')} ${t('deleteJointNote', { name: plan.joint.profileName })}`
                  : t('deleteConfirm');
                if (window.confirm(confirm)) {
                  remove.mutate(plan.id);
                }
              }}
              onSwapMeal={(plannedMealId) =>
                askFor({ planId: plan.id, plannedMealId, strategy: 'random' })
              }
              onSwapByFavorites={(plannedMealId) =>
                askFor({ planId: plan.id, plannedMealId, strategy: 'favorite_ingredients' })
              }
              onSwapToFavorite={(plannedMealId, favoriteRecipeId, allowOffDiet) =>
                askFor({
                  planId: plan.id,
                  plannedMealId,
                  strategy: 'favorite',
                  favoriteRecipeId,
                  allowOffDiet,
                })
              }
              onAiSwapMeal={
                aiEnabled
                  ? (plannedMealId) => askFor({ planId: plan.id, plannedMealId, strategy: 'ai' })
                  : undefined
              }
              aiOffNote={aiOffNote}
              offer={offer?.asked.planId === plan.id ? offer : null}
              pending={
                offerSwap.isPending && offerSwap.variables?.planId === plan.id
                  ? { mealId: offerSwap.variables.plannedMealId, kind: 'offer' }
                  : takeOffer.isPending && takeOffer.variables?.asked.planId === plan.id
                    ? { mealId: takeOffer.variables.asked.plannedMealId, kind: 'take' }
                    : null
              }
              onTakeOffer={(together) => offer && takeOffer.mutate({ ...offer, together })}
              onAnotherOffer={() => offer && askFor(offer.asked, offer.seen)}
              onCancelOffer={() => {
                putAway.current = offer;
                setOffer(null);
                // Another on its way is not waited for.
                offerSwap.reset();
              }}
              onToggleEaten={(mealId, eaten, forAll) => {
                setError(null);
                toggleEaten.mutate({ planId: plan.id, mealId, eaten, forAll });
              }}
              onIngredientSwapped={(res, plannedMealId) => {
                // A recipe whose text no model worded holds the catalogue's name as it is: its words can be corrected.
                const worded = res.aiMeta !== null && res.aiMeta.fallbackReason === null;
                const made = res.plan.days
                  .flatMap((day) => day.meals)
                  .find((meal) => meal.id === plannedMealId)?.recipe?.id;
                showRebalance(plan.id, res, plannedMealId, null, worded ? null : (made ?? null));
                // Set only when a rewording by a model was asked for: say so
                // when the plain replacement stands instead.
                if (res.aiMeta)
                  setNotice(
                    res.aiMeta.fallbackReason ? tFallback(res.aiMeta.fallbackReason) : null,
                  );
              }}
              onAddCustomMeal={(date, body) => {
                setError(null);
                addCustomMeal.mutate({ planId: plan.id, date, body });
              }}
              onRemoveMeal={(mealId, forAll) => {
                setError(null);
                removeMeal.mutate({ planId: plan.id, mealId, forAll });
              }}
              onHoldPortion={(mealId, held) => {
                setError(null);
                holdPortion.mutate({ planId: plan.id, mealId, held });
              }}
              onOfferFor={(forAll) => offer && askFor({ ...offer.asked, forAll })}
              onSetApart={(sharedMealId, apart) => {
                setError(null);
                setApart.mutate({ planId: plan.id, sharedMealId, apart });
              }}
              onSetCookApart={(apart, date) => {
                setError(null);
                setApart.mutate({ planId: plan.id, apart, date });
              }}
              onKeepFrozen={(ingredientId, date) => {
                setError(null);
                keepFrozen.mutate({ planId: plan.id, ingredientId, date });
              }}
              onKeepLeft={(packs) => {
                setError(null);
                keepLeft.mutate({ planId: plan.id, packs });
              }}
              profileName={fmt.text(active?.name ?? '')}
              onSpread={(date) => {
                setError(null);
                setNotice(null);
                rebalance.mutate({ planId: plan.id, scope: 'plan', date });
              }}
              onResizeDay={(date) => {
                setError(null);
                setNotice(null);
                rebalance.mutate({ planId: plan.id, scope: 'day', date });
              }}
              onHistory={(day) => setHistoryFor(historyOf(plan.id, day))}
              onSwapped={(res, plannedMealId) => showRebalance(plan.id, res, plannedMealId)}
              onChanged={(change) => {
                if (change) return showChange(plan.id, change);
                setRebalanceToast(null);
                void invalidateEdited(plan.id);
              }}
              onLeftover={(res, notice, to) => {
                setError(null);
                showRebalance(plan.id, res);
                setNotice(notice);
                // The day the leftover went to is shown, of this plan or of the next where the list holds it.
                if (to && plans.data?.items.some((one) => one.id === to.planId)) {
                  setOpenPlan(to.planId);
                  setSought(to);
                }
              }}
              favorites={liked}
              favoritesUnanswered={unread(favorites) ? favorites : undefined}
              tMeal={tMeal}
            />
          ))
        )}
        {(plans.data?.totalPages ?? 0) > 1 && (
          <nav aria-label={t('pages')} className="flex items-center gap-3 text-sm">
            <Button
              type="button"
              variant="outline"
              size="sm"
              unavailable={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              {t('pageNewer')}
            </Button>
            <span className="text-muted-foreground">
              {t('pageOf', { page, pages: plans.data!.totalPages })}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              unavailable={page >= plans.data!.totalPages}
              onClick={() => setPage(page + 1)}
            >
              {t('pageOlder')}
            </Button>
          </nav>
        )}
      </section>

      {activeId && (
        <Card>
          <CardHeader>
            <CardTitle>{t('calendar.title')}</CardTitle>
            <p className="text-sm text-muted-foreground">{t('calendar.lead')}</p>
          </CardHeader>
          <CardContent>
            <PlanCalendar
              key={activeId}
              profileId={activeId}
              today={localDate()}
              onOpen={(planId, date) => {
                // The list is narrowed to the plans that hold the day, so that the plan is on the page whatever page of the list it was on.
                setStatus('');
                setFrom(date);
                setTo(date);
                setPage(1);
                setOpenPlan(planId);
                setSought({ planId, date });
              }}
              onStart={(date) => {
                // A day without a plan is where the next one can begin: the form above takes it.
                setStartDate(date);
                flushSync(() => setFormAsked(true));
                startDateField.current?.scrollIntoView({ block: 'center' });
                startDateField.current?.focus({ preventScroll: true });
              }}
            />
          </CardContent>
        </Card>
      )}

      {(error || refused || inTheWay || notice) && (
        // Over the foot of the screen, and over the bar of an address not confirmed where one stands there: what an action
        // came to is seen from wherever it was pressed, and nothing has to move to make room for it.
        <div className="fixed inset-x-4 bottom-[calc(1rem+var(--bottom-bar,0px))] z-40 mx-auto max-h-[50dvh] max-w-xl space-y-2 overflow-y-auto rounded-lg border border-border bg-background p-3 shadow-lg print:hidden">
          {error && (
            <div className="flex items-start justify-between gap-2">
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setError(null);
                  setRefused(null);
                }}
              >
                {tCommon('close')}
              </Button>
            </div>
          )}
          {refused && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setError(null);
                (refused.reroll.dayId ? regenerateDay : regenerate).mutate({
                  ...refused.reroll,
                  [refused.allow]: true,
                });
              }}
            >
              {t(refused.allow === 'includePast' ? 'includePastAndRetry' : 'dropLockAndRetry')}
            </Button>
          )}
          {inTheWay && (
            <div
              className="space-y-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning"
              role="alert"
            >
              <p>
                {heldRuns(
                  t('limitsInTheWay', {
                    count: inTheWay.needed.meals.length,
                    limits: limitNames(inTheWay.needed.needs),
                  }),
                )}
              </p>
              <ul className="list-disc pl-5 text-xs">
                {inTheWay.needed.meals.slice(0, MEALS_NAMED).map((meal) => (
                  <li key={`${meal.date} ${meal.slot}`}>
                    {fmt.day(meal.date)}
                    {DOT}
                    {tMeal(meal.slot)}: {limitNames(meal.gaveWay)}
                  </li>
                ))}
                {inTheWay.needed.meals.length > MEALS_NAMED && (
                  <li>
                    {heldRuns(
                      t('limitsInTheWayMore', {
                        count: inTheWay.needed.meals.length - MEALS_NAMED,
                      }),
                    )}
                  </li>
                )}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || generate.isPending}
                  onClick={() => {
                    const allowRelaxations = withMore(inTheWay.allowed, inTheWay.needed.needs);
                    setError(null);
                    if ('generate' in inTheWay) {
                      // The form says from here on what the plan was let do.
                      setAdvanced((value) => ({ ...value, mayGiveWay: allowRelaxations }));
                      generate.mutate({ ...inTheWay.generate, allowRelaxations });
                    } else {
                      (inTheWay.reroll.dayId ? regenerateDay : regenerate).mutate({
                        ...inTheWay.reroll,
                        allowRelaxations,
                      });
                    }
                  }}
                >
                  {t('letGiveWay', { count: inTheWay.needed.needs.length })}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setInTheWay(null)}>
                  {tCommon('cancel')}
                </Button>
              </div>
            </div>
          )}
          {notice && (
            <div className="flex items-start justify-between gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2">
              <p className="text-sm text-warning" role="status">
                {notice}
              </p>
              <Button type="button" size="sm" variant="ghost" onClick={() => setNotice(null)}>
                {tCommon('close')}
              </Button>
            </div>
          )}
        </div>
      )}

      {rebalanceToast && (
        <RebalanceToast
          key={rebalanceToast.revision}
          word={rebalanceToast}
          busy={rebalance.isPending || undoSwap.isPending || undoChange.isPending}
          onUndo={() =>
            rebalance.mutate({
              planId: rebalanceToast.planId,
              scope: 'day',
              restore: (rebalanceToast.rebalance?.changes ?? []).map((c) => ({
                mealId: c.mealId,
                scale: c.before,
              })),
            })
          }
          onUndoSwap={() =>
            undoSwap.mutate({
              planId: rebalanceToast.planId,
              revision: rebalanceToast.revision,
            })
          }
          onUndoChange={(undo) => undoChange.mutate({ planId: rebalanceToast.planId, undo })}
          onRebalanceRest={() => rebalance.mutate({ planId: rebalanceToast.planId, scope: 'plan' })}
          onReword={(recipeId) => {
            setRewording({ planId: rebalanceToast.planId, recipeId });
            setRebalanceToast(null);
          }}
          onHistory={() =>
            rebalanceToast.day &&
            setHistoryFor(historyOf(rebalanceToast.planId, rebalanceToast.day))
          }
          showDay={(date) => {
            setOpenPlan(rebalanceToast.planId);
            setSought({ planId: rebalanceToast.planId, date });
          }}
          onDismiss={() => setRebalanceToast(null)}
        />
      )}
      {historyFor && (
        <DayHistoryDialog
          of={historyFor}
          today={localDate()}
          onChanged={(planId) => {
            setRebalanceToast(null);
            void invalidateEdited(planId);
          }}
          onClose={() => setHistoryFor(null)}
        />
      )}
      {rewording && (
        <RecipeTextDialog
          recipeId={rewording.recipeId}
          onClose={() => setRewording(null)}
          onSaved={() => {
            void invalidateEdited(rewording.planId);
            setRewording(null);
          }}
        />
      )}
      {eatenPantry.dialog}
    </div>
  );
}

export default function MealPlansPage() {
  return (
    <Suspense fallback={<Skeleton className="h-40" />}>
      <MealPlansContent />
    </Suspense>
  );
}
