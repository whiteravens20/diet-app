// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Allergen, DietType } from '@diet-app/shared';
import { describe, expect, it } from 'vitest';
import { asNamedToday, classify } from './classify.js';

/** Real records of the source, cut down to what the importer reads. */
const foods = JSON.parse(readFileSync(join(__dirname, 'fixtures/fdc-foods.json'), 'utf8')) as {
  description: string;
  foodCategory: string;
}[];
const of = (description: string) => {
  const food = foods.find((f) => f.description === description);
  if (!food) throw new Error(`not in the fixture: ${description}`);
  return classify(food.description, food.foodCategory);
};

const PLANT = ['vegetarian', 'vegan', 'mediterranean'];

describe('what an imported food is taken to contain', () => {
  it.each([
    ['Nuts, almonds, whole, raw', ['nuts']],
    ['Nuts, walnuts, English, halves, raw', ['nuts']],
    ['Nuts, pecans, halves, raw', ['nuts']],
    ['Nuts, hazelnuts or filberts, raw', ['nuts']],
    ['Nuts, pine nuts, raw', ['nuts']],
    ['Nuts, brazilnuts, raw', ['nuts']],
    ['Flour, chestnut', ['nuts']],
    ['Buttermilk, low fat', ['dairy']],
    ['Cheese, cheddar', ['dairy']],
    ['Butter, stick, salted', ['dairy']],
    ['Yogurt, Greek, plain, nonfat', ['dairy']],
    ['Egg, whole, raw, frozen, pasteurized', ['eggs']],
    ['Eggs, Grade A, Large, egg whole', ['eggs']],
    ['Mayonnaise, Regular', ['eggs', 'mustard']],
    ['Cookies, oatmeal, soft, with raisins', ['dairy', 'eggs', 'gluten']],
    ['Flour, 00', ['gluten']],
    ['Flour, pastry, unenriched, unbleached', ['gluten']],
    ['Einkorn, grain, dry, raw', ['gluten']],
    ['Khorasan, grain, dry, raw', ['gluten']],
    ['Oats, whole grain, rolled, old fashioned', ['gluten']],
    ['Pasta, dry, enriched, spaghetti', ['gluten']],
    ['Bread, white, commercial', ['gluten']],
    [
      'Onion rings, breaded, par fried, frozen, prepared, heated in oven',
      ['dairy', 'eggs', 'gluten'],
    ],
    ['Fish, salmon, Atlantic, farm raised, raw', ['fish']],
    ['Anchovies, canned in olive oil, with salt, drained', ['fish']],
    ['Fish oil, cod liver', ['fish']],
    ['Crustaceans, shrimp, farm raised, raw', ['shellfish']],
    ['Squid (calamari), frozen, tubes only', ['shellfish']],
    ['Peanuts, raw', ['peanuts']],
    ['Oil, peanut', ['peanuts']],
    ['Flour, soy, full-fat', ['soy']],
    ['Edamame, frozen, prepared', ['soy']],
    ['Hummus, commercial', ['sesame']],
    ['Celery, raw', ['celery']],
    ['Celeriac, raw', ['celery']],
    ['Soup, chicken broth, canned, condensed', ['celery']],
    ['Soup, vegetarian vegetable, canned, condensed', ['celery', 'gluten']],
    ['Vegetable juice cocktail, canned', ['celery']],
    ['Ketchup, restaurant', ['celery']],
    ['Mustard, prepared, yellow', ['mustard']],
    ['Mustard greens, raw', ['mustard']],
    ['Dressing, Ranch', ['dairy', 'eggs', 'mustard']],
    ['Salad dressing, caesar dressing, regular', ['dairy', 'eggs', 'fish', 'mustard']],
    ['Salad dressing, coleslaw', ['eggs', 'mustard']],
    ['Sauce, tartar, ready-to-serve', ['eggs', 'mustard']],
    ['Pickles, cucumber, dill or kosher dill', ['mustard']],
    ['Spices, curry powder', ['celery', 'mustard']],
    // The source measured cholesterol in it: there is cheese in the sauce.
    ['Sauce, pasta, spaghetti/marinara, ready-to-serve', ['dairy']],
  ])('finds the allergen in "%s"', (description, allergens) => {
    expect(of(description).allergens).toEqual(allergens);
  });

  it.each([
    // the stem of an allergen is in the name, the allergen is not in the food
    ['Almond butter, creamy', ['nuts']],
    ['Almond milk, unsweetened, plain, shelf stable', ['nuts']],
    ['Oat milk, unsweetened, plain, refrigerated', ['gluten']],
    ['Peanut butter, creamy', ['peanuts']],
    ['Sesame butter, creamy', ['sesame']],
    ['Soy milk, unsweetened, plain, shelf stable', ['soy']],
    ['Eggplant, raw', []],
    ['Squash, winter, butternut, raw', []],
    ['Mushroom, king oyster', []],
    ['Buckwheat, whole grain', []],
    ['Flour, buckwheat', []],
    ['Flour, rice, white, unenriched', []],
    ['Sorghum flour, white, pearled, unenriched, dry, raw', []],
    ['Squash, spaghetti, peeled, seeded, raw', []],
    // for its category alone
    ['Leavening agents, cream of tartar', ['gluten']],
  ])('is not misled by the name of "%s"', (description, allergens) => {
    expect(of(description).allergens).toEqual(allergens);
  });

  it('takes a whole category for what it consists of when the name does not say', () => {
    // A corn tortilla among baked goods: flagged, because nothing in the name rules wheat out.
    expect(of('Tortilla, corn, shelf stable').allergens).toEqual(['gluten']);
    expect(classify('Bread, gluten-free, white', 'Baked Products').allergens).not.toContain(
      'gluten',
    );
  });

  it.each([
    ['Macaroni, vegetable, enriched, dry', 'Cereal Grains and Pasta', ['gluten']],
    ['Spaghetti, spinach, dry', 'Cereal Grains and Pasta', ['gluten']],
    ['Cereals, farina, unenriched, dry', 'Breakfast Cereals', ['gluten']],
    ['Yeast extract spread', 'Vegetables and Vegetable Products', ['celery', 'gluten']],
    ['Snacks, potato chips, made from dried potatoes, reduced fat', 'Snacks', ['gluten']],
    ['Snacks, granola bars, hard, plain', 'Snacks', ['dairy', 'gluten', 'nuts']],
    ['Gravy, turkey, dry', 'Soups, Sauces, and Gravies', ['celery', 'dairy', 'gluten']],
    ['Cheese sauce, prepared from recipe', 'Dairy and Egg Products', ['dairy', 'gluten']],
    ['Tomatoes, red, ripe, cooked, stewed', 'Vegetables and Vegetable Products', ['gluten']],
    [
      'Chicken, broilers or fryers, breast, meat and skin, cooked, fried, flour',
      'Poultry Products',
      ['gluten'],
    ],
    [
      'Mollusks, squid, mixed species, cooked, fried',
      'Finfish and Shellfish Products',
      ['gluten', 'shellfish'],
    ],
    [
      'Chicken, broilers or fryers, breast, meat and skin, cooked, fried, batter',
      'Poultry Products',
      ['dairy', 'eggs', 'gluten'],
    ],
    [
      'Fish, fish sticks, frozen, prepared',
      'Finfish and Shellfish Products',
      ['dairy', 'eggs', 'fish', 'gluten'],
    ],
    ['Chicken patty, frozen, cooked', 'Poultry Products', ['dairy', 'eggs', 'gluten']],
    [
      'Soup, chicken noodle, canned, condensed',
      'Soups, Sauces, and Gravies',
      ['celery', 'eggs', 'gluten'],
    ],
    [
      'Soup, ramen noodle, beef flavor, dry',
      'Soups, Sauces, and Gravies',
      ['celery', 'eggs', 'gluten', 'soy'],
    ],
    [
      'Soup, hot and sour, Chinese restaurant',
      'Soups, Sauces, and Gravies',
      ['celery', 'eggs', 'gluten', 'sesame', 'soy'],
    ],
    [
      'Soup, oyster stew, canned, condensed',
      'Soups, Sauces, and Gravies',
      ['celery', 'dairy', 'gluten', 'shellfish'],
    ],
    [
      'Meatballs, frozen, Italian style',
      'Sausages and Luncheon Meats',
      ['dairy', 'eggs', 'gluten'],
    ],
    [
      'Fish, gefiltefish, commercial, sweet recipe',
      'Finfish and Shellfish Products',
      ['eggs', 'fish', 'gluten'],
    ],
    ['Falafel, home-prepared', 'Legumes and Legume Products', ['gluten', 'sesame']],
    ['Waffles, plain, prepared from recipe', 'Baked Products', ['dairy', 'eggs', 'gluten']],
    ['Pancakes, gluten-free, frozen, ready-to-heat', 'Baked Products', ['dairy', 'eggs']],
    [
      'Bread, gluten-free, white, made with tapioca starch and brown rice flour',
      'Baked Products',
      ['eggs'],
    ],
    ['Pasta, fresh-refrigerated, plain, cooked', 'Cereal Grains and Pasta', ['eggs', 'gluten']],
    ['Garlic bread, frozen', 'Baked Products', ['dairy', 'gluten']],
    ['Crackers, rusk toast', 'Baked Products', ['dairy', 'eggs', 'gluten']],
    [
      'Potatoes, scalloped, dry mix, unprepared',
      'Vegetables and Vegetable Products',
      ['dairy', 'gluten'],
    ],
    ['Puddings, chocolate, ready-to-eat', 'Sweets', ['dairy']],
    ['Sauce, pesto, ready-to-serve, shelf stable', 'Soups, Sauces, and Gravies', ['dairy', 'nuts']],
    ['Eggnog', 'Dairy and Egg Products', ['dairy', 'eggs']],
    ['Ice creams, vanilla', 'Sweets', ['dairy', 'eggs']],
    ['Candies, caramels', 'Sweets', ['dairy']],
    ['Candies, divinity, prepared-from-recipe', 'Sweets', ['dairy', 'eggs']],
    ['Candies, halavah, plain', 'Sweets', ['sesame']],
    ['Chocolate, dark, 45- 59% cacao solids', 'Sweets', ['dairy', 'soy']],
    ['Beverages, Cocoa mix, powder', 'Beverages', ['dairy']],
    [
      'Beverages, Dairy drink mix, chocolate, reduced calorie, with low-calorie sweeteners, powder',
      'Beverages',
      ['dairy'],
    ],
    [
      'Beverages, Meal supplement drink, canned, peanut flavor',
      'Beverages',
      ['dairy', 'peanuts', 'soy'],
    ],
    ['Beverages, Horchata, as served in restaurant', 'Beverages', ['dairy', 'nuts']],
    // The source says what it cooked it from: potatoes, egg, mayonnaise, celery, pickle relish and dry mustard.
    [
      'Potato salad, home-prepared',
      'Vegetables and Vegetable Products',
      ['celery', 'eggs', 'mustard'],
    ],
    ['Fish, tuna salad', 'Finfish and Shellfish Products', ['celery', 'eggs', 'fish', 'mustard']],
    ['Ham salad spread', 'Sausages and Luncheon Meats', ['celery', 'eggs', 'mustard']],
    [
      'Sandwich spread, meatless',
      'Legumes and Legume Products',
      ['dairy', 'eggs', 'gluten', 'mustard', 'soy'],
    ],
    ['Salad dressing, honey mustard, regular', 'Fats and Oils', ['eggs', 'mustard']],
    [
      'Salad dressing, italian dressing, commercial, regular',
      'Fats and Oils',
      ['dairy', 'eggs', 'mustard'],
    ],
    ['Sauce, teriyaki, ready-to-serve', 'Soups, Sauces, and Gravies', ['gluten', 'soy']],
    ['Sauce, hoisin, ready-to-serve', 'Soups, Sauces, and Gravies', ['gluten', 'sesame', 'soy']],
    ['Sauce, worcestershire', 'Soups, Sauces, and Gravies', ['fish', 'gluten']],
    ['Wasabi', 'Soups, Sauces, and Gravies', ['mustard']],
    ['Chicken, meatless', 'Legumes and Legume Products', ['dairy', 'eggs', 'gluten', 'soy']],
    ['Fish, surimi', 'Finfish and Shellfish Products', ['eggs', 'fish', 'gluten']],
    ['Cabbage, kimchi', 'Vegetables and Vegetable Products', ['fish', 'shellfish']],
    ['Snacks, trail mix, regular', 'Snacks', ['nuts', 'peanuts']],
    ['Mortadella, beef, pork', 'Sausages and Luncheon Meats', ['nuts']],
    // "Roasted in cottonseed, peanut, soybean, or sunflower oil", as the source says of the pecans.
    ['Nuts, pecans, oil roasted, with salt added', 'Nut and Seed Products', ['nuts', 'peanuts']],
    // No peanuts among them, and an oil that may be theirs.
    [
      'Nuts, mixed nuts, oil roasted, without peanuts, with salt added',
      'Nut and Seed Products',
      ['nuts', 'peanuts'],
    ],
    ['Nuts, pecans, dry roasted, with salt added', 'Nut and Seed Products', ['nuts']],
    ['Okara', 'Legumes and Legume Products', ['soy']],
  ])('takes "%s" to hold what such a food is made with', (description, category, allergens) => {
    expect(classify(description, category).allergens).toEqual(allergens);
  });

  it.each([
    // what the name rules out itself
    ['Pasta, homemade, made without egg, cooked', 'Cereal Grains and Pasta', ['gluten']],
    ['Snacks, Pretzels, gluten- free made with cornstarch and potato flour', 'Snacks', []],
    ['Snacks, popcorn, caramel-coated, without peanuts', 'Snacks', ['dairy']],
    [
      'Veal, leg (top round), separable lean only, cooked, pan-fried, not breaded',
      'Lamb, Veal, and Game Products',
      [],
    ],
    // a stem of another word
    ['Rice noodles, dry', 'Cereal Grains and Pasta', []],
    ['Breadfruit, raw', 'Fruits and Fruit Juices', []],
    ['Beef, New Zealand, imported, sweetbread, raw', 'Beef Products', []],
    ["Custard-apple, (bullock's-heart), raw", 'Fruits and Fruit Juices', []],
    ['Tamarinds, raw', 'Fruits and Fruit Juices', []],
    [
      'Pickles, cucumber, sweet (includes bread and butter pickles)',
      'Vegetables and Vegetable Products',
      ['mustard'],
    ],
    ['Syrups, table blends, pancake', 'Sweets', []],
    // a use the fat is put to, not what is in it
    [
      'Shortening cake mix, soybean (hydrogenated) and cottonseed (hydrogenated)',
      'Fats and Oils',
      ['soy'],
    ],
    // the ones of their kind that are made without it
    ['Soup, beef broth or bouillon, powder, dry', 'Soups, Sauces, and Gravies', ['celery']],
    ['Egg, whole, cooked, fried', 'Dairy and Egg Products', ['eggs']],
    ['Salad dressing, home recipe, vinegar and oil', 'Fats and Oils', ['mustard']],
    ['Candies, hard', 'Sweets', []],
    ['Baking chocolate, unsweetened, squares', 'Sweets', []],
    // cold cuts, whose makers fill and season them each in their own way
    ['Frankfurter, beef, heated', 'Sausages and Luncheon Meats', []],
  ])('does not take "%s" for what it is not', (description, category, allergens) => {
    expect(classify(description, category).allergens).toEqual(allergens);
  });
});

describe('a food an import brought before, as its name is read today', () => {
  const PLANT_ROW = ['balanced', ...PLANT] as DietType[];
  const today = (
    description: string,
    allergens: Allergen[] = [],
    dietCompatibility: DietType[] = ['balanced'],
  ) => asNamedToday({ allergens, dietCompatibility }, description);

  it('gets the allergens its name gives away, and none it was given is taken back', () => {
    expect(today('Celery, raw').allergens).toEqual(['celery']);
    expect(today('Macaroni, vegetable, enriched, dry').allergens).toEqual(['gluten']);
    expect(today('Mayonnaise, Regular', ['eggs']).allergens).toEqual(['eggs', 'mustard']);
    expect(today('Tortilla, corn, shelf stable', ['gluten']).allergens).toEqual(['gluten']);
  });

  it('loses what was claimed for it as a plant where its name says it is not one alone', () => {
    const suits = (description: string) => today(description, [], PLANT_ROW).dietCompatibility;

    expect(suits('Macaroni, vegetable, enriched, dry')).toEqual(PLANT_ROW);
    expect(suits('Potatoes, scalloped, dry mix, unprepared')).toEqual(['balanced']);
    expect(suits('Cabbage, kimchi')).toEqual(['balanced']);
    expect(suits('Potatoes, hash brown, home-prepared')).toEqual(['balanced']);
    expect(suits('Chili with beans, canned')).toEqual(['balanced']);
  });

  it('is given no diet, and keeps those it was never given as a plant', () => {
    expect(today('Celery, raw').dietCompatibility).toEqual(['balanced']);
    expect(
      today('Fish, fish sticks, frozen, prepared', ['fish'], ['balanced', 'mediterranean'])
        .dietCompatibility,
    ).toEqual(['balanced', 'mediterranean']);
    expect(
      today('Egg, whole, cooked, fried', ['eggs'], ['balanced', 'vegetarian']).dietCompatibility,
    ).toEqual(['balanced', 'vegetarian']);
  });

  it('may hold whatever its name leaves unsaid where the name is a brand, and suits no diet for certain', () => {
    expect(
      today('Cereals ready-to-eat, KASHI GOLEAN', [], ['balanced', 'vegetarian', 'high_protein']),
    ).toEqual({
      allergens: expect.arrayContaining([
        'gluten',
        'dairy',
        'eggs',
        'nuts',
        'peanuts',
        'soy',
        'sesame',
        'celery',
        'mustard',
      ]),
      dietCompatibility: ['balanced', 'high_protein'],
    });
    // A name does give these two away.
    const { allergens } = today('Candies, MARS SNACKFOOD US, SNICKERS Bar');
    expect(allergens).not.toContain('fish');
    expect(allergens).not.toContain('shellfish');
  });
});

describe('which diets an imported food is known to suit', () => {
  it.each([
    'Lentils, dry',
    'Broccoli, raw',
    'Rice, white, long grain, unenriched, raw',
    'Chia seeds, dry, raw',
    'Nuts, almonds, whole, raw',
    'Apples, honeycrisp, with skin, raw',
    'Melons, honeydew, raw',
    'Beans, baked, canned, vegetarian',
    'Refried beans, canned, vegetarian',
    'Oil, olive, extra virgin',
  ])('takes "%s" for a plant, and for Mediterranean', (description) => {
    expect(of(description).diets).toEqual(PLANT);
  });

  it.each([
    'Oil, coconut',
    'Oil, peanut',
    'Sugars, granulated',
    'Almond milk, unsweetened, plain, shelf stable',
  ])('takes "%s" for a plant by its name, and claims no more', (description) => {
    expect(of(description).diets).toEqual(['vegetarian', 'vegan']);
  });

  it.each([
    'Buttermilk, low fat',
    'Cheese, cheddar',
    'Egg, whole, raw, frozen, pasteurized',
    'Honey',
  ])('takes "%s" for vegetarian and not for vegan', (description) => {
    expect(of(description).diets).toEqual(['vegetarian']);
  });

  it.each([
    'Lard',
    'Fat, beef tallow',
    'Fish oil, cod liver',
    'Soup, chicken broth, canned, condensed',
    'Chicken, breast, boneless, skinless, raw',
    'Ham, honey, smoked, cooked',
    'Baked beans, Original, canned, with pork',
    // processed, or made with things the name does not list
    'Cookies, oatmeal, soft, with raisins',
    'Bread, white, commercial',
    'Mayonnaise, Regular',
    'Sauce, pasta, spaghetti/marinara, ready-to-serve',
    'Refried beans, canned (pinto)',
    'Onion rings, breaded, par fried, frozen, prepared, heated in oven',
  ])('claims nothing for "%s"', (description) => {
    expect(of(description).diets).toEqual([]);
  });

  it.each([
    ['Beans, baked, canned, with franks', 'Legumes and Legume Products'],
    ['Chili with beans, canned', 'Legumes and Legume Products'],
    ['Falafel, home-prepared', 'Legumes and Legume Products'],
    ['Potatoes, scalloped, dry mix, unprepared', 'Vegetables and Vegetable Products'],
    ['Cabbage, kimchi', 'Vegetables and Vegetable Products'],
    ['Syrups, chocolate, fudge-type', 'Sweets'],
  ])('claims nothing for "%s", of a category of plants', (description, category) => {
    expect(classify(description, category).diets).toEqual([]);
  });

  it('takes fish and seafood for Mediterranean and nothing else', () => {
    expect(of('Fish, salmon, Atlantic, farm raised, raw').diets).toEqual(['mediterranean']);
    expect(of('Crustaceans, shrimp, farm raised, raw').diets).toEqual(['mediterranean']);
  });
});
