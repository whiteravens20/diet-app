// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What an imported food is taken to contain, and which diets it is known to
 * suit, from nothing but its description and its category in the source.
 *
 * The two questions have opposite defaults, because being wrong costs
 * differently:
 *
 *  - an **allergen** is assumed when a stem of its name appears, plural and
 *    compound forms included ("almonds", "buttermilk"), for whole categories
 *    that consist of it, and for the kinds of products usually made with it
 *    (`made-with.ts`: the eggs of a cake). A false alarm hides a food from
 *    somebody who could have eaten it; a miss puts it on the plate of somebody
 *    who cannot. Names that only look alike are listed with the allergen they
 *    look like ("butternut", "almond milk", "eggplant", "oyster mushroom").
 *  - a **diet** is claimed only where it is positively established: a food
 *    from a category of plants, with no word for anything from an animal in
 *    its name and no sign of having been prepared with other things. Whatever
 *    is left, processed food above all, claims nothing until a person says so
 *    in the curated data.
 */
import { Allergen, type DietType } from '@diet-app/shared';
import { isBranded } from './brands.js';
import { madeWith } from './made-with.js';

interface Rule {
  /** A stem that gives the allergen away. */
  has: RegExp;
  /** Phrases that hold a stem without holding the allergen; read out of the name first. */
  not?: RegExp;
}

const RULES: Record<Allergen, Rule> = {
  gluten: {
    has: /wheat|barley|\brye\b|bulgur|spelt|farro|kamut|khorasan|einkorn|emmer|freekeh|semolina|durum|triticale|seitan|bread|^pasta\b|noodle|couscous|cracker|cookie|\bcakes?\b|muffin|pastry|biscuit|bagel|pretzel|croissant|pancake|waffle|pie crust|pizza|\bmalt|\boats?\b|oatmeal|^flour, (00|bread|cake|all-purpose)\b/,
    not: /\bbuckwheat\b|\brice (cakes?|noodles?)\b|\bbread(fruit|nut)\b|\bsweetbreads?\b|\bnot breaded\b|\bbread and butter\b|\btable blends, pancake\b|^noodles, chinese, cellophane\b|^shortening\b.*$/g,
  },
  // Beside the names of it, the dressings made with buttermilk and with cheese.
  dairy: {
    has: /milk|cheese|yogurt|yoghurt|butter|cream|whey|casein|kefir|ghee|custard|lactose|eggnog|\bdairy\b|\branch\b|\bcaesar\b/,
    not: /^(oil|shortening)\b.*$|\bnon[- ]dairy\b|\bfruit butters?\b|\b(peanut|almond|cashew|hazelnut|walnut|pecan|pistachio|nut|seed|sunflower|sesame|cocoa|shea|apple|pumpkin) butter\b|\bbutter(nut|head|cup|bur)\w*|\bbutter ?beans?\b|\bbread and butter\b|\b(coconut|almond|soy|soya|oat|rice|cashew|hemp|pea|hazelnut) ?milk\b|\bcoconut cream\b|\bcustard-apple\b|\bmilk(fish|weed)\b|\bcream of tartar\b|\bcream(y|ed| style)\b/g,
  },
  // Beside the names of them, mayonnaise and what is made with it.
  eggs: {
    has: /\beggs?\b|eggnog|meringue|mayonnaise|\b(ranch|caesar|thousand island)\b|\bcoleslaw\b|\btartar\b/,
    not: /\bcream of tartar\b|\bwithout eggs?\b/g,
  },
  nuts: {
    has: /almond|cashew|hazelnut|filbert|pecan|pistachio|walnut|brazil ?nut|macadamia|pine ?nut|pinon|chestnut|praline|marzipan|nougat|\bnuts?\b/,
    not: /\bwater ?chestnuts?\b|\b(soy|tiger) ?nuts?\b|\broasting nuts\b/g,
  },
  peanuts: { has: /peanut/, not: /\bwithout peanuts\b/g },
  soy: {
    has: /\bsoy|tofu|edamame|tempeh|\bmiso\b|natto|\btamari\b|\bokara\b|\bhydrolyzed vegetable protein\b/,
  },
  fish: {
    has: /\bfish\b|salmon|\btuna\b|\bcod\b|haddock|trout|halibut|sardine|mackerel|herring|anchov|tilapia|catfish|pollock|shark|caviar|\broe\b|\bcaesar\b/,
  },
  shellfish: {
    has: /shrimp|prawn|\bcrab|lobster|\bclams?\b|mussel|oyster|scallop|squid|octopus|crayfish|crawfish|krill|mollusk|crustacean|abalone|cuttlefish/,
    not: /\b(king )?oyster mushrooms?\b|\bmushrooms?, (king )?oyster\b|\bscalloped\b/g,
  },
  sesame: { has: /sesame|tahini|hummus|\bhala?vah?\b|\bmulti-?seed(ed)?\b/ },
  // Beside the vegetable, what is commonly seasoned with it: stocks, soups, ketchup and the blends called curry powder.
  celery: {
    has: /\bcelery\b|celeriac|\b(broth|bouillon|stock)\b|\bsoups?\b|\b(ketchup|catsup)\b|\bcurry powder\b|\bvegetable (and fruit )?juice\b/,
  },
  // The seeds, the leaves and what is made with them: mayonnaise, dressings, pickles in brine, curry powder.
  mustard: {
    has: /mustard|mayonnaise|\bdressing\b|vinaigrette|\bcoleslaw\b|\btartar\b|\bpickles?\b|\bpickled\b|\bcurry powder\b/,
    not: /\bcream of tartar\b/g,
  },
};

/** The source's own categories of whole plant foods. */
const PLANT_CATEGORIES = new Set([
  'Vegetables and Vegetable Products',
  'Fruits and Fruit Juices',
  'Legumes and Legume Products',
  'Nut and Seed Products',
  'Cereal Grains and Pasta',
  'Spices and Herbs',
]);

/** Rows of mixed categories that are plants by name: plant oils, sugar and syrup, milk made from plants. */
const PLANT_BY_NAME: Record<string, RegExp> = {
  'Fats and Oils':
    /^oil, (olive|canola|rapeseed|sunflower|safflower|corn|soybean|peanut|sesame|coconut|avocado|flaxseed|linseed|grapeseed|walnut|almond|hazelnut|palm|rice bran|cottonseed|mustard|vegetable)\b/,
  Sweets: /^(sugars?|syrups?|molasses)\b/,
  Beverages: /^(almond|oat|soy|rice|coconut|cashew|hemp|pea) milk\b/,
};

/** Anything that comes from an animal and is not caught as an allergen. */
const FROM_AN_ANIMAL =
  /\b(beef|pork|chicken|turkey|duck|goose|lamb|veal|mutton|venison|bacon|ham|sausage|salami|franks?|frankfurters?|meat|gelatin|lard|tallow|suet|broth|bouillon|stock|bone|liver)\b/;
/** Honey, but not the apple or the melon named after it. */
const HONEY = /\bhoney\b/;
/** Made with things the name does not list: nothing can be claimed for it, unless it is said to be of plants. */
const PREPARED =
  /\b(breaded|battered|fried|refried|home[- ]prepared|from[- ]recipe|cooked, stewed|from stewed)\b|^chili with\b/;
const SAID_TO_BE_OF_PLANTS = /\b(vegetarian|vegan|meatless)\b/;
/** The allergens no food of plants alone holds. */
const OF_ANIMALS: readonly Allergen[] = ['dairy', 'eggs', 'fish', 'shellfish'];

/** Whether a name in small letters, or an allergen it gives away, tells that the food is not a plant and nothing else. */
const noPlantAlone = (name: string, allergens: ReadonlySet<Allergen>): boolean =>
  FROM_AN_ANIMAL.test(name) ||
  HONEY.test(name) ||
  (PREPARED.test(name) && !SAID_TO_BE_OF_PLANTS.test(name)) ||
  OF_ANIMALS.some((allergen) => allergens.has(allergen));

/** The diets that are claimed for a food by what it is, never more. */
const CLAIMED = ['vegetarian', 'vegan', 'mediterranean'] as const satisfies readonly DietType[];

export interface Classified {
  allergens: Allergen[];
  /** Those of `CLAIMED` that are established. */
  diets: (typeof CLAIMED)[number][];
}

/**
 * `description` and `sourceCategory` are the food's `description` and
 * `foodCategory` as the source gives them.
 */
export function classify(description: string, sourceCategory: string): Classified {
  const name = description.toLowerCase().trim();
  const glutenFree = /gluten[- ]+free/.test(name);
  const found = new Set<Allergen>(madeWith(name));
  for (const allergen of Object.keys(RULES) as Allergen[]) {
    const { has, not } = RULES[allergen];
    if (has.test(not ? name.replace(not, ' ').trim() : name)) found.add(allergen);
  }
  // A name that says so wins over a stem ("Bread, gluten-free").
  if (glutenFree) found.delete('gluten');

  // Whole categories that consist of an allergen, whatever the row is called.
  if (sourceCategory === 'Dairy and Egg Products' && !found.has('eggs')) found.add('dairy');
  if (sourceCategory === 'Baked Products' && !glutenFree) found.add('gluten');
  if (sourceCategory === 'Nut and Seed Products' && name.startsWith('nuts, ')) found.add('nuts');
  if (sourceCategory === 'Finfish and Shellfish Products' && !found.has('shellfish'))
    found.add('fish');

  const plantRow =
    PLANT_CATEGORIES.has(sourceCategory) || (PLANT_BY_NAME[sourceCategory]?.test(name) ?? false);
  const plant = plantRow && !noPlantAlone(name, found);
  const killedFor = FROM_AN_ANIMAL.test(name) || found.has('fish') || found.has('shellfish');

  const diets: Classified['diets'] = [];
  if (plant) diets.push('vegetarian', 'vegan');
  // Milk, eggs and honey on their own: nothing was killed for them.
  else if (sourceCategory === 'Dairy and Egg Products' && !killedFor) diets.push('vegetarian');
  else if (name === 'honey') diets.push('vegetarian');

  // Whole plant foods, fish and seafood, and olive oil.
  if (
    (plant && PLANT_CATEGORIES.has(sourceCategory)) ||
    sourceCategory === 'Finfish and Shellfish Products' ||
    name.startsWith('oil, olive')
  ) {
    diets.push('mediterranean');
  }
  return { allergens: [...found].sort(), diets };
}

/** What a product may hold whose name says nothing of it: all but fish and shellfish, which a name does give away. */
const UNSAID = Allergen.options.filter(
  (allergen) => allergen !== 'fish' && allergen !== 'shellfish',
);

/** What an import writes of a food that is decided by its name. */
interface OfItsName {
  allergens: Allergen[];
  dietCompatibility: DietType[];
}

/**
 * The allergens and the diets an import gave a food, as its name is read today. An import knows the rules of its day: a
 * food it brought before is flagged with what its name gives away since, and is a plant no more where the name says
 * otherwise, with no other import. Nothing an import flagged is taken back, and no diet is added. A product under a
 * brand, which an import takes no more, may hold whatever its name leaves unsaid, and suits no diet for certain.
 */
export function asNamedToday(food: OfItsName, description: string): OfItsName {
  const branded = isBranded(description);
  const allergens = new Set([
    ...food.allergens,
    ...classify(description, '').allergens,
    ...(branded ? UNSAID : []),
  ]);
  const unclaimed =
    branded ||
    (food.dietCompatibility.includes('vegan') &&
      noPlantAlone(description.toLowerCase().trim(), allergens));
  return {
    allergens: [...allergens],
    dietCompatibility: unclaimed
      ? food.dietCompatibility.filter((diet) => !CLAIMED.some((claimed) => claimed === diet))
      : food.dietCompatibility,
  };
}
