// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useId, useState } from 'react';
import {
  DEFAULT_PROFILES_PER_ACCOUNT,
  DEFAULT_WATER_TARGET_ML,
  DIARY_REMINDER_DEFAULT_HOUR,
  DIARY_REMINDER_FROM_HOUR,
  DIARY_REMINDER_TO_HOUR,
  MAX_WATER_TARGET_ML,
  MIN_WATER_TARGET_ML,
  NO_LABEL_LIMITS,
  type Profile,
  type ProfileInput,
  type ProfilePreferencesPatch,
  type WeeklyLossTarget,
  type WeightReminderCadence,
} from '@diet-app/shared';
import { CUISINES } from '@diet-app/shared/constants';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { figuresOf, riskOf } from '@/lib/typed-figures';
import { goalAdvice } from '@/lib/goal-pace';
import { localDate } from '@/lib/http';
import { useProfileForm } from '@/lib/use-profile-form';
import { useConfig } from '@/lib/use-config';
import { useErrorText } from '@/lib/use-error-text';
import { useLanding } from '@/lib/use-landing';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AllergenPicker } from '@/components/allergen-picker';
import { BreakfastChoices } from '@/components/breakfast-choices';
import { IngredientPicker } from '@/components/ingredient-picker';
import { Field, Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { CaloriePreviewPanel, useCaloriePreview } from '@/components/calorie-preview';
import { GoalAdviceNote } from '@/components/goal-advice';
import {
  BodyFields,
  DietFields,
  OwnTargetField,
  PaceChoice,
  paceDecidedBy,
  RiskNote,
  UseChoice,
} from '@/components/profile-fields';
import { WeekKindsField, weekKindsIn } from '@/components/week-kinds-field';
import {
  OWN_TARGETS_REFUSED,
  gramsIn,
  gramsRefusalOf,
  kindsIn,
  ownTargetsProblem,
  proteinPerKgIn,
  splitIn,
} from '@/lib/own-targets-form';
import { LoadFailed } from '@/components/load-failed';
import { OutcomeTitle } from '@/components/outcome-title';
import { useFormat } from '@/lib/use-format';
import { boundsIn, shownToOne, shownWeight, useWeightUnit, weightIn } from '@/lib/weight-unit';
import { LABEL_LIMIT_PARTS, useAutosave } from './autosave';
import { KindLimitFields, kindLimitsIn } from './kind-limit-fields';
import { LabelLimitFields, labelLimitsIn } from './label-limit-fields';
import { PageBanner } from '@/components/page-banner';
import { KeptCorrection } from '@/components/expenditure-card';
import { IMAGERY } from '@/lib/imagery';
import { heldRuns } from '@/lib/held-runs';
import { Tick } from '@/components/ui/tick';

/** Fetched for an account that has no profile yet: nobody else is shown the steps. */
const FirstProfile = dynamic(() => import('./first-profile').then((steps) => steps.FirstProfile), {
  ssr: false,
  loading: () => <Skeleton className="h-96" />,
});

/** A part of the profile form, under a heading of its own. */
function FormSection({
  title,
  hidden = false,
  leftOut = false,
  children,
}: {
  title: string;
  /** Out of sight, its fields still in the form with what they hold. */
  hidden?: boolean;
  /** Not in the form at all: what was typed in it goes, and a number typed wrong there holds nothing back. */
  leftOut?: boolean;
  children: React.ReactNode;
}) {
  const id = useId();
  if (leftOut) return null;
  return (
    <section
      aria-labelledby={id}
      className={cn(
        'space-y-3 border-t border-border/60 pt-5 first:border-t-0 first:pt-0',
        hidden && 'hidden',
      )}
    >
      <h3 id={id} className="text-base font-semibold">
        {title}
      </h3>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

/** The hours of the evening the diary's reminder may come at, the first first. */
const DIARY_REMINDER_HOURS = Array.from(
  { length: DIARY_REMINDER_TO_HOUR - DIARY_REMINDER_FROM_HOUR + 1 },
  (_, index) => DIARY_REMINDER_FROM_HOUR + index,
);

/** Where the focus goes once a form of the page closes: what adds a profile, a profile's name on its card, what changes it. */
const ADD_PROFILE = 'add-profile';
const nameOf = (id: string): string => `profile-${id}`;
const editOf = (id: string): string => `edit-profile-${id}`;

/** Profile manager — create, edit and delete the account's profiles. */
export default function ProfilePage() {
  const t = useTranslations('profile');
  const tCommon = useTranslations('common');
  const tDiet = useTranslations('enums.dietType');
  const tCuisine = useTranslations('enums.cuisine');
  const tWizard = useTranslations('profile.wizard');
  const tMeatless = useTranslations('meatlessBreakfasts');
  const tSweet = useTranslations('sweetBreakfasts');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const profiles = useQuery({
    queryKey: ['profiles'],
    queryFn: () => api.get<Profile[]>('/profiles'),
  });
  // What went wrong: with the new profile of the form open, said in it; with anything else, a preference, a profile that
  // could not be deleted or one whose form is put away, over the profiles.
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // null = the form creates a new profile; a Profile = the form edits it.
  const [editing, setEditing] = useState<Profile | null>(null);
  // Weights are shown and typed in the unit of the account; the API keeps kilograms.
  const unit = useWeightUnit();
  // What the form holds, as it was last typed: the figures a calorie target is
  // worked out from, and why losing weight is a risk for the body they
  // describe, when a loss is asked for. Until something is typed, both are the
  // profile's own.
  const formKey = editing?.id ?? 'new';
  // Whether the form's profile tracks water, as ticked in the form open, else as the profile has it.
  const [trackingOf, setTrackingOf] = useState<{ form: string; on: boolean } | null>(null);
  const tracking = trackingOf?.form === formKey ? trackingOf.on : (editing?.waterTracking ?? true);
  // The diary alone puts the planner's fields out of sight, in the form, where they keep what they hold.
  const [diaryOf, setDiaryOf] = useState<{ form: string; on: boolean } | null>(null);
  const diaryOnly = diaryOf?.form === formKey ? diaryOf.on : (editing?.diaryOnly ?? false);
  const { form, typed, onChange } = useProfileForm(formKey, unit, editing?.weightKg ?? null);
  const risk = typed
    ? typed.reasons
    : editing
      ? riskOf({ ...editing, gramsStand: editing.macroGrams !== null })
      : [];
  // A profile being changed keeps the correction it accepted from its real expenditure: the figures say the target with it.
  const kept = editing?.expenditureCorrectionKcal ?? 0;
  const shown = useCaloriePreview(
    typed
      ? typed.figures && { ...typed.figures, expenditureCorrection: kept }
      : editing
        ? figuresOf(editing)
        : null,
  );
  // What sets the calorie target in the pace's place, if anything does.
  const decidedBy = paceDecidedBy(
    shown.preview?.calculation,
    (typed ? typed.figures?.manualCalorieTarget : editing?.manualCalorieTarget) != null,
  );
  // What the day of the target weight asks of the pace, as the form holds them.
  const goal = typed
    ? typed.goal
    : { targetKg: editing?.targetWeightKg ?? null, by: editing?.targetWeightBy ?? null };
  const advice = goalAdvice({
    weightKg: typed ? (typed.figures?.weightKg ?? null) : (editing?.weightKg ?? null),
    ...goal,
    today: localDate(),
    paces: shown.preview?.paces,
    paceSets: decidedBy === null,
    // As the choice of the pace begins: the profile's, or half a kilogram for a new one.
    chosen: typed
      ? (typed.figures?.weeklyLossTarget ?? null)
      : editing
        ? editing.weeklyLossTarget
        : '0.5',
  });
  // The pace the advice names, chosen as a click on it would: a form that keeps each change keeps it.
  const choosePace = (pace: WeeklyLossTarget) => {
    const choice = form.current?.querySelector<HTMLInputElement>(
      `input[name="weeklyLossTarget"][value="${pace}"]`,
    );
    choice?.click();
    choice?.focus({ preventScroll: true });
  };
  // The profile the steps of a first profile have just made: the page says what comes next.
  const [made, setMade] = useState<Profile | null>(null);
  // Creation is opt-in: the form stays hidden until the user clicks "Add". Each opening is one of its own.
  const [creating, setCreating] = useState<object | null>(null);
  const land = useLanding();

  const list = profiles.data ?? [];
  const fmt = useFormat();
  const weightBounds = boundsIn(unit);
  // A profile being changed keeps each change as it is made; the form shows the profile as each change left it, and
  // an answer that comes once another profile's form is open leaves that form as it is.
  const showKept = useCallback(
    (kept: Profile) => setEditing((now) => (now?.id === kept.id ? kept : now)),
    [],
  );
  const autosave = useAutosave(editing, unit, form, showKept);
  const errorOf = editing ? autosave.errorOf : undefined;
  // How many profiles an account may hold is the instance's to say.
  const maxProfiles = useConfig().data?.accounts.maxProfiles ?? DEFAULT_PROFILES_PER_ACCOUNT;
  const atLimit = list.length >= maxProfiles;

  /** Profile data feeds the calorie engine — refresh everything derived from it. */
  function recalculate() {
    qc.invalidateQueries({ queryKey: ['profiles'] });
    qc.invalidateQueries({ queryKey: ['calories'] });
  }

  // A new profile is made at once, from the whole form; one being changed keeps each change as it is made.
  const save = useMutation({
    mutationFn: (input: ProfileInput) => api.post<Profile>('/profiles', input),
    onMutate: () => {
      setFailed(null);
      return creating;
    },
    onSuccess: (added, _input, form) => {
      recalculate();
      // Another form opened meanwhile stays, with what is typed in it.
      if (form !== creating) return;
      setCreating(null);
      land(nameOf(added.id));
    },
    onError: (e, { name }, form) => {
      // Grams that stand the API refused are said by their bound.
      const bounds = gramsRefusalOf(e);
      const why =
        bounds.length > 0
          ? bounds.map((bound) => t(bound.key, bound.values)).join(' ')
          : errorText(e, t('saveFailed'));
      if (form === creating) setError(why);
      else setFailed(tCommon('about', { what: name, why }));
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.delete<void>(`/profiles/${id}`),
    onSuccess: (_answer, id) => {
      recalculate();
      // The form of another profile opened meanwhile stays.
      setEditing((now) => (now?.id === id ? null : now));
    },
    onError: (e) => setFailed(errorText(e, t('deleteFailed'))),
  });

  // Change preferences in place: only the part that changed is sent, and the rest of the profile stays as it is.
  // What is on its way to the API is shown from the moment it was chosen, in the same breath as the click: a box that
  // was ticked looks ticked. It is taken back when the API refuses it.
  const [sending, setSending] = useState<{
    id: string;
    preferences: ProfilePreferencesPatch;
  } | null>(null);
  const savePrefs = useMutation({
    mutationFn: (v: { profile: Profile; preferences: ProfilePreferencesPatch }) =>
      api.patch<Profile>(`/profiles/${v.profile.id}/preferences`, v.preferences),
    onSuccess: (saved) => {
      // The answer is the profile as it is now: shown before the list is read again, so that nothing flickers back.
      qc.setQueryData<Profile[]>(['profiles'], (shown) =>
        shown?.map((p) => (p.id === saved.id ? saved : p)),
      );
      recalculate();
    },
    onError: (e) => setFailed(errorText(e, t('prefsSaveFailed'))),
    onSettled: () => setSending(null),
  });
  const changePrefs = (profile: Profile, preferences: ProfilePreferencesPatch) => {
    setFailed(null);
    setSending({ id: profile.id, preferences });
    savePrefs.mutate({ profile, preferences });
  };
  /** The preferences of a profile as the page shows them: what is kept, with what is being sent on top. */
  const preferencesOf = (profile: Profile): Profile['preferences'] =>
    sending?.id === profile.id
      ? {
          ...profile.preferences,
          ...sending.preferences,
          // A change may name some of the limits: the others stay as they are kept.
          labelLimits: { ...profile.preferences.labelLimits, ...sending.preferences.labelLimits },
        }
      : profile.preferences;

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const f = new FormData(event.currentTarget);
    // The form says under the custom diet's fields what they come to; targets it said are wrong are not sent.
    const problem = ownTargetsProblem(f);
    if (problem) {
      setError(t(OWN_TARGETS_REFUSED[problem]));
      return;
    }
    save.mutate({
      name: String(f.get('name')),
      age: Number(f.get('age')),
      sex: (f.get('sex') as 'male' | 'female') || null,
      heightCm: Number(f.get('heightCm')),
      weightKg: weightIn(f.get('weight'), editing?.weightKg, unit) ?? 0,
      targetWeightKg: weightIn(f.get('targetWeight'), editing?.targetWeightKg, unit),
      targetWeightBy: String(f.get('targetWeightBy') ?? '') || null,
      mealShares: f.get('mealShares') === 'on',
      // Left empty, the profile drinks to no target. While water is not tracked, the target and the
      // reminder to drink are out of sight and stay as the profile had them.
      waterTargetMl: tracking
        ? f.get('waterTarget')
          ? Number(f.get('waterTarget'))
          : null
        : editing
          ? editing.waterTargetMl
          : DEFAULT_WATER_TARGET_ML,
      waterTracking: f.get('waterTracking') === 'on',
      activityLevel: f.get('activityLevel') as ProfileInput['activityLevel'],
      dietType: f.get('dietType') as ProfileInput['dietType'],
      // The split of the custom diet, as the form shows it; on another diet the profile keeps the one it has.
      customMacroSplit: splitIn(f, editing?.customMacroSplit ?? null),
      // Protein per kilogram goes only where the form sets protein so: a split alone is the split's way.
      customProteinPerKg: proteinPerKgIn(f, editing?.customProteinPerKg ?? null),
      // Grams that stand go where the form sets the targets so, on any diet.
      macroGrams: gramsIn(f, editing?.macroGrams ?? null),
      macroKinds: kindsIn(f, editing?.macroKinds ?? null),
      weekKinds: weekKindsIn(f, editing?.weekKinds ?? null),
      diaryReminders: f.get('diaryReminders') === 'on',
      diaryReminderHour:
        Number(f.get('diaryReminderHour')) ||
        (editing?.diaryReminderHour ?? DIARY_REMINDER_DEFAULT_HOUR),
      weeklyLossTarget: (f.get('weeklyLossTarget') as ProfileInput['weeklyLossTarget']) || null,
      manualCalorieTarget: f.get('manualCalorieTarget')
        ? Number(f.get('manualCalorieTarget'))
        : null,
      mealCount: Number(f.get('mealCount')),
      weightReminderCadence: (f.get('weightReminderCadence') as WeightReminderCadence) ?? 'weekly',
      cookingReminders: f.get('cookingReminders') === 'on',
      diaryOnly: f.get('use') === 'diary',
      waterReminders: tracking
        ? f.get('waterReminders') === 'on'
        : (editing?.waterReminders ?? false),
      // Preserve preferences on edit; new profiles start with an empty set
      // (the cap defaults mirror packages/shared/src/profile.ts).
      preferences: {
        ...(editing?.preferences ?? {
          favoriteIngredientIds: [],
          excludedIngredientIds: [],
          allergens: [],
          dislikedIngredientIds: [],
          preferredCuisines: [],
          maxConsecutiveDaysSameMeal: 2,
          maxTimesPerWeekSameMeal: 3,
          maxMealsPerDaySameKind: null,
          maxMealsPerWeekSameKind: null,
          kindLimits: [],
          inventoryBiasResetEvery: 5,
          labelLimits: NO_LABEL_LIMITS,
          meatlessBreakfasts: false,
          sweetBreakfasts: false,
        }),
        maxConsecutiveDaysSameMeal: Number(f.get('maxConsecutiveDaysSameMeal')) || 2,
        maxTimesPerWeekSameMeal: Number(f.get('maxTimesPerWeekSameMeal')) || 3,
        ...kindLimitsIn(f),
        labelLimits: labelLimitsIn(f),
        ...(f.has('inventoryBiasResetEvery') && {
          inventoryBiasResetEvery: Math.max(
            0,
            Math.min(20, Number(f.get('inventoryBiasResetEvery')) || 0),
          ),
        }),
      },
    });
  }

  function onDelete(p: Profile) {
    setFailed(null);
    if (window.confirm(t('deleteConfirm', { name: p.name }))) {
      remove.mutate(p.id);
    }
  }

  // Form is opt-in: shown only while editing an existing profile or after the
  // user explicitly clicks "Add profile".
  const showForm = editing !== null || creating !== null;
  const canCreate = !creating && editing === null && !atLimit;

  return (
    <div className="space-y-8">
      <PageBanner image={IMAGERY.profile} title={t('title')} subtitle={t('subhead')} />
      <p className="max-w-2xl text-sm text-muted-foreground">
        {heldRuns(t('subheadMore', { max: maxProfiles }))}
      </p>

      {failed && (
        <p role="alert" className="text-sm text-destructive wrap-anywhere">
          {fmt.text(failed)}
        </p>
      )}

      {profiles.isLoading ? (
        <Skeleton className="h-24" />
      ) : profiles.isError ? (
        <LoadFailed error={profiles.error} onRetry={() => void profiles.refetch()} />
      ) : (
        list.length > 0 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {list.map((p) => (
              <Card key={p.id} className="flex flex-col gap-3 p-4">
                <div>
                  <p
                    id={nameOf(p.id)}
                    tabIndex={-1}
                    className="font-medium wrap-anywhere focus:outline-none"
                  >
                    {p.name}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {heldRuns(
                      t('summary', {
                        age: p.age,
                        height: p.heightCm,
                        weight: fmt.unit(
                          shownWeight(p.weightKg, unit),
                          unit === 'lb' ? 'pound' : 'kilogram',
                          1,
                        ),
                        dietType: tDiet(p.dietType),
                      }),
                    )}
                  </p>
                </div>
                <div className="mt-auto flex gap-2">
                  <Button
                    id={editOf(p.id)}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setFailed(null);
                      // The form of a new profile gives way to it, with what was typed there.
                      setCreating(null);
                      setEditing(p);
                    }}
                  >
                    {tCommon('edit')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                    onClick={() => onDelete(p)}
                    disabled={remove.isPending}
                  >
                    {tCommon('delete')}
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )
      )}

      {/* The first profile of an account is set up step by step; one more is added in the form. */}
      {profiles.isSuccess && list.length === 0 && (
        <FirstProfile
          onMade={(first) => {
            setFailed(null);
            setMade(first);
          }}
        />
      )}

      {made && list.some((p) => p.id === made.id) && (
        <Card className="border-primary/40">
          <CardHeader>
            <OutcomeTitle>{tWizard('made', { name: made.name })}</OutcomeTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {tWizard(made.diaryOnly ? 'madeNextDiary' : 'madeNext')}
            </p>
            <Link
              href={made.diaryOnly ? `/diary?profile=${made.id}` : `/meal-plans?profile=${made.id}`}
              className={buttonVariants({ size: 'md' })}
            >
              {tWizard(made.diaryOnly ? 'madeCtaDiary' : 'madeCta')}
            </Link>
          </CardContent>
        </Card>
      )}

      {canCreate && list.length > 0 && (
        <div>
          <Button
            id={ADD_PROFILE}
            type="button"
            onClick={() => {
              setError(null);
              setFailed(null);
              setCreating({});
            }}
          >
            {t('addProfile')}
          </Button>
        </div>
      )}

      {!showForm && atLimit && (
        <p className="max-w-2xl text-sm text-muted-foreground">
          {heldRuns(t('atLimit', { max: maxProfiles }))}
        </p>
      )}

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle>
              {editing ? t('editing', { name: editing.name }) : t('newProfile')}
            </CardTitle>
            {editing && <p className="text-sm text-muted-foreground">{t('autosave.hint')}</p>}
          </CardHeader>
          <CardContent>
            {/* Re-mount on edit-target change so default values reset. */}
            <form
              key={formKey}
              ref={form}
              onSubmit={editing ? autosave.onSubmit : onSubmit}
              onChange={(event) => {
                onChange();
                if (editing) autosave.onChange(event);
              }}
              onBlur={editing ? autosave.onBlur : undefined}
              className="space-y-6"
            >
              <FormSection title={t('section.body')}>
                <Field label={t('name')} hint={t('nameHint')} error={errorOf?.('name')}>
                  <Input
                    name="name"
                    required
                    pattern=".*\S.*"
                    maxLength={80}
                    defaultValue={editing?.name}
                  />
                </Field>
                <BodyFields initial={editing ?? undefined} unit={unit} errorOf={errorOf} />
              </FormSection>
              <FormSection title={t('section.goal')}>
                <PaceChoice
                  initial={editing ? editing.weeklyLossTarget : '0.5'}
                  paces={shown.preview?.paces}
                  decidedBy={decidedBy}
                  unit={unit}
                  sex={typed ? (typed.figures?.sex ?? null) : (editing?.sex ?? null)}
                  className="sm:col-span-2"
                />
                <Field
                  label={t('targetWeight', { unit })}
                  hint={t('targetWeightHint')}
                  error={errorOf?.('targetWeight')}
                  optional
                >
                  <Input
                    key={unit}
                    name="targetWeight"
                    type="number"
                    inputMode="decimal"
                    min={weightBounds.min}
                    max={weightBounds.max}
                    step="0.1"
                    defaultValue={
                      editing?.targetWeightKg != null
                        ? shownToOne(editing.targetWeightKg, unit)
                        : ''
                    }
                  />
                </Field>
                <Field
                  label={t('targetWeightBy')}
                  hint={t('targetWeightByHint')}
                  error={errorOf?.('targetWeightBy')}
                  optional
                >
                  <Input
                    name="targetWeightBy"
                    type="date"
                    defaultValue={editing?.targetWeightBy ?? ''}
                  />
                </Field>
                <GoalAdviceNote
                  advice={advice}
                  unit={unit}
                  onPace={choosePace}
                  className="sm:col-span-2"
                />
                <label className="flex items-start gap-2 text-sm sm:col-span-2">
                  <input
                    type="checkbox"
                    name="waterTracking"
                    className="mt-1"
                    checked={tracking}
                    onChange={(event) => setTrackingOf({ form: formKey, on: event.target.checked })}
                  />
                  <span>
                    <span className="font-medium">{t('waterTracking')}</span>
                    <span className="block text-xs text-muted-foreground">
                      {t('waterTrackingHint')}
                    </span>
                  </span>
                </label>
                {/* Out of sight while water is not tracked, and switched off, so that a number typed
                    wrong in it holds no save back. */}
                <div className={cn(!tracking && 'hidden')}>
                  <Field
                    label={t('waterTarget')}
                    hint={t('waterTargetHint')}
                    error={errorOf?.('waterTarget')}
                    optional
                  >
                    <Input
                      name="waterTarget"
                      type="number"
                      inputMode="numeric"
                      disabled={!tracking}
                      min={MIN_WATER_TARGET_ML}
                      max={MAX_WATER_TARGET_ML}
                      defaultValue={
                        editing ? (editing.waterTargetMl ?? '') : DEFAULT_WATER_TARGET_ML
                      }
                    />
                  </Field>
                </div>
                {/* A row of its own: beside the water target it would look like a part of water. */}
                <div className="sm:col-start-1">
                  <OwnTargetField
                    initial={editing?.manualCalorieTarget ?? null}
                    least={shown.preview?.calculation.leastTypedTarget}
                    gramsStand={Boolean(shown.preview?.calculation.grams)}
                    errorOf={errorOf}
                  />
                </div>
                {editing && <KeptCorrection profile={editing} />}
                <RiskNote reasons={risk} className="sm:col-span-2" />
                <WeekKindsField initial={editing?.weekKinds ?? null} className="sm:col-span-2" />
                <Field
                  label={t('weightReminderCadence')}
                  hint={t('weightReminderCadenceHint')}
                  error={errorOf?.('weightReminderCadence')}
                >
                  <select
                    name="weightReminderCadence"
                    defaultValue={editing?.weightReminderCadence ?? 'weekly'}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="off">{t('weightReminderOff')}</option>
                    <option value="daily">{t('weightReminderDaily')}</option>
                    <option value="weekly">{t('weightReminderWeekly')}</option>
                  </select>
                </Field>
                <div className="space-y-3 text-sm sm:col-span-2">
                  <label className={cn('flex items-start gap-2', diaryOnly && 'hidden')}>
                    <input
                      type="checkbox"
                      name="cookingReminders"
                      className="mt-1"
                      defaultChecked={editing?.cookingReminders ?? true}
                    />
                    <span>
                      <span className="font-medium">{t('cookingReminders')}</span>
                      <span className="block text-xs text-muted-foreground">
                        {heldRuns(t('cookingRemindersHint'))}
                      </span>
                    </span>
                  </label>
                  <label className={cn('flex items-start gap-2', !tracking && 'hidden')}>
                    <input
                      type="checkbox"
                      name="waterReminders"
                      className="mt-1"
                      disabled={!tracking}
                      defaultChecked={editing?.waterReminders ?? false}
                    />
                    <span>
                      <span className="font-medium">{t('waterReminders')}</span>
                      <span className="block text-xs text-muted-foreground">
                        {heldRuns(t('waterRemindersHint'))}
                      </span>
                    </span>
                  </label>
                  {/* The diary's reminder and its hour of the evening, on one line. */}
                  <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        name="diaryReminders"
                        className="mt-1"
                        defaultChecked={editing?.diaryReminders ?? false}
                      />
                      <span>
                        <span className="font-medium">{t('diaryReminders')}</span>
                        <span className="block text-xs text-muted-foreground">
                          {t('diaryRemindersHint')}
                        </span>
                      </span>
                    </label>
                    <select
                      name="diaryReminderHour"
                      aria-label={t('diaryReminderHour')}
                      defaultValue={editing?.diaryReminderHour ?? DIARY_REMINDER_DEFAULT_HOUR}
                      className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                    >
                      {DIARY_REMINDER_HOURS.map((hour) => (
                        <option key={hour} value={hour}>
                          {fmt.hour(hour)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </FormSection>
              <FormSection title={t('section.food')}>
                <UseChoice
                  diaryOnly={diaryOnly}
                  onChange={(on) => setDiaryOf({ form: formKey, on })}
                  className="sm:col-span-2"
                />
                <DietFields
                  onFieldsShown={onChange}
                  diet={editing?.dietType ?? 'balanced'}
                  limitsOn
                  mealCount={editing?.mealCount ?? 3}
                  split={editing?.customMacroSplit ?? null}
                  perKg={editing?.customProteinPerKg ?? null}
                  grams={editing?.macroGrams ?? null}
                  kinds={editing?.macroKinds ?? null}
                  gramsNow={shown.preview?.calculation.targetMacros ?? null}
                  target={shown.preview?.calculation.dailyTarget ?? null}
                  weightKg={typed?.figures?.weightKg ?? editing?.weightKg ?? null}
                  errorOf={errorOf}
                />
                {/* Each meal's share of the day in the diary, on days without a plan. */}
                <label className="flex items-start gap-2 text-sm sm:col-span-2">
                  <input
                    type="checkbox"
                    name="mealShares"
                    className="mt-1"
                    defaultChecked={editing?.mealShares ?? false}
                  />
                  <span>
                    <span className="font-medium">{t('mealShares')}</span>
                    <span className="block text-xs text-muted-foreground">
                      {t('mealSharesHint')}
                    </span>
                  </span>
                </label>
              </FormSection>
              {/* For the diary alone a kept profile keeps what these hold, and a new one begins with the first limits. */}
              <FormSection
                title={t('section.variety')}
                hidden={diaryOnly}
                leftOut={diaryOnly && !editing}
              >
                <Field
                  label={t('maxConsecutiveDaysSameMeal')}
                  hint={t('maxConsecutiveDaysSameMealHint')}
                  error={errorOf?.('maxConsecutiveDaysSameMeal')}
                >
                  <Input
                    name="maxConsecutiveDaysSameMeal"
                    type="number"
                    required
                    min={1}
                    max={7}
                    defaultValue={editing?.preferences.maxConsecutiveDaysSameMeal ?? 2}
                  />
                </Field>
                <Field
                  label={t('maxTimesPerWeekSameMeal')}
                  hint={t('maxTimesPerWeekSameMealHint')}
                  error={errorOf?.('maxTimesPerWeekSameMeal')}
                >
                  <Input
                    name="maxTimesPerWeekSameMeal"
                    type="number"
                    required
                    min={1}
                    max={7}
                    defaultValue={editing?.preferences.maxTimesPerWeekSameMeal ?? 3}
                  />
                </Field>
                <KindLimitFields
                  diet={typed?.figures?.dietType ?? editing?.dietType ?? 'balanced'}
                  onRemoved={editing ? () => autosave.changed('kindLimits') : undefined}
                  error={errorOf?.('kindLimits')}
                  initial={
                    editing?.preferences ?? {
                      maxMealsPerDaySameKind: null,
                      maxMealsPerWeekSameKind: null,
                      kindLimits: [],
                    }
                  }
                />
                <Field
                  label={t('inventoryBiasResetEvery')}
                  hint={t('inventoryBiasResetEveryHint')}
                  error={errorOf?.('inventoryBiasResetEvery')}
                >
                  <Input
                    name="inventoryBiasResetEvery"
                    type="number"
                    required
                    min={0}
                    max={20}
                    defaultValue={editing?.preferences.inventoryBiasResetEvery ?? 5}
                  />
                </Field>
              </FormSection>
              <FormSection title={t('labelLimits')}>
                <LabelLimitFields
                  initial={editing?.preferences.labelLimits ?? NO_LABEL_LIMITS}
                  target={shown.preview?.calculation.dailyTarget ?? null}
                  error={Object.keys(LABEL_LIMIT_PARTS)
                    .map((part) => errorOf?.(part))
                    .find(Boolean)}
                />
              </FormSection>
              <CaloriePreviewPanel {...shown} correction={kept} className="sm:col-span-2" />
              {editing ? (
                <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                  {/* What is typed is kept as the button is pressed; the form closes once every change is. The first
                      figures make the panel above taller: a press as they arrive would miss the button. */}
                  <Button
                    type="button"
                    disabled={shown.waiting}
                    onClick={async () => {
                      if (!(await autosave.settle())) return;
                      setEditing(null);
                      land(editOf(editing.id));
                    }}
                  >
                    {t('autosave.done')}
                  </Button>
                  <p
                    aria-live="polite"
                    className={cn(
                      'text-sm',
                      autosave.status === 'failed' || autosave.status === 'offline'
                        ? 'text-destructive'
                        : 'text-muted-foreground',
                    )}
                  >
                    {autosave.status === 'idle' ? '' : t(`autosave.${autosave.status}`)}
                  </p>
                </div>
              ) : (
                <div className="flex items-center gap-3 sm:col-span-2">
                  {/* The first figures make the panel above taller: a press as they arrive would come down on the button and go up on what took its place, and nothing would happen. */}
                  <Button type="submit" disabled={save.isPending || shown.waiting}>
                    {save.isPending ? t('saving') : t('createProfile')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setError(null);
                      setCreating(null);
                      land(ADD_PROFILE);
                    }}
                  >
                    {tCommon('cancel')}
                  </Button>
                  {error && (
                    <p role="alert" className="text-sm text-destructive">
                      {error}
                    </p>
                  )}
                </div>
              )}
            </form>
          </CardContent>
        </Card>
      )}

      {list.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold tracking-tight">{t('preferencesTitle')}</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{t('preferencesSubhead')}</p>
          {list.map((p) => (
            <Card key={`prefs-${p.id}`}>
              <CardHeader>
                <CardTitle className="text-base">{p.name}</CardTitle>
              </CardHeader>
              {p.diaryOnly && (
                <CardContent>
                  <p className="text-sm text-muted-foreground">{t('preferencesDiaryOnly')}</p>
                </CardContent>
              )}
              <CardContent className={cn('grid gap-6 sm:grid-cols-2', p.diaryOnly && 'hidden')}>
                <div className="sm:col-span-2">
                  <AllergenPicker
                    label={t('allergensLabel')}
                    hint={t('allergensHint')}
                    selected={preferencesOf(p).allergens}
                    disabled={savePrefs.isPending}
                    onChange={(allergens) => changePrefs(p, { allergens })}
                  />
                </div>
                <div className="sm:col-span-2">
                  <BreakfastChoices
                    id={`breakfasts-${p.id}`}
                    diet={p.dietType}
                    value={preferencesOf(p)}
                    disabled={savePrefs.isPending}
                    onChange={(change) => changePrefs(p, change)}
                    hints={{ meatless: tMeatless('profileHint'), sweet: tSweet('profileHint') }}
                  />
                </div>
                <IngredientPicker
                  label={t('favouritesLabel')}
                  hint={t('favouritesHint')}
                  ids={preferencesOf(p).favoriteIngredientIds}
                  disabled={savePrefs.isPending}
                  onChange={(ids) => changePrefs(p, { favoriteIngredientIds: ids })}
                />
                <fieldset className="space-y-1.5 sm:col-span-2">
                  <legend className="text-sm font-medium">{t('cuisinesLabel')}</legend>
                  <p className="text-xs text-muted-foreground">{t('cuisinesHint')}</p>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {CUISINES.map((cuisine) => (
                      <label key={cuisine} className="flex items-center gap-2 text-sm">
                        <Tick
                          type="checkbox"
                          className="h-4 w-4"
                          checked={preferencesOf(p).preferredCuisines.includes(cuisine)}
                          disabled={savePrefs.isPending}
                          onChange={(e) =>
                            // In the order the application lists them, whatever order they were ticked in.
                            changePrefs(p, {
                              preferredCuisines: CUISINES.filter((other) =>
                                other === cuisine
                                  ? e.target.checked
                                  : preferencesOf(p).preferredCuisines.includes(other),
                              ),
                            })
                          }
                        />
                        {tCuisine(cuisine)}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <IngredientPicker
                  label={t('dislikedLabel')}
                  hint={t('dislikedHint')}
                  ids={preferencesOf(p).dislikedIngredientIds}
                  disabled={savePrefs.isPending}
                  onChange={(ids) => changePrefs(p, { dislikedIngredientIds: ids })}
                  offerKin={t('dislikedKin')}
                />
                <IngredientPicker
                  label={t('avoidLabel')}
                  hint={t('avoidHint')}
                  ids={preferencesOf(p).excludedIngredientIds}
                  disabled={savePrefs.isPending}
                  onChange={(ids) => changePrefs(p, { excludedIngredientIds: ids })}
                  offerKin={t('avoidKin')}
                />
              </CardContent>
            </Card>
          ))}
        </section>
      )}
    </div>
  );
}
