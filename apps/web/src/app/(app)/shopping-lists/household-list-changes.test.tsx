// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HouseholdList, Profile } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { ADAM, aHouseholdList, aRow, EWA } from '@/testing/household-list';
import messages from '../../../../messages/en.json';
import { HouseholdLists } from './household-lists';
import { downloadShoppingListPdf, printShoppingListPdf } from './pdf-document';

vi.mock('./pdf-document', () => ({
  downloadShoppingListPdf: vi.fn(),
  printShoppingListPdf: vi.fn(),
}));

const text = messages.shoppingLists;
const CHICKEN = aRow();
const TURKEY = aRow({ id: '55555555-5555-4555-8555-555555555556', name: 'Turkey' });
const LIST = aHouseholdList([CHICKEN, TURKEY]);
const silence = () => new ApiClientError(0, 'NETWORK', 'Nothing answered.');

/** The list as the server has it once these rows are ticked. */
const ticked = (...rows: (typeof CHICKEN)[]): HouseholdList =>
  aHouseholdList(
    [CHICKEN, TURKEY].map((row) => ({ ...row, checked: rows.some((one) => one.id === row.id) })),
  );

/** The same as an answer that says one thing the page did not know: 450 g of the first row. */
const answered = (...rows: (typeof CHICKEN)[]): HouseholdList => {
  const list = ticked(...rows);
  list.groups[0]!.items[0]!.totalQuantity = 450;
  return list;
};

/** What the server has: read by the page, and changed by a test. */
let lists: HouseholdList[];
let plans: Record<string, object[]>;
const get = vi.spyOn(api, 'get');
const patch = vi.spyOn(api, 'patch');
const post = vi.spyOn(api, 'post');
const remove = vi.spyOn(api, 'delete');

const shown = async (opened: string | null = LIST.id) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <HouseholdLists
          profiles={[ADAM, EWA] as Profile[]}
          open
          onFold={() => undefined}
          opened={opened}
          onOpen={() => undefined}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  if (opened) await screen.findByRole('checkbox', { name: 'Turkey' });
  return client;
};
const box = (name: string) => screen.getByRole('checkbox', { name });
const readings = () => get.mock.calls.filter(([path]) => path === '/household-lists').length;
const option = async (name: string) => {
  await userEvent.click(screen.getByRole('button', { name: text.listOptions }));
  await userEvent.click(screen.getByRole('button', { name }));
};

beforeEach(() => {
  vi.clearAllMocks();
  lists = [LIST];
  plans = {};
  get.mockImplementation((path: string) => {
    const profile = new URLSearchParams(path.split('?')[1]).get('profileId');
    return Promise.resolve(
      (path === '/household-lists' ? lists : { items: plans[profile ?? ''] ?? [] }) as never,
    );
  });
  for (const change of [patch, post, remove])
    change.mockRejectedValue(new Error('no change was expected'));
});

describe('a tick on a row of a household list', () => {
  it('is taken back where the server refuses it, which the page says', async () => {
    patch.mockRejectedValue(silence());
    await shown();

    await userEvent.click(box('Turkey'));

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(box('Turkey')).not.toBeChecked();
    expect(box('Chicken breast')).not.toBeChecked();
  });

  it('stands beside another one, whichever answer comes first, and the list is read again once both came', async () => {
    const answers: ((list: HouseholdList) => void)[] = [];
    patch.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve as (list: HouseholdList) => void)),
    );
    await shown();
    const before = readings();
    await userEvent.click(box('Chicken breast'));
    await userEvent.click(box('Turkey'));

    // The answer to the first says nothing of the second yet: it is not shown over the tick.
    lists = [ticked(CHICKEN, TURKEY)];
    await act(async () => answers[0]!(ticked(CHICKEN)));
    expect(box('Turkey')).toBeChecked();
    expect(readings()).toBe(before);

    await act(async () => answers[1]!(ticked(CHICKEN, TURKEY)));
    await waitFor(() => expect(readings()).toBeGreaterThan(before));
    expect(box('Chicken breast')).toBeChecked();
    expect(box('Turkey')).toBeChecked();

    // The next one stands alone: its answer is shown, and nothing is read for it.
    const after = readings();
    patch.mockReset().mockResolvedValue(answered(TURKEY));
    await userEvent.click(box('Chicken breast'));
    expect(await screen.findByText('450 g')).toBeInTheDocument();
    expect(readings()).toBe(after);
  });

  it('is answered with the list as the server has it then, and what else it changed is read again', async () => {
    const others = ['shopping-lists', 'inventory', 'meal-plans', 'meal-plan'];
    patch.mockResolvedValue(answered(TURKEY));
    const client = await shown();
    for (const read of others) client.setQueryData([read], []);

    await userEvent.click(box('Turkey'));

    expect(await screen.findByText('450 g')).toBeInTheDocument();
    expect(box('Turkey')).toBeChecked();
    for (const read of others)
      expect([read, client.getQueryState([read])?.isInvalidated]).toEqual([read, true]);
  });
});

describe('a household list to be deleted', () => {
  it('stays, with why, where it could not be', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    remove.mockRejectedValue(silence());
    await shown();

    await option(messages.common.delete);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(box('Turkey')).toBeInTheDocument();
  });

  it('stays where that is not confirmed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await shown();

    await option(messages.common.delete);

    expect(remove).not.toHaveBeenCalled();
  });
});

describe('a new household list', () => {
  it('is made of the plan chosen of each profile, not of the first offered', async () => {
    const plan = (id: string, startDate: string) => ({
      id,
      startDate,
      durationDays: 14,
      dietType: 'balanced',
    });
    plans = {
      [ADAM.id]: [plan('p-adam-new', '2026-01-04'), plan('p-adam-old', '2026-01-01')],
      [EWA.id]: [plan('p-ewa', '2026-01-02')],
    };
    post.mockResolvedValue(LIST);
    await shown(null);
    await userEvent.click(
      await screen.findByRole('button', { name: messages.householdLists.open }),
    );
    for (const [label, day] of [
      [text.fromDate, '2026-01-06'],
      [text.toDate, '2026-01-07'],
    ] as const) {
      const field = screen.getByLabelText(label);
      await userEvent.clear(field);
      await userEvent.type(field, day);
    }

    const adams = await screen.findByRole('combobox', {
      name: messages.householdLists.planOf.replace('{profile}', ADAM.name).replaceAll("''", "'"),
    });
    expect(adams).toHaveValue('p-adam-new');
    await userEvent.selectOptions(adams, 'p-adam-old');
    await userEvent.click(screen.getByRole('button', { name: messages.householdLists.make }));

    await waitFor(() =>
      expect(post).toHaveBeenCalledExactlyOnceWith('/household-lists', {
        planIds: ['p-adam-old', 'p-ewa'],
        fromDate: '2026-01-06',
        toDate: '2026-01-07',
      }),
    );
  });
});

describe('a household list on paper', () => {
  it.each([
    [
      'to be printed and folded',
      text.printNotebook,
      printShoppingListPdf,
      downloadShoppingListPdf,
      { mode: 'foldable-a4' },
    ],
    [
      'to be kept, under the days it is for',
      text.printPdf,
      downloadShoppingListPdf,
      printShoppingListPdf,
      { mode: 'pretty-a4', filename: 'shopping-list-2026-01-06_2026-01-07.pdf' },
    ],
  ])('is made %s, of the list on the page', async (_what, name, asked, other, how) => {
    await shown();

    await option(name);

    await waitFor(() =>
      expect(asked).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ ...how, list: LIST, planTitle: 'Household list: Adam and Ewa' }),
      ),
    );
    expect(other).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is said not to have been made, and can be asked for again', async () => {
    // What went wrong is written to the browser's console, for whoever looks into it.
    const written = vi.spyOn(console, 'error').mockReturnValue();
    vi.mocked(downloadShoppingListPdf).mockRejectedValueOnce(new Error('no font'));
    await shown();

    await option(text.printPdf);
    expect(await screen.findByRole('alert')).toHaveTextContent(text.printPdfError);
    expect(written).toHaveBeenCalled();
    written.mockRestore();

    await userEvent.click(
      within(screen.getByRole('group', { name: text.listOptions })).getByRole('button', {
        name: text.printPdf,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(downloadShoppingListPdf).toHaveBeenCalledTimes(2);
  });
});
