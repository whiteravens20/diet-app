// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { aPreview } from '@/testing/calories';
import { aPublicConfig } from '@/testing/public-config';
import { failReadsAgain } from '@/testing/read-again';
import messages from '../../../../messages/en.json';
import CalculatorPage from './page';
import { plain } from '@/testing/spaces';

const texts = messages.calculator;
const fields = messages.profile;

const aProfile = (name: string, over: Partial<Profile> = {}): Profile => ({
  id: `6f1c2b1e-7a52-4a3a-9d0e-${name.padEnd(12, '0').slice(0, 12)}`,
  userId: '0b9e8d7c-6f5e-4d3c-8b2a-1f0e9d8c7b6a',
  name,
  age: 30,
  sex: 'male',
  heightCm: 180,
  weightKg: 80,
  targetWeightKg: null,
  targetWeightBy: null,
  mealShares: false,
  waterTargetMl: 2000,
  waterTracking: true,
  expenditureCorrectionKcal: null,
  cookingReminders: true,
  waterReminders: false,
  diaryOnly: false,
  macroGrams: null,
  macroKinds: null,
  weekKinds: null,
  diaryReminders: false,
  diaryReminderHour: 20,
  targetWeightReached: false,
  targetReachedLaterUntil: null,
  activityLevel: 'moderate',
  dietType: 'balanced',
  weeklyLossTarget: '0.5',
  manualCalorieTarget: null,
  mealCount: 3,
  weightReminderCadence: 'weekly',
  customMacroSplit: null,
  customProteinPerKg: null,
  preferences: {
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
    labelLimits: {
      saltAtMost: null,
      fiberAtLeast: null,
      saturatedFatAtMost: null,
      sugarsAtMost: null,
    },
    meatlessBreakfasts: false,
    sweetBreakfasts: false,
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

/** The calculator of an account with `profiles`, which weighs in kilograms. */
async function open(profiles: Profile[]) {
  vi.spyOn(api, 'get').mockImplementation((path: string) =>
    Promise.resolve(
      (path === '/profiles' ? profiles : path === '/users/me' ? { weightUnit: 'kg' } : []) as never,
    ),
  );
  const post = vi.spyOn(api, 'post').mockResolvedValue(aPreview() as never);
  const put = vi.spyOn(api, 'put');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['config'], aPublicConfig());
  client.setQueryData(['session'], { weightUnit: 'kg' });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <CalculatorPage />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  await screen.findByRole('form', { name: texts.title });
  return {
    client,
    put,
    /** Every request that was not for what figures come to. */
    kept: () => post.mock.calls.filter(([path]) => path !== '/profiles/calories'),
    /** The figures the last answer was asked with. */
    asked: () =>
      post.mock.calls.filter(([path]) => path === '/profiles/calories').at(-1)?.[1] as
        Record<string, unknown> | undefined,
  };
}

const startFrom = () => within(screen.getByRole('group', { name: texts.startFrom }));

describe('the calculator', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("begins with the figures of the account's first profile, and says what they come to", async () => {
    const { asked } = await open([
      aProfile('Anna', {
        age: 41,
        activityLevel: 'light',
        dietType: 'vegan',
        weeklyLossTarget: '0.25',
      }),
      aProfile('Adam'),
    ]);

    expect(startFrom().getByRole('button', { name: 'Anna' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByLabelText(fields.age)).toHaveValue(41);
    expect(screen.getByLabelText('Weight (kg)')).toHaveValue(80);
    expect(screen.getByLabelText(new RegExp(`^${fields.activityLevel}`))).toHaveValue('light');
    expect(screen.getByLabelText(fields.dietType)).toHaveValue('vegan');
    expect(screen.getByRole('radio', { name: /Lose 0\.25[ \u00a0]kg a week/ })).toBeChecked();
    expect(await screen.findByText('2209 kcal')).toBeInTheDocument();
    expect(asked()).toMatchObject({
      age: 41,
      activityLevel: 'light',
      dietType: 'vegan',
      weeklyLossTarget: '0.25',
    });
    // The number of meals a day changes no figure, and is not asked for here.
    expect(screen.queryByLabelText(fields.mealsPerDay)).toBeNull();
  });

  it('takes the figures of another profile when that one is picked', async () => {
    const { asked } = await open([aProfile('Anna'), aProfile('Adam', { age: 52, weightKg: 95 })]);

    await userEvent.click(startFrom().getByRole('button', { name: 'Adam' }));

    expect(startFrom().getByRole('button', { name: 'Adam' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByLabelText(fields.age)).toHaveValue(52);
    await vi.waitFor(() => expect(asked()).toMatchObject({ age: 52, weightKg: 95 }));
  });

  it('begins empty when the empty form is picked, and says what to type', async () => {
    await open([aProfile('Anna')]);
    await screen.findByText('2209 kcal');

    await userEvent.click(startFrom().getByRole('button', { name: texts.empty }));

    expect(screen.getByLabelText(fields.age)).toHaveValue(null);
    expect(screen.getByLabelText('Weight (kg)')).toHaveValue(null);
    expect(screen.getByText(messages.caloriePreview.pending)).toBeInTheDocument();
  });

  it('is an empty form for an account without a profile, with nothing to start from', async () => {
    await open([]);

    expect(screen.queryByRole('group', { name: texts.startFrom })).toBeNull();
    expect(screen.getByLabelText(fields.age)).toHaveValue(null);
    expect(screen.getByText(messages.caloriePreview.pending)).toBeInTheDocument();
  });

  it("works out what is typed over a profile's figures, and keeps none of it", async () => {
    const { asked, kept, put } = await open([aProfile('Anna')]);
    await screen.findByText('2209 kcal');

    await userEvent.clear(screen.getByLabelText('Weight (kg)'));
    await userEvent.type(screen.getByLabelText('Weight (kg)'), '72.5');
    await userEvent.selectOptions(
      screen.getByLabelText(new RegExp(`^${fields.activityLevel}`)),
      'very_active',
    );
    await userEvent.click(screen.getByRole('radio', { name: /Keep my weight/ }));
    // The field is named by its label and the line under it: it is found by how its name begins.
    await userEvent.type(
      screen.getByRole('spinbutton', {
        name: (name) => name.startsWith(fields.manualKcalOverride),
      }),
      '{Enter}',
    );

    await vi.waitFor(() =>
      expect(asked()).toMatchObject({
        weightKg: 72.5,
        activityLevel: 'very_active',
        weeklyLossTarget: null,
      }),
    );
    expect(kept()).toEqual([]);
    expect(put).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'profile' })).toHaveAttribute('href', '/profile');
  });

  it('says what no pace comes to once a target typed by hand sets the target', async () => {
    await open([aProfile('Anna')]);
    // As the API answers figures with a target typed by hand: it is the target, whatever the pace.
    vi.mocked(api.post).mockImplementation((_path: string, body?: unknown) =>
      Promise.resolve(
        ((body as { manualCalorieTarget?: number | null } | undefined)?.manualCalorieTarget
          ? aPreview({ source: 'manual_override', dailyTarget: 1900 })
          : aPreview()) as never,
      ),
    );
    const pace = within(screen.getByRole('group', { name: messages.profile.pace }));
    expect(await pace.findByText('2209 kcal a day')).toBeInTheDocument();

    await userEvent.type(
      screen.getByRole('spinbutton', {
        name: (name) => name.startsWith(fields.manualKcalOverride),
      }),
      '1900',
    );

    expect(
      await pace.findByText(
        'With a target typed by hand, the pace does not change the calorie target.',
      ),
    ).toBeInTheDocument();
    expect(pace.queryByText(/kcal a day/)).toBeNull();
  });

  it('says, once grams that stand are chosen, that they decide a target left untyped', async () => {
    await open([aProfile('Anna')]);
    // As the API answers figures that hold grams that stand: their energy is the target.
    vi.mocked(api.post).mockImplementation((_path: string, body?: unknown) =>
      Promise.resolve(
        ((body as { macroGrams?: unknown } | undefined)?.macroGrams
          ? aPreview({
              source: 'manual_override',
              grams: { calories: 2150, difference: 0, proteinPerKg: 1.88, proteinOutside: null },
            })
          : aPreview()) as never,
      ),
    );
    // The grams begin with what the targets come to, once the figures have come to something.
    await screen.findByText('2209 kcal');
    expect(screen.getByText(/Leave it empty and the pace decides\./)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: messages.profile.targetsWayGrams }));

    expect(
      await screen.findByText(/Leave it empty and the grams that stand decide\./),
    ).toBeInTheDocument();
  });

  it('says a target typed beside grams that stand sets it, not the grams', async () => {
    await open([aProfile('Anna')]);
    vi.mocked(api.post).mockImplementation((_path: string, body?: unknown) => {
      const asked = body as
        { macroGrams?: unknown; manualCalorieTarget?: number | null } | undefined;
      return Promise.resolve(
        (asked?.macroGrams
          ? aPreview({
              source: 'manual_override',
              grams: {
                calories: 2150,
                difference: asked.manualCalorieTarget ? asked.manualCalorieTarget - 2150 : 0,
                proteinPerKg: 1.88,
                proteinOutside: null,
              },
            })
          : aPreview()) as never,
      );
    });
    await screen.findByText('2209 kcal');
    const pace = within(screen.getByRole('group', { name: messages.profile.pace }));
    await userEvent.click(screen.getByRole('radio', { name: messages.profile.targetsWayGrams }));
    await pace.findByText('With grams that stand, the pace does not change the calorie target.');

    await userEvent.type(
      screen.getByRole('spinbutton', {
        name: (name) => name.startsWith(fields.manualKcalOverride),
      }),
      '2000',
    );

    expect(
      await pace.findByText(
        'With a target typed by hand, the pace does not change the calorie target.',
      ),
    ).toBeInTheDocument();
  });

  it('asks for the split of the custom diet, and works nothing out until it adds up', async () => {
    const { asked } = await open([aProfile('Anna')]);
    await screen.findByText('2209 kcal');

    await userEvent.selectOptions(screen.getByLabelText(fields.dietType), 'custom');
    await vi.waitFor(() =>
      expect(asked()).toMatchObject({
        dietType: 'custom',
        customMacroSplit: { protein: 25, fat: 30, carbs: 45 },
      }),
    );
    await userEvent.clear(screen.getByLabelText(fields.split.protein));
    await userEvent.type(screen.getByLabelText(fields.split.protein), '30');

    expect(screen.getByText(messages.caloriePreview.pending)).toBeInTheDocument();
  });

  it('tells somebody for whom losing weight is a risk that no loss is planned, with nothing to tick', async () => {
    const { asked } = await open([aProfile('Anna', { age: 16 })]);

    expect(screen.getByText(plain(fields.risk.minor))).toBeInTheDocument();
    expect(screen.getByText(fields.risk.held)).toBeInTheDocument();
    await screen.findByText('2209 kcal');
    expect(asked()).toMatchObject({ age: 16 });
    expect(asked()).not.toHaveProperty('acknowledgeRisk');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});

describe('the calculator, when the profiles cannot be read', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is an empty form and says why it starts from no profile', async () => {
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      path === '/profiles'
        ? Promise.reject(new ApiClientError(0, 'NETWORK', 'Failed to fetch'))
        : Promise.resolve({ weightUnit: 'kg' } as never),
    );
    vi.spyOn(api, 'post').mockResolvedValue(aPreview() as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['config'], aPublicConfig());
    client.setQueryData(['session'], { weightUnit: 'kg' });
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider client={client}>
          <CalculatorPage />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByRole('alert')).not.toHaveTextContent(messages.common.shownFromBefore);
    expect(screen.getByRole('form', { name: texts.title })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: texts.startFrom })).toBeNull();
  });

  it('keeps the profiles it started from when they fail to be read again, and says so', async () => {
    const { client } = await open([aProfile('Anna')]);

    await failReadsAgain(client);

    const note = await screen.findByText(messages.common.shownFromBefore, { exact: false });
    expect(note.closest('[role="alert"]')).toHaveTextContent(messages.errors.NETWORK);
    expect(startFrom().getByRole('button', { name: 'Anna' })).toBeInTheDocument();
  });
});

describe('the calculator, for a profile whose maintenance was corrected by its real expenditure', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const said = plain(
    messages.caloriePreview.correctedLower.replace('{kcal, number, ::group-off}', '300'),
  );

  it('keeps the correction in what it works out whatever is typed, and says it', async () => {
    const { asked } = await open([aProfile('Anna', { expenditureCorrectionKcal: -300 })]);
    await vi.waitFor(() => expect(asked()).toMatchObject({ expenditureCorrection: -300 }));
    expect(await screen.findByText(said)).toBeInTheDocument();

    const age = screen.getByLabelText(fields.age);
    await userEvent.clear(age);
    await userEvent.type(age, '35');

    await vi.waitFor(() => expect(asked()).toMatchObject({ age: 35, expenditureCorrection: -300 }));
    expect(screen.getByText(said)).toBeInTheDocument();
  });

  it('holds no correction in the empty form', async () => {
    const { asked } = await open([aProfile('Anna', { expenditureCorrectionKcal: -300 })]);
    await userEvent.click(startFrom().getByRole('button', { name: texts.empty }));

    await userEvent.type(screen.getByLabelText(fields.age), '35');
    await userEvent.type(screen.getByLabelText(fields.heightCm), '170');
    await userEvent.type(screen.getByLabelText('Weight (kg)'), '70');

    await vi.waitFor(() => expect(asked()).toMatchObject({ age: 35, expenditureCorrection: 0 }));
    expect(screen.queryByText(said)).toBeNull();
  });
});
