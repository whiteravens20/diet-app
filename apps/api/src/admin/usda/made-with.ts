// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What a product is usually made with and its name does not say: the eggs of a
 * cake, the flour of a soup, the milk of a pudding. The words are those the
 * source names its foods by ("Puddings, rice, dry mix"), in small letters.
 *
 * As in the rest of the classification a false alarm costs less than a miss:
 * where one maker of a product puts the allergen in and another does not, the
 * product is taken to have it. The names were read against what the source
 * measured: added folic acid stands for enriched flour, lactose for milk,
 * cholesterol in a food of plants for milk, eggs or meat.
 *
 * Sausages and cold cuts are left as they are. What a maker fills and seasons
 * them with differs from one to the next and no name tells it, so people are
 * told to read the label, as they are of the curated ones.
 *
 * Whoever changes what a name is taken to hold raises `READ_AS`
 * (`seed/data-hash.ts`): an instance is then offered the update that flags the
 * foods it has imported already.
 */
import type { Allergen } from '@diet-app/shared';

interface Kind {
  kind: RegExp;
  /** What the words of the kind name as well, and is made without. */
  but?: RegExp;
  holds: readonly Allergen[];
}

const KINDS: readonly Kind[] = [
  // ── flour, malt, bread or barley ──
  {
    kind: /^(macaroni|spaghetti|cereals ready-to-eat|chili with beans)\b|\b(farina|crisped rice|rice cereal|crispy bar|multi-?grain|pita|enchilada|scrapple|blood sausage|miso|yeast extract|coffee substitute|crunch coating|cone)\b|\b(cereal|breakfast|formulated|berry) bars?\b|\bice cream sandwich\b/,
    holds: ['gluten'],
  },
  // Thickened with flour or with bread.
  {
    kind: /\bcheese sauce\b|^sauce, cheese\b|\bsouffle\b|^tomatoes\b.*\bcooked, stewed\b/,
    holds: ['gluten'],
  },
  // Turned in flour before it is fried, whether the name says so or not.
  { kind: /\bcooked, fried\b/, but: /^eggs?\b/, holds: ['gluten'] },
  // In a batter or in crumbs, which milk and egg hold on.
  {
    kind: /\b(batter|battered|breaded|fish sticks|nuggets?|chicken patty)\b/,
    but: /\bnot breaded\b/,
    holds: ['dairy', 'eggs', 'gluten'],
  },
  // Pressed into their shape with the starch of wheat.
  {
    kind: /\bchips, (made from dried potatoes|white, restructured)\b/,
    holds: ['gluten'],
  },
  { kind: /\bgranola\b/, holds: ['gluten', 'nuts'] },
  { kind: /\b(gravy|stuffing|seasoning mix)\b/, holds: ['celery', 'gluten'] },
  // Noodles, barley or the flour that thickens it; a plain broth has none of them.
  {
    kind: /\bsoups?\b/,
    but: /^soup, ((beef|chicken|vegetable) broth|bouillon|stock)\b/,
    holds: ['gluten'],
  },
  { kind: /^soup\b.*\bnoodle\b/, holds: ['eggs'] },
  { kind: /\b(ramen|wonton|hot and sour)\b/, holds: ['eggs', 'gluten', 'soy'] },
  { kind: /\b(meat ?balls?|meat ?loaf)\b|^pate\b/, holds: ['dairy', 'eggs', 'gluten'] },
  { kind: /\bgefilte ?fish\b/, holds: ['eggs', 'gluten'] },
  { kind: /\bfalafel\b/, holds: ['gluten', 'sesame'] },

  // ── doughs and batters ──
  {
    kind: /\b(cakes?|cookies?|brownies?|muffins?|pancakes?|waffles?|doughnuts?|croissants?|popovers?|strudel|eclairs?|cream puffs?|coffeecake|cheesecake|gingerbread|shortcake|cornbread|hush puppies|french toast|pan dulce|sweet rolls|danish pastry|pies?)\b|^(pastry|tart|cinnamon buns|bread, banana|rolls, dinner)\b/,
    but: /\b(rice|corn) cakes?\b|\bpopcorn, cakes\b|\benglish muffins?\b|\bpie mix\b|^(muffins, english|pie crust|pie fillings?|syrups?|wheat flour)\b/,
    holds: ['dairy', 'eggs', 'gluten'],
  },
  { kind: /^pie crust, cookie-type\b/, holds: ['dairy', 'eggs'] },
  // Without gluten a dough is held together by eggs.
  { kind: /^(bread|rolls), gluten[- ]free\b/, holds: ['eggs'] },
  { kind: /^pasta, (fresh|homemade)\b/, but: /\bwithout eggs?\b/, holds: ['eggs'] },
  { kind: /\bapple crisp\b/, holds: ['dairy', 'gluten'] },
  { kind: /\btoaster pastries\b/, holds: ['dairy', 'soy'] },
  {
    kind: /\b(naan|paratha|irish soda|boston brown|garlic bread|puff pastry|english muffins?)\b|^(biscuits|muffins, english|(bread|bagels), multi-?grain|(croutons|bread, crumbs, dry, grated), seasoned)\b|^crackers\b.*\b(sandwich|fish-shaped)\b/,
    holds: ['dairy'],
  },
  { kind: /\brusk\b|\bquesadilla salvadorena\b/, holds: ['dairy', 'eggs'] },

  // ── milk, butter or cheese ──
  {
    kind: /\b(au gratin|scalloped|alfredo)\b|^potatoes, o'brien, home-prepared\b|^sauce, (homemade, )?white\b/,
    holds: ['dairy', 'gluten'],
  },
  {
    kind: /\b(puddings?|caramels?|fudge|sherbet|toffee|frostings?|icing|margarine|granola bars?)\b|^sweet potato, cooked, candied\b/,
    but: /\bnon-dairy\b/,
    holds: ['dairy'],
  },
  {
    kind: /\b(nacho|scrambled|omelet|chowder|bisque|stroganoff|oyster stew|minestrone|potato soup|gravy)\b|\b(taco|onion|barbecue)-flavor\b|^(potatoes, mashed|soup, tomato, dry|sauce, (pasta|pizza))\b|\bpotato chips\b.*\bmultigrain\b/,
    but: /\bmanhattan\b/,
    holds: ['dairy'],
  },
  { kind: /\bpesto\b/, holds: ['dairy', 'nuts'] },
  {
    kind: /\b(custards?|flans?|mousse|souffle|ice creams?)\b|^corn pudding\b/,
    but: /\bcustard-apple\b|^ice cream cones\b/,
    holds: ['dairy', 'eggs'],
  },
  // Whipped from the white of eggs.
  {
    kind: /\b(divinity|nougat|marshmallow cream)\b|^frostings, white, fluffy\b/,
    holds: ['eggs'],
  },

  // ── sweets and chocolate ──
  // Those of sugar alone are named; the others have milk, butter or chocolate.
  {
    kind: /^candies\b/,
    but: /\b(hard|gum ?drops|jellybeans|tamarind|fruit snacks|sesame crunch|halavah|sugar-coated almonds)\b|^candies, (marshmallows|fondant)\b/,
    holds: ['dairy'],
  },
  { kind: /\bhazelnut spread\b|\bchocolate[- ](coated|covered)\b/, holds: ['dairy', 'soy'] },
  // Dark chocolate too has milk in most of its makers' hands, and lecithin; what is only flavoured with cocoa has neither.
  {
    kind: /\bchocolate\b/,
    but: /\bunsweetened\b|\bother than chocolate\b|^(milk|soymilk|beverages?|ice creams?|frozen|puddings?|yogurt|desserts|rennin|carbonated beverage|syrups?)\b/,
    holds: ['dairy', 'soy'],
  },
  { kind: /^baking chocolate, mexican\b/, holds: ['nuts'] },

  // ── drinks and powders with milk in them ──
  {
    kind: /\b(cocoa mix|hot cocoa|hot chocolate|rich chocolate|mocha|whitener|malted milk|malted drink)\b|\bchocolate(-flavor|-flavored)? (drink|beverage|powder|malt|syrup)\b|^syrups, chocolate\b/,
    holds: ['dairy'],
  },
  {
    kind: /\b(shake|(meal|nutritional) supplement|egg substitute)\b/,
    holds: ['dairy', 'soy'],
  },
  { kind: /\bhorchata\b/, holds: ['dairy', 'nuts'] },

  // ── mayonnaise and dressings ──
  // Most of the salads have celery in them, the potato salad the source cooked itself as well.
  {
    kind: /\b(potato|macaroni|pasta|egg|tuna|chicken|ham|poultry) salad\b/,
    holds: ['celery', 'eggs', 'mustard'],
  },
  { kind: /^(sandwich spread|sauce, horseradish)\b/, holds: ['eggs', 'mustard'] },
  { kind: /\bdressings?\b/, but: /\b(home recipe|sesame seed)\b/, holds: ['eggs'] },
  {
    kind: /^salad dressing, (french|italian|thousand island|peppercorn)\b/,
    but: /\bhome recipe\b/,
    holds: ['dairy'],
  },
  { kind: /\bgreen goddess\b/, holds: ['dairy', 'fish'] },

  // ── sauces ──
  // Soy sauce is brewed with wheat, and goes into the others.
  {
    kind: /\b(soy sauce|teriyaki|hoisin|oyster sauce|jerky|beef sticks)\b|^sauce, (oyster|plum|sweet and sour)\b/,
    but: /\btamari\b/,
    holds: ['gluten', 'soy'],
  },
  { kind: /\b(hoisin|hot and sour)\b/, holds: ['sesame'] },
  // Anchovies and malt vinegar, and the sauces it goes into.
  { kind: /\bworcestershire\b|^sauce, (cocktail|steak)\b/, holds: ['fish', 'gluten'] },
  // Seasoned with it, or with the vegetable among the others.
  {
    kind: /^(sauce, (barbecue|cocktail|steak|tomato chili sauce)|yeast extract|vegetables, mixed, canned|tomatoes, red, ripe, canned, stewed)\b/,
    holds: ['celery'],
  },
  // What is sold as wasabi is horseradish and mustard, the root aside.
  { kind: /\bwasabi\b/, but: /\broot\b/, holds: ['mustard'] },
  { kind: /^(beans, baked|baked beans|sauce, barbecue)\b/, holds: ['mustard'] },

  // ── in the place of meat and of seafood ──
  {
    kind: /\b(meatless|meat extender)\b|\bvegetarian (fillets|meatloaf|patties|burgers?|sausages?)\b|\bveggie burgers?\b/,
    holds: ['dairy', 'eggs', 'gluten', 'soy'],
  },
  { kind: /\bsurimi\b/, holds: ['eggs', 'fish', 'gluten'] },
  { kind: /\bkimchi\b/, holds: ['fish', 'shellfish'] },

  // ── mixes with nuts ──
  {
    kind: /\b(trail mix|mixed nuts|sundae cone|(and|with) (salted )?nuts)\b/,
    holds: ['nuts', 'peanuts'],
  },
  { kind: /\bsundae cone\b/, holds: ['soy'] },
  { kind: /\boriental mix\b/, holds: ['gluten', 'peanuts', 'sesame', 'soy'] },
  { kind: /\bmortadella\b/, holds: ['nuts'] },
  // Of the oils nuts and seeds are roasted in, one is that of peanuts.
  { kind: /\boil[- ]roasted\b/, holds: ['peanuts'] },
];

/** Fats the source names by what they are used for ("Shortening cake mix, soybean"): nothing of that is in them. */
const FAT = /^(oil|shortening)\b/;

/** The allergens a food named so is made with, as far as its kind tells. */
export const madeWith = (name: string): readonly Allergen[] =>
  FAT.test(name)
    ? []
    : KINDS.flatMap(({ kind, but, holds }) => (kind.test(name) && !but?.test(name) ? holds : []));
