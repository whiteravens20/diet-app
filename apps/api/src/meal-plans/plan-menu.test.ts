// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { cookingsOf, planPacks, thawDays, type MenuMeal, type PackedLine } from './plan-menu.js';

/** The days of a plan of `n` days, from a Monday. */
const days = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => `2026-01-${String(5 + i).padStart(2, '0')}`);

const chicken: PackedLine['ingredient'] = {
  name: 'Chicken breast',
  translations: [{ locale: 'pl', name: 'Pierś z kurczaka' }],
  canonicalUnit: 'g',
  gramsPerPiece: null,
  density: null,
  packSize: 500,
  perishable: true,
  keepDays: 2,
  category: 'meat',
};
const milk: PackedLine['ingredient'] = {
  name: 'Milk',
  canonicalUnit: 'ml',
  gramsPerPiece: null,
  density: 1.03,
  packSize: 1000,
  perishable: true,
  keepDays: 7,
  category: 'dairy',
};
const rice: PackedLine['ingredient'] = {
  name: 'Rice',
  canonicalUnit: 'g',
  gramsPerPiece: null,
  density: null,
  packSize: 1000,
  perishable: false,
  keepDays: null,
  category: 'grains',
};
const tomato: PackedLine['ingredient'] = {
  name: 'Tomato',
  canonicalUnit: 'g',
  gramsPerPiece: 120,
  density: null,
  packSize: null,
  perishable: false,
  keepDays: null,
  category: 'vegetables',
};
const egg: PackedLine['ingredient'] = {
  name: 'Egg',
  canonicalUnit: 'g',
  gramsPerPiece: 55,
  density: null,
  packSize: 550,
  perishable: true,
  keepDays: 28,
  category: 'dairy',
};
const line = (
  ingredientId: string,
  ingredient: PackedLine['ingredient'],
  quantity: number,
  unit: PackedLine['unit'] = ingredient.canonicalUnit,
): PackedLine => ({ ingredientId, quantity, unit, ingredient });

describe('what a menu comes to in packs that do not keep', () => {
  it('adds up what the meals take of each, scaled to the meal, and counts whole packs against it', () => {
    const packs = planPacks(
      [
        // A recipe for two that takes 340 g of chicken, planned as one serving and as one and a half.
        { day: 0, factor: 0.5, lines: [line('chicken', chicken, 340), line('rice', rice, 160)] },
        {
          day: 0,
          factor: 0.75,
          lines: [line('chicken', chicken, 340), line('tomato', tomato, 2, 'piece')],
        },
        { day: 0, factor: 1, lines: [line('milk', milk, 250)] },
      ],
      days(1),
      'en',
    );

    // 425 g of chicken from one pack of 500, 250 ml of milk from a litre: the rice keeps and the tomatoes are loose.
    expect(packs.bought).toBe(1500);
    expect(packs.used).toBe(675);
    expect(packs.open).toEqual([
      {
        ingredientId: 'milk',
        name: 'Milk',
        unit: 'ml',
        packSize: 1000,
        packs: 1,
        left: 750,
        wasted: true,
        // Opened on the menu's day, kept a week; what is given to the pantry is read from the plan.
        date: '2026-01-05',
        until: '2026-01-11',
        forThePantry: true,
        inPantry: false,
      },
      {
        ingredientId: 'chicken',
        name: 'Chicken breast',
        unit: 'g',
        packSize: 500,
        packs: 1,
        left: 75,
        wasted: false,
        date: '2026-01-05',
        until: '2026-01-06',
        forThePantry: true,
        inPantry: false,
      },
    ]);
  });

  it('names an ingredient in the language it is asked in', () => {
    expect(
      planPacks([{ day: 0, factor: 1, lines: [line('chicken', chicken, 200)] }], days(1), 'pl')
        .open[0]!.name,
    ).toBe('Pierś z kurczaka');
  });

  it('counts a line in pieces by what a piece weighs', () => {
    // Three eggs of a carton of ten.
    const packs = planPacks(
      [{ day: 0, factor: 1, lines: [line('egg', egg, 3, 'piece')] }],
      days(1),
      'en',
    );

    expect(packs).toMatchObject({ bought: 550, used: 165 });
    expect(packs.open[0]).toMatchObject({ left: 385, wasted: true });
  });

  it("leaves out a line whose unit cannot be brought to the ingredient's own", () => {
    // Chicken has no weight of a piece to count three pieces by.
    expect(
      planPacks(
        [{ day: 0, factor: 1, lines: [line('chicken', chicken, 3, 'piece')] }],
        days(1),
        'en',
      ),
    ).toEqual({
      bought: 0,
      used: 0,
      open: [],
      frozen: [],
      fromFreezer: [],
      staysFrozen: [],
      thaw: [],
    });
  });

  it('says what is left to the gram, and takes a pack that is left a fraction of one for finished', () => {
    // A third of 500 g three times over is 500 g, but for the noise of the division; 100.4 g are 100 g.
    const packs = planPacks(
      [
        {
          day: 0,
          factor: 1 / 3,
          lines: [
            line('chicken', chicken, 500),
            line('chicken', chicken, 500),
            line('chicken', chicken, 499.2),
          ],
        },
        { day: 0, factor: 1, lines: [line('milk', milk, 899.6)] },
      ],
      days(1),
      'en',
    );

    expect(packs.open).toEqual([
      {
        ingredientId: 'milk',
        name: 'Milk',
        unit: 'ml',
        packSize: 1000,
        packs: 1,
        left: 100,
        wasted: false,
        date: '2026-01-05',
        until: '2026-01-11',
        forThePantry: true,
        inPantry: false,
      },
    ]);
  });

  it('says what a pack leaves is enough for the pantry from a spoonful of it, a twentieth', () => {
    const packs = planPacks(
      [
        { day: 0, factor: 1, lines: [line('milk', milk, 950)] },
        { day: 0, factor: 1, lines: [line('chicken', chicken, 475)] },
      ],
      days(1),
      'en',
    );

    // 50 ml of a litre is a spoonful; 25 g of 500 g is one too, and the line of what is left says both.
    expect(packs.open.map((pack) => [pack.ingredientId, pack.left, pack.forThePantry])).toEqual([
      ['chicken', 25, true],
      ['milk', 50, true],
    ]);
    const less = planPacks(
      [{ day: 0, factor: 1, lines: [line('milk', milk, 951)] }],
      days(1),
      'en',
    );
    expect(less.open.map((pack) => [pack.left, pack.forThePantry])).toEqual([[49, false]]);
  });

  it('keeps a pack opened on the last days of the calendar no further than the calendar goes', () => {
    const packs = planPacks(
      [{ day: 0, factor: 1, lines: [line('milk', milk, 250)] }],
      ['2100-12-30', '2100-12-31'],
      'en',
    );

    expect(packs.open).toMatchObject([{ date: '2100-12-30', until: '2100-12-31' }]);
  });

  it('counts day by day: chicken of the first day and of the fourth takes two packs, the first thrown away', () => {
    // Chicken keeps two days once opened: what Monday leaves is gone by Thursday.
    const packs = planPacks(
      [
        { day: 0, factor: 1, lines: [line('chicken', chicken, 200)] },
        { day: 3, factor: 1, lines: [line('chicken', chicken, 200)] },
      ],
      days(4),
      'en',
    );

    expect(packs).toMatchObject({ bought: 1000, used: 400 });
    expect(packs.open.map((pack) => pack.left)).toEqual([300, 300]);
  });

  it('eats from one pack on the days it keeps', () => {
    const packs = planPacks(
      [
        { day: 0, factor: 1, lines: [line('chicken', chicken, 250)] },
        { day: 1, factor: 1, lines: [line('chicken', chicken, 250)] },
      ],
      days(2),
      'en',
    );

    expect(packs).toEqual({
      bought: 500,
      used: 500,
      open: [],
      frozen: [],
      fromFreezer: [],
      staysFrozen: [],
      thaw: [],
    });
  });

  it('counts by the kind of food where the database has no keep days yet: meat keeps two', () => {
    const unknown = { ...chicken, keepDays: null };
    const packs = planPacks(
      [
        { day: 0, factor: 1, lines: [line('chicken', unknown, 250)] },
        { day: 2, factor: 1, lines: [line('chicken', unknown, 250)] },
      ],
      days(3),
      'en',
    );

    expect(packs.bought).toBe(1000);
  });

  it('leaves out a meal on a day the menu does not have', () => {
    expect(
      planPacks([{ day: 5, factor: 1, lines: [line('chicken', chicken, 200)] }], days(2), 'en'),
    ).toEqual({
      bought: 0,
      used: 0,
      open: [],
      frozen: [],
      fromFreezer: [],
      staysFrozen: [],
      thaw: [],
    });
  });

  it('is nothing for a menu without such a pack', () => {
    expect(
      planPacks(
        [{ day: 0, factor: 1, lines: [line('rice', rice, 80), line('tomato', tomato, 240)] }],
        days(1),
        'en',
      ),
    ).toEqual({
      bought: 0,
      used: 0,
      open: [],
      frozen: [],
      fromFreezer: [],
      staysFrozen: [],
      thaw: [],
    });
    expect(planPacks([], days(1), 'en')).toEqual({
      bought: 0,
      used: 0,
      open: [],
      frozen: [],
      fromFreezer: [],
      staysFrozen: [],
      thaw: [],
    });
  });
});

describe('what a leftover makes of cooking ahead', () => {
  const on = (date: string) => new Date(`${date}T00:00:00Z`);
  const day = (date: string, ...meals: (Partial<MenuMeal> & { id: string })[]) => ({
    date: on(date),
    meals: meals.map((meal): MenuMeal => ({
      mealType: 'dinner',
      recipeId: null,
      leftoverFromDate: null,
      leftoverFromMealType: null,
      ...meal,
    })),
  });
  const leftover = (id: string, mealType: string, from: string) => ({
    id,
    mealType,
    recipeId: 'stew',
    leftoverFromDate: on(from),
    leftoverFromMealType: 'dinner',
  });

  it('cooks nothing for a leftover, which was cooked with the meal it was left of', () => {
    const { marks, cookings } = cookingsOf([
      day('2026-01-06', { id: 'tuesday', recipeId: 'stew' }),
      day('2026-01-07', leftover('lunch', 'lunch', '2026-01-06'), {
        id: 'wednesday',
        recipeId: 'stew',
      }),
    ]);

    expect(Object.fromEntries(marks)).toEqual({
      tuesday: 'cook',
      lunch: null,
      wednesday: 'cooked',
    });
    expect(cookings.map((places) => places.map((place) => [place.meal.id, place.stand]))).toEqual([
      [
        ['tuesday', false],
        ['wednesday', false],
      ],
    ]);
  });

  it('stands, done, where the meal it was left of was, once that meal left its day, so what was cooked there stays cooked', () => {
    const { marks, cookings } = cookingsOf([
      day('2026-01-06', { id: 'breakfast', mealType: 'breakfast', recipeId: 'oats' }),
      day('2026-01-07', leftover('lunch', 'lunch', '2026-01-06'), {
        id: 'wednesday',
        recipeId: 'stew',
      }),
    ]);

    expect(Object.fromEntries(marks)).toEqual({
      breakfast: null,
      lunch: null,
      wednesday: 'cooked',
    });
    expect(
      cookings.map((places) => places.map((place) => [place.day, place.meal.id, place.stand])),
    ).toEqual([
      [
        [0, 'lunch', true],
        [1, 'wednesday', false],
      ],
    ]);
  });

  it('stands for nothing where a meal of the dish holds that place, nor where the place is of no day of the plan', () => {
    const held = cookingsOf([
      day('2026-01-06', { id: 'tuesday', recipeId: 'stew' }),
      day('2026-01-07', leftover('lunch', 'lunch', '2026-01-06'), {
        id: 'wednesday',
        recipeId: 'stew',
      }),
    ]);
    expect(held.cookings.flat().filter((place) => place.stand)).toEqual([]);

    const outside = cookingsOf([
      day('2026-01-07', leftover('lunch', 'lunch', '2026-01-06'), {
        id: 'wednesday',
        recipeId: 'stew',
      }),
    ]);
    expect(outside.cookings).toEqual([]);
    expect(outside.marks.get('wednesday')).toBeNull();
  });
});

describe('the packs of a plan that wastes nothing', () => {
  const freezes = (ingredient: { category?: string | null }): boolean =>
    ingredient.category === 'meat' || ingredient.category === 'fish';
  const meal = (day: number, mealId: string, rank: number, grams: number) => ({
    day,
    mealId,
    rank,
    factor: 1,
    lines: [line('chicken', chicken, grams), line('rice', rice, 80)],
  });
  const ids = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

  it('say what goes in the freezer with the meal that opens its pack, what a later meal takes of it and what is left', () => {
    // 500 g packs that keep two days: Monday's breakfast, the first meal of the day, opens one, its lunch takes from
    // it too, and Friday's dinner takes 100 g of what was frozen.
    const packs = planPacks(
      [meal(0, ids(2), 2, 100), meal(0, ids(1), 0, 100), meal(4, ids(3), 4, 100)],
      days(7),
      'en',
      freezes,
    );

    expect(packs.open).toEqual([]);
    expect(packs.frozen).toEqual([
      {
        ingredientId: 'chicken',
        name: 'Chicken breast',
        unit: 'g',
        date: '2026-01-05',
        mealId: ids(1),
        amount: 300,
        thawed: [{ date: '2026-01-09', mealId: ids(3), amount: 100 }],
        left: 200,
        // What to freeze it in: the most the plan eats of it on a day and the next, Monday's 200 g.
        portion: 200,
        loose: false,
        // Whoever reads the plan says whether the pantry was given it.
        inPantry: false,
      },
    ]);
  });

  it('freeze nothing in a plan that does not waste nothing: what is left is left', () => {
    const packs = planPacks([meal(0, ids(1), 0, 200)], days(7), 'en');

    expect(packs.frozen).toEqual([]);
    expect(packs.open).toMatchObject([{ ingredientId: 'chicken', left: 300 }]);
  });
});

describe('what was bought by weight for a plan', () => {
  const meal = (day: number, mealId: string, grams: number) => ({
    day,
    mealId,
    rank: 2,
    factor: 1,
    lines: [line('chicken', chicken, grams), line('rice', rice, 80)],
  });
  const ids = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  /** 1 kg of chicken bought on Monday by weight, for the list of Monday to Thursday. */
  const kilo = {
    ingredientId: 'chicken',
    quantity: 1000,
    unit: 'g' as const,
    boughtOn: '2026-01-05',
    fromDate: '2026-01-05',
    toDate: '2026-01-08',
  };

  it('is eaten fresh for two days from its purchase, then frozen that day in portions and the rest for later, whatever the plan wastes', () => {
    // Chicken on Monday, Wednesday and Thursday, in a plan made as usual.
    const packs = planPacks(
      [meal(0, ids(1), 150), meal(2, ids(2), 150), meal(3, ids(3), 300)],
      days(7),
      'en',
      undefined,
      null,
      [],
      [kilo],
    );

    expect(packs.open).toEqual([]);
    expect(packs.frozen).toEqual([
      {
        ingredientId: 'chicken',
        name: 'Chicken breast',
        unit: 'g',
        date: '2026-01-05',
        mealId: ids(1),
        amount: 850,
        thawed: [
          { date: '2026-01-07', mealId: ids(2), amount: 150 },
          { date: '2026-01-08', mealId: ids(3), amount: 300 },
        ],
        left: 400,
        portion: 450,
        loose: true,
        inPantry: false,
      },
    ]);
    // What was bought is bought, and the plan eats 600 g of it: rice comes in packs that keep.
    expect(packs.bought).toBe(1000);
    expect(packs.used).toBe(600);
  });

  it('leaves to packs what it does not cover, and the days out of its list', () => {
    const packs = planPacks(
      [meal(0, ids(1), 150), meal(5, ids(2), 150)],
      days(7),
      'en',
      undefined,
      null,
      [],
      [{ ...kilo, quantity: 100 }],
    );

    // Monday lacks 50 g, Saturday is not of the list: each opens a pack.
    expect(packs.frozen).toEqual([]);
    expect(packs.open.map((pack) => [pack.date, pack.left])).toEqual([
      ['2026-01-05', 450],
      ['2026-01-10', 350],
    ]);
  });

  it('counts the freezer that was there when the plan was made first, before what was bought', () => {
    const packs = planPacks(
      [meal(0, ids(1), 150), meal(1, ids(2), 150)],
      days(7),
      'en',
      undefined,
      {
        from: '2026-01-05',
        stock: new Map([['chicken', [{ amount: 300, parcel: 1, bestBefore: null }]]]),
      },
      [],
      [{ ...kilo, quantity: 200 }],
    );

    // The package eats Monday and Tuesday whole: all 200 g bought are left, for later.
    expect(packs.fromFreezer).toMatchObject([{ amount: 300, eaten: 300 }]);
    expect(packs.frozen).toMatchObject([{ loose: true, amount: 200, thawed: [], left: 200 }]);
  });

  it('adds up what was bought on one day, for the days of every list it was bought on', () => {
    const packs = planPacks(
      [meal(0, ids(1), 100), meal(5, ids(2), 300)],
      days(7),
      'en',
      undefined,
      null,
      [],
      [
        { ...kilo, quantity: 200, toDate: '2026-01-06' },
        { ...kilo, quantity: 300, fromDate: '2026-01-07', toDate: '2026-01-11' },
      ],
    );

    expect(packs.frozen).toMatchObject([
      {
        loose: true,
        date: '2026-01-05',
        amount: 400,
        thawed: [{ date: '2026-01-10', amount: 300 }],
        left: 100,
      },
    ]);
  });
});

describe('what the pantry held in the freezer when a plan was made', () => {
  const meal = (day: number, mealId: string, rank: number, grams: number) => ({
    day,
    mealId,
    rank,
    factor: 1,
    lines: [line('chicken', chicken, grams)],
  });
  const ids = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const package_ = (amount: number, parcel = 0) => ({ amount, parcel, bestBefore: null });
  const freezer = (from: string, grams: number) => ({
    from,
    stock: new Map([['chicken', [package_(grams)]]]),
  });

  it('eats a package taken out already on its day and the next alone, and says it with that day when the menu changed', () => {
    // Taken out for Tuesday, whose chicken was swapped away; Wednesday and Friday eat chicken.
    const menu = [meal(2, ids(1), 2, 150), meal(4, ids(2), 2, 150)];
    const pinned = {
      from: '2026-01-05',
      stock: new Map([['chicken', [{ ...package_(286, 7), pinned: '2026-01-06' }]]]),
    };
    expect(planPacks(menu, days(5), 'en', undefined, pinned).fromFreezer).toMatchObject([
      { date: '2026-01-06', amount: 286, eaten: 150, parcel: 7 },
    ]);
    // Not taken out yet, the same package moves to Wednesday, the first day that eats the food.
    const free = { from: '2026-01-05', stock: new Map([['chicken', [package_(286, 7)]]]) };
    expect(planPacks(menu, days(5), 'en', undefined, free).fromFreezer).toMatchObject([
      { date: '2026-01-07', parcel: 7 },
    ]);
  });

  it('takes out a package the plan keeps from its own first day, and one past the plan not at all', () => {
    // Taken after a change on Monday: from Tuesday on, so Monday's 150 g come from a pack and Tuesday's from it.
    const later = {
      from: '2026-01-05',
      stock: new Map([['chicken', [{ ...package_(150, 3), from: '2026-01-06' }]]]),
    };
    const packs = planPacks(
      [meal(0, ids(1), 2, 150), meal(1, ids(2), 2, 150)],
      days(3),
      'en',
      undefined,
      later,
    );
    expect(packs.fromFreezer).toMatchObject([{ date: '2026-01-06', amount: 150, eaten: 150 }]);
    const past = {
      from: '2026-01-05',
      stock: new Map([['chicken', [{ ...package_(150, 3), from: '2026-02-01' }]]]),
    };
    expect(
      planPacks([meal(0, ids(1), 2, 150)], days(3), 'en', undefined, past).fromFreezer,
    ).toEqual([]);
  });

  it('says what a package it leaves frozen would be eaten of from tomorrow on, where a day from then takes the food', () => {
    const left = (today: string) =>
      planPacks(
        [meal(0, ids(1), 2, 413), meal(2, ids(2), 2, 314)],
        days(7),
        'en',
        undefined,
        null,
        [
          {
            rows: [
              {
                ingredientId: 'chicken',
                quantity: 340,
                unit: 'g',
                parcel: 2,
                frozenAt: new Date('2026-01-01'),
              },
            ],
            taken: new Map(),
            madeAt: new Date('2026-01-02'),
            today,
          },
        ],
      ).staysFrozen;
    // On Monday the 413 g of the day are too late to come out for: the days from Tuesday on eat 314 g at the most.
    expect(left('2026-01-05')).toMatchObject([{ amount: 340, why: 'whole', mostInTwoDays: 314 }]);
    // Before the plan, every day counts; after its days that take the food, the plan's days say it.
    expect(left('2026-01-04')).toMatchObject([{ mostInTwoDays: 413 }]);
    expect(left('2026-01-08')).toMatchObject([{ mostInTwoDays: 413 }]);
  });

  it('is thawed whole for the first meal that takes it, and eaten while it keeps, before a pack is bought', () => {
    // 286 g frozen: Monday's 150 g; thawed, chicken keeps two days, and Wednesday's 150 g open a pack.
    const packs = planPacks(
      [meal(0, ids(1), 2, 150), meal(2, ids(2), 4, 150)],
      days(7),
      'en',
      undefined,
      freezer('2026-01-05', 286),
    );

    expect(packs.fromFreezer).toEqual([
      {
        ingredientId: 'chicken',
        name: 'Chicken breast',
        unit: 'g',
        date: '2026-01-05',
        mealId: ids(1),
        amount: 286,
        eaten: 150,
        // The report's package: its number, and no owner where the reader names none.
        parcel: 0,
        profileId: null,
      },
    ]);
    expect(packs.bought).toBe(500);
    expect(packs.used).toBe(150);
    expect(packs.open).toMatchObject([{ ingredientId: 'chicken', left: 350 }]);
  });

  it('eats a portion over the days it keeps thawed, and buys nothing while it lasts', () => {
    const packs = planPacks(
      [meal(0, ids(1), 2, 150), meal(1, ids(2), 2, 120)],
      days(7),
      'en',
      undefined,
      freezer('2026-01-05', 286),
    );

    expect(packs.fromFreezer[0]).toMatchObject({ date: '2026-01-05', amount: 286, eaten: 270 });
    expect(packs.bought).toBe(0);
  });

  it('is thawed for no meal before the day the plan was made, and for none of what the menu does not take', () => {
    const packs = planPacks(
      [meal(0, ids(1), 2, 150), meal(2, ids(2), 2, 150)],
      days(7),
      'en',
      undefined,
      {
        from: '2026-01-06',
        stock: new Map([
          ['chicken', [package_(286)]],
          ['salmon', [package_(200)]],
        ]),
      },
    );

    expect(packs.fromFreezer).toEqual([
      expect.objectContaining({
        ingredientId: 'chicken',
        date: '2026-01-07',
        mealId: ids(2),
        eaten: 150,
      }),
    ]);
    expect(packs.bought).toBe(500);
  });

  it('comes before the freezer of a plan that wastes nothing, whose own rests are counted on what is left to eat', () => {
    // The 286 g come out for Thursday, whose 300 g eat them whole; Monday's 150 g open a pack, whose 350 g are
    // frozen, and Thursday takes from them the 14 g it still needs.
    const packs = planPacks(
      [meal(0, ids(1), 2, 150), meal(3, ids(2), 2, 300)],
      days(7),
      'en',
      (ingredient) => ingredient.category === 'meat',
      freezer('2026-01-05', 286),
    );

    expect(packs.fromFreezer).toMatchObject([{ date: '2026-01-08', amount: 286, eaten: 286 }]);
    expect(packs.frozen).toMatchObject([
      {
        date: '2026-01-05',
        mealId: ids(1),
        amount: 350,
        thawed: [{ date: '2026-01-08', amount: 14 }],
        left: 336,
      },
    ]);
    expect(packs.open).toEqual([]);
  });

  it('thaws its packages one after another, each for the meal whose day and the next eat it whole', () => {
    // Two packages of 200 g: Monday and Tuesday eat the first, Thursday and Friday the second; nothing is bought.
    const packs = planPacks(
      [
        meal(0, ids(1), 2, 150),
        meal(1, ids(2), 2, 50),
        meal(3, ids(3), 2, 150),
        meal(4, ids(4), 2, 50),
      ],
      days(7),
      'en',
      undefined,
      { from: '2026-01-05', stock: new Map([['chicken', [package_(200, 3), package_(200, 5)]]]) },
    );

    expect(packs.fromFreezer).toMatchObject([
      { date: '2026-01-05', mealId: ids(1), amount: 200, eaten: 200 },
      { date: '2026-01-08', mealId: ids(3), amount: 200, eaten: 200 },
    ]);
    expect(packs.bought).toBe(0);
  });

  it('is none where the pantry held nothing in the freezer', () => {
    expect(planPacks([meal(0, ids(1), 2, 150)], days(7), 'en').fromFreezer).toEqual([]);
    expect(
      planPacks([meal(0, ids(1), 2, 150)], days(7), 'en', undefined, null).fromFreezer,
    ).toEqual([]);
  });
});

describe('what each day takes out of the freezer, food by food', () => {
  const ids = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const meal = (day: number, mealId: string, rank: number, grams: number) => ({
    day,
    mealId,
    rank,
    factor: 1,
    lines: [line('chicken', chicken, grams)],
  });

  it('says four packages with the meals that eat them and the rest for the next day, a meal taking first the packages it eats whole', () => {
    // The live Saturday of 2026-12-12: 150 g at breakfast, 325 g at lunch, and Sunday's breakfast eats the rest.
    const sat = '2026-12-12';
    const sun = '2026-12-13';
    const stock = (amount: number, parcel: number) => ({
      ingredientId: 'chicken',
      name: 'Pierś z indyka',
      unit: 'g' as const,
      date: sat,
      mealId: ids(1),
      amount,
      eaten: amount,
      parcel,
      profileId: ids(9),
    });
    const said = thawDays(
      [meal(0, ids(1), 0, 150), meal(0, ids(2), 2, 325), meal(1, ids(3), 0, 150)],
      [sat, sun],
      {
        fromFreezer: [stock(210, 1), stock(200, 2), stock(50, 3), stock(165, 4)],
        frozen: [],
      },
    );
    expect(said).toEqual([
      {
        date: sat,
        foods: [
          {
            ingredientId: 'chicken',
            name: 'Pierś z indyka',
            unit: 'g',
            amount: 625,
            mealIds: [ids(1), ids(2)],
            later: { amount: 150, date: sun, mealId: ids(3) },
            left: 0,
            parcels: [
              { parcel: 1, profileId: ids(9), amount: 210, mealId: ids(2), date: sat },
              { parcel: 2, profileId: ids(9), amount: 200, mealId: ids(2), date: sat },
              { parcel: 3, profileId: ids(9), amount: 50, mealId: ids(1), date: sat },
              { parcel: 4, profileId: ids(9), amount: 165, mealId: ids(1), date: sat },
            ],
          },
        ],
      },
    ]);
  });

  it('says what neither day eats of a package dated soon, and leaves out a food counted in pieces', () => {
    const said = thawDays([meal(0, ids(1), 2, 100)], ['2026-01-05', '2026-01-06'], {
      fromFreezer: [
        {
          ingredientId: 'chicken',
          name: 'Chicken breast',
          unit: 'g',
          date: '2026-01-05',
          mealId: ids(1),
          amount: 300,
          eaten: 100,
          parcel: 2,
          profileId: ids(9),
        },
        {
          ingredientId: 'egg',
          name: 'Egg',
          unit: 'piece',
          date: '2026-01-05',
          mealId: ids(1),
          amount: 6,
          eaten: 6,
          parcel: 3,
          profileId: ids(9),
        },
      ],
      frozen: [],
    });
    expect(said).toEqual([
      {
        date: '2026-01-05',
        foods: [
          expect.objectContaining({ amount: 300, later: null, left: 200, mealIds: [ids(1)] }),
        ],
      },
    ]);
  });
});
