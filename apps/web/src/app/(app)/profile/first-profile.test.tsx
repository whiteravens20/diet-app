// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { aPreview } from '@/testing/calories';
import { aPublicConfig } from '@/testing/public-config';
import messages from '../../../../messages/en.json';
import { FirstProfile } from './first-profile';
import { plain } from '@/testing/spaces';

const texts = messages.profile;
const steps = texts.wizard.steps;

/** The steps of a first profile, for an account that weighs in `unit`. `made` is what the API answers when the profile is made. */
function open(over: { unit?: 'kg' | 'lb'; made?: () => Promise<unknown> } = {}) {
  vi.spyOn(api, 'get').mockImplementation((path: string) =>
    Promise.resolve((path === '/users/me' ? { weightUnit: over.unit ?? 'kg' } : []) as never),
  );
  const post = vi
    .spyOn(api, 'post')
    .mockImplementation(
      (path: string, body?: unknown) =>
        (path === '/profiles/calories'
          ? Promise.resolve(aPreview())
          : (over.made?.() ?? Promise.resolve({ id: 'made', ...(body as object) }))) as never,
    );
  const onMade = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['config'], aPublicConfig());
  client.setQueryData(['session'], { weightUnit: over.unit ?? 'kg' });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <FirstProfile onMade={onMade} />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  return {
    onMade,
    /** What the profile was made with, once it was. */
    sent: () =>
      post.mock.calls.find(([path]) => path === '/profiles')?.[1] as
        Record<string, unknown> | undefined,
    /** The figures the last preview was asked with. */
    asked: () =>
      post.mock.calls.filter(([path]) => path === '/profiles/calories').at(-1)?.[1] as
        Record<string, unknown> | undefined,
  };
}

const heading = (step: 1 | 2 | 3, name: string) =>
  screen.getByRole('heading', { name: `Step ${step} of 3: ${name}` });
const next = () => userEvent.click(screen.getByRole('button', { name: messages.common.next }));
const back = () => userEvent.click(screen.getByRole('button', { name: messages.common.back }));

/** Type the body of the first step: a name, an age, a height and a weight in the unit of the account. */
async function aBody(
  of: { name?: string; age?: string; height?: string; weight?: string; unit?: 'kg' | 'lb' } = {},
) {
  await userEvent.type(screen.getByLabelText(new RegExp(`^${texts.name}`)), of.name ?? 'Anna');
  await userEvent.type(screen.getByLabelText(texts.age), of.age ?? '30');
  await userEvent.type(screen.getByLabelText(texts.heightCm), of.height ?? '180');
  await userEvent.type(screen.getByLabelText(`Weight (${of.unit ?? 'kg'})`), of.weight ?? '80');
}

describe('the steps a first profile is set up in', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('show one step at a time, and name all three with the one the reader is on', () => {
    open();

    expect(heading(1, steps.body)).toBeInTheDocument();
    expect(
      screen
        .getAllByRole('listitem')
        .map((step) => [step.textContent, step.getAttribute('aria-current')]),
    ).toEqual([
      [`1${steps.body}`, 'step'],
      [`2${steps.goal}`, null],
      [`3${steps.food}`, null],
    ]);
    expect(screen.getByLabelText(texts.age)).toBeInTheDocument();
    // What the later steps ask is not there to be read or filled yet.
    expect(screen.queryByRole('group', { name: texts.pace })).toBeNull();
    expect(screen.queryByRole('combobox', { name: texts.dietType })).toBeNull();
    // A form that begins with nobody's figures begins empty.
    expect(screen.getByLabelText(texts.age)).toHaveValue(null);
    expect(screen.getByLabelText(texts.heightCm)).toHaveValue(null);
  });

  it('go on only from a step whose fields are filled, and put the reader at the head of the next', async () => {
    open();

    await next();
    expect(heading(1, steps.body)).toBeInTheDocument();
    expect(screen.getByLabelText(new RegExp(`^${texts.name}`))).toBeInvalid();

    await aBody();
    await next();

    expect(heading(2, steps.goal)).toHaveFocus();
    expect(screen.getByRole('group', { name: texts.pace })).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: texts.age })).toBeNull();
  });

  it('go on when Enter is pressed in a field', async () => {
    open();
    await aBody();

    await userEvent.type(screen.getByLabelText('Weight (kg)'), '{Enter}');

    expect(heading(2, steps.goal)).toBeInTheDocument();
  });

  it('go back to a step with everything as it was left', async () => {
    open();
    await aBody({ name: 'Anna', age: '41' });
    await userEvent.selectOptions(
      screen.getByLabelText(new RegExp(`^${texts.activityLevel}`)),
      'active',
    );
    await next();
    await userEvent.click(screen.getByRole('radio', { name: /Lose 0\.25[ \u00a0]kg a week/ }));
    await next();
    expect(heading(3, steps.food)).toBeInTheDocument();

    await back();
    expect(screen.getByRole('radio', { name: /Lose 0\.25[ \u00a0]kg a week/ })).toBeChecked();
    await back();

    expect(heading(1, steps.body)).toHaveFocus();
    expect(screen.getByLabelText(texts.age)).toHaveValue(41);
    expect(screen.getByLabelText(new RegExp(`^${texts.activityLevel}`))).toHaveValue('active');
  });

  it('offer a choice of neither of the two, and say what it does to the figure', async () => {
    open();
    const sex = screen.getByLabelText(new RegExp(`^${texts.sex}`));

    await userEvent.selectOptions(sex, 'non_binary');

    expect(sex).toHaveValue('non_binary');
    expect(screen.getByText(texts.sexHint)).toBeInTheDocument();
  });

  it('say what a level of activity means under the list it is chosen from', async () => {
    open();
    expect(screen.getByText(texts.activityHint.moderate)).toBeInTheDocument();

    await userEvent.selectOptions(
      screen.getByLabelText(new RegExp(`^${texts.activityLevel}`)),
      'sedentary',
    );

    expect(screen.getByText(texts.activityHint.sedentary)).toBeInTheDocument();
    expect(screen.queryByText(texts.activityHint.moderate)).toBeNull();
  });
});

describe('the figures beside the steps of a first profile', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('say what to type until there is a body to work them out from, and then what it comes to', async () => {
    const { asked } = open();
    expect(screen.getByText(messages.caloriePreview.pending)).toBeInTheDocument();

    await aBody();

    // The step of the body chooses no pace: maintenance and the figure at rest, the target with the pace.
    expect(await screen.findByText('2759 kcal')).toBeInTheDocument();
    expect(screen.getByText('1780 kcal')).toBeInTheDocument();
    expect(screen.getByText(messages.caloriePreview.targetNext)).toBeInTheDocument();
    expect(screen.queryByText('2209 kcal')).not.toBeInTheDocument();
    expect(screen.queryByText(messages.caloriePreview.dailyTarget)).not.toBeInTheDocument();
    await next();
    expect(await screen.findByText('2209 kcal')).toBeInTheDocument();
    expect(screen.queryByText(messages.caloriePreview.targetNext)).not.toBeInTheDocument();
    expect(asked()).toEqual({
      age: 30,
      sex: null,
      heightCm: 180,
      weightKg: 80,
      activityLevel: 'moderate',
      dietType: 'balanced',
      customMacroSplit: null,
      customProteinPerKg: null,
      // The targets the diet's way: no grams that stand.
      macroGrams: null,
      weeklyLossTarget: '0.5',
      manualCalorieTarget: null,
      expenditureCorrection: 0,
    });
  });

  it('stand beside every pace on the step that asks for one, with a word for a pace that a limit slowed', async () => {
    open();
    await aBody();
    await next();
    await screen.findByText('2209 kcal');

    const paces = within(screen.getByRole('group', { name: texts.pace })).getAllByRole('radio');

    expect(paces.map((pace) => plain(pace.closest('label')!.textContent))).toEqual([
      'Keep my weight2759 kcal a day',
      'Lose 0.25 kg a week2484 kcal a day',
      'Lose 0.5 kg a week2209 kcal a day',
      'Lose 0.75 kg a week2069 kcal a day · slowed',
      'Lose 1 kg a week2069 kcal a day · slowed',
    ]);
    // Half a kilogram a week is where a new profile begins.
    expect(paces.map((pace) => (pace as HTMLInputElement).checked)).toEqual([
      false,
      false,
      true,
      false,
      false,
    ]);
    expect(screen.getByText(texts.paceSlowedNote)).toBeInTheDocument();
  });

  it('name the paces in pounds for an account that weighs in them, and are asked for in kilograms', async () => {
    const { asked } = open({ unit: 'lb' });
    await aBody({ weight: '176.4', unit: 'lb' });
    await next();
    await screen.findByText('2209 kcal');

    expect(screen.getByRole('radio', { name: /Lose 1\.1[ \u00a0]lb a week/ })).toBeInTheDocument();
    expect(asked()).toMatchObject({ weightKg: 80.01 });
  });

  it('follow the diet to the custom one with the split it begins with, the moment it is chosen', async () => {
    const { asked } = open();
    await aBody();
    await next();
    await next();

    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'custom');

    // The fields of the split are drawn by the same change that the figures are read on: nothing more has to be typed.
    await vi.waitFor(() =>
      expect(asked()).toMatchObject({
        dietType: 'custom',
        customMacroSplit: { protein: 25, fat: 30, carbs: 45 },
      }),
    );
    expect(await screen.findByText('2209 kcal')).toBeInTheDocument();
  });

  it('say what no pace comes to once a target typed by hand sets the target', async () => {
    open();
    await aBody();
    await next();
    await screen.findByText('2209 kcal');
    // As the API answers figures with a target typed by hand: it is the target, whatever the pace.
    vi.mocked(api.post).mockImplementation((_path: string, body?: unknown) =>
      Promise.resolve(
        ((body as { manualCalorieTarget?: number | null } | undefined)?.manualCalorieTarget
          ? aPreview({ source: 'manual_override', dailyTarget: 1900 })
          : aPreview()) as never,
      ),
    );
    const pace = within(screen.getByRole('group', { name: texts.pace }));

    await userEvent.type(
      screen.getByRole('spinbutton', {
        name: (name) => name.startsWith(texts.manualKcalOverride),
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

  it('say, once grams that stand are chosen, that they decide a target left untyped', async () => {
    open();
    await aBody();
    await next();
    await screen.findByText('2209 kcal');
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
    expect(screen.getByText(/Leave it empty and the pace decides\./)).toBeInTheDocument();
    await next();
    await userEvent.click(screen.getByRole('radio', { name: texts.targetsWayGrams }));

    await back();

    expect(
      await screen.findByText(/Leave it empty and the grams that stand decide\./),
    ).toBeInTheDocument();
  });

  it('say a target typed beside grams that stand sets it, not the grams', async () => {
    open();
    await aBody();
    await next();
    await screen.findByText('2209 kcal');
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
    await next();
    await userEvent.click(screen.getByRole('radio', { name: texts.targetsWayGrams }));
    await back();
    const pace = within(screen.getByRole('group', { name: texts.pace }));
    await pace.findByText('With grams that stand, the pace does not change the calorie target.');

    await userEvent.type(
      screen.getByRole('spinbutton', {
        name: (name) => name.startsWith(texts.manualKcalOverride),
      }),
      '2000',
    );

    expect(
      await pace.findByText(
        'With a target typed by hand, the pace does not change the calorie target.',
      ),
    ).toBeInTheDocument();
  });

  it('follow the pace that is chosen', async () => {
    const { asked } = open();
    await aBody();
    await next();
    await screen.findByText('2209 kcal');

    await userEvent.click(screen.getByRole('radio', { name: /Keep my weight/ }));

    await vi.waitFor(() => expect(asked()).toMatchObject({ weeklyLossTarget: null }));
  });
});

describe('the profile the steps make', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('holds everything the three steps asked for, and is handed on once the API has it', async () => {
    const { sent, onMade } = open();
    await aBody({ name: ' Anna ', age: '41', height: '168', weight: '70.5' });
    await userEvent.selectOptions(screen.getByLabelText(new RegExp(`^${texts.sex}`)), 'female');
    await userEvent.selectOptions(
      screen.getByLabelText(new RegExp(`^${texts.activityLevel}`)),
      'light',
    );
    await next();
    await userEvent.click(screen.getByRole('radio', { name: /Lose 0\.25[ \u00a0]kg a week/ }));
    await userEvent.type(
      screen.getByRole('spinbutton', { name: /^Weight to work towards \(kg\)/ }),
      '64',
    );
    await next();
    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'vegetarian');
    await userEvent.clear(screen.getByLabelText(texts.mealsPerDay));
    await userEvent.type(screen.getByLabelText(texts.mealsPerDay), '4');
    await userEvent.click(
      screen.getByRole('button', { name: messages.pickers.allergensPlaceholder }),
    );
    await userEvent.click(screen.getByRole('checkbox', { name: messages.enums.allergen.peanuts }));

    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));

    expect(sent()).toEqual({
      name: 'Anna',
      age: 41,
      sex: 'female',
      heightCm: 168,
      weightKg: 70.5,
      targetWeightKg: 64,
      targetWeightBy: null,
      mealShares: false,
      // A new profile tracks water.
      waterTargetMl: 2000,
      waterTracking: true,
      activityLevel: 'light',
      dietType: 'vegetarian',
      customMacroSplit: null,
      customProteinPerKg: null,
      macroGrams: null,
      macroKinds: null,
      // Every day of the week usual: the week is set in the profile.
      weekKinds: null,
      // The diary's reminder off, at its usual hour.
      diaryReminders: false,
      diaryReminderHour: 20,
      weeklyLossTarget: '0.25',
      manualCalorieTarget: null,
      mealCount: 4,
      weightReminderCadence: 'weekly',
      // A new profile is reminded of cooking ahead, not of water.
      cookingReminders: true,
      waterReminders: false,
      // The planner with the diary, where nothing else is chosen.
      diaryOnly: false,
      // Breakfasts without meat or fish, shown ticked on the vegetarian diet, are kept as they were set: off.
      preferences: { allergens: ['peanuts'], meatlessBreakfasts: false, sweetBreakfasts: false },
    });
    await vi.waitFor(() =>
      expect(onMade).toHaveBeenCalledWith(expect.objectContaining({ id: 'made', name: 'Anna' })),
    );
  });

  it('keeps breakfasts without meat or fish where they are ticked, and shows them fixed on a vegan diet', async () => {
    const { sent } = open();
    await aBody();
    await next();
    await next();
    const box = screen.getByRole('checkbox', { name: messages.meatlessBreakfasts.label });
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'vegan');
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    expect(box).toHaveAccessibleDescription(messages.meatlessBreakfasts.already);
    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'balanced');

    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));

    expect(sent()).toMatchObject({
      dietType: 'balanced',
      preferences: { meatlessBreakfasts: true },
    });
  });

  it('keeps sweet breakfasts where they are ticked, without a word on meat or fish', async () => {
    const { sent } = open();
    await aBody();
    await next();
    await next();
    await userEvent.click(screen.getByRole('checkbox', { name: messages.sweetBreakfasts.label }));
    const meatless = screen.getByRole('checkbox', { name: messages.meatlessBreakfasts.label });
    expect(meatless).toBeChecked();
    expect(meatless).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));

    expect(sent()).toMatchObject({
      preferences: { meatlessBreakfasts: false, sweetBreakfasts: true },
    });
  });

  it('ask first in the last step whether the profile plans or keeps the diary alone, which puts the planner out of sight', async () => {
    const { sent } = open();
    await aBody();
    await next();
    await next();
    const planner = screen.getByRole('radio', { name: texts.usePlanner });
    const diary = screen.getByRole('radio', { name: texts.useDiary });
    expect(planner).toBeChecked();
    expect(screen.getByRole('group', { name: texts.use })).toBeInTheDocument();
    expect(screen.getByText(plain(texts.wizard.foodLead))).toBeInTheDocument();
    // The planner's choices are there for a profile that plans.
    await userEvent.click(
      screen.getByRole('button', { name: messages.pickers.allergensPlaceholder }),
    );
    await userEvent.click(screen.getByRole('checkbox', { name: messages.enums.allergen.peanuts }));

    await userEvent.click(diary);

    expect(diary).toBeChecked();
    expect(screen.getByText(plain(texts.wizard.foodLeadDiary))).toBeInTheDocument();
    expect(screen.queryByText(plain(texts.wizard.foodLead))).not.toBeInTheDocument();
    expect(screen.getByText(texts.allergensLabel).closest('.hidden')).not.toBeNull();
    expect(
      screen.getByRole('checkbox', { name: messages.meatlessBreakfasts.label }).closest('.hidden'),
    ).not.toBeNull();
    // The diet stays: it shares the day's energy, for a diary too.
    expect(screen.getByLabelText(texts.dietType).closest('.hidden')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));

    // What was chosen before stays as it was chosen.
    expect(sent()).toMatchObject({
      diaryOnly: true,
      preferences: { allergens: ['peanuts'], meatlessBreakfasts: false, sweetBreakfasts: false },
    });
  });

  it('make a profile with grams that stand on the custom diet, with no split of its own', async () => {
    const { sent } = open();
    await aBody();
    await next();
    await next();
    // The targets come to 138 g, 74 g and 249 g: the grams begin with them, though the custom diet is chosen first.
    await screen.findByText('2209 kcal');
    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'custom');
    await userEvent.click(screen.getByRole('radio', { name: texts.targetsWayGrams }));
    const protein = screen.getByRole('spinbutton', { name: texts.gramsProtein });
    await userEvent.clear(protein);
    await userEvent.type(protein, '150');

    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));

    // The other two begin with what the targets came to: 74 g and 249 g.
    expect(sent()).toMatchObject({
      dietType: 'custom',
      customMacroSplit: null,
      customProteinPerKg: null,
      macroGrams: { protein: 150, fat: 74, carbs: 249 },
    });
  });

  it('is not made by the second half of a double click that brought the reader to the last step', async () => {
    const { sent } = open();
    await aBody();
    await next();

    await userEvent.dblClick(screen.getByRole('button', { name: messages.common.next }));

    expect(heading(3, steps.food)).toBeInTheDocument();
    expect(sent()).toBeUndefined();
  });

  it('is not made with a split of the custom diet that does not add up', async () => {
    const { sent } = open();
    await aBody();
    await next();
    await next();
    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'custom');
    await userEvent.clear(screen.getByLabelText(texts.split.protein));
    await userEvent.type(screen.getByLabelText(texts.split.protein), '30');

    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));

    expect(sent()).toBeUndefined();
    expect(screen.getByRole('alert')).toHaveTextContent(plain(texts.splitSumRefused));
  });

  it('says what the API refused, and stays where it was', async () => {
    open({ made: () => Promise.reject(new ApiClientError(409, 'PROFILE_LIMIT_REACHED', 'limit')) });
    await aBody();
    await next();
    await next();

    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      messages.errors.PROFILE_LIMIT_REACHED,
    );
    expect(heading(3, steps.food)).toBeInTheDocument();
  });
});

describe('somebody for whom losing weight is a risk, on the steps of a first profile', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is told where the pace is chosen that no loss is planned, and sends the goal with no word about a risk', async () => {
    const { sent } = open();
    await aBody({ age: '16' });
    await next();

    expect(screen.getByText(plain(texts.risk.minor))).toBeInTheDocument();
    expect(screen.getByText(texts.risk.held)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /risk/i })).toBeNull();
    await next();
    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));

    expect(sent()).toMatchObject({ age: 16, weeklyLossTarget: '0.5' });
    expect(sent()).not.toHaveProperty('acknowledgeRisk');
  });

  it('is told where to turn when the body is underweight', async () => {
    open();
    await aBody({ age: '25', weight: '45' });
    await next();

    expect(screen.getByText(plain(texts.risk.underweight))).toBeInTheDocument();
    expect(screen.getByText(texts.risk.help)).toBeInTheDocument();
  });

  it('is told nothing, and sends no word about a risk, when the goal is to keep the weight', async () => {
    const { sent } = open();
    await aBody({ age: '16' });
    await next();

    await userEvent.click(screen.getByRole('radio', { name: /Keep my weight/ }));
    expect(screen.queryByText(texts.risk.minor)).toBeNull();
    await next();
    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));

    expect(sent()).not.toHaveProperty('acknowledgeRisk');
    expect(sent()).toMatchObject({ weeklyLossTarget: null });
  });
});
