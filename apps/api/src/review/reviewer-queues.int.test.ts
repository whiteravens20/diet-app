// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  NON_CANONICAL_LOCALES,
  type IngredientNameReviewSlice,
  type OwnProduct,
  type ProductNoticePayload,
} from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import {
  anIngredientNameDraft,
  aProfile,
  aReviewer,
  as,
  asAdmin,
  aUser,
} from '../testing/factories.js';
import { startFakeOpenFoodFacts, type FakeOpenFoodFacts } from '../testing/fake-open-food-facts.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

describe('what waits for a reviewer', () => {
  let t: TestApp;
  let off: FakeOpenFoodFacts;
  let reviewer: { Cookie: string };

  beforeAll(async () => {
    off = await startFakeOpenFoodFacts();
    // A product sent to the base is looked up elsewhere first: here, where nobody knows it.
    t = await createTestApp({
      OPEN_FOOD_FACTS_URL: off.url,
      OPEN_FOOD_FACTS_EXPORT_URL: off.exportUrl,
      OPERATOR_CONTACT: 'operator@example.org',
    });
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  afterAll(async () => {
    await t.close();
    await off.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    reviewer = await aReviewer(t, 'Anna');
  });

  const asReviewer = (path: string) => t.http().get(`/api/review/${path}`).set(reviewer);
  const settings = (patch: Record<string, unknown>) =>
    t.http().patch('/api/admin/instance-settings').set(asAdmin).send(patch).expect(200);

  describe('is said to anybody', () => {
    const status = async () => (await t.http().get('/api/review/status').expect(200)).body;

    it('as far as whether the door is open and which languages there are, and no further', async () => {
      await settings({ reviewerEnabled: true, reviewerPassword: 'Reviewers-Passw0rd' });
      expect(await status()).toEqual({
        enabled: true,
        passwordSet: true,
        locales: NON_CANONICAL_LOCALES,
      });

      await settings({ reviewerEnabled: false });
      expect(await status()).toEqual({
        enabled: false,
        passwordSet: true,
        locales: NON_CANONICAL_LOCALES,
      });
    });
  });

  describe('a session asked about', () => {
    it('is the name the reviewer came in under, and none without its cookie or once the door is closed', async () => {
      expect((await asReviewer('session').expect(200)).body.session).toMatchObject({
        label: 'Anna',
      });
      expect((await t.http().get('/api/review/session').expect(200)).body).toEqual({
        session: null,
      });

      await settings({ reviewerEnabled: false });
      expect((await asReviewer('session').expect(200)).body).toEqual({ session: null });
    });
  });

  describe('of the names of ingredients', () => {
    const queue = async (query = 'locale=pl') =>
      (await asReviewer(`drafts/ingredient-names?${query}`).expect(200)).body as {
        items: IngredientNameReviewSlice[];
        total: number;
        page: number;
        pageSize: number;
      };
    const review = (id: string, verdict: 'approve' | 'reject', reason?: string) =>
      t
        .http()
        .post(`/api/review/drafts/ingredient-names/${id}/${verdict}?locale=pl`)
        .set(reviewer)
        .send(reason === undefined ? {} : { reason });

    it('is what nobody decided on in the language, the English beside it', async () => {
      const waiting = await anIngredientNameDraft(t, { ingredientSlug: 'salmon' });
      await anIngredientNameDraft(t, { ingredientSlug: 'banana', status: 'REJECTED' });
      await anIngredientNameDraft(t, { ingredientSlug: 'tomato', status: 'SHIPPED' });

      const found = await queue();

      expect(found.total).toBe(1);
      expect(found.items.map(({ id }) => id)).toEqual([waiting.id]);
      expect(JSON.stringify(found.items[0])).toContain('Pierś z kurczaka');
    });

    it('comes a page at a time, and says how much there is in all', async () => {
      for (const ingredientSlug of ['salmon', 'banana', 'tomato'])
        await anIngredientNameDraft(t, { ingredientSlug });

      const first = await queue('locale=pl&pageSize=2');
      const second = await queue('locale=pl&pageSize=2&page=2');

      expect([first.total, second.total]).toEqual([3, 3]);
      expect([first.items.length, second.items.length]).toEqual([2, 1]);
      expect(new Set([...first.items, ...second.items].map(({ id }) => id)).size).toBe(3);
    });

    it('is less what a reviewer turned down, which keeps the reason and who gave it', async () => {
      const draft = await anIngredientNameDraft(t);

      await review(draft.id, 'reject', 'Tak nikt nie mówi.').expect(201);

      expect((await queue()).total).toBe(0);
      expect(
        await t.prisma.ingredientNameDraft.findUniqueOrThrow({
          where: { id: draft.id },
          select: {
            status: true,
            localeReviews: {
              select: {
                locale: true,
                action: true,
                byRole: true,
                reviewedByLabel: true,
                reason: true,
              },
            },
          },
        }),
      ).toEqual({
        status: 'REJECTED',
        localeReviews: [
          {
            locale: 'pl',
            action: 'REJECT',
            byRole: 'REVIEWER',
            reviewedByLabel: 'Anna',
            reason: 'Tak nikt nie mówi.',
          },
        ],
      });
    });

    it('is less what a reviewer approved', async () => {
      const draft = await anIngredientNameDraft(t);

      await review(draft.id, 'approve').expect(201);

      expect((await queue()).total).toBe(0);
    });

    it('is shown to nobody who is not signed in, and nobody else decides', async () => {
      const draft = await anIngredientNameDraft(t);

      await t.http().get('/api/review/drafts/ingredient-names?locale=pl').expect(401);
      await t
        .http()
        .post(`/api/review/drafts/ingredient-names/${draft.id}/reject?locale=pl`)
        .send({ reason: 'x' })
        .expect(401);

      expect((await queue()).total).toBe(1);
    });
  });

  describe('of the products accounts sent', () => {
    /** A product an account wrote and sent to the base. */
    const sent = async () => {
      const author = await aUser(t);
      const { id: profileId } = await aProfile(t, author);
      const { body } = await t
        .http()
        .post('/api/products/own')
        .set(as(author))
        .send({
          code: '5900512320359',
          name: 'Babcina konfitura',
          brand: null,
          pack: null,
          unit: 'g',
          packAmount: null,
          servingAmount: null,
          per100: {
            calories: 240,
            protein: 0.5,
            fat: 0.2,
            carbs: 58,
            fiber: 1,
            sugars: 55,
            salt: 0.01,
            saturatedFat: 0,
          },
          alcoholByVolume: null,
        })
        .expect(201);
      const product = (
        await t
          .http()
          .post(`/api/products/own/${(body as OwnProduct).id}/send`)
          .set(as(author))
          .expect(200)
      ).body as OwnProduct;
      return { product, profileId };
    };
    const reject = (product: { id: string }, updatedAt: string, reason = 'Błędne dane.') =>
      t
        .http()
        .post(`/api/review/products/${product.id}/reject`)
        .set(reviewer)
        .send({ updatedAt, reason });
    const noticesOf = async (profileId: string) =>
      (await t.prisma.notification.findMany({ where: { profileId } })).map((row) => ({
        type: row.type,
        payload: row.payload as ProductNoticePayload,
      }));

    it('is less what a reviewer turned down, and its author is told why', async () => {
      const { product, profileId } = await sent();
      const listed = (await asReviewer('products').expect(200)).body as {
        items: { id: string; updatedAt: string }[];
      };
      expect(listed.items.map(({ id }) => id)).toEqual([product.id]);

      await reject(product, listed.items[0]!.updatedAt).expect(204);

      expect((await asReviewer('products').expect(200)).body.items).toEqual([]);
      expect(await noticesOf(profileId)).toEqual([
        {
          type: expect.stringContaining('product') as string,
          payload: expect.objectContaining({
            name: 'Babcina konfitura',
            reason: 'Błędne dane.',
          }) as ProductNoticePayload,
        },
      ]);
    });

    it('is refused where the product was changed since it was read, or is no longer waiting', async () => {
      const { product, profileId } = await sent();

      const changed = await reject(product, new Date(0).toISOString());
      expect(changed.status).toBe(409);
      await reject(product, product.updatedAt).expect(204);
      const again = await reject(product, product.updatedAt);
      expect(again.status).toBe(409);

      expect(await noticesOf(profileId)).toHaveLength(1);
    });
  });
});
