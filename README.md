<div align="center">
  <img src="docs/img/mark.png" width="128" alt="Diet App's mark: a green leaf with a fork">
  <br><br>

# Diet App

Meal plans, a food diary and shopping lists whose every calorie and macro comes from a curated database, never from a
model. Self-hosted, AI optional.

<br />

[![Tests](https://github.com/whiteravens20/diet-app/actions/workflows/test.yml/badge.svg?branch=dev)](https://github.com/whiteravens20/diet-app/actions/workflows/test.yml)
[![Snapshot build](https://github.com/whiteravens20/diet-app/actions/workflows/docker-snapshot.yml/badge.svg)](https://github.com/whiteravens20/diet-app/actions/workflows/docker-snapshot.yml)
[![CodeQL](https://github.com/whiteravens20/diet-app/actions/workflows/codeql.yml/badge.svg?branch=dev)](https://github.com/whiteravens20/diet-app/actions/workflows/codeql.yml)
[![Security scan](https://github.com/whiteravens20/diet-app/actions/workflows/security.yml/badge.svg?branch=dev)](https://github.com/whiteravens20/diet-app/actions/workflows/security.yml)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/whiteravens20/diet-app/badge)](https://scorecard.dev/viewer/?uri=github.com/whiteravens20/diet-app)
[![License](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

<br />

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-5FA04E?style=flat&logo=nodedotjs&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-E0234E?style=flat&logo=nestjs&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-000000?style=flat&logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-61DAFB?style=flat&logo=react&logoColor=black)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat&logo=postgresql&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-2D3748?style=flat&logo=prisma&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06B6D4?style=flat&logo=tailwindcss&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-6E9F18?style=flat&logo=vitest&logoColor=white)
![Playwright](https://img.shields.io/badge/Playwright-2EAD33?style=flat&logo=playwright&logoColor=white)

</div>

![Diet App's dashboard: what the day holds so far against its target, the next meal, and the day's other meals in the colours of their time of day](docs/screenshots/dashboard.png)

**Why this exists:** a meal plan is only as good as its numbers. Diet App works every calorie and macro out from a
curated database of foods, plans meals around your target, your pantry and the packs you buy, and keeps a diary of what
you ate. A language model may draft a recipe or rank a proposal, never write a number, and the app works in full with
no AI at all. It runs on your own server.

> **🧪 DEVELOPMENT & TESTING — Diet App is usable today, but it is still in active
> development and testing. Some features are still landing, a few edges are rough, and the
> API, data model and deployment story may change between versions. There is no release
> yet, and the project has not had an independent security review. Bug reports, feedback
> and contributions are very welcome!**

The companion Android app lives in a separate repository:
[`whiteravens20/diet-app-android`](https://github.com/whiteravens20/diet-app-android).

---

## Try it

```bash
git clone https://github.com/whiteravens20/diet-app
cd diet-app
sh scripts/init-env.sh        # writes .env with freshly generated secrets
# set ADMIN_PASSWORD in .env, then:
docker compose --env-file .env -f infra/docker-compose.yml up -d --build
```

Open <http://localhost:3000/admin>, sign in as `admin` with that password and load the catalogue
([the first run](docs/INSTALL.md#first-run-populate-the-curated-database)); then make an account at
<http://localhost:3000>. A server needs neither the repository nor a build: the published image and its compose file
are in [docs/INSTALL.md](docs/INSTALL.md#production-deploy-pre-built-images).

## What it does

- **Targets from your body** — calories and protein from your body, activity and pace, with no loss planned under 18
  or for an underweight body, and less of it from 65.
- **Meal plans** — days held to your targets and diet; a plan can waste less of the packs it opens and cook a dish once
  for two days, a day can be set apart (training, rest, skipped), and every change of a day keeps its history.
- **A diary** — what you ate, planned or not: a recipe, an ingredient, a product by its barcode, or a meal by its
  figures.
- **Label figures** — fibre, sugars, salt and saturated fat of every serving and day, with limits of your own.
- **Products with a barcode** — from Open Food Facts, asked through your server, so it never sees who asks.
- **Recipes** — 364 reviewed recipes, your own written by hand, and drafts a model writes, checked number by number.
- **Shopping lists and a pantry** — by aisle, counted the way one shops, with what is at home taken off.
- **Swaps and proposals** — another dish for a meal, the day kept on its target and the offer saying what it does to
  the packs.
- **AI on your terms** — your own key (OpenAI, Anthropic, OpenRouter, Ollama), the instance's for the accounts its
  operator approves, or none.
- **Your data leaves with you** — a plan as a table or on paper, an account as one JSON file.

Everything in detail: [docs/FEATURES.md](docs/FEATURES.md).

## How it works

Diet App is one image started in several roles, plus PostgreSQL. The web front-end is a Next.js server and the only thing a browser talks to: it renders the pages and passes every `/api` request on to the API over the internal network, so there is a single origin and no CORS to configure. The API is a NestJS service that validates each request against schemas it shares with the web, checks who owns what, and runs the planning logic. A worker runs the scheduled tasks from the same code, and a one-shot job applies database migrations before either of them starts.

Every calorie and macro comes from one place. The curated ingredient database is the source of truth, and a deterministic engine inside the API computes nutrition, meal plans, shopping lists and substitutions from it as pure functions, so the same inputs always give the same numbers. AI is optional and never writes nutrition. When a user brings their own provider key, the model is asked only for the structure of a recipe, built from the ingredients it was given; a validation layer then rejects anything it does not know and recomputes every number from the database. With no key at all, the app runs on the engine alone.

PostgreSQL holds the accounts, profiles, plans and the curated data. E-mail addresses and AI provider keys are stored encrypted and passwords hashed. A provider key is used inside the API to call the provider its owner chose, and is never sent back to the browser.

## What it looks like

| ![A week's plan, two days side by side: every meal with a drawing of its dish, its energy and its protein](docs/screenshots/meal-plan.png) | ![A shopping list by aisle, with what was bought](docs/screenshots/shopping-list.png) | ![The recipe library searched for spinach, each recipe with a drawing of its dish](docs/screenshots/recipes.png) |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |

The pictures are of an instance installed from this repository, with the catalogue it ships.

## Documentation

| Document                                                       | What it covers                                                                                                                             |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [docs/INSTALL.md](docs/INSTALL.md)                             | Running it from the repository or from the published image, updating, and the first run                                                    |
| [docs/FEATURES.md](docs/FEATURES.md)                           | Everything it does, and where its recipes come from                                                                                        |
| [docs/ops/deployment.md](docs/ops/deployment.md)               | Docker, self-hosting, Ollama                                                                                                               |
| [docs/ops/env-reference.md](docs/ops/env-reference.md)         | Every environment variable                                                                                                                 |
| [docs/ops/ai-models.md](docs/ops/ai-models.md)                 | Model recommendations by surface and hardware tier                                                                                         |
| [docs/ops/curation-shipping.md](docs/ops/curation-shipping.md) | How approved drafts ship, changing a recipe the instance shipped, taking recipes in, backing up what an instance added, moving an instance |
| [docs/api/](docs/api/README.md)                                | The contract of the API: an OpenAPI description, the routes, the codes a request is refused with                                           |
| [data/README.md](data/README.md)                               | The curated data: its ingredients and recipes, and where they come from                                                                    |

The product specification and the architecture and design documents are not published while the project is in
development; they join the repository with v1.0.0.

## Development

[CONTRIBUTING.md](CONTRIBUTING.md#development-setup) has the local start (Node 24, PostgreSQL in Docker, the Prisma
client, the migrations and the seed; the web on `http://localhost:3000`, the API on `http://localhost:4000`), the checks
a change has to pass, the tests and the conventions.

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
  between the documents, the shell scripts, and what [SECURITY.md](SECURITY.md) promises of
  the image and of these checks are checked as well
  ([test.yml](.github/workflows/test.yml)).
- A change of the API, of the package it shares with the web app or of the contract in
  `docs/api/` is also checked against the [Android
  client](https://github.com/whiteravens20/diet-app-android): every call of the client is
  held to the contract the change publishes, and the run fails when one no longer fits
  ([android-client.yml](.github/workflows/android-client.yml)).
- CodeQL, `npm audit`, package signature checks, a Trivy scan of the repository and scans
  of the image by Trivy and by Grype run on every push and pull request, and again every
  week. Every action a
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
  and the scans of the repository and of the image: a pull request is merged only when
  they pass.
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
