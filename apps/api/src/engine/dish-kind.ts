// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What is drawn for a dish (`DishKind`), so that a day of dishes is told apart at a glance. The way a dish is made says it
 * first: its form (a soup, a salad, a sandwich), or a title that names pancakes or a stew; pasta is told by the starch it
 * is built on. A sweet dish is a porridge where groats or rice are its base and a yogurt bowl otherwise. Any other is what
 * it has most of its protein from: fish, meat, eggs, or pulses with tofu, where that is a fifth of the protein at least
 * (as `proteinKindsOf` counts a meal of a kind); then a bowl of rice or groats where it is built on them, and else a plate.
 *
 * It says what kind of dish the drawing is of and decides nothing else. Pure: the same recipe gives the same kind.
 */
import type { DishKind, DishTraits, ProteinKind } from '@diet-app/shared';
import { KIND_SHARE, proteinByKind, type ProteinLine } from './optimizer.js';

/**
 * Dishes only their title names. A recipe of one's own is written in one's own language, so both are known here. `\b` knows
 * only ASCII letters, so Polish words are matched by their beginnings. A spice in a title is no stew: "curry-roasted",
 * "chili tofu".
 */
const NAMED: readonly (readonly [DishKind, RegExp])[] = [
  [
    'pancakes',
    /pancake|cr[eê]pe|waffle|fritter|french toast|blini|naleśnik|placusz|placki|placek|racuch|gofr|syrnik|tosty francuskie/i,
  ],
  [
    'stew',
    /\bstew\b|goulash|ragout|\bcurry\b(?!-)|\bchili (?:con|sin|with)\b|\bdal\b|gulasz|potrawk|leczo|\bchili z\b/i,
  ],
];

/** The kinds of protein by the drawing that stands for them; dairy has none of its own. */
const DRAWN: Readonly<Record<Exclude<ProteinKind, 'dairy'>, DishKind>> = {
  fish: 'fish',
  seafood: 'fish',
  chicken: 'meat',
  turkey: 'meat',
  beef: 'meat',
  pork: 'meat',
  eggs: 'eggs',
  legumes: 'pulses',
};

/** The kind of a dish of this title, the one it was written under, with these traits and lines. */
export function dishKindOf(
  title: string,
  traits: DishTraits,
  lines: readonly ProteinLine[],
): DishKind {
  if (traits.form === 'soup' || traits.form === 'salad' || traits.form === 'sandwich')
    return traits.form;
  const named = NAMED.find(([, pattern]) => pattern.test(title))?.[0];
  if (named) return named;
  if (traits.starchBase === 'pasta') return 'pasta';
  const onGroats = traits.starchBase === 'groats' || traits.starchBase === 'rice';
  if (traits.form === 'porridge_dessert') return onGroats ? 'porridge' : 'yogurt';

  const { protein, byKind } = proteinByKind({ ingredients: lines });
  const drawn = new Map<DishKind, number>();
  for (const [kind, grams] of byKind) {
    if (kind === 'dairy') continue;
    drawn.set(DRAWN[kind], (drawn.get(DRAWN[kind]) ?? 0) + grams);
  }
  let most: [DishKind, number] | null = null;
  for (const entry of drawn) if (!most || entry[1] > most[1]) most = entry;
  if (most && most[1] > 0 && most[1] >= KIND_SHARE * protein) return most[0];
  return onGroats ? 'grains' : 'plate';
}
