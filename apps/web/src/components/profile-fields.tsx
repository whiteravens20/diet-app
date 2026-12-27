// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useEffect, useId, useState } from 'react';
import {
  ActivityLevel,
  MAX_CALORIE_TARGET,
  MIN_CALORIE_TARGET,
  OLDER_FASTEST_PACE_KG,
  PACES_OF_LOSS,
  type CalorieCalculation,
  type DietType,
  type MacroGrams,
  type MacroKinds,
  type Macros,
  type MacroSplit,
  type Profile,
  type WeightUnit,
} from '@diet-app/shared';
import { NAMED_DIETS, supplyOf } from '@/lib/catalogue';
import { KIND_FIELDS } from '@/lib/own-targets-form';
import type { Risk } from '@/lib/typed-figures';
import { useConfig } from '@/lib/use-config';
import { useFormat } from '@/lib/use-format';
import { boundsIn, shownToOne, shownWeight } from '@/lib/weight-unit';
import { Field, Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { SupplyNote } from '@/components/supply-note';
import { DOT } from '@/lib/figure-line';

/*
 * The fields a profile is made of, as every form that asks for them shows
 * them: the form of a profile, the steps a first profile is set up in, and
 * the calculator. Each keeps its value in the form it stands in, under the
 * name the form reads it by.
 */

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

/**
 * The fields of one's own targets, fetched once they are shown: a first visit of a page with a profile's form does
 * not wait for them, and the form asks for them in the background once it is drawn.
 */
const loadOwnTargets = () => import('@/components/own-targets-fields');
const OwnTargetsFields = dynamic(() => loadOwnTargets().then((fields) => fields.OwnTargetsFields), {
  ssr: false,
  loading: () => <Skeleton className="h-40 sm:col-span-2" />,
});

type Body = Pick<Profile, 'age' | 'sex' | 'heightCm' | 'weightKg' | 'activityLevel'>;

/** Why a field's change was not kept, by the field's name, for a form that keeps each change as it is made. */
type ErrorOf = (field: string) => string | undefined;

/**
 * The body a calorie target is worked out from: age, sex, height, weight and
 * how much it moves. A form that begins with nobody's figures begins empty: a
 * target worked out from numbers that were only standing there would look
 * like somebody's own.
 */
export function BodyFields({
  initial,
  unit,
  errorOf,
}: {
  initial?: Body;
  unit: WeightUnit;
  errorOf?: ErrorOf;
}) {
  const t = useTranslations('profile');
  const tActivity = useTranslations('enums.activityLevel');
  const tSex = useTranslations('enums.sex');
  const weightBounds = boundsIn(unit);
  // The field stays the form's own; this follows it for the line that says what the level means.
  const [activity, setActivity] = useState<ActivityLevel>(initial?.activityLevel ?? 'moderate');
  return (
    <>
      <Field label={t('age')} error={errorOf?.('age')}>
        <Input
          name="age"
          type="number"
          inputMode="numeric"
          required
          min={13}
          max={120}
          defaultValue={initial?.age ?? ''}
        />
      </Field>
      <Field label={t('sex')} hint={t('sexHint')} error={errorOf?.('sex')}>
        <select name="sex" className={selectClass} defaultValue={initial?.sex ?? ''}>
          <option value="">{t('preferNotToSay')}</option>
          <option value="male">{tSex('male')}</option>
          <option value="female">{tSex('female')}</option>
          <option value="non_binary">{tSex('non_binary')}</option>
        </select>
      </Field>
      <Field label={t('heightCm')} error={errorOf?.('heightCm')}>
        <Input
          name="heightCm"
          type="number"
          inputMode="decimal"
          required
          min={100}
          max={250}
          step="any"
          defaultValue={initial?.heightCm ?? ''}
        />
      </Field>
      {/* Typed in the unit of the account. The field is made anew when the unit is known or changes: a number under another unit's name would be another weight. */}
      <Field label={t('weight', { unit })} error={errorOf?.('weight')}>
        <Input
          key={unit}
          name="weight"
          type="number"
          inputMode="decimal"
          required
          min={weightBounds.min}
          max={weightBounds.max}
          step="0.1"
          defaultValue={initial ? shownToOne(initial.weightKg, unit) : ''}
        />
      </Field>
      <Field label={t('activityLevel')} hint={t('activityWeek')} error={errorOf?.('activityLevel')}>
        <select
          name="activityLevel"
          className={selectClass}
          defaultValue={initial?.activityLevel ?? 'moderate'}
          onChange={(e) => setActivity(e.target.value as ActivityLevel)}
        >
          {ActivityLevel.options.map((level) => (
            <option key={level} value={level}>
              {tActivity(level)}
            </option>
          ))}
        </select>
        <span
          aria-live="polite"
          className="block rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
        >
          {t(`activityHint.${activity}`)}
        </span>
      </Field>
    </>
  );
}

/** What sets the calorie target in the pace's place: grams that stand, a target typed by hand, or nothing. */
export type PaceDecidedBy = 'grams' | 'typed' | null;

/**
 * What sets the calorie target of the figures a form came to in the pace's place: a target typed by hand (`typed`: the
 * form holds one), which goes before grams that stand, or else the grams, whether their energy is the target or a
 * body planned no loss is held at its maintenance; nothing where the pace sets it.
 */
export function paceDecidedBy(
  calculation: CalorieCalculation | undefined,
  typed: boolean,
): PaceDecidedBy {
  if (calculation?.source !== 'manual_override') return null;
  return calculation.grams && !typed ? 'grams' : 'typed';
}

/**
 * The pace of loss, chosen among all of them, each saying what it comes to
 * in a day for the body the form describes (`paces`, in the order of the
 * choices, once they are known). A pace that a limit slowed, or that is held
 * for a body planned no loss, says so on its row. From 65 the two faster paces
 * are not offered, unless one of them is the profile's already: it says that
 * it counts as the slower one.
 */
export function PaceChoice({
  initial,
  paces,
  unit,
  sex = null,
  decidedBy = null,
  className,
}: {
  initial: Profile['weeklyLossTarget'];
  paces: CalorieCalculation[] | undefined;
  unit: WeightUnit;
  /** The sex the form holds: the line on pregnancy is for anybody who is not a man. */
  sex?: Profile['sex'];
  /**
   * What sets the calorie target in the pace's place (`paceDecidedBy`): then no pace says what it comes to, which the
   * target would not be, and a line says what sets it. The pace chosen stays, for when the pace sets the target again.
   */
  decidedBy?: PaceDecidedBy;
  className?: string;
}) {
  const t = useTranslations('profile');
  const fmt = useFormat();
  const slowed = (at: CalorieCalculation): boolean =>
    at.deficitCapped || at.safetyFloorApplied || at.maintenanceUnderFloor;
  // A quarter of a kilogram is said to the hundredth; in pounds, where no pace is a round number, to the tenth.
  const amountOf = (kg: number): string =>
    unit === 'lb' ? fmt.unit(shownWeight(kg, unit), 'pound', 1) : fmt.unit(kg, 'kilogram', 2);
  return (
    <fieldset className={className}>
      <legend className="text-sm font-medium">{t('pace')}</legend>
      <div className="mt-1.5 grid grid-cols-1 gap-1.5">
        {PACES_OF_LOSS.map((pace, index) => {
          const at = paces?.[index];
          if (at?.paceHeldForAge && pace !== initial) return null;
          return (
            // On a narrow screen what a pace comes to stands under its name: side by side, each would be broken into a column of words.
            <label
              key={pace ?? 'none'}
              className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 rounded-md border border-input px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
            >
              <input
                type="radio"
                name="weeklyLossTarget"
                value={pace ?? ''}
                defaultChecked={pace === initial}
                className="h-4 w-4"
              />
              <span>
                {pace === null ? t('paceNone') : t('paceLose', { amount: amountOf(Number(pace)) })}
              </span>
              {at && !decidedBy && (
                <span className="col-start-2 text-muted-foreground tabular-nums sm:col-start-3 sm:text-right">
                  {t('paceComesTo', { kcal: at.dailyTarget })}
                  {pace !== null && at.goalHeld
                    ? `${DOT}${t('paceHeld')}`
                    : at.paceHeldForAge
                      ? `${DOT}${t('paceHeldForAge', { amount: amountOf(OLDER_FASTEST_PACE_KG) })}`
                      : pace !== null && slowed(at)
                        ? `${DOT}${t('paceSlowed')}`
                        : ''}
                </span>
              )}
            </label>
          );
        })}
      </div>
      {decidedBy && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          {t('paceDecided', { by: decidedBy })}
        </p>
      )}
      {!decidedBy &&
        paces?.some((at, index) => PACES_OF_LOSS[index] !== null && !at.goalHeld && slowed(at)) && (
          <p className="mt-1.5 text-xs text-muted-foreground">{t('paceSlowedNote')}</p>
        )}
      {paces?.some((at) => at.paceHeldForAge) && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          {t('paceAgeNote', { amount: amountOf(OLDER_FASTEST_PACE_KG) })}
        </p>
      )}
      {paces?.[0]?.warnings.includes('older') && (
        <p className="mt-1.5 text-xs text-muted-foreground">{t('paceOlderNote')}</p>
      )}
      {sex !== 'male' && (
        <p className="mt-1.5 text-xs text-muted-foreground">{t('pacePregnancyNote')}</p>
      )}
    </fieldset>
  );
}

/**
 * How the profile is used: the planner with the diary, or the diary alone. A form puts the planner's fields out of
 * sight for the diary alone and leaves them in it, so that they keep what they hold.
 */
export function UseChoice({
  diaryOnly,
  onChange,
  className,
}: {
  diaryOnly: boolean;
  onChange: (diaryOnly: boolean) => void;
  className?: string;
}) {
  const t = useTranslations('profile');
  const id = useId();
  return (
    <fieldset className={className}>
      <legend className="text-sm font-medium">{t('use')}</legend>
      <div className="mt-1.5 grid grid-cols-1 gap-1.5">
        {(['planner', 'diary'] as const).map((use) => (
          // The whole row chooses; its name is its title, and the line under it is what it says of it.
          <label
            key={use}
            className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 rounded-md border border-input px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5"
          >
            <input
              type="radio"
              name="use"
              value={use}
              checked={diaryOnly === (use === 'diary')}
              onChange={() => onChange(use === 'diary')}
              aria-labelledby={`${id}-${use}`}
              aria-describedby={`${id}-${use}-hint`}
              className="h-4 w-4"
            />
            <span id={`${id}-${use}`} className="font-medium">
              {t(use === 'diary' ? 'useDiary' : 'usePlanner')}
            </span>
            <span id={`${id}-${use}-hint`} className="col-start-2 text-xs text-muted-foreground">
              {t(use === 'diary' ? 'useDiaryHint' : 'usePlannerHint')}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * A calorie target of one's own, in place of the one the pace comes to: at
 * least `least`, what the calculation of the body says it may be typed at.
 */
export function OwnTargetField({
  initial,
  least = MIN_CALORIE_TARGET,
  gramsStand = false,
  errorOf,
}: {
  initial: number | null;
  least?: number;
  /** Grams that stand are the targets: what decides where no target is typed is them, not the pace. */
  gramsStand?: boolean;
  errorOf?: ErrorOf;
}) {
  const t = useTranslations('profile');
  return (
    <Field
      label={t('manualKcalOverride')}
      hint={t(gramsStand ? 'manualKcalHintGrams' : 'manualKcalHint', { least })}
      error={errorOf?.('manualCalorieTarget')}
      optional
    >
      <Input
        name="manualCalorieTarget"
        type="number"
        inputMode="numeric"
        min={least}
        max={MAX_CALORIE_TARGET}
        placeholder={t('auto')}
        defaultValue={initial ?? ''}
      />
    </Field>
  );
}

/**
 * Why losing weight is a risk for the body a form describes, when a loss is
 * asked for: no loss is planned for it, and plans follow maintenance. For an
 * underweight body it says where to turn.
 */
export function RiskNote({ reasons, className }: { reasons: Risk[]; className?: string }) {
  const t = useTranslations('profile.risk');
  if (reasons.length === 0) return null;
  return (
    <div
      className={`space-y-2 rounded-lg border border-warning/40 bg-warning/5 px-4 py-3 text-sm ${className ?? ''}`}
    >
      {reasons.map((reason) => (
        <p key={reason}>{t(reason)}</p>
      ))}
      <p className="text-muted-foreground">{t('held')}</p>
      {reasons.includes('underweight') && <p className="text-muted-foreground">{t('help')}</p>}
    </div>
  );
}

/** The diets whose choice comes with a caution, by the caution's key. */
const DIET_CAUTIONS: Partial<Record<DietType, 'lowCarb' | 'vegan' | 'highProtein'>> = {
  low_carb: 'lowCarb',
  keto: 'lowCarb',
  vegan: 'vegan',
  high_protein: 'highProtein',
};

/** The diets whose carbohydrate is a ceiling rather than an aim. */
const CARB_CEILING_DIETS: ReadonlySet<DietType> = new Set(['low_carb', 'keto']);

/** The diets without meat or fish, whose dishes rich in protein are few. */
const PLANT_DIETS: ReadonlySet<DietType> = new Set(['vegan', 'vegetarian']);

/**
 * How a profile's macro targets are set: as its diet splits a day (on the custom diet, its own split or protein per
 * kilogram), or as grams that stand. The form keeps the choice as `targetsWay`, which the form readers go by
 * (`gramsIn`, `splitIn`).
 */
function TargetsWayChoice({
  diet,
  way,
  onChange,
}: {
  diet: DietType;
  way: 'diet' | 'grams';
  onChange: (way: 'diet' | 'grams') => void;
}) {
  const t = useTranslations('profile');
  const tDiet = useTranslations('enums.dietType');
  const id = useId();
  return (
    <fieldset className="sm:col-span-2">
      <legend className="text-sm font-medium">{t('targetsWay')}</legend>
      <div className="mt-1.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {(['diet', 'grams'] as const).map((one) => (
          <label
            key={one}
            className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 rounded-md border border-input px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5"
          >
            <input
              type="radio"
              name="targetsWay"
              value={one}
              checked={way === one}
              onChange={() => onChange(one)}
              aria-labelledby={`${id}-${one}`}
              aria-describedby={one === 'grams' ? `${id}-hint` : undefined}
              className="h-4 w-4"
            />
            <span id={`${id}-${one}`} className="font-medium">
              {t(
                one === 'grams'
                  ? 'targetsWayGrams'
                  : diet === 'custom'
                    ? 'targetsWayOwn'
                    : 'targetsWayDiet',
              )}
            </span>
          </label>
        ))}
      </div>
      <p id={`${id}-hint`} className="mt-1.5 text-xs text-muted-foreground">
        {t('targetsWayGramsHint')}
      </p>
      {/* One's own split in per cent, or protein per kilogram, is the custom diet's way: said where another diet is. */}
      {diet !== 'custom' && (
        <p className="mt-1 text-xs text-muted-foreground">
          {t('targetsWayOwnHint', { diet: tDiet('custom') })}
        </p>
      )}
    </fieldset>
  );
}

/** The most whole grams come to under what they were rounded from, in kcal: half a gram of each of the three. */
const ROUNDED_AWAY = 9;

/**
 * `grams` as a form proposes them: whole, and no less than `target` for their rounding, carbohydrate taking what that
 * took away. At the least target a body may be given, grams a few kcal under it would be refused.
 */
export function proposedGrams(grams: Macros, target: number | null): Macros {
  const protein = Math.round(grams.protein);
  const fat = Math.round(grams.fat);
  const carbs = Math.round(grams.carbs);
  const short = (target ?? 0) - (protein * 4 + fat * 9 + carbs * 4);
  return {
    protein,
    fat,
    carbs: short > 0 && short < ROUNDED_AWAY ? carbs + Math.ceil(short / 4) : carbs,
  };
}

/**
 * Protein, fat and carbohydrate in grams that stand, whole grams inside what any day may hold (`MacroGrams`); the
 * body's own bounds are the API's to say, which the form words under the fields (`gramsRefusalOf`), as the part
 * `grams` of the form. They begin with the grams the profile keeps, or else with what its targets come to now.
 */
function StandingGramsFields({
  first,
  band,
  errorOf,
}: {
  first: Macros | null;
  /** The diet holds carbohydrate in a band (keto, low-carb): the grams keep to none, which is said. */
  band: boolean;
  errorOf?: ErrorOf;
}) {
  const t = useTranslations('profile');
  const parts = [
    { part: 'protein', name: 'macroGramsProtein', label: 'gramsProtein', min: 10, max: 1200 },
    { part: 'fat', name: 'macroGramsFat', label: 'gramsFat', min: 5, max: 500 },
    { part: 'carbs', name: 'macroGramsCarbs', label: 'gramsCarbs', min: 0, max: 1000 },
  ] as const;
  return (
    <div className="space-y-2 sm:col-span-2">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {parts.map(({ part, name, label, min, max }) => (
          <Field key={part} label={t(label)}>
            <Input
              name={name}
              type="number"
              inputMode="numeric"
              required
              min={min}
              max={max}
              step={1}
              defaultValue={first?.[part] ?? ''}
            />
          </Field>
        ))}
      </div>
      {errorOf?.('grams') && (
        <p role="alert" className="text-sm text-destructive">
          {errorOf('grams')}
        </p>
      )}
      {band && <p className="text-xs text-muted-foreground">{t('gramsBand')}</p>}
    </div>
  );
}

/**
 * The diet, and with `meals` the number of meals a day. With the meals, each
 * diet is marked when the catalogue has no recipe, or few, for one of that
 * many meals, and the chosen pair gets a line saying what that means for a
 * plan. The custom diet asks for its split: how much of a day's energy comes
 * from protein, fat and carbohydrate.
 */
export function DietFields({
  diet: firstDiet,
  limitsOn = false,
  mealCount: firstMealCount,
  split: firstSplit,
  perKg: firstPerKg = null,
  grams: firstGrams = null,
  kinds: firstKinds,
  gramsNow = null,
  target = null,
  weightKg = null,
  meals = true,
  errorOf,
  onDietChange,
  onFieldsShown,
}: {
  diet: DietType;
  /** The form writes a profile: keto and low-carb say that they switch on its limits of fibre and saturated fat. */
  limitsOn?: boolean;
  mealCount?: number;
  split: MacroSplit | null;
  /** The protein per kilogram the profile keeps; null for the way of the split. */
  perKg?: number | null;
  /** The grams that stand the profile keeps (`Profile.macroGrams`); null where it keeps none. */
  grams?: MacroGrams | null;
  /** The grams the targets the form shows come to now: what a switch to grams that stand begins with. */
  gramsNow?: Macros | null;
  /** The day's calorie target the form's figures come to, and the weight they hold: what grams are worked out at. */
  target?: number | null;
  weightKg?: number | null;
  meals?: boolean;
  errorOf?: ErrorOf;
  /** Told of every diet chosen, for what beside the fields follows it. */
  onDietChange?: (diet: DietType) => void;
  /** Told once the fields of one's own targets are in the form, so that it reads them. */
  onFieldsShown?: () => void;
  /**
   * How the profile's macros are judged (`Profile.macroKinds`), the lists of which the form shows under the targets'
   * way (`MacroKindsFields`); none where it writes no profile (the calculator).
   */
  kinds?: MacroKinds | null;
}) {
  const t = useTranslations('profile');
  const tCatalogue = useTranslations('catalogue');
  const tDiet = useTranslations('enums.dietType');
  const config = useConfig().data;
  const supply = config?.catalogue.supply;
  // The fields stay the form's own; these follow them for the marks.
  const [diet, setDiet] = useState(firstDiet);
  const [mealCount, setMealCount] = useState(firstMealCount ?? 3);
  // The way the targets are set: the diet's (on the custom diet its own split), or grams that stand.
  const [way, setWay] = useState<'diet' | 'grams'>(firstGrams ? 'grams' : 'diet');
  // The grams the targets came to as another diet was chosen: a switch to grams begins with them while the figures of
  // the diet chosen are still being worked out (the custom diet's split is fetched first).
  const [before, setBefore] = useState<Macros | null>(null);
  const diets: readonly DietType[] = [...NAMED_DIETS, 'custom'];
  // What a day of the diet chosen aims at, unless grams that stand are the targets, and its caution: said under the
  // fields, and read with the choice.
  const aims = diet === 'custom' || way === 'grams' ? undefined : config?.plans.splits[diet];
  const caution = DIET_CAUTIONS[diet];
  const switchesOn = limitsOn && CARB_CEILING_DIETS.has(diet);
  const aboutId = useId();
  useEffect(() => {
    void loadOwnTargets();
  }, []);
  return (
    <>
      <Field label={t('dietType')} error={errorOf?.('dietType')}>
        <select
          name="dietType"
          className={selectClass}
          defaultValue={firstDiet}
          aria-describedby={aims || caution || switchesOn ? aboutId : undefined}
          onChange={(e) => {
            if (gramsNow) setBefore(proposedGrams(gramsNow, target));
            setDiet(e.target.value as DietType);
            onDietChange?.(e.target.value as DietType);
          }}
        >
          {diets.map((d) => {
            const level = meals ? supplyOf(supply, d, mealCount)?.level : undefined;
            return (
              <option key={d} value={d}>
                {level === 'none'
                  ? tCatalogue('dietNone', { diet: tDiet(d) })
                  : level === 'thin'
                    ? tCatalogue('dietThin', { diet: tDiet(d) })
                    : tDiet(d)}
              </option>
            );
          })}
        </select>
      </Field>
      {meals && (
        <>
          <Field label={t('mealsPerDay')} error={errorOf?.('mealCount')}>
            <Input
              name="mealCount"
              type="number"
              inputMode="numeric"
              required
              min={2}
              max={5}
              defaultValue={firstMealCount ?? 3}
              onChange={(e) => setMealCount(e.target.valueAsNumber)}
            />
          </Field>
          <SupplyNote diet={diet} mealCount={mealCount} className="sm:col-span-2" />
        </>
      )}
      {(aims || caution || switchesOn) && (
        <div id={aboutId} className="space-y-1 text-xs text-muted-foreground sm:col-span-2">
          {aims && (
            <p>
              {t('dietAims', { ...aims, ceiling: CARB_CEILING_DIETS.has(diet) ? 'yes' : 'no' })}
            </p>
          )}
          {switchesOn && <p>{t('dietLimitsOn')}</p>}
          {caution && <p>{t(`dietCaution.${caution}`)}</p>}
        </div>
      )}
      <TargetsWayChoice diet={diet} way={way} onChange={setWay} />
      {way === 'grams' && (
        <StandingGramsFields
          first={firstGrams ?? (gramsNow ? proposedGrams(gramsNow, target) : before)}
          band={CARB_CEILING_DIETS.has(diet)}
          errorOf={errorOf}
        />
      )}
      {way === 'diet' && diet === 'custom' && (
        <OwnTargetsFields
          split={firstSplit}
          perKg={firstPerKg}
          target={target}
          weightKg={weightKg}
          errorOf={errorOf}
          onShown={onFieldsShown}
        />
      )}
      {firstKinds !== undefined && (
        <MacroKindsFields
          first={firstKinds}
          diet={diet}
          bandRulesCarbs={way === 'diet' && CARB_CEILING_DIETS.has(diet)}
        />
      )}
    </>
  );
}

/** The kinds the lists offer: protein an aim or a least, fat and carbohydrate an aim or a most. */
const KIND_CHOICES = {
  protein: ['aim', 'least'],
  fat: ['aim', 'most'],
  carbs: ['aim', 'most'],
} as const satisfies { [M in keyof MacroKinds]: readonly MacroKinds[M][] };

/**
 * How each macro's target is judged (`MacroKinds`), as three short lists under the targets' way, "cel" unless the
 * profile keeps another. On keto and low-carb with the diet's targets the band rules carbohydrate: in place of its list
 * a line says so, and what the profile keeps of it stays (`kindsIn`).
 */
function MacroKindsFields({
  first,
  diet,
  bandRulesCarbs,
}: {
  first: MacroKinds | null;
  diet: DietType;
  bandRulesCarbs: boolean;
}) {
  const t = useTranslations('profile.kinds');
  const id = useId();
  // The lists stay the form's own; these follow them for the line on a plant diet.
  const [kinds, setKinds] = useState<MacroKinds>({
    protein: first?.protein ?? 'aim',
    fat: first?.fat ?? 'aim',
    carbs: first?.carbs ?? 'aim',
  });
  // A plant diet holds all three limits on fewer dishes: some of its days come out a few grams over (pass j3g on A).
  const plantLimits =
    PLANT_DIETS.has(diet) &&
    kinds.protein === 'least' &&
    kinds.fat === 'most' &&
    kinds.carbs === 'most';
  return (
    <fieldset className="sm:col-span-2" aria-describedby={`${id}-hint`}>
      <legend className="text-sm font-medium">{t('title')}</legend>
      <div className="mt-1.5 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {(['protein', 'fat', 'carbs'] as const).map((macro) =>
          macro === 'carbs' && bandRulesCarbs ? (
            <div key={macro} className="space-y-1.5 text-sm">
              <p className="font-medium">{t(macro)}</p>
              <p className="text-xs text-muted-foreground">{t('band')}</p>
            </div>
          ) : (
            <Field key={macro} label={t(macro)}>
              <select
                name={KIND_FIELDS[macro]}
                className={selectClass}
                defaultValue={first?.[macro] ?? 'aim'}
                onChange={(e) =>
                  setKinds((now) => ({
                    ...now,
                    [macro]: e.target.value as MacroKinds[typeof macro],
                  }))
                }
              >
                {KIND_CHOICES[macro].map((kind) => (
                  <option key={kind} value={kind}>
                    {t(kind)}
                  </option>
                ))}
              </select>
            </Field>
          ),
        )}
      </div>
      <p id={`${id}-hint`} className="mt-1.5 text-xs text-muted-foreground">
        {t('hint')}
      </p>
      {plantLimits && <p className="mt-1 text-xs text-muted-foreground">{t('plant')}</p>}
    </fieldset>
  );
}
