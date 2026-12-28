// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable } from '@nestjs/common';
import { MEAL_SLOTS_BY_COUNT } from '@diet-app/shared';
import { AccountEmail } from '../auth/account-email.js';
import { SessionsService } from '../auth/sessions.service.js';
import { labelLimitsOf } from '../common/label-limits.js';
import { isoDate } from '../meal-plans/plan-days.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UsersService } from './users.service.js';

/** How the file names what it is: a client that reads it back knows by this what to expect in it. */
export const ACCOUNT_EXPORT_FORMAT = 'diet-app/account/1';

/** How many rows of a table are read at a time, and how many plans. */
const PAGE = 200;
const PLANS_AT_A_TIME = 20;

/** The meals of a day in the order they are eaten; of two of one time of day, as they came. */
const EATEN_IN_ORDER: readonly string[] = MEAL_SLOTS_BY_COUNT[5]!;
const inEatingOrder = <T extends { mealType: string }>(meals: readonly T[]): T[] => {
  const place = (meal: T) => {
    const at = EATEN_IN_ORDER.indexOf(meal.mealType);
    return at === -1 ? EATEN_IN_ORDER.length : at;
  };
  return [...meals].sort((a, b) => place(a) - place(b));
};

/** A day of the calendar as the API writes days, or nothing. */
const day = (date: Date | null): string | null => (date ? isoDate(date) : null);

/**
 * Everything an account holds, written out as one JSON document: the account
 * as it sees itself, its profiles with what they prefer, and what was logged,
 * eaten, kept, marked, planned and listed for them.
 *
 * Nothing that proves who somebody is leaves with it: no password, no token,
 * no secret of a second factor, no key to a provider (only that there is
 * one). An address is the account's own, in clear.
 *
 * An account may hold any number of plans and weights, so the document is
 * written piece by piece: a table is read a page at a time and each row goes
 * out as it is read. The last thing in it is `"complete": true`, which a file
 * that was cut short does not have.
 */
@Injectable()
export class AccountExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly sessions: SessionsService,
    private readonly emails: AccountEmail,
  ) {}

  /** The pieces of the document, in the order they are written. */
  async *pieces(userId: string, now: Date = new Date()): AsyncGenerator<string> {
    const account = await this.users.getMe(userId);
    const [user, secondFactor, move, providers, profiles] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { createdAt: true, operatorAiApprovedAt: true },
      }),
      this.prisma.secondFactor.findUnique({ where: { userId }, select: { createdAt: true } }),
      this.prisma.emailChangeToken.findFirst({
        where: { userId, usedAt: null, expiresAt: { gt: now } },
        orderBy: { createdAt: 'desc' },
        select: { newEmailEncrypted: true, createdAt: true, expiresAt: true },
      }),
      this.prisma.aiProviderConfig.findMany({ where: { userId }, orderBy: { provider: 'asc' } }),
      this.prisma.profile.findMany({
        where: { userId },
        include: { preferences: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const profileIds = profiles.map((profile) => profile.id);
    const ofTheAccount = { profileId: { in: profileIds } };

    yield `{${field('format', ACCOUNT_EXPORT_FORMAT)},${field('exportedAt', now.toISOString())}`;
    yield `,${field('account', {
      email: account.email,
      // The address the account asked to move to and has not confirmed yet; the link that confirms it is not in the file.
      emailChange: move && {
        email: this.emails.openPending(move.newEmailEncrypted, userId),
        askedAt: move.createdAt.toISOString(),
        until: move.expiresAt.toISOString(),
      },
      displayName: account.displayName,
      emailVerified: account.emailVerified,
      locale: account.locale,
      theme: account.theme,
      palette: account.palette,
      aiMode: account.aiMode,
      weightUnit: account.weightUnit,
      // The zone the account's clients last sent, whose hours its reminders keep.
      timeZone: account.timeZone,
      createdAt: user.createdAt.toISOString(),
      // Whether sign-in takes a second step, and since when. Its secret and its recovery codes stay where they are.
      secondFactorSince: secondFactor?.createdAt.toISOString() ?? null,
      // When the operator approved the account for its AI provider, where it did.
      operatorAiApprovedAt: user.operatorAiApprovedAt?.toISOString() ?? null,
    })}`;
    yield `,${field('sessions', await this.sessions.list(userId))}`;
    yield `,${field(
      'aiProviders',
      providers.map((config) => ({
        provider: config.provider,
        model: config.model,
        baseUrl: config.baseUrl,
        // Which of OpenRouter's endpoints may serve its requests; the others have no such choice.
        dataPolicy: config.provider === 'openrouter' ? config.dataPolicy : null,
        enabled: config.enabled,
        // The key is the account's to keep to itself: the file says that there is one.
        hasKey: config.encryptedKey !== null,
        createdAt: config.createdAt.toISOString(),
        updatedAt: config.updatedAt.toISOString(),
      })),
    )}`;
    yield `,${field(
      'profiles',
      profiles.map(
        ({
          preferences,
          userId: _owner,
          inventoryBiasStreak: _streak,
          lastWeightReminderAt: _reminded,
          ...profile
        }) => ({
          ...profile,
          targetWeightBy: profile.targetWeightBy ? isoDate(profile.targetWeightBy) : null,
          createdAt: profile.createdAt.toISOString(),
          updatedAt: profile.updatedAt.toISOString(),
          preferences: preferences
            ? {
                favoriteIngredientIds: preferences.favoriteIngredientIds,
                excludedIngredientIds: preferences.excludedIngredientIds,
                dislikedIngredientIds: preferences.dislikedIngredientIds,
                allergens: preferences.allergens,
                preferredCuisines: preferences.preferredCuisines,
                maxConsecutiveDaysSameMeal: preferences.maxConsecutiveDaysSameMeal,
                maxTimesPerWeekSameMeal: preferences.maxTimesPerWeekSameMeal,
                maxMealsPerDaySameKind: preferences.maxMealsPerDaySameKind,
                maxMealsPerWeekSameKind: preferences.maxMealsPerWeekSameKind,
                kindLimits: preferences.kindLimits,
                inventoryBiasResetEvery: preferences.inventoryBiasResetEvery,
                labelLimits: labelLimitsOf(preferences),
                meatlessBreakfasts: preferences.meatlessBreakfasts,
                sweetBreakfasts: preferences.sweetBreakfasts,
              }
            : null,
        }),
      ),
    )}`;

    yield* list(
      'weights',
      (page) => this.prisma.weightEntry.findMany({ where: ofTheAccount, ...page }),
      (entry) => ({
        profileId: entry.profileId,
        kg: entry.kg,
        recordedAt: entry.recordedAt.toISOString(),
      }),
    );

    // What a profile aimed at from a day on: the target its days gone with no plan are judged by.
    yield* list(
      'targets',
      (page) => this.prisma.profileTarget.findMany({ where: ofTheAccount, ...page }),
      (row) => ({
        profileId: row.profileId,
        from: isoDate(row.from),
        target: row.target,
      }),
    );

    // What a day of a plan removed since aimed at: the target that day is judged by.
    yield* list(
      'dayTargets',
      (page) => this.prisma.dayTarget.findMany({ where: ofTheAccount, ...page }),
      (row) => ({
        profileId: row.profileId,
        date: isoDate(row.date),
        target: row.target,
      }),
    );

    // A day's own setting where no plan held it ("Ustawienia dnia"): its kind, or a target of its own.
    yield* list(
      'daySettings',
      (page) => this.prisma.diaryDaySetting.findMany({ where: ofTheAccount, ...page }),
      (row) => ({
        profileId: row.profileId,
        date: isoDate(row.date),
        dayType: row.dayType,
        calorieTarget: row.calorieTarget,
      }),
    );

    // What a profile drank, entry by entry, on the calendar day it was written for.
    yield* list(
      'water',
      (page) => this.prisma.waterEntry.findMany({ where: ofTheAccount, ...page }),
      (entry) => ({
        profileId: entry.profileId,
        day: isoDate(entry.day),
        ml: entry.ml,
        createdAt: entry.createdAt.toISOString(),
      }),
    );

    yield* list(
      'diary',
      (page) => this.prisma.diaryEntry.findMany({ where: ofTheAccount, ...page }),
      (entry) => ({
        profileId: entry.profileId,
        date: isoDate(entry.date),
        mealType: entry.mealType,
        kind: entry.kind,
        name: entry.name,
        recipeId: entry.recipeId,
        ingredientId: entry.ingredientId,
        productId: entry.productId,
        productSource: entry.productSource,
        servings: entry.servings,
        quantity: entry.quantity,
        unit: entry.unit,
        // The figures as they were worked out when the entry was written, for the amount it holds.
        nutrition: {
          calories: entry.calories,
          protein: entry.protein,
          fat: entry.fat,
          carbs: entry.carbs,
        },
        // Fibre, sugars, salt and saturated fat of the amount: a product's from its label, a
        // recipe's or an ingredient's from the catalogue; null where nothing of them is known.
        label:
          entry.kind === 'product' ||
          [entry.fiber, entry.sugars, entry.salt, entry.saturatedFat].some((g) => g !== null)
            ? {
                fiber: entry.fiber,
                sugars: entry.sugars,
                salt: entry.salt,
                saturatedFat: entry.saturatedFat,
              }
            : null,
        // Those of them that are only a part of what it holds.
        labelAtLeast: entry.labelAtLeast,
        // The grams of alcohol it holds, from its product's label; null where nothing says it.
        alcohol: entry.alcohol,
        estimated: entry.estimated,
        // Of a meal of one's own, which macronutrients were estimated.
        estimatedMacros: entry.estimatedMacros,
        // What it took off the pantry, as confirmed: by ingredient, the changes made to its rows, in their units; of a
        // part the other pantry of a plan made together lent, the profile whose pantry it is (`profileId`).
        takenFromPantry: entry.pantryMoves,
        createdAt: entry.createdAt.toISOString(),
      }),
    );

    yield* list(
      'pantry',
      (page) =>
        this.prisma.inventoryItem.findMany({
          where: ofTheAccount,
          include: { ingredient: { select: { slug: true, name: true } } },
          ...page,
        }),
      (row) => ({
        profileId: row.profileId,
        ingredientId: row.ingredientId,
        ingredient: row.ingredient.name,
        ingredientSlug: row.ingredient.slug,
        quantity: row.quantity,
        unit: row.unit,
        bestBefore: day(row.bestBefore),
        // Said to be still good past its best-before day ("Nadal dobre").
        keptPastDate: row.keptPastDate,
        frozen: row.frozen,
        // The package's number in the freezer, as the answers of what was taken out name it; 0 for what is fresh.
        parcel: row.parcel,
        // The day a package taken out of the freezer went into this fresh row ("Wyjęte").
        thawedOn: day(row.thawedOn),
        updatedAt: row.updatedAt.toISOString(),
      }),
    );

    yield* list(
      'markedRecipes',
      (page) =>
        this.prisma.favorite.findMany({
          where: ofTheAccount,
          include: { recipe: { select: { slug: true, title: true } } },
          ...page,
        }),
      (marked) => ({
        profileId: marked.profileId,
        recipeId: marked.recipeId,
        recipe: marked.recipe.title,
        recipeSlug: marked.recipe.slug,
        sentiment: marked.sentiment,
        tags: marked.tags,
        markedAt: marked.createdAt.toISOString(),
      }),
    );

    yield* list(
      'favoriteSets',
      (page) => this.prisma.favoriteSet.findMany({ where: ofTheAccount, ...page }),
      (set) => ({
        profileId: set.profileId,
        label: set.label,
        slots: set.slots,
        createdAt: set.createdAt.toISOString(),
        updatedAt: set.updatedAt.toISOString(),
      }),
    );

    // The products that are the account's own: those it wrote, whatever became of them. What the base accepted is nobody's any more.
    yield* list(
      'ownProducts',
      (page) => this.prisma.ownProduct.findMany({ where: { userId }, ...page }),
      (product) => ({
        code: product.code,
        name: product.name,
        brand: product.brand,
        pack: product.pack,
        unit: product.unit,
        packAmount: product.packAmount,
        servingAmount: product.servingAmount,
        per100: {
          calories: product.calories,
          protein: product.protein,
          fat: product.fat,
          carbs: product.carbs,
          fiber: product.fiber,
          sugars: product.sugars,
          salt: product.salt,
          saturatedFat: product.saturatedFat,
        },
        alcoholByVolume: product.alcoholByVolume,
        state: product.state,
        reason: product.reason,
        sentAt: product.sentAt?.toISOString() ?? null,
        createdAt: product.createdAt.toISOString(),
        updatedAt: product.updatedAt.toISOString(),
      }),
    );

    // The recipes that are the account's own, the ones it deleted too while the instance still holds them: for the plans
    // that eat them, or for the days in which a change can still be taken back.
    yield* list(
      'ownRecipes',
      (page) =>
        this.prisma.recipe.findMany({
          where: { createdByUserId: userId },
          include: {
            ingredients: {
              orderBy: { position: 'asc' },
              include: { ingredient: { select: { slug: true, name: true } } },
            },
            translations: { orderBy: { locale: 'asc' } },
          },
          ...page,
        }),
      (recipe) => ({
        id: recipe.id,
        title: recipe.title,
        description: recipe.description,
        servings: recipe.servings,
        mealTypes: recipe.mealTypes,
        dietTags: recipe.dietTags,
        cuisine: recipe.cuisine,
        allergens: recipe.allergens,
        steps: recipe.steps,
        // The recipe's own text is its English where it has one: what the account wrote in its language may be here alone.
        texts: recipe.translations.map(({ locale, title, description, steps }) => ({
          locale,
          title,
          description,
          steps,
        })),
        prepMinutes: recipe.prepMinutes,
        cookMinutes: recipe.cookMinutes,
        difficulty: recipe.difficulty,
        origin: recipe.origin,
        modelAssisted: recipe.modelAssisted,
        ingredients: recipe.ingredients.map((line) => ({
          ingredientId: line.ingredientId,
          ingredient: line.ingredient.name,
          ingredientSlug: line.ingredient.slug,
          quantity: line.quantity,
          unit: line.unit,
          note: line.note,
        })),
        createdAt: recipe.createdAt.toISOString(),
        updatedAt: recipe.updatedAt.toISOString(),
        deletedAt: recipe.deletedAt?.toISOString() ?? null,
      }),
    );

    yield* list(
      'plans',
      (page) =>
        this.prisma.mealPlan.findMany({
          where: ofTheAccount,
          include: {
            days: {
              orderBy: { date: 'asc' },
              include: {
                meals: {
                  orderBy: { id: 'asc' },
                  include: {
                    recipe: { select: { slug: true, title: true } },
                    shared: { select: { apart: true } },
                  },
                },
                events: { orderBy: [{ revision: 'asc' }, { at: 'asc' }, { id: 'asc' }] },
              },
            },
            shoppingLists: {
              orderBy: { createdAt: 'asc' },
              include: {
                items: { orderBy: [{ category: 'asc' }, { name: 'asc' }, { id: 'asc' }] },
              },
            },
          },
          ...page,
        }),
      (plan) => ({
        id: plan.id,
        profileId: plan.profileId,
        startDate: isoDate(plan.startDate),
        durationDays: plan.durationDays,
        dietType: plan.dietType,
        calorieTarget: plan.calorieTarget,
        macroSplit: plan.macroSplit,
        // The kinds of the days of its profile's week it took, Monday first; null for a week of usual days.
        weekKinds: plan.weekKinds,
        // A plan that holds a model's pick says that a model had a part in it.
        generationMode: plan.days.some((day) => day.meals.some((meal) => meal.modelPicked))
          ? 'ai_assisted'
          : 'deterministic',
        options: plan.options,
        // The rests of meat and fish the plan froze that were given to the pantry: ingredient, day and amount.
        frozenKept: plan.frozenKept,
        // What the packs the plan opens left that was given to the pantry: ingredient, day the pack opened and amount.
        packsKept: plan.packsKept,
        createdAt: plan.createdAt.toISOString(),
        // Made together with another plan of the account, which has the same id here.
        jointPlanId: plan.jointPlanId,
        days: plan.days.map((planned) => ({
          date: isoDate(planned.date),
          calorieTarget: planned.calorieTarget,
          overrides: planned.overrides,
          // The account's own choice of the day's portions, which changes it did not make of the day left as they
          // were (`spread`), and when it was made; the portions held are the meals' `portionHeld`.
          keptChoice: planned.keptChoice,
          keptAt: planned.keptAt?.toISOString() ?? null,
          // Of a day before a change of the plan's diet, split or base target: the plan's as they were, which it goes on
          // aiming at; null while it aims at the plan as it is.
          aim: planned.aim,
          // The changes of the day, the oldest first ("Historia dnia"): what made each, whether the account changed the
          // day or a change of other days moved it, the meals it moved as they were and became, and what it did to the
          // shopping lists and the freezer.
          history: planned.events.map((event) => ({
            at: event.at.toISOString(),
            cause: event.cause,
            own: event.own,
            detail: event.detail,
            changes: event.changes,
            effects: event.effects,
          })),
          meals: inEatingOrder(planned.meals).map((meal) => ({
            mealType: meal.mealType,
            recipeId: meal.recipeId,
            recipe: meal.recipe?.title ?? null,
            recipeSlug: meal.recipe?.slug ?? null,
            servings: meal.servings,
            quantityScale: meal.quantityScale,
            // A meal of the account's own has no recipe: its name and the numbers that were typed for it.
            ownName: meal.customName,
            ownNutrition: meal.customMacros,
            eatenAt: meal.eatenAt?.toISOString() ?? null,
            // The account's hold on the portion ("Zablokuj porcję"): no sizing moved it.
            portionHeld: meal.portionHeld,
            // A meal both plans of a joint plan hold: the other's meal has the same id here, and it is cooked apart or in one pot.
            sharedMealId: meal.sharedMealId,
            cookedApart: meal.shared?.apart ?? null,
            // A meal eaten in part whose rest is a leftover, eaten the next day at that time of day.
            restCarriedTo: meal.givenLeftoverId ? meal.carriedToMealType : null,
            // A leftover: what was left of the meal at that day and time of day, and what undoing it would bring back.
            leftoverOf: meal.leftoverFromDate
              ? {
                  date: isoDate(meal.leftoverFromDate),
                  mealType: meal.leftoverFromMealType,
                  undo: meal.leftoverUndo,
                }
              : null,
            // What was put on this plate alone beside a shared dish, and how much, in its food's own unit.
            topping: meal.toppingKey ? { key: meal.toppingKey, amount: meal.toppingAmount } : null,
            // The rests of packs this meal finishes: the ingredient, the amount in its own unit, and what that holds.
            rests: meal.rests,
            plate: meal.plate,
            // Of a meal eaten from a pot cooked already: its servings as eaten when the pot was cooked.
            cookedServings: meal.cookedServings,
            // What eating it took off the pantry, as confirmed: by ingredient, the changes made to its rows, in their units;
            // of a part the other pantry of a plan made together lent, the profile whose pantry it is (`profileId`).
            takenFromPantry: meal.pantryMoves,
          })),
        })),
        shoppingLists: plan.shoppingLists.map((shopping) => ({
          fromDate: isoDate(shopping.fromDate),
          toDate: isoDate(shopping.toDate),
          // The household list it is a part of, in `householdLists`.
          householdId: shopping.householdId,
          createdAt: shopping.createdAt.toISOString(),
          items: shopping.items.map((item) => ({
            ingredientId: item.ingredientId,
            name: item.name,
            category: item.category,
            totalQuantity: item.totalQuantity,
            unit: item.unit,
            alreadyHaveQuantity: item.alreadyHaveQuantity,
            purchasedQuantity: item.purchasedQuantity,
            checked: item.checked,
          })),
        })),
      }),
      // A plan brings its days, meals and lists: fewer of them are read at a time.
      PLANS_AT_A_TIME,
    );

    // One shopping list for plans of several profiles: each part is a plan's list, under the plan.
    yield* list(
      'householdLists',
      (page) =>
        this.prisma.householdList.findMany({
          where: { userId },
          include: {
            parts: {
              orderBy: { id: 'asc' },
              select: { planId: true, fromDate: true, toDate: true },
            },
          },
          ...page,
        }),
      (household) => ({
        id: household.id,
        fromDate: isoDate(household.fromDate),
        toDate: isoDate(household.toDate),
        createdAt: household.createdAt.toISOString(),
        parts: household.parts.map((part) => ({
          planId: part.planId,
          fromDate: isoDate(part.fromDate),
          toDate: isoDate(part.toDate),
        })),
      }),
    );

    yield* list(
      'notifications',
      (page) => this.prisma.notification.findMany({ where: ofTheAccount, ...page }),
      (notice) => ({
        profileId: notice.profileId,
        type: notice.type,
        payload: notice.payload,
        readAt: notice.readAt?.toISOString() ?? null,
        createdAt: notice.createdAt.toISOString(),
      }),
    );

    // What a profile answered to what a day takes out of the freezer: the packages taken out, or nothing.
    yield* list(
      'thawAnswers',
      (page) => this.prisma.thawAnswer.findMany({ where: ofTheAccount, ...page }),
      (row) => ({
        profileId: row.profileId,
        date: isoDate(row.date),
        none: row.none,
        taken: row.taken,
        createdAt: row.createdAt.toISOString(),
      }),
    );

    // What was asked of a model for the account: when, of which provider, and how it ended. What was asked and answered is kept nowhere.
    yield* list(
      'aiCalls',
      (page) => this.prisma.aiUsageLog.findMany({ where: { userId }, ...page }),
      (call) => ({
        provider: call.provider,
        model: call.model,
        operation: call.operation,
        mode: call.mode,
        outcome: call.outcome,
        promptTokens: call.promptTokens,
        outputTokens: call.outputTokens,
        latencyMs: call.latencyMs,
        at: call.createdAt.toISOString(),
      }),
    );

    // When the account wrote a product of its own or sent one to the base, which the limits of a day count. Which
    // product it was is kept nowhere.
    yield* list(
      'productChanges',
      (page) => this.prisma.ownProductChange.findMany({ where: { userId }, ...page }),
      (change) => ({ kind: change.kind, at: change.at.toISOString() }),
    );

    // When the account asked about a code, which the limits of a lookup count. Which code it was is kept nowhere.
    yield* list(
      'productLookups',
      (page) => this.prisma.productLookup.findMany({ where: { userId }, ...page }),
      (lookup) => ({ at: lookup.at.toISOString() }),
    );

    // When the instance mailed the account a link, which the limits of a day count. The link and the address it
    // went to are kept nowhere.
    yield* list(
      'mails',
      (page) => this.prisma.accountMail.findMany({ where: { userId }, ...page }),
      (mail) => ({ kind: mail.kind, at: mail.at.toISOString() }),
    );

    yield `,${field('complete', true)}}`;
  }
}

/** A field of a JSON object, written out. */
const field = (name: string, value: unknown): string =>
  `${JSON.stringify(name)}:${JSON.stringify(value)}`;

/** Which rows of a table a query reads: a page of them, after the last row of the page before, in an order that does not change between pages. */
interface Page {
  orderBy: { id: 'asc' };
  take: number;
  cursor?: { id: string };
  skip?: number;
}

/**
 * A field that holds every row of a table, written as the rows are read:
 * `size` at a time, until a page comes back short.
 */
async function* list<Row extends { id: string }>(
  name: string,
  read: (page: Page) => Promise<Row[]>,
  written: (row: Row) => unknown,
  size: number = PAGE,
): AsyncGenerator<string> {
  yield `,${JSON.stringify(name)}:[`;
  let after: string | undefined;
  let first = true;
  for (;;) {
    const rows = await read({
      orderBy: { id: 'asc' },
      take: size,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    for (const row of rows) {
      yield `${first ? '' : ','}${JSON.stringify(written(row))}`;
      first = false;
    }
    if (rows.length < size) break;
    after = rows.at(-1)!.id;
  }
  yield ']';
}
