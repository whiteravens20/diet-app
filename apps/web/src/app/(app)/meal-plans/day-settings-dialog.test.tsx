// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DaySettingsPreview, MealPlanDay, PlanWeek } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import messages from '../../../../messages/en.json';
import { DaySettingsDialog } from './day-settings-dialog';
import { wholeText } from '@/testing/spaces';

const texts = messages.mealPlans.daySettings;
const PLAN = '11111111-1111-4111-8111-111111111111';
const PROFILE = '22222222-2222-4222-8222-222222222222';
const PATH = `/meal-plans/${PLAN}/days/22222222-2222-4222-8222-222222222222/settings`;
const MEAL_IDS = [
  '33333333-3333-4333-8333-333333333331',
  '33333333-3333-4333-8333-333333333332',
  '33333333-3333-4333-8333-333333333333',
];

/** A day of three meals with no settings of its own. */
const DAY: MealPlanDay = {
  id: '22222222-2222-4222-8222-222222222222',
  date: '2026-01-06',
  meals: [],
  dayNutrition: { calories: 2000, protein: 120, fat: 60, carbs: 240 },
  countedCarbs: null,
  macroKinds: null,
  dayLabel: { fiber: null, sugars: null, salt: null, saturatedFat: null },
  labelNotes: [],
  diary: null,
  calorieTarget: 2000,
  targetMacros: { protein: 125, fat: 67, carbs: 225, carbsFloor: null },
  calorieDelta: 0,
  offTarget: null,
  resizes: false,
  macrosOff: false,
  macrosOffWhy: null,
  proteinShort: false,
  skipped: false,
  belowSafetyFloor: false,
  overrides: null,
  mealCount: 3,
  listed: false,
};
/** The settings the day has, as the window sends them. */
const AS_IT_IS = {
  dayType: 'normal',
  skip: false,
  mealCount: 3,
  calorieTarget: null,
  cookTimeBudgetMinutes: null,
  useUpBy: false,
};

const aPreview = (over: Partial<DaySettingsPreview> = {}): DaySettingsPreview => ({
  revision: 7,
  date: DAY.date,
  calorieTarget: { now: 2000, then: 2300 },
  targetMacros: {
    now: { protein: 125, fat: 67, carbs: 225, carbsFloor: null },
    then: { protein: 144, fat: 77, carbs: 259, carbsFloor: null },
  },
  belowSafetyFloor: false,
  meals: [
    { mealId: MEAL_IDS[0]!, mealType: 'breakfast', fate: 'resized', because: null, portion: null },
    { mealId: MEAL_IDS[1]!, mealType: 'lunch', fate: 'resized', because: null, portion: null },
    { mealId: MEAL_IDS[2]!, mealType: 'dinner', fate: 'resized', because: null, portion: null },
  ],
  added: [],
  dayCalories: 2310,
  fits: true,
  short: null,
  listOutOfDate: false,
  cooking: null,
  unchanged: false,
  week: null,
  ...over,
});

/** The week of the day, as a training day changed alone leaves it: off the plan's target, which evening it out brings back. */
const UNEVEN: NonNullable<DaySettingsPreview['week']> = {
  target: 2000,
  average: { now: 2000, alone: 2043, evened: 2001 },
  pace: { now: 0.5, alone: 0.46, evened: 0.5 },
  unevenAlone: true,
  evenedTarget: 2240,
  otherDays: 4,
  listOutOfDate: false,
};

/** What a change of the day answers: the plan as it left it. */
const CHANGED = { id: 'the-plan-as-it-left-it', effects: null };

/** The window, open on the day of a week as the plan says it stands, with the API answering every preview with `preview`. */
async function opened(
  preview: (asked: Record<string, unknown>) => DaySettingsPreview,
  week?: PlanWeek,
) {
  const post = vi
    .spyOn(api, 'post')
    .mockImplementation((path: string, body?: unknown) =>
      Promise.resolve(
        (path.endsWith('/weeks/even')
          ? CHANGED
          : preview(body as Record<string, unknown>)) as never,
      ),
    );
  const put = vi.spyOn(api, 'put').mockResolvedValue(CHANGED as never);
  // An account that weighs in kilograms: the pace of a week is said in them. Its body may type 1200 kcal or more.
  vi.spyOn(api, 'get').mockImplementation((path: string) =>
    Promise.resolve(
      (path === '/users/me'
        ? { weightUnit: 'kg' }
        : path === `/profiles/${PROFILE}/calories`
          ? { leastTypedTarget: 1200 }
          : {}) as never,
    ),
  );
  const onClose = vi.fn();
  const onSaved = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <DaySettingsDialog
          planId={PLAN}
          profileId={PROFILE}
          day={DAY}
          week={week}
          mealName={(type) => type}
          limitNames={(kinds) => kinds.join(', ')}
          onClose={onClose}
          onSaved={onSaved}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  const dialog = within(await screen.findByRole('dialog', { name: texts.title }));
  return { dialog, post, put, onClose, onSaved };
}
const save = (dialog: Awaited<ReturnType<typeof opened>>['dialog']) =>
  dialog.getByRole('button', { name: texts.save });
/** A field is named by its label and the hint under it: it is found by the label it begins with. */
const kindField = (dialog: Awaited<ReturnType<typeof opened>>['dialog']) =>
  dialog.getByRole('combobox', { name: new RegExp(`^${texts.kind}`) });
/** The rows of the table of the day's meals under its heads, each as the texts of its cells. */
const mealRows = (dialog: Awaited<ReturnType<typeof opened>>['dialog']) =>
  within(dialog.getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map((row) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent));
/** A figure before and after, as the table holds it on one line. */
const moved = (now: string, then: string) => `${now}\u00a0→\u00a0${then}`;

describe('the window in which the settings of a day are changed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('asks what the settings on the screen would do, and says it before anything is saved', async () => {
    const { dialog, post } = await opened((asked) =>
      asked.dayType === 'training'
        ? aPreview({ listOutOfDate: true })
        : aPreview({ unchanged: true, calorieTarget: { now: 2000, then: 2000 } }),
    );

    await userEvent.selectOptions(kindField(dialog), texts.kinds.training);

    await vi.waitFor(() =>
      expect(post).toHaveBeenLastCalledWith(`${PATH}/preview`, {
        ...AS_IT_IS,
        dayType: 'training',
      }),
    );
    expect(
      await dialog.findByText(wholeText("The day's target: 2000 → 2300 kcal.")),
    ).toBeInTheDocument();
    expect(
      dialog.getByText('It aims at protein 144 g, fat 77 g, carbohydrate 259 g.'),
    ).toBeInTheDocument();
    expect(mealRows(dialog)).toEqual([
      ['breakfast', 'the same dish in a new portion'],
      ['lunch', 'the same dish in a new portion'],
      ['dinner', 'the same dish in a new portion'],
    ]);
    expect(dialog.getByText('The day will hold about 2310 kcal.')).toBeInTheDocument();
    expect(dialog.getByText(texts.listOutOfDate)).toBeInTheDocument();
    expect(dialog.getByText(texts.otherDays)).toBeInTheDocument();
    expect(save(dialog)).toBeEnabled();
  });

  it('says of its own target and its cooking time that they may stay empty', async () => {
    const { dialog } = await opened(() => aPreview({ unchanged: true }));

    const optional = (field: HTMLElement) => field.closest('[data-optional]') !== null;
    expect(
      optional(
        dialog.getByRole('spinbutton', { name: (name) => name.startsWith(texts.ownTarget) }),
      ),
    ).toBe(true);
    expect(
      optional(dialog.getByRole('spinbutton', { name: (name) => name.startsWith(texts.cookTime) })),
    ).toBe(true);
    expect(optional(kindField(dialog))).toBe(false);
  });

  it('keeps saving off while nothing would change', async () => {
    const { dialog } = await opened(() =>
      aPreview({ unchanged: true, calorieTarget: { now: 2000, then: 2000 } }),
    );

    expect(await dialog.findByText(texts.unchanged)).toBeInTheDocument();
    expect(save(dialog)).toBeDisabled();
  });

  it('says which meals go, which get another recipe and which the day gains', async () => {
    const { dialog } = await opened(() =>
      aPreview({
        calorieTarget: { now: 2000, then: 2000 },
        meals: [
          {
            mealId: MEAL_IDS[0]!,
            mealType: 'breakfast',
            fate: 'stays',
            because: 'eaten',
            portion: null,
          },
          {
            mealId: MEAL_IDS[1]!,
            mealType: 'lunch',
            fate: 'redrawn',
            because: 'over_cook_time',
            portion: null,
          },
          {
            mealId: MEAL_IDS[2]!,
            mealType: 'dinner',
            fate: 'resized',
            because: null,
            portion: null,
          },
        ],
        added: ['snack'],
        dayCalories: null,
        fits: null,
      }),
    );

    expect(
      await dialog.findByText(wholeText("The day's target stays at 2000 kcal.")),
    ).toBeInTheDocument();
    expect(mealRows(dialog)).toEqual([
      ['breakfast', 'stays: it was eaten'],
      ['lunch', 'a new recipe: this one takes longer than the limit'],
      ['dinner', 'the same dish in a new portion'],
      ['snack', 'added'],
    ]);
    expect(dialog.getByText(texts.drawnNote)).toBeInTheDocument();
  });

  it("says each dish's new portion and kcal where the preview gives them", async () => {
    const portion = (from: number, to: number, kcalFrom: number, kcalTo: number) => ({
      servings: { now: from, then: to },
      calories: { now: kcalFrom, then: kcalTo },
    });
    const { dialog } = await opened(() =>
      aPreview({
        meals: [
          {
            mealId: MEAL_IDS[0]!,
            mealType: 'breakfast',
            fate: 'stays',
            because: 'eaten',
            portion: null,
          },
          {
            mealId: MEAL_IDS[1]!,
            mealType: 'lunch',
            fate: 'resized',
            because: null,
            portion: portion(1, 1.5, 520, 780),
          },
          {
            mealId: MEAL_IDS[2]!,
            mealType: 'dinner',
            fate: 'resized',
            because: null,
            portion: portion(1, 2, 600, 1200),
          },
        ],
      }),
    );

    await userEvent.selectOptions(kindField(dialog), texts.kinds.training);

    await vi.waitFor(() =>
      expect(mealRows(dialog)).toEqual([
        ['breakfast', 'stays: it was eaten'],
        ['lunch', moved('1', '1.5'), moved('520', '780')],
        ['dinner', moved('1', '2'), moved('600', '1200')],
      ]),
    );
    expect(
      within(dialog.getByRole('table'))
        .getAllByRole('columnheader')
        .map((head) => head.textContent),
    ).toEqual([texts.tableMeal, texts.tablePortion, texts.tableKcal]);
  });

  it('says what each kind of day does under "How it works", folded beneath the choice', async () => {
    const { dialog } = await opened(() => aPreview({ unchanged: true }));

    expect(dialog.getByRole('combobox', { name: texts.kind })).toBeInTheDocument();
    const how = dialog.getByText(messages.common.howItWorks).closest('details')!;
    expect(how).not.toHaveAttribute('open');
    expect(within(how).getByText(texts.kindHint)).toBeInTheDocument();
  });

  it('says what the day falls short of, and spreads it over the next days unless the box is unticked', async () => {
    const short = aPreview({
      dayCalories: 2400,
      fits: false,
      calorieTarget: { now: 2000, then: 3000 },
      short: {
        kcal: 600,
        spread: { days: 3, takes: 540, left: 60, listOutOfDate: true, none: null },
      },
    });
    const { dialog, put } = await opened(() => short);
    await userEvent.selectOptions(kindField(dialog), texts.kinds.training);

    const box = await dialog.findByRole('checkbox', { name: /^Spread the missing 600.kcal/ });
    expect(box).toBeChecked();
    // The next days take part: the line that they stay as they are is not said, and a list of theirs goes out of date.
    expect(dialog.queryByText("The plan's other days stay as they are.")).toBeNull();
    expect(
      dialog.getByText('The shopping list that covers these days will need to be made again.'),
    ).toBeInTheDocument();
    expect(
      dialog.getByText(
        wholeText(
          /^The next 3.days take 540.kcal, each inside its limits\. The other 60.kcal stay uncovered\.$/,
        ),
      ),
    ).toBeInTheDocument();
    expect(
      dialog.getByText(
        wholeText(/^The day will hold about 2400.kcal: 600.kcal short of its target/),
      ),
    ).toBeInTheDocument();
    await vi.waitFor(() => expect(save(dialog)).toBeEnabled());
    await userEvent.click(save(dialog));
    await vi.waitFor(() =>
      expect(put).toHaveBeenLastCalledWith(PATH, {
        ...AS_IT_IS,
        dayType: 'training',
        revision: 7,
        spreadShort: true,
      }),
    );
  });

  it('keeps the next days as they are where the box is unticked', async () => {
    const { dialog, put } = await opened(() =>
      aPreview({
        dayCalories: 2400,
        fits: false,
        short: {
          kcal: 600,
          spread: { days: 3, takes: 600, left: 0, listOutOfDate: true, none: null },
        },
      }),
    );
    await userEvent.selectOptions(kindField(dialog), texts.kinds.training);

    await userEvent.click(await dialog.findByRole('checkbox', { name: /^Spread the missing/ }));
    expect(await dialog.findByText("The plan's other days stay as they are.")).toBeInTheDocument();
    expect(
      dialog.queryByText('The shopping list that covers these days will need to be made again.'),
    ).toBeNull();
    await vi.waitFor(() => expect(save(dialog)).toBeEnabled());
    await userEvent.click(save(dialog));

    await vi.waitFor(() =>
      expect(put).toHaveBeenLastCalledWith(PATH, { ...AS_IT_IS, dayType: 'training', revision: 7 }),
    );
  });

  it('says on the last day of the plan that the shortfall has no day to go to, and offers no spread', async () => {
    const { dialog } = await opened(() =>
      aPreview({
        dayCalories: 2400,
        fits: false,
        short: {
          kcal: 600,
          spread: { days: 0, takes: 0, left: 600, listOutOfDate: false, none: 'last_day' },
        },
      }),
    );
    await userEvent.selectOptions(kindField(dialog), texts.kinds.training);

    expect(
      await dialog.findByText(
        /^This is the plan's last day: the missing 600.kcal have no day to go to\.$/,
      ),
    ).toBeInTheDocument();
    expect(dialog.queryByRole('checkbox', { name: /^Spread the missing/ })).toBeNull();
  });

  it.each([
    [
      'skipped',
      /^The plan's days after this one are skipped: the missing 600.kcal have no day to go to\.$/,
    ],
    [
      'full',
      /^The next days of the plan take no more inside their limits: the missing 600.kcal have no day to go to\.$/,
    ],
  ] as const)(
    'says why no day after it takes the shortfall where the days after it are %s, and offers no spread',
    async (none, said) => {
      const { dialog } = await opened(() =>
        aPreview({
          dayCalories: 2400,
          fits: false,
          short: {
            kcal: 600,
            spread: { days: 0, takes: 0, left: 600, listOutOfDate: false, none },
          },
        }),
      );
      await userEvent.selectOptions(kindField(dialog), texts.kinds.training);

      expect(await dialog.findByText(said)).toBeInTheDocument();
      expect(dialog.queryByText(/^This is the plan's last day/)).toBeNull();
      expect(dialog.queryByRole('checkbox', { name: /^Spread the missing/ })).toBeNull();
    },
  );

  it('says the bounds of a number typed past them, and what to correct in place of the last preview', async () => {
    const { dialog, post } = await opened(() => aPreview({ unchanged: true }));
    await dialog.findByText(texts.unchanged);
    const asked = post.mock.calls.length;
    // A field is named by its label and the hint under it: it is found by the label in that name.
    const target = dialog.getByLabelText(texts.ownTarget, { exact: false });

    // Under the body's least, which the schema of a request would take.
    await userEvent.type(target, '1000');

    expect(
      await dialog.findByText(
        /^Type a whole number from 1200 to 6000, or leave the field empty\.$/,
      ),
    ).toBeInTheDocument();
    expect(target).toHaveAttribute('aria-invalid', 'true');
    expect(dialog.getByText(texts.fixFields)).toBeInTheDocument();
    expect(dialog.queryByText(texts.unchanged)).toBeNull();
    expect(save(dialog)).toBeDisabled();
    // A number the API does not take is not asked of it.
    expect(post.mock.calls.length).toBe(asked);

    await userEvent.clear(target);
    await userEvent.type(dialog.getByLabelText(texts.cookTime, { exact: false }), '700');
    expect(
      await dialog.findByText(/^Type a whole number from 0 to 600, or leave the field empty\.$/),
    ).toBeInTheDocument();
  });

  it('saves the settings on the plan as the preview had it, and tells the page', async () => {
    const { dialog, put, onSaved, onClose } = await opened(() => aPreview());
    await userEvent.selectOptions(kindField(dialog), texts.kinds.training);
    await vi.waitFor(() => expect(save(dialog)).toBeEnabled());

    await userEvent.click(save(dialog));

    await vi.waitFor(() =>
      expect(put).toHaveBeenCalledWith(PATH, { ...AS_IT_IS, dayType: 'training', revision: 7 }),
    );
    expect(onSaved).toHaveBeenCalledWith(CHANGED, 'day-settings');
    expect(onClose).toHaveBeenCalled();
  });

  it('tells the page of a change answered once the window was put away, and closes no window opened after it', async () => {
    const { dialog, put, onSaved, onClose } = await opened(() => aPreview());
    let answer: (plan: unknown) => void = () => undefined;
    put.mockReturnValue(new Promise((resolve) => (answer = resolve)) as never);
    await userEvent.selectOptions(kindField(dialog), texts.kinds.training);
    await vi.waitFor(() => expect(save(dialog)).toBeEnabled());
    await userEvent.click(save(dialog));

    cleanup();
    await act(async () => answer(CHANGED));

    expect(onSaved).toHaveBeenCalledWith(CHANGED, 'day-settings');
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says how the change moves the week's average and its pace, and offers to even the week out with it", async () => {
    const { dialog, put } = await opened(() => aPreview({ week: UNEVEN }));
    await userEvent.selectOptions(kindField(dialog), texts.kinds.training);

    // The week's effect in one line; its pace and what evening it out does, folded under it.
    expect(
      await dialog.findByText(
        wholeText(
          /^The week's average daily target: 2000\s→\s2043\skcal, at a plan target of 2000\skcal\.$/,
        ),
      ),
    ).toBeInTheDocument();
    const more = dialog.getByText(texts.weekMore).closest('details')!;
    expect(more).not.toHaveAttribute('open');
    expect(
      within(more).getByText(/^At this average target, weight falls by about 0\.46\skg a week\.$/),
    ).toBeInTheDocument();
    expect(
      within(more).getByText(
        wholeText(/gives this day 2240 kcal and changes the targets of 4 other days/),
      ),
    ).toBeInTheDocument();
    expect(dialog.queryByText(texts.otherDays)).not.toBeInTheDocument();
    const alone = await dialog.findByRole('button', { name: texts.saveDay });
    await vi.waitFor(() => expect(alone).toBeEnabled());

    await userEvent.click(dialog.getByRole('button', { name: texts.saveAndEven }));

    await vi.waitFor(() =>
      expect(put).toHaveBeenCalledWith(PATH, {
        ...AS_IT_IS,
        dayType: 'training',
        revision: 7,
        evenWeek: true,
      }),
    );
  });

  it('says before the week is evened out that the shopping list of its days goes out of date', async () => {
    const { dialog } = await opened(() => aPreview({ week: { ...UNEVEN, listOutOfDate: true } }));
    await userEvent.selectOptions(kindField(dialog), texts.kinds.training);

    expect(await dialog.findByText(messages.mealPlans.listOutOfDateDays)).toBeInTheDocument();
  });

  it('saves the day alone with the other button, and has one button where the week stays even', async () => {
    const first = await opened(() => aPreview({ week: UNEVEN }));
    await userEvent.selectOptions(kindField(first.dialog), texts.kinds.training);
    const alone = await first.dialog.findByRole('button', { name: texts.saveDay });
    await vi.waitFor(() => expect(alone).toBeEnabled());

    await userEvent.click(alone);

    await vi.waitFor(() =>
      expect(first.put).toHaveBeenCalledWith(PATH, {
        ...AS_IT_IS,
        dayType: 'training',
        revision: 7,
      }),
    );
  });

  it('evens out a week that stands off its target while nothing of the day changes', async () => {
    const week: PlanWeek = {
      from: '2026-01-05',
      to: '2026-01-11',
      target: 2000,
      average: 2043,
      uneven: true,
      listOutOfDate: false,
    };
    const { dialog, post, onSaved } = await opened(() => aPreview({ unchanged: true }), week);

    expect(
      await dialog.findByText(
        wholeText(
          /^The week's average daily target: 2043\skcal, at a plan target of 2000\skcal\.$/,
        ),
      ),
    ).toBeInTheDocument();
    const more = dialog.getByText(texts.weekMore).closest('details')!;
    expect(more).not.toHaveAttribute('open');
    expect(within(more).getByText(texts.evenWeekNote)).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: texts.evenWeek }));

    await vi.waitFor(() =>
      expect(post).toHaveBeenCalledWith(`/meal-plans/${PLAN}/weeks/even`, {
        date: DAY.date,
        revision: 7,
      }),
    );
    expect(onSaved).toHaveBeenCalledWith(CHANGED, 'week-evened');
  });

  it('lets the limits that stand in the way give way when the reader says so', async () => {
    const { dialog, put } = await opened(() => aPreview());
    put.mockRejectedValueOnce(
      new ApiClientError(
        422,
        'PLAN_NEEDS_RELAXATION',
        'The plan cannot be filled inside its limits.',
        undefined,
        undefined,
        {
          needs: ['cook_time'],
          meals: [{ date: DAY.date, slot: 'lunch', gaveWay: ['cook_time'] }],
        },
      ),
    );
    await userEvent.selectOptions(kindField(dialog), texts.kinds.training);
    await vi.waitFor(() => expect(save(dialog)).toBeEnabled());

    await userEvent.click(save(dialog));
    expect(
      await dialog.findByText(
        'This plan cannot be filled inside its limits. One meal would go outside: cook_time.',
      ),
    ).toBeInTheDocument();
    expect(dialog.getByText('lunch: cook_time')).toBeInTheDocument();
    await userEvent.click(
      dialog.getByRole('button', { name: 'Make the plan and let this limit give way' }),
    );

    await vi.waitFor(() =>
      expect(put).toHaveBeenLastCalledWith(PATH, {
        ...AS_IT_IS,
        dayType: 'training',
        revision: 7,
        allowRelaxations: ['cook_time'],
      }),
    );
  });

  it('offers it for the settings it was made for alone', async () => {
    const { dialog, put } = await opened(() => aPreview());
    put.mockRejectedValueOnce(
      new ApiClientError(422, 'PLAN_NEEDS_RELAXATION', 'No.', undefined, undefined, {
        needs: ['cook_time'],
        meals: [{ date: DAY.date, slot: 'lunch', gaveWay: ['cook_time'] }],
      }),
    );
    await userEvent.selectOptions(kindField(dialog), texts.kinds.training);
    await vi.waitFor(() => expect(save(dialog)).toBeEnabled());
    await userEvent.click(save(dialog));
    const offer = () =>
      dialog.queryByRole('button', { name: 'Make the plan and let this limit give way' });
    await vi.waitFor(() => expect(offer()).toBeInTheDocument());

    await userEvent.selectOptions(kindField(dialog), texts.kinds.rest);
    await vi.waitFor(() => expect(offer()).toBeNull());

    await userEvent.selectOptions(kindField(dialog), texts.kinds.training);
    await vi.waitFor(() => expect(offer()).toBeInTheDocument());
  });

  it('skips a day whose own target was typed wrong before, the number left as the day has it', async () => {
    const { dialog, post, put } = await opened((asked) => aPreview({ unchanged: !asked.skip }));
    await userEvent.type(dialog.getByLabelText(texts.ownTarget, { exact: false }), '800');
    await dialog.findByText(texts.fixFields);

    await userEvent.selectOptions(kindField(dialog), texts.kinds.skip);

    await vi.waitFor(() =>
      expect(post).toHaveBeenLastCalledWith(`${PATH}/preview`, { ...AS_IT_IS, skip: true }),
    );
    expect(dialog.queryByText(texts.fixFields)).not.toBeInTheDocument();
    await vi.waitFor(() => expect(save(dialog)).toBeEnabled());
    await userEvent.click(save(dialog));
    expect(put).toHaveBeenCalledWith(PATH, { ...AS_IT_IS, skip: true, revision: 7 });
  });

  it('leaves out what a skipped day has no use for, and says what it keeps', async () => {
    const { dialog, post } = await opened((asked) =>
      asked.skip
        ? aPreview({
            calorieTarget: { now: 2000, then: 2000 },
            meals: [
              {
                mealId: MEAL_IDS[0]!,
                mealType: 'breakfast',
                fate: 'stays',
                because: 'eaten',
                portion: null,
              },
              {
                mealId: MEAL_IDS[1]!,
                mealType: 'lunch',
                fate: 'removed',
                because: 'skipped',
                portion: null,
              },
              {
                mealId: MEAL_IDS[2]!,
                mealType: 'dinner',
                fate: 'removed',
                because: 'skipped',
                portion: null,
              },
            ],
            dayCalories: 450,
            fits: null,
          })
        : aPreview({ unchanged: true }),
    );
    const cookTime = { name: (name: string) => name.startsWith(texts.cookTime) };
    expect(dialog.getByRole('spinbutton', cookTime)).toBeInTheDocument();

    await userEvent.selectOptions(kindField(dialog), texts.kinds.skip);

    await vi.waitFor(() =>
      expect(post).toHaveBeenLastCalledWith(`${PATH}/preview`, { ...AS_IT_IS, skip: true }),
    );
    expect(await dialog.findByText(texts.skipNote)).toBeInTheDocument();
    expect(dialog.queryByRole('combobox', { name: new RegExp(`^${texts.mealCount}`) })).toBeNull();
    expect(dialog.queryByRole('spinbutton', cookTime)).toBeNull();
    expect(dialog.getAllByRole('combobox')).toHaveLength(1);
    expect(mealRows(dialog)).toEqual([
      ['breakfast', 'stays: it was eaten'],
      ['lunch', 'goes: the day is skipped'],
      ['dinner', 'goes: the day is skipped'],
    ]);
  });
});
