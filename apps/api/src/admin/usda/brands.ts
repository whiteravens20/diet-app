// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Products the source names by their brand ("Candies, MARS SNACKFOOD US,
 * SNICKERS Bar"). What is in them cannot be told from such a name, their
 * allergens least of all, so they are no foods of the catalogue: an import
 * leaves them out, and an update takes away those an earlier import brought.
 * What is bought under a brand has its own place, the products by their code.
 */

/** A brand is written in capitals in the source, as nothing else is but these. */
const IN_CAPITALS = /[A-Z][A-Z&'’.-]*[A-Z]/g;
const NO_BRAND = new Set(['USDA', 'USA', 'BBQ', 'NFS', 'NFSMI', 'DHA']);

/** The makers the source writes in small letters. Its set with brands is closed: no food was added since 2018. */
const MAKERS =
  /^(andrea's|archway|continental mills|crunchmaster|george weston|glutino|heinz|hormel|interstate brands|kraft|martha white|mary's gone|mckee baking|mission foods|nabisco|oscar mayer|pepperidge farm|pillsbury|rudi's|sage valley|schar|udi's|van's|vitasoy|reddi wip)\b|\bmuscle milk\b|, (creamsicle|la ricura|la moderna|gamesa|goya crackers|post|monster|powerade zero|propel zero)\b|\bbimbo bakeries\b|^incaparina\b/i;

export const isBranded = (description: string): boolean =>
  MAKERS.test(description) ||
  (description.match(IN_CAPITALS) ?? []).some(
    (word) => word.replace(/['’.]/g, '').length > 2 && !NO_BRAND.has(word),
  );
