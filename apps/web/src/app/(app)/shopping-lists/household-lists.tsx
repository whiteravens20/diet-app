// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { HouseholdList, MealPlanPage, Profile } from '@diet-app/shared';
import { api } from '@/lib/api';
import { localDate } from '@/lib/http';
import { useAmount } from '@/lib/ingredient-format';
import { dayAfter } from '@/lib/plan-dates';
import { useErrorText } from '@/lib/use-error-text';
import { useFormat } from '@/lib/use-format';
import { useLanding } from '@/lib/use-landing';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { FootCard, Outcome } from '@/components/foot';
import { ReadsFailed, unread } from '@/components/load-failed';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { ListView, type RowPatch } from './list-view';

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

/** What marks a change of a row of a household list among the requests on their way. */
const ROW_CHANGE = ['household-list-item'];

/** The button that opens the form of a new list, where the focus goes back once it closes. */
const NEW_LIST = 'new-household-list';

/** A tick and nothing with it: the one change of a row the page can show before the server has it. */
const plainTick = (patch: RowPatch): boolean | undefined =>
  Object.keys(patch).length === 1 ? patch.checked : undefined;

/** The household lists with one row ticked, or not. */
const withTick = (
  lists: HouseholdList[] | undefined,
  id: string,
  itemId: string,
  checked: boolean,
): HouseholdList[] | undefined =>
  lists?.map((list) =>
    list.id !== id
      ? list
      : {
          ...list,
          groups: list.groups.map((group) => ({
            ...group,
            items: group.items.map((item) => (item.id === itemId ? { ...item, checked } : item)),
          })),
        },
  );

/** The last day of a plan. */
const lastDay = (plan: MealPlanPage['items'][number]): string =>
  dayAfter(plan.startDate, plan.durationDays - 1);

/**
 * What a household list is first made of, where the page asks for one: the days, and the plan chosen of each profile
 * (null for none). The page mounts the section anew for each (`key`).
 */
export interface HouseholdPreset {
  key: number;
  from: string;
  to: string;
  chosen: Record<string, string | null>;
}

/**
 * The household lists of the account: one list from the plans of several
 * profiles for the same days, each plan's own list a part of it. Made here
 * with the days and a plan of each profile; shown as one list whose rows say
 * what each profile needs of them.
 */
export function HouseholdLists({
  profiles,
  open,
  onFold,
  opened,
  onOpen,
  preset = null,
}: {
  profiles: Profile[];
  /** Whether the section is open: it is folded under the plan's list until it is asked for. */
  open: boolean;
  onFold: (open: boolean) => void;
  /** The household list shown, if any. */
  opened: string | null;
  onOpen: (id: string | null) => void;
  /** The form opened on these days and plans: a plan made together proposes the household list of both. */
  preset?: HouseholdPreset | null;
}) {
  const t = useTranslations('householdLists');
  const tLists = useTranslations('shoppingLists');
  const tCommon = useTranslations('common');
  const tDiet = useTranslations('enums.dietType');
  const tCategory = useTranslations('enums.category');
  const fmt = useFormat();
  const errorText = useErrorText();
  const formatItemQty = useAmount();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  /** The form of a new list, where it is open: each opening is one of its own. */
  const [making, setMaking] = useState<object | null>(() => (preset === null ? null : {}));
  const land = useLanding();
  const inSight = useRef(false);
  const [from, setFrom] = useState(() => preset?.from ?? localDate());
  const [to, setTo] = useState(() => preset?.to ?? dayAfter(localDate(), 6));
  /** The plan chosen of each profile: undefined until the user chooses, null for none. */
  const [chosen, setChosen] = useState<Record<string, string | null>>(() => preset?.chosen ?? {});

  const households = useQuery({
    queryKey: ['household-lists'],
    queryFn: () => api.get<HouseholdList[]>('/household-lists'),
    // Read once the section is opened: folded, it shows nothing of them.
    enabled: open,
  });
  const all = households.data ?? [];
  const shown = all.find((list) => list.id === opened) ?? null;

  // The plans of every profile, as the page reads those of the one it shows.
  const plans = useQueries({
    queries: profiles.map((profile) => ({
      queryKey: ['meal-plans', profile.id],
      queryFn: () => api.get<MealPlanPage>(`/meal-plans?profileId=${profile.id}&pageSize=50`),
      enabled: making !== null,
    })),
  });
  // Of each profile, the plans that have a day of the days: the one that begins last first, as the API gives them.
  const covering = profiles.map((profile, index) => ({
    profile,
    plans: (plans[index]?.data?.items ?? []).filter(
      (plan) => plan.startDate <= to && lastDay(plan) >= from,
    ),
  }));
  const choiceOf = (profileId: string, offered: MealPlanPage['items']): string | null => {
    const picked = chosen[profileId];
    if (picked === undefined) return offered[0]?.id ?? null;
    return picked !== null && offered.some((plan) => plan.id === picked) ? picked : null;
  };
  const planIds = covering.flatMap(({ profile, plans: offered }) => {
    const id = choiceOf(profile.id, offered);
    return id ? [id] : [];
  });

  /** What a household list changes besides itself: the plans' lists it replaced, the pantries, the days on a list. */
  const touched = (): void => {
    void qc.invalidateQueries({ queryKey: ['shopping-lists'] });
    void qc.invalidateQueries({ queryKey: ['inventory'] });
    void qc.invalidateQueries({ queryKey: ['meal-plans'] });
    void qc.invalidateQueries({ queryKey: ['meal-plan'] });
  };

  const make = useMutation({
    // `again` is the list made again, which the new one replaces; none for a list of the form.
    mutationFn: ({
      planIds: ids,
      fromDate,
      toDate,
    }: {
      planIds: string[];
      fromDate: string;
      toDate: string;
      again?: string;
    }) => api.post<HouseholdList>('/household-lists', { planIds: ids, fromDate, toDate }),
    onMutate: () => {
      setError(null);
      return making;
    },
    onSuccess: (list, { again }, form) => {
      qc.setQueryData<HouseholdList[]>(['household-lists'], (was) => [
        list,
        ...(was ?? []).filter((other) => other.id !== list.id && other.id !== again),
      ]);
      void qc.invalidateQueries({ queryKey: ['household-lists'] });
      touched();
      if (again !== undefined) {
        // Made again, it is open where the one it replaced still was, and leaves the form of a new one as it is.
        if (opened === again) onOpen(list.id);
        land(NEW_LIST);
        return;
      }
      // A form opened meanwhile stays, with what is chosen in it.
      if (form !== making) return;
      setMaking(null);
      land(NEW_LIST);
      onOpen(list.id);
    },
    onError: (err, { fromDate, toDate, again }, form) => {
      const why = errorText(err, t('errMake'));
      // Said under the form of its own as it is; of a list made again, or one whose form is put away, by its days.
      setError(
        again === undefined && form === making
          ? why
          : tCommon('about', { what: fmt.dates(fromDate, toDate), why }),
      );
    },
  });
  /** Open the form of a new list, or put it away: what went wrong before is no word on it. */
  const showForm = (shown: boolean): void => {
    setError(null);
    setMaking(shown ? {} : null);
  };

  // Whether an answer to a change of a row was left unshown because a later change was on its way.
  const answersLeftOut = useRef(false);
  const update = useMutation({
    mutationKey: ROW_CHANGE,
    mutationFn: ({ id, itemId, ...patch }: { id: string; itemId: string } & RowPatch) =>
      api.patch<HouseholdList>(`/household-lists/${id}/items/${itemId}`, patch),
    // A tick is shown at once, as on a list of a plan: in a shop nobody waits for a connection.
    onMutate: async ({ id, itemId, ...patch }) => {
      setError(null);
      const tick = plainTick(patch);
      if (tick === undefined) return;
      await qc.cancelQueries({ queryKey: ['household-lists'] });
      qc.setQueryData<HouseholdList[]>(['household-lists'], (was) =>
        withTick(was, id, itemId, tick),
      );
    },
    onSuccess: (list) => {
      touched();
      if (qc.isMutating({ mutationKey: ROW_CHANGE }) > 1 || answersLeftOut.current) {
        answersLeftOut.current = true;
        return;
      }
      qc.setQueryData<HouseholdList[]>(['household-lists'], (was) =>
        was?.map((other) => (other.id === list.id ? list : other)),
      );
    },
    onError: (err, { id, itemId, ...patch }) => {
      const tick = plainTick(patch);
      if (tick !== undefined)
        qc.setQueryData<HouseholdList[]>(['household-lists'], (was) =>
          withTick(was, id, itemId, !tick),
        );
      setError(errorText(err, tLists('errUpdate')));
    },
    onSettled: () => {
      if (qc.isMutating({ mutationKey: ROW_CHANGE }) > 1 || !answersLeftOut.current) return;
      answersLeftOut.current = false;
      void qc.invalidateQueries({ queryKey: ['household-lists'] });
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.delete<void>(`/household-lists/${id}`),
    onMutate: () => setError(null),
    onSuccess: (_answer, id) => {
      qc.setQueryData<HouseholdList[]>(['household-lists'], (was) =>
        was?.filter((list) => list.id !== id),
      );
      touched();
      // Another opened meanwhile stays open.
      if (opened === id) onOpen(null);
    },
    onError: (err) => setError(errorText(err, t('errDelete'))),
  });

  const whom = (list: HouseholdList): string => fmt.list(list.parts.map((part) => part.profile));

  return (
    <section
      className="space-y-3"
      // Opened on a plan made together, it comes into sight once, as it appears.
      ref={(section) => {
        if (section && preset && !inSight.current) {
          inSight.current = true;
          section.scrollIntoView({ block: 'start' });
        }
      }}
    >
      <Card>
        <CardHeader className="p-0">
          <CardTitle>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => onFold(!open)}
              className={cn('flex w-full items-center gap-2 p-5 text-left', open && 'pb-3')}
            >
              <ChevronRight
                size={16}
                aria-hidden
                className={cn('shrink-0 text-muted-foreground', open && 'rotate-90')}
              />
              {t('title')}
            </button>
          </CardTitle>
        </CardHeader>
        {/* Hidden, not taken away: what was typed is there when it is opened again. */}
        <CardContent hidden={!open} className="space-y-4">
          <p className="text-sm text-muted-foreground">{t('subhead')}</p>
          {unread(households) && <ReadsFailed reads={[households]} unanswered />}
          {all.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {all.map((list) => (
                <Button
                  key={list.id}
                  type="button"
                  size="sm"
                  variant={list.id === opened ? 'primary' : 'outline'}
                  aria-pressed={list.id === opened}
                  onClick={() => onOpen(list.id === opened ? null : list.id)}
                >
                  {t('pick', {
                    dates: fmt.dates(list.fromDate, list.toDate),
                    profiles: whom(list),
                  })}
                </Button>
              ))}
            </div>
          )}
          {!making ? (
            <Button id={NEW_LIST} type="button" variant="outline" onClick={() => showForm(true)}>
              {t('open')}
            </Button>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (planIds.length >= 2) make.mutate({ planIds, fromDate: from, toDate: to });
              }}
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label={tLists('fromDate')}>
                  <Input
                    type="date"
                    value={from}
                    required
                    onChange={(event) => setFrom(event.target.value)}
                  />
                </Field>
                <Field label={tLists('toDate')}>
                  <Input
                    type="date"
                    value={to}
                    min={from}
                    required
                    onChange={(event) => setTo(event.target.value)}
                  />
                </Field>
              </div>
              <fieldset className="space-y-3">
                <legend className="text-sm font-medium">{t('plans')}</legend>
                {covering.map(({ profile, plans: offered }) => {
                  const id = choiceOf(profile.id, offered);
                  const read = plans[profiles.indexOf(profile)];
                  return (
                    <div
                      key={profile.id}
                      className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[12rem_1fr]"
                    >
                      <label className="flex items-center gap-2 text-sm wrap-anywhere">
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked={id !== null}
                          disabled={offered.length === 0}
                          onChange={(event) =>
                            setChosen((was) => ({
                              ...was,
                              [profile.id]: event.target.checked ? (offered[0]?.id ?? null) : null,
                            }))
                          }
                        />
                        {profile.name}
                      </label>
                      {read && unread(read) ? (
                        <ReadsFailed reads={[read]} unanswered />
                      ) : offered.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                          {read?.isLoading ? tCommon('loading') : t('noPlan')}
                        </p>
                      ) : (
                        <select
                          className={selectClass}
                          aria-label={t('planOf', { profile: profile.name })}
                          value={id ?? offered[0]!.id}
                          disabled={id === null}
                          onChange={(event) =>
                            setChosen((was) => ({ ...was, [profile.id]: event.target.value }))
                          }
                        >
                          {offered.map((plan) => (
                            <option key={plan.id} value={plan.id}>
                              {tLists('planOption', {
                                date: fmt.date(plan.startDate),
                                days: plan.durationDays,
                                dietType: tDiet(plan.dietType),
                              })}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  );
                })}
              </fieldset>
              <p className="text-sm text-muted-foreground">{t('replaces')}</p>
              {planIds.length < 2 && (
                <p className="text-sm text-muted-foreground">{t('atLeastTwo')}</p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={planIds.length < 2 || make.isPending}>
                  {make.isPending ? tLists('generating') : t('make')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    showForm(false);
                    land(NEW_LIST);
                  }}
                >
                  {tCommon('cancel')}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
      {error && (
        <FootCard>
          <Outcome said={error} onClose={() => setError(null)} />
        </FootCard>
      )}
      {open && shown && (
        <ListView
          // Each list begins with nothing looked for and nothing open.
          key={shown.id}
          profileId={null}
          aiEnabled={false}
          aiOffNote={undefined}
          list={shown}
          proposalsOf={null}
          forWhom={t('forWhom', { profiles: whom(shown) })}
          packsHint={t('packsHint')}
          busy={update.isPending || remove.isPending || make.isPending}
          locked={remove.isPending || make.isPending}
          formatQty={formatItemQty}
          categoryLabel={(c) => (tCategory.has(c) ? tCategory(c) : c)}
          summaryLabel={(checked, total, kcal) => tLists('summary', { checked, total, kcal })}
          boughtLabel={tLists('bought')}
          ofLabel={(count) => tLists('ofTotal', { count })}
          deleteLabel={tCommon('delete')}
          deleteConfirm={t('deleteConfirm')}
          printNotebookLabel={tLists('printNotebook')}
          printPdfLabel={tLists('printPdf')}
          printGeneratingPdfLabel={tLists('printGeneratingPdf')}
          printPdfErrorLabel={tLists('printPdfError')}
          notesLabel={tLists('notes')}
          foldHereLabel={tLists('foldHere')}
          appName="Diet App"
          planTitle={t('pdfTitle', { profiles: whom(shown) })}
          haveLabel={tLists('haveShort')}
          staleLabel={t('stale')}
          staleUpdateLabel={tLists('staleUpdate')}
          staleUpdateHint={tLists('staleUpdateHint')}
          onPatch={(item, patch) => update.mutate({ id: shown.id, itemId: item.id, ...patch })}
          onDelete={() => remove.mutate(shown.id)}
          // Made again with the same plans and days: it replaces this one, and counts what was obtained for it.
          onUpdate={() =>
            make.mutate({
              planIds: shown.parts.map((part) => part.planId),
              fromDate: shown.fromDate,
              toDate: shown.toDate,
              again: shown.id,
            })
          }
        />
      )}
    </section>
  );
}
