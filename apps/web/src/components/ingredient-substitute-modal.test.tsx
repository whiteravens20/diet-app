// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlannedIngredient, SwapPreview } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import messages from '../../messages/en.json';
import polish from '../../messages/pl.json';
import { IngredientSubstituteModal } from './ingredient-substitute-modal';
import { plain } from '@/testing/spaces';

const taken = (ingredientId: string, name: string, quantity: number): PlannedIngredient => ({
  ingredientId,
  name,
  quantity,
  unit: 'g',
  display: { quantity, unit: 'g' },
  note: null,
});
const rice = taken('11111111-1111-4111-8111-111111111111', 'White rice', 120);
const chickpeas = taken('22222222-2222-4222-8222-222222222222', 'Chickpeas', 265);
const meal = {
  id: '33333333-3333-4333-8333-333333333333',
  recipe: { id: '44444444-4444-4444-8444-444444444444', title: 'Chicken with rice' },
  ingredients: [rice],
};

/** Chickpeas for the rice of the meal: the same energy, and nothing in the way. */
const aPreview = (over: Partial<SwapPreview> = {}): SwapPreview => ({
  before: { calories: 900, protein: 65, fat: 22, carbs: 110 },
  after: { calories: 902, protein: 66, fat: 24, carbs: 108 },
  calorieDelta: 2,
  macroDelta: { protein: 1, fat: 2, carbs: -2 },
  from: rice,
  to: chickpeas,
  sizing: 'energy',
  merged: false,
  violations: [],
  moved: [],
  outsideLimits: [],
  cooking: null,
  valid: true,
  ...over,
});

/** The modal with the rice picked and chickpeas chosen in its place, the API answering `preview`. */
async function substituting(preview: SwapPreview, locale: 'en' | 'pl' = 'en') {
  const texts = locale === 'en' ? messages : polish;
  vi.spyOn(api, 'get').mockImplementation((path: string) =>
    Promise.resolve(
      (path === '/users/me'
        ? { aiMode: 'none' }
        : path.startsWith('/ingredients')
          ? [{ id: chickpeas.ingredientId, name: chickpeas.name }]
          : []) as never,
    ),
  );
  const post = vi
    .spyOn(api, 'post')
    .mockImplementation((path: string) =>
      Promise.resolve(
        (path.endsWith('/preview')
          ? preview
          : { plan: {}, rebalance: null, aiMeta: null }) as never,
      ),
    );
  const onApplied = vi.fn();
  const onClose = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const readAgain = vi.spyOn(client, 'invalidateQueries');
  render(
    <NextIntlClientProvider locale={locale} messages={texts}>
      <QueryClientProvider client={client}>
        <IngredientSubstituteModal
          meal={meal}
          planId="55555555-5555-4555-8555-555555555555"
          mealName={(mealType) => mealType}
          onClose={onClose}
          onApplied={onApplied}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  await userEvent.click(screen.getByRole('button', { name: /White rice/ }));
  await userEvent.type(screen.getByPlaceholderText(texts.pickers.ingredientSearch), 'chick');
  await userEvent.click(await screen.findByRole('button', { name: 'Chickpeas' }));
  const delta = (await screen.findByText(plain(texts.swap.stepDelta))).closest('section')!;
  return {
    post,
    onApplied,
    onClose,
    readAgain,
    delta,
    applyButton: () => screen.getByRole('button', { name: texts.swap.apply }),
  };
}

describe('the substitution of an ingredient, before it is made', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('says in words how much of the substitute comes for how much of the ingredient, in the amounts of the meal', async () => {
    const { applyButton } = await substituting(aPreview());

    expect(
      await screen.findByText(
        '265 g Chickpeas in place of 120 g White rice: as much as holds the same energy.',
      ),
    ).toBeInTheDocument();
    expect(applyButton()).toBeEnabled();
  });

  it('closes once it is made, and once it was put away before that tells the page and closes no window opened after it', async () => {
    const first = await substituting(aPreview());
    await userEvent.click(first.applyButton());
    await waitFor(() => expect(first.onClose).toHaveBeenCalledOnce());
    cleanup();

    const second = await substituting(aPreview());
    let answer: (result: unknown) => void = () => undefined;
    second.post.mockReturnValue(new Promise((resolve) => (answer = resolve)) as never);
    await userEvent.click(second.applyButton());
    cleanup();
    await act(async () => answer({ plan: {}, rebalance: null, aiMeta: null }));

    expect(second.onApplied).toHaveBeenCalledOnce();
    expect(second.onClose).not.toHaveBeenCalled();
  });

  it('names the ingredient a substitute is looked for', async () => {
    await substituting(aPreview());

    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === 'P' && element.textContent === '2. Replace White rice with…',
      ),
    ).toBeInTheDocument();
  });

  it.each(['energy', 'capped', 'mass'] as const)(
    'says it in Polish with both names and both amounts as they stand (%s)',
    async (sizing) => {
      const { delta } = await substituting(aPreview({ sizing }), 'pl');

      const sentence = plain(
        [...delta.querySelectorAll('p')].find((line) => line.textContent!.includes('White rice'))!
          .textContent,
      );
      for (const part of ['White rice', '120 g', 'Chickpeas', '265 g'])
        expect(sentence).toContain(part);
      expect(sentence).not.toMatch(/[{}]|swap\.sizing/);
    },
  );

  it.each([
    [
      'capped',
      '265 g Chickpeas in place of 120 g White rice: three times as much is the most a substitute is given, so the meal holds less energy.',
    ],
    [
      'mass',
      '265 g Chickpeas in place of 120 g White rice: the same amount, as one of the two holds no energy to go by.',
    ],
  ] as const)('says so when the amount was decided another way (%s)', async (sizing, sentence) => {
    await substituting(aPreview({ sizing }));

    expect(await screen.findByText(sentence)).toBeInTheDocument();
  });

  it('says that the recipe has the substitute already', async () => {
    await substituting(aPreview({ merged: true }));

    expect(
      await screen.findByText(
        'The recipe has Chickpeas already: its amount grows, and no second line is written.',
      ),
    ).toBeInTheDocument();
  });

  it('says the portion the meal comes to with its day, and the rest of a pack that comes with the substitute', async () => {
    await substituting(
      aPreview({
        servings: { now: 2, then: 1.47 },
        rest: taken(chickpeas.ingredientId, 'Chickpeas', 37),
      }),
    );

    expect(
      await screen.findByText(
        'The substitution fits the portions of this day to its target: this meal would be 1.47 servings in place of 2.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'The rest of a pack comes with it, so that nothing is left in it: Chickpeas, 37 g.',
      ),
    ).toBeInTheDocument();
  });

  it.each([
    [1, '1 porcję'],
    [2, '2 porcje'],
    [1.47, '1,47 porcji'],
  ])('says the portion in Polish as it is counted (%s)', async (then, said) => {
    const { delta } = await substituting(aPreview({ servings: { now: 1.5, then } }), 'pl');

    expect(plain(delta.textContent)).toContain(`ten posiłek będzie miał ${said} zamiast 1,5.`);
  });

  it('says neither where the portion stays and no rest comes, nor for an instance that does not say', async () => {
    const { delta } = await substituting(aPreview({ servings: null, rest: null }));
    expect(delta.textContent).not.toMatch(/this meal would be|The rest of a pack/);

    cleanup();
    const older = await substituting(aPreview());
    expect(older.delta.textContent).not.toMatch(/this meal would be|The rest of a pack/);
  });

  describe('of a dish cooked for more meals', () => {
    const SENTENCE =
      '265 g Chickpeas in place of 120 g White rice: as much as holds the same energy.';
    const cooked = aPreview({
      cooking: { changes: [{ date: '2026-12-28', mealType: 'lunch' }], stays: [] },
    });
    /** Whether each preview asked for was of the substitution on every meal of the cooking. */
    const asked = (post: Awaited<ReturnType<typeof substituting>>['post']): unknown[] =>
      post.mock.calls
        .filter(([path]) => String(path).endsWith('/preview'))
        .map(([, body]) => (body as { together: boolean }).together);

    it('is worked out as it would be made: on all of them, or on this day alone once that is ticked', async () => {
      const { post, applyButton } = await substituting(cooked);
      await screen.findByText(SENTENCE);
      expect(asked(post)).toEqual([true]);
      // The figures of the other choice are still on their way.
      post.mockReturnValueOnce(new Promise(() => undefined) as never);

      await userEvent.click(
        screen.getByRole('checkbox', { name: messages.mealPlans.cooking.only }),
      );

      expect(asked(post)).toEqual([true, false]);
      // What was said stays meanwhile, and the box that was ticked with it.
      expect(screen.getByText(SENTENCE)).toBeInTheDocument();
      expect(screen.getByRole('checkbox', { name: messages.mealPlans.cooking.only })).toHaveFocus();

      await userEvent.click(applyButton());
      expect(post.mock.calls.find(([path]) => String(path).endsWith('/apply'))![1]).toMatchObject({
        together: false,
      });
    });

    it("says nothing of the substitute chosen before while another one's figures are on their way", async () => {
      const { post } = await substituting(cooked);
      await screen.findByText(SENTENCE);
      vi.mocked(api.get).mockResolvedValue([{ id: 'lentils-id', name: 'Lentils' }] as never);
      post.mockReturnValueOnce(new Promise(() => undefined) as never);

      const search = screen.getByPlaceholderText(messages.pickers.ingredientSearch);
      await userEvent.clear(search);
      await userEvent.type(search, 'lent');
      await userEvent.click(await screen.findByRole('button', { name: 'Lentils' }));

      expect(await screen.findByText(messages.swap.computing)).toBeInTheDocument();
      expect(screen.queryByText(SENTENCE)).toBeNull();
    });
  });

  it('warns when a serving moves by more than a tenth, and makes the substitution once the user accepts that', async () => {
    const { post, applyButton } = await substituting(aPreview({ moved: ['protein', 'carbs'] }));

    expect(
      await screen.findByText(
        'This changes what a serving holds by more than a tenth: protein, carbohydrate.',
      ),
    ).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();

    await userEvent.click(screen.getByRole('checkbox', { name: messages.swap.acceptChange }));
    await userEvent.click(applyButton());

    const applied = post.mock.calls.find(([path]) => String(path).endsWith('/apply'))!;
    expect(applied[1]).toMatchObject({
      fromIngredientId: rice.ingredientId,
      toIngredientId: chickpeas.ingredientId,
      acceptChange: true,
    });
  });

  it('sends nothing accepted where nothing moved', async () => {
    const { post, applyButton, onApplied, readAgain } = await substituting(aPreview());

    await userEvent.click(applyButton());

    expect(post.mock.calls.find(([path]) => String(path).endsWith('/apply'))![1]).toMatchObject({
      acceptChange: false,
    });
    await vi.waitFor(() => expect(onApplied).toHaveBeenCalled());
    // The swap is kept as a recipe of one's own: the lists of recipes are read again to show it.
    expect(readAgain).toHaveBeenCalledWith({ queryKey: ['recipes'] });
  });

  it('says why a substitution may not be made, and does not offer it', async () => {
    const { applyButton } = await substituting(
      aPreview({ valid: false, violations: ['allergen', 'off_diet'] }),
    );

    const reasons = await screen.findByRole('alert');
    expect(reasons.textContent).toContain(messages.swap.violation.allergen);
    expect(reasons.textContent).toContain(messages.swap.violation.off_diet);
    expect(applyButton()).toBeDisabled();
  });

  it('offers what the catalogue itself suggests for the ingredient, without a search, and previews it when it is chosen', async () => {
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve(
        (path === '/users/me'
          ? { aiMode: 'none' }
          : path.endsWith('/substitutes')
            ? [
                {
                  fromIngredientId: rice.ingredientId,
                  to: { id: chickpeas.ingredientId, name: 'Chickpeas' },
                  moved: [],
                },
              ]
            : []) as never,
      ),
    );
    const post = vi.spyOn(api, 'post').mockResolvedValue(aPreview() as never);
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <IngredientSubstituteModal
            meal={meal}
            planId="55555555-5555-4555-8555-555555555555"
            mealName={(mealType) => mealType}
            onClose={() => undefined}
            onApplied={() => undefined}
          />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: /White rice/ }));

    expect(
      await screen.findByText(messages.swap.catalogueSuggests, { exact: false }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Chickpeas' })[0]!);

    expect(
      await screen.findByText(
        '265 g Chickpeas in place of 120 g White rice: as much as holds the same energy.',
      ),
    ).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith(
      '/meal-plans/swap-ingredient/preview',
      expect.objectContaining({ toIngredientId: chickpeas.ingredientId }),
    );
  });

  it('keeps what asks a model in its place on an account with AI off, disabled, over a line that says why', async () => {
    await substituting(aPreview());

    const suggest = screen.getByRole('button', { name: messages.swap.aiSuggest });
    const reword = screen.getByRole('checkbox', {
      name: new RegExp(`^${messages.swap.rewriteWithAi}`),
    });
    const notes = screen.getAllByText(/^AI is off\./);
    expect(notes).toHaveLength(1);
    for (const off of [suggest, reword]) {
      expect(off).toBeDisabled();
      expect(off).toHaveAccessibleDescription(notes[0]!.textContent!);
    }
  });

  it('words a refusal of the API by its code', async () => {
    const { post, applyButton } = await substituting(aPreview());
    post.mockRejectedValueOnce(
      new ApiClientError(422, 'SUBSTITUTION_MOVES_NUTRITION', 'the text of the API'),
    );

    await userEvent.click(applyButton());

    expect(
      await screen.findByText(messages.errors.SUBSTITUTION_MOVES_NUTRITION),
    ).toBeInTheDocument();
  });
});

describe('a substitute a model suggested', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const NOTE = 'the-note-the-api-signed';
  /** The modal of somebody with AI on, the rice picked, and a model asked: it names chickpeas, with `pick` as the note of its pick. */
  async function suggested(pick: string | null) {
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve(
        (path === '/users/me'
          ? { aiMode: 'admin' }
          : path.startsWith('/ingredients')
            ? [{ id: 'lentils-id', name: 'Lentils' }]
            : []) as never,
      ),
    );
    const post = vi.spyOn(api, 'post').mockImplementation((path: string) =>
      Promise.resolve(
        (path.endsWith('/ai-suggest')
          ? {
              toIngredient: { id: chickpeas.ingredientId, name: chickpeas.name },
              aiMeta: {
                provider: pick ? 'ollama' : null,
                model: null,
                failoverChain: [],
                usedDeterministicFallback: !pick,
                fallbackReason: pick ? null : 'all_providers_failed',
                reason: pick ? 'Holds as much protein.' : null,
              },
              pick,
            }
          : path.endsWith('/preview')
            ? aPreview()
            : { plan: {}, rebalance: null, aiMeta: null }) as never,
      ),
    );
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <IngredientSubstituteModal
            meal={meal}
            planId="55555555-5555-4555-8555-555555555555"
            mealName={(mealType) => mealType}
            onClose={() => undefined}
            onApplied={() => undefined}
          />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: /White rice/ }));
    await userEvent.click(
      await screen.findByRole('button', { name: new RegExp(messages.swap.aiSuggest) }),
    );
    await screen.findByText(messages.swap.stepDelta);
    const applied = async (): Promise<Record<string, unknown>> => {
      await userEvent.click(screen.getByRole('button', { name: messages.swap.apply }));
      return post.mock.calls.find(([path]) => (path as string).endsWith('/apply'))![1] as Record<
        string,
        unknown
      >;
    };
    return { applied };
  }

  it('is made with the note that came with it, so that the recipe says a model had a part in it', async () => {
    const { applied } = await suggested(NOTE);

    expect(await applied()).toMatchObject({ toIngredientId: chickpeas.ingredientId, pick: NOTE });
  });

  it("is made without a note when the engine suggested in the model's place", async () => {
    const { applied } = await suggested(null);

    expect(await applied()).not.toHaveProperty('pick');
  });

  it('gives its note to no other substitute: one the user then looks for and picks is their own choice', async () => {
    const { applied } = await suggested(NOTE);
    await userEvent.type(screen.getByPlaceholderText(messages.pickers.ingredientSearch), 'lent');
    await userEvent.click(await screen.findByRole('button', { name: 'Lentils' }));

    const sent = await applied();

    expect(sent).toMatchObject({ toIngredientId: 'lentils-id' });
    expect(sent).not.toHaveProperty('pick');
  });
});

describe('a search for a substitute, when it cannot be read', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('says why, and not that nothing was found', async () => {
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      path.startsWith('/ingredients?search=')
        ? Promise.reject(new ApiClientError(0, 'NETWORK', 'Failed to fetch'))
        : Promise.resolve((path === '/users/me' ? { aiMode: 'none' } : []) as never),
    );
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <IngredientSubstituteModal
            meal={meal}
            planId="55555555-5555-4555-8555-555555555555"
            mealName={(mealType) => mealType}
            onClose={() => undefined}
            onApplied={vi.fn()}
          />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: /White rice/ }));

    await userEvent.type(screen.getByPlaceholderText(messages.pickers.ingredientSearch), 'chick');

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.queryByText(messages.pickers.noMatches)).toBeNull();
  });
});

describe('a substitute a model is asked for', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is of the ingredient it was asked for, and is let go where another is picked meanwhile', async () => {
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve((path === '/users/me' ? { aiMode: 'admin' } : []) as never),
    );
    const answers: ((said: unknown) => void)[] = [];
    const post = vi.spyOn(api, 'post').mockImplementation((path: string) =>
      path.endsWith('/ai-suggest')
        ? new Promise((resolve) => {
            answers.push(resolve as (said: unknown) => void);
          })
        : Promise.resolve(aPreview() as never),
    );
    const chicken = taken('66666666-6666-4666-8666-666666666666', 'Chicken breast', 150);
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <IngredientSubstituteModal
            meal={{ ...meal, ingredients: [chicken, rice] }}
            planId="55555555-5555-4555-8555-555555555555"
            mealName={(mealType) => mealType}
            onClose={() => undefined}
            onApplied={() => undefined}
          />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    const suggest = () => screen.getByRole('button', { name: messages.swap.aiSuggest });
    /** What the exchanges worked out so far are of. */
    const workedOut = () =>
      post.mock.calls
        .filter(([path]) => String(path).endsWith('/preview'))
        .map(([, body]) => (body as { fromIngredientId: string }).fromIngredientId);
    const says = (name: string, reason: string) => ({
      toIngredient: { id: '77777777-7777-4777-8777-777777777777', name },
      aiMeta: { fallbackReason: null, reason },
      pick: 'signed',
    });

    await userEvent.click(screen.getByRole('button', { name: /Chicken breast/ }));
    await waitFor(() => expect(suggest()).toBeEnabled());
    await userEvent.click(suggest());
    await userEvent.click(screen.getByRole('button', { name: /White rice/ }));
    // The rice can be asked about at once.
    await userEvent.click(suggest());
    await act(async () => answers[0]!(says('Turkey breast', 'Lean poultry, like the chicken.')));

    expect(workedOut()).toEqual([]);
    expect(screen.queryByText(/Lean poultry/)).not.toBeInTheDocument();

    await act(async () => answers[1]!(says('Bulgur', 'Cooks like the rice.')));
    expect(await screen.findByText(/Cooks like the rice/)).toBeInTheDocument();
    await waitFor(() => expect(workedOut()).toEqual([rice.ingredientId]));
  });

  const barley = { id: '88888888-8888-4888-8888-888888888888', name: 'Barley' };
  const bulgur = {
    toIngredient: { id: '77777777-7777-4777-8777-777777777777', name: 'Bulgur' },
    aiMeta: { fallbackReason: null, reason: 'Cooks like the rice.' },
    pick: 'signed',
  };

  /** The modal with the rice picked, a model there to be asked and barley named by the catalogue itself; `answer` answers what is sent. */
  async function withBarley(answer: (path: string) => Promise<unknown>) {
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve(
        (path === '/users/me'
          ? { aiMode: 'admin' }
          : path.endsWith('/substitutes')
            ? [{ fromIngredientId: rice.ingredientId, to: barley }]
            : []) as never,
      ),
    );
    const post = vi
      .spyOn(api, 'post')
      .mockImplementation((path: string) => answer(path) as Promise<never>);
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <IngredientSubstituteModal
            meal={meal}
            planId="55555555-5555-4555-8555-555555555555"
            mealName={(mealType) => mealType}
            onClose={() => undefined}
            onApplied={() => undefined}
          />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: /White rice/ }));
    const ask = await screen.findByRole('button', { name: messages.swap.aiSuggest });
    await waitFor(() => expect(ask).toBeEnabled());
    return {
      ask: () => userEvent.click(ask),
      pickBarley: async () =>
        userEvent.click((await screen.findAllByRole('button', { name: barley.name }))[0]!),
      /** What the exchanges worked out so far put in the place of the rice. */
      workedOut: () =>
        post.mock.calls
          .filter(([path]) => String(path).endsWith('/preview'))
          .map(([, body]) => (body as { toIngredientId: string }).toIngredientId),
    };
  }

  it('leaves the one picked by hand meanwhile in its place', async () => {
    let answer: (said: unknown) => void = () => undefined;
    const { ask, pickBarley, workedOut } = await withBarley((path) =>
      path.endsWith('/ai-suggest')
        ? new Promise((resolve) => (answer = resolve))
        : Promise.resolve(aPreview()),
    );

    await ask();
    await pickBarley();
    await act(async () => answer(bulgur));

    await screen.findByText(messages.swap.stepDelta);
    expect(workedOut()).toEqual([barley.id]);
    // The model can be asked again at once.
    expect(screen.getByRole('button', { name: messages.swap.aiSuggest })).toBeEnabled();
  });

  it('is said to have come to nothing where it was asked for, and no longer once one is picked by hand', async () => {
    const { ask, pickBarley } = await withBarley((path) =>
      path.endsWith('/ai-suggest')
        ? Promise.reject(new ApiClientError(429, 'AI_MONTHLY_LIMIT_REACHED', 'No more.'))
        : Promise.resolve(aPreview()),
    );

    await ask();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      messages.errors.AI_MONTHLY_LIMIT_REACHED,
    );

    await pickBarley();
    await screen.findByText(messages.swap.stepDelta);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('asks for its own change of a serving to be accepted, whatever was accepted for the one before', async () => {
    const { ask, pickBarley, workedOut } = await withBarley((path) =>
      Promise.resolve(path.endsWith('/ai-suggest') ? bulgur : aPreview({ moved: ['protein'] })),
    );
    const accepted = () => screen.findByRole('checkbox', { name: messages.swap.acceptChange });
    await pickBarley();
    await userEvent.click(await accepted());
    expect(screen.getByRole('button', { name: messages.swap.apply })).toBeEnabled();

    await ask();

    await waitFor(() => expect(workedOut()).toEqual([barley.id, bulgur.toIngredient.id]));
    expect(await accepted()).not.toBeChecked();
    expect(screen.getByRole('button', { name: messages.swap.apply })).toBeDisabled();
  });
});

describe('a substitution that was refused', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is said beside what makes it, and is not said of another substitute', async () => {
    const { post, applyButton } = await substituting(aPreview());
    post.mockImplementation((path: string) =>
      path.endsWith('/apply')
        ? Promise.reject(new ApiClientError(0, 'NETWORK', 'Nothing answered.'))
        : Promise.resolve(aPreview() as never),
    );
    await userEvent.click(applyButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

    await userEvent.click(screen.getByRole('button', { name: 'Chickpeas' }));

    expect(screen.queryByRole('alert')).toBeNull();
  });
});
