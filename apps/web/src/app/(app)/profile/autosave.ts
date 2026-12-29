// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActivityLevel,
  DietType,
  LabelLimits,
  Profile,
  ProfilePatch,
  ProfilePreferencesPatch,
  Sex,
  WeeklyLossTarget,
  WeightReminderCadence,
  WeightUnit,
} from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { pressOver } from '@/lib/press';
import { useErrorText } from '@/lib/use-error-text';
import { weightIn } from '@/lib/weight-unit';
import {
  A_FIRST_SPLIT,
  OWN_TARGETS_REFUSED,
  gramsIn,
  gramsRefusalOf,
  kindsIn,
  ownTargetsProblem,
  proteinPerKgIn,
  splitIn,
} from '@/lib/own-targets-form';
import { weekKindsIn } from '@/components/week-kinds-field';
import { kindLimitsIn } from './kind-limit-fields';
import { labelLimitsIn } from './label-limit-fields';

/*
 * A profile's form that keeps each change as it is made, with no button to
 * press: a choice, a box and a switch the moment they change, a field typed
 * into once it is left. Each change is sent alone, by itself: what the form
 * does not change of the profile, its preferences above all, stays as the
 * profile has it, whoever changed it meanwhile. The changes go one after
 * another, in the order they were made.
 */

/** The part of a profile one field of its form changes: what is kept together goes together. */
type Part =
  | 'name'
  | 'age'
  | 'sex'
  | 'heightCm'
  | 'weight'
  | 'activityLevel'
  | 'weeklyLossTarget'
  | 'targetWeight'
  | 'targetWeightBy'
  | 'mealShares'
  | 'waterTracking'
  | 'waterTarget'
  | 'manualCalorieTarget'
  | 'weightReminderCadence'
  | 'cookingReminders'
  | 'waterReminders'
  | 'diaryReminders'
  | 'diaryReminderHour'
  | 'use'
  | 'targetsWay'
  | 'grams'
  | 'kinds'
  | 'week'
  | 'dietType'
  | 'mealCount'
  | 'split'
  | 'maxConsecutiveDaysSameMeal'
  | 'maxTimesPerWeekSameMeal'
  | 'inventoryBiasResetEvery'
  | 'kindLimits'
  | 'labelSalt'
  | 'labelFiber'
  | 'labelSaturatedFat'
  | 'labelSugars';

const PARTS_BY_NAME: Record<string, Part> = {
  splitProtein: 'split',
  splitFat: 'split',
  splitCarbs: 'split',
  customWay: 'split',
  gramsProtein: 'split',
  gramsFat: 'split',
  gramsCarbs: 'split',
  customProteinPerKg: 'split',
  perKgFat: 'split',
  macroGramsProtein: 'grams',
  macroGramsFat: 'grams',
  macroGramsCarbs: 'grams',
  kindProtein: 'kinds',
  kindFat: 'kinds',
  kindCarbs: 'kinds',
  week0: 'week',
  week1: 'week',
  week2: 'week',
  week3: 'week',
  week4: 'week',
  week5: 'week',
  week6: 'week',
  maxMealsPerDaySameKind: 'kindLimits',
  maxMealsPerWeekSameKind: 'kindLimits',
  kindLimitKind: 'kindLimits',
  kindLimitPerDay: 'kindLimits',
  kindLimitPerWeek: 'kindLimits',
  saltAtMost: 'labelSalt',
  saltAtMostOn: 'labelSalt',
  fiberAtLeast: 'labelFiber',
  fiberAtLeastOn: 'labelFiber',
  saturatedFatAtMost: 'labelSaturatedFat',
  saturatedFatAtMostOn: 'labelSaturatedFat',
  sugarsAtMost: 'labelSugars',
  sugarsAtMostOn: 'labelSugars',
};

/**
 * The limit of a label each part of them is: a change of one is sent alone, so that one a change of the diet switched
 * on meanwhile (keto, low-carb) is not sent back as it was.
 */
export const LABEL_LIMIT_PARTS = {
  labelSalt: 'saltAtMost',
  labelFiber: 'fiberAtLeast',
  labelSaturatedFat: 'saturatedFatAtMost',
  labelSugars: 'sugarsAtMost',
} as const satisfies Partial<Record<Part, keyof LabelLimits>>;
const OWN_PARTS: ReadonlySet<string> = new Set<Part>([
  'name',
  'age',
  'sex',
  'heightCm',
  'weight',
  'activityLevel',
  'weeklyLossTarget',
  'targetWeight',
  'targetWeightBy',
  'mealShares',
  'waterTracking',
  'waterTarget',
  'manualCalorieTarget',
  'weightReminderCadence',
  'cookingReminders',
  'waterReminders',
  'diaryReminders',
  'diaryReminderHour',
  'use',
  'targetsWay',
  'dietType',
  'mealCount',
  'maxConsecutiveDaysSameMeal',
  'maxTimesPerWeekSameMeal',
  'inventoryBiasResetEvery',
]);

/** The part of the profile a field of the form, by its name, changes; none for a field that is no part of it. */
function partOf(name: string): Part | undefined {
  return PARTS_BY_NAME[name] ?? (OWN_PARTS.has(name) ? (name as Part) : undefined);
}

/** What a change sends: some parts of the profile, or some of its preferences. */
type Change =
  { to: 'profile'; patch: ProfilePatch } | { to: 'preferences'; patch: ProfilePreferencesPatch };

/** A number of a field; null for one left empty. */
const numberOrNull = (field: FormDataEntryValue | null): number | null =>
  field === null || String(field).trim() === '' ? null : Number(field);

/**
 * What a part of the form holds, as the change of the profile that keeps it.
 * `kept` is the profile as it is kept now. Null where the part holds nothing
 * that could be kept: a split that does not add up.
 */
function changeOf(part: Part, fields: FormData, kept: Profile, unit: WeightUnit): Change | null {
  const own = (patch: ProfilePatch): Change => ({ to: 'profile', patch });
  const preferences = (patch: ProfilePreferencesPatch): Change => ({ to: 'preferences', patch });
  switch (part) {
    case 'name':
      return own({ name: String(fields.get('name')).trim() });
    case 'age':
      return own({ age: Number(fields.get('age')) });
    case 'heightCm':
      return own({ heightCm: Number(fields.get('heightCm')) });
    case 'mealCount':
      return own({ mealCount: Number(fields.get('mealCount')) });
    case 'sex':
      return own({ sex: (fields.get('sex') as Sex | '') || null });
    case 'weight':
      return own({
        weightKg: weightIn(fields.get('weight'), kept.weightKg, unit) ?? kept.weightKg,
      });
    case 'targetWeight':
      return own({
        targetWeightKg: weightIn(fields.get('targetWeight'), kept.targetWeightKg, unit),
      });
    case 'targetWeightBy':
      return own({ targetWeightBy: String(fields.get('targetWeightBy') ?? '') || null });
    case 'activityLevel':
      return own({ activityLevel: fields.get('activityLevel') as ActivityLevel });
    case 'weeklyLossTarget':
      return own({
        weeklyLossTarget: (fields.get('weeklyLossTarget') as WeeklyLossTarget | '') || null,
      });
    case 'waterTracking':
      return own({ waterTracking: fields.get('waterTracking') === 'on' });
    case 'mealShares':
      return own({ mealShares: fields.get('mealShares') === 'on' });
    case 'cookingReminders':
      return own({ cookingReminders: fields.get('cookingReminders') === 'on' });
    case 'waterReminders':
      return own({ waterReminders: fields.get('waterReminders') === 'on' });
    case 'diaryReminders':
      return own({ diaryReminders: fields.get('diaryReminders') === 'on' });
    case 'diaryReminderHour':
      return own({ diaryReminderHour: Number(fields.get('diaryReminderHour')) });
    case 'use':
      return own({ diaryOnly: fields.get('use') === 'diary' });
    case 'targetsWay':
      // Grams that stand, as the fields show them once chosen; back to the diet's way, the custom diet's own split
      // as the profile keeps it, which leaves the grams.
      if (fields.get('targetsWay') === 'grams') return own({ macroGrams: gramsIn(fields, null) });
      return own(
        fields.get('dietType') === 'custom'
          ? {
              customMacroSplit: kept.customMacroSplit ?? A_FIRST_SPLIT,
              ...(kept.customProteinPerKg != null
                ? { customProteinPerKg: kept.customProteinPerKg }
                : {}),
            }
          : { macroGrams: null },
      );
    case 'grams':
      return own({ macroGrams: gramsIn(fields, null) });
    case 'kinds':
      return own({ macroKinds: kindsIn(fields, kept.macroKinds) });
    case 'week':
      return own({ weekKinds: weekKindsIn(fields, kept.weekKinds) });
    case 'waterTarget':
      return own({ waterTargetMl: numberOrNull(fields.get('waterTarget')) });
    case 'manualCalorieTarget':
      return own({ manualCalorieTarget: numberOrNull(fields.get('manualCalorieTarget')) });
    case 'weightReminderCadence':
      return own({
        weightReminderCadence: fields.get('weightReminderCadence') as WeightReminderCadence,
      });
    case 'dietType': {
      const dietType = fields.get('dietType') as DietType;
      // The custom diet comes with its split: the one the profile keeps, or the one the form begins with.
      return own(
        dietType === 'custom'
          ? {
              dietType,
              customMacroSplit: kept.customMacroSplit ?? A_FIRST_SPLIT,
              // A split named alone is the split's way: protein per kilogram the profile keeps goes with it.
              ...(kept.customProteinPerKg != null
                ? { customProteinPerKg: kept.customProteinPerKg }
                : {}),
            }
          : { dietType },
      );
    }
    case 'split':
      return ownTargetsProblem(fields) === null ? own(ownTargetsIn(fields)) : null;
    case 'maxConsecutiveDaysSameMeal':
      return preferences({ maxConsecutiveDaysSameMeal: Number(fields.get(part)) });
    case 'maxTimesPerWeekSameMeal':
      return preferences({ maxTimesPerWeekSameMeal: Number(fields.get(part)) });
    case 'inventoryBiasResetEvery':
      return preferences({ inventoryBiasResetEvery: Number(fields.get(part)) });
    case 'kindLimits':
      return preferences(kindLimitsIn(fields));
    case 'labelSalt':
    case 'labelFiber':
    case 'labelSaturatedFat':
    case 'labelSugars': {
      const limit = LABEL_LIMIT_PARTS[part];
      return preferences({ labelLimits: { [limit]: labelLimitsIn(fields)[limit] } });
    }
  }
}

/** How often a change that met no connection is sent again while the form is open. */
const SEND_AGAIN_MS = 5_000;

/** Whether a change never reached the server: no connection, as opposed to the server refusing it. */
const unreached = (error: unknown): boolean =>
  error instanceof ApiClientError && error.status === 0;

/** Whether a field takes its change the moment it is made: a choice, a box, a switch. A field typed into waits until it is left. */
const changesAtOnce = (field: HTMLInputElement | HTMLSelectElement): boolean =>
  field instanceof HTMLSelectElement || field.type === 'checkbox' || field.type === 'radio';

export interface Autosave {
  /** What the form says of its changes: being kept, kept, one of them refused, or one that met no connection. */
  status: 'idle' | 'saving' | 'saved' | 'failed' | 'offline';
  /** Why the part a field changes was not kept, where it was not; by the part's name. */
  errorOf: (part: string) => string | undefined;
  /** For the form: a change of a field. */
  onChange: (event: React.FormEvent<HTMLFormElement>) => void;
  /** For the form: a field left. */
  onBlur: (event: React.FocusEvent<HTMLFormElement>) => void;
  /** For the form: Enter in a field keeps what it holds, as leaving it would. */
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  /** A part changed without an event of a field of its own (a row of exceptions taken away): kept once the form shows it. */
  changed: (part: Part) => void;
  /** Keeps what the field being typed in holds, and waits for every change on its way; whether all of them were kept. */
  settle: () => Promise<boolean>;
}

/**
 * The changes of the form of `profile` as they are made: nothing while there
 * is no profile, as for a form that makes a new one. `form` is the form;
 * `onKept` hears the profile as each change left it.
 */
export function useAutosave(
  profile: Profile | null,
  unit: WeightUnit,
  form: React.RefObject<HTMLFormElement | null>,
  onKept: (profile: Profile) => void,
): Autosave {
  const t = useTranslations('profile');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const kept = useRef(profile);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const typed = useRef(new Set<Part>());
  // The parts not kept, as the changes on their way leave them: what the form shows of them follows.
  const notKept = useRef(new Set<Part>());
  // The parts whose change met no connection: said once for the form, and sent again while it is open.
  const offline = useRef(new Set<Part>());
  const [unsent, setUnsent] = useState(false);
  // Whether a sending again is on its way, so that a slow network does not pile them up.
  const again = useRef(false);
  const [sending, setSending] = useState(0);
  const [errors, setErrors] = useState<ReadonlyMap<Part, string>>(new Map());
  const [savedOnce, setSavedOnce] = useState(false);
  // The form of another profile begins with nothing typed, nothing on its way and nothing refused.
  const [of, setOf] = useState(profile?.id);
  if (of !== profile?.id) {
    setOf(profile?.id);
    setErrors(new Map());
    setSavedOnce(false);
    setUnsent(false);
  }
  useEffect(() => {
    kept.current = profile;
    typed.current.clear();
    notKept.current.clear();
    offline.current.clear();
    // Only another profile begins again: the same one comes back as each change leaves it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  /** A part whose change was answered, or refused before it went, no longer waits for a connection. */
  const reached = useCallback((part: Part) => {
    offline.current.delete(part);
    if (offline.current.size === 0) setUnsent(false);
  }, []);

  /** Why the fields of `part` cannot be kept as they are: the first that holds what it may not. */
  const refusalOf = useCallback(
    (part: Part): string | undefined => {
      const fields = [...(form.current?.elements ?? [])].filter(
        (field): field is HTMLInputElement =>
          (field instanceof HTMLInputElement || field instanceof HTMLSelectElement) &&
          !field.disabled &&
          partOf(field.name) === part,
      );
      const wrong = fields.find((field) => !field.checkValidity());
      if (!wrong) return undefined;
      if (wrong.validity.valueMissing || wrong.validity.patternMismatch)
        return t('autosave.required');
      // The bounds as numbers, said as the language writes them.
      const bounds = { min: Number(wrong.min), max: Number(wrong.max) };
      if (wrong.validity.stepMismatch)
        return Number(wrong.step) === 1
          ? t('autosave.whole', bounds)
          : t('autosave.steps', { ...bounds, step: Number(wrong.step) });
      return t('autosave.between', bounds);
    },
    [form, t],
  );

  /** The parts the form shows fields of, as it is now: one hidden or switched off holds nothing to mend. */
  const partsShown = useCallback(
    (): ReadonlySet<Part | undefined> =>
      new Set(
        ([...(form.current?.elements ?? [])] as HTMLInputElement[])
          .filter((field) => !field.disabled && !field.closest('.hidden'))
          .map((field) => partOf(field.name)),
      ),
    [form],
  );

  const keep = useCallback(
    (changedPart: Part) => {
      // The change as it is made: of the profile whose form this is now, read from the form as it is now, whatever
      // form is open by the time it is sent.
      const profile = kept.current;
      if (!profile) return;
      const fields = form.current ? new FormData(form.current) : null;
      // Grams chosen as the way of the targets are the grams: refused, mended and kept as one part.
      const part =
        changedPart === 'targetsWay' && fields?.get('targetsWay') === 'grams'
          ? 'grams'
          : changedPart;
      if (part !== changedPart) {
        notKept.current.delete(changedPart);
        reached(changedPart);
      }
      const refused = refusalOf(part);
      const change = fields && !refused ? changeOf(part, fields, profile, unit) : null;
      if (!change) {
        notKept.current.add(part);
        reached(part);
        const problem = fields ? ownTargetsProblem(fields) : null;
        const why = refused ?? t(OWN_TARGETS_REFUSED[problem ?? 'sum']);
        // A field is left by a press as often as not, of a button under it: the line that says why waits for its click.
        void pressOver().then(() => {
          if (notKept.current.has(part)) setErrors((now) => new Map(now).set(part, why));
        });
        return;
      }
      /** Whether the form open is still that profile's: an answer for another one changes no other's form. */
      const stillOpen = (): boolean => kept.current?.id === profile.id;
      queue.current = queue.current.then(async () => {
        setSending((n) => n + 1);
        try {
          const answer = await api
            .request<Profile>(
              change.to === 'profile'
                ? `/profiles/${profile.id}`
                : `/profiles/${profile.id}/preferences`,
              // Kept even when the page is being left: a field is left as the page goes too.
              { method: 'PATCH', body: JSON.stringify(change.patch), keepalive: true },
            )
            // A line it adds to the form or takes away moves no button from under a press.
            .finally(pressOver);
          qc.setQueryData<Profile[]>(['profiles'], (shown) =>
            shown?.map((other) => (other.id === answer.id ? answer : other)),
          );
          void qc.invalidateQueries({ queryKey: ['calories'] });
          if (!stillOpen()) return;
          kept.current = answer;
          onKept(answer);
          notKept.current.delete(part);
          reached(part);
          setErrors((now) => {
            if (!now.has(part)) return now;
            const next = new Map(now);
            next.delete(part);
            return next;
          });
          setSavedOnce(true);
        } catch (error) {
          // Nothing is left to mend or to send again of a part whose fields another choice has taken out of the form.
          if (!stillOpen() || !partsShown().has(part)) return;
          notKept.current.add(part);
          if (unreached(error)) {
            // No connection: the form says so once, the field says nothing, and the change goes again.
            offline.current.add(part);
            setUnsent(true);
            setErrors((now) => {
              if (!now.has(part)) return now;
              const next = new Map(now);
              next.delete(part);
              return next;
            });
            return;
          }
          reached(part);
          // Grams the API refused are said by their bound, not by the names of their fields.
          const bounds = gramsRefusalOf(error);
          const said =
            bounds.length > 0
              ? bounds.map((bound) => t(bound.key, bound.values)).join(' ')
              : errorText(error, t('autosave.notKept'));
          setErrors((now) => new Map(now).set(part, said));
        } finally {
          setSending((n) => n - 1);
        }
      });
    },
    [errorText, form, onKept, partsShown, qc, reached, refusalOf, t, unit],
  );

  /** Sends once more every change that met no connection, unless the last sending again is still on its way. */
  const sendAgain = useCallback(() => {
    if (again.current || offline.current.size === 0) return;
    again.current = true;
    for (const part of [...offline.current]) keep(part);
    void queue.current.finally(() => {
      again.current = false;
    });
  }, [keep]);

  // As long as the form is open, a change that met no connection is sent again every little while.
  useEffect(() => {
    if (!unsent) return;
    const timer = setInterval(sendAgain, SEND_AGAIN_MS);
    return () => clearInterval(timer);
  }, [unsent, sendAgain]);

  /**
   * A part kept once the form shows what the change made of it: a box that shows a field, a row taken away. What was
   * refused of a part whose fields the change took out of the form (a split that did not add up, once another diet is
   * chosen) goes with them: there is nothing to mend.
   */
  const changed = useCallback(
    (part: Part) => {
      setTimeout(() => {
        keep(part);
        const shown = partsShown();
        for (const gone of [...notKept.current].filter((one) => !shown.has(one))) {
          notKept.current.delete(gone);
          reached(gone);
          setErrors((now) => new Map([...now].filter(([refused]) => refused !== gone)));
        }
      }, 0);
    },
    [keep, partsShown, reached],
  );

  /**
   * What was refused of `part` read again as the form holds it now, with nothing sent: a valid part is no longer
   * refused, a wrong one says why. A part that was not refused stays as it is.
   */
  const recheck = useCallback(
    (part: Part) => {
      const fields = form.current ? new FormData(form.current) : null;
      const refused = refusalOf(part);
      const problem = part === 'split' && fields ? ownTargetsProblem(fields) : null;
      setErrors((now) => {
        if (!now.has(part)) return now;
        const next = new Map(now);
        if (refused || problem) next.set(part, refused ?? t(OWN_TARGETS_REFUSED[problem!]));
        else {
          next.delete(part);
          notKept.current.delete(part);
        }
        return next;
      });
    },
    [form, refusalOf, t],
  );

  const onChange = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      const field = event.target as HTMLInputElement | HTMLSelectElement;
      // How the split is typed changes none of its figures: what was refused of it is read again once the form shows
      // the other fields, and nothing is sent.
      if (field.name === 'customUnit') {
        setTimeout(() => recheck('split'), 0);
        return;
      }
      const part = partOf(field.name);
      if (!part) return;
      if (changesAtOnce(field)) changed(part);
      else typed.current.add(part);
    },
    [changed, recheck],
  );

  const keepTyped = useCallback(
    (part: Part | undefined) => {
      if (!part || !typed.current.has(part)) return;
      typed.current.delete(part);
      keep(part);
    },
    [keep],
  );

  const onBlur = useCallback(
    (event: React.FocusEvent<HTMLFormElement>) => {
      const field = event.target as unknown as HTMLInputElement;
      keepTyped(partOf(field.name ?? ''));
    },
    [keepTyped],
  );

  const onSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      for (const part of [...typed.current]) keepTyped(part);
    },
    [keepTyped],
  );

  const settle = useCallback(async () => {
    for (const part of [...typed.current]) keepTyped(part);
    // What met no connection goes once more at once.
    for (const part of [...offline.current]) keep(part);
    await queue.current;
    return notKept.current.size === 0;
  }, [keep, keepTyped]);

  // What is typed and not yet kept is kept as the page goes, and what met no connection is sent once more: a tab
  // closed, the browser sent elsewhere.
  useEffect(() => {
    const leaving = () => {
      for (const part of [...typed.current]) keepTyped(part);
      for (const part of [...offline.current]) keep(part);
    };
    window.addEventListener('pagehide', leaving);
    return () => window.removeEventListener('pagehide', leaving);
  }, [keep, keepTyped]);

  const status =
    sending > 0
      ? 'saving'
      : unsent
        ? 'offline'
        : errors.size > 0
          ? 'failed'
          : savedOnce
            ? 'saved'
            : 'idle';
  return {
    status,
    errorOf: (part) => errors.get(part as Part),
    onChange,
    onBlur,
    onSubmit,
    changed,
    settle,
  };
}

/**
 * The custom diet's targets a form holds, as a change sends them: the split,
 * and protein per kilogram where the form sets protein so. A split named
 * alone is the split's way, so the split's way sends nothing more.
 */
function ownTargetsIn(
  fields: FormData,
): Pick<ProfilePatch, 'customMacroSplit' | 'customProteinPerKg'> {
  const perKg = proteinPerKgIn(fields, null);
  return {
    customMacroSplit: splitIn(fields, null),
    ...(perKg !== null ? { customProteinPerKg: perKg } : {}),
  };
}
