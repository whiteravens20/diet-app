// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminApi, type AdminStats } from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import { spaced } from '@/testing/spaces';
import messages from '../../../messages/en.json';
import { CatalogueDbCard } from './catalogue-db-card';
import { ConnectionCard } from './connection-card';
import { RemoveWithoutIngredient } from './curation/remove-without-ingredient';
import { InstanceFilesCard } from './instance-files-card';
import { LibraryRecipesCard } from './library-recipes-card';
import { MissingLanguage } from './missing-language';
import { OperatorAiCard } from './operator-ai-card';
import { UsdaImportCard } from './usda-import-card';

const text = messages.admin;
const nothing = () => undefined;
const soon = () => Promise.resolve();

/** A run at rest, as each of the runs of the panel is answered for. */
const AT_REST = { status: 'idle', configured: true, processed: 0, total: 0, failed: 0, written: 0 };
const FILES = {
  writable: true,
  recipeFiles: 1,
  recipes: 4,
  names: 2,
  products: 0,
  version: null,
  waiting: { recipes: 0, names: 0, products: 0 },
  unreadable: [],
};
const SEED = {
  lastSeededAt: null,
  storedHash: null,
  currentHash: 'a'.repeat(64),
  updateAvailable: true,
  files: [],
} as unknown as AdminStats['seed'];

/** The requests the cards make, each with an answer of a day when all is well. */
const ANSWERS = {
  connection: {},
  dbUpdateStatus: AT_REST,
  getLibraryRecipe: {},
  listLibraryRecipes: { items: [], total: 0, page: 1, pageSize: 20 },
  operatorAi: { access: 'approved', approved: 1, mail: true },
  removeNamesWithoutIngredient: { removed: 1 },
  restoreInstanceData: {},
  shipConfig: { instanceData: FILES },
  startDbUpdate: AT_REST,
  startUsdaImport: AT_REST,
  stopTranslations: AT_REST,
  translationsStatus: { ...AT_REST, status: 'running', total: 3 },
  usdaImportStatus: AT_REST,
} satisfies Partial<Record<keyof typeof adminApi, object>>;

beforeEach(() => {
  for (const [call, answer] of Object.entries(ANSWERS))
    vi.spyOn(adminApi, call as keyof typeof ANSWERS).mockResolvedValue(answer as never);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a card of the administrator’s panel whose request came to nothing', () => {
  it.each<[string, keyof typeof ANSWERS, ReactNode, press: string | null]>([
    ['the connection could not be read', 'connection', <ConnectionCard key="c" />, null],
    ['who may use the AI could not be read', 'operatorAi', <OperatorAiCard key="c" />, null],
    [
      'the update of the catalogue could not be started',
      'startDbUpdate',
      <CatalogueDbCard key="c" seed={SEED} onUpdated={soon} />,
      text.updateDb,
    ],
    [
      'the import of foods could not be started',
      'startUsdaImport',
      <UsdaImportCard key="c" onFinished={soon} />,
      text.usda.runImport,
    ],
    [
      'the state of the instance’s files could not be read',
      'shipConfig',
      <InstanceFilesCard key="c" mirror={null} readAgain={0} onRestored={nothing} />,
      null,
    ],
    [
      'the instance’s files could not be restored',
      'restoreInstanceData',
      <InstanceFilesCard key="c" mirror={null} readAgain={0} onRestored={nothing} />,
      text.curation.restoreButton,
    ],
    [
      'the recipes of the instance could not be read',
      'listLibraryRecipes',
      <LibraryRecipesCard key="c" opened={null} onClosed={nothing} />,
      null,
    ],
    [
      'a recipe the queue asked for could not be read',
      'getLibraryRecipe',
      <LibraryRecipesCard key="c" opened="r1" onClosed={nothing} />,
      null,
    ],
    [
      'a run that writes a language could not be stopped',
      'stopTranslations',
      <MissingLanguage key="c" onWritten={nothing} />,
      text.curation.stop,
    ],
    [
      'the drafts without an ingredient could not be removed',
      'removeNamesWithoutIngredient',
      <RemoveWithoutIngredient key="c" count={3} onRemoved={nothing} />,
      `${text.curation.removeMissing} (3)`,
    ],
  ])('says so where %s', async (_what, call, card, press) => {
    vi.mocked(adminApi[call]).mockRejectedValue(
      new ApiClientError(0, 'NETWORK', 'Nothing answered.'),
    );
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        {card}
      </NextIntlClientProvider>,
    );
    if (press)
      await userEvent.click(
        await screen.findByRole('button', { name: spaced(press), hidden: true }),
      );

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(adminApi[call]).toHaveBeenCalled();
  });
});
