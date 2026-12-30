// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adminApi,
  type ShipConfigDto,
  type ShipKind,
  type ShipResponse,
  type ShipSkipped,
} from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import { spaced, wholeText } from '@/testing/spaces';
import messages from '../../../../messages/en.json';
import { ShipBar } from './ship-bar';

const text = messages.admin.curation;

const stateWith = (recipe: number, ingredientName = recipe): ShipConfigDto => ({
  modes: { local: { available: true }, bundle: { available: true } },
  instanceData: {
    writable: true,
    recipeFiles: 1,
    recipes: 4,
    names: 2,
    products: 0,
    version: null,
    waiting: { recipes: 0, names: 0, products: 0 },
    unreadable: [],
  },
  approvedCounts: { recipe, ingredientName },
});

/** Nothing answered: what a failed request is told as is the same for each of them. */
const silence = () => new ApiClientError(0, 'NETWORK', 'Nothing answered.');

/** The bar with two approved drafts, none of them left once they are shipped. */
const shown = async (kind: ShipKind = 'recipe') => {
  const state = vi
    .spyOn(adminApi, 'shipConfig')
    .mockResolvedValueOnce(stateWith(2))
    .mockResolvedValue(stateWith(0));
  const onShipped = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ShipBar kind={kind} onShipped={onShipped} listRead={0} />
    </NextIntlClientProvider>,
  );
  await screen.findByText(wholeText('2 approved'));
  await userEvent.click(screen.getByRole('button', { name: text.shipMore }));
  return { state, onShipped };
};

const press = (name: string) => userEvent.click(screen.getByRole('button', { name: spaced(name) }));

const HELD: ShipSkipped = {
  draftId: 'd3',
  slug: 'yogurt-with-walnuts',
  reasons: ['title-taken: Yogurt with almonds'],
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a ship of approved drafts into this instance', () => {
  const SHIPPED: ShipResponse = {
    mode: 'local',
    kind: 'recipe',
    shippedDraftIds: ['d1', 'd2'],
    skipped: [],
    sidecarPaths: [],
  };

  it('says how many went, until it is put aside, and has what waits read again', async () => {
    const ship = vi.spyOn(adminApi, 'ship').mockResolvedValue(SHIPPED);
    const { onShipped } = await shown();

    await press(text.shipModeLocal);

    expect(
      await screen.findByText(wholeText('Shipped 2 drafts to this instance.')),
    ).toBeInTheDocument();
    expect(ship).toHaveBeenCalledExactlyOnceWith({ kind: 'recipe', mode: 'local' });
    expect(await screen.findByText(wholeText('0 approved'))).toBeInTheDocument();
    expect(onShipped).toHaveBeenCalledOnce();

    await press(text.shipDismiss);
    expect(screen.queryByText(wholeText('Shipped 2 drafts to this instance.'))).toBeNull();
  });

  it('is not to be made twice: once nothing approved waits, a press does nothing', async () => {
    const ship = vi.spyOn(adminApi, 'ship').mockResolvedValue(SHIPPED);
    await shown();
    await press(text.shipModeLocal);
    await screen.findByText(wholeText('0 approved'));

    await press(text.shipModeLocal);

    expect(screen.getByRole('button', { name: spaced(text.shipModeBundle) })).toBeDisabled();
    expect(ship).toHaveBeenCalledOnce();
  });

  it('that ships nothing names the drafts it held back, until the next one', async () => {
    vi.spyOn(adminApi, 'ship')
      .mockRejectedValueOnce(
        new ApiClientError(409, 'SHIP_NO_APPROVED', 'None.', undefined, undefined, {
          skipped: [HELD],
        }),
      )
      .mockResolvedValue(SHIPPED);
    const { onShipped } = await shown();

    await press(text.shipModeLocal);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.SHIP_NO_APPROVED);
    expect(screen.getByRole('listitem')).toHaveTextContent(
      'yogurt-with-walnuts — another recipe of the library is already called “Yogurt with almonds”',
    );
    expect(onShipped).not.toHaveBeenCalled();

    await press(text.shipModeLocal);
    await screen.findByText(wholeText('Shipped 2 drafts to this instance.'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('listitem')).toBeNull();
  });
});

describe('a ship of approved drafts as a file', () => {
  const BATCH = { recipes: [{ slug: 'yogurt-with-almonds' }, { slug: 'oats-with-plums' }] };
  const BUNDLE: ShipResponse = {
    mode: 'bundle',
    kind: 'recipe',
    batchId: 'b1',
    draftIds: ['d1', 'd2'],
    skipped: [HELD],
    fileName: 'recipes-2026-12-30.json',
    content: BATCH,
  };
  /** The files the page gave to the browser, by name. */
  let saved: Map<string, Blob>;

  beforeEach(() => {
    saved = new Map();
    let made: Blob | undefined;
    // The DOM the tests run in makes no address for a file, and follows no link.
    vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => {
      made = file as Blob;
      return 'blob:1';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.set(this.download, made!);
    });
  });

  it('gives the file under its name, and says where it goes and what was left out', async () => {
    const ship = vi.spyOn(adminApi, 'ship').mockResolvedValue(BUNDLE);
    await shown();

    await press(text.shipModeBundle);

    expect(await screen.findByText(wholeText('Bundle ready with 2 drafts.'))).toBeInTheDocument();
    expect(ship).toHaveBeenCalledExactlyOnceWith({ kind: 'recipe', mode: 'bundle' });
    expect(
      screen.getByText(text.shipBundleHintRecipes.replace('{file}', 'recipes-2026-12-30.json')),
    ).toBeInTheDocument();
    expect(screen.getByRole('listitem')).toHaveTextContent('yogurt-with-walnuts');

    await press(text.shipBundleDownload);
    expect([...saved.keys()]).toEqual(['recipes-2026-12-30.json']);
    const file = await saved.get('recipes-2026-12-30.json')!.text();
    expect(JSON.parse(file)).toEqual(BATCH);
  });

  it('says of the names of ingredients which file they are merged into', async () => {
    vi.spyOn(adminApi, 'ship').mockResolvedValue({
      ...BUNDLE,
      kind: 'ingredient-name',
      fileName: 'names.json',
      skipped: [],
    });
    await shown('ingredient-name');

    await press(text.shipModeBundle);

    expect(
      await screen.findByText(text.shipBundleHintNames.replace('{file}', 'names.json')),
    ).toBeInTheDocument();
  });

  it('marks the drafts of the file as shipped once the file was kept, and no others', async () => {
    vi.spyOn(adminApi, 'ship').mockResolvedValue(BUNDLE);
    const mark = vi.spyOn(adminApi, 'shipMarkShipped').mockResolvedValue({ updated: 2 });
    const { onShipped, state } = await shown();
    await press(text.shipModeBundle);
    const done = await screen.findByRole('button', { name: text.shipBundleMarkShipped });
    const before = state.mock.calls.length;

    await userEvent.click(done);

    await waitFor(() => expect(onShipped).toHaveBeenCalledTimes(2));
    expect(mark).toHaveBeenCalledExactlyOnceWith({ kind: 'recipe', draftIds: ['d1', 'd2'] });
    // What still waits is counted again.
    expect(state.mock.calls.length).toBeGreaterThan(before);
    expect(screen.queryByText(wholeText('Bundle ready with 2 drafts.'))).toBeNull();
  });

  it('keeps the file at hand when the drafts could not be marked, and says why', async () => {
    vi.spyOn(adminApi, 'ship').mockResolvedValue(BUNDLE);
    vi.spyOn(adminApi, 'shipMarkShipped').mockRejectedValue(silence());
    await shown();
    await press(text.shipModeBundle);

    await userEvent.click(await screen.findByRole('button', { name: text.shipBundleMarkShipped }));

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByRole('button', { name: text.shipBundleDownload })).toBeEnabled();
    expect(screen.getByRole('button', { name: text.shipBundleMarkShipped })).toBeEnabled();
  });

  it('is put aside with nothing marked', async () => {
    vi.spyOn(adminApi, 'ship').mockResolvedValue(BUNDLE);
    const mark = vi.spyOn(adminApi, 'shipMarkShipped');
    await shown();
    await press(text.shipModeBundle);

    await userEvent.click(await screen.findByRole('button', { name: text.shipDismiss }));

    expect(screen.queryByRole('button', { name: text.shipBundleDownload })).toBeNull();
    expect(mark).not.toHaveBeenCalled();
  });
});

describe('the names of ingredients as this instance has them now', () => {
  it('are given as a file whether or not a draft waits, and only beside the names', async () => {
    const download = vi.spyOn(adminApi, 'downloadCurrentOverrides').mockResolvedValue();
    vi.spyOn(adminApi, 'ship').mockResolvedValue({
      mode: 'local',
      kind: 'ingredient-name',
      shippedDraftIds: ['d1'],
      skipped: [],
      sidecarPaths: [],
    });
    await shown('ingredient-name');
    await press(text.shipModeLocal);
    await screen.findByText(wholeText('0 approved'));

    await press(text.shipCurrentDownload);

    expect(download).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('say why when they cannot be read, and can be asked for again, once at a time', async () => {
    let given!: () => void;
    const download = vi
      .spyOn(adminApi, 'downloadCurrentOverrides')
      .mockRejectedValueOnce(silence())
      .mockReturnValue(new Promise((resolve) => (given = resolve)));
    await shown('ingredient-name');

    await press(text.shipCurrentDownload);
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

    await press(text.shipCurrentDownload);
    expect(screen.queryByRole('alert')).toBeNull();
    await press(text.shipCurrentDownload);
    expect(download).toHaveBeenCalledTimes(2);

    await act(async () => given());
    await press(text.shipCurrentDownload);
    expect(download).toHaveBeenCalledTimes(3);
  });

  it('are not offered beside the recipes', async () => {
    await shown('recipe');

    expect(screen.queryByRole('button', { name: spaced(text.shipCurrentDownload) })).toBeNull();
  });
});
