# Installing and running Diet App

How to get Diet App running: from the repository on your own machine, or on a server from the published image, and how
to fill its catalogue the first time. The [deployment guide](ops/deployment.md) goes further: the proxy, mail, your
terms, backups and moving an instance.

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
compose file at [`infra/docker-compose.prod.yml`](../infra/docker-compose.prod.yml):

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
chmod 600 .env    # it is about to hold the instance's secrets

# 2. Fill in secrets (POSTGRES_PASSWORD, POSTGRES_APP_PASSWORD, JWT_*,
#    *_ENCRYPTION_SECRET, ADMIN_PASSWORD, APP_URL pointing at your public origin).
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
`OPERATOR_CONTACT`; see [Terms of service](ops/deployment.md#terms-of-service).

The recipes and names your instance adds can be kept in a private git repository of yours
by the optional `mirror` service; see
[A copy of the instance's own files](ops/deployment.md#a-copy-of-the-instances-own-files).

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
service on the same host; set `AI_DEFAULT_PROVIDER=ollama`, `AI_DEFAULT_MODEL=llama3.1:8b` and
`OLLAMA_BASE_URL=http://ollama:11434` in `.env`. Pull the model after boot:
`docker compose -f docker-compose.prod.yml exec ollama ollama pull llama3.1:8b`. Which model a
machine can run is in [AI models](ops/ai-models.md#tier-2--self-hosted-ollama-on-a-real-gpu).

After first boot, follow [First-run](#first-run-populate-the-curated-database)
below to populate the curated ingredient database from the admin panel.

## First-run: populate the curated database

The stack starts with an empty catalogue: starting it only brings the database
to the current schema. Loading the curated data (the ingredients and recipes of
[`data/`](../data/README.md), with what a food import and the curation queue added)
is something an administrator does, in the panel:

1. Set `ADMIN_PASSWORD` in `.env` (and optionally `ADMIN_USER`, defaults to `admin`).
2. Open <http://localhost:3000/admin>, sign in and open the **Catalogue** tab.
3. (Optional) Add public-domain whole foods with the panel's **USDA importer**:
   choose the data sets and click **Run import**. **Foundation** brings about 330
   clean generic foods, some 260 of which the catalogue does not hold already.
   Without an import, only the hand-curated baseline (114 ingredients) seeds. The
   public demonstration key allows a few requests an hour, enough for Foundation
   at most; a free key of your own goes in `FDC_API_KEY` in `.env`. See
   [data/README.md](../data/README.md#choosing-fdc_data_types) before adding
   `SR Legacy`: it adds ~7 k entries, but most are brand names or cuts of one
   animal; they crowd the search, each needs a name in your language, and the
   catalogue update takes minutes where it took seconds.
4. Click **Update database**.

The admin panel surfaces ingredient/recipe/substitution counts and a
data-hash check so subsequent edits or re-imports show "update available"
without any guessing. User accounts and plans are preserved across updates.

The CLI alternative is `npm run db:seed`. See
[docs/ops/deployment.md](ops/deployment.md) for production and GPU/Ollama setups.
