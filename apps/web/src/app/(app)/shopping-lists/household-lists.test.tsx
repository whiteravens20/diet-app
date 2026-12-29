// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HouseholdList, Profile } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { plain } from '@/testing/spaces';
import messages from '../../../../messages/en.json';
import { HouseholdLists } from './household-lists';

const texts = messages.householdLists;
const ADAM = '6f1c2b1e-7a52-4a3a-9d0e-0a1b2c3d4e5f';
const EWA = '7a2d3c4b-8e1f-4a5b-9c0d-1e2f3a4b5c6d';
const PLAN_ADAM = '11111111-1111-4111-8111-111111111111';
const LATER_ADAM = '33333333-3333-4333-8333-333333333333';
const PLAN_EWA = '22222222-2222-4222-8222-222222222222';
const HOUSEHOLD = '44444444-4444-4444-8444-444444444444';
const CHICKEN = '55555555-5555-4555-8555-555555555555';

const profiles = [
  { id: ADAM, name: 'Adam' },
  { id: EWA, name: 'Ewa' },
] as Profile[];

const aHousehold = (over: Partial<HouseholdList> = {}): HouseholdList => ({
  id: HOUSEHOLD,
  fromDate: '2026-01-06',
  toDate: '2026-01-07',
  parts: [
    {
      listId: '66666666-6666-4666-8666-666666666666',
      planId: PLAN_ADAM,
      profileId: ADAM,
      profile: 'Adam',
      fromDate: '2026-01-06',
      toDate: '2026-01-07',
      stale: false,
    },
    {
      listId: '77777777-7777-4777-8777-777777777777',
      planId: PLAN_EWA,
      profileId: EWA,
      profile: 'Ewa',
      fromDate: '2026-01-06',
      toDate: '2026-01-07',
      stale: false,
    },
  ],
  groups: [
    {
      category: 'meat',
      estimatedCalories: 360,
      items: [
        {
          id: CHICKEN,
          ingredientId: '88888888-8888-4888-8888-888888888888',
          name: 'Chicken breast',
          category: 'meat',
          totalQuantity: 300,
          unit: 'g',
          displayUnit: 'g',
          gramsPerPiece: null,
          alreadyHaveQuantity: 0,
          toBuyQuantity: 300,
          purchasedQuantity: null,
          boughtLooseOn: null,
          byWeight: false,
          frozenKept: 0,
          pantries: [],
          pantryBestBefore: null,
          pastInPantry: false,
          estimatedCalories: 360,
          packs: null,
          buyLater: [],
          checked: false,
          shares: [
            { profileId: ADAM, profile: 'Adam', totalQuantity: 150 },
            { profileId: EWA, profile: 'Ewa', totalQuantity: 150 },
          ],
        },
      ],
    },
  ],
  totalEstimatedCalories: 360,
  stale: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const aPlan = (id: string, startDate: string) => ({
  id,
  startDate,
  durationDays: 7,
  dietType: 'balanced',
});

function show(households: HouseholdList[] = [aHousehold()], folded = false) {
  vi.spyOn(api, 'get').mockImplementation((path: string) =>
    Promise.resolve(
      (path === '/household-lists'
        ? households
        : path.startsWith(`/meal-plans?profileId=${ADAM}`)
          ? // The one that begins last first, as the API gives them.
            { items: [aPlan(LATER_ADAM, '2026-01-12'), aPlan(PLAN_ADAM, '2026-01-05')] }
          : path.startsWith(`/meal-plans?profileId=${EWA}`)
            ? { items: [aPlan(PLAN_EWA, '2026-01-06')] }
            : []) as never,
    ),
  );
  function Host() {
    const [open, setOpen] = useState(!folded);
    const [opened, setOpened] = useState<string | null>(null);
    return (
      <HouseholdLists
        profiles={profiles}
        open={open}
        onFold={setOpen}
        opened={opened}
        onOpen={setOpened}
      />
    );
  }
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Host />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
}

const open = async () =>
  userEvent.click(await screen.findByRole('button', { name: /Adam and Ewa/ }));

describe('the household lists of an account', () => {
  afterEach(() => vi.restoreAllMocks());

  it('are folded under their name until it is pressed, and read only then', async () => {
    show([aHousehold()], true);
    const head = screen.getByRole('button', { name: texts.title });

    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(texts.subhead)).not.toBeVisible();
    expect(api.get).not.toHaveBeenCalledWith('/household-lists');

    await userEvent.click(head);

    expect(head).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(texts.subhead)).toBeVisible();
    expect(await screen.findByRole('button', { name: /Adam and Ewa/ })).toBeInTheDocument();
  });

  it('shows one with whom it is for and what each profile needs of a row, and no proposals', async () => {
    show();
    await open();

    expect(screen.getByText('For: Adam and Ewa')).toBeInTheDocument();
    const row = screen.getByRole('checkbox', { name: 'Chicken breast' }).closest('li')!;
    expect(plain(within(row).getByText(/^Adam/).textContent)).toBe('Adam 150 g · Ewa 150 g');
    // The question is fetched after the rows where a list has it: given the time to come, it does not.
    await expect(
      screen.findByRole('button', { name: messages.shoppingLists.proposals.ask }, { timeout: 300 }),
    ).rejects.toThrow();
  });

  it('is made of a plan of each profile for the days, the newest that has one of them chosen', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(aHousehold() as never);
    show([]);
    await userEvent.click(screen.getByRole('button', { name: texts.open }));
    fireEvent.change(screen.getByLabelText(messages.shoppingLists.fromDate), {
      target: { value: '2026-01-06' },
    });
    fireEvent.change(screen.getByLabelText(messages.shoppingLists.toDate), {
      target: { value: '2026-01-07' },
    });

    // Adam's later plan begins after the days: the one that has them is chosen.
    const adams = await screen.findByRole('combobox', { name: "Adam's plan" });
    expect(adams).toHaveValue(PLAN_ADAM);
    expect(within(adams).getAllByRole('option')).toHaveLength(1);

    // What making it does to the plans' own lists of these days is said before.
    expect(screen.getByText(texts.replaces)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: texts.make }));
    expect(post).toHaveBeenCalledWith('/household-lists', {
      planIds: [PLAN_ADAM, PLAN_EWA],
      fromDate: '2026-01-06',
      toDate: '2026-01-07',
    });
    // The form folds once it is made, or put aside: the focus goes back to what opened it.
    await waitFor(() => expect(screen.getByRole('button', { name: texts.open })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: texts.open }));
    await userEvent.click(screen.getByRole('button', { name: messages.common.cancel }));
    expect(screen.getByRole('button', { name: texts.open })).toHaveFocus();
  });

  it('asks for the plans of two profiles at least', async () => {
    show([]);
    await userEvent.click(screen.getByRole('button', { name: texts.open }));
    fireEvent.change(screen.getByLabelText(messages.shoppingLists.fromDate), {
      target: { value: '2026-01-06' },
    });
    fireEvent.change(screen.getByLabelText(messages.shoppingLists.toDate), {
      target: { value: '2026-01-07' },
    });
    await screen.findByRole('combobox', { name: "Ewa's plan" });

    await userEvent.click(screen.getByRole('checkbox', { name: 'Ewa' }));
    expect(screen.getByRole('button', { name: texts.make })).toBeDisabled();
    expect(screen.getByText(texts.atLeastTwo)).toBeInTheDocument();
  });

  it('ticks a row at once, and sends the tick to the household list', async () => {
    const patch = vi.spyOn(api, 'patch').mockReturnValue(new Promise(() => {}));
    show();
    await open();

    await userEvent.click(screen.getByRole('checkbox', { name: 'Chicken breast' }));
    // The row is drawn anew as ticked, before the server answers.
    expect(screen.getByRole('checkbox', { name: 'Chicken breast' })).toBeChecked();
    expect(patch).toHaveBeenCalledWith(`/household-lists/${HOUSEHOLD}/items/${CHICKEN}`, {
      checked: true,
    });
  });

  it('is deleted as a whole, once that is confirmed', async () => {
    const remove = vi.spyOn(api, 'delete').mockResolvedValue(undefined as never);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    show();
    await open();

    await userEvent.click(screen.getByRole('button', { name: messages.shoppingLists.listOptions }));
    await userEvent.click(screen.getByRole('button', { name: messages.common.delete }));
    expect(confirm).toHaveBeenCalledWith(texts.deleteConfirm);
    expect(remove).toHaveBeenCalledWith(`/household-lists/${HOUSEHOLD}`);
  });
});

describe('the household lists of an account with two of them', () => {
  afterEach(() => vi.restoreAllMocks());
  const NEXT = '99999999-9999-4999-8999-999999999999';
  const next = (over: Partial<HouseholdList> = {}) =>
    aHousehold({ id: NEXT, fromDate: '2026-01-13', toDate: '2026-01-14', ...over });
  /** The buttons that open the lists, by the days in their names. */
  const lists = () => screen.getAllByRole('button', { name: /Adam and Ewa/ });
  /** The lists are read once: what an answer leaves of them is seen before they are read again. */
  const readOnce = () => {
    const read = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation((path: string) =>
      path === '/household-lists' ? new Promise<never>(() => undefined) : read(path),
    );
  };

  it('keep the other one opened while the one before is being deleted', async () => {
    let gone: () => void = () => undefined;
    vi.spyOn(api, 'delete').mockReturnValue(
      new Promise<void>((resolve) => (gone = resolve)) as never,
    );
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    show([aHousehold(), next()]);
    await screen.findAllByRole('button', { name: /Adam and Ewa/ });
    await userEvent.click(lists()[0]!);
    await userEvent.click(screen.getByRole('button', { name: messages.shoppingLists.listOptions }));
    await userEvent.click(screen.getByRole('button', { name: messages.common.delete }));

    await userEvent.click(lists()[1]!);
    readOnce();
    await act(async () => gone());

    await waitFor(() => expect(lists()).toHaveLength(1));
    expect(lists()[0]).toHaveAttribute('aria-pressed', 'true');
  });

  it('keep the other one while the one before is made again, which takes the place of that one alone', async () => {
    let made: (list: HouseholdList) => void = () => undefined;
    vi.spyOn(api, 'post').mockReturnValue(
      new Promise<HouseholdList>((resolve) => (made = resolve)) as never,
    );
    show([aHousehold({ stale: true }), next()]);
    await screen.findAllByRole('button', { name: /Adam and Ewa/ });
    const replaced = lists()[0]!;
    await userEvent.click(replaced);
    await userEvent.click(screen.getByRole('button', { name: messages.shoppingLists.staleUpdate }));

    await userEvent.click(lists()[1]!);
    readOnce();
    await act(async () => made(aHousehold({ id: '99999999-9999-4999-8999-99999999999a' })));
    await waitFor(() => expect(replaced).not.toBeInTheDocument());

    // The list made again, and the other one, of the days after, still open.
    expect(lists()).toHaveLength(2);
    expect(lists()[1]!.textContent).toMatch(/13.*14/);
    expect(lists()[1]).toHaveAttribute('aria-pressed', 'true');
    // It matches its plans, as the one it replaced no longer did.
    await userEvent.click(lists()[0]!);
    expect(lists()[0]).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: messages.shoppingLists.staleUpdate })).toBeNull();
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/household-lists', {
      planIds: [PLAN_ADAM, PLAN_EWA],
      fromDate: '2026-01-06',
      toDate: '2026-01-07',
    });
  });

  it('show one made again in the place of the one it replaced, though the form of a new one was opened meanwhile', async () => {
    let made: (list: HouseholdList) => void = () => undefined;
    vi.spyOn(api, 'post').mockReturnValue(new Promise((resolve) => (made = resolve)) as never);
    show([aHousehold({ stale: true })]);
    await screen.findByRole('button', { name: /Adam and Ewa/ });
    const replaced = lists()[0]!;
    await userEvent.click(replaced);
    await userEvent.click(screen.getByRole('button', { name: messages.shoppingLists.staleUpdate }));

    await userEvent.click(screen.getByRole('button', { name: texts.open }));
    fireEvent.change(screen.getByLabelText(messages.shoppingLists.fromDate), {
      target: { value: '2026-01-08' },
    });
    readOnce();
    await act(async () => made(aHousehold({ id: '99999999-9999-4999-8999-99999999999c' })));
    await waitFor(() => expect(replaced).not.toBeInTheDocument());

    expect(lists()).toHaveLength(1);
    expect(lists()[0]).toHaveAttribute('aria-pressed', 'true');
    // The form is as it was left.
    expect(screen.getByLabelText(messages.shoppingLists.fromDate)).toHaveValue('2026-01-08');
  });

  it('say by its days why the list of a form put away was not made, and no more in a form opened after that', async () => {
    let fail: (why: Error) => void = () => undefined;
    vi.spyOn(api, 'post').mockReturnValue(
      new Promise((_resolve, reject) => (fail = reject)) as never,
    );
    show([next()]);
    const begin = async (from: string, to: string) => {
      await userEvent.click(screen.getByRole('button', { name: texts.open }));
      fireEvent.change(screen.getByLabelText(messages.shoppingLists.fromDate), {
        target: { value: from },
      });
      fireEvent.change(screen.getByLabelText(messages.shoppingLists.toDate), {
        target: { value: to },
      });
      await screen.findByRole('combobox', { name: "Adam's plan" });
    };
    const cancel = () =>
      userEvent.click(screen.getByRole('button', { name: messages.common.cancel }));
    await begin('2026-01-06', '2026-01-07');
    await userEvent.click(screen.getByRole('button', { name: texts.make }));
    await cancel();

    await begin('2026-01-08', '2026-01-09');
    await act(async () => fail(new Error('no connection')));
    expect(plain(screen.getByRole('alert').textContent)).toMatch(
      new RegExp(`^.*6.*7.*: ${texts.errMake}$`),
    );

    // Sent and failed itself, it says so as it is; put away and opened again, nothing.
    await userEvent.click(screen.getByRole('button', { name: texts.make }));
    await act(async () => fail(new Error('no connection')));
    expect(screen.getByRole('alert').textContent).toBe(texts.errMake);
    await cancel();
    await userEvent.click(screen.getByRole('button', { name: texts.open }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('leave a form opened anew open, with its days, once the list of the one before is made', async () => {
    let made: (list: HouseholdList) => void = () => undefined;
    vi.spyOn(api, 'post').mockReturnValue(new Promise((resolve) => (made = resolve)) as never);
    show([next()]);
    const day = (label: string) => screen.getByLabelText(label);
    const days = (from: string, to: string) => {
      fireEvent.change(day(messages.shoppingLists.fromDate), { target: { value: from } });
      fireEvent.change(day(messages.shoppingLists.toDate), { target: { value: to } });
    };
    await userEvent.click(screen.getByRole('button', { name: texts.open }));
    days('2026-01-06', '2026-01-07');
    await screen.findByRole('combobox', { name: "Adam's plan" });
    await userEvent.click(screen.getByRole('button', { name: texts.make }));
    await userEvent.click(screen.getByRole('button', { name: messages.common.cancel }));

    await userEvent.click(screen.getByRole('button', { name: texts.open }));
    days('2026-01-08', '2026-01-09');
    await act(async () => made(aHousehold({ id: '99999999-9999-4999-8999-99999999999b' })));

    expect(day(messages.shoppingLists.fromDate)).toHaveValue('2026-01-08');
  });

  it('keep the one opened when a new one is made with the form beside it', async () => {
    vi.spyOn(api, 'post').mockResolvedValue(
      aHousehold({ id: '99999999-9999-4999-8999-99999999999a' }) as never,
    );
    show([next()]);
    await userEvent.click(await screen.findByRole('button', { name: /Adam and Ewa/ }));
    await userEvent.click(screen.getByRole('button', { name: texts.open }));
    fireEvent.change(screen.getByLabelText(messages.shoppingLists.fromDate), {
      target: { value: '2026-01-06' },
    });
    fireEvent.change(screen.getByLabelText(messages.shoppingLists.toDate), {
      target: { value: '2026-01-07' },
    });
    await screen.findByRole('combobox', { name: "Adam's plan" });
    readOnce();
    await userEvent.click(screen.getByRole('button', { name: texts.make }));

    await waitFor(() => expect(lists()).toHaveLength(2));
  });
});

describe('the household lists, when they cannot be read', () => {
  afterEach(() => vi.restoreAllMocks());

  it('says why instead of showing none', async () => {
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      path === '/household-lists'
        ? Promise.reject(new ApiClientError(0, 'NETWORK', 'Failed to fetch'))
        : Promise.resolve([] as never),
    );
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <HouseholdLists
            profiles={profiles}
            open
            onFold={vi.fn()}
            opened={null}
            onOpen={vi.fn()}
          />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
  });

  it('say of a profile whose plans could not be read why, not that it has none', async () => {
    show([]);
    const answer = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation((path: string) =>
      path.startsWith(`/meal-plans?profileId=${EWA}`)
        ? Promise.reject(new ApiClientError(0, 'NETWORK', 'Failed to fetch'))
        : answer(path),
    );
    await userEvent.click(screen.getByRole('button', { name: texts.open }));

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    // Adam's plans are of January 2026, none of which has a day of the days the form begins with.
    expect(screen.getAllByText(texts.noPlan)).toHaveLength(1);
  });
});
