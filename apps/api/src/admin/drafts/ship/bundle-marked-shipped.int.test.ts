// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../../../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../../../testing/database.js';
import { anIngredientNameDraft, aRecipeDraft, asAdmin } from '../../../testing/factories.js';
import { createTestApp, type TestApp } from '../../../testing/test-app.js';

type Kind = 'recipe' | 'ingredient-name';

describe('drafts that left as a file', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
  });

  const mark = (kind: Kind, draftIds: string[]) =>
    t.http().post('/api/admin/drafts/ship/mark-shipped').set(asAdmin).send({ kind, draftIds });
  const bundle = (kind: Kind, batchIds?: string[]) =>
    t.http().post('/api/admin/drafts/ship').set(asAdmin).send({ kind, mode: 'bundle', batchIds });

  /** A draft of each kind, and how it stands. */
  const KINDS = {
    recipe: {
      aDraft: (overrides: { status: 'PENDING' | 'APPROVED' | 'REJECTED'; batchId?: string }) =>
        aRecipeDraft(t, overrides),
      standing: (id: string) =>
        t.prisma.recipeDraft.findUniqueOrThrow({
          where: { id },
          select: { status: true, shippedAt: true },
        }),
    },
    'ingredient-name': {
      aDraft: (overrides: { status: 'PENDING' | 'APPROVED' | 'REJECTED'; batchId?: string }) =>
        anIngredientNameDraft(t, overrides),
      standing: (id: string) =>
        t.prisma.ingredientNameDraft.findUniqueOrThrow({
          where: { id },
          select: { status: true, shippedAt: true },
        }),
    },
  };

  describe.each(['recipe', 'ingredient-name'] as const)('of the kind %s', (kind) => {
    const { aDraft, standing } = KINDS[kind];

    it('are marked as shipped once the administrator says the file is in place, and leave the queue', async () => {
      const draft = await aDraft({ status: 'APPROVED' });
      const { draftIds } = (await bundle(kind).expect(201)).body as { draftIds: string[] };
      expect(draftIds).toEqual([draft.id]);

      expect((await mark(kind, draftIds).expect(201)).body).toEqual({ updated: 1 });

      expect(await standing(draft.id)).toEqual({
        status: 'SHIPPED',
        shippedAt: expect.any(Date) as Date,
      });
      const again = await bundle(kind);
      expect([again.status, again.body.error]).toEqual([409, 'NO_APPROVED_DRAFTS']);
    });

    it('stay where a later decision left them: what is not approved any more is not marked', async () => {
      const shipped = await aDraft({ status: 'APPROVED' });
      const reopened = await aDraft({ status: 'PENDING' });
      const rejected = await aDraft({ status: 'REJECTED' });

      const { body } = await mark(kind, [
        shipped.id,
        reopened.id,
        rejected.id,
        randomUUID(),
      ]).expect(201);

      expect(body).toEqual({ updated: 1 });
      expect((await standing(shipped.id)).status).toBe('SHIPPED');
      expect(await standing(reopened.id)).toEqual({ status: 'PENDING', shippedAt: null });
      expect(await standing(rejected.id)).toEqual({ status: 'REJECTED', shippedAt: null });
    });

    it('keep the day they were marked on when they are marked again', async () => {
      const draft = await aDraft({ status: 'APPROVED' });
      await mark(kind, [draft.id]).expect(201);
      const first = await standing(draft.id);

      expect((await mark(kind, [draft.id]).expect(201)).body).toEqual({ updated: 0 });

      expect(await standing(draft.id)).toEqual(first);
    });

    it('are those of the batches named, where some are named', async () => {
      const wanted = await aDraft({ status: 'APPROVED', batchId: 'batch-one' });
      await aDraft({ status: 'APPROVED', batchId: 'batch-two' });

      const { body } = await bundle(kind, ['batch-one']).expect(201);

      expect(body.draftIds).toEqual([wanted.id]);
    });
  });

  it('are marked as the kind they are: the id of a name marks no recipe', async () => {
    const name = await anIngredientNameDraft(t, { status: 'APPROVED' });

    expect((await mark('recipe', [name.id]).expect(201)).body).toEqual({ updated: 0 });

    expect((await KINDS['ingredient-name'].standing(name.id)).status).toBe('APPROVED');
  });

  it('hold no name that breaks the rules, and the reason for each is said', async () => {
    const marked = await anIngredientNameDraft(t, {
      status: 'APPROVED',
      ingredientSlug: 'salmon',
      suggestions: { name: { pl: '<b>Łosoś</b>' } },
    });

    const refused = await bundle('ingredient-name');

    expect([refused.status, refused.body.error]).toEqual([409, 'NO_VALID_DRAFTS']);
    expect(refused.body.details).toEqual({
      skipped: [
        { draftId: marked.id, slug: 'salmon', reasons: ['invalid-draft: name.pl: markup'] },
      ],
    });
  });

  it('are marked by the administrator alone, and at least one at a time', async () => {
    const draft = await aRecipeDraft(t, { status: 'APPROVED' });

    await t
      .http()
      .post('/api/admin/drafts/ship/mark-shipped')
      .send({ kind: 'recipe', draftIds: [draft.id] })
      .expect(401);
    expect((await mark('recipe', [])).body.error).toBe('VALIDATION_FAILED');

    expect((await KINDS.recipe.standing(draft.id)).status).toBe('APPROVED');
  });
});

describe('the name of an ingredient, shipped into this instance', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await seedCatalogue(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    await t.prisma.ingredientTranslation.deleteMany({ where: { source: 'MANUAL' } });
  });

  const ship = () =>
    t
      .http()
      .post('/api/admin/drafts/ship')
      .set(asAdmin)
      .send({ kind: 'ingredient-name', mode: 'local' });
  const namesWritten = () => t.prisma.ingredientTranslation.count({ where: { source: 'MANUAL' } });

  it('stays in the queue when the catalogue does not have the ingredient, and says which', async () => {
    const orphan = await anIngredientNameDraft(t, { status: 'APPROVED', ingredientSlug: 'kale' });

    const { body } = await ship().expect(201);

    expect(body).toMatchObject({
      shippedDraftIds: [],
      skipped: [{ draftId: orphan.id, slug: 'kale', reasons: ['unknown-slug: kale'] }],
    });
    expect(
      (await t.prisma.ingredientNameDraft.findUniqueOrThrow({ where: { id: orphan.id } })).status,
    ).toBe('APPROVED');
    expect(await namesWritten()).toBe(0);
  });

  it.each([
    [
      'sent back to review',
      'not-approved: PENDING',
      (tx: Prisma.TransactionClient, id: string) =>
        tx.ingredientNameDraft.update({ where: { id }, data: { status: 'PENDING' } }),
    ],
    [
      'removed',
      'draft-gone',
      (tx: Prisma.TransactionClient, id: string) =>
        tx.ingredientNameDraft.delete({ where: { id } }),
    ],
  ])('is not written when its draft was %s before its turn came', async (_what, reason, change) => {
    const draft = await anIngredientNameDraft(t, { status: 'APPROVED' });

    // The ship is started while the row is held, and still waits when the holder is done with it.
    const { shipping } = await t.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "IngredientNameDraft" WHERE "id" = ${draft.id} FOR UPDATE`;
      const waiting = ship().then((answer) => answer);
      await new Promise((resolve) => setTimeout(resolve, 400));
      await change(tx, draft.id);
      return { shipping: waiting };
    });

    expect((await shipping).body).toMatchObject({
      shippedDraftIds: [],
      skipped: [{ draftId: draft.id, slug: 'chicken-breast', reasons: [reason] }],
    });
    expect(await namesWritten()).toBe(0);
  });

  it('is written in place of the one before it, and the others of the ship go in though one does not', async () => {
    await anIngredientNameDraft(t, { status: 'APPROVED' });
    expect((await ship().expect(201)).body.shippedDraftIds).toHaveLength(1);
    const orphan = await anIngredientNameDraft(t, { status: 'APPROVED', ingredientSlug: 'kale' });
    const better = await anIngredientNameDraft(t, {
      status: 'APPROVED',
      suggestions: { name: { pl: 'Filet z kurczaka' }, storageHint: { pl: 'W lodówce.' } },
    });

    const { body } = await ship().expect(201);

    expect(body.shippedDraftIds).toEqual([better.id]);
    expect(body.skipped).toMatchObject([{ draftId: orphan.id }]);
    expect(
      await t.prisma.ingredientTranslation.findMany({
        where: { source: 'MANUAL' },
        select: { locale: true, name: true, storageHint: true },
      }),
    ).toEqual([{ locale: 'pl', name: 'Filet z kurczaka', storageHint: 'W lodówce.' }]);
  });
});
