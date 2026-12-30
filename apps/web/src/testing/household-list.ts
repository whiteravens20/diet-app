// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { HouseholdList, HouseholdListItem } from '@diet-app/shared';

const NEEDS = (profileId: string, profile: string, totalQuantity: number) => ({
  profileId,
  profile,
  totalQuantity,
});

/** The two profiles the list is of. */
export const ADAM = { id: '6f1c2b1e-7a52-4a3a-9d0e-0a1b2c3d4e5f', name: 'Adam' };
export const EWA = { id: '7a2d3c4b-8e1f-4a5b-9c0d-1e2f3a4b5c6d', name: 'Ewa' };

/** A row nobody bought anything of yet: chicken by weight, half of it for each of the two. */
export const aRow = (over: Partial<HouseholdListItem> = {}): HouseholdListItem => ({
  id: '55555555-5555-4555-8555-555555555555',
  ingredientId: '88888888-8888-4888-8888-888888888888',
  name: 'Chicken breast',
  category: 'meat',
  totalQuantity: 300,
  unit: 'g',
  displayUnit: 'g',
  gramsPerPiece: null,
  alreadyHaveQuantity: 0,
  toBuyQuantity: 300,
  purchasedQuantity: null,
  boughtLooseOn: null,
  byWeight: false,
  frozenKept: 0,
  pantries: [],
  pantryBestBefore: null,
  pastInPantry: false,
  estimatedCalories: 360,
  packs: null,
  buyLater: [],
  checked: false,
  shares: [NEEDS(ADAM.id, ADAM.name, 150), NEEDS(EWA.id, EWA.name, 150)],
  ...over,
});

const partOf = (profile: typeof ADAM, listId: string, planId: string) => ({
  listId,
  planId,
  profileId: profile.id,
  profile: profile.name,
  fromDate: '2026-01-06',
  toDate: '2026-01-07',
  stale: false,
});

/** The household list of both for two days, with `items` under one aisle. */
export const aHouseholdList = (
  items: HouseholdListItem[] = [aRow()],
  over: Partial<HouseholdList> = {},
): HouseholdList => ({
  id: '44444444-4444-4444-8444-444444444444',
  fromDate: '2026-01-06',
  toDate: '2026-01-07',
  parts: [
    partOf(ADAM, '66666666-6666-4666-8666-666666666666', '11111111-1111-4111-8111-111111111111'),
    partOf(EWA, '77777777-7777-4777-8777-777777777777', '22222222-2222-4222-8222-222222222222'),
  ],
  groups: [{ category: 'meat', estimatedCalories: 360, items }],
  totalEstimatedCalories: 360,
  stale: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});
