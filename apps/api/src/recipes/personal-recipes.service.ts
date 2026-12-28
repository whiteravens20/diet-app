// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type Difficulty, type Unit } from '@prisma/client';
import type { DishTraits } from '@diet-app/shared';
import { draftTraitsOf } from '../admin/drafts/draft-traits.js';
import { computeFingerprint } from '../admin/drafts/fingerprint.js';
import { servingColumns, type RecipeFacts } from '../engine/recipe-facts.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { forgetUndosOf, underLeftovers } from './removed-recipes.js';

/** The most recipes of their own one account may hold at a time. */
export const MAX_PERSONAL_RECIPES = 200;

/** The most recipes a model may write for one account within 24 hours. */
export const MAX_AI_DRAFTS_PER_DAY = 20;

/** The most recipes one account may write or edit by hand within 24 hours. */
export const MAX_OWN_RECIPES_PER_DAY = 50;

/** The most drafts with recipes of one account in them that may wait for the curators at a time. */
export const MAX_WAITING_SUBMISSIONS = 5;

/** How long a deleted personal recipe that nothing uses is kept before it is removed for good. */
const KEEP_DELETED_DAYS = 7;

/** The batch every draft made from personal recipes belongs to: it says nothing about who or when. */
const QUEUE_BATCH = 'personal-recipes';

/** The text of a recipe in one language. */
interface RecipeText {
  title: string;
  description: string;
  steps: string[];
}

/** A recipe one user made for themselves: an ingredient swap, a draft a model wrote, or one written by hand. */
export interface PersonalRecipe {
  userId: string;
  origin: 'swap' | 'ai' | 'manual';
  /**
   * The text by locale. The recipe row itself carries the English text, or,
   * for a recipe written by hand in another language, the text of that one.
   */
  text: ReadonlyMap<string, RecipeText>;
  /**
   * The languages whose text a model wrote. Their rows are stored as a model's
   * (`AI`), so that such text can be told apart and removed by its source;
   * every other language is stored as text no model wrote.
   */
  modelWrote?: ReadonlySet<string>;
  /** A model chose the ingredient that was swapped in, or reworded the text around it. */
  modelAssisted?: boolean;
  /**
   * Written by the instance's model, which the operator pays for: a recipe
   * that is written anew goes before the curators at once, as a submitted one
   * does.
   */
  forCurators?: boolean;
  /** A new version its owner made by editing a recipe of theirs. */
  edited?: boolean;
  servings: number;
  mealTypes: string[];
  prepMinutes: number;
  cookMinutes: number;
  difficulty: Difficulty;
  /** The cuisine the recipe was asked for, or the one of the recipe it was made from. */
  cuisine?: string | null;
  /** The dish's taste, form and starch base: those its owner set, each left open as its ingredients and title suggest. */
  traits: DishTraits;
  ingredients: { ingredientId: string; quantity: number; unit: Unit; note: string | null }[];
  /** Worked out by the engine from the ingredients above. */
  facts: RecipeFacts;
}

/** What a recipe is recognised by. */
type Fingerprinted = Pick<PersonalRecipe, 'ingredients' | 'mealTypes' | 'servings'>;

/** Hold, until the transaction ends, the lock named `key`. */
const lock = (tx: Prisma.TransactionClient, key: string): Promise<number> =>
  tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);

/**
 * Stores the recipes that belong to one user, and decides when one of them is
 * really a recipe that already exists.
 *
 * A recipe is identified by its fingerprint (see `computeFingerprint`), which
 * is unique per owner: two users may each have the same recipe. Saving one
 * goes through these steps:
 *
 *  1. the shared library already has it: that recipe is used, nothing is written;
 *  2. the user already has it: theirs is used, and brought back if they had deleted it;
 *  3. otherwise it is written as theirs, if the account has room for it.
 *
 * Two locks make this exact. The saves of one account take turns, so two of
 * them cannot both take the last place the account has; then the saves of one
 * recipe take turns, so two requests for it cannot both write it.
 *
 * A recipe its owner writes by hand is saved by `saveOwn`, which keeps the
 * owner's text instead of handing back a recipe that exists already.
 *
 * A personal recipe reaches the curation queue when its owner submits it, or
 * as soon as it is written when the instance's model wrote it. A recipe made
 * by swapping an ingredient never does, edited or not: it stays its owner's.
 */
@Injectable()
export class PersonalRecipesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Save `recipe` for its user and return the id of the recipe to use.
   *
   * `avoid` names shared recipes the caller must not be handed: one the
   * profile marked to be avoided stays out of its plans even when the user
   * builds the same dish by hand. They get a recipe of their own instead.
   */
  async save(recipe: PersonalRecipe, avoid: readonly string[] = []): Promise<string> {
    const fingerprint = await this.fingerprintOf(recipe);
    return this.prisma.$transaction(async (tx) => {
      await lock(tx, `personal-recipes:${recipe.userId}`);
      if (fingerprint === null) {
        // An ingredient without a slug cannot be named across instances, so
        // there is nothing to recognise the recipe by: it is simply written.
        await this.assertRoom(tx, recipe.userId, recipe.origin);
        return this.write(tx, recipe, null);
      }
      await lock(tx, fingerprint);

      const found = await this.existing(tx, recipe.userId, fingerprint, avoid);
      if (found) {
        if (found.deleted) {
          // Brought back, it takes a place again.
          await this.assertRoom(tx, recipe.userId, 'swap');
          await tx.recipe.update({ where: { id: found.id }, data: { deletedAt: null } });
        }
        return found.id;
      }

      await this.assertRoom(tx, recipe.userId, recipe.origin);
      const id = await this.write(tx, recipe, fingerprint);
      if (recipe.forCurators) await this.mirror(tx, id, fingerprint, [id]);
      return id;
    });
  }

  /**
   * The recipe `save` would hand back, for a change of a plan that is tried and taken back (`tryPlans`): the one that
   * stands for it already, or one written with the change and gone with it. Nothing of it stays, so no room is asked for
   * it and nobody waits for it.
   */
  async saveToTry(
    tx: Prisma.TransactionClient,
    recipe: PersonalRecipe,
    avoid: readonly string[] = [],
  ): Promise<string> {
    const fingerprint = await this.fingerprintOf(recipe);
    const found =
      fingerprint === null ? null : await this.existing(tx, recipe.userId, fingerprint, avoid);
    return found?.id ?? this.write(tx, recipe, null);
  }

  /**
   * Whether `save` would write `recipe` as a new one, with the text it is
   * given: false where the shared library or the user has it already, whose
   * text then stays as it is. Refuses as `save` would where the account has no
   * room for it. Asked before a model is put to work on text that might not
   * be stored.
   */
  async wouldWrite(
    recipe: Fingerprinted & Pick<PersonalRecipe, 'userId' | 'origin'>,
    avoid: readonly string[] = [],
  ): Promise<boolean> {
    const fingerprint = await this.fingerprintOf(recipe);
    const found =
      fingerprint === null
        ? null
        : await this.existing(this.prisma, recipe.userId, fingerprint, avoid);
    if (found && !found.deleted) return false;
    await this.assertRoom(this.prisma, recipe.userId, found ? 'swap' : recipe.origin);
    return found === null;
  }

  /**
   * Save a recipe its owner wrote by hand, or the new version of `replacing`
   * they made by editing it, and return its id.
   *
   * The owner's text is kept whatever else holds the same recipe: one of the
   * shared library is left as it is, and one of their own that they deleted
   * stays deleted, for the plans that may hold it. One of their own that they
   * have is refused (409 `RECIPE_ALREADY_YOURS`), naming it. The version an
   * edit replaces is deleted and recognised by nothing any more; the plans
   * that hold it keep it, and the favourites and favourite sets that named it
   * name the new one.
   */
  async saveOwn(recipe: PersonalRecipe, replacing: string | null = null): Promise<string> {
    const fingerprint = await this.fingerprintOf(recipe);
    return this.prisma.$transaction(async (tx) => {
      await lock(tx, `personal-recipes:${recipe.userId}`);
      if (fingerprint !== null) await lock(tx, fingerprint);
      if (replacing !== null) {
        const old = await tx.recipe.findFirst({
          where: { id: replacing, createdByUserId: recipe.userId, deletedAt: null },
          select: { id: true },
        });
        if (!old) {
          throw new NotFoundException({ error: 'RECIPE_NOT_FOUND', message: 'Recipe not found.' });
        }
        await tx.recipe.update({
          where: { id: replacing },
          data: { deletedAt: new Date(), fingerprint: null },
        });
      }
      if (fingerprint !== null) {
        const own = await tx.recipe.findFirst({
          where: { createdByUserId: recipe.userId, fingerprint },
          select: { id: true, deletedAt: true },
        });
        if (own && !own.deletedAt) {
          throw new ConflictException({
            error: 'RECIPE_ALREADY_YOURS',
            message:
              'You have a recipe of these ingredients, in these amounts, for these meals already.',
            details: { recipeId: own.id },
          });
        }
        if (own) await tx.recipe.update({ where: { id: own.id }, data: { fingerprint: null } });
      }
      await this.assertRoom(tx, recipe.userId, recipe.origin, recipe.edited ?? false);
      const id = await this.write(tx, recipe, fingerprint);
      if (replacing !== null) await this.moveMarks(tx, recipe.userId, replacing, id);
      return id;
    });
  }

  /**
   * Put the user's own recipe before the curators, as a candidate for the
   * shared library. A recipe made by swapping an ingredient stays its owner's.
   */
  async submit(userId: string, recipeId: string): Promise<void> {
    const recipe = await this.prisma.recipe.findUnique({
      where: { id: recipeId },
      select: { id: true, createdByUserId: true, deletedAt: true, fingerprint: true, origin: true },
    });
    if (!recipe || recipe.deletedAt || recipe.createdByUserId !== userId) {
      throw new NotFoundException({ error: 'RECIPE_NOT_FOUND', message: 'Recipe not found.' });
    }
    if (recipe.origin === 'swap') {
      throw new ConflictException({
        error: 'RECIPE_SWAP_NOT_SUBMITTABLE',
        message:
          "A recipe made by swapping an ingredient stays its owner's and cannot be submitted.",
      });
    }
    if (!recipe.fingerprint) {
      throw new ConflictException({
        error: 'RECIPE_NOT_SUBMITTABLE',
        message:
          'This recipe uses an ingredient outside the curated catalogue and cannot be submitted.',
      });
    }
    const fingerprint = recipe.fingerprint;
    // From a confirmed address alone: what an account opened for the purpose
    // would cost is the curators' time.
    const account = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { emailVerified: true },
    });
    if (!account?.emailVerified) {
      throw new ForbiddenException({
        error: 'RECIPE_SUBMIT_EMAIL_UNCONFIRMED',
        message: 'Recipes are submitted from an account whose e-mail address is confirmed.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      // The account's own lock first, as saving takes it: submissions of one
      // account are counted one at a time.
      await lock(tx, `personal-recipes:${userId}`);
      await lock(tx, fingerprint);
      await this.assertWaitingRoom(tx, userId, fingerprint);
      await this.mirror(tx, recipe.id, fingerprint, [recipe.id]);
    });
  }

  /**
   * Refuse a submission that would leave more drafts with the account's
   * recipes in them waiting for the curators than it may have at a time.
   * Counted through each draft's recipes and their owner, so the curators
   * still never see who sent what, and a recipe deleted since still counts
   * while its draft waits. A recipe that joins a draft already waiting with
   * one of the account's own, or a draft already decided, adds nothing to
   * wait for.
   */
  private async assertWaitingRoom(
    tx: Prisma.TransactionClient,
    userId: string,
    fingerprint: string,
  ): Promise<void> {
    const mine = (
      await tx.recipe.findMany({ where: { createdByUserId: userId }, select: { id: true } })
    ).map((row) => row.id);
    const waiting = await tx.recipeDraft.findMany({
      where: { status: 'PENDING', sourceRecipeIds: { hasSome: mine } },
      select: { fingerprint: true },
    });
    if (waiting.length < MAX_WAITING_SUBMISSIONS) return;
    if (waiting.some((draft) => draft.fingerprint === fingerprint)) return;
    const same = await tx.recipeDraft.findUnique({
      where: { fingerprint },
      select: { status: true },
    });
    if (same && same.status !== 'PENDING') return;
    throw new ForbiddenException({
      error: 'RECIPE_SUBMISSIONS_WAITING',
      message: `At most ${MAX_WAITING_SUBMISSIONS} drafts with your recipes wait for the curators at a time. Submit another once they have decided on one.`,
    });
  }

  /**
   * Refuse now what `save` would refuse later for a recipe of this origin.
   * Asked before a model is put to work on a draft there is no room for.
   */
  async assertRoomFor(userId: string, origin: PersonalRecipe['origin']): Promise<void> {
    await this.assertRoom(this.prisma, userId, origin);
  }

  /**
   * Remove for good the personal recipes that were deleted a while ago and
   * that nothing uses any more: no plan, and no draft the curators have yet to
   * decide on. A favourite or a favourite set keeps none: its owner no longer
   * finds the recipe there to take it out. A change of a plan that took one
   * off can no longer be undone then. Returns how many were removed.
   */
  async collectDeleted(): Promise<number> {
    const before = new Date(Date.now() - KEEP_DELETED_DAYS * 86_400_000);
    const candidates = await this.prisma.recipe.findMany({
      where: {
        createdByUserId: { not: null },
        deletedAt: { lt: before },
        plannedMeals: { none: {} },
      },
      select: { id: true, createdByUserId: true },
    });
    const planned = await underLeftovers(
      this.prisma,
      candidates.map(({ id }) => id),
    );
    let removed = 0;
    for (const { id, createdByUserId } of candidates) {
      if (planned.has(id)) continue;
      // A draft still in review is promoted from the recipes it stands for.
      const inReview = await this.prisma.recipeDraft.count({
        where: { sourceRecipeIds: { has: id }, status: { in: ['PENDING', 'APPROVED'] } },
      });
      if (inReview > 0) continue;
      await this.prisma.$transaction(async (tx) => {
        // A decided draft keeps no pointer to a row that is gone.
        await tx.$executeRaw(Prisma.sql`
          UPDATE "RecipeDraft" SET "sourceRecipeIds" = array_remove("sourceRecipeIds", ${id}) WHERE ${id} = ANY("sourceRecipeIds")
        `);
        await forgetUndosOf(tx, [id]);
        await this.leaveSets(tx, createdByUserId!, id);
        // Made again by its owner meanwhile, it is one of their recipes once more, and stays.
        await tx.recipe.delete({ where: { id, deletedAt: { lt: before } } });
      });
      removed += 1;
    }
    return removed;
  }

  /**
   * The recipe that stands for one with this fingerprint already: the shared
   * library's, or else the user's own, which may be deleted.
   */
  private async existing(
    db: Pick<Prisma.TransactionClient, 'recipe'>,
    userId: string,
    fingerprint: string,
    avoid: readonly string[],
  ): Promise<{ id: string; deleted: boolean } | null> {
    const shared = await db.recipe.findFirst({
      where: {
        fingerprint,
        createdByUserId: null,
        deletedAt: null,
        retiredAt: null,
        id: { notIn: [...avoid] },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    if (shared) return { id: shared.id, deleted: false };
    const own = await db.recipe.findFirst({
      where: { fingerprint, createdByUserId: userId },
      select: { id: true, deletedAt: true },
    });
    return own ? { id: own.id, deleted: own.deletedAt !== null } : null;
  }

  /** The fingerprint of a recipe, or null when one of its ingredients has no slug. */
  private async fingerprintOf(recipe: Fingerprinted): Promise<string | null> {
    const rows = await this.prisma.ingredient.findMany({
      where: { id: { in: recipe.ingredients.map((line) => line.ingredientId) } },
      select: { id: true, slug: true },
    });
    const slugById = new Map(rows.map((row) => [row.id, row.slug]));
    const lines: { slug: string; quantity: number; unit: Unit }[] = [];
    for (const line of recipe.ingredients) {
      const slug = slugById.get(line.ingredientId);
      if (!slug) return null;
      lines.push({ slug, quantity: line.quantity, unit: line.unit });
    }
    return computeFingerprint({
      ingredients: lines,
      mealTypes: recipe.mealTypes,
      servings: recipe.servings,
    });
  }

  private async assertRoom(
    db: Pick<Prisma.TransactionClient, 'recipe'>,
    userId: string,
    origin: PersonalRecipe['origin'],
    edited = false,
  ): Promise<void> {
    const held = await db.recipe.count({ where: { createdByUserId: userId, deletedAt: null } });
    if (held >= MAX_PERSONAL_RECIPES) {
      throw new ForbiddenException({
        error: 'PERSONAL_RECIPE_LIMIT',
        message: `An account holds at most ${MAX_PERSONAL_RECIPES} recipes of its own. Delete some you no longer use.`,
      });
    }
    if (origin === 'manual' || edited) {
      // What was written and deleted since counts as well, and so does every
      // version an edit left behind: those are rows all the same.
      const written = await db.recipe.count({
        where: {
          createdByUserId: userId,
          createdAt: { gte: new Date(Date.now() - 86_400_000) },
          OR: [{ origin: 'manual' }, { edited: true }],
        },
      });
      if (written >= MAX_OWN_RECIPES_PER_DAY) {
        throw new HttpException(
          {
            error: 'OWN_RECIPE_DAILY_LIMIT',
            message: `An account writes or edits at most ${MAX_OWN_RECIPES_PER_DAY} recipes by hand in 24 hours.`,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      return;
    }
    if (origin !== 'ai') return;
    // Deleted drafts count too: deleting one does not hand the place back
    // within the day, or the limit would bound nothing.
    const drafted = await db.recipe.count({
      where: {
        createdByUserId: userId,
        origin: 'ai',
        createdAt: { gte: new Date(Date.now() - 86_400_000) },
      },
    });
    if (drafted >= MAX_AI_DRAFTS_PER_DAY) {
      throw new HttpException(
        {
          error: 'AI_DRAFT_DAILY_LIMIT',
          message: `A model writes at most ${MAX_AI_DRAFTS_PER_DAY} recipes for one account in 24 hours.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async write(
    tx: Prisma.TransactionClient,
    recipe: PersonalRecipe,
    fingerprint: string | null,
  ): Promise<string> {
    const own = recipe.text.get('en') ?? [...recipe.text.values()][0]!;
    const created = await tx.recipe.create({
      data: {
        title: own.title,
        description: own.description,
        steps: own.steps,
        servings: recipe.servings,
        mealTypes: recipe.mealTypes,
        dietTags: recipe.facts.dietTags,
        prepMinutes: recipe.prepMinutes,
        cookMinutes: recipe.cookMinutes,
        difficulty: recipe.difficulty,
        cuisine: recipe.cuisine ?? null,
        ...recipe.traits,
        allergens: recipe.facts.allergens,
        origin: recipe.origin,
        modelAssisted: recipe.modelAssisted ?? false,
        edited: recipe.edited ?? false,
        createdByUserId: recipe.userId,
        fingerprint,
        ...servingColumns(recipe.facts),
        ingredients: {
          create: recipe.ingredients.map((line, position) => ({ ...line, position })),
        },
        translations: {
          create: [...recipe.text].map(([locale, text]) => ({
            locale,
            ...text,
            source: recipe.modelWrote?.has(locale) ? ('AI' as const) : ('MANUAL' as const),
          })),
        },
      },
      select: { id: true },
    });
    return created.id;
  }

  /** Have the owner's favourites and favourite sets that name `from` name `to` instead. */
  private async moveMarks(
    tx: Prisma.TransactionClient,
    userId: string,
    from: string,
    to: string,
  ): Promise<void> {
    await tx.favorite.updateMany({
      where: { recipeId: from, profile: { userId } },
      data: { recipeId: to },
    });
    await tx.$executeRaw(Prisma.sql`
      UPDATE "FavoriteSet" favourites
      SET "slots" = (
            SELECT jsonb_object_agg(slot.key, CASE WHEN slot.value = ${from} THEN ${to} ELSE slot.value END)
            FROM jsonb_each_text(favourites."slots"::jsonb) slot
          ),
          "updatedAt" = now()
      WHERE favourites."profileId" IN (SELECT id FROM "Profile" WHERE "userId" = ${userId})
        AND EXISTS (SELECT 1 FROM jsonb_each_text(favourites."slots"::jsonb) slot WHERE slot.value = ${from})
    `);
  }

  /**
   * Take a recipe out of the favourite sets of the user, as it is about to be
   * removed for good; a set that held nothing else goes with it.
   */
  private async leaveSets(
    tx: Prisma.TransactionClient,
    userId: string,
    recipeId: string,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "FavoriteSet" favourites
      SET "slots" = (
            SELECT COALESCE(jsonb_object_agg(slot.key, slot.value), '{}'::jsonb)
            FROM jsonb_each_text(favourites."slots"::jsonb) slot
            WHERE slot.value <> ${recipeId}
          ),
          "updatedAt" = now()
      WHERE favourites."profileId" IN (SELECT id FROM "Profile" WHERE "userId" = ${userId})
        AND EXISTS (SELECT 1 FROM jsonb_each_text(favourites."slots"::jsonb) slot WHERE slot.value = ${recipeId})
    `);
    await tx.favoriteSet.deleteMany({ where: { profile: { userId }, slots: { equals: {} } } });
  }

  /**
   * Make sure the queue holds a draft for this fingerprint and that it names
   * the personal recipes it stands for. The draft is built from the stored
   * recipe, so it holds exactly what the user has.
   */
  private async mirror(
    tx: Prisma.TransactionClient,
    recipeId: string,
    fingerprint: string,
    sources: string[],
  ): Promise<void> {
    const existing = await tx.recipeDraft.findUnique({
      where: { fingerprint },
      select: { id: true, sourceRecipeIds: true },
    });
    if (existing) {
      const merged = [...new Set([...existing.sourceRecipeIds, ...sources])];
      if (merged.length !== existing.sourceRecipeIds.length) {
        await tx.recipeDraft.update({
          where: { id: existing.id },
          data: { sourceRecipeIds: { set: merged } },
        });
      }
      return;
    }
    const recipe = await tx.recipe.findUniqueOrThrow({
      where: { id: recipeId },
      include: {
        translations: true,
        ingredients: {
          orderBy: { position: 'asc' },
          include: { ingredient: { select: { slug: true } } },
        },
      },
    });
    // The row's own text is English, but in a recipe written by hand, whose
    // text is in the languages it was written in, all of them translations.
    const own = recipe.origin === 'manual' ? [] : [{ locale: 'en', ...recipe }];
    const texts = [...own, ...recipe.translations];
    const byLocale = <T>(pick: (text: RecipeText) => T): Record<string, T> =>
      Object.fromEntries(texts.map((row) => [row.locale, pick(row)] as const));
    const titles = byLocale((text) => text.title);
    const ingredientsJson = recipe.ingredients.map((line) => ({
      slug: line.ingredient.slug!,
      quantity: line.quantity,
      unit: line.unit,
      note: line.note,
    }));
    // As its writer set them; each left out as its ingredients and titles suggest, for the curator to approve.
    const traits = await draftTraitsOf(tx, { ...recipe, titles, ingredientsJson });
    await tx.recipeDraft.create({
      data: {
        // Named after the recipe's content, not after a user or a moment.
        slug: `personal-${fingerprint.slice(0, 12)}`,
        titles,
        descriptions: byLocale((text) => text.description),
        steps: byLocale((text) => text.steps),
        locales: [...new Set(texts.map((row) => row.locale))],
        servings: recipe.servings,
        mealTypes: recipe.mealTypes,
        dietTags: recipe.dietTags,
        prepMinutes: recipe.prepMinutes,
        cookMinutes: recipe.cookMinutes,
        difficulty: recipe.difficulty,
        cuisine: recipe.cuisine,
        ...traits,
        complexity: 'medium',
        caloriesPerServing: recipe.caloriesPerServing,
        proteinPerServing: recipe.proteinPerServing,
        fatPerServing: recipe.fatPerServing,
        carbsPerServing: recipe.carbsPerServing,
        allergens: recipe.allergens,
        ingredientsJson,
        status: 'PENDING',
        source: 'AI_USER',
        batchId: QUEUE_BATCH,
        fingerprint,
        sourceRecipeIds: sources,
      },
    });
  }
}

/**
 * Remove every personal recipe of an account, when the account is deleted.
 * Its plans, favourites and favourite sets are gone by then: nothing holds
 * the recipes any more. A draft of the curation queue keeps no pointer to
 * them, and one that stood for them alone goes with them, unless it shipped:
 * what shipped is a recipe of the shared library by now, and its draft the
 * record of where that came from.
 */
export async function removePersonalRecipesOf(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  const mine = (
    await tx.recipe.findMany({ where: { createdByUserId: userId }, select: { id: true } })
  ).map((recipe) => recipe.id);
  if (mine.length === 0) return;
  const drafts = await tx.recipeDraft.findMany({
    where: { sourceRecipeIds: { hasSome: mine } },
    select: { id: true, status: true, sourceRecipeIds: true },
  });
  for (const draft of drafts) {
    const left = draft.sourceRecipeIds.filter((id) => !mine.includes(id));
    if (left.length === 0 && draft.status !== 'SHIPPED') {
      await tx.recipeDraft.delete({ where: { id: draft.id } });
    } else {
      await tx.recipeDraft.update({
        where: { id: draft.id },
        data: { sourceRecipeIds: { set: left } },
      });
    }
  }
  await tx.recipe.deleteMany({ where: { createdByUserId: userId } });
}
