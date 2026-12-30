// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  adminApi,
  type InstanceDataState,
  type InstanceMirror,
  type ShipConfigDto,
} from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import en from '../../../messages/en.json';
import pl from '../../../messages/pl.json';
import { InstanceFilesCard, mirrorNeedsAttention } from './instance-files-card';

const text = en.admin.curation;
const mirrorText = en.admin.mirror;

const NOTHING: InstanceMirror = {
  state: 'off',
  failure: null,
  checkedAt: null,
  pushedAt: null,
  copy: null,
};

const REPORTED: InstanceMirror = {
  state: 'current',
  failure: null,
  checkedAt: '2026-10-31T11:30:00Z',
  pushedAt: '2026-10-30T18:02:00Z',
  copy: { version: '0.150.0', recipes: 183, names: 87, products: 4 },
};

function shown(
  files: Partial<InstanceDataState> = {},
  mirror: InstanceMirror | null = NOTHING,
  messages: typeof en = en,
) {
  vi.spyOn(adminApi, 'shipConfig').mockResolvedValue({
    instanceData: {
      writable: true,
      recipeFiles: 1,
      recipes: 4,
      names: 2,
      products: 1,
      version: null,
      waiting: { recipes: 0, names: 0, products: 0 },
      unreadable: [],
      ...files,
    },
  } as ShipConfigDto);
  return render(
    <NextIntlClientProvider locale={messages === en ? 'en' : 'pl'} messages={messages}>
      <InstanceFilesCard mirror={mirror} readAgain={null} onRestored={() => undefined} />
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the instance's own files, in the panel", () => {
  it('say which version of the application wrote them', async () => {
    shown({ version: '0.78.0' });

    expect(
      await screen.findByText('Written by version 0.78.0 of the application.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/The database does not have all/)).toBeNull();
    expect(screen.queryByText(/cannot be read/)).toBeNull();
  });

  it('say how much of them the database does not have, and that it stays there until a restore', async () => {
    shown({ waiting: { recipes: 3, names: 7, products: 1 } });

    // The figures are held together with their words, each in an element of its own.
    const said = await screen.findByText(
      (_, element) =>
        element?.tagName === 'P' &&
        Boolean(element.textContent?.startsWith('The database does not have all of what')),
    );
    expect(said.textContent?.replace(/\s/g, ' ')).toBe(
      'The database does not have all of what these files hold: recipes: 3 · names: 7 · products: 1. They stay in the files until you restore them.',
    );
  });

  it('say it of the products or the names alone too', async () => {
    shown({ waiting: { recipes: 0, names: 0, products: 1 } });

    expect(await screen.findByText(/^The database does not have all/)).toBeInTheDocument();
  });

  it('name the files that cannot be read, and that nothing is written until they can', async () => {
    shown({ unreadable: ['recipes/library.json', 'products.json'] });

    expect(
      await screen.findByText(
        /^2\s+files cannot be read: recipes\/library\.json, products\.json\. Until you correct or remove them, nothing is written/,
      ),
    ).toBeInTheDocument();
  });

  it('refuse in words a restore of files a newer version wrote', async () => {
    shown({ version: '9.0.0' });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(adminApi, 'restoreInstanceData').mockRejectedValue(
      new ApiClientError(409, 'INSTANCE_DATA_NEWER', 'Newer.'),
    );

    await userEvent.click(await screen.findByRole('button', { name: text.restoreButton }));

    expect(await screen.findByText(en.errors.INSTANCE_DATA_NEWER)).toBeInTheDocument();
  });
});

describe('a restore from these files', () => {
  it('says aloud what it brought into the database', async () => {
    shown();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(adminApi, 'restoreInstanceData').mockResolvedValue({
      recipes: { added: 2, rewritten: 1, skipped: [] },
      names: { applied: 5, skippedSlugs: [], refused: [] },
      products: { added: 3, skipped: 0 },
      unreadable: [],
    });

    await userEvent.click(await screen.findByRole('button', { name: text.restoreButton }));

    const said = await screen.findByText(
      'Restored. Recipes added: 2, written over: 1. Names stored: 5. Products added: 3.',
    );
    expect(said.closest('[role="status"]')).not.toBeNull();
  });
});

describe('the copy of the files in a repository, in the panel', () => {
  it('says the service does not run, and how it is turned on, without calling that a fault', async () => {
    shown({}, NOTHING);

    expect(await screen.findByText(mirrorText.state.off)).toBeInTheDocument();
    expect(screen.getByText(mirrorText.explain.off)).toBeInTheDocument();
    expect(screen.queryByText(mirrorText.logs)).toBeNull();
    expect(screen.queryByText(mirrorText.checkedAt)).toBeNull();
    expect(mirrorNeedsAttention(NOTHING)).toBe(false);
  });

  it('says it is up to date, when it last ran and pushed, and what the repository holds', async () => {
    shown({}, REPORTED);

    expect(await screen.findByText(mirrorText.state.current)).toBeInTheDocument();
    expect(screen.getByText(mirrorText.checkedAt)).toBeInTheDocument();
    expect(screen.getByText(mirrorText.pushedAt)).toBeInTheDocument();
    expect(
      screen.getByText('Recipes: 183 · names: 87 · products: 4 · version 0.150.0'),
    ).toBeInTheDocument();
    expect(mirrorNeedsAttention(REPORTED)).toBe(false);
  });

  it.each(['behind', 'empty'] as const)('calls the state %s no fault', async (state) => {
    const mirror = { ...REPORTED, state };
    shown({}, mirror);

    expect(await screen.findByText(mirrorText.state[state])).toBeInTheDocument();
    expect(screen.getByText(mirrorText.explain[state])).toBeInTheDocument();
    expect(screen.queryByText(mirrorText.logs)).toBeNull();
    expect(mirrorNeedsAttention(mirror)).toBe(false);
  });

  it.each(['clone', 'foreign', 'unreachable', 'push'] as const)(
    'says why a round failed in its own words: %s, and where to read more',
    async (failure) => {
      const mirror = { ...REPORTED, state: 'failed' as const, failure };
      shown({}, mirror);

      expect(await screen.findByText(mirrorText.state.failed)).toBeInTheDocument();
      expect(screen.getByText(mirrorText.failure[failure])).toBeInTheDocument();
      expect(screen.getByText(mirrorText.logs)).toBeInTheDocument();
      expect(mirrorNeedsAttention(mirror)).toBe(true);
    },
  );

  it.each(['silent', 'unreadable'] as const)('calls the state %s a fault', async (state) => {
    const mirror = { ...REPORTED, state };
    shown({}, mirror);

    expect(await screen.findByText(mirrorText.explain[state])).toBeInTheDocument();
    expect(mirrorNeedsAttention(mirror)).toBe(true);
  });

  it('says there was no push yet where the service knows of none', async () => {
    shown({}, { ...REPORTED, state: 'failed', failure: 'clone', pushedAt: null, copy: null });

    expect(await screen.findByText(mirrorText.none)).toBeInTheDocument();
  });

  it('is said in the language of the application', async () => {
    shown({}, REPORTED, pl as unknown as typeof en);

    expect(await screen.findByText(pl.admin.mirror.state.current)).toBeInTheDocument();
    expect(
      screen.getByText('Przepisy: 183 · nazwy: 87 · produkty: 4 · wersja 0.150.0'),
    ).toBeInTheDocument();
  });

  it('waits to be read: nothing is said of it before that', async () => {
    shown({}, null);

    await screen.findByText(text.restoreButton);
    expect(screen.queryByText(mirrorText.title)).toBeNull();
  });
});
