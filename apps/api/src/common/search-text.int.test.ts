// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDatabase } from '../testing/database.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { SEARCH_FOLDS, searchFolded } from './search-text.js';

describe('what a search of recipes reads, as the database keeps it', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  it('folds every letter as the words of a search are folded', async () => {
    const letters = SEARCH_FOLDS.map(([from]) => from).join('');
    const sentence = 'Żurek z ŁOSOSIEM, ćwikła i śledź · Crème brûlée · ß 50% off_now';
    const [row] = await t.prisma.$queryRaw<{ letters: string; sentence: string }[]>`
      SELECT search_folded(${letters}) AS "letters", search_folded(${sentence}) AS "sentence"`;

    expect(row!.letters).toBe(searchFolded(letters));
    expect(row!.sentence).toBe(searchFolded(sentence));
  });

  it('keeps the title and the description of a recipe and of each translation folded, whichever writes them', async () => {
    const recipe = await t.prisma.recipe.create({
      data: {
        title: 'Obiad z Ryżem',
        description: 'Kurczak i BROKUŁ.',
        servings: 1,
        prepMinutes: 5,
        cookMinutes: 10,
        translations: {
          create: { locale: 'pl', title: 'Obiad z ryżem', description: 'Kurczak i brokuł.' },
        },
      },
      include: { translations: true },
    });
    expect(recipe.searchText).toBe('obiad z ryzem\nkurczak i brokul.');
    expect(recipe.translations[0]!.searchText).toBe('obiad z ryzem\nkurczak i brokul.');

    const renamed = await t.prisma.recipe.update({
      where: { id: recipe.id },
      data: { title: 'Ryż z kurczakiem' },
    });
    expect(renamed.searchText).toBe('ryz z kurczakiem\nkurczak i brokul.');
    const described = await t.prisma.recipeTranslation.update({
      where: { recipeId_locale: { recipeId: recipe.id, locale: 'pl' } },
      data: { description: 'Z PIEKARNIKA.' },
    });
    expect(described.searchText).toBe('obiad z ryzem\nz piekarnika.');

    // A write of anything else leaves it as it is, and a write of it alone is taken back by what it is made of.
    const served = await t.prisma.recipe.update({
      where: { id: recipe.id },
      data: { servings: 2 },
    });
    expect(served.searchText).toBe('ryz z kurczakiem\nkurczak i brokul.');
    const forced = await t.prisma.recipe.update({
      where: { id: recipe.id },
      data: { searchText: 'something else' },
    });
    expect(forced.searchText).toBe('ryz z kurczakiem\nkurczak i brokul.');
    await t.prisma.recipe.delete({ where: { id: recipe.id } });
  });
});
