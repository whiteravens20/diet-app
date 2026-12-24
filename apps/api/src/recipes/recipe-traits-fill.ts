// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Unit } from '@diet-app/shared';
import { proposeTraits, traitsOf } from '../engine/dish-traits.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Recipes read at a time. */
const PAGE = 200;

/**
 * The taste, form and starch base of the recipes stored before every writer gave a recipe all three: one a model wrote
 * for a user, one made by swapping an ingredient. A start of the application gives each what its ingredients and titles
 * suggest, where nobody set it, so that a plan of sweet breakfasts can be asked of the database. A trait that is set is
 * never written over, and a start that finds none to give writes nothing.
 */
@Injectable()
export class RecipeTraitsFill implements OnApplicationBootstrap {
  private readonly logger = new Logger('Recipes');

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      const filled = await this.fill();
      if (filled > 0)
        this.logger.log(`Gave ${filled} recipes the traits their ingredients and titles suggest.`);
    } catch (err) {
      // A start goes on without it: such a recipe is no sweet breakfast meanwhile, and the next start tries again.
      this.logger.error(`Could not give recipes their traits: ${String(err)}`);
    }
  }

  /** Writes the traits of every recipe that lacks one, `atOnce` read at a time; answers how many recipes it wrote. */
  async fill(atOnce = PAGE): Promise<number> {
    let filled = 0;
    // The recipes written leave the filter, so the next are asked for by the id read last: a cursor on it would skip one.
    let after = '';
    for (;;) {
      const page = await this.prisma.recipe.findMany({
        where: {
          id: { gt: after },
          OR: [{ taste: null }, { form: null }, { starchBase: null }],
        },
        take: atOnce,
        orderBy: { id: 'asc' },
        select: {
          id: true,
          title: true,
          taste: true,
          form: true,
          starchBase: true,
          translations: { select: { title: true } },
          ingredients: {
            orderBy: { position: 'asc' },
            select: {
              quantity: true,
              unit: true,
              ingredient: {
                select: {
                  slug: true,
                  name: true,
                  category: true,
                  caloriesPer100: true,
                  canonicalUnit: true,
                  gramsPerPiece: true,
                  density: true,
                },
              },
            },
          },
        },
      });
      for (const { id, title, translations, ingredients, ...stored } of page) {
        const traits = traitsOf(stored, () =>
          proposeTraits(
            [title, ...translations.map((translation) => translation.title)],
            ingredients.map((line) => ({ ...line, unit: line.unit as Unit })),
          ),
        );
        // One written meanwhile is left as it was written.
        const written = await this.prisma.recipe.updateMany({
          where: { id, ...stored },
          data: traits,
        });
        filled += written.count;
      }
      if (page.length < atOnce) return filled;
      after = page.at(-1)!.id;
    }
  }
}
