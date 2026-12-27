// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EatenPantries, EatenPantry } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { spaced, wholeText } from '@/testing/spaces';
import messages from '../../messages/en.json';
import pl from '../../messages/pl.json';
import { useEatenPantry } from './eaten-pantry';

const texts = messages.eatenPantry;
const PATH =
  '/meal-plans/11111111-1111-4111-8111-111111111111/meals/33333333-3333-4333-8333-333333333333';
const CHICKEN = '55555555-5555-4555-8555-555555555551';
const EGG = '55555555-5555-4555-8555-555555555552';
/** Of a lunch of chicken and two eggs, what taking it off a pantry of 400 g of chicken and six eggs would take. */
const OFFER: EatenPantry = {
  profileName: 'Paweł',
  offer: [
    {
      ingredientId: CHICKEN,
      name: 'Chicken breast',
      eaten: { quantity: 150, unit: 'g' },
      held: { quantity: 400, unit: 'g' },
      taken: { quantity: 150, unit: 'g' },
      borrowed: null,
    },
    {
      ingredientId: EGG,
      name: 'Egg',
      eaten: { quantity: 2, unit: 'piece', grams: 110 },
      held: { quantity: 6, unit: 'piece', grams: 330 },
      taken: { quantity: 2, unit: 'piece', grams: 110 },
      borrowed: null,
    },
  ],
  taken: [],
};
/** The same, once it was taken. */
const TAKEN: EatenPantry = {
  profileName: 'Paweł',
  offer: [],
  taken: OFFER.offer.map((line) => ({ ...line, held: { ...line.held, quantity: 0 } })),
};
const NOTHING: EatenPantry = { profileName: 'Paweł', offer: [], taken: [] };
/** Ewa's portion of the same lunch eaten by both: of the chicken, 50 g her pantry lacks, which Paweł's lends. */
const HERS: EatenPantry = {
  profileName: 'Ewa',
  offer: [
    {
      ingredientId: CHICKEN,
      name: 'Chicken breast',
      eaten: { quantity: 120, unit: 'g' },
      held: { quantity: 70, unit: 'g' },
      taken: { quantity: 120, unit: 'g' },
      borrowed: { amount: { quantity: 50, unit: 'g' }, from: 'Paweł' },
    },
  ],
  taken: [],
};
/** The same, once it was taken. */
const HERS_TAKEN: EatenPantry = {
  profileName: 'Ewa',
  offer: [],
  taken: HERS.offer.map((line) => ({ ...line, held: { ...line.held, quantity: 0 } })),
};

/** A page with a meal or an entry at `PATH`, which asks what eating it does to the pantry as the page would. */
function Page({ remove }: { remove: () => void }) {
  const pantry = useEatenPantry();
  return (
    <>
      <button type="button" onClick={() => pantry.ask(PATH, 'take')}>
        eaten
      </button>
      <button type="button" onClick={() => pantry.ask(PATH, 'give-back')}>
        not eaten
      </button>
      <button type="button" onClick={() => pantry.ask(PATH, 'remove', { remove })}>
        remove
      </button>
      <button type="button" onClick={() => pantry.ask(PATH, 'take', { both: true })}>
        eaten by both
      </button>
      {pantry.dialog}
    </>
  );
}

/**
 * The page in `language`, the API answering the pantry of `PATH` (or of both portions of it) with `answer` and a take
 * or a giving back with `wrote`.
 */
function opened(
  answer: EatenPantry | EatenPantries | Error,
  wrote: EatenPantry | Error = NOTHING,
  language: 'en' | 'pl' = 'en',
) {
  const get = vi
    .spyOn(api, 'get')
    .mockImplementation(() =>
      answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer as never),
    );
  const post = vi
    .spyOn(api, 'post')
    .mockImplementation(() =>
      wrote instanceof Error ? Promise.reject(wrote) : Promise.resolve(wrote as never),
    );
  const remove = vi.fn();
  render(
    <NextIntlClientProvider locale={language} messages={language === 'en' ? messages : pl}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Page remove={remove} />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  return { get, post, remove };
}

const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const theWindow = async (title: string) =>
  within(await screen.findByRole('dialog', { name: title }));

describe('what eating takes off the pantry, asked once a meal is eaten or an entry written', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('names what it would take, what was eaten and what the pantry holds, and takes it only when told to', async () => {
    const { get, post } = opened(OFFER, TAKEN);

    await press('eaten');

    expect(get).toHaveBeenCalledWith(`${PATH}/pantry`);
    const window = await theWindow(texts.takeTitle);
    expect(window.getByText(texts.takeNote)).toBeInTheDocument();
    expect(window.getByText('Chicken breast')).toBeInTheDocument();
    expect(
      window.getByText(wholeText(spaced('eaten 150 g · in the pantry 400 g · you take 150 g'))),
    ).toBeInTheDocument();
    // What is counted, in its pieces, with what they weigh.
    expect(
      window.getByText(
        wholeText(
          spaced(
            'eaten 2 pieces (110 g) · in the pantry 6 pieces (330 g) · you take 2 pieces (110 g)',
          ),
        ),
      ),
    ).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    // A long list scrolls on its own, and a keyboard reaches it before the buttons below it.
    expect(window.getByRole('group', { name: texts.foods })).toHaveAttribute('tabindex', '0');
    // One portion: no name over it.
    expect(window.queryByRole('heading', { name: 'Paweł' })).toBeNull();

    await userEvent.click(window.getByRole('button', { name: texts.take }));

    expect(post).toHaveBeenCalledWith(`${PATH}/pantry-take`);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it.each([
    ['put away while it was on its way', true],
    ['still open as the next one came', false],
  ])(
    'leaves the next question to be answered by itself once what the one before asked for is done, %s',
    async (_how, putAway) => {
      const { get, post, remove } = opened(OFFER);
      let done: (pantry: unknown) => void = () => undefined;
      post.mockReturnValue(new Promise((resolve) => (done = resolve)) as never);
      await press('eaten');
      const first = await theWindow(texts.takeTitle);
      await userEvent.click(first.getByRole('button', { name: texts.take }));
      if (putAway) await userEvent.click(first.getByRole('button', { name: texts.notNow }));

      get.mockResolvedValue(TAKEN as never);
      await press('remove');
      await theWindow(texts.removeTitle);
      await act(async () => done(TAKEN));

      // The entry waits for its own answer, with its food not given back yet.
      expect(screen.getByRole('dialog', { name: texts.removeTitle })).toBeInTheDocument();
      expect(remove).not.toHaveBeenCalled();
    },
  );

  it('takes nothing when it is not wanted now', async () => {
    const { post } = opened(OFFER);

    await press('eaten');
    await userEvent.click(
      (await theWindow(texts.takeTitle)).getByRole('button', { name: texts.notNow }),
    );

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    ['nothing is offered, as on a day a shopping list covers', NOTHING],
    ['it took already', TAKEN],
    ['the API cannot be asked', new Error('down')],
  ])('asks nothing where %s', async (_where, answer) => {
    const { get, post } = opened(answer);

    await press('eaten');

    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('offers, once the mark is taken back, to give back what was taken, and gives it only when told to', async () => {
    const { post } = opened(TAKEN, NOTHING);

    await press('not eaten');
    const window = await theWindow(texts.giveBackTitle);
    expect(window.getByText(texts.giveBackNote)).toBeInTheDocument();
    expect(window.getByText(spaced('Chicken breast: 150 g'))).toBeInTheDocument();
    expect(window.getByText(spaced('Egg: 2 pieces (110 g)'))).toBeInTheDocument();
    await userEvent.click(window.getByRole('button', { name: texts.keep }));
    expect(post).not.toHaveBeenCalled();

    await press('not eaten');
    await userEvent.click(
      (await theWindow(texts.giveBackTitle)).getByRole('button', { name: texts.giveBack }),
    );

    expect(post).toHaveBeenCalledWith(`${PATH}/pantry-return`);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('asks nothing once the mark is taken back where nothing was taken', async () => {
    opened(OFFER);

    await press('not eaten');

    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers, before an entry that took food is removed, to give it back first, and removes it either way when told to', async () => {
    const { post, remove } = opened(TAKEN, NOTHING);

    await press('remove');
    const window = await theWindow(texts.removeTitle);
    expect(window.getByText(texts.removeNote)).toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();
    await userEvent.click(window.getByRole('button', { name: texts.giveBackAndRemove }));

    expect(post).toHaveBeenCalledWith(`${PATH}/pantry-return`);
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
    // Given back first: the entry goes after the pantry has its food again.
    expect(post.mock.invocationCallOrder[0]!).toBeLessThan(remove.mock.invocationCallOrder[0]!);

    post.mockClear();
    await press('remove');
    await userEvent.click(
      (await theWindow(texts.removeTitle)).getByRole('button', { name: texts.removeOnly }),
    );
    expect(remove).toHaveBeenCalledTimes(2);
    expect(post).not.toHaveBeenCalled();

    await press('remove');
    await userEvent.click(
      (await theWindow(texts.removeTitle)).getByRole('button', { name: messages.common.cancel }),
    );
    expect(remove).toHaveBeenCalledTimes(2);
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    ['nothing was taken', NOTHING],
    ['the API cannot be asked', new Error('down')],
  ])('removes an entry at once where %s', async (_where, answer) => {
    const { post, remove } = opened(answer);

    await press('remove');

    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('says what of a portion the other person’s pantry lends, and whose, before and after it is taken', async () => {
    const { post } = opened(HERS, NOTHING);

    await press('eaten');

    const window = await theWindow(texts.takeTitle);
    expect(
      window.getByText(wholeText(spaced('eaten 120 g · in the pantry 70 g · you take 120 g'))),
    ).toBeInTheDocument();
    expect(
      window.getByText(wholeText(spaced("of which 50 g from Paweł's pantry"))),
    ).toBeInTheDocument();
    // One portion: no word of each person's pantry.
    expect(window.queryByText(texts.byPerson)).toBeNull();
    await userEvent.click(window.getByRole('button', { name: texts.take }));
    expect(post).toHaveBeenCalledWith(`${PATH}/pantry-take`);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    vi.mocked(api.get).mockResolvedValue(HERS_TAKEN as never);
    await press('not eaten');
    const back = await theWindow(texts.giveBackTitle);
    expect(back.getByText(spaced('Chicken breast: 120 g'))).toBeInTheDocument();
    expect(
      back.getByText(wholeText(spaced("of which 50 g from Paweł's pantry"))),
    ).toBeInTheDocument();
  });

  it("asks of a meal eaten by both about each person's portion at once, and takes both on one press", async () => {
    const { get, post } = opened([OFFER, HERS], NOTHING);

    await press('eaten by both');

    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(`${PATH}/pantry/both`);
    const window = await theWindow(texts.takeTitle);
    expect(window.getByText(texts.byPerson)).toBeInTheDocument();
    const headings = window.getAllByRole('heading', { level: 3 }).map((one) => one.textContent);
    expect(headings).toEqual(['Paweł', 'Ewa']);
    expect(window.getAllByText('Chicken breast')).toHaveLength(2);
    expect(
      window.getByText(wholeText(spaced("of which 50 g from Paweł's pantry"))),
    ).toBeInTheDocument();
    await userEvent.click(window.getByRole('button', { name: texts.take }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(post.mock.calls).toEqual([[`${PATH}/pantry-take/both`]]);
  });

  it('asks of a meal eaten by both only about the portion with something to take, still taking both together', async () => {
    const { post } = opened([NOTHING, HERS], NOTHING);

    await press('eaten by both');

    const window = await theWindow(texts.takeTitle);
    expect(window.queryByText(texts.byPerson)).toBeNull();
    expect(window.queryByRole('heading', { level: 3 })).toBeNull();
    expect(window.getAllByText('Chicken breast')).toHaveLength(1);
    await userEvent.click(window.getByRole('button', { name: texts.take }));
    await waitFor(() => expect(post).toHaveBeenCalledWith(`${PATH}/pantry-take/both`));
  });

  it('says why where taking fails, and keeps the window open', async () => {
    opened(OFFER, new ApiClientError(500, 'ERROR', 'down'));

    await press('eaten');
    const window = await theWindow(texts.takeTitle);
    await userEvent.click(window.getByRole('button', { name: texts.take }));

    expect(await window.findByRole('alert')).toHaveTextContent(texts.errTake);
    expect(screen.getByRole('dialog', { name: texts.takeTitle })).toBeInTheDocument();
  });

  it('says it in Polish', async () => {
    opened(OFFER, NOTHING, 'pl');

    await press('eaten');

    const window = await theWindow(pl.eatenPantry.takeTitle);
    expect(
      window.getByText(wholeText(spaced('zjedzone: 150 g · w spiżarni: 400 g · zdejmiesz: 150 g'))),
    ).toBeInTheDocument();
    expect(
      window.getByText(
        wholeText(
          spaced(
            'zjedzone: 2 sztuki (110 g) · w spiżarni: 6 sztuk (330 g) · zdejmiesz: 2 sztuki (110 g)',
          ),
        ),
      ),
    ).toBeInTheDocument();
    expect(window.getByRole('button', { name: pl.eatenPantry.take })).toBeInTheDocument();
  });

  it('says in Polish what the other person’s pantry lends, and whose', async () => {
    opened([OFFER, HERS], NOTHING, 'pl');

    await press('eaten by both');

    const window = await theWindow(pl.eatenPantry.takeTitle);
    // Its spaces that hold one letter to the next word are read as spaces.
    expect(
      window.getByText(spaced(pl.eatenPantry.byPerson.replaceAll('\u00a0', ' '))),
    ).toBeInTheDocument();
    expect(
      window.getByText(wholeText(spaced('w tym 50 g ze spiżarni: Paweł'))),
    ).toBeInTheDocument();
  });
});
