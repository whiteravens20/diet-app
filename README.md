# Diet App

> Self-hostable diet & meal-planning platform with deterministic nutrition and BYOK AI.

[![License](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)
[![CI](https://github.com/whiteravens20/diet-app/actions/workflows/test.yml/badge.svg)](https://github.com/whiteravens20/diet-app/actions)
[![CodeQL](https://github.com/whiteravens20/diet-app/actions/workflows/codeql.yml/badge.svg)](https://github.com/whiteravens20/diet-app/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/whiteravens20/diet-app/badge)](https://scorecard.dev/viewer/?uri=github.com/whiteravens20/diet-app)

Diet App generates calorie-targeted meal plans, optimises ingredient reuse across a
planning window, and produces consolidated shopping lists — all from a **curated product
database** so every calorie and macro is deterministic and reproducible. AI is an optional
assistant: it drafts recipes, suggests substitutions and weighs what the planner proposes;
it never invents nutrition facts.

The companion Android app lives in a separate repository:
[`whiteravens20/diet-app-android`](https://github.com/whiteravens20/diet-app-android).

> **🧪 DEVELOPMENT & TESTING — Diet App is usable today, but it is still in active
> development and testing. Some features are still landing, a few edges are rough, and the
> API, data model and deployment story may change between versions. There is no release
> yet, and the project has not had an independent security review. Bug reports, feedback
> and contributions are very welcome!**

## Features

- **Profiles & calorie engine** — Mifflin-St Jeor BMR, activity multipliers, weekly
  weight-loss targets (0.25–1.0 kg/wk) converted to a daily deficit of at most a quarter
  of maintenance and 1 % of the body's weight a week, a floor no calculated target goes
  under, manual override from 1200 kcal (or the body's maintenance where that is lower). No
  loss is planned under 18 or for an underweight body, and from 65 at most 0.5 kg a week. On
  every named diet protein is the diet's share of the target, held between a least and a
  most for each kilogram of the body's weight, the least higher while losing weight and
  from 65.
- **Meal planning** — multi-day plans honouring calorie/macro targets and diet type, with
  an optimiser that leans towards using up what it opens: a plan says what it buys in
  packs that do not keep against what it uses of them. Asked to waste less, a plan leans
  much harder on the pantry and on those packs, for fewer different recipes in a week, as
  the form says in figures for the diet before it is made. A plan made for cooking ahead
  has a dish cooked once for two days. A day of a plan under way can be set apart (a
  training or rest day, skipped, another number of meals, a target of its own), with what
  that does to its meals said before it is saved. A change of a day fits its portions to its
  target again unless the user chose otherwise, and each day keeps the history of its changes:
  what made each one, the portions it moved and what it did to the shopping lists and the
  freezer, the last of them to be taken back from there.
- **A diary of the day** — what was eaten, planned or not: a recipe in servings, an
  ingredient in an amount, a product by its barcode or name, or a meal by its figures, by
  its calories alone if need be, the rest then estimated and marked as an estimate. An entry
  keeps the figures it was written with, a day shows what was eaten against its target, and
  a plan's days count the entries as eaten whenever they are resized or filled again.
- **Fibre, sugars, salt and saturated fat** — of every serving, planned meal and day, from
  the catalogue's figures (USDA FoodData Central) and a product's label; a sum a part of
  which gives no figure says that it is at least so much. A profile may set a limit of
  each, and a day that crosses one says so. The planner weighs all four on every diet,
  against the profile's limits or general reference values where none is set, as far as
  the recipes allow, and holds each day to its protein beside them.
- **Products with a barcode** — from [Open Food Facts](https://world.openfoodfacts.org)
  (ODbL), with their label's figures checked for whether they add up: the countries an
  operator names are imported once a week, and a code no import brought is asked about
  through the instance, so that Open Food Facts sees the server and never who asks. Label
  figures go into the diary alone, never into a recipe or a plan. A product the base does not
  know can be written from its label, for the account alone or sent to the instance's reviewers,
  and what they accept joins the base, without its author, in a file of the instance every
  account can download. A product the base has wrong can be corrected from its label for the
  account alone, with a link to correct it at Open Food Facts for everybody.
- **Recipes from a curated DB** — deterministic nutrition; AI may draft recipes only from
  approved ingredients, then a validation layer recomputes every number. A user can also
  write recipes of their own by hand from the catalogue's ingredients, and the engine works
  out what a serving holds. An operator can also take recipes in from a schema.org document
  they have: each line has to be an amount
  of an ingredient the catalogue knows, a person approves every draft, and the recipe says
  where it is from and under which licence.
- **Shopping lists and a pantry** — merged and category-grouped, counted the way one
  shops (eggs and slices of bread in pieces, with what they weigh beside them, weights
  rounded up to 5 g, the packs a row takes), with what the pantry already holds taken off, what was bought beyond the need
  put into it, and a way out of the application: a PDF, a table for a spreadsheet, a text
  to send.
- **Your data leaves with you** — a plan as a table or on paper, and everything an account
  holds as one JSON file.
- **Meal & ingredient swapping** — random/favorite meal swaps and ingredient substitutions
  that preserve calories and report the macro delta.
- **Proposals to choose from** — other ways to fill a day, swaps that use up an opened
  pack, and what a shopping list could do without: worked out by the planner, and put in
  order with a sentence on each by a model when the account has one and is asked.
- **BYOK AI** — per-user OpenAI / Anthropic / OpenRouter / Ollama keys with failover, and a
  full deterministic fallback so the app works with **no AI key at all**. An operator can
  also lend the instance's own provider: to the accounts they approve, by default, within a
  monthly limit for each account, a smaller one for new accounts together and one for the
  whole instance.
- **Self-hosted, Docker-first** — `docker compose up` boots the whole stack.

## What it looks like

|                                                                                                                                            |                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| ![The dashboard: the target of the day, maintenance and the deficit, and what the plan under way comes to](docs/screenshots/dashboard.png) | ![A plan of a week with a day open: every meal with what it holds and the ways to change it](docs/screenshots/meal-plan.png) |
| ![A shopping list by aisle, with what is at home and what was bought](docs/screenshots/shopping-list.png)                                  | ![The recipe library: each recipe with its energy, its time and the diets it fits](docs/screenshots/recipes.png)             |

The pictures are of an instance installed from this repository, with the catalogue it ships.

## Architecture

Diet App is one image started in several roles, plus PostgreSQL. The web front-end is a Next.js server and the only thing a browser talks to: it renders the pages and passes every `/api` request on to the API over the internal network, so there is a single origin and no CORS to configure. The API is a NestJS service that validates each request against schemas it shares with the web, checks who owns what, and runs the planning logic. A worker runs the scheduled tasks from the same code, and a one-shot job applies database migrations before either of them starts.

Every calorie and macro comes from one place. The curated ingredient database is the source of truth, and a deterministic engine inside the API computes nutrition, meal plans, shopping lists and substitutions from it as pure functions, so the same inputs always give the same numbers. AI is optional and never writes nutrition. When a user brings their own provider key, the model is asked only for the structure of a recipe, built from the ingredients it was given; a validation layer then rejects anything it does not know and recomputes every number from the database. With no key at all, the app runs on the engine alone.

PostgreSQL holds the accounts, profiles, plans and the curated data. E-mail addresses and AI provider keys are stored encrypted and passwords hashed. A provider key is used inside the API to call the provider its owner chose, and is never sent back to the browser.

## Install

```bash
git clone https://github.com/whiteravens20/diet-app
cd diet-app
sh scripts/init-env.sh        # writes .env with freshly generated secrets
```

## Run

Docker (recommended), the whole stack built from the checkout:

```bash
docker compose --env-file .env -f infra/docker-compose.yml up -d --build
```

It publishes the web, the API and, with the `ollama` profile, Ollama on this machine's loopback alone, and runs the
application's three services with a read-only root, no capabilities and no new privileges. To reach the web from
another machine, put a reverse proxy in front of it or drop the `127.0.0.1:` of its port in your own override file;
an Ollama port open to a network lets anybody on it use and pull models, as it asks nobody who they are.

Local (Node 24 LTS):

```bash
npm install
npm run db:migrate
npm run dev
```

Web app → `http://localhost:3000`, API → `http://localhost:4000`.

## Production deploy (pre-built images)

For deploying to a server you do **not** need the repo or a build toolchain.
The official image is published to GHCR and consumed by a self-contained
compose file at [`infra/docker-compose.prod.yml`](infra/docker-compose.prod.yml):

- `ghcr.io/whiteravens20/diet-app:latest` — one image for the HTTP API, the
  scheduled-tasks worker, the migration job and the Next.js frontend; each
  service starts it with its own command

There is no release yet, so there is no `latest` tag either. Until the first
release, set `IMAGE_TAG=edge` in `.env` to run the release candidate built from
`main`, or `IMAGE_TAG=edge-<7-char-sha>` to hold one build of it.

On the target server:

```bash
mkdir diet-app && cd diet-app

# 1. Grab the compose file and an env template.
curl -O https://raw.githubusercontent.com/whiteravens20/diet-app/main/infra/docker-compose.prod.yml
curl -o .env https://raw.githubusercontent.com/whiteravens20/diet-app/main/.env.example

# 2. Fill in secrets (POSTGRES_PASSWORD, JWT_*, *_ENCRYPTION_SECRET,
#    ADMIN_PASSWORD, APP_URL pointing at your public origin).
#    Generate each secret with: openssl rand -hex 32
nano .env

# 3. Your terms of service, shown at /terms: start from the template, in
#    English. A translation goes beside it, named by its language's code
#    (terms/TOS.pl.md for Polish readers): docs/ops/deployment.md.
mkdir terms
curl -o terms/TOS.md https://raw.githubusercontent.com/whiteravens20/diet-app/main/terms/TOS.md
nano terms/TOS.md

# 4. Pull and start.
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```

Until you write your own terms, the page shows the template with a note that it is one.
Under them the page always shows the software's licence notices and your
`OPERATOR_CONTACT`; see [Terms of service](docs/ops/deployment.md#terms-of-service).

The recipes and names your instance adds can be kept in a private git repository of yours
by the optional `mirror` service; see
[A copy of the instance's own files](docs/ops/deployment.md#a-copy-of-the-instances-own-files).

The web app listens on `127.0.0.1:3000` of the host and passes every `/api`
request on to the API, which is reached only inside the stack. Put your own
reverse proxy (Traefik / Caddy / nginx) in front of it and terminate TLS there.
Its access log, where it keeps one, holds every request's address with the visitor's
IP address, and the application's addresses carry the ids of profiles and plans, dates
and the words people search for: keep it no longer than you need, and say how long in
your terms.

**Updating** — the compose file changes with the application, so take its new version
before the images, and add to `.env` the settings the new `.env.example` adds; migrations
apply automatically on boot:

```bash
curl -O https://raw.githubusercontent.com/whiteravens20/diet-app/main/infra/docker-compose.prod.yml
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```

**Pinning a version** — `latest` follows the production release channel; set
`IMAGE_TAG=<release-tag>` in `.env` to pin the whole application to a
known-good version and bump manually after testing.

**Local self-hosted AI** — start with `--profile ollama` to add an Ollama
service on the same host; set `AI_DEFAULT_PROVIDER=ollama` and
`OLLAMA_BASE_URL=http://ollama:11434` in `.env`. Pull a model after boot:
`docker compose exec ollama ollama pull llama3.1:8b`.

After first boot, follow [First-run](#first-run-populate-the-curated-database)
below to populate the curated ingredient database from the admin panel.

## First-run: populate the curated database

The stack starts with an empty catalogue: starting it only brings the database
to the current schema. Loading the curated data (the ingredients and recipes of
[`data/`](data/README.md), with what a food import and the curation queue added)
is something an administrator does, in the panel:

1. Set `ADMIN_PASSWORD` in `.env` (and optionally `ADMIN_USER`, defaults to `admin`).
2. Open <http://localhost:3000/admin>, sign in and open the **Catalogue** tab.
3. (Optional) Add public-domain whole foods with the panel's **USDA importer**:
   choose the data sets and click **Run import**. **Foundation** brings about 330
   clean generic foods, some 260 of which the catalogue does not hold already.
   Without an import, only the hand-curated baseline (114 ingredients) seeds. The
   public demonstration key allows a few requests an hour, enough for Foundation
   at most; a free key of your own goes in `FDC_API_KEY` in `.env`. See
   [data/README.md](data/README.md#choosing-fdc_data_types) before adding
   `SR Legacy`: it adds ~7 k entries, but most are brand names or cuts of one
   animal; they crowd the search, each needs a name in your language, and the
   catalogue update takes minutes where it took seconds.
4. Click **Update database**.

The admin panel surfaces ingredient/recipe/substitution counts and a
data-hash check so subsequent edits or re-imports show "update available"
without any guessing. User accounts and plans are preserved across updates.

The CLI alternative is `npm run db:seed`. See
[docs/ops/deployment.md](docs/ops/deployment.md) for production and GPU/Ollama setups.

## Where the recipes come from

The repository holds a fixed base of 330 reviewed recipes, in `data/recipes.json` and
`data/recipes/` (see [data/README.md](data/README.md)). Every instance starts from it, and
it changes only in this repository.

Beyond that base an instance grows a library of its own, in its database. Its administrator
has the instance's model write recipes or takes them in from a document; its users write
recipes by hand or have a model write them, and send them in; a recipe the instance's model
writes for a user goes in by itself. Each becomes a recipe of the instance's library only
once people have approved it in the curation queue, and none of them comes back to this
repository. The administrator can change such a recipe later in the panel, in place.
[docs/ops/curation-shipping.md](docs/ops/curation-shipping.md) says how approved recipes ship,
how a shipped recipe is changed and how to keep a copy of what an instance added.

## Documentation

- [docs/ops/deployment.md](docs/ops/deployment.md) — Docker, self-hosting, Ollama
- [docs/ops/env-reference.md](docs/ops/env-reference.md) — every environment variable
- [docs/ops/ai-models.md](docs/ops/ai-models.md) — model recommendations by surface and hardware tier
- [docs/api/](docs/api/README.md) — the contract of the API: an OpenAPI description, the list of routes, the codes a request is refused with
- [docs/ops/curation-shipping.md](docs/ops/curation-shipping.md) — how approved drafts ship, changing a recipe the instance shipped, taking recipes in from elsewhere, filling a language recipes lack, backing up what an instance added, moving to a new server

The product specification and the architecture and design documents are not
published while the project is in development; they join the repository with
v1.0.0.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## Security

See [SECURITY.md](SECURITY.md) for the disclosure policy.

## Credits

The photographs of the pages are by their authors, under the licences named in
[apps/web/public/imagery/CREDITS.md](apps/web/public/imagery/CREDITS.md). The printed
shopping list is set in [Inter](https://rsms.me/inter/) by The Inter Project Authors,
under the SIL Open Font License 1.1; its files and the licence text are in
[apps/web/public/fonts/](apps/web/public/fonts/).

## How the code is written and checked

Diet App is built using AI coding tools. The maintainer decides what gets built and is
responsible for everything that lands here. The project relies on checks that anyone can
inspect, and before the first release is published, a group of human testers will try the
release candidate at the maintainer's request. The project is in development and testing: there is no release yet
and no independent security review.

**What a change goes through**

- Every push and pull request to `dev` and `main` checks that every file is laid out as
  Prettier writes it, runs lint with no warnings allowed, type checking, a build that holds the JavaScript each page of the web app needs on a first visit to its budget, and the unit and integration tests of the API and of the web app, the
  integration tests against PostgreSQL, with coverage floors that fail the run when they
  are not reached. The same run checks that the database migrations match the schema, that
  no export, file or dependency goes unused, that the curated data in `data/` can be
  seeded, and that the API stays within its budgets of time and of database statements on
  a catalogue of 2,000 recipes. Three more jobs, at the same time, each build the stack,
  start it from a freshly generated `.env` and run their share of the browser tests against
  it, and one of them checks that a start on the unedited template is refused; the links
  between the documents and the shell scripts are checked as well
  ([test.yml](.github/workflows/test.yml)).
- A change of the API, of the package it shares with the web app or of the contract in
  `docs/api/` is also checked against the [Android
  client](https://github.com/whiteravens20/diet-app-android): every call of the client is
  held to the contract the change publishes, and the run fails when one no longer fits
  ([android-client.yml](.github/workflows/android-client.yml)).
- CodeQL, `npm audit`, package signature checks and Trivy scans of the repository and of
  the image run on every push and pull request, and again every week. Every action a
  workflow uses is pinned to a commit: a run fails when a pin is not the commit its version
  tag names, and the pinned versions are looked up in GitHub's advisory database
  ([codeql.yml](.github/workflows/codeql.yml),
  [security.yml](.github/workflows/security.yml)). zizmor reads the workflows themselves in
  the same runs, and what it finds goes to the repository's code scanning alerts beside
  CodeQL's ([security.yml](.github/workflows/security.yml)).
- On a pull request, a dependency review fails when the change brings in a dependency
  with a known high-severity vulnerability, or one whose licence is not on the list of
  licences that combine with AGPL-3.0 ([security.yml](.github/workflows/security.yml)).
- The jobs of [test.yml](.github/workflows/test.yml) are required checks on `dev` and
  `main`; on `dev` so is zizmor's audit of the workflows, and on `main` CodeQL, `npm audit`
  and both Trivy scans: a pull request is merged only when they pass.
- The image a release candidate is tested from is built from `main` and pushed by its
  digest alone; it gets its tags only after its scan passed, and a high or critical
  finding stops it ([docker-snapshot.yml](.github/workflows/docker-snapshot.yml)).
- Commits are signed, and the [OpenSSF
  Scorecard](https://scorecard.dev/viewer/?uri=github.com/whiteravens20/diet-app)
  results are public.

**What the maintainer decided and read**

- Nutrition never comes from a language model. The maintainer specified that every
  calorie and macro is computed by the engine in `apps/api/src/engine` from the curated
  database. A model may only draft the structure of a recipe, and a validation layer
  then recomputes every number.
- Each engine module has its own unit tests.
- `apps/api/src/common/crypto.ts` and `apps/api/src/auth/auth.service.ts` (e-mail
  encryption, password peppering, blind-index lookups) are read line by line by the
  maintainer whenever they change.

If something looks wrong, open an issue. For a vulnerability, follow
[SECURITY.md](SECURITY.md).

## License

[GNU Affero General Public License, version 3](LICENSE) (AGPL-3.0-only), with one
additional term in [NOTICE](NOTICE) — © 2026 White Ravens.

You are free to self-host, change and share Diet App. If you run a changed version for
other people, the licence requires you to offer them its source code, and every copy has
to keep the attribution "Diet App by White Ravens" together with the address of this
repository.
