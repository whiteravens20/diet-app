# Terms of Service

**Last updated:** [date]

> **This is a template, not the terms of this instance.** Whoever runs this instance replaces it with their own terms, written for the law that applies to them, before anyone else signs up. Every part in square brackets is theirs to fill in or delete. What the application says about itself and its licence is shown under these terms and is not part of this file.

## 1. What this is

This instance of Diet App, a meal-planning application, is run by [the operator: a person or an organisation, and where they are based]. The operator is responsible for its availability, for your data and for any guarantees they choose to offer.

## 2. Accounts

Creating an account requires an email address and a password that you keep secret, and you are responsible for keeping them safe. [Who may sign up: anyone, or only people the operator invites.] Deleting your account is permanent: every record tied to it (profiles, meal plans, the diary, your own products, favourites, the pantry, the record of AI use) is deleted and cannot be recovered.

## 3. Your own AI keys and the instance's AI

When you add a key of an AI provider in Settings, the instance stores it encrypted, but the provider's own terms and prices still apply to you. When you use the instance's AI, the operator pays for your requests within the monthly limits the application shows. The operator decides which accounts may use it, and may take that back, for example after misuse. [If the instance's AI is on: through which service it is reached, and where; through OpenRouter, whether a request may go to any of the providers it reaches, only to those that do not train models on it, or only to those that keep none of it.] A request carries what it needs, such as the ingredients of a recipe, the meals of a plan, a profile's diet and preferences or the calories a day's diary holds. It never carries your email address or your password. With a key of your own, the request goes to the provider of that key instead. With an OpenRouter key, you choose in Settings which of the providers OpenRouter reaches may serve it: only those that do not train models on it, which is the choice until you change it, only those that keep none of it (your OpenRouter account's settings can let in those that keep it only to detect abuse), or any of them.

## 4. Not medical advice

Every value of calories, macronutrients, fibre, sugars, salt and saturated fat of a recipe and a meal plan is computed from a curated ingredient database; a meal of your own carries the values you typed in, and a product with a barcode the values of its label, as the users of Open Food Facts give them. The values are estimates and have not been checked for any medical or therapeutic purpose. Where some ingredients give no figure of fibre, sugars, salt or saturated fat, a total counts only the ingredients that do and is marked "≥". On the keto and low-carb diets carbohydrate counts less the fibre the database knows of each ingredient, and a product with a barcode the carbohydrate of its label as it stands.

The allergens of a recipe are those its ingredients hold or are commonly made with, as the same database says. It knows twelve of the fourteen groups a label in the European Union has to name; lupin and sulphites are not among them. A product you buy may hold an allergen, or traces of one, that the recipe does not name. If you have an allergy, read the label of everything you use.

A profile's calorie target and pace of weight loss are worked out from an equation for adults, from age, sex, height, weight and activity. They are an approximation for a healthy adult: the application knows nothing of your health, does not diagnose or treat anything and does not replace a doctor or a dietitian.

The application plans no loss of weight for anybody under 18 or with a body-mass index under 18.5: their target is maintenance, whatever pace or target they choose. From 65 years it plans a loss of at most half a kilogram a week. A target typed by hand is at least 1200 kcal a day, or the body's maintenance where that is lower.

The limits from labels are a setting of your profile; the values they start at are general reference values, not advice for you. The planner leans towards days that keep to them, or to those reference values where none is set, as far as its recipes allow; it does not promise that every day does. A day of a plan or of the diary gets a note only where the figures it knows cross a limit: where some ingredients give no figure, a day may cross a limit without a note.

Before you start losing weight or change your diet, ask a doctor or a dietitian if:

- you are under 18;
- you are pregnant or breastfeeding;
- you have an eating disorder, now or in the past;
- you have a long-term illness (such as diabetes or kidney disease), or take medicines that your diet affects.

If you feel unwell while following a plan, stop and see a doctor. You follow the diet, targets and plans of the application at your own risk. The operator is not liable for damage that comes of following them, within the limits set out in section 10.

## 5. Content written with AI

Recipes, swaps and suggestions written with the help of AI carry a ✨ mark. Check them before you rely on them: the application recomputes their nutrition from the ingredient database, but the choice of ingredients and the steps come from the model.

## 6. Recipes you share

A recipe you submit to the shared library is contributed, by the act of submitting it, under the licence of the application, the GNU Affero General Public License, version 3. A recipe the instance's AI writes for you goes to the curators by itself, without your name, and is contributed under the same licence if they accept it.

## 7. Your data

Your account holds your email address, which the instance keeps encrypted, and your password, kept only in a form it cannot be read back from. It also holds what you enter: your profiles (such as age, sex, height, weight, goals and food preferences) and the targets they had over time, by which your days gone are judged, the weights and the water you log, what you write in your diary, your meal plans with the history of the changes to their days (the newest 50 of each day, kept as long as the plan) and shopping lists, your pantry, your own products, the recipes you mark and your own recipes, your signed-in sessions, the secret of two-step sign-in where you set it up (encrypted) and its recovery codes (kept only in a form they cannot be read back from), the keys of AI providers you add (encrypted), the record of your AI use, removed after a year, and the times you wrote your own products or sent them to the base and the times the instance mailed you about your account, which the limits of a day count, removed after a day. It also holds the notifications the instance sends you, removed 60 days after you read them or a year after they came if you never do, what you said was taken out of the freezer for a day, removed 60 days after that day, and the time zone your browser or phone gives, so that reminders come at your hours. It is kept in the database of this instance, on [where the server is]. [How often the operator backs it up, how long the copies are kept and who can read them.] [If the instance sends email: which service sends it.] You can download everything your account holds as one file from Settings at any time. The instance keeps an account, whether its address was confirmed or not, until you delete it, however long it goes unused. Deleting your account removes it from the database at once; copies made before stay until they are replaced. A proxy in front of the instance can keep a log of the requests it passes on: with your IP address and your browser, it holds the address of each request, which can carry the ids of your profiles and plans, the dates you open and the words you search for. [Whether the proxy keeps such a log, and for how long.]

## 8. Bot protection

[Delete this section if the instance does not use Cloudflare Turnstile.] Signing in, signing up and resetting a password are protected by Cloudflare Turnstile. On those pages your browser loads Cloudflare's check, so Cloudflare sees your IP address and details of your browser.

## 9. Products with a barcode

[Remove this section if the instance neither checks codes nor imports products.] A barcode you scan or type is checked by this instance: first in its own table of products, and where it is not there, by asking Open Food Facts in the instance's own name. Open Food Facts sees the instance's server, not you. The instance does not keep with your account which codes you ask about, only that a question was asked, and removes that record after a day. A code is part of the address of the request, so it reaches the logs of a proxy in front of the instance, where one keeps them. An entry of a product in your diary is part of your data. The values of products are written by the users of Open Food Facts and may be wrong: the application only checks whether they add up, so compare them with the pack. The data of Open Food Facts is available under the Open Database License (ODbL), and this instance's table of products is offered under the same licence, as described under these terms.

A product the table does not hold you can write yourself, and it stays yours alone. Its code is checked in the same way, then and later; where Open Food Facts or this instance comes to know the code, your copy gives way, you are told, and your diary keeps what it wrote. If you send a product to the base, the instance's reviewers read it without seeing whose it is. An accepted product belongs to the base: everyone on this instance can find it, it is shared under the same licence in a file without saying who added what, and it stays when your account is deleted. The administrator can withdraw it, with a reason, and it comes back to you. A product you did not send, one still waiting and one not accepted go with your account.

## 10. Liability

[The operator's liability, as far as the law that applies to them allows them to limit it.]

## 11. Changes

These terms may change. [How the operator announces a change: by email, or by a notice in the application.] Using the instance after a change has been published means accepting it.
