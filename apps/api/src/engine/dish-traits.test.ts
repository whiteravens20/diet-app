// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  proposeTraits,
  starchKindOf,
  traitsAfterSwap,
  traitsOf,
  type TraitsIngredient,
  type TraitsLine,
} from './dish-traits.js';

const food = (slug: string, category: string, caloriesPer100: number): TraitsIngredient => ({
  slug,
  name: slug.replaceAll('-', ' '),
  category,
  caloriesPer100,
  canonicalUnit: 'g',
  gramsPerPiece: null,
  density: null,
});

const OATS = food('rolled-oats', 'grains', 379);
const BREAD = food('whole-grain-bread', 'grains', 247);
const BUCKWHEAT = food('buckwheat-groats', 'grains', 346);
const FLOUR = food('flour-bread-white-enriched-unbleached', 'grains', 363);
const RICE_VINEGAR = food('rice-vinegar', 'pantry', 18);
const OAT_MILK = food('oat-milk-unsweetened-plain-refrigerated', 'beverages', 48);
const EGG = food('large-egg', 'dairy', 143);
const FETA = food('feta-cheese', 'dairy', 264);
const TOMATO = food('tomato', 'vegetables', 18);
const AVOCADO = food('avocado', 'fruits', 160);
const STRAWBERRIES = food('strawberries', 'fruits', 32);
const BLUEBERRIES = food('blueberries', 'fruits', 57);
const BANANA = food('banana', 'fruits', 89);
const HONEY = food('honey', 'pantry', 304);
const MILK = food('whole-milk', 'dairy', 61);
const PORK = food('pork-tenderloin', 'meat', 143);
const CHICKPEAS = food('chickpeas', 'legumes', 139);
const CUCUMBER = food('cucumber', 'vegetables', 15);
const PUMPKIN = food('pumpkin', 'vegetables', 26);
const TUNA = food('canned-tuna', 'fish', 86);
const CURD = food('curd-cheese', 'dairy', 132);
const ZUCCHINI = food('zucchini', 'vegetables', 17);
const YOGURT = food('greek-yogurt', 'dairy', 59);
const DILL = food('dill', 'spices', 43);
const PEPITAS = food('seeds-pumpkin-seeds-pepitas-raw', 'nuts_seeds', 574);
const MARINARA = food('sauce-pasta-spaghetti-marinara-ready-to-serve', 'pantry', 51);
const ONION_RINGS = food(
  'onion-rings-breaded-par-fried-frozen-prepared-heated-in-oven',
  'vegetables',
  276,
);
const OAT_COOKIES = food('cookies-oatmeal-soft-with-raisins', 'grains', 443);
const COCONUT_FLOUR = food('flour-coconut', 'nuts_seeds', 443);
const PITA = food('pita-bread-white', 'grains', 275);
const ALMONDS = food('almonds', 'nuts_seeds', 579);
const CINNAMON = food('cinnamon', 'spices', 247);
const BACON = food('bacon', 'meat', 417);
const ONION = food('onion', 'vegetables', 40);
const SALT = food('salt', 'spices', 0);
const GINGER = food('ginger', 'spices', 80);
const COCOA = food('cocoa-powder', 'pantry', 228);

const line = (ingredient: TraitsIngredient, quantity: number): TraitsLine => ({
  quantity,
  unit: 'g',
  ingredient,
});

describe('the traits a dish is proposed', () => {
  it('a porridge of oats with fruit and honey is sweet, a porridge, on groats', () => {
    expect(
      proposeTraits(
        ['Overnight oats with blueberries', 'Owsianka nocna z borówkami'],
        [line(OATS, 60), line(MILK, 180), line(BLUEBERRIES, 80), line(HONEY, 10)],
      ),
    ).toEqual({ taste: 'sweet', form: 'porridge_dessert', starchBase: 'groats' });
  });

  it('eggs on toast are a savoury sandwich on bread', () => {
    expect(
      proposeTraits(
        ['Scrambled eggs on whole-grain toast', 'Jajecznica na pełnoziarnistym toście'],
        [line(EGG, 120), line(BREAD, 70)],
      ),
    ).toEqual({ taste: 'savoury', form: 'sandwich', starchBase: 'bread' });
  });

  it('a toast or a salad served with the dish leaves it a plate', () => {
    expect(
      proposeTraits(
        [
          'Shakshuka with feta and whole-grain toast',
          'Szakszuka z fetą i grzanką z chleba pełnoziarnistego',
        ],
        [line(EGG, 120), line(TOMATO, 200), line(FETA, 30), line(BREAD, 60)],
      ),
    ).toEqual({ taste: 'savoury', form: 'plate', starchBase: 'bread' });
    expect(
      proposeTraits(
        [
          'Chickpea patties with tomato and cucumber salad',
          'Kotlety z ciecierzycy z sałatką z pomidora i ogórka',
        ],
        [line(CHICKPEAS, 150), line(TOMATO, 100), line(CUCUMBER, 100)],
      ).form,
    ).toBe('plate');
  });

  it('fruit beside an egg or an avocado is savoury', () => {
    expect(
      proposeTraits(
        [
          'Soft-boiled eggs with avocado and strawberries',
          'Jajka na miękko z awokado i truskawkami',
        ],
        [line(EGG, 120), line(AVOCADO, 70), line(STRAWBERRIES, 80)],
      ),
    ).toEqual({ taste: 'savoury', form: 'plate', starchBase: 'none' });
  });

  it('a starch is the base from a tenth of the energy, and a spoon of flour is not', () => {
    // 40 g of buckwheat (138 kcal) in about 1,060 kcal: 13 %.
    expect(
      proposeTraits(
        ['Pork tenderloin with buckwheat'],
        [line(PORK, 600), line(BUCKWHEAT, 40), line(ZUCCHINI, 400)],
      ).starchBase,
    ).toBe('groats');
    // 10 g of flour (36 kcal) in about 950 kcal: 4 %.
    expect(
      proposeTraits(['Pork stew'], [line(PORK, 600), line(FLOUR, 10), line(ZUCCHINI, 300)])
        .starchBase,
    ).toBe('none');
  });

  it('names its forms by Polish titles too', () => {
    expect(proposeTraits(['Zupa krem z dyni'], [line(PUMPKIN, 500)]).form).toBe('soup');
    expect(
      proposeTraits(['Sałatka z tuńczykiem'], [line(TUNA, 120), line(CUCUMBER, 100)]).form,
    ).toBe('salad');
    expect(proposeTraits(['Kanapki z twarogiem'], [line(BREAD, 70), line(CURD, 100)]).form).toBe(
      'sandwich',
    );
    expect(proposeTraits(['Grzanki z awokado'], [line(BREAD, 70), line(AVOCADO, 70)]).form).toBe(
      'sandwich',
    );
  });

  it('a vinegar or a milk named after a grain is no starch', () => {
    expect(
      proposeTraits(
        ['Cucumber with dressing'],
        [line(CUCUMBER, 300), line(RICE_VINEGAR, 30), line(OAT_MILK, 100)],
      ).starchBase,
    ).toBe('none');
  });

  it('nor are seeds, a sauce, a breaded vegetable, a cookie or a flour of nuts, whatever their names hold', () => {
    for (const named of [PEPITAS, MARINARA, ONION_RINGS, OAT_COOKIES, COCONUT_FLOUR]) {
      expect(
        proposeTraits(['Pork with a side'], [line(PORK, 300), line(named, 150)]).starchBase,
        named.slug!,
      ).toBe('none');
    }
    expect(proposeTraits(['Pork in a pita'], [line(PORK, 200), line(PITA, 80)]).starchBase).toBe(
      'bread',
    );
  });

  it('nor is a food whose name holds one inside another word: a goat, a coating, a sweetbread, a breadfruit', () => {
    for (const [slug, category] of [
      ['cheese-goat-soft-type', 'dairy'],
      ['candies-milk-chocolate-coated-raisins', 'pantry'],
      ['veal-variety-meats-and-by-products-sweetbread-raw', 'meat'],
      ['seeds-breadfruit-seeds-roasted', 'nuts_seeds'],
    ] as const)
      expect(starchKindOf(food(slug, category, 300)), slug).toBe('none');
    // The words themselves still say it, wherever in a name they stand.
    expect(starchKindOf(food('cereals-oats-instant-fortified-plain-dry', 'grains', 362))).toBe(
      'groats',
    );
    expect(starchKindOf(food('focaccia-italian-flatbread-plain', 'grains', 249))).toBe('bread');
  });

  it('a sweet dish stays sweet beside what is only named after something savoury', () => {
    for (const [slug, category] of [
      ['cornstarch', 'grains'],
      ['syrups-corn-light', 'pantry'],
      ['oil-olive-extra-virgin', 'fats_oils'],
      ['oil-avocado', 'fats_oils'],
      ['olive-oil', 'fats_oils'],
      ['sapodilla-raw', 'fruits'],
      ['pie-crust-cookie-type-graham-cracker-ready-crust', 'grains'],
    ] as const)
      expect(
        taste('Pudding', line(MILK, 250), line(HONEY, 15), line(food(slug, category, 300), 20)),
        slug,
      ).toBe('sweet');
    for (const [slug, category] of [
      ['corn-sweet-yellow-raw', 'vegetables'],
      ['tomatoes-sun-dried-packed-in-oil-drained', 'vegetables'],
      ['mayonnaise-reduced-fat-with-olive-oil', 'fats_oils'],
      ['dill-weed-fresh', 'spices'],
      ['miso', 'legumes'],
    ] as const)
      expect(
        taste('Pudding', line(MILK, 250), line(HONEY, 15), line(food(slug, category, 80), 60)),
        slug,
      ).toBe('savoury');
  });

  it('sweet pancakes are a dessert, savoury ones a plate', () => {
    expect(
      proposeTraits(
        ['Placki owsiane z bananem i borówkami'],
        [line(OATS, 60), line(BANANA, 120), line(BLUEBERRIES, 50)],
      ),
    ).toEqual({ taste: 'sweet', form: 'porridge_dessert', starchBase: 'groats' });
    expect(
      proposeTraits(['Placuszki z cukinii'], [line(ZUCCHINI, 300), line(EGG, 60), line(FLOUR, 40)])
        .form,
    ).toBe('plate');
  });

  const taste = (title: string, ...lines: TraitsLine[]) => proposeTraits([title], lines).taste;

  it('an egg says nothing by itself: sweet with fruit or cinnamon, savoury with onion or bacon', () => {
    expect(
      taste('Almond and cinnamon pancakes', line(EGG, 110), line(ALMONDS, 20), line(CINNAMON, 2)),
    ).toBe('sweet');
    expect(
      taste('Pieczony twaróg z truskawkami', line(EGG, 55), line(CURD, 100), line(HONEY, 10)),
    ).toBe('sweet');
    expect(taste('Sweet omelette', line(EGG, 110), line(STRAWBERRIES, 80))).toBe('sweet');
    expect(taste('Omelette', line(EGG, 110), line(MILK, 20))).toBe('savoury');
    expect(taste('Pancakes', line(EGG, 55), line(HONEY, 10), line(ONION, 60))).toBe('savoury');
    expect(taste('Pancakes', line(EGG, 55), line(HONEY, 10), line(BACON, 40))).toBe('savoury');
  });

  it('eggs a title names as cooked for themselves are savoury beside fruit, in either language', () => {
    for (const title of [
      'Boiled eggs with strawberries',
      'Scrambled eggs with banana',
      'Jajka na miękko z truskawkami',
      'Jajecznica z borówkami',
      'Jajko sadzone z bananem',
    ]) {
      expect(taste(title, line(EGG, 110), line(STRAWBERRIES, 80)), title).toBe('savoury');
    }
    // A title about eggs in another dish is not one of them.
    expect(taste('Egg pancakes with strawberries', line(EGG, 110), line(STRAWBERRIES, 80))).toBe(
      'sweet',
    );
  });

  it('a pinch of salt or some ginger leaves a sweet dish sweet, and makes none of a savoury one', () => {
    expect(taste('Oats', line(OATS, 50), line(BANANA, 100), line(SALT, 1))).toBe('sweet');
    expect(taste('Oats', line(OATS, 50), line(HONEY, 10), line(GINGER, 3))).toBe('sweet');
    expect(taste('Oats', line(OATS, 50), line(SALT, 1), line(GINGER, 3))).toBe('savoury');
  });

  it('every fruit and vegetable of the catalogue says what it makes of a dish, but for the few named here', () => {
    const rows = JSON.parse(
      readFileSync(join(__dirname, '../../../../data/ingredients.json'), 'utf8'),
    ) as { slug: string; category: string; caloriesPer100: number }[];
    const silent = (category: string) =>
      rows
        .filter((row) => row.category === category)
        .filter((row) => {
          const given = line(food(row.slug, category, row.caloriesPer100), 100);
          return (
            taste('A dish', given) === 'savoury' &&
            taste('A dish', given, line(HONEY, 10)) === 'sweet'
          );
        })
        .map((row) => row.slug);

    expect(silent('fruits')).toEqual(['lemon', 'lime', 'lemon-juice', 'lime-juice']);
    // In a cake or a dessert as well as in a stew.
    expect(silent('vegetables')).toEqual([
      'potato',
      'carrot',
      'sweet-potato',
      'fresh-mint',
      'jalapeno',
      'rhubarb',
    ]);
  });

  it('an avocado is savoury but in a mousse of cocoa', () => {
    expect(taste('Mus kakaowy', line(AVOCADO, 100), line(COCOA, 10), line(BANANA, 80))).toBe(
      'sweet',
    );
    expect(taste('Avocado with strawberries', line(AVOCADO, 100), line(STRAWBERRIES, 80))).toBe(
      'savoury',
    );
  });

  it('a savoury dish whose title names a dessert is a plate, a porridge stays a porridge', () => {
    expect(
      proposeTraits(
        ['Jogurt z ogórkiem i koperkiem'],
        [line(YOGURT, 200), line(CUCUMBER, 150), line(DILL, 5)],
      ),
    ).toEqual({
      taste: 'savoury',
      form: 'plate',
      starchBase: 'none',
    });
    expect(proposeTraits(['Savoury oatmeal with egg'], [line(OATS, 60), line(EGG, 55)]).form).toBe(
      'porridge_dessert',
    );
  });
});

describe("a recipe's traits as read", () => {
  const proposed = { taste: 'savoury', form: 'plate', starchBase: 'rice' } as const;

  it('are those set on it, nothing proposed', () => {
    const propose = vi.fn(() => proposed);
    expect(
      traitsOf({ taste: 'sweet', form: 'porridge_dessert', starchBase: 'none' }, propose),
    ).toEqual({
      taste: 'sweet',
      form: 'porridge_dessert',
      starchBase: 'none',
    });
    expect(propose).not.toHaveBeenCalled();
  });

  it('take each one not set, or no longer known, from the proposal', () => {
    expect(traitsOf({ taste: null, form: 'soup', starchBase: null }, () => proposed)).toEqual({
      taste: 'savoury',
      form: 'soup',
      starchBase: 'rice',
    });
    expect(traitsOf({ taste: 'bitter', form: 'soup', starchBase: 'none' }, () => proposed)).toEqual(
      {
        taste: 'savoury',
        form: 'soup',
        starchBase: 'none',
      },
    );
  });
});

describe('the traits of a dish one ingredient of which gave place to another', () => {
  const PORRIDGE = { taste: 'sweet', form: 'porridge_dessert', starchBase: 'groats' } as const;
  const TITLE = ['Oats with blueberries'];
  const swap = (from: TraitsIngredient, to: TraitsIngredient) =>
    traitsAfterSwap(
      PORRIDGE,
      TITLE,
      [line(OATS, 60), line(MILK, 180), line(BLUEBERRIES, 80)].map((one) =>
        one.ingredient === from ? line(to, one.quantity) : one,
      ),
      from,
      to,
    );

  it('are those it had: a sweet dish stays sweet, whatever its lines alone would say', () => {
    expect(swap(BLUEBERRIES, BANANA)).toEqual(PORRIDGE);
    // Almonds are neither sweet nor savoury: read anew, oats with milk and almonds would be savoury.
    expect(swap(BLUEBERRIES, ALMONDS)).toEqual(PORRIDGE);
  });

  it('turn savoury where something savoury came in', () => {
    expect(swap(BLUEBERRIES, TOMATO)).toEqual({ ...PORRIDGE, taste: 'savoury' });
    expect(swap(MILK, BACON)).toEqual({ ...PORRIDGE, taste: 'savoury' });
    // An egg is not: it binds the oats.
    expect(swap(MILK, EGG)).toEqual(PORRIDGE);
  });

  it('take the starch that came in place of the one that left', () => {
    expect(swap(OATS, BREAD)).toEqual({ ...PORRIDGE, starchBase: 'bread' });
  });

  it('keep the form set on it, which its title does not say', () => {
    const plate = { taste: 'savoury', form: 'plate', starchBase: 'none' } as const;
    expect(
      traitsAfterSwap(plate, ['Zupa krem z dyni'], [line(ZUCCHINI, 500)], PUMPKIN, ZUCCHINI),
    ).toEqual(plate);
  });
});
