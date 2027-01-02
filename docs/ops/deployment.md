# Deployment

Docker-first and self-host-friendly: local, LAN-only, or cloud. No vendor lock-in.

## Image

There is one image, `diet-app`, built from `infra/docker/Dockerfile`: multi-stage,
Alpine, non-root, with no package manager inside. Every service runs from it and
differs only by its command, so one tag pins the whole application and the web can
never be from a different version than the API it talks to.

| Role                   | Command                                                    |
| ---------------------- | ---------------------------------------------------------- |
| API                    | `node apps/api/dist/main.js` (the image's default)         |
| Scheduled-tasks worker | `node apps/api/dist/worker.js`                             |
| Migrations (`db-init`) | `node dist/db-init.js`, in `/app/apps/api`                 |
| Web front-end          | `node /web/apps/web/server.js` (Next.js standalone output) |

Build context is the repo root. The `release.yml` workflow builds the image on a
`vX.Y.Z` tag of `main` and pushes it to GHCR with provenance + SBOM by its digest
alone; only when the scan of that digest passed does it put the version tags and
`latest` on it and publish the release. It is disabled while the project is in
development. Until then the image is built on demand by the "Snapshot build" workflow
(`docker-snapshot.yml`), which also tags only after the scan: run from `dev` it is
tagged `:dev`, run from `main` `:edge`, each also under its commit
(`:edge-<7-char-sha>`), and an `:edge` build with a high or critical finding is not
tagged at all. Every build brings the OS packages of the image up to date.

## Compose files

| File                           | Purpose                                            |
| ------------------------------ | -------------------------------------------------- |
| `infra/docker-compose.yml`     | Production-like stack: web, api, worker, postgres. |
| `infra/docker-compose.dev.yml` | Just Postgres — run the apps on the host with HMR. |
| `infra/docker-compose.gpu.yml` | Overlay giving Ollama NVIDIA GPU access.           |

Profiles gate optional services: `--profile ollama` (local AI), `--profile proxy` (Traefik).

Both stacks publish what they publish on the loopback alone (`127.0.0.1:`): the web, and in
`infra/docker-compose.yml` the API and Ollama too, so that nothing of the app answers on a
network before a reverse proxy is put in front of it; `--profile proxy` publishes Traefik's
port to the network, which is its job. To open a port of another service on purpose, write
it again without the `127.0.0.1:` in an override file of your own, with `ports: !override`
(Compose adds a later file's `ports:` to the earlier one's otherwise, and the two then
collide on the same port). The API answers there without the web server's headers and
content security policy in front of it, and Ollama asks nobody who they are: anybody who
reaches its port can run and pull models on the machine.

Each stack puts its services on three networks, so that each reaches what it needs and no
more. The web server and the API meet on the front one, which a reverse proxy joins (`diet-app`
in `infra/docker-compose.prod.yml`). The API, the worker, the database, Ollama and the jobs that
set the database up are on an internal one (`diet-app-internal`), which reaches nothing beyond
it. The worker and Ollama have a way out of their own (`diet-app-out`), for the import of
products and for models. A web server taken over reaches the API alone: not the database,
the worker or Ollama. Its way out to the internet stays, as Docker gives every network with a
published port one, though the web server needs none: close it on the host's firewall where
you can. An install from before these networks takes them with the next `up -d`; a proxy
attached to `diet-app` stays attached.

The services that run the application (`api`, `worker`, `web`) are confined: a read-only
root, `/tmp` in memory, no Linux capabilities, no new privileges (`read_only`, `tmpfs`,
`cap_drop: [ALL]`, `no-new-privileges`). What the API writes goes to its volumes, the worker
has none and writes to the database alone, and the web keeps the pictures it resizes in
memory (`/web/apps/web/.next/cache`, owned by the image's user), so they are made again after
a restart. An override of yours that mounts a directory of the host into one of them
read-write keeps working; one that has them write inside the image's own tree does not, and
says so with `EROFS` in the service's log.
The other services gain no new privilege either, and keep of root's capabilities only what
they were seen to need: `postgres` five (`CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `SETGID`,
`SETUID`), with which root gives the data to the server's own user and starts it as that user,
`data-init` two (`CHOWN`, `DAC_OVERRIDE`), with which it brings the curated data into its
volume, `mirror` one, to read your key, and `db-init`, `ollama` and `traefik` none.

`.env` goes whole to the API alone, which works with nearly all of it. Every other service is
told by name what it reads: the worker the password of its role in the database and the
settings of its jobs, `db-init` the two passwords of the database, the web server your address
and whether Turnstile is on, `mirror` its two settings. What signs a session, opens a stored
address or key, or lets into the panel or a provider is in no container but the API's. A
variable of your own that one of the others needs, a proxy's address for example, goes into an
override file under that service's `environment:`.

Every service may take so much memory and no more, so that a fault in one does not take the
machine from the others. A service that needs more is stopped and starts again. In two of them
only a part is ended: in PostgreSQL the connection that takes the most, and the database is back
within seconds; in Ollama the model that did not fit (see [Ollama / GPU](#ollama--gpu)). Each may
also run at most 256 processes, Ollama 1,024. Measured in December 2026 under these limits:

| Service                | Limit, and its setting in `.env` | It took at most                                                                                  |
| ---------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------ |
| `api`                  | 1 GB, `API_MEMORY`               | 600 MB, while eight people at once made, changed and listed plans of 28 days                     |
| `worker`               | 1 GB, `WORKER_MEMORY`            | 290 MB, while it imported 1.7 million products                                                   |
| `web`                  | 512 MB, `WEB_MEMORY`             | 160 MB, under the browser tests                                                                  |
| `postgres`             | 1 GB, `POSTGRES_MEMORY`          | 250 MB, under those eight people and an import of 600,000 products at once                       |
| `mirror`               | 256 MB, `MIRROR_MEMORY`          | 110 MB, with 40 MB of accepted products; with 120 MB it filled the limit and still made its copy |
| `ollama`               | 8 GB, `OLLAMA_MEMORY`            | what the model takes: [Ollama / GPU](#ollama--gpu)                                               |
| `db-init`, `data-init` | 512 MB                           | 130 MB, for all the migrations on an empty database                                              |
| `traefik`              | 256 MB                           | 130 MB, under 200 requests at once                                                               |

Node takes about half of its limit for its heap. `docker stats` shows what each takes on your
machine. The limits without a setting are changed in an override file (`mem_limit`).

PostgreSQL, Ollama and Traefik are pinned in these files by version and digest, as the
base image of the application is: the digest is what gets pulled, the version says what
it is. To move one, read the version and its digest from the registry
(`docker buildx imagetools inspect postgres:<version>-alpine`) and write both. A new major
of PostgreSQL is more than a new tag: the data has to be dumped from the old server and
restored into the new one.

## Quick start

```bash
sh scripts/init-env.sh          # writes .env with freshly generated secrets
#                                 then set ADMIN_PASSWORD in it
docker compose --env-file .env -f infra/docker-compose.yml up -d --build
```

> **Why `--env-file .env`?** The compose file lives in `infra/`, so Compose looks
> for its interpolation `.env` in `infra/` — not the repo root. Without the flag,
> every `${VAR:-default}` in the compose file (`WEB_PORT`, `API_PORT`,
> `POSTGRES_*`, `IMAGE_TAG`) silently falls back to its default and any non-default
> override in your root `.env` is ignored. (Runtime secrets still load via
> `env_file:`; this only affects `${...}` placeholders.) See the header comment in
> [`infra/docker-compose.yml`](../../infra/docker-compose.yml) for the full
> explanation.

### An image of your own

`up -d --build` builds the image on your machine, after a `git pull` as well. The packages of
its operating system are brought up to date while it is built, and Docker takes that step from
its cache the next time, until the base image changes. To have the newest packages now, for
example after an advisory, give the step a value it has not had, then start the stack as before:

```bash
docker compose --env-file .env -f infra/docker-compose.yml build --build-arg CACHE_BUST_APK="$(date +%s)"
```

An image from the registry needs none of this: each is built with the packages of its day.

The `db-init` one-shot service applies pending Prisma migrations before `api`
and `worker` start, then exits. **The curated ingredients and recipes are not
loaded by themselves**: a start only brings the database to the current schema.
Load them on the first run, in the admin panel:

1. Browse to `http://localhost:3000/admin`, sign in with `ADMIN_USER` / `ADMIN_PASSWORD` and
   open the **Catalogue** tab.
2. (Optional) Fetch USDA whole foods with **Run import** on the panel's USDA
   importer (defaults to **Foundation**, ~330 generic foods). It writes
   `data/ingredients.generated.json` — without it only the hand-curated baseline
   (146 ingredients) is available. `SR Legacy` adds about 6,000 more, but see
   [data/README.md](../../data/README.md#choosing-fdc_data_types) for why that
   is rarely worth it. In a checkout of the repository,
   `FDC_API_KEY=<key> npm run import:usda` does the same on the host.
   The panel's import runs inside the API container, which writes into `data/`
   on the host as user 1000. Where the
   repository belongs to another user (root on a server, for example), give
   that user the directory first: `chown 1000 data`. The panel says so when it
   cannot write, and asks nothing of the food database until it can. Without
   `FDC_API_KEY` the import uses the public demonstration key, which allows
   only a few requests an hour; when that is used up the panel says when to
   try again. Foods an older version of the importer wrote are loaded as they
   are, without their fibre, sugars, salt and saturated fat: the panel says so
   and offers the import again.
3. Click **Update database**. Subsequent edits or re-imports show
   "update available" via a sha256 of `data/*.json` stored in `SeedMeta`.

Products with a barcode need nothing here: a code is asked about when somebody scans it. To
have the products of your country at hand, name it: see
[Products with a barcode](#products-with-a-barcode).

CLI alternative (the image ships no npm, so the seed runs through its binary):
`docker compose ... exec -w /app/apps/api api /app/node_modules/.bin/tsx prisma/seed.ts`.

Web → `:3000`, API → `:4000/api`, health → `:4000/api/health`.

## The database's roles

The database has two roles. Its owner (`POSTGRES_USER`, `diet` unless set) makes and changes
the tables: the one-shot service `db-init` connects as it to run the migrations, and nothing
else does. The API and the worker connect as `diet_api`, which `db-init` makes after the
migrations, and keeps up on every start: it may read, add, change and remove the rows of the
application's tables and make the temporary tables an import of products works in, and
nothing more. Should a request ever make the API run a query somebody else wrote, that query
could not run a program on the database's server, read the server's files, or make, change
or drop a table. The owner's password is given to the database and to `db-init` alone: Compose
blanks it for the API, which takes the rest of `.env`, and does not name it to the worker.

Both passwords are in `.env`: `POSTGRES_PASSWORD` is the owner's, `POSTGRES_APP_PASSWORD` the
role's. `sh scripts/init-env.sh` writes both, 64 hex characters each. A password goes into
the database's address as it is, so it holds letters, digits and `. _ ~ -` alone. Compose
does not start without either; `db-init` refuses a short or template one and leaves the
database as it is, and the API refuses one in production.

### An install from before the two roles

An install made before December 2026 has `POSTGRES_PASSWORD=diet` in its `.env`, no
`POSTGRES_APP_PASSWORD`, and an API that connects as the owner. Take these steps with the
stack running, before the new compose file and images:

1. Give the owner a password of its own. Generate one with `openssl rand -hex 32`, then let
   `psql` ask for it twice, so that it never reaches the shell's history (inside its
   container the database lets its own users in without one):

   ```bash
   docker compose -f docker-compose.prod.yml exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\password $POSTGRES_USER"'
   ```

2. In `.env`, write the same password as `POSTGRES_PASSWORD`, and add
   `POSTGRES_APP_PASSWORD=` with another from `openssl rand -hex 32`.
3. Take the new compose file and images and start the stack, as any upgrade does. `db-init`
   makes the role with that password, and its log ends with
   `the role diet_api may read and write the rows of the application's tables, and nothing else.`

A service of your own that reaches the database over its network with the owner's password,
such as a backup that runs `pg_dump` from another container, takes the new one from `.env`
once it is started again. The database is on the internal network alone (`diet-app-internal`):
such a service joins that network, as `diet-app` reaches the web server and the API only.

## Development

```bash
docker compose -f infra/docker-compose.dev.yml up -d   # Postgres
npm install && npm run db:migrate
npm run dev                                            # web + api with HMR
```

Same first-run rule: populate the DB from `/admin` (or run `npm run db:seed`).

## Reverse proxy

`--profile proxy` starts Traefik (`infra/traefik/`), routing `/` → web and `/api` → api on
one entrypoint. For TLS, add a `websecure` entrypoint and a cert resolver. Traefik is
optional — any reverse proxy works; expose only the proxy port publicly. A proxy of another
compose stack joins the front network, `networks: { diet-app: { external: true, name: diet-app } }`
in its own file, and reaches the web server at `diet-app-web:3000`; the database, the worker
and Ollama are not on that network.

A request that asks an AI model can take up to 60 seconds before the API answers (see
[AI model recommendations](ai-models.md#limits-on-every-request)). Give the proxy a read
timeout above that — 90 seconds matches the web front-end's own. Traefik has none by
default; nginx stops at 60 seconds unless `proxy_read_timeout` is raised.

The application opens no WebSocket and no other upgraded connection, so the proxy need not
pass `Upgrade` on to it: the web server answers a request that asks to upgrade its
connection with `400 Bad Request`.

Where `APP_URL` is https, the cookies of the sessions (a browser's, the administrator's and
the reviewers') are named `__Host-diet_refresh`, `__Host-admin_session` and
`__Host-reviewer_session`: a browser keeps them for the instance's host alone, sends them
over TLS only, and never takes one that another host of the domain set in their place.
Over http they keep their plain names. An instance served over https that updates from a
version before these names, or moves from http to https, signs every browser in once
more: the cookies of the earlier names are not read, and are taken away.

Signing out of the panel, or of the reviewers' page, ends that session on the server as
well: a copy of its cookie taken before the sign-out opens nothing after it, while the
other sessions go on.

### Telling the API who the client is

The API never sees a visitor's own connection: requests reach it from the web server, or
from the reverse proxy. Without a proxy in front, the web server says whose connection it
accepted: it writes that address into a header of its own, `X-Client-Address`, over
whatever a visitor wrote there, and the API believes that header from the web service
alone, by the address the Compose network gives it, only while `TRUST_PROXY` is empty, and
only for a public address. An address of a private network, the loopback, or a link-local
or carrier-grade NAT range is one that many visitors may stand behind (a proxy, the host, a
home router), so it counts as the connection it came on, as without the header: the web
port published on the loopback, as both Compose files publish it, gives every connection
the Compose network's gateway address. An instance whose web port visitors reach directly
from the internet (`127.0.0.1:` dropped from it) then counts each visitor by their own
address, with nothing to set; visitors on a local network share one count. A request that
reaches the API any other way counts as its connection.

Behind a reverse proxy the web server's connection is the proxy's, so every visitor has
the proxy's address again. The visitor's address arrives in the `X-Forwarded-For` header,
which the API believes only when told to, because without a proxy in front anybody can
write that header themselves:

1. Put a reverse proxy in front and make sure the app cannot be reached around it. With
   `docker-compose.prod.yml` the web port is bound to `127.0.0.1` for exactly this; with
   `--profile proxy`, publish only Traefik's port.
2. Let the proxy write the header. Traefik and Caddy do so on their own. nginx needs
   `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`.
3. Set `TRUST_PROXY=1` in `.env` and restart the API. With a CDN or a second proxy in
   front of the first, count that one too: `TRUST_PROXY=2`.
4. Sign in to `/admin` through the public address and open **Connection**. "Client
   address" must be your own address. If it is the proxy's, the number is too low or the
   proxy does not write the header; if a page warns that requests are "counted as the
   proxy", `TRUST_PROXY` is not set.

Count only proxies that write the header. The web server is not one: one Traefik or one
nginx in front is `1`, whether it sends `/api` to the API itself or everything to the web
server. A number that is too high is the mistake that matters: the page still shows your
own address, but the API then reads an address further left in the header than any proxy
wrote, and a visitor who writes the header themselves can claim any address. The
Connection page warns when the setting counts more proxies than your request passed.

Never set `TRUST_PROXY` on an instance whose web or API port is reachable directly: a
visitor could then claim any address, and with it somebody else's allowance.

An instance whose `APP_URL` is https has a proxy in front by necessity. If `TRUST_PROXY`
is off there, the API says so in a warning every time it starts.

### Rate limits

Every route is limited, and a request is counted against its sender: the user when it
carries a valid sign-in, otherwise the client's address. A route that tries a credential
is counted by that credential as well, so that guessing at one account never uses up
anybody else's tries.

| Request                                                | Counted against                       | Limit                                                                 |
| ------------------------------------------------------ | ------------------------------------- | --------------------------------------------------------------------- |
| With a valid sign-in                                   | The user                              | `RATE_LIMIT_MAX` per `RATE_LIMIT_WINDOW` and route; less on AI routes |
| Without one                                            | The client's address                  | The same; 10 a minute for sign-up                                     |
| Sign-up                                                | The address ¹                         | 3 a day that opened an account or named an address that has one       |
|                                                        | The network ¹                         | 9 a day                                                               |
| Sign-in                                                | The account and the address together  | 10 in 15 minutes                                                      |
|                                                        | The account and the network together  | 30 in 15 minutes                                                      |
|                                                        | The account, from everywhere together | 50 in 15 minutes                                                      |
|                                                        | The address, whatever the account ¹   | 30 in 15 minutes                                                      |
| Password-reset request                                 | The account and the address together  | 5 in 15 minutes                                                       |
|                                                        | The account and the network together  | 15 in 15 minutes                                                      |
|                                                        | The account, from everywhere together | 20 in 15 minutes                                                      |
|                                                        | The address, whatever the account ¹   | 15 in 15 minutes                                                      |
| Token refresh, sign-out                                | The token presented                   | 10 a minute                                                           |
|                                                        | The address, whatever the token ¹     | 30 a minute                                                           |
| Links from mails                                       | The token presented                   | 10 a minute                                                           |
|                                                        | The address, whatever the token ¹     | 10 a minute                                                           |
| Changing the password or address, deleting the account | The user                              | 5 a minute each                                                       |

¹ Only with `TRUST_PROXY` set. Without it the API sees one address for everybody, and
counting sign-ins or refreshes against that address would let a handful of requests
keep every user out. So on these routes the address is left out until the API is told
whose word to take for it, and one client can then go through account after account
unhindered. An instance that is open to the internet needs `TRUST_PROXY`.

Wrong passwords for one account never slow down sign-in to another account. With
`TRUST_PROXY` set they do not keep the owner out either: the ten tries are those of the
address that guessed, and the owner sits at another one. Only two networks guessing
together reach the fifty an account allows from everywhere, which is what stops somebody
with many addresses from guessing without end. When the fifty are used up, sign-in to the
account waits for the rest of the quarter of an hour, from everywhere, and the owner is told
by mail, once a day; the API's log says `fifty wrong passwords for one account` once a
wait, naming neither the account nor an address. Without `TRUST_PROXY` ten wrong passwords
close the account to its owner too, for up to a quarter of an hour.

An IPv6 client is counted as its /64 network: one machine has that many addresses. Its
/56, which a provider hands to one household or one rented server, is counted as well,
at three times every limit by address in this section (the network in the table): one
sender holding a /56 would otherwise be 256 clients. On a mobile network many subscribers
may share one /56, and share its three times too.

No route is left out, the health probe and the public configuration included. The
container's own health check comes from inside the container and has an allowance of its
own. A monitor that reaches the instance through the same proxy as the visitors shares
theirs until `TRUST_PROXY` is set.

What is counted against the address is only as good as the address: without
`TRUST_PROXY` it is one allowance for the whole instance, and sign-ups, for example, stop
for everybody once ten were tried in a minute.

The administrator's and the reviewers' passwords have no account to count attempts
against. After five wrong ones in a row from one address, that address waits 30 seconds
before its next attempt is looked at, then twice as long after every further failure, up
to 15 minutes; an IPv6 /56 waits the same way after fifteen in a row from all of it. Each failure is logged as `failed admin sign-in from <address>`. Without
`TRUST_PROXY` an attacker's failures also make the real administrator wait: one more
reason to set it. These counts, like the limits above, are kept in the memory of each
API process: see [More than one API process](#more-than-one-api-process).

Checking a password costs about a fifth of a second of processor time by design. The
checks run beside the request handling, not in it, and at most 64 wait at once; beyond
that a request is answered `503 SERVER_BUSY`. So is one that waited ten seconds for a
connection to the database: with every connection taken, or a database that does not answer.

### How much an account may hold

What a user can pile up is limited as well, so that no answer of the API grows without
end. The limits are part of the application, not settings.

| What                                        | The most              |
| ------------------------------------------- | --------------------- |
| Profiles of an account                      | 2                     |
| Recipes a profile has marked                | 500                   |
| Favorite sets of a profile                  | 50                    |
| Rows in the pantry of a profile             | 1000                  |
| Products an account wrote                   | 500                   |
| Diary entries of a profile on one day       | 40                    |
| Weights of a profile on one day, in UTC     | 10                    |
| Plans of a profile                          | 100                   |
| Meals of a day of a plan, for one's own     | 20                    |
| Shopping lists of a plan                    | 10                    |
| Changes kept in the history of a plan's day | 50, the newest        |
| Open sessions of an account                 | 50                    |
| AI provider configurations of an account    | One for each provider |

A request that would go over one is answered `409` with a code that says which, except two: a
sign-in, where a new session ends the one of the account used longest ago, and a change of a
plan's day, whose history keeps its newest 50 changes and lets the oldest go. The diary takes a new
entry for today or a day at most a year back, so once that year is full it grows by at most 40
entries a day; a weight is taken at most a year before it is noted, so the weights of a profile
grow the same way, by at most 10 a day. Longer lists come a page at a time (recipes, plans, the
drafts of the admin panel), and two show only their newest entries: the 1000 newest weights of
a profile and the 50 newest unread notifications. The calls of models that the limits of an
account count are removed after a year, and its writes and sendings of products and the mails
the instance sent for it after a day, which is all their limits read.

### What a page may load

Every page is sent with a content security policy that the browser enforces. Only the
application's own scripts run: each carries a value made for that one response, and a
script that got into a page any other way (written into its HTML, in an attribute, from
another site) does not. No script may make code from text. Pictures, fonts and requests
come from the instance's own address only, the page frames nothing and may be framed by
nobody. With `TURNSTILE_ENABLED=true` the frame of Cloudflare's challenge is allowed, and
nothing else of another site.

What this asks of a reverse proxy or a CDN in front:

- **Pass the pages on as they are.** A feature that rewrites the HTML or adds scripts to
  it (Cloudflare's Rocket Loader, an injected analytics or "email protection" script) is
  blocked by the policy, and a page whose own scripts were rewritten stops working. Turn
  such features off for the instance.
- **Do not cache the pages.** The value in the policy and on the scripts belongs to one
  response, and the pages say so themselves (`Cache-Control: private, no-store`): a rule
  that caches HTML all the same serves a page with an old value. The files under
  `/_next/static/` say that they never change and can be cached for as long as you like.
- **Leave the `Content-Security-Policy` header alone.** A second policy added by the
  proxy can only forbid more, and will forbid the application's scripts if it does not
  name their value.

Two things follow from `APP_URL`: an instance whose public address is `https://…` also
tells browsers to keep to https for two years (`Strict-Transport-Security`) and to turn
any http request of a page into https; an instance at an `http://` address sends neither,
since both would break it. The web server reads `APP_URL` and `TURNSTILE_ENABLED` for
this, and nothing else from `.env`: the Compose files hand it those two. If you start the
image's web server some other way, set both in its environment.

When a browser blocks something, it tells the API (`POST /api/csp-reports`), and the API
says so in its log: each kind of violation once when it is first seen, and every ten
minutes how often each was reported.

```
WARN [ContentSecurityPolicy] script-src-elem blocked inline on /login
LOG  [ContentSecurityPolicy] 14 report(s) in the last 10 minutes: 14x script-src-elem blocked inline on /login
```

A line names the directive, what was blocked (a word such as `inline` or `eval`, or the
site it came from) and the page, without its query. `chrome-extension` or `moz-extension`
is a visitor's browser extension and can be ignored. `inline`, or the name of a site you
do not know, on pages that many visitors open means that something adds to the pages on
their way: look at the proxy first. The route takes sixty reports a minute from one
sender and at most thirty kinds of violation in ten minutes are told apart, so nobody can
fill the log through it; what comes beyond is counted or dropped.

## Two-step sign-in

An account can add a second step to signing in, under **Settings**, on the **Security** tab: a six-digit code
from an authenticator app (any app that follows RFC 6238: SHA-1, six digits, thirty
seconds). The administrator can do the same for the panel, on its **Security** tab. Nothing
has to be configured for it.

- **The clock of the server has to be right.** A code is good for about a minute around
  the moment the app shows it. Keep the host on NTP.
- **Wrong codes are counted with the account**, in the database: after five in a row the
  next code waits 30 seconds before it is looked at, then twice as long after every
  further wrong one, up to a day. The count holds across addresses, API processes and
  restarts. Each wrong code is logged as `wrong code for the second factor of <account id>`.
  A recovery code is looked at all the same, so the holder is not kept out by somebody
  else's guessing.
- **An account that lost the app** signs in with one of the ten recovery codes it was
  shown when it switched the second step on. A password reset by mail does not remove
  the second step.
- **An account that lost the app and the recovery codes** turns to you. On the admin
  page, **Two-step sign-in of an account** switches it off for the account of an e-mail
  address; the account then signs in with its password alone and is told so by mail.
  Make sure the person who asks is the holder: afterwards whoever knows the password
  gets in.
- **An administrator who lost the app**: set `ADMIN_SECOND_FACTOR_RESET=true` and restart
  the API. The administrator's second step is removed at start-up and the panel opens
  with the password alone. Set it back to `false` and restart once more: while it is on,
  no second step can be set up, and the start-up log says so.
- The secrets of the apps are encrypted with `DATA_ENCRYPTION_SECRET`, like the e-mail
  addresses. A database restored under another secret cannot check a code.

## Ollama / GPU

```bash
docker compose --env-file .env \
  -f infra/docker-compose.yml -f infra/docker-compose.gpu.yml \
  --profile ollama up -d
docker compose --env-file .env -f infra/docker-compose.yml exec ollama ollama pull llama3.1:8b
```

Set `AI_DEFAULT_PROVIDER=ollama` and `OLLAMA_BASE_URL=http://ollama:11434`. GPU mode needs
the NVIDIA Container Toolkit on the host.

`OLLAMA_MEMORY` in `.env`, 8 GB unless set, is the most of the machine's memory Ollama may take.
The model and the context it reads have to fit in it. How much context a request asks for is
the application's to say, and `ollama ps` shows what a loaded model takes with it (`SIZE`).
Measured in December 2026 with Ollama 0.40 and no graphics card:

| Model         | A swap, a list, a name | A recipe draft | A batch of drafts |
| ------------- | ---------------------- | -------------- | ----------------- |
| `llama3.2:3b` | 2.6 GB                 | 3.6 GB         | 5.5 GB            |
| `llama3.1:8b` | 5.6 GB                 | 6.8 GB         | 9.0 GB            |

A model that does not fit is ended as it loads. The one who asked gets the answer of the next
provider or of the built-in engine a few seconds later, and the API logs
`Ollama HTTP 500 … llama-server process has terminated: signal: killed`. Raise `OLLAMA_MEMORY`
then, as far as the machine has it, or take a smaller model.

## The instance's AI provider

An instance can lend its own AI provider to its users: set `AI_DEFAULT_PROVIDER`,
`AI_DEFAULT_MODEL` and the provider's key (see [env-reference.md](env-reference.md)). A
user then picks "Use the instance default" in Settings, and every request is counted
against the limits below. Who may pick it is `AI_ADMIN_ACCESS`:

- `approved`, the default: the accounts you approve. In the admin panel, on the **Accounts and
  access** tab, under "AI of the instance", enter the address of the account and approve it; take an approval back the
  same way. An account that is not approved sees the option switched off, with the address
  of `OPERATOR_CONTACT` to ask you at.
- `confirmed`: the accounts that confirmed their address by mail. Without mail every
  address counts as confirmed when its account is made, so this lets every account in,
  and the API warns when it starts. An address with `+` in it is an address of its own:
  one mailbox can confirm many accounts.
- `everyone`: every account.

An account that loses its access keeps its mode, and its next request is refused with the
reason. Requests the provider answered are counted, whether or not the answer could be
used, and so are those that ran out of time, because a provider bills them too; an error
or a refused connection is not. All of it is counted over the last thirty days:

| Limit                     | Setting                                                                                                        | Default      |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------ |
| Each account              | `AI_ADMIN_USER_MONTHLY_LIMIT`                                                                                  | 40           |
| All accounts together     | `AI_ADMIN_INSTANCE_MONTHLY_LIMIT`                                                                              | 1000         |
| The new accounts together | `AI_ADMIN_NEW_ACCOUNTS_PERCENT` of the instance's limit, for accounts younger than `AI_ADMIN_NEW_ACCOUNT_DAYS` | 10 %, 7 days |

The instance's limit is what bounds the bill, and once it is reached the provider is
closed to every account until calls age out. The new accounts' part keeps accounts opened
in a batch from reaching it in one sitting: together they reach their part, and the rest
stays with the accounts that were there. Deleting an account does not hand its calls
back, to either. With [`TRUST_PROXY`](#telling-the-api-who-the-client-is) set, one address
opens at most three accounts a day.

On an instance anyone can sign up to, none of these stops one determined person
altogether: with enough addresses and patience they can open accounts, wait until those
are no longer new and use what is left. Approving accounts does. Where the provider lets
a key have a spending limit, set one as well: it holds whatever the application does.

An instance that lent its provider to every account before `AI_ADMIN_ACCESS` existed lends
it only to approved accounts after the upgrade. Set `AI_ADMIN_ACCESS=everyone` to keep it
as it was, or approve the accounts that use it.

## Anti-abuse (Turnstile)

Cloudflare Turnstile is **optional** and **off by default** (`TURNSTILE_ENABLED=false`);
rate limiting protects the auth endpoints regardless. To turn it on, set all three:

```env
TURNSTILE_ENABLED=true
# Public: served to the browser through GET /api/config.
TURNSTILE_SITE_KEY=0x...
# Secret: stays on the server.
TURNSTILE_SECRET_KEY=0x...
```

The widget then renders on **Register, Login, and Forgot-password**; the front-end
reads the site key from `/api/config` at runtime, so no web rebuild is needed to
flip it. With `TURNSTILE_ENABLED=true` but the keys missing, verification
fails closed (every submit is rejected).

The web server has to know of the switch as well as the API: the pages' content security
policy allows the challenge's frame only when it is on (see
[What a page may load](#what-a-page-may-load)). With the Compose files both read it from
the same `.env`; restart the web container too when you change it.

## Email (SMTP)

Email is **optional**. "Configured" means **`SMTP_HOST` is set**:

```env
SMTP_HOST=smtp.example.com
# 465 = implicit TLS; 587 and 25 = STARTTLS.
SMTP_PORT=587
SMTP_USER=...
SMTP_PASSWORD=...
SMTP_FROM=no-reply@your-domain
# false only for a relay on a trusted path.
SMTP_REQUIRE_TLS=true
```

The connection to the mail server is encrypted before the password or a mail goes over
it: from the first byte on port 465, by STARTTLS on 587 and 25. A server that does not
offer STARTTLS is not used. `SMTP_REQUIRE_TLS=false` allows an unencrypted connection,
for a relay on the same host or network; the start-up log warns about it.

A mail never holds up or fails the request that causes it. It is handed over and goes
out after the request was answered; the API gives up on a mail server that does not
answer within about ten seconds. A mail that could not be sent is written to the API log
(`… mail was not sent: …`, without the address) and is not tried again: the user asks
for the link again. One address is sent at most 10 mails a day, whoever causes them.

Behaviour switches on whether SMTP is configured:

| Action                         | SMTP configured                                                                                                                                                                                                               | SMTP blank                                                                                                                                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Register                       | account starts **unverified** + a confirmation email is sent                                                                                                                                                                  | account is **auto-verified** at creation (nothing to verify against)                                                                                                                                                            |
| Forgot password                | reset link is **emailed**; a "password changed" **notice email** once a new password was set from it                                                                                                                          | **not available** — the sign-in page has no link and the reset page says so. A request sent straight to the API is still accepted: outside production its link is **logged to the api stdout**, in production nothing is logged |
| Change password (in Settings)  | applies immediately + a "password changed" **notice email**                                                                                                                                                                   | applies immediately, no email                                                                                                                                                                                                   |
| **Change email** (in Settings) | confirmation link emailed to the **new** address; change lands on confirm. The address the account has is told when the change is asked for and when it has happened, with the new address shown in part (`m•••@example.com`) | **not available** — the option is hidden                                                                                                                                                                                        |

Changing the account email is the one action gated entirely on SMTP. All confirmation
links expire after 1 hour and work once. A link to reset the password or to confirm a new
address also stops working when another one is asked for, and when the account's password
or address changes in the meantime.

An account whose address is not confirmed sees a notice over every page, with a button
that sends the link again; the account's Email card in Settings has the same button. It
can be asked for two minutes after the sign-up's mail, then four, eight and sixteen
minutes after the one before: while the last link has more than ten minutes left the same
link goes out, otherwise a new one, and the ones before stop working. An unconfirmed address blocks nothing but the instance's AI provider, where
`AI_ADMIN_ACCESS=confirmed` (see [The instance's AI provider](#the-instances-ai-provider)).
Accounts made while mail was not configured were confirmed when they were made, and stay
so once it is: they are not asked to confirm.

What one account can have the instance mail is counted by the day, in the database, since
each of these mails goes to an address that may be anybody's:

- the link that confirms its address: five a day, the sign-up's among them;
- a change of address: three asks a day, an ask refused because the new address has an
  account among them, so that the form tells nobody of more than three addresses a day
  whether they have an account;
- a link to set a new password: twenty a day from everybody together, of which one sender
  (its address, as the rate limits count it) is given five.

A refusal of the first two says when the day has a place again (429
`VERIFICATION_DAILY_LIMIT`, `EMAIL_CHANGE_DAILY_LIMIT`). A reset asked for past its caps is
answered like any other and sends nothing, and the links sent before keep working. Beside
these, one address is sent at most ten mails a day, whatever causes them; links to set a
new password are kept out of that count, so that a stranger's asks cannot keep the
account's other mail, its security notices among them, from its owner.

## Terms of service

The page `/terms` shows the operator's terms of service and, under them, what the
application says of itself: its licence, the attribution the licence keeps, where to report
a mistake in the software, and `OPERATOR_CONTACT`. That second part is the same on every
instance, and no file leaves it out.

The terms are Markdown files in a directory `terms` beside the Compose file, which the web
service mounts read-only at `/terms`:

- `TOS.md`, in the language you write in;
- beside it, a translation for an interface language, named by its code: `TOS.pl.md`.

A reader is shown the translation in the language of the page, and `TOS.md` where there is
none. Until there is a `TOS.md`, the page shows the template that comes with the image, in
English, which says that it is one. Start from it: [`terms/TOS.md`](../../terms/TOS.md) puts
in square brackets what is yours to fill in or delete, and has a section on Turnstile to
delete when it is off.

A translation is yours to write, from your own `TOS.md`: copy it, translate it, and save it
beside it under the code of the interface language it is for, `TOS.pl.md` for Polish, or
`TOS.en.md` for English when `TOS.md` is in another language. A file for a language the
interface does not have is never shown, and a name with a region (`TOS.pl-PL.md`) is not
read. Keep the two in step: a change of `TOS.md` that the translation lacks does not reach
its readers. Start the web service again after adding one, as after any change.

Make the directory before the first start: Docker makes a missing one itself, empty and
owned by root. The files have to be readable by the container's user (UID 1000), as files
of mode 644 are. The web server reads them the first time the page is opened, so after a
change start it again: `docker compose -f docker-compose.prod.yml restart web`. With `infra/docker-compose.yml` the
mounted directory is `terms/` of the checkout, and you write your terms there.

Raw HTML in the files is shown as text, and a link or a picture keeps its address only when
it is a web or mail address or a path of the site.

## Products with a barcode

The diary takes products by their barcode or name, with the figures of their label, from
[Open Food Facts](https://world.openfoodfacts.org). They reach the instance in two ways, and
both are in the panel's Catalogue tab, with how the last import went, country by country.

**A code asked about alone.** A code the instance does not hold is asked of Open Food Facts when
somebody scans or types it. The request goes out in the instance's name
(`DietApp/<version> (<OPERATOR_CONTACT, or the project's page>)`) and carries only the code: Open
Food Facts sees the server and never who asked. `OPEN_FOOD_FACTS_LOOKUPS=false` turns this off.
The limits below are part of the application: the instance's stays under the 15 product reads
a minute Open Food Facts allows one address.

| What is asked of Open Food Facts | The most                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------ |
| By an account                    | 5 a minute, 100 in 24 hours                                                          |
| By the whole instance            | 12 a minute                                                                          |
| The same code, once not known    | Not again for 7 days                                                                 |
| A product no import brings       | Read again after 30 days, when it is asked for; gone after 90 without anybody asking |

What the instance holds or remembers as not known counts against none of these, only against
the route's own 30 a minute. A search by name looks at nothing but the instance's own table. An
account can take up to 5 of the instance's 12 a minute, so a few accounts can keep new codes
waiting for as long as their daily 100 last, which is about 20 minutes each; what the instance
holds keeps working meanwhile. The instance keeps that an account asked, and when, for a day,
and never which code. A code is part of the address of the request, so a reverse proxy that logs
addresses keeps it with the rest: say so in your terms, as the template does.

**An import of countries.** `OPEN_FOOD_FACTS_COUNTRIES=poland,germany` names the countries, as
Open Food Facts writes them in the address of a country's page
(`world.openfoodfacts.org/country/united-kingdom`). The worker reads Open Food Facts' whole export
once a week, between 2:00 and 5:00 by the server's clock, and the panel's **Import now** starts it
within a minute, at most once in 24 hours for the same countries. A first import waits for one
of the two.

The export is streamed and not kept: about 1.5 GB comes in and 14 GB of text goes through the
worker, whichever countries are named. What the run keeps stays in one transaction until the
end, so the products change all at once or not at all: a file cut short, columns this version
does not read, no product of the countries named, or less than half of what the last run of the
same countries brought, and nothing changes while the panel says why. A country that brought
nothing is named there; it is usually misspelt (`czech-republic`, not `czechia`). A product
without a usable code, a name or figures is left out and counted. What leaves the export goes
from the table, and an entry of a diary keeps the figures it was written with.

What it takes, measured in November 2026 on PostgreSQL's own settings, with all that a country's
products bring (Germany 239926, France 887023, the United States 778234, Spain about 248000, Italy
about 217000, the United Kingdom about 152000, Poland 24690):

| Countries             | Products | A first run | In the database |
| --------------------- | -------- | ----------- | --------------- |
| Poland, Germany       | 263561   | 1.5 minutes | 127 MB          |
| France, United States | 1660258  | 5.5 minutes | 746 MB          |

That is about half a gigabyte for a million products, the index of the search included. A run that
finds nothing new writes nothing and takes as long as reading does, 1.5 minutes on that machine,
with a fast connection; a slow one takes as long as 1.5 GB takes. The worker holds up to about 350 MB
while it reads, which it would give back under a smaller heap: it also finished within
`--max-old-space-size=128`, in twice the time. A search takes a few milliseconds, and up to 200 ms for a
word that hundreds of thousands of products hold.

**The figures are those of a label.** People write them, so the instance checks whether they can
be right. A figure that cannot be (over 100 g in 100 g, over 900 kcal) counts as unknown. A product
whose energy lies more than 40 kcal and a fifth from what its figures come to is shown with a note
to check the label. They are for the diary alone: nothing enters a recipe or a plan.

**Products people write.** A product the base does not know can be written by an account from
its label, on its page of products or in the diary's window, for itself alone: at most 500, and 50
written or changed in 24 hours. With a code, its energy, protein, fat and carbohydrates it can be
sent to the base, 10 in 24 hours. The administrator in the panel or a reviewer on their page then
accepts it or turns it down with a reason, without seeing whose it is, and its author is told. An
accepted product belongs to the instance: what other accounts wrote of its code gives way to it, no
import touches it, and it stays when its author's account is deleted. The administrator can withdraw
it, with a reason: it goes back to its author, as the author's own correction of it where there is
one, or is removed where the author is gone. The worker also asks about the codes people wrote, 3 a
pass and each at most once in 7 days, and a product gives way to what Open Food Facts says of its
code, with a notification. A product the base has can be corrected the same way, from the label and
under its code: the correction is its writer's alone, who gets it in place of the base's product
when they scan or search that code. It is never sent to the base, and no import, lookup or accepted
product replaces it; once Open Food Facts no longer knows the code, or the administrator withdraws
the product it corrects, it is a product like any other. Diary entries keep their figures through
all of this. An instance with neither lookups nor countries has no products at all, these
included.

**The licence.** The database of Open Food Facts is under the
[Open Database License](https://opendatacommons.org/licenses/odbl/1-0/) and its contents under the
[Database Contents License](https://opendatacommons.org/licenses/dbcl/1-0/). Where a product is
shown, the application says where it comes from, and the page of the terms says so under what an
operator writes. The instance's table is a part of that database, offered under the same licence:
what it holds is what the export holds, and how it is chosen is in this repository
(`apps/api/src/products`). What the instance accepted from its people is a part of the same table:
`products.json` among the instance's files holds it without authors, every signed-in account can
download it from its page of products, five times a minute, and the `mirror` service copies it. That
follows one reading of the licence, and is not legal advice.

## Backing up and restoring

A backup of an instance is two things kept together: a dump of its database and its `.env`.
The database holds what every account wrote; `.env` holds the secrets that open what the
database keeps sealed. `DATA_ENCRYPTION_SECRET` encrypts the stored e-mail addresses, which
sign-in looks an account up by, peppers the password hashes and seals the secrets of
two-step sign-in; `AI_KEY_ENCRYPTION_SECRET` seals the keys of AI providers that accounts
added. A dump restored under another `.env` gives a database that nobody can sign in to.
Keep the operator's terms (`terms/`) with them if you wrote your own.

The commands below are those of the published images, run in the directory of
`docker-compose.prod.yml` (see [Production deploy](../INSTALL.md#production-deploy-pre-built-images)).
With the stack built from the source, put `--env-file .env -f infra/docker-compose.yml` in place
of `-f docker-compose.prod.yml`.

To back up:

```bash
umask 077    # both files are for you alone
docker compose -f docker-compose.prod.yml exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > diet-app-$(date +%F).dump
cp -p .env .env.backup-$(date +%F)
```

The dump holds what people wrote in clear text, their weights and diaries among it, and `.env`
the secrets that open the rest: keep both as private as the server itself.

A running instance can be backed up: the dump is of one moment. What else is in the volumes is
not in it, and an instance is whole without it. `ingredients.generated.json`, which a USDA import
writes, is needed to update the foods it brought, not to keep them: an instance without the file
goes on with those foods, their names and what uses them, and the next import writes it again. The
[instance's own files](curation-shipping.md#backing-up-what-the-instance-added) are written from
the database.

To restore, into the same instance or into a fresh install that has the backed-up `.env` in
place of a new one (in a fresh install, put the file there instead of writing new secrets):

```bash
docker compose -f docker-compose.prod.yml up -d --wait postgres
docker compose -f docker-compose.prod.yml stop api worker web
docker compose -f docker-compose.prod.yml exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
docker compose -f docker-compose.prod.yml exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-acl --exit-on-error' < diet-app-YYYY-MM-DD.dump
docker compose -f docker-compose.prod.yml up -d
```

The dump's grants are left out (`--no-acl`): a fresh install has no application role until
`db-init` first runs, and `db-init` gives it its rights again whenever the stack starts.

Everybody stays signed in: the sessions are in the database, and `.env` holds what they are
signed with. What was written after the dump is gone.

Start the version of the application the dump was made with, or a newer one, which moves the
restored database forward as it starts (`db-init`). An older version was not written for a
database that a newer one moved, so the way back from an upgrade whose migrations ran is the
dump made before it, restored as above with the earlier `IMAGE_TAG` and the compose file of
that version: a service of an older one may need what a newer file no longer hands it.

Recipes, names and products the instance added to its catalogue after the dump may still be in
its own files, where the volume `instance-data` or the copy of the `mirror` service outlived the
database. The panel's Catalogue tab then says how much of them the database does not have, and
**Restore from these files** brings it back. Do that before anything else there: a recipe that was
changed after the dump is written over in the files at the next ship, decision on a product or
update of the catalogue.

## A copy of the instance's own files

What the instance added to its catalogue lives in its database, and in the files written
from it after every ship, restore and update of the catalogue, in the volume
`instance-data` (see
[curation-shipping](curation-shipping.md#backing-up-what-the-instance-added)). The optional
Compose service `mirror` keeps a copy of those files in a git repository of yours: once an
hour it copies those files into the repository, and commits as `<MIRROR_NAME>-mirror`, only
when something changed.

To turn it on:

1. Make an empty private repository for it alone. The copy removes from the repository
   what the instance no longer has, so it refuses one that holds files of something else.
2. Make its key beside the Compose file, without a passphrase:
   `mkdir mirror && ssh-keygen -t ed25519 -N '' -f mirror/key -C "<name>-mirror"`. Give
   `mirror/key.pub` to the repository as a deploy key that may write (on GitHub: Settings,
   Deploy keys, "Allow write access"). That key reaches the one repository and nothing else
   of your account.
3. In `.env`, set `MIRROR_REPO` (the SSH address, `git@github.com:you/your-instance-files.git`),
   `MIRROR_NAME` and `COMPOSE_PROFILES=mirror`.
4. `docker compose -f docker-compose.prod.yml up -d`. The service starts once the API is healthy, and
   `docker compose -f docker-compose.prod.yml logs mirror` says what each round did. The admin panel shows how the
   copy stands, on its Catalogue tab.

The first connection takes the git server's host key and keeps it, and a server that
answers with another key later is refused. To check it against the one the host publishes
(GitHub lists its own), read it with
`docker compose -f docker-compose.prod.yml exec mirror cat /state/known_hosts`.

The service gets the volume read-only and the key, and nothing else: no database, none of
the settings of `.env` but its two, and a network of its own, from which the rest of the
stack cannot be reached. Its root file system is read-only, and it has no capability but
the one that lets it read the key, which is the operator's file on the host.

Of the volume it copies the files the instance writes, by name (`manifest.json`,
`ingredient-overrides.json`, `products.json` and `recipes/*.json`): no link, no directory
of git's and no other file, and git runs there with no hooks and no file-system monitor.
Since the API is the one writer of the volume, what an API that was taken over puts there
runs nowhere. A clone that an earlier version of the service made could already hold what
such an API planted: after the API was taken over, remove the service's state volume
(`docker compose -f docker-compose.prod.yml rm -sf mirror`, then
`docker volume rm diet-app_mirror-state`), and the
next round clones the repository again.

What the panel shows comes from a small volume of its own, `mirror-report`: after each
round the service writes there when the round ran, how it ended (a fixed word, never what
the git server said), when a commit last reached the repository, and the repository's
manifest. The API mounts that volume read-only and sees nothing else of the service: not
the key, not the clone, not the repository's address, which stays in `.env`. The panel
counts the service as gone after three rounds without a report.

An instance that holds no recipes, no names and no products of its own, as its manifest says, leaves the
repository as it is: an emptied `instance-data` volume or a new database does not empty the
copy. Files the instance removed while it still holds something are removed from the copy.

The repository gets a README that says what the files are and how to restore from them;
the copy writes it once and leaves it alone after that. To restore, see
[Moving to a new server](curation-shipping.md#moving-to-a-new-server).

## What the panel says of the instance

The Overview tab of the admin panel says how the instance stands, and reads it anew each
time it is opened:

- the copy of the instance's files in a repository, as the `mirror` service last reported it;
- the database: whether it answers, how fast, and how much it holds;
- the scheduled tasks: when the [worker](#the-worker) last made its pass and how many jobs
  failed in it, with a warning after three hours without one;
- the API: its version, when it started and how much memory it takes;
- response times: the median and the 95th percentile of the latest thousand requests, health
  checks left out, and how many of them the server failed;
- how many calls of the instance's AI provider the rolling 30 days hold, against its limit;
- whether mail is set up.

With [more than one API process](#more-than-one-api-process), the memory and the response times
are those of the process that answered, and they start anew when it restarts. They hold two
numbers a request in arrays of a fixed size: no address, no path and no account.

## The worker

The worker is the same image started as `node apps/api/dist/worker.js`. It serves no
requests and opens no port. It needs the API's database and none of the API's secrets: of
`.env` it reads the settings of its jobs alone (`SLOW_QUERY_MS`, `OPERATOR_CONTACT` and those of
Open Food Facts). Once when it starts and every hour after that it:

- reminds the profiles that are due: to log a weight, to cook ahead or take something out of
  the freezer, to drink, to write the day down;
- removes notifications nobody will look at again: read more than 60 days ago, or unread
  for a year;
- removes what was said to be taken out of the freezer for a day, 60 days after that day;
- removes personal recipes seven days after they were deleted, once no plan holds them and
  they do not wait for the curators;
- removes the tokens of sessions that have ended, and links, sign-in challenges and codes of
  a browser's sign-in that were used or have expired;
- removes what an addition sent twice is known by, a week after it was sent;
- removes what the limits are counted from once it no longer counts: a call of a model after
  a year, a product written and a mail sent after a day;
- where lookups are on and nothing is imported, asks Open Food Facts about up to three codes
  of products people wrote, each at most once a week: one it knows by then gives way to what
  it says;
- removes what no longer counts of the lookups of products: that an account asked, after a
  day, that a code was not known, after a week, and a product nobody asked for in 90 days.

A job that fails is logged as `<job> failed: <reason>`, does not keep the others from
running, and is tried again an hour later.

Beside that pass it looks once a minute at whether the [import of products](#products-with-a-barcode)
is due, on an instance that names countries; however long it reads, the pass goes on without it.

One worker is enough, and a second one does no harm. Each job holds a lock of the
database's for as long as it runs, so a second worker, or an old one that is still up
while a new one starts, leaves a job to whoever is at it and logs `running elsewhere,
left alone this time`. The lock belongs to a transaction that stays open, and idle, while
the job runs: a database with `idle_in_transaction_session_timeout` set ends a job that
takes longer than that.

## More than one API process

What an instance has to remember is in the database, so several processes of the API can
serve it behind one proxy: the accounts and their sessions, the administrator's and the
reviewers' sign-in, the plans, and where the administrator's background jobs stand (the
catalogue update, the food import, the two generators of drafts). Whichever process is
asked about a job answers the same, and one of them runs it. A job whose process died is
shown as failed three quarters of a minute later and can be started again.

With `docker-compose.prod.yml` it takes an override, as the container's fixed name can belong to
one container alone. Save it beside that file as `docker-compose.scale.yml`:

```yaml
services:
  api:
    container_name: !reset null
    deploy:
      replicas: 3
```

and name both files in every command from then on, an update's among them:

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.scale.yml up -d
```

The web server asks for the service by its name, `api`, and Docker hands its requests out among
the processes; one that stops gets no more of them at once. A reverse proxy that reaches the API
itself has to ask for `api` as well, not for a container. Each process may take `API_MEMORY`. With
`infra/docker-compose.yml` it is the API's port on the host that one process alone can hold:
write `ports: !reset []` in place of `container_name: !reset null`.

These are kept in the memory of each process, and so count once for each:

| What                                                                                            | With N processes                                                                       |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| The [rate limits](#rate-limits), and the waits after wrong administrator and reviewer passwords | A client whose requests are spread over the processes is allowed up to N times as much |
| The wait after five wrong current passwords in an account's settings                            | Up to N times as many tries before it                                                  |
| The 10 mails a day one address is sent, links to set a new password apart                       | Up to N times as many                                                                  |
| The 5 links to set a new password one sender has an account sent in a day                       | Up to N times as many                                                                  |
| The 3 accounts a day one client address may open                                                | Up to N times as many                                                                  |
| The 64 password checks that may wait at once                                                    | 64 for each process                                                                    |
| The answers kept ten minutes for a change that comes again because its answer was lost          | One that reaches another process is made again, but for additions and sessions         |
| The response times on the panel's overview                                                      | Those of the process that answered                                                     |

A process that restarts begins its counts anew.

Where that matters, limit requests in the proxy as well, per client address: it is the one
place every request passes (`rateLimit` in Traefik, `limit_req` in nginx, `rate_limit` in
Caddy). The routes that try a credential come first: `/api/auth/login`,
`/api/auth/login/second-factor`, `/api/auth/register`, `/api/auth/password-reset/request`,
`/api/admin/session` and `/api/review/auth`. Or have the proxy send each client address to
the same process every time, which leaves a client facing the counts of one process.

Two more things differ from one process:

- `TRUST_PROXY` counts the proxies between the client and the API. A balancer in front of
  the proxy is one more.
- The data directories are read and written by whichever process handles the request:
  what the local ship mode copies to `INSTANCE_DATA_DIR`, and what a food import leaves in
  `SEED_DATA_DIR`. Give every process the same volume for them.

The worker is not multiplied with the API: see [The worker](#the-worker).

## When a page is slow

The API is measured against a catalogue of 2,000 recipes (`npm run bench`, see
[CONTRIBUTING](../../CONTRIBUTING.md#performance-budgets)). On a small virtual machine
with the database beside it, a plan of four weeks and five meals a day is made in under
half a second there, its shopping list in a tenth of a second, and a page of the recipe
library in a twentieth. An instance whose catalogue is no larger and which takes several
times as long is held up by something outside the application: the disk or the memory of
the database, or a machine that is busy with something else.

To see what the database is asked, set `SLOW_QUERY_MS`, to `50` for a start. The API and the
worker then log every statement that took that many milliseconds or longer:

```
WARN [Database] A statement took 212 ms: SELECT "public"."Recipe"."id", ... WHERE "public"."Recipe"."id" IN ($1,$2)
```

The line holds the statement with its placeholders, never the values that went with them.
Leave the variable unset when the question is answered: with it set, every statement is
timed.

Choosing the recipes of a plan is work of the API process itself. For a plan of four
weeks at that catalogue it holds the process for about a sixth of a second, in which the
other requests of that process wait. [More than one process](#more-than-one-api-process)
lets them be answered meanwhile.

## Production notes

- Set strong `JWT_*` secrets and a 64-hex `AI_KEY_ENCRYPTION_SECRET` (`openssl rand`).
- Persisted volumes: `postgres-data`, `ollama-models`.
- PostgreSQL, the API and the web front-end have health checks; the API's fails when it cannot reach the database. The worker has none: Docker restarts it when its process exits.
- Run `db:migrate` (not `migrate dev`) on deploy; back up the database together with `.env` (see [Backing up and restoring](#backing-up-and-restoring)).
- A database of your own in the place of the Compose one has to be a PostgreSQL that is built with ICU, as the official images are: lists of recipes and ingredients are sorted by the names they show, in the alphabet of the reader's language (`en-x-icu`, `pl-x-icu`).
- The published ports are on the loopback (see [Compose files](#compose-files)); in a LAN-only
  deployment bind one to a private interface's address in an override, not to every interface.

### Whose day it is

Which plan is under way, and which of its days have passed, goes by the day it
is for the user, not for the server: late in the evening the two differ. The
web says which day it is with every request (the header `X-Client-Date`), and
the API takes it when it is the server's own day in UTC, the day before or the
day after; any other is refused with 400. A client that sends none is given
the server's day. So the server's clock has to be right to the day, which NTP
sees to.

### Server clock

Two clocks tell an instance the time, and both have to be right:

- **The API's.** When a session ends and how long a link from a mail is good for are
  worked out by the API: it writes the moment something ends, and compares it with its
  own clock when the session or the link is used.
- **The database's.** The monthly AI allowance is counted over the last thirty days as
  the database's `NOW()` has them, the same for every process of the API.

In the Compose stack both containers take the time from the host, so what it takes is a
host that keeps time (`systemd-timesyncd`, `chrony`). With the database on another
machine, both machines have to. Every moment is stored in UTC: leave `TZ` unset on the
`postgres` service. The web application shows a time in the zone of the browser.
