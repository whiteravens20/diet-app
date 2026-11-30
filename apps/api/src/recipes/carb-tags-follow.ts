// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Unit } from '@diet-app/shared';
import { CARB_TAGS_RULE, recipeFacts, type FactsLine } from '../engine/recipe-facts.js';
import { UnitConversionError } from '../engine/units.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** The name the rule is stored under (`EngineRule`). */
const RULE = 'carbohydrate tags';
/** The tags the rule of carbohydrate gives: the others of a recipe are no business of it. */
const BY_CARBOHYDRATE: readonly string[] = ['low_carb', 'keto'];
/** Recipes and drafts read at a time. */
const PAGE = 200;

/**
 * The stored tags with keto and low-carb as the rule gives them now, the others as they are; null where nothing moves,
 * or where the figures cannot be worked out any more, which leaves the stored ones as the last complete answer.
 */
function retagged(
  stored: readonly string[],
  lines: () => FactsLine[] | null,
  servings: number,
): string[] | null {
  let computed: readonly string[];
  try {
    const known = lines();
    if (known === null) return null;
    computed = recipeFacts(known, Math.max(1, servings)).dietTags;
  } catch (err) {
    if (err instanceof UnitConversionError) return null;
    throw err;
  }
  const next = [
    ...stored.filter((tag) => !BY_CARBOHYDRATE.includes(tag)),
    ...computed.filter((tag) => BY_CARBOHYDRATE.includes(tag)),
  ];
  const same = next.length === stored.length && next.every((tag) => stored.includes(tag));
  return same ? null : next;
}

/**
 * The keto and low-carb tags of every stored recipe and draft, worked out again by the engine's rule of carbohydrate
 * once a start finds them worked out by an older one (`CARB_TAGS_RULE`). A rule changed in code changes no data
 * file, so no update of the catalogue would bring them in line. Only those two tags move, and of a draft never its
 * status or its reviews. Two processes that start together write the same; a start that finds the rule followed
 * reads one row.
 */
@Injectable()
export class CarbTagsFollow implements OnApplicationBootstrap {
  private readonly logger = new Logger('Recipes');

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      const moved = await this.follow();
      if (moved && moved.recipes + moved.drafts > 0)
        this.logger.log(
          `Keto and low-carb tags worked out again: ${moved.recipes} recipes and ${moved.drafts} drafts changed.`,
        );
    } catch (err) {
      // A start goes on without it: the tags are those of the older rule meanwhile, and the next start tries again.
      this.logger.error(`Could not work out the keto and low-carb tags again: ${String(err)}`);
    }
  }

  /** Works the tags out again where the rule they were worked out by is older: how many changed; null where it is not. */
  async follow(): Promise<{ recipes: number; drafts: number } | null> {
    const stored = await this.prisma.engineRule.findUnique({ where: { name: RULE } });
    if (stored && stored.version >= CARB_TAGS_RULE) return null;
    const recipes = await this.recipes();
    const drafts = await this.drafts();
    await this.prisma.engineRule.upsert({
      where: { name: RULE },
      create: { name: RULE, version: CARB_TAGS_RULE },
      update: { version: CARB_TAGS_RULE },
    });
    return { recipes, drafts };
  }

  private async recipes(): Promise<number> {
    let changed = 0;
    let cursor: string | undefined;
    for (;;) {
      const page = await this.prisma.recipe.findMany({
        take: PAGE,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        orderBy: { id: 'asc' },
        select: {
          id: true,
          servings: true,
          dietTags: true,
          ingredients: {
            orderBy: { position: 'asc' },
            select: { quantity: true, unit: true, ingredient: true },
          },
        },
      });
      for (const recipe of page) {
        const next = retagged(
          recipe.dietTags,
          () =>
            recipe.ingredients.map((line) => ({
              quantity: line.quantity,
              unit: line.unit as Unit,
              ingredient: line.ingredient,
            })),
          recipe.servings,
        );
        if (next === null) continue;
        await this.prisma.recipe.update({ where: { id: recipe.id }, data: { dietTags: next } });
        changed += 1;
      }
      if (page.length < PAGE) return changed;
      cursor = page.at(-1)!.id;
    }
  }

  private async drafts(): Promise<number> {
    let changed = 0;
    let cursor: string | undefined;
    for (;;) {
      const page = await this.prisma.recipeDraft.findMany({
        take: PAGE,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        orderBy: { id: 'asc' },
        select: { id: true, servings: true, dietTags: true, ingredientsJson: true },
      });
      const linesOf = (stored: unknown) =>
        (Array.isArray(stored) ? stored : []) as { slug: string; quantity: number; unit: Unit }[];
      const slugs = [
        ...new Set(page.flatMap((draft) => linesOf(draft.ingredientsJson).map((l) => l.slug))),
      ];
      const bySlug = new Map(
        (await this.prisma.ingredient.findMany({ where: { slug: { in: slugs } } })).map((i) => [
          i.slug!,
          i,
        ]),
      );
      for (const draft of page) {
        const next = retagged(
          draft.dietTags,
          () => {
            const lines = linesOf(draft.ingredientsJson);
            // A draft that names a food the catalogue lacks now keeps what it was tagged with.
            if (lines.some((line) => !bySlug.has(line.slug))) return null;
            return lines.map((line) => ({
              quantity: line.quantity,
              unit: line.unit,
              ingredient: bySlug.get(line.slug)!,
            }));
          },
          draft.servings,
        );
        if (next === null) continue;
        await this.prisma.recipeDraft.update({
          where: { id: draft.id },
          data: { dietTags: next as typeof draft.dietTags },
        });
        changed += 1;
      }
      if (page.length < PAGE) return changed;
      cursor = page.at(-1)!.id;
    }
  }
}
