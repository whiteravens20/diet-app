# Contributing to Diet App

Thank you for considering a contribution to Diet App. This project stores **personal health-adjacent data** and its users' AI provider keys, and every calorie and macro it shows has to be reproducible. Please read this guide fully before opening a pull request.

---

## Table of Contents

- [Contributing to Diet App](#contributing-to-diet-app)
  - [Table of Contents](#table-of-contents)
  - [Before You Start](#before-you-start)
  - [Scope of Contributions](#scope-of-contributions)
  - [Development Setup](#development-setup)
    - [Requirements](#requirements)
    - [Local start](#local-start)
    - [Environment variables](#environment-variables)
  - [Project Structure](#project-structure)
  - [Coding Guidelines](#coding-guidelines)
    - [General](#general)
    - [Linting](#linting)
    - [TypeScript](#typescript)
    - [Naming conventions](#naming-conventions)
    - [Dependencies](#dependencies)
    - [Commits](#commits)
  - [Testing Requirements](#testing-requirements)
    - [Run the full suite](#run-the-full-suite)
    - [Coverage](#coverage)
    - [Performance budgets](#performance-budgets)
    - [The contract of the API](#the-contract-of-the-api)
    - [What to test](#what-to-test)
    - [Test style](#test-style)
  - [Secure Contributing](#secure-contributing)
    - [Nutrition integrity](#nutrition-integrity)
    - [Cryptography](#cryptography)
    - [Input handling and data isolation](#input-handling-and-data-isolation)
    - [Dependencies](#dependencies-1)
    - [Secrets and credentials](#secrets-and-credentials)
    - [AI-assisted code](#ai-assisted-code)
    - [Pull request security checklist](#pull-request-security-checklist)
  - [Submitting Changes](#submitting-changes)
    - [PR description must include](#pr-description-must-include)
  - [Reporting Security Vulnerabilities](#reporting-security-vulnerabilities)

---

## Before You Start

- Check the [open issues](https://github.com/whiteravens20/diet-app/issues) and [pull requests](https://github.com/whiteravens20/diet-app/pulls) to avoid duplicating work.
- For large changes or new features, open an issue first to discuss the approach before investing time in code.
- By contributing, you agree to the project [License](LICENSE), with the attribution term in [NOTICE](NOTICE), and to the [Code of Conduct](CODE_OF_CONDUCT.md).

> Diet App is in development and testing: the API, the data model and the deployment story still change. Coordinate on the issue tracker before starting major refactors.

---

## Scope of Contributions

Contributions that are **welcome**:

- Bug fixes (with a regression test)
- Security improvements or hardening
- Test coverage gaps
- Documentation corrections
- Translations: fixes to the Polish text, or a new locale with every string and every curated data key translated by hand
- Corrections to the curated data in `data/` (ingredients, recipes, substitutions)
- Accessibility improvements in the web app

Contributions we will **not accept**:

- Nutrition values produced by AI, or computed anywhere but the deterministic engine
- Analytics, tracking, or telemetry of any kind
- Features that send user data or provider keys anywhere but the AI provider the user configured
- Weakening of rate limiting, input validation or ownership checks
- Changes to instance data, generated data, local env files, build output or the protected workflows — a pull request that touches them is closed automatically
- AI-generated code submitted without manual review and a test (see [Secure Contributing](#secure-contributing))

---

## Development Setup

### Requirements

| Tool                    | Version                                    |
| ----------------------- | ------------------------------------------ |
| Node.js                 | ≥ 24.0.0                                   |
| npm                     | bundled with Node.js                       |
| Docker & Docker Compose | for PostgreSQL, and for building the image |

### Local start

```bash
sh scripts/init-env.sh          # writes .env with freshly generated secrets
npm install
npm run db:generate             # Prisma client; install scripts are off, so it is not generated for you

docker compose -f infra/docker-compose.dev.yml up -d   # PostgreSQL
npm run db:migrate
npm run db:seed

npm run dev                     # web on http://localhost:3000, API on http://localhost:4000
```

### Environment variables

Every variable is listed in [`docs/ops/env-reference.md`](docs/ops/env-reference.md) and validated at start-up by [`apps/api/src/config/env.ts`](apps/api/src/config/env.ts); the API refuses to boot on an invalid value, and on a secret that is a template placeholder or too short to be random. A key left blank counts as not set.

Security-sensitive variables (never commit these):

```
POSTGRES_PASSWORD=
POSTGRES_APP_PASSWORD=
JWT_ACCESS_SECRET=
AI_KEY_ENCRYPTION_SECRET=
DATA_ENCRYPTION_SECRET=
ADMIN_PASSWORD=
TURNSTILE_SECRET_KEY=
OPENAI_API_KEY=
ANTHROPIC_API_KEY=
OPENROUTER_API_KEY=
```

---

## Project Structure

```
apps/api/src/
  main.ts            # API entrypoint (worker.ts runs the scheduled tasks)
  config/            # env-var parsing and validation
  common/            # crypto, security headers, exception filter
  engine/            # deterministic nutrition, optimiser, shopping, substitution
  ai/                # provider abstraction, router, validation, key store
  auth/              # registration, login, tokens, Turnstile
  <feature>/         # one module per feature: controller + service

apps/api/prisma/     # schema.prisma, migrations, seed.ts

apps/web/src/
  app/               # routes (Next.js App Router)
  components/        # UI components and the design system
  lib/               # API client, security headers, helpers

apps/web/messages/   # en.json, pl.json: every user-facing string
packages/shared/src/ # Zod schemas and types: the API contract
data/                # curated ingredients, recipes, substitutions
infra/               # Dockerfile and Compose files
```

---

## Coding Guidelines

### General

- **TypeScript** is mandatory everywhere — no `any` types and no type assertions without a comment explaining why.
- Keep functions small and single-purpose. Controllers stay thin: validate, delegate to a service, return.
- **The API contract is `packages/shared`.** Add or change the Zod schema there first, then use it on both sides.
- **All user-facing text is translated.** No English literals in `.ts` or `.tsx` for buttons, labels, toasts, exception messages or rendered enum labels. A new string lands in both `apps/web/messages/en.json` and `apps/web/messages/pl.json`; a new thrown exception gets a stable `error` code and a row in `messages.errors`.
- New persistent data means a Prisma model and a migration.
- No dead code or commented-out blocks in submitted PRs.
- **A comment says what the code guarantees or why it is written this way.** No ticket, feature or phase identifiers, no history of how the code got here, and no pointers to documents that are not in the repository. The same goes for test names and documentation.
- Prettier lays out every file it reads, from the one config at the root: run `npm run format` before committing. ESLint is the source of truth for the rest.

### Linting

Every workspace enforces zero warnings:

```bash
npm run format:check             # holds every file to the layout Prettier writes
npm run lint
npm run data:lint                # validates the curated data in data/
npm run knip                     # rejects exports, files and dependencies nothing uses
node scripts/check-markers.mjs   # rejects planning labels and dangling references
node --test scripts/security-promises.test.mjs  # holds the image and the pipeline to SECURITY.md
```

Fix all lint errors before opening a PR. The CI gates are `prettier --check .` and `eslint --max-warnings 0`.

ESLint also refuses a regular expression whose time grows with the square of the text it reads (`eslint.patterns.mjs`): one long row of digits would then hold the process that reads it. Give the pattern a place to begin (`\b`, `(?<!\d)`), bound its repetition (`{0,64}`), or read the text without one.

### TypeScript

```bash
npm run typecheck
```

No type errors are accepted.

### Naming conventions

| Context                      | Convention                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------- |
| Files                        | `kebab-case.ts`; NestJS files carry their role (`*.controller.ts`, `*.service.ts`, `*.module.ts`) |
| Variables / functions        | `camelCase`                                                                                       |
| Classes / types / interfaces | `PascalCase`                                                                                      |
| Constants                    | `UPPER_SNAKE_CASE`                                                                                |
| Environment variables        | `UPPER_SNAKE_CASE`                                                                                |

### Dependencies

- **Justify every new dependency** in the PR description.
- Prefer Node.js built-ins and already-present packages.
- Zero-dependency or small, auditable packages are strongly preferred.
- Do not add packages that phone home or include opt-out telemetry.
- Run `npm audit` before submitting — flag any findings in the PR.
- The repository's `.npmrc` turns install scripts off and refuses versions published less than seven days ago. Do not work around either.

### Commits

Use [Conventional Commits](https://www.conventionalcommits.org/) style:

```
feat(meal-plans): let a plan skip a day
fix(api): scope favourite sets to recipes the user may see
docs: correct the Ollama address in the deployment guide
test(engine): cover unit conversion for volume-only ingredients
security: validate the Ollama base URL before dialling it
```

Keep commits focused — one logical change per commit. Avoid mixing refactors with feature changes in the same commit.

---

## Testing Requirements

**Every change must be covered by tests.** This is not optional.

### Run the full suite

```bash
npm test
```

It must pass **with zero failures** before submitting. This runs the unit tests of every workspace and needs nothing but Node.

### Integration tests

```bash
docker compose -f infra/docker-compose.dev.yml up -d postgres
npm run test:int -w apps/api
```

These start the real API on PostgreSQL and exercise it over HTTP and through its services: transactions, constraints, cascades and concurrent requests, which a mock cannot show. They create and reset a database of their own, `diet_app_it`, on the server `TEST_DATABASE_URL` (or `DATABASE_URL`) points at, and never touch another database or read your `.env`. The support code is in `apps/api/src/testing`; a test file is named `*.int.test.ts` and sits beside the code it covers.

### Coverage

```bash
npm run test:cov
```

For the API this runs the unit and the integration tests together, so it needs the same PostgreSQL; for the web it runs the component tests. The floors are in `apps/api/vitest.config.ts` and `apps/web/vitest.config.ts`: one for the whole, one for each directory of the API and each area of the web, and every line and function of the files where a mistake costs the most. A floor is what the tests reach, less a point: it moves up when tests are added, and is not lowered to let a change through. PRs that add testable logic without corresponding tests will be asked to add them.

### Performance budgets

```bash
npm run bench
```

This starts the API on the same PostgreSQL with a reference catalogue of 2,000 recipes, made from the ingredients of `data/`, and asks it what an account asks: a plan of four weeks, a day made again, the shopping list of the plan, the recipe library. It fails when a path takes longer than its budget, when a path asks the database more statements than its ceiling, or when one statement takes 50 ms or longer, and it prints what every path took. Run it after a change to how plans are made, lists are built or recipes are read. The budgets are in `apps/api/src/testing/budgets.bench.ts`; `BENCH_STATEMENTS=<a word of a path's name>` lists the statements of the paths it names.

```bash
npm run build -w @diet-app/web
npm run budgets -w @diet-app/web
```

This sums, for every page of the web app, the JavaScript its HTML names, compressed as a server sends it, and fails when a page, or what all pages share, goes over its budget in `apps/web/budgets.json`. Run it after a change of the web app or of the package it shares with the API: a page near its budget goes over with a few bytes of shared code. The browser tests (`apps/web/e2e/weight.spec.ts`) hold the running app to the same budgets. A page that goes over has grown: take the growth back where you can, or raise its budget and say why in the commit.

### The contract of the API

```bash
npm run contract
```

This writes [`docs/api/`](docs/api/README.md) again: the OpenAPI description, the list of routes and the list of codes a request is refused with. Run it after a change to a route, to a schema of `packages/shared`, to the comment above a handler or to a text of an error, and commit the result with the change: a test fails when the files are not what the command writes. A new route says what it answers with (`@Answers(Schema)` above its handler, with the schema in `packages/shared`) and what it does (the first paragraph of the comment above it). The integration tests hold every answer of every route to its schema.

### What to test

- **Bug fixes** — add a regression test that fails on the original code and passes on the fix.
- **Engine functions** — unit-test every one, with seeded inputs: the same inputs must always give the same numbers.
- **Services** — test the success path, validation failure, and the ownership check that keeps one user out of another's data.
- **Anything that writes to the database** — an integration test: what the rows look like afterwards, and what happens when two requests overlap.
- **New error codes** — the catalogue test fails until the code has its translated message.
- **Web components** — test rendering, user interaction, and edge cases.
- **Security-critical paths** — test with boundary values, malformed input, and adversarial cases.

### Test style

- Use `describe` / `it` blocks with descriptive names.
- Prefer real logic over excessive mocking — mocks hide bugs.
- If you must mock, document why.
- Do not re-implement nutrition math in a test; assert against the engine.

---

## Secure Contributing

Diet App is a security-sensitive project. The following rules apply strictly.

### Nutrition integrity

- The curated database is the source of truth for nutrition. Calorie, macro and quantity math lives only in `apps/api/src/engine`, as pure functions.
- AI may draft the structure of a recipe only. Its output goes through the validation layer, which recomputes every number and rejects unknown ingredients. **Do not add a path around it.**
- Randomness in the engine is seeded. A change that makes the same inputs give different numbers is a bug.

### Cryptography

- **Do not change or replace cryptographic primitives** without opening a dedicated security issue first.
- E-mail addresses and AI provider keys are encrypted at rest with AES-256-GCM, looked up through an HMAC blind index, and passwords are peppered before bcrypt. These guarantees must be preserved.
- A provider key is write-only for the client: never return it and never log it.

### Input handling and data isolation

- All user-supplied input must be validated with a Zod schema from `packages/shared`.
- Scope every query to the authenticated user, in the service. An id in the request is never proof of ownership.
- A URL the server is going to fetch on a user's or an admin's word goes through the existing URL guard; do not add an unchecked `fetch`.
- No SQL built by string concatenation; use the Prisma client.

### Dependencies

- Audit new dependencies before adding them: check for known CVEs, evaluate the maintainer track record, and review the source.
- Verify the lockfile is committed with the change.
- Remove the dependency if it is no longer needed — do not leave unused packages in the tree.

### Secrets and credentials

- **Never commit secrets**, credentials, tokens, or private keys — not in code, not in comments, not in test fixtures.
- Use environment variables for all secrets. The `.env` file is in `.gitignore`.
- If you accidentally commit a secret, treat it as compromised immediately and rotate it. Then open a private security report.

### AI-assisted code

This project is built using AI coding tools, as the [README](README.md#how-the-code-is-written-and-checked) describes, and contributions may be too. The same standard applies to every contribution:

- Read AI-generated code line by line before you submit it.
- Take extra care with the security-critical files: `common/crypto.ts`, `common/outbound-http.ts`, `auth/auth.service.ts`, `auth/sessions.service.ts`, `admin/admin-session.ts`, `review/session.ts`, `ai/key-cipher.ts`, `ai/ollama-url.ts` and the engine.
- Do not submit code that you cannot explain and defend in review.
- Code that looks right and is subtly wrong is the usual failure. Tests are the main guard against it.

### Pull request security checklist

Before opening a PR that touches security-relevant code, confirm the following in your PR description:

```
- [ ] No nutrition value is produced outside the deterministic engine
- [ ] Every new query is scoped to the authenticated user
- [ ] No provider key, password or token is logged or returned to the client
- [ ] No new unvalidated environment variable is introduced
- [ ] `npm audit` shows no new high/critical findings
- [ ] All tests pass
- [ ] `npm run format:check` passes
- [ ] ESLint passes with zero warnings
- [ ] TypeScript compiles with zero errors
```

---

## Submitting Changes

1. **Fork** the repository and create a branch from `dev` (not `main`).
2. Branch naming: `fix/short-description`, `feat/short-description`, `docs/short-description`, `security/short-description`.
3. Make your changes, following this guide.
4. Run the full test and lint suite.
5. Open a pull request against the `dev` branch.
6. Fill out the PR template completely — incomplete PRs will be asked to add missing information.
7. Respond to review comments. PRs that are not addressed within 30 days may be closed.

### PR description must include

- **What** changed and **why**.
- A reference to the related issue (`Closes #123` or `Relates to #123`).
- For security-related changes: the security checklist above.
- For dependency additions: justification and `npm audit` output.

---

## Reporting Security Vulnerabilities

**Do not open a public issue for security vulnerabilities.**

Follow the process in [SECURITY.md](SECURITY.md).
