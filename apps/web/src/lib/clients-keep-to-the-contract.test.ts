// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as contract from '@diet-app/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminApi } from './admin-api';
import { reviewApi } from './review-api';

/**
 * The published description of the API, which a test of the API holds to its routes. The requests of the
 * administrator's and the reviewer's client are held to it here: one the API does not know, or would refuse for
 * its body, is found without a server.
 */
const { paths } = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../docs/api/openapi.json'), 'utf8'),
) as { paths: Record<string, Record<string, Operation>> };

interface Schema {
  $ref?: string;
  type?: string;
  enum?: string[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
}

interface Operation {
  parameters?: { name: string; in: string; required: boolean; schema: Schema }[];
  requestBody?: { content: Record<string, { schema: Schema }> };
}

/** Every call of a client with what it may be given: a new one without an example does not compile. */
type Examples<Client> = {
  [Name in keyof Client]: Client[Name] extends (...given: infer Given) => unknown ? Given[] : never;
};

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const AT = '2026-12-01T10:00:00.000Z';

const ofTheAdministrator: Examples<typeof adminApi> = {
  status: [[]],
  session: [[]],
  signIn: [
    ['admin', 'a-long-admin-password'],
    ['admin', 'a-long-admin-password', '123456'],
  ],
  proposeSecondFactor: [['a-long-admin-password']],
  beginSecondFactor: [['sealed', '123456']],
  endSecondFactor: [['a-long-admin-password', '123456']],
  removeAccountSecondFactor: [['holder@example.test']],
  operatorAi: [[]],
  approveOperatorAi: [['holder@example.test']],
  revokeOperatorAi: [['holder@example.test']],
  signOut: [[]],
  endAllSessions: [[]],
  stats: [[]],
  overview: [[]],
  health: [[]],
  startDbUpdate: [[]],
  dbUpdateStatus: [[]],
  retiredIngredients: [[]],
  searchIngredients: [['kasza & mleko']],
  replaceIngredient: [[ID, OTHER]],
  startUsdaImport: [[], ['Foundation']],
  usdaImportStatus: [[]],
  products: [[]],
  askForProductImport: [[]],
  productQueue: [[]],
  acceptProduct: [[ID, AT]],
  rejectProduct: [[ID, AT, 'Not a food']],
  acceptedProducts: [[2]],
  withdrawProduct: [[ID, 'The figures are of another product']],
  startIngredientNamer: [
    [{ scope: 'all-usda-missing' }],
    [{ scope: 'specific-slugs', slugs: ['oat-flakes'], targetLocales: ['pl'] }],
  ],
  regenerateIngredientNames: [
    [{ scope: 'named', ids: [ID], reviewedByLabel: 'curator', reason: 'Too general' }],
  ],
  ingredientNamerStatus: [[]],
  stopIngredientNamer: [[]],
  listIngredientNameDrafts: [
    [],
    [{ status: 'PENDING', batchId: 'batch-1', page: 2, pageSize: 50 }],
  ],
  patchIngredientNameDraft: [
    [ID, { name: { pl: 'Płatki owsiane' }, storageHint: { pl: 'W suchym.' } }],
  ],
  approveIngredientNameDraft: [[ID, 'pl', 'curator']],
  rejectIngredientNameDraft: [
    [ID, 'pl', 'curator'],
    [ID, 'pl', 'curator', 'Not a word for it'],
  ],
  rejectIngredientNameDrafts: [[[ID, OTHER], 'curator', 'Not a word for it']],
  deleteIngredientNameDraft: [[ID]],
  removeNamesWithoutIngredient: [[]],
  importRecipes: [
    [{ document: '[]', dryRun: true }],
    [
      {
        document: '[]',
        sourceUrl: 'https://example.test/recipes',
        license: 'CC BY 4.0',
        mealTypes: ['lunch'],
        dryRun: false,
      },
    ],
  ],
  importRejections: [[]],
  clearImportRejections: [[]],
  startTranslations: [[{ locale: 'pl', limit: 20 }]],
  translationsStatus: [[]],
  stopTranslations: [[]],
  startRecipeGenerator: [
    [{ count: 5 }],
    [
      {
        count: 5,
        targetLocales: ['pl'],
        catalogueScope: 'curated',
        dietTags: ['vegan'],
        mealTypes: ['lunch'],
        cuisine: 'polish',
        kcalRange: { min: 300, max: 700 },
        avoidSlugs: ['oat-flakes'],
        preferSlugs: ['buckwheat'],
        complexityMix: { simple: 0.5, medium: 0.3, complex: 0.2 },
      },
    ],
  ],
  recipeGeneratorStatus: [[]],
  stopRecipeGenerator: [[]],
  listRecipeDrafts: [
    [],
    [
      {
        status: 'PENDING',
        batchId: 'batch-1',
        complexity: 'simple',
        source: 'AI_USER',
        page: 2,
        pageSize: 50,
      },
    ],
  ],
  getRecipeDraft: [[ID]],
  listLibraryRecipes: [[], [{ q: 'owsianka', page: 2, pageSize: 50 }]],
  getLibraryRecipe: [[ID]],
  patchLibraryRecipe: [
    [ID, { servings: 2 }],
    [ID, { titles: { en: 'Porridge', pl: 'Owsianka' }, cuisine: null }, true],
  ],
  patchRecipeDraft: [
    [ID, { slug: 'oat-porridge' }],
    [ID, { steps: { en: ['Boil the oats.'], pl: ['Ugotuj płatki.'] }, servings: 2 }, true],
  ],
  approveRecipeDraft: [[ID, 'pl', 'curator']],
  rejectRecipeDraft: [
    [ID, 'pl', 'curator'],
    [ID, 'pl', 'curator', 'The steps are cut short'],
  ],
  deleteRecipeDraft: [[ID]],
  rejectRecipeDrafts: [[[ID, OTHER], 'curator', 'The steps are cut short']],
  promoteRecipeDraft: [[ID]],
  shipConfig: [[]],
  ship: [
    [{ kind: 'recipe', mode: 'bundle' }],
    [{ kind: 'ingredient-name', mode: 'bundle', batchIds: ['batch-1'] }],
  ],
  shipMarkShipped: [[{ kind: 'recipe', draftIds: [ID] }]],
  downloadCurrentOverrides: [[]],
  restoreInstanceData: [[]],
  connection: [[]],
  instanceSettings: [[]],
  patchInstanceSettings: [
    [{ reviewerEnabled: true, reviewerPassword: 'a-long-reviewer-password' }],
    [{ reviewerPassword: '' }],
  ],
};

const ofAReviewer: Examples<typeof reviewApi> = {
  status: [[]],
  session: [[]],
  login: [[{ password: 'a-long-reviewer-password', label: 'Ola' }]],
  logout: [[]],
  productQueue: [[]],
  acceptProduct: [[ID, AT]],
  rejectProduct: [[ID, AT, 'Not a food']],
  listRecipeSlices: [['pl'], ['pl', { includeReviewed: true, page: 2, pageSize: 50 }]],
  getRecipeSlice: [['pl', ID]],
  patchRecipeSlice: [
    ['pl', ID, { title: 'Owsianka', description: 'Na mleku.', steps: ['Ugotuj płatki.'] }],
  ],
  approveRecipe: [
    ['pl', ID],
    ['pl', ID, 'Reads well'],
  ],
  rejectRecipe: [
    ['pl', ID],
    ['pl', ID, 'The steps are cut short'],
  ],
  listIngredientNameSlices: [['pl'], ['pl', { includeReviewed: true, page: 2, pageSize: 50 }]],
  patchIngredientNameSlice: [['pl', ID, { name: 'Płatki owsiane', storageHint: 'W suchym.' }]],
  approveIngredientName: [
    ['pl', ID],
    ['pl', ID, 'Reads well'],
  ],
  rejectIngredientName: [
    ['pl', ID],
    ['pl', ID, 'Not a word for it'],
  ],
};

/** A schema of `packages/shared`, by what is asked of it here. */
interface Contract {
  parse: (value: unknown) => unknown;
  safeParse: (value: unknown) => { success: boolean };
}

/** What the contract says of a name in the description: `packages/shared` exports each of them under it. */
const schemaOf = ({ $ref }: Schema): Contract | undefined =>
  $ref === undefined
    ? undefined
    : (contract as unknown as Record<string, Contract>)[$ref.slice($ref.lastIndexOf('/') + 1)];

/** Whether the API would take this text for a value of the query. */
function fits(schema: Schema, value: string): boolean {
  const named = schemaOf(schema);
  if (named) return named.safeParse(value).success;
  if (schema.enum) return schema.enum.includes(value);
  if (schema.type === 'integer') {
    const figure = Number(value);
    return (
      Number.isInteger(figure) &&
      figure >= (schema.minimum ?? -Infinity) &&
      figure <= (schema.maximum ?? Infinity)
    );
  }
  return value.length >= (schema.minLength ?? 0) && value.length <= (schema.maxLength ?? Infinity);
}

/** The operation a request is one of, and there is one: an address with a word in it goes before one with an id. */
function operationOf(method: string, address: string): Operation | undefined {
  const known = Object.keys(paths).filter((path) =>
    new RegExp(`^${path.replace(/\{[^}]+\}/g, '[^/]+')}$`).test(address),
  );
  const exact = known.sort((a, b) => a.split('{').length - b.split('{').length)[0];
  return exact === undefined ? undefined : paths[exact]![method.toLowerCase()];
}

describe.each([
  ['administrator', adminApi, ofTheAdministrator],
  ['reviewer', reviewApi, ofAReviewer],
])('what the client of the %s asks the API for', (_who, client, examples) => {
  const fetchMock = vi.fn<(address: string, init: RequestInit) => Promise<Response>>();

  beforeEach(() => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response('{}')));
    vi.stubGlobal('fetch', fetchMock);
    // The DOM the tests run in makes no address for a file.
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:a-file', revokeObjectURL: vi.fn() }),
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fetchMock.mockReset();
  });

  const calls = Object.entries(examples).flatMap(([name, given]) =>
    (given as unknown[][]).map((words) => [name, words] as const),
  );

  it.each(calls)('%s is something the API is described to take (%j)', async (name, words) => {
    // Which function takes which words is held where the examples are written.
    await (client as unknown as Record<string, (...given: unknown[]) => Promise<unknown>>)[name]!(
      ...words,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [address, init] = fetchMock.mock.calls[0]!;
    const method = init.method ?? 'GET';
    const asked = new URL(address, 'http://web.test');
    const operation = operationOf(method, asked.pathname);
    expect(operation, `${method} ${asked.pathname}`).toBeDefined();

    const query = (operation!.parameters ?? []).filter((one) => one.in === 'query');
    for (const [key, value] of asked.searchParams) {
      const known = query.find((one) => one.name === key);
      expect(known, `${key} in the query`).toBeDefined();
      expect(fits(known!.schema, value), `${key}=${value}`).toBe(true);
    }
    for (const { name: key, required } of query)
      if (required) expect(asked.searchParams.has(key), `${key} in the query`).toBe(true);

    const body = operation!.requestBody?.content['application/json']?.schema;
    if (!body) {
      expect(init.body).toBeUndefined();
      return;
    }
    const sent: unknown = JSON.parse(init.body as string);
    // What the schema has no name for falls away as it reads, so all that was sent has to be there still.
    expect(schemaOf(body)!.parse(sent)).toMatchObject(sent as object);
  });
});
