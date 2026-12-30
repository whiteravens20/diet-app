// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { CatalogueUpdateState } from '@diet-app/shared';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { catalogueDirectory, seedCatalogue } from '../../testing/catalogue.js';
import { resetDatabase } from '../../testing/database.js';
import { asAdmin } from '../../testing/factories.js';
import { createTestApp, type TestApp } from '../../testing/test-app.js';

describe('an update of the catalogue that cannot go through', () => {
  let t: TestApp;
  let data: string;

  beforeAll(async () => {
    // A copy of the data, which a test breaks and mends.
    data = mkdtempSync(join(tmpdir(), 'diet-app-broken-data-'));
    cpSync(catalogueDirectory(), data, { recursive: true });
    t = await createTestApp({ SEED_DATA_DIR: data });
  });

  afterAll(async () => {
    await t.close();
    rmSync(data, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  const start = () => t.http().post('/api/admin/db/update').set(asAdmin);
  const ended = async (): Promise<CatalogueUpdateState> => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const { body } = await t.http().get('/api/admin/db/update/status').set(asAdmin).expect(200);
      if ((body as CatalogueUpdateState).status !== 'running') return body as CatalogueUpdateState;
      await new Promise((tick) => setTimeout(tick, 50));
    }
    throw new Error('the update did not end');
  };
  const catalogue = async () => ({
    ingredients: await t.prisma.ingredient.count(),
    recipes: await t.prisma.recipe.count(),
  });

  it('says what is wrong with the data, changes nothing, and goes through once the data is mended', async () => {
    const before = await catalogue();
    const file = join(data, 'recipes.json');
    const sound = readFileSync(file, 'utf8');
    // The first recipe is made of something the catalogue does not have.
    const recipes = JSON.parse(sound) as { slug: string; ingredients: { slug: string }[] }[];
    recipes[0]!.ingredients[0]!.slug = 'unicorn-steak';
    writeFileSync(file, JSON.stringify(recipes));

    await start().expect(202);
    const failed = await ended();

    expect(failed).toMatchObject({
      status: 'error',
      result: null,
      finishedAt: expect.any(String) as string,
    });
    expect(failed.error).toContain('unicorn-steak');
    expect(await catalogue()).toEqual(before);

    writeFileSync(file, sound);
    await start().expect(202);
    expect(await ended()).toMatchObject({
      status: 'done',
      error: null,
      result: { counts: before },
    });
  });

  it.each([
    ['catalogue update', '/api/admin/db/update', 'UPDATE_IN_PROGRESS'],
    ['food import', '/api/admin/db/import-usda', 'IMPORT_IN_PROGRESS'],
  ])('is refused while another process of the API has the %s going', async (name, path, error) => {
    // As the other process writes down that it is at it, every two seconds.
    await t.prisma.$executeRaw`
      INSERT INTO "JobState" ("name", "state", "heartbeatAt", "stopRequested")
      VALUES (${name}, '{"status":"running"}'::jsonb, NOW(), false)`;

    const refused = await t.http().post(path).set(asAdmin);

    expect([refused.status, refused.body.error]).toEqual([409, error]);
  });
});
