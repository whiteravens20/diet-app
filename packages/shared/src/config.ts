// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import * as z from './zod.js';
import { AiDataPolicy, OperatorAiAccess } from './ai.js';
import { Allergen, Cuisine, DietType, MealType } from './enums.js';
import { MAX_PLAN_DAYS, PlanRelaxation } from './meal-plan.js';
import { MacroKinds } from './nutrition.js';
import { MOST_PROFILES_PER_ACCOUNT } from './profile.js';

/**
 * Whether — and how — a user may point a bring-your-own Ollama config at a host
 * of their choosing. An operator picks this per instance:
 *  - `off`       users cannot configure their own Ollama at all (the operator's
 *                env-configured Ollama, if any, still serves `admin`-mode users).
 *  - `allowlist` (default) only the operator's `OLLAMA_BASE_URL` host and any
 *                host in `OLLAMA_ALLOWED_HOSTS` are permitted.
 *  - `public`    any host EXCEPT internal/private/loopback/link-local addresses,
 *                so a user's own publicly-reachable Ollama works without letting
 *                the server be used to reach the operator's internal network.
 */
export const OllamaUserPolicy = z.enum(['off', 'allowlist', 'public']);
export type OllamaUserPolicy = z.infer<typeof OllamaUserPolicy>;

/**
 * The terms of the instance's own AI, the provider its operator set up, as
 * they apply: which endpoints its requests may reach, which accounts may use
 * it and how much. What provider and model it is stays unsaid.
 */
export const OperatorAiTerms = z.object({
  /**
   * Which of OpenRouter's endpoints a request may reach (`AI_ADMIN_DATA_POLICY`);
   * null where the provider is not OpenRouter, which has no such choice.
   */
  dataPolicy: AiDataPolicy.nullable(),
  /**
   * Which accounts may use it (`AI_ADMIN_ACCESS`) as that applies: where the
   * instance sends no mail, an address counts as confirmed at sign-up, so
   * `confirmed` lets every account in and is said as `everyone`.
   */
  access: OperatorAiAccess,
  /** Requests an account may make in 30 days (`AI_ADMIN_USER_MONTHLY_LIMIT`). */
  monthlyLimit: z.number().int().positive(),
  /** Requests all accounts together may make in 30 days (`AI_ADMIN_INSTANCE_MONTHLY_LIMIT`). */
  instanceMonthlyLimit: z.number().int().positive(),
});
export type OperatorAiTerms = z.infer<typeof OperatorAiTerms>;

/** A number of meals a day, as the key of an object. */
export const MealCountKey = z.enum(['2', '3', '4', '5']);
export type MealCountKey = z.infer<typeof MealCountKey>;

/**
 * How well the catalogue serves a diet at a number of meals a day, by the meal
 * of the day it has the fewest shared recipes for. `level` is `none` when that
 * meal has no recipe, so no plan can be made for the pair from the catalogue
 * alone; `thin` under `VARIETY_DEPTH`, where a week repeats a dish more often
 * than the default limit on repeats allows; `enough` from there on.
 * `recipes` is what that meal has to choose from, and `fewerMeals` the largest
 * smaller number of meals a day the catalogue can make a plan for on the diet,
 * or null where fewer meals would not help.
 */
export const Supply = z.object({
  level: z.enum(['none', 'thin', 'enough']),
  recipes: z.number().int().min(0),
  fewerMeals: z.number().int().min(2).max(4).nullable(),
});
export type Supply = z.infer<typeof Supply>;

/** For every diet and number of meals a day, how well the catalogue serves it. */
export const CatalogueSupply = z.record(DietType, z.record(MealCountKey, Supply));
export type CatalogueSupply = z.infer<typeof CatalogueSupply>;

/** The diets with a split of their own: every diet but `custom`, whose split is the profile's. */
export const NamedDiet = DietType.exclude(['custom']);
export type NamedDiet = z.infer<typeof NamedDiet>;

const Share = z.number().int().min(0).max(100);

/**
 * A rule of breakfasts a plan may be made under (`breakfastRule`): how many breakfasts of the shared catalogue keep to
 * it on each diet, and the fewest a diet needs to be offered it.
 */
const BreakfastsOffered = z.object({
  least: z.number().int().min(1),
  byDiet: z.record(DietType, z.number().int().min(0)),
});

/**
 * What a plan that wastes less (`GeneratePlanRequest.lessWaste`) does on a
 * diet, in hundredths: the share of the pantry's stock a week of it uses and
 * the share of the opened packs that keep badly, each as a plan has it
 * without the option (`now`) and with it (`less`), and how many in a hundred
 * fewer different recipes the week has with it.
 */
export const LessWasteEffect = z.object({
  pantry: z.object({ now: Share, less: Share }),
  packs: z.object({ now: Share, less: Share }),
  fewerRecipes: Share,
});
export type LessWasteEffect = z.infer<typeof LessWasteEffect>;

/**
 * The rules of the two levels of a plan that wastes less, as the forms say them
 * before one is chosen: what all the rests of packs of a day may add to it, in
 * hundredths of its target, and of a plan that wastes nothing the repeats it
 * allows whatever the profile says and the days an opened pack is eaten within.
 */
export const WasteRules = z.object({
  less: z.object({ restsOfDay: Share }),
  none: z.object({
    restsOfDay: Share,
    daysInARow: z.number().int().min(1),
    timesAWeek: z.number().int().min(1),
    twiceADay: z.boolean(),
    meatAndFishDays: z.number().int().min(1),
    otherDays: z.number().int().min(1),
  }),
});
export type WasteRules = z.infer<typeof WasteRules>;

/**
 * Public, unauthenticated runtime configuration the web app needs before a user
 * is signed in. Served by `GET /api/config`. Deliberately exposes only
 * non-secret operator choices so the front-end can self-configure at runtime
 * (no `NEXT_PUBLIC_*` rebuild): whether to render the Turnstile widget and which
 * site key to use, whether email-driven flows (verification, email change) are
 * available, whether users may bring their own Ollama host, what the
 * operator publishes about the instance, which diets the recipe catalogue can
 * serve, and whether products with a barcode are offered.
 */
export const PublicConfig = z.object({
  turnstile: z.object({
    enabled: z.boolean(),
    siteKey: z.string().nullable(),
  }),
  email: z.object({
    enabled: z.boolean(),
    /**
     * Whether confirming an address lets its account use the instance's AI
     * (`AI_ADMIN_ACCESS=confirmed`), which is all a confirmation unlocks:
     * otherwise every feature works without one.
     */
    confirmationUnlocksAi: z.boolean(),
  }),
  ai: z.object({
    ollamaUserPolicy: OllamaUserPolicy,
    /**
     * The terms of the instance's own AI; null where it offers none: no
     * provider and model set, or no request allowed an account or the instance.
     */
    operator: OperatorAiTerms.nullable(),
  }),
  instance: z.object({
    /** Where the "support us" link points; null means the project's own page. */
    supportUrl: z.string().url().nullable(),
    /** How to reach whoever runs this instance; null when they published nothing. */
    operatorContact: z.string().nullable(),
    /** The page the Android app is downloaded from, for the landing page's card about it; null where the operator gave none. */
    androidAppUrl: z.string().url().nullable(),
    /** The running version: the package version unless the operator set another label. */
    version: z.string(),
  }),
  catalogue: z.object({
    supply: CatalogueSupply,
    /** How many recipes any user's plan may draw on: the shared ones, none a user made for themselves or an update retired. */
    recipes: z.number().int().min(0),
    /** How many ingredients the catalogue holds that no update retired. */
    ingredients: z.number().int().min(0),
  }),
  accounts: z.object({
    /** How many profiles an account may hold on this instance. */
    maxProfiles: z.number().int().min(1).max(MOST_PROFILES_PER_ACCOUNT),
  }),
  /**
   * What the instance offers of products with a barcode: `offered` whether it
   * has any way to know one, `lookups` whether a code it does not hold is
   * asked of Open Food Facts, and `alcohol` whether a product of one's own may
   * say its alcohol (`OwnProductBody.alcoholByVolume`).
   */
  products: z.object({ offered: z.boolean(), lookups: z.boolean(), alcohol: z.boolean() }),
  plans: z.object({
    /**
     * The most times one recipe appears in a plan whose request names no
     * number of its own; null when the operator set none, and such a plan is
     * held to the limits of its profile only.
     */
    maxRepeatsPerRecipe: z.number().int().min(1).max(MAX_PLAN_DAYS).nullable(),
    /** The meals of a day at each number of meals a day, in the order of the day. */
    mealSlots: z.record(MealCountKey, z.array(MealType)),
    /**
     * The limits of a plan that can give way when no recipe is left for a
     * meal inside them, in the order in which they do.
     */
    relaxations: z.array(PlanRelaxation),
    /**
     * What a plan that wastes less does on each diet with a split of its own,
     * as measured on the base catalogue: what to expect, not a promise, since
     * the catalogue, the pantry and the limits of a profile move it.
     */
    lessWaste: z.record(NamedDiet, LessWasteEffect),
    /** What a plan that wastes nothing does on each diet, as `lessWaste` is measured: `less` is the level's own. */
    noWaste: z.record(NamedDiet, LessWasteEffect),
    /** The rules of the two levels. */
    waste: WasteRules,
    /**
     * What a day of each named diet aims at, in whole per cent of its energy: protein, fat and carbohydrate, the
     * carbohydrate of keto and low-carb a ceiling. A profile's protein may be held for its body away from it.
     */
    splits: z.record(NamedDiet, z.object({ protein: Share, fat: Share, carbs: Share })),
    /**
     * The named diets whose carbohydrate this instance counts less the known fibre of its foods (keto and low-carb):
     * their aims and bands are of it, and so are the figures held against them. A client names a target of them so,
     * which has no figure of its own to tell it.
     */
    carbsLessFibre: z.array(NamedDiet),
    /**
     * Breakfasts without meat or fish (`PlanOptions.meatlessBreakfasts`): how many breakfasts of the shared catalogue
     * each diet may choose from without them, and the fewest a diet needs to be offered the setting (`least`). The
     * vegetarian and vegan diets hold neither at any meal (`meatFreeDiet`).
     */
    meatlessBreakfasts: BreakfastsOffered,
    /** The same of sweet breakfasts (`PlanOptions.sweetBreakfasts`): the sweet ones each diet may choose from. */
    sweetBreakfasts: BreakfastsOffered,
  }),
  /**
   * What a profile may hold that came after the first clients. A client offers each part where the instance names it
   * here: an instance older than a part refuses it.
   */
  profiles: z.object({
    /** A profile may keep the diary alone (`Profile.diaryOnly`). */
    diaryOnly: z.boolean(),
    /** A profile may set grams that stand as its macro targets (`Profile.macroGrams`). */
    macroGrams: z.boolean(),
    /** The kinds each macro target may take (`Profile.macroKinds`): an aim, a least or a most. */
    macroKinds: z.object({
      protein: z.array(MacroKinds.shape.protein),
      fat: z.array(MacroKinds.shape.fat),
      carbs: z.array(MacroKinds.shape.carbs),
    }),
    /** The cuisines a profile may like and a recipe may be of (`Cuisine`). */
    cuisines: z.array(Cuisine),
    /** The allergens a profile may rule out and a recipe is flagged with (`Allergen`). */
    allergens: z.array(Allergen),
    /** A profile may keep a kind for each day of its week (`Profile.weekKinds`). */
    weekKinds: z.boolean(),
    /** A profile may be reminded in the evening of a day with nothing in its diary (`Profile.diaryReminders`). */
    diaryReminders: z.boolean(),
    /** A profile may name the day it wants to weigh its target weight by (`Profile.targetWeightBy`). */
    goalDate: z.boolean(),
    /** A profile may show each meal's share of the day in the diary (`Profile.mealShares`, `DiaryDay.meals`). */
    mealShares: z.boolean(),
  }),
  /** The pantry may be cleared at once (`DELETE /inventory`). */
  pantry: z.object({ clear: z.boolean() }),
  /** The diary's add window may offer what a profile ate often and lately (`GET /diary/recent`). */
  diary: z.object({ recent: z.boolean() }),
});
export type PublicConfig = z.infer<typeof PublicConfig>;
